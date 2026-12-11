const SIGNALING_CONFIG = window.VOXEN_SERVER_CONFIG ?? {};
const SIGNALING_URL = SIGNALING_CONFIG.signalingBase || 'ws://127.0.0.1:17315/signal';

export class VoiceRoom {
  constructor({ onState, onParticipants, onError, onScreenShare, onLocalSpeaking }) {
    this.onState = onState;
    this.onParticipants = onParticipants;
    this.onError = onError;
    this.onScreenShare = onScreenShare;
    this.onLocalSpeaking = onLocalSpeaking;
    this.socket = null;
    this.localStream = null;
    this.rawLocalStream = null;
    this.audioProcessingNodes = null;
    this.peerConnections = new Map();
    this.iceServers = [];
    this.participants = new Map();
    this.inputRequestId = 0;
    this.peerId = crypto.randomUUID();
    this.localParticipantName = 'Você';
    this.joining = false;
    this.joined = false;
    this.joinRequestId = 0;
    this.muted = false;
    this.closing = false;
    this.audioContext = null;
    this.localSpeaking = false;
    this.localAudioMonitor = null;
    this.screenStream = null;
    this.screenTrack = null;
    this.screenSharing = false;
    this.screenShareFps = 60;
  }

  async join(inviteCode, name, audioPreferences = {}) {
    if (this.joined || this.joining) return;
    this.localParticipantName = String(name ?? '').trim() || 'Você';
    const requestId = ++this.joinRequestId;
    this.joining = true;
    this.muted = true;
    this.onState?.('connecting');

    try {
      if (requestId !== this.joinRequestId) throw new DOMException('Entrada cancelada.', 'AbortError');
      this.outputDeviceId = audioPreferences.outputDeviceId ?? '';
      await this.connect(inviteCode, name);
      if (requestId !== this.joinRequestId) throw new DOMException('Entrada cancelada.', 'AbortError');
      this.joined = true;
      this.joining = false;
      this.onState?.('joined');
    } catch (error) {
      if (requestId === this.joinRequestId) {
        this.joinRequestId += 1;
        this.releaseMedia();
        this.closeSocket();
        this.joined = false;
        this.joining = false;
        this.onState?.('left');
        throw error;
      }
      throw new DOMException('Entrada cancelada.', 'AbortError');
    }
  }

  cancelJoin() {
    if (!this.joining) return;
    this.joinRequestId += 1;
    if (this.joined) this.send({ type: 'leave' });
    this.joined = false;
    this.joining = false;
    this.releaseMedia();
    this.closeSocket();
    this.onState?.('left');
  }

  connect(inviteCode, name) {
    return new Promise((resolve, reject) => {
      let socket = null;
      let settled = false;
      const timeout = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('O servidor de voz do VOXEN não respondeu.'));
      }, 5000);

      const openSocket = async () => {
        if (!SIGNALING_CONFIG.roomScopedSignaling) return new WebSocket(SIGNALING_URL);
        const normalizedCode = String(inviteCode ?? '').toLowerCase();
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizedCode));
        const roomId = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        return new WebSocket(`${SIGNALING_URL.replace(/\/$/, '')}/${roomId}`);
      };

      const attachSocketListeners = () => {
        socket.addEventListener('open', () => {
          socket.send(JSON.stringify({ type: 'join', inviteCode, peerId: this.peerId, name, muted: this.muted }));
        }, { once: true });

        socket.addEventListener('message', (event) => {
          let message;
          try { message = JSON.parse(event.data); }
          catch { return; }

          if (message.type === 'joined' && !settled) {
            settled = true;
            window.clearTimeout(timeout);
            try {
              this.peerId = message.peerId;
              this.iceServers = Array.isArray(message.iceServers) ? message.iceServers : [];
              this.joined = true;
              for (const peer of message.peers ?? []) {
                this.participants.set(peer.id, peer);
                this.createOffer(peer.id, peer.name).catch((error) => this.onError?.(error));
              }
              this.publishParticipants();
              resolve();
            } catch (error) { reject(error); }
            return;
          }

          if (message.type === 'error' && !settled) {
            settled = true;
            window.clearTimeout(timeout);
            reject(new Error(message.code === 'room-full'
              ? 'A sala atingiu o limite de 4 pessoas nesta versão.'
              : 'Não foi possível entrar na sala de voz.'));
            return;
          }

          this.handleMessage(message).catch((error) => this.onError?.(error));
        });

        socket.addEventListener('error', () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeout);
          reject(new Error('Não foi possível conectar ao servidor de voz do VOXEN.'));
        }, { once: true });

        socket.addEventListener('close', () => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timeout);
            reject(new Error('O servidor de voz do VOXEN encerrou a conexão.'));
          } else if (this.socket === socket && !this.closing && this.joined) {
            this.leave(false);
            this.onError?.(new Error('A conexão com a sala foi encerrada.'));
          }
        });
      };

      openSocket().then((openedSocket) => {
        if (settled) { openedSocket.close(); return; }
        socket = openedSocket;
        this.socket = openedSocket;
        attachSocketListeners();
      }).catch((error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        reject(error);
      });
    });
  }

  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  getPeer(peerId, name = 'Participante') {
    let peer = this.peerConnections.get(peerId);
    if (peer) return peer;

    const connection = new RTCPeerConnection({ iceServers: this.iceServers });
    peer = { id: peerId, name, connection, pendingCandidates: [], audio: null, audioMonitor: null, screenStream: null, videoSender: null, sharingScreen: Boolean(this.participants.get(peerId)?.sharingScreen) };
    this.peerConnections.set(peerId, peer);
    const localTracks = this.localStream?.getAudioTracks() ?? [];
    if (localTracks.length) {
      for (const track of localTracks) connection.addTrack(track, this.localStream);
    } else {
      connection.addTransceiver('audio', { direction: 'sendrecv' });
    }
    peer.videoSender = connection.addTransceiver('video', { direction: 'sendrecv' }).sender;
    if (this.screenTrack) {
      peer.videoSender.replaceTrack(this.screenTrack)
        .then(() => this.configureScreenSender(peer.videoSender, this.screenShareFps))
        .catch((error) => this.onError?.(error));
    }

    connection.addEventListener('icecandidate', (event) => {
      if (event.candidate) this.send({ type: 'signal', to: peerId, data: { kind: 'candidate', value: event.candidate } });
    });
    connection.addEventListener('track', (event) => {
      if (event.track.kind === 'audio') this.attachRemoteAudio(peer, event);
      else if (event.track.kind === 'video') this.attachRemoteVideo(peer, event);
    });
    connection.addEventListener('connectionstatechange', () => {
      if (connection.connectionState === 'failed') this.onError?.(new Error(`A conexão de ${peer.name} falhou.`));
    });
    return peer;
  }

  attachRemoteAudio(peer, event) {
    if (!peer.audio) {
      peer.audio = document.createElement('audio');
      peer.audio.autoplay = true;
      peer.audio.playsInline = true;
      peer.audio.dataset.peerId = peer.id;
      document.querySelector('#remote-audio').append(peer.audio);
    }
    const remoteStream = event.streams[0] ?? new MediaStream([event.track]);
    peer.audio.srcObject = remoteStream;
    if (!peer.audioMonitor) {
      peer.audioMonitor = this.createAudioMonitor(remoteStream, (speaking) => {
        const participant = this.participants.get(peer.id);
        this.setParticipantSpeaking(peer.id, Boolean(speaking && !participant?.muted));
      });
    }
    if (typeof peer.audio.setSinkId === 'function') {
      peer.audio.setSinkId(this.outputDeviceId ?? '').catch(() => this.onError?.(new Error('Não foi possível trocar a saída de áudio.')));
    }
    peer.audio.play().catch(() => this.onError?.(new Error('Clique na janela do VOXEN para liberar a reprodução do áudio.')));
  }

  attachRemoteVideo(peer, event) {
    peer.screenStream = event.streams[0] ?? new MediaStream([event.track]);
    event.track.addEventListener('mute', () => {
      this.onScreenShare?.(peer.id, peer.name, null, false);
    });
    event.track.addEventListener('unmute', () => {
      if (peer.sharingScreen) this.onScreenShare?.(peer.id, peer.name, peer.screenStream, false);
    });
    event.track.addEventListener('ended', () => {
      peer.screenStream = null;
      peer.sharingScreen = false;
      this.onScreenShare?.(peer.id, peer.name, null, false);
    }, { once: true });
    peer.sharingScreen = true;
    this.onScreenShare?.(peer.id, peer.name, peer.screenStream, false);
  }

  getScreenShareConfiguration(preferences = {}) {
    const custom = preferences.mode === 'custom';
    const pixelRatio = window.devicePixelRatio || 1;
    const displayWidth = Math.min(2560, Math.round((window.screen?.width || 1920) * pixelRatio));
    const displayHeight = Math.min(1440, Math.round((window.screen?.height || 1080) * pixelRatio));
    const width = custom ? Number(preferences.width) : displayWidth;
    const height = custom ? Number(preferences.height) : displayHeight;
    const fps = custom ? Number(preferences.fps) : 60;
    const safeWidth = custom ? ([1280, 1920, 2560].includes(width) ? width : 1920) : Math.max(1, Math.min(2560, width));
    const safeHeight = custom ? ([720, 1080, 1440].includes(height) ? height : 1080) : Math.max(1, Math.min(1440, height));
    const safeFps = [30, 45, 60].includes(fps) ? fps : 60;
    return {
      width: safeWidth,
      height: safeHeight,
      fps: safeFps,
      constraints: {
        width: { ideal: safeWidth, max: 2560 },
        height: { ideal: safeHeight, max: 1440 },
        frameRate: { ideal: safeFps, max: safeFps },
      },
    };
  }

  async startScreenShare(preferences = {}) {
    if (!this.joined) throw new Error('Entre na chamada antes de compartilhar a tela.');
    if (this.screenSharing) return;
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('O compartilhamento de tela não está disponível nesta versão do Windows/WebView.');
    const config = this.getScreenShareConfiguration(preferences);
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: config.constraints,
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    if (!track) { stream.getTracks().forEach((item) => item.stop()); throw new Error('Nenhuma imagem de tela foi capturada.'); }
    if (!this.joined) { stream.getTracks().forEach((item) => item.stop()); throw new DOMException('A chamada terminou.', 'AbortError'); }
    this.screenStream = stream;
    this.screenTrack = track;
    this.screenSharing = true;
    this.screenShareFps = config.fps;
    try { track.contentHint = 'motion'; } catch {}
    try {
      await Promise.all([...this.peerConnections.values()].map(async (peer) => {
        if (!peer.videoSender) return;
        await peer.videoSender.replaceTrack(track);
        await this.configureScreenSender(peer.videoSender, config.fps);
      }));
    } catch (error) {
      await Promise.all([...this.peerConnections.values()].map((peer) => peer.videoSender?.replaceTrack(null).catch(() => {})));
      this.clearLocalScreenShare(false);
      throw error;
    }
    track.addEventListener('ended', () => this.stopScreenShare().catch((error) => this.onError?.(error)), { once: true });
    this.publishScreenState(true);
    this.onScreenShare?.(this.peerId, this.localParticipantName, stream, true);
  }

  async updateScreenSharePreferences(preferences = {}) {
    if (!this.screenSharing || !this.screenTrack) return true;
    const config = this.getScreenShareConfiguration(preferences);
    let captureUpdated = true;
    try {
      await this.screenTrack.applyConstraints(config.constraints);
    } catch {
      captureUpdated = false;
    }
    this.screenShareFps = config.fps;
    await Promise.all([...this.peerConnections.values()]
      .map((peer) => peer.videoSender ? this.configureScreenSender(peer.videoSender, config.fps) : Promise.resolve()));
    return captureUpdated;
  }

  async stopScreenShare() {
    if (!this.screenSharing) return;
    const senders = [...this.peerConnections.values()].map((peer) => peer.videoSender).filter(Boolean);
    this.clearLocalScreenShare(true);
    await Promise.all(senders.map((sender) => sender.replaceTrack(null).catch(() => {})));
  }

  async configureScreenSender(sender, fps) {
    try {
      const parameters = sender.getParameters();
      if (!parameters.encodings?.length) parameters.encodings = [{}];
      parameters.degradationPreference = 'maintain-framerate';
      parameters.encodings[0].maxFramerate = fps;
      await sender.setParameters(parameters);
    } catch {
      // The browser may still honor capture constraints when sender tuning is unavailable.
    }
  }

  clearLocalScreenShare(notify) {
    const wasSharing = this.screenSharing;
    const stream = this.screenStream;
    this.screenStream = null;
    this.screenTrack = null;
    this.screenSharing = false;
    stream?.getTracks().forEach((track) => { if (track.readyState !== 'ended') track.stop(); });
    if (wasSharing) this.onScreenShare?.(this.peerId, this.localParticipantName, null, true);
    if (notify) {
      this.publishScreenState(false);
    }
  }

  publishScreenState(sharingScreen) {
    // `signal` messages are relayed by both the current and older local servers.
    this.send({ type: 'peer-state', sharingScreen });
    for (const peerId of this.participants.keys()) {
      this.send({ type: 'signal', to: peerId, data: { kind: 'sharing-screen', value: sharingScreen } });
    }
  }

  async setOutputDevice(deviceId) {
    this.outputDeviceId = deviceId || '';
    const players = [...this.peerConnections.values()].map((peer) => peer.audio).filter(Boolean);
    if (!players.length || typeof players[0].setSinkId !== 'function') return false;
    await Promise.all(players.map((player) => player.setSinkId(this.outputDeviceId)));
    return true;
  }

  async setInputDevice(deviceId) {
    if (!this.joined) throw new Error('Entre na sala antes de trocar o microfone.');
    const requestId = ++this.inputRequestId;
    const mediaRequest = navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: true },
        autoGainControl: { ideal: true },
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 48000 },
        latency: { ideal: 0.02 },
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      },
      video: false,
    }).then((stream) => {
      if (requestId !== this.inputRequestId) {
        stream.getTracks().forEach((track) => track.stop());
        throw new DOMException('Troca de microfone cancelada.', 'AbortError');
      }
      return stream;
    });
    let timeout;
    let nextStream;
    try {
      nextStream = await Promise.race([
        mediaRequest,
        new Promise((_, reject) => {
          timeout = window.setTimeout(() => {
            const error = new Error('O pedido de permissão do microfone não respondeu em 15 segundos.');
            error.name = 'PermissionTimeoutError';
            reject(error);
          }, 15000);
        }),
      ]);
    } catch (error) {
      if (requestId === this.inputRequestId) this.inputRequestId += 1;
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
    if (requestId !== this.inputRequestId) {
      nextStream.getTracks().forEach((track) => track.stop());
      throw new DOMException('Troca de microfone cancelada.', 'AbortError');
    }
    const captureTrack = nextStream.getAudioTracks()[0];
    if (!captureTrack) {
      nextStream.getTracks().forEach((track) => track.stop());
      throw new Error('O microfone selecionado não forneceu uma faixa de áudio.');
    }
    let nextProcessing = null;
    let outgoingStream = nextStream;
    try {
      nextProcessing = this.createVoiceProcessingStream(nextStream);
      outgoingStream = nextProcessing.stream;
    } catch {
      // Keep the raw microphone track if this WebView lacks Web Audio processing support.
    }
    const nextTrack = outgoingStream.getAudioTracks()[0] ?? captureTrack;
    const previousStream = this.localStream;
    const previousRawStream = this.rawLocalStream;
    const previousProcessing = this.audioProcessingNodes;
    const previousTrack = previousStream?.getAudioTracks()[0] ?? null;
    nextTrack.enabled = !this.muted;
    captureTrack.enabled = !this.muted;
    this.localStream = outgoingStream;
    this.rawLocalStream = nextStream;
    this.audioProcessingNodes = nextProcessing?.nodes ?? null;

    try {
      for (const peer of this.peerConnections.values()) {
        const audioSenders = peer.connection.getTransceivers()
          .filter((transceiver) => transceiver.receiver.track.kind === 'audio')
          .map((transceiver) => transceiver.sender);
        for (const sender of audioSenders) await sender.replaceTrack(nextTrack);
      }
    } catch (error) {
      this.localStream = previousStream;
      this.rawLocalStream = previousRawStream;
      this.audioProcessingNodes = previousProcessing;
      if (previousTrack) previousTrack.enabled = !this.muted;
      for (const peer of this.peerConnections.values()) {
        for (const sender of peer.connection.getTransceivers()
          .filter((transceiver) => transceiver.receiver.track.kind === 'audio')
          .map((transceiver) => transceiver.sender)) {
          await sender.replaceTrack(previousTrack ?? null).catch(() => {});
        }
      }
      this.disposeVoiceProcessing(nextProcessing?.nodes);
      if (outgoingStream !== nextStream) outgoingStream.getTracks().forEach((track) => track.stop());
      nextStream.getTracks().forEach((track) => track.stop());
      throw error;
    }

    previousStream?.getTracks().forEach((track) => track.stop());
    if (previousRawStream !== previousStream) previousRawStream?.getTracks().forEach((track) => track.stop());
    this.disposeVoiceProcessing(previousProcessing);
    this.startLocalAudioMonitor();
  }

  createVoiceProcessingStream(rawStream) {
    const context = this.getAudioContext();
    const nodes = {};
    try {
      nodes.source = context.createMediaStreamSource(rawStream);
      nodes.highPass = context.createBiquadFilter();
      nodes.highPass.type = 'highpass';
      nodes.highPass.frequency.value = 85;
      nodes.highPass.Q.value = 0.707;
      nodes.lowPass = context.createBiquadFilter();
      nodes.lowPass.type = 'lowpass';
      nodes.lowPass.frequency.value = 9500;
      nodes.lowPass.Q.value = 0.707;
      nodes.compressor = context.createDynamicsCompressor();
      nodes.compressor.threshold.value = -34;
      nodes.compressor.knee.value = 22;
      nodes.compressor.ratio.value = 3.5;
      nodes.compressor.attack.value = 0.006;
      nodes.compressor.release.value = 0.18;
      nodes.makeupGain = context.createGain();
      nodes.makeupGain.gain.value = 1.6;
      nodes.destination = context.createMediaStreamDestination();
      nodes.source.connect(nodes.highPass).connect(nodes.lowPass).connect(nodes.compressor).connect(nodes.makeupGain).connect(nodes.destination);
      const stream = nodes.destination.stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error('O processamento de voz não gerou uma faixa de áudio.');
      try { track.contentHint = 'speech'; } catch {}
      return { stream, nodes };
    } catch (error) {
      this.disposeVoiceProcessing(nodes);
      throw error;
    }
  }

  disposeVoiceProcessing(nodes) {
    if (!nodes) return;
    for (const node of Object.values(nodes)) {
      try { node.disconnect(); } catch {}
    }
  }

  getAudioContext() {
    if (!this.audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('A detecção de voz não é compatível com este dispositivo.');
      this.audioContext = new AudioContextClass();
    }
    if (this.audioContext.state === 'suspended') this.audioContext.resume().catch(() => {});
    return this.audioContext;
  }

  createAudioMonitor(stream, onSpeaking) {
    let source;
    let analyser;
    let highPass;
    let lowPass;
    try {
      source = this.getAudioContext().createMediaStreamSource(stream);
      highPass = this.audioContext.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 90;
      lowPass = this.audioContext.createBiquadFilter();
      lowPass.type = 'lowpass';
      lowPass.frequency.value = 7200;
      analyser = this.audioContext.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.25;
      source.connect(highPass).connect(lowPass).connect(analyser);
    } catch (error) {
      source?.disconnect();
      highPass?.disconnect();
      lowPass?.disconnect();
      this.onError?.(error);
      return null;
    }
    const samples = new Float32Array(analyser.fftSize);
    let speaking = false;
    let voicedFrames = 0;
    let quietFrames = 0;
    let noiseFloor = 0.0025;
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const sample of samples) energy += sample * sample;
      const rms = Math.sqrt(energy / samples.length);
      const startThreshold = Math.max(0.0045, Math.min(0.014, noiseFloor * 1.65));
      const endThreshold = Math.max(0.0038, Math.min(0.012, noiseFloor * 1.25));
      if (!speaking && rms < Math.max(0.03, noiseFloor * 2.2)) {
        noiseFloor = Math.min(0.012, noiseFloor * 0.94 + rms * 0.06);
      }
      if (rms >= (speaking ? endThreshold : startThreshold)) {
        voicedFrames += 1; quietFrames = 0;
        if (!speaking && voicedFrames >= 2) { speaking = true; onSpeaking(true); }
      } else {
        quietFrames += 1; voicedFrames = 0;
        if (speaking && quietFrames >= 8) { speaking = false; onSpeaking(false); }
      }
    }, 80);
    return {
      stop: () => {
        window.clearInterval(timer);
        try { source.disconnect(); highPass.disconnect(); lowPass.disconnect(); analyser.disconnect(); } catch {}
      },
    };
  }

  startLocalAudioMonitor() {
    this.localAudioMonitor?.stop();
    this.localAudioMonitor = null;
    const stream = this.localStream;
    if (!stream || this.muted) return;
    this.localAudioMonitor = this.createAudioMonitor(stream, (speaking) => {
      this.localSpeaking = speaking;
      this.publishParticipants();
      this.onLocalSpeaking?.(speaking);
    });
  }

  setParticipantSpeaking(peerId, speaking) {
    const participant = this.participants.get(peerId);
    if (!participant || participant.speaking === speaking) return;
    participant.speaking = speaking;
    this.publishParticipants();
  }

  async createOffer(peerId, name) {
    const peer = this.getPeer(peerId, name);
    if (this.screenTrack && peer.videoSender) await peer.videoSender.replaceTrack(this.screenTrack);
    const offer = await peer.connection.createOffer();
    await peer.connection.setLocalDescription(offer);
    this.send({ type: 'signal', to: peerId, data: { kind: 'description', value: peer.connection.localDescription } });
  }

  async handleMessage(message) {
    if (message.type === 'peer-joined') {
      this.participants.set(message.peer.id, message.peer);
      this.publishParticipants();
      return;
    }
    if (message.type === 'peer-left') {
      this.closePeer(message.peerId);
      this.participants.delete(message.peerId);
      this.publishParticipants();
      return;
    }
    if (message.type === 'peer-state') {
      const peer = this.participants.get(message.peerId);
      if (peer) {
        if (typeof message.muted === 'boolean') {
          peer.muted = message.muted;
          if (peer.muted) peer.speaking = false;
        }
        if (typeof message.sharingScreen === 'boolean') {
          peer.sharingScreen = message.sharingScreen;
          this.onScreenShare?.(peer.id, peer.name, peer.sharingScreen ? peer.screenStream : null, false);
        }
        this.publishParticipants();
      }
      return;
    }
    if (message.type !== 'signal') return;

    if (message.data.kind === 'sharing-screen') {
      const participant = this.participants.get(message.from);
      if (participant) participant.sharingScreen = Boolean(message.data.value);
      const peer = this.peerConnections.get(message.from);
      if (peer) peer.sharingScreen = Boolean(message.data.value);
      this.onScreenShare?.(message.from, participant?.name ?? peer?.name ?? 'Participante',
        message.data.value ? peer?.screenStream ?? null : null, false);
      return;
    }

    const participant = this.participants.get(message.from) ?? { id: message.from, name: 'Participante', muted: false };
    const peer = this.getPeer(message.from, participant.name);
    if (message.data.kind === 'description') {
      if (this.screenTrack && peer.videoSender) await peer.videoSender.replaceTrack(this.screenTrack);
      await peer.connection.setRemoteDescription(message.data.value);
      await this.flushCandidates(peer);
      if (message.data.value.type === 'offer') {
        const answer = await peer.connection.createAnswer();
        await peer.connection.setLocalDescription(answer);
        this.send({ type: 'signal', to: message.from, data: { kind: 'description', value: peer.connection.localDescription } });
      }
      return;
    }
    if (message.data.kind === 'candidate') {
      if (peer.connection.remoteDescription) await peer.connection.addIceCandidate(message.data.value);
      else peer.pendingCandidates.push(message.data.value);
    }
  }

  async flushCandidates(peer) {
    for (const candidate of peer.pendingCandidates.splice(0)) {
      await peer.connection.addIceCandidate(candidate);
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    for (const track of this.localStream?.getAudioTracks() ?? []) track.enabled = !this.muted;
    for (const track of this.rawLocalStream?.getAudioTracks() ?? []) track.enabled = !this.muted;
    if (this.muted) {
      this.localAudioMonitor?.stop();
      this.localAudioMonitor = null;
      this.localSpeaking = false;
      this.onLocalSpeaking?.(false);
    } else if (this.localStream) {
      this.startLocalAudioMonitor();
    }
    this.send({ type: 'peer-state', muted: this.muted });
    this.publishParticipants();
    return this.muted;
  }

  publishParticipants() {
    const participants = this.joined
      ? [{ id: this.peerId, name: this.localParticipantName, muted: this.muted, speaking: this.localSpeaking }, ...this.participants.values()]
      : [];
    this.onParticipants?.(participants);
  }

  closePeer(peerId) {
    const peer = this.peerConnections.get(peerId);
    if (!peer) return;
    if (peer.sharingScreen || peer.screenStream) this.onScreenShare?.(peer.id, peer.name, null, false);
    peer.audioMonitor?.stop();
    peer.connection.close();
    peer.audio?.remove();
    this.peerConnections.delete(peerId);
  }

  releaseMedia() {
    this.inputRequestId += 1;
    this.localAudioMonitor?.stop();
    this.localAudioMonitor = null;
    this.localSpeaking = false;
    for (const peer of this.peerConnections.values()) {
      peer.audioMonitor?.stop();
      peer.audioMonitor = null;
    }
    this.localStream?.getTracks().forEach((track) => track.stop());
    if (this.rawLocalStream !== this.localStream) this.rawLocalStream?.getTracks().forEach((track) => track.stop());
    this.disposeVoiceProcessing(this.audioProcessingNodes);
    this.localStream = null;
    this.rawLocalStream = null;
    this.audioProcessingNodes = null;
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
  }

  closeSocket() {
    this.closing = true;
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) this.socket.close();
    this.socket = null;
    this.closing = false;
  }

  leave(notify = true) {
    if (notify) this.send({ type: 'leave' });
    this.clearLocalScreenShare(false);
    for (const peerId of this.peerConnections.keys()) this.closePeer(peerId);
    this.participants.clear();
    this.releaseMedia();
    this.closeSocket();
    this.joined = false;
    this.joining = false;
    this.muted = false;
    this.outputDeviceId = '';
    this.publishParticipants();
    this.onState?.('left');
  }
}
