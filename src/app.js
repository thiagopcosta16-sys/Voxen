import { VoiceRoom } from './voice-room.js';
import { TEST_BOTS, TestBotVoiceManager } from './test-bots.js';

let currentAccount = null;
function accountStorageKey(baseKey, user = currentAccount) {
  return user?.id ? `${baseKey}.account.${user.id}` : baseKey;
}
const INVITE_STORAGE_KEY = 'voxen.voiceInviteCode';
function createInviteCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
function getInviteCode() {
  const saved = localStorage.getItem(INVITE_STORAGE_KEY);
  if (/^[a-f0-9]{32}$/i.test(saved ?? '')) return saved.toLowerCase();
  const generated = createInviteCode();
  localStorage.setItem(INVITE_STORAGE_KEY, generated);
  return generated;
}
let inviteCode = getInviteCode();
const AUDIO_STORAGE_KEY = 'voxen.audioPreferences';
let audioPreferencesStorageKey = AUDIO_STORAGE_KEY;
function getAudioPreferences(storageKey = audioPreferencesStorageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return {
      inputDeviceId: typeof saved.inputDeviceId === 'string' && saved.inputDeviceId !== 'default' ? saved.inputDeviceId : '',
      outputDeviceId: typeof saved.outputDeviceId === 'string' && saved.outputDeviceId !== 'default' ? saved.outputDeviceId : '',
    };
  } catch {
    return { inputDeviceId: '', outputDeviceId: '' };
  }
}
let audioPreferences = getAudioPreferences();
const SCREEN_SHARE_STORAGE_KEY = 'voxen.screenSharePreferences';
let screenSharePreferencesStorageKey = SCREEN_SHARE_STORAGE_KEY;
function getScreenSharePreferences(storageKey = screenSharePreferencesStorageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    const [width, height] = String(saved.resolution ?? '1920x1080').split('x').map(Number);
    return {
      mode: saved.mode === 'custom' ? 'custom' : 'auto',
      width: [1280, 1920, 2560].includes(width) ? width : 1920,
      height: [720, 1080, 1440].includes(height) ? height : 1080,
      fps: [30, 45, 60].includes(Number(saved.fps)) ? Number(saved.fps) : 60,
    };
  } catch {
    return { mode: 'auto', width: 1920, height: 1080, fps: 60 };
  }
}
let screenSharePreferences = getScreenSharePreferences();

const toast = document.querySelector('#toast');
let toastTimer;
const testBotVoiceManager = new TestBotVoiceManager(() => voiceRoom.publishParticipants());

document.addEventListener('contextmenu', (event) => event.preventDefault());

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2800);
}

const voiceStatus = document.querySelector('#voice-status');
const disconnectButton = document.querySelector('#disconnect-voice');
const micButton = document.createElement('button');
let micActivationPending = false;
micButton.id = 'toggle-mic';
micButton.type = 'button';
micButton.textContent = 'MUT';
micButton.setAttribute('aria-label', 'Ativar microfone');
micButton.setAttribute('aria-pressed', 'true');
micButton.title = 'Ativar microfone';
micButton.disabled = true;
disconnectButton.before(micButton);

function createMicrophoneIcon(muted) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('microphone-icon');
  const paths = [
    'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z',
    'M5 10v1a7 7 0 0 0 14 0v-1',
    'M12 18v3M9 21h6',
  ];
  for (const pathData of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathData); svg.append(path);
  }
  if (muted) {
    const slash = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    slash.setAttribute('d', 'M4 4 20 20'); slash.classList.add('microphone-slash'); svg.append(slash);
  }
  return svg;
}
function createSpeakingIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('speaking-audio-icon');
  const speaker = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  speaker.setAttribute('d', 'M3 9v6h4l5 4V5L7 9H3Z');
  speaker.classList.add('speaker-body');
  svg.append(speaker);
  for (const pathData of ['M16 9a4 4 0 0 1 0 6', 'M18.5 6a8 8 0 0 1 0 12']) {
    const wave = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    wave.setAttribute('d', pathData); svg.append(wave);
  }
  return svg;
}

function createScreenShareIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('screen-share-icon');
  for (const pathData of ['M4 5h16v11H4z', 'M9 20h6', 'M12 16v4']) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathData);
    svg.append(path);
  }
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  arrow.setAttribute('d', 'm9 10 3-3 3 3M12 7v6');
  svg.append(arrow);
  return svg;
}

const screenShares = new Map();
let screenSharePending = false;

function renderScreenShares() {
  const container = document.querySelector('#voice-screen-shares');
  if (!container) return;
  container.replaceChildren();
  container.hidden = screenShares.size === 0;
  for (const [peerId, share] of screenShares) {
    const card = document.createElement('article');
    card.className = `screen-share-card${share.isLocal ? ' is-local' : ''}`;
    const heading = document.createElement('div');
    heading.className = 'screen-share-heading';
    const title = document.createElement('strong');
    title.textContent = share.isLocal ? 'Sua tela' : `Tela de ${share.name || 'participante'}`;
    heading.append(title);
    if (share.isLocal) {
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'screen-share-stop';
      stop.textContent = 'Parar compartilhamento';
      stop.addEventListener('click', () => toggleScreenShare());
      heading.append(stop);
    }
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = share.isLocal;
    video.srcObject = share.stream;
    card.append(heading, video);
    if (share.isLocal) {
      const settings = document.createElement('button');
      settings.type = 'button';
      settings.className = 'screen-share-settings-overlay';
      settings.textContent = '⚙';
      settings.title = 'Configurações de compartilhamento';
      settings.setAttribute('aria-label', 'Configurações de compartilhamento');
      settings.addEventListener('click', openScreenShareSettings);
      card.append(settings);
    }
    container.append(card);
  }
}

function updateScreenShare(peerId, name, stream, isLocal) {
  if (!stream) screenShares.delete(peerId);
  else screenShares.set(peerId, { name, stream, isLocal });
  renderScreenShares();
}

function renderVoiceParticipants(participants) {
  participants = [...participants, ...testBotVoiceManager.participants];
  const widget = document.querySelector('#voice-widget');
  widget.hidden = !(currentView === 'community' && !voiceCallViewActive && activeVoiceCommunityId === currentCommunityId && participants.length > 0);
  document.querySelector('#voice-widget-count').textContent = String(participants.length);
  const people = document.querySelector('#voice-people');
  people.replaceChildren();
  const activeEntry = [...document.querySelectorAll('.voice-channel-entry')]
    .find((entry) => entry.querySelector('.voice-channel')?.dataset.voiceChannel === activeVoiceChannelId);
  const channelPeople = activeEntry?.querySelector('.voice-participants');
  channelPeople?.replaceChildren();

  if (participants.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'voice-empty';
    empty.textContent = 'Ninguém na sala agora';
    people.append(empty);
    if (channelPeople) channelPeople.textContent = 'Ninguém na sala';
  }

  participants.forEach((participant, index) => {
    const isSelf = participant.id === voiceRoom.peerId;
    const color = isSelf ? 'self' : ['purple', 'orange', 'blue'][index % 3];
    const initial = participant.name.trim().charAt(0).toUpperCase() || '?';

    const row = document.createElement('div');
    row.className = 'voice-person';
    const rowAvatar = document.createElement('span');
    rowAvatar.className = `avatar mini ${color}${isSelf ? ' profile-avatar' : ''}`;
    rowAvatar.textContent = initial;
    if (isSelf && currentProfile.avatar) setImagePreview(rowAvatar, currentProfile.avatar, initial, currentProfile.avatarCrop);
    if (isSelf) setPresenceIndicator(rowAvatar, currentAccount ? normalizePresenceStatus(currentProfile.presenceStatus) : 'offline');
    const name = document.createElement('span');
    name.textContent = participant.name;
    row.append(rowAvatar, name);
    if (participant.muted) {
      const micState = document.createElement('span');
      micState.className = 'muted-microphone-indicator';
      micState.title = 'Microfone silenciado';
      micState.setAttribute('aria-label', 'Microfone silenciado');
      micState.append(createMicrophoneIcon(true));
      row.append(micState);
    } else if (participant.speaking) {
      const speakingState = document.createElement('span');
      speakingState.className = 'speaking-audio-indicator';
      speakingState.title = 'Falando';
      speakingState.setAttribute('aria-label', 'Falando');
      speakingState.append(createSpeakingIcon());
      row.append(speakingState);
    }
    people.append(row);
    if (channelPeople) channelPeople.append(row.cloneNode(true));
  });

  document.querySelector('#voice-widget-summary').textContent = participants.length
    ? `${participants.length} ${participants.length === 1 ? 'pessoa' : 'pessoas'} na conversa`
    : 'Sala livre, entre para conversar';
  document.querySelector('#voice-status-detail').textContent = `${participants.length} na sala`;
  renderCallParticipants(participants);
  renderVoiceCallView();
}

function renderCallParticipants(participants = []) {
  const list = document.querySelector('#voice-call-participants');
  if (!list) return;
  list.replaceChildren();
  list.dataset.count = String(participants.length);
  participants.forEach((participant, index) => {
    const isSelf = participant.id === voiceRoom.peerId;
    const tile = document.createElement('article');
    tile.className = `voice-call-tile tone-${index % 4}${participant.speaking ? ' speaking' : ''}`;
    const avatar = document.createElement('div'); avatar.className = 'avatar voice-call-avatar';
    setImagePreview(avatar, isSelf ? currentProfile.avatar : '', (participant.name || '?').trim().slice(0, 1).toUpperCase(), isSelf ? currentProfile.avatarCrop : null);
    const name = document.createElement('strong'); name.className = 'voice-call-person-name';
    name.textContent = `${participant.name || 'Participante'}${isSelf ? ' (você)' : ''}`;
    const state = document.createElement('span'); state.className = 'voice-call-person-state';
    if (participant.muted) { state.append(createMicrophoneIcon(true)); state.title = 'Microfone silenciado'; }
    else if (participant.speaking) { state.append(createSpeakingIcon()); state.title = 'Falando'; }
    tile.append(avatar, name, state); list.append(tile);
  });
  const channel = getSelectedVoiceChannel();
  const connectedHere = Boolean(voiceRoom.joined && activeVoiceCommunityId === currentCommunityId && activeVoiceChannelId === channel?.id);
  const connectingHere = Boolean(voiceRoom.joining && activeVoiceCommunityId === currentCommunityId && activeVoiceChannelId === channel?.id);
  const empty = document.querySelector('#voice-call-empty');
  empty.hidden = participants.length > 0;
  empty.textContent = connectingHere ? 'Conectando à sala…' : connectedHere ? 'Aguardando outras pessoas.' : 'Entre na chamada para conversar por voz.';
}

function renderVoiceCallView() {
  const view = document.querySelector('#voice-call-view');
  if (!view) return;
  view.hidden = !voiceCallViewActive;
  messageScroll.hidden = voiceCallViewActive;
  const channel = getSelectedVoiceChannel();
  const connectedHere = Boolean(voiceRoom.joined && activeVoiceCommunityId === currentCommunityId && activeVoiceChannelId === channel?.id);
  const connectingHere = Boolean(voiceRoom.joining && activeVoiceCommunityId === currentCommunityId && activeVoiceChannelId === channel?.id);
  const participantsCount = connectedHere ? voiceRoom.participants.size + 1 + testBotVoiceManager.participants.length : 0;
  document.querySelector('#voice-call-title').textContent = channel?.name || 'Canal de voz';
  document.querySelector('#voice-call-status').textContent = connectingHere
    ? 'Conectando ao canal…'
    : connectedHere
      ? `${participantsCount} ${participantsCount === 1 ? 'pessoa conectada' : 'pessoas conectadas'}${voiceRoom.muted ? ' · microfone silenciado' : ''}`
      : 'Entre na chamada para conversar por voz.';
  const join = document.querySelector('#voice-call-join'); join.hidden = connectedHere || connectingHere; join.disabled = !channel;
  document.querySelector('#voice-call-cancel').hidden = !connectingHere;
  const mute = document.querySelector('#voice-call-mute');
  mute.disabled = !connectedHere || micActivationPending;
  mute.setAttribute('aria-pressed', String(voiceRoom.muted));
  mute.setAttribute('aria-label', voiceRoom.muted ? 'Ativar microfone' : 'Silenciar microfone');
  mute.title = voiceRoom.muted ? 'Ativar microfone' : 'Silenciar microfone';
  mute.replaceChildren(micActivationPending ? document.createTextNode('…') : createMicrophoneIcon(voiceRoom.muted));
  const screen = document.querySelector('#voice-call-screen-share');
  screen.disabled = !connectedHere || screenSharePending;
  screen.setAttribute('aria-pressed', String(voiceRoom.screenSharing));
  screen.setAttribute('aria-label', voiceRoom.screenSharing ? 'Parar compartilhamento de tela' : 'Compartilhar tela');
  screen.title = voiceRoom.screenSharing ? 'Parar compartilhamento de tela' : 'Compartilhar tela';
  screen.replaceChildren(screenSharePending ? document.createTextNode('…') : createScreenShareIcon());
  document.querySelector('#voice-call-leave').disabled = !connectedHere;
}

function updateVoiceState(state) {
  const active = state === 'joined';
  const joining = state === 'connecting';
  if (state === 'left') testBotVoiceManager.leaveAll();
  voiceStatus.classList.toggle('hidden', !active);
  document.querySelector('#voice-widget-name').textContent = getActiveVoiceChannel()?.name.toLocaleUpperCase() || 'VOZ';
  document.querySelector('#voice-status-title').textContent = active
    ? voiceRoom.muted ? 'Conectado · silenciado' : 'Conectado à sala de voz'
    : '';
  const widgetJoin = document.querySelector('#widget-join');
  widgetJoin.disabled = active || joining;
  widgetJoin.textContent = active ? 'Você está na sala' : joining ? 'Conectando…' : 'Entrar na conversa →';
  micButton.disabled = !active || micActivationPending;
  if (currentView === 'community') {
    renderVoiceChannels();
  }
  renderVoiceCallView();
  if (active) renderMicrophoneButton();
}

const voiceRoom = new VoiceRoom({
  onState: updateVoiceState,
  onParticipants: renderVoiceParticipants,
  onLocalSpeaking: (speaking) => testBotVoiceManager.hearUser(speaking),
  onScreenShare: updateScreenShare,
  onError: (error) => showToast(error.message),
});

async function toggleScreenShare() {
  if (!voiceRoom.joined || screenSharePending) return;
  screenSharePending = true;
  renderVoiceCallView();
  try {
    if (voiceRoom.screenSharing) await voiceRoom.stopScreenShare();
    else await voiceRoom.startScreenShare(screenSharePreferences);
  } catch (error) {
    if (error.name !== 'AbortError') {
      const messages = {
        NotAllowedError: 'O compartilhamento foi cancelado ou bloqueado pelo Windows.',
        NotFoundError: 'Nenhuma tela ou janela disponível para compartilhar.',
        NotReadableError: 'Não foi possível capturar essa tela. Tente escolher outra janela.',
      };
      showToast(messages[error.name] ?? error.message ?? 'Não foi possível compartilhar a tela.');
    }
  } finally {
    screenSharePending = false;
    renderVoiceCallView();
  }
}

async function startVoiceCall(channel = getSelectedVoiceChannel()) {
  if (!channel) { showToast('Crie um canal de voz antes de entrar.'); return; }
  activeVoiceChannelId = channel.id;
  selectedVoiceChannelId = channel.id;
  activeVoiceCommunityId = currentCommunityId;
  renderVoiceChannels();
  renderVoiceCallView();
  try {
    const community = communities.find((item) => item.id === currentCommunityId);
    const name = community?.nicknames?.[currentProfile.username]?.trim() || currentProfile.displayName || `@${currentProfile.username}`;
    await voiceRoom.join(channel.inviteCode, name, audioPreferences);
    showToast(`Você entrou em ${channel.name}, silenciado.`);
  } catch (error) {
    if (error.name === 'AbortError') return;
    const messages = {
      NotAllowedError: 'Permissão do microfone negada. Confira as permissões do Windows e do app.',
      NotFoundError: 'Nenhum microfone disponível foi encontrado.',
      NotReadableError: 'O microfone está ocupado ou não pôde ser aberto.',
      OverconstrainedError: 'O microfone escolhido não está disponível. Abra as configurações de áudio e selecione outro.',
      PermissionTimeoutError: 'O pedido de permissão do microfone não respondeu. Confira se apareceu uma janela do Windows e tente de novo.',
    };
    showToast(messages[error.name] ?? error.message ?? 'Não foi possível entrar no canal de voz.');
  }
}

function handleVoiceJoinAction(channel = getSelectedVoiceChannel()) {
  if (voiceRoom.joining) {
    if (activeVoiceCommunityId === currentCommunityId && activeVoiceChannelId === channel?.id) return;
    voiceRoom.cancelJoin();
  }
  if (voiceRoom.joined) {
    if (activeVoiceCommunityId === currentCommunityId && activeVoiceChannelId === channel?.id) return;
    voiceRoom.leave();
  }
  startVoiceCall(channel);
}

function openVoiceChannel(channel) {
  if (!channel) return;
  selectedVoiceChannelId = channel.id;
  voiceCallViewActive = true;
  document.querySelector('#composer-wrap').hidden = true;
  document.querySelector('#channel-list').querySelectorAll('.channel').forEach((item) => item.classList.remove('active'));
  updateConversationHeader(channel.name, 'Canal de voz', '');
  renderVoiceChannels(); renderVoiceCallView();
  handleVoiceJoinAction(channel);
}

function leaveVoiceCall() {
  voiceRoom.leave();
  renderMicrophoneButton();
  showToast('Você saiu do canal de voz.');
}

function renderMicrophoneButton() {
  if (micActivationPending) {
    micButton.replaceChildren();
    micButton.textContent = '…';
    micButton.setAttribute('aria-label', 'Aguardando permissão do microfone');
    micButton.title = 'Aguardando permissão do microfone';
    micButton.setAttribute('aria-pressed', 'true');
    renderVoiceCallView();
    return;
  }
  const muted = voiceRoom.muted;
  micButton.replaceChildren(createMicrophoneIcon(muted));
  micButton.setAttribute('aria-label', muted ? 'Ativar microfone' : 'Silenciar microfone');
  micButton.setAttribute('aria-pressed', String(muted));
  micButton.title = muted ? 'Ativar microfone' : 'Silenciar microfone';
  renderVoiceCallView();
}

async function toggleMicrophone() {
  if (!voiceRoom.joined || micActivationPending) return;
  if (voiceRoom.muted) {
    const hasLiveMicrophone = voiceRoom.localStream?.getAudioTracks().some((track) => track.readyState === 'live');
    micActivationPending = true;
    micButton.disabled = true;
    renderMicrophoneButton();
    try {
      if (!hasLiveMicrophone) await voiceRoom.setInputDevice(audioPreferences.inputDeviceId);
      voiceRoom.setMuted(false);
      showToast('Microfone ativado.');
    } catch (error) {
      const message = error.name === 'NotAllowedError'
        ? 'Permissão do microfone negada. Você continua silenciado.'
        : error.name === 'NotFoundError' || error.name === 'OverconstrainedError'
          ? 'Microfone indisponível. Escolha outro nas configurações de áudio.'
          : error.name === 'PermissionTimeoutError'
            ? 'A permissão do microfone não respondeu. Você continua silenciado; tente novamente.'
          : 'Não foi possível ativar o microfone. Você continua silenciado.';
      showToast(message);
    } finally {
      micActivationPending = false;
      micButton.disabled = !voiceRoom.joined;
    }
  } else {
    voiceRoom.setMuted(true);
    showToast('Microfone silenciado.');
  }
  renderMicrophoneButton();
}

const communitiesStorageBaseKey = 'voxen.communities';
const messagesStorageBaseKey = 'voxen.localMessages';
const LOCAL_THEME_KEY = 'voxen.localTheme';
const TEST_BOT_STATE_BASE_KEY = 'voxen.testBots';
let communitiesStorageKey = communitiesStorageBaseKey;
let messagesStorageKey = messagesStorageBaseKey;
let localThemeStorageKey = LOCAL_THEME_KEY;
let testBotStateStorageKey = TEST_BOT_STATE_BASE_KEY;
function loadTestBotState() {
  try {
    const saved = JSON.parse(localStorage.getItem(testBotStateStorageKey) ?? '{}');
    const knownBots = new Set(TEST_BOTS.map((bot) => bot.id));
    const cleanList = (list) => Array.isArray(list) ? [...new Set(list.filter((id) => knownBots.has(id)))] : [];
    const communities = saved.communities && typeof saved.communities === 'object' ? saved.communities : {};
    return {
      dms: cleanList(saved.dms),
      communities: Object.fromEntries(Object.entries(communities).map(([id, list]) => [id, cleanList(list)])),
    };
  } catch { return { dms: [], communities: {} }; }
}
let testBotState = loadTestBotState();
function saveTestBotState() { localStorage.setItem(testBotStateStorageKey, JSON.stringify(testBotState)); }
function testBotById(id) { return TEST_BOTS.find((bot) => bot.id === id) ?? null; }
function getTestBotFriend(bot) {
  return { id: `testbot:${bot.id}`, displayName: bot.name, username: bot.id.replace('-', '_'), tag: 'BOT', avatar: '', isTestBot: true, botId: bot.id };
}
let profileStorageKey = 'voxen.profile';
const profileMediaDbName = 'voxen.profile-media';
const ACCOUNT_TOKEN_KEY = 'voxen.accountToken';
const ACCOUNT_API = window.VOXEN_SERVER_CONFIG?.apiBase || 'http://127.0.0.1:17315/api';
let accountEmailVisible = false;
let friendsState = { friends: [], incoming: [], outgoing: [] };
let activeDmUser = null;
let dmRefreshTimer = 0;
let friendsRefreshTimer = 0;
let dmMessageSignature = '';
let communityMessageRefreshTimer = 0;
let communityMessagesSignature = '';
let activeCloudMessageIds = new Set();
let messageHistoryPage = { key: '', hasMore: false, cursor: null, loading: false, loaded: false };
let conversationSocket = null;
let conversationSocketRetryTimer = 0;
let conversationSocketAttempts = 0;
let communityUnreadCounts = {};
const lastReadSubmitted = new Map();
let profileBannerUrl = '';
let profileBannerDraftUrl = '';
let profileBannerDraftBlob = null;
let profileBannerRemoved = false;
let profileBannerDbPromise = null;
let gameActivity = null;
let lastGameActivityHeartbeat = 0;
let lastDetectedGameId = undefined;
let gameActivityTimer = 0;
let gamePresenceRefreshTimer = 0;
let presenceHeartbeatTimer = 0;
localStorage.removeItem('voxen.dmContacts');
let currentProfile = loadProfile();
function normalizeThemeColor(value, fallback) { return /^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? value : fallback; }
function mixThemeColor(foreground, background, foregroundWeight, alpha = 1) {
  const first = foreground.slice(1).match(/../g).map((value) => parseInt(value, 16));
  const second = background.slice(1).match(/../g).map((value) => parseInt(value, 16));
  const channels = first.map((value, index) => Math.round(value * foregroundWeight + second[index] * (1 - foregroundWeight)));
  return alpha >= 1 ? `rgb(${channels.join(', ')})` : `rgba(${channels.join(', ')}, ${alpha})`;
}
function themeButtonTextColor(hex) {
  const parts = hex.slice(1).match(/../g).map((value) => parseInt(value, 16) / 255);
  const linear = parts.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  return luminance > 0.43 ? '#211a2a' : '#fffafd';
}
function themeColorLuminance(hex) {
  const channels = hex.slice(1).match(/../g).map((value) => parseInt(value, 16) / 255);
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function normalizeLocalTheme(value = {}) {
  return {
    name: ['neptune', 'galact', 'cute', 'custom'].includes(value.name) ? value.name : 'galact',
    base: normalizeThemeColor(value.base, '#22202a'),
    accent: normalizeThemeColor(value.accent, '#ad91ff'),
    backgroundId: typeof value.backgroundId === 'string' && /^local-theme-background(?::[\da-f-]{36})?$/i.test(value.backgroundId) ? value.backgroundId : '',
    backgroundType: value.backgroundType === 'video' ? 'video' : 'image',
  };
}
function loadLocalTheme(storageKey = localThemeStorageKey) {
  try { return normalizeLocalTheme(JSON.parse(localStorage.getItem(storageKey) || '{}')); }
  catch { return normalizeLocalTheme(); }
}
let localTheme = loadLocalTheme();
let themeBackgroundUrl = '';
let themeBackgroundDraftUrl = '';
let themeBackgroundDraftBlob = null;
let themeBackgroundRemoved = false;
let themeBackgroundPreviewUrl = '';
let themeBackgroundDraftType = 'image';
let communities = loadCommunities();
let localMessages = loadLocalMessages();
let cloudOwnedCommunityIds = new Set();
let communitySyncTimer = 0;
let communitySyncQueue = Promise.resolve();
let currentCommunityId = null;
let currentView = 'empty';
let activeConversationKey = null;
let activeVoiceCommunityId = null;
let activeVoiceChannelId = null;
let selectedVoiceChannelId = null;
let voiceCallViewActive = false;
let editingVoiceChannelId = null;
const messageScroll = document.querySelector('#message-scroll');

function loadProfile(storageKey = profileStorageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return {
      displayName: typeof saved.displayName === 'string' && saved.displayName.trim() ? saved.displayName.trim() : 'Você',
      username: typeof saved.username === 'string' && /^[a-z0-9_]{3,24}$/.test(saved.username) ? saved.username : 'voxen',
      birthDate: typeof saved.birthDate === 'string' ? saved.birthDate : '',
      bio: typeof saved.bio === 'string' ? saved.bio.slice(0, 160) : '',
      presenceStatus: normalizePresenceStatus(saved.presenceStatus),
      avatar: typeof saved.avatar === 'string' && saved.avatar.startsWith('data:image/') ? saved.avatar : '',
      avatarCrop: normalizeCrop(saved.avatarCrop),
      bannerId: typeof saved.bannerId === 'string' ? saved.bannerId : '',
      bannerType: saved.bannerType === 'video' ? 'video' : 'image',
      bannerCrop: normalizeCrop(saved.bannerCrop),
      bannerEffect: normalizeBannerEffect(saved.bannerEffect),
    };
  } catch {
    return { displayName: 'Você', username: 'voxen', birthDate: '', bio: '', presenceStatus: 'online', avatar: '', avatarCrop: normalizeCrop(), bannerId: '', bannerType: 'image', bannerCrop: normalizeCrop(), bannerEffect: 'gradient' };
  }
}
function normalizePresenceStatus(value) { return ['online', 'dnd', 'idle', 'ghost'].includes(value) ? value : 'online'; }
function setPresenceIndicator(element, status, titlePrefix = '') {
  if (!element) return;
  const normalized = ['online', 'dnd', 'idle', 'ghost', 'offline'].includes(status) ? status : 'offline';
  const labels = { online: 'Online', dnd: 'Não perturbe', idle: 'Ausente', ghost: 'Offline', offline: 'Offline' };
  element.classList.add('presence-avatar');
  element.dataset.presence = normalized;
  element.title = `${titlePrefix}${labels[normalized]}`;
}
function saveProfile() { localStorage.setItem(profileStorageKey, JSON.stringify(currentProfile)); }
async function accountRequest(path, options = {}) {
  const token = localStorage.getItem(ACCOUNT_TOKEN_KEY);
  const response = await fetch(`${ACCOUNT_API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error(data.error || `Erro ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}
async function sendPresenceHeartbeat(online = true) {
  if (!currentAccount) return;
  try {
    await accountRequest('/me/presence', {
      method: 'POST', body: JSON.stringify({ online, status: normalizePresenceStatus(currentProfile.presenceStatus) }),
    });
  } catch {
    /* Presence expires automatically if the account server is unreachable. */
  }
  refreshOwnPresenceIndicators();
}
function accountErrorMessage(error) {
  const messages = {
    invalid_credentials: 'E-mail ou senha incorretos.', login_required: 'Entre na sua conta para usar essa função.',
    invalid_current_password: 'A senha atual está incorreta.',
    invalid_email: 'Digite um e-mail válido.', invalid_password: 'A senha precisa ter entre 8 e 128 caracteres.',
    email_taken: 'Já existe uma conta com esse e-mail.', username_taken: 'Esse @ já está sendo usado.',
    invalid_username: 'O @ deve ter de 3 a 24 letras, números ou _.', invalid_display_name: 'O nome precisa ter até 32 caracteres.',
    invalid_avatar: 'A foto de perfil não pôde ser sincronizada. Escolha uma imagem menor.',
    request_too_large: 'Os dados enviados excederam o limite. Tente uma foto menor.', server_error: 'O servidor do VOXEN não conseguiu concluir a solicitação.',
    creator_setup_required: 'O servidor ainda está sendo configurado pelo criador.', creator_registration_required: 'A conta do criador precisa ser criada primeiro.',
    rate_limited: 'Muitas tentativas seguidas. Aguarde um minuto e tente de novo.',
    account_banned: 'Esta conta foi banida do VOXEN.', admin_required: 'Só a conta criadora #0 pode usar estas ferramentas.',
    cannot_ban_creator: 'A conta criadora #0 não pode ser banida.', invalid_ban_state: 'A ação de banimento é inválida.',
    user_not_found: 'Não encontrei uma conta com esse @ ou #.', cannot_add_self: 'Você não pode adicionar sua própria conta.',
    already_friends: 'Essa pessoa já está na sua lista de amigos.', request_already_sent: 'O pedido já foi enviado.',
    friendship_required: 'Vocês precisam ser amigos para conversar.',
    invalid_message_id: 'Não foi possível preparar o envio da mensagem. Tente novamente.',
    message_id_conflict: 'Não foi possível confirmar esta mensagem com segurança. Tente novamente.',
    community_membership_required: 'Você precisa entrar no servidor para ver esse conteúdo.',
    community_owner_required: 'Só o dono do servidor pode alterar essas configurações.',
    community_not_found: 'Esse servidor não existe mais.', community_id_taken: 'Esse servidor já está sincronizado.',
    invalid_invite: 'O código de convite é inválido.', invite_expired: 'Esse convite expirou ou não existe mais.',
    invalid_channel: 'Os dados de um canal são inválidos.', too_many_channels: 'Esse servidor atingiu o limite de canais.',
    channel_not_found: 'Esse canal não existe mais.', invalid_community_name: 'O nome do servidor precisa ter até 64 caracteres.',
    invalid_report_target: 'Não é possível denunciar essa conta.', invalid_report_reason: 'Escolha um motivo válido para a denúncia.',
    invalid_report_context: 'Essa mensagem não pertence à pessoa que você selecionou.', report_context_forbidden: 'Só é possível denunciar amigos ou pessoas da mesma comunidade.',
    report_details_too_long: 'Os detalhes da denúncia devem ter até 1000 caracteres.', report_rate_limited: 'Você enviou muitas denúncias recentemente. Tente mais tarde.',
    community_sync_pending: 'O servidor ainda está sincronizando. Tente enviar a mensagem novamente em instantes.',
  };
  if (error instanceof TypeError) return 'Não consegui conectar ao servidor do VOXEN. Verifique sua conexão e tente novamente.';
  return messages[error.message] || error.message || 'Não foi possível concluir a ação.';
}
function closeConversationSocket() {
  clearTimeout(conversationSocketRetryTimer);
  conversationSocketRetryTimer = 0;
  const socket = conversationSocket;
  conversationSocket = null;
  if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
}
function scheduleConversationSocketRetry() {
  if (!currentAccount || conversationSocketRetryTimer) return;
  const delay = Math.min(30_000, 1000 * (2 ** Math.min(conversationSocketAttempts, 5)));
  conversationSocketAttempts += 1;
  conversationSocketRetryTimer = window.setTimeout(() => {
    conversationSocketRetryTimer = 0;
    connectConversationSocket();
  }, delay);
}
function connectConversationSocket() {
  closeConversationSocket();
  if (!currentAccount) return;
  const token = localStorage.getItem(ACCOUNT_TOKEN_KEY);
  if (!token || typeof WebSocket === 'undefined') return;
  const socketUrl = new URL(`/chat/${encodeURIComponent(currentAccount.id)}`, ACCOUNT_API);
  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket;
  try { socket = new WebSocket(socketUrl); }
  catch { scheduleConversationSocketRetry(); return; }
  conversationSocket = socket;
  socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'auth', token })));
  socket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'ready') { conversationSocketAttempts = 0; return; }
    if (message.type === 'dm-message') {
      if (currentView === 'dm' && activeDmUser && [message.fromId, message.toId].includes(activeDmUser.id)) {
        refreshDirectConversation().catch(() => {});
      }
      refreshFriends().catch(() => {});
      return;
    }
    if (message.type === 'community-message' && currentCommunityId === message.communityId) {
      refreshCommunityUnread(message.communityId).catch(() => {});
      if (currentView === 'community' && `text-${document.querySelector('.channel.active')?.dataset.channel}` === message.channelId) {
        refreshCommunityMessages(false).catch(() => {});
      }
    }
  });
  socket.addEventListener('close', () => {
    if (conversationSocket !== socket) return;
    conversationSocket = null;
    scheduleConversationSocketRetry();
  });
  socket.addEventListener('error', () => socket.close());
}
function applyAccountUser(user) {
  currentAccount = user;
  if (user.presenceSetting) currentProfile.presenceStatus = normalizePresenceStatus(user.presenceSetting);
  gameActivity = user.activity || null;
  currentProfile = {
    ...currentProfile,
    displayName: user.displayName, username: user.username, bio: user.bio || '',
    tag: user.tag, email: user.email || currentProfile.email || '',
    avatar: typeof user.avatar === 'string' ? user.avatar : currentProfile.avatar,
  };
  saveProfile(); updateProfileAppearance(); profileFieldsLoaded = false; updateTestBotAccess();
}
async function startAccountSession(data) {
  localStorage.setItem(ACCOUNT_TOKEN_KEY, data.token);
  await activateAccountLocalStorage(data.user);
  profileStorageKey = `voxen.profile.${data.user.id}`;
  currentProfile = loadProfile(profileStorageKey);
  applyAccountUser(data.user);
  conversationSocketAttempts = 0;
  connectConversationSocket();
  document.querySelector('#account-dialog').close();
  document.querySelector('#account-logout').hidden = false;
  sendPresenceHeartbeat();
  await refreshFriends();
  refreshGameActivity();
  await syncCloudCommunities().catch((error) => showToast(accountErrorMessage(error)));
  if (currentView === 'dm') { clearInterval(friendsRefreshTimer); friendsRefreshTimer = window.setInterval(refreshFriends, 6000); }
  showToast(`Conectado como @${currentAccount.username}#${currentAccount.tag}.`);
}
async function restoreAccountSession() {
  if (!localStorage.getItem(ACCOUNT_TOKEN_KEY)) return;
  try {
    const { user } = await accountRequest('/me');
    await activateAccountLocalStorage(user);
    profileStorageKey = `voxen.profile.${user.id}`;
    currentProfile = loadProfile(profileStorageKey);
    applyAccountUser(user);
    conversationSocketAttempts = 0;
    connectConversationSocket();
    document.querySelector('#account-logout').hidden = false;
    sendPresenceHeartbeat();
    await refreshFriends();
    refreshGameActivity();
    await syncCloudCommunities();
  } catch (error) {
    // An offline/unreachable server is not proof that the saved session is invalid.
    // Keep its token so a temporary outage cannot silently log the user out.
    if (error?.status === 401 || error?.status === 403) {
      localStorage.removeItem(ACCOUNT_TOKEN_KEY);
      currentAccount = null;
      updateTestBotAccess();
    } else {
      showToast('Servidor VOXEN indisponível. Sua sessão foi preservada; tente novamente quando ele estiver online.');
    }
  }
}
function normalizeCrop(value) {
  const clamp = (number, fallback, min, max) => Number.isFinite(Number(number)) ? Math.min(max, Math.max(min, Number(number))) : fallback;
  return { x: clamp(value?.x, 50, 0, 100), y: clamp(value?.y, 50, 0, 100), zoom: clamp(value?.zoom, 100, 50, 200) };
}
function normalizeBannerEffect(value) { return ['none', 'gradient', 'blur'].includes(value) ? value : 'gradient'; }
function applyMediaCrop(element, crop) {
  const normalized = normalizeCrop(crop);
  element.style.objectPosition = `${normalized.x}% ${normalized.y}%`;
  element.style.transform = `scale(${normalized.zoom / 100})`;
  element.style.transformOrigin = `${normalized.x}% ${normalized.y}%`;
}
function openProfileMediaDb() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('O armazenamento de mídia não está disponível neste app.'));
  if (!profileBannerDbPromise) profileBannerDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(profileMediaDbName, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('banners')) db.createObjectStore('banners', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('theme-backgrounds')) db.createObjectStore('theme-backgrounds', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Não foi possível abrir o armazenamento do banner.'));
  });
  return profileBannerDbPromise;
}
async function saveBannerBlob(id, blob) {
  const db = await openProfileMediaDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('banners', 'readwrite');
    transaction.objectStore('banners').put({ id, blob });
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Não foi possível salvar o banner.'));
    transaction.onabort = () => reject(transaction.error || new Error('O salvamento do banner foi cancelado.'));
  });
}
async function loadBannerBlob(id) {
  const db = await openProfileMediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('banners', 'readonly').objectStore('banners').get(id);
    request.onsuccess = () => resolve(request.result?.blob || null);
    request.onerror = () => reject(request.error || new Error('Não foi possível carregar o banner.'));
  });
}
async function deleteBannerBlob(id) {
  if (!id) return;
  const db = await openProfileMediaDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('banners', 'readwrite');
    transaction.objectStore('banners').delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Não foi possível remover o banner antigo.'));
  });
}
function themeBackgroundStorageId(user = currentAccount) {
  return user?.id ? `local-theme-background:${user.id}` : 'local-theme-background';
}
async function saveThemeBackgroundBlob(blob) {
  const db = await openProfileMediaDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('theme-backgrounds', 'readwrite');
    transaction.objectStore('theme-backgrounds').put({ id: themeBackgroundStorageId(), blob });
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Não foi possível salvar o fundo personalizado.'));
    transaction.onabort = () => reject(transaction.error || new Error('O salvamento do fundo foi cancelado.'));
  });
}
async function loadThemeBackgroundBlob() {
  const db = await openProfileMediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('theme-backgrounds', 'readonly').objectStore('theme-backgrounds').get(themeBackgroundStorageId());
    request.onsuccess = () => resolve(request.result?.blob || null);
    request.onerror = () => reject(request.error || new Error('Não foi possível carregar o fundo personalizado.'));
  });
}
async function deleteThemeBackgroundBlob() {
  const db = await openProfileMediaDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('theme-backgrounds', 'readwrite');
    transaction.objectStore('theme-backgrounds').delete(themeBackgroundStorageId());
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Não foi possível remover o fundo personalizado.'));
  });
}
function saveLocalTheme() {
  localStorage.setItem(localThemeStorageKey, JSON.stringify(localTheme));
}
function applyLocalTheme(theme = localTheme, persist = true) {
  localTheme = normalizeLocalTheme(theme);
  const root = document.documentElement;
  root.dataset.colorTheme = localTheme.name;
  root.style.setProperty('--theme-custom-base', localTheme.base);
  root.style.setProperty('--theme-custom-accent', localTheme.accent);
  root.style.setProperty('--theme-custom-button-text', themeButtonTextColor(localTheme.accent));
  root.style.setProperty('--theme-custom-muted', themeColorLuminance(localTheme.base) > 0.42 ? '#ece9f0' : '#aaa6b3');
  if (localTheme.name === 'custom') {
    root.style.setProperty('--theme-main', mixThemeColor(localTheme.base, '#101114', 0.13, 0.94));
    root.style.setProperty('--theme-sidebar', mixThemeColor(localTheme.base, '#17181d', 0.18, 0.94));
    root.style.setProperty('--theme-surface', mixThemeColor(localTheme.base, '#202126', 0.24, 0.96));
    root.style.setProperty('--theme-surface-2', mixThemeColor(localTheme.base, '#282431', 0.27, 0.97));
    root.style.setProperty('--theme-line', mixThemeColor(localTheme.accent, '#34313d', 0.2));
    root.style.setProperty('--theme-accent-soft', mixThemeColor(localTheme.accent, '#211e27', 0.18));
  } else {
    for (const property of ['--theme-main', '--theme-sidebar', '--theme-surface', '--theme-surface-2', '--theme-line', '--theme-accent-soft']) root.style.removeProperty(property);
  }
  document.querySelectorAll('[data-color-theme]').forEach((button) => {
    const selected = button.dataset.colorTheme === localTheme.name;
    button.setAttribute('aria-pressed', String(selected));
    button.classList.toggle('selected', selected);
  });
  const custom = document.querySelector('#custom-theme-settings');
  if (custom) custom.hidden = localTheme.name !== 'custom';
  if (persist) saveLocalTheme();
  renderThemeWallpaper().catch(() => {});
}
async function renderThemeWallpaper() {
  const layer = document.querySelector('#theme-wallpaper');
  if (!layer) return;
  layer.replaceChildren();
  document.documentElement.removeAttribute('data-custom-wallpaper');
  if (localTheme.name !== 'custom' || !localTheme.backgroundId) {
    if (themeBackgroundUrl) URL.revokeObjectURL(themeBackgroundUrl);
    themeBackgroundUrl = '';
    return;
  }
  const blob = await loadThemeBackgroundBlob();
  if (!blob || localTheme.name !== 'custom') return;
  if (themeBackgroundUrl) URL.revokeObjectURL(themeBackgroundUrl);
  themeBackgroundUrl = URL.createObjectURL(blob);
  const media = document.createElement(localTheme.backgroundType === 'video' ? 'video' : 'img');
  media.src = themeBackgroundUrl;
  if (media instanceof HTMLVideoElement) { media.autoplay = true; media.loop = true; media.muted = true; media.playsInline = true; }
  else media.alt = '';
  layer.append(media);
  document.documentElement.setAttribute('data-custom-wallpaper', 'true');
}
applyLocalTheme(localTheme, false);
function setImagePreview(element, image, fallback, crop = null) {
  element.replaceChildren();
  if (image) {
    const img = document.createElement('img'); img.src = image; img.alt = ''; applyMediaCrop(img, crop); element.append(img);
  } else element.textContent = fallback;
}
function appendBannerTransition(element, effect) {
  element.dataset.bannerEffect = effect;
  if (effect !== 'blur') return;
  const transition = document.createElement('div');
  transition.className = 'banner-transition with-blur';
  transition.setAttribute('aria-hidden', 'true');
  element.append(transition);
}
function setBannerPreview(element, url, type, crop, effect = 'gradient') {
  element.replaceChildren();
  if (!url) { const empty = document.createElement('span'); empty.textContent = 'Prévia do banner'; element.append(empty); return; }
  const media = document.createElement(type === 'video' ? 'video' : 'img');
  media.src = url;
  if (type === 'video') { media.autoplay = true; media.loop = true; media.muted = true; media.playsInline = true; }
  else media.alt = 'Prévia do banner do perfil';
  applyMediaCrop(media, crop); element.append(media); appendBannerTransition(element, effect);
}
async function readImageFile(file) {
  if (!file) return '';
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem.');
  if (file.size > 8 * 1024 * 1024) throw new Error('A imagem precisa ter até 8 MB.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/webp', 0.78);
}
function updateProfileAppearance() {
  document.querySelector('#profile-display-name').textContent = currentProfile.displayName;
  document.querySelector('#profile-at-handle').textContent = `@${currentProfile.username}`;
  document.querySelector('#profile-discriminator').textContent = currentAccount?.tag ? `#${currentAccount.tag}` : '';
  const accountStatus = document.querySelector('#profile-account-status');
  accountStatus.textContent = '';
  accountStatus.hidden = true;
  const privateBio = document.querySelector('#profile-private-bio');
  privateBio.textContent = currentProfile.bio || '';
  privateBio.hidden = !currentProfile.bio;
  const accountButton = document.querySelector('#account-open');
  if (accountButton) accountButton.textContent = currentAccount ? 'Trocar de conta' : 'Entrar ou criar conta';
  renderAccountSettings();
  const profileAvatar = document.querySelector('#profile-avatar-small');
  setImagePreview(profileAvatar, currentProfile.avatar, currentProfile.displayName[0].toUpperCase(), currentProfile.avatarCrop);
  setPresenceIndicator(profileAvatar, currentAccount ? normalizePresenceStatus(currentProfile.presenceStatus) : 'offline');
  if (currentView === 'community') renderMembers();
  refreshProfileBanner();
}
function refreshOwnPresenceIndicators() {
  const status = currentAccount ? normalizePresenceStatus(currentProfile.presenceStatus) : 'offline';
  setPresenceIndicator(document.querySelector('#profile-avatar-small'), status);
  document.querySelectorAll('.member-profile-avatar,.member-profile-avatar-inline').forEach((avatar) => setPresenceIndicator(avatar, status));
  const profileDialog = document.querySelector('#profile-detail-dialog');
  if (profileDialog?.open && profileDialog.dataset.profileId === (currentAccount?.id || 'self')) {
    setPresenceIndicator(profileDialog.querySelector('.profile-detail-avatar'), status);
  }
}
async function refreshProfileBanner() {
  if (!currentProfile.bannerId) return;
  const bannerId = currentProfile.bannerId;
  try {
    const blob = await loadBannerBlob(bannerId);
    if (!blob || currentProfile.bannerId !== bannerId) return;
    const previousUrl = profileBannerUrl;
    profileBannerUrl = URL.createObjectURL(blob);
    if (currentView === 'community') renderMembers();
    if (profileFieldsLoaded) renderProfileBannerPreview();
    if (previousUrl && previousUrl !== profileBannerDraftUrl) URL.revokeObjectURL(previousUrl);
  } catch (error) { showToast(error.message); }
}
updateProfileAppearance();

function loadCommunities() {
  try {
    const saved = JSON.parse(localStorage.getItem(communitiesStorageKey) ?? '[]');
    if (Array.isArray(saved)) return saved.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
      .map((item) => {
        const channels = Array.isArray(item.channels) ? item.channels.filter((channel) => typeof channel === 'string') : [];
        let voiceChannels = Array.isArray(item.voiceChannels)
          ? item.voiceChannels.filter((channel) => channel && typeof channel.id === 'string' && typeof channel.name === 'string')
              .map((channel) => ({
                id: channel.id,
                name: channel.name,
                inviteCode: /^[a-f0-9]{32}$/i.test(channel.inviteCode ?? '') ? channel.inviteCode.toLowerCase() : createInviteCode(),
              }))
          : [];
        if (!voiceChannels.length && typeof item.voiceRoomName === 'string') {
          voiceChannels = [{ id: `voice-${crypto.randomUUID()}`, name: item.voiceRoomName, inviteCode }];
        }
        return {
          ...item,
          channels: channels.length ? channels : ['geral'],
          voiceChannels,
          icon: typeof item.icon === 'string' && item.icon.startsWith('data:image/') ? item.icon : '',
          nicknames: item.nicknames && typeof item.nicknames === 'object' ? item.nicknames : {},
        };
      });
  } catch {}
  return [];
}
function loadLocalMessages() {
  try {
    const saved = JSON.parse(localStorage.getItem(messagesStorageKey) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    // Remove históricos da interface de demonstração anterior.
    Object.keys(saved).filter((key) => key.startsWith('dm:') || key.startsWith('server:')).forEach((key) => delete saved[key]);
    localStorage.setItem(messagesStorageKey, JSON.stringify(saved));
    return saved;
  } catch { return {}; }
}
async function copyLegacyThemeBackground(targetId) {
  if (!targetId || targetId === 'local-theme-background') return;
  const db = await openProfileMediaDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('theme-backgrounds', 'readwrite');
    const store = transaction.objectStore('theme-backgrounds');
    const request = store.get('local-theme-background');
    request.onsuccess = () => {
      if (request.result?.blob) store.put({ id: targetId, blob: request.result.blob });
    };
    request.onerror = () => reject(request.error || new Error('Não foi possível migrar o fundo personalizado.'));
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Não foi possível migrar o fundo personalizado.'));
  });
}
async function activateAccountLocalStorage(user) {
  currentAccount = user;
  profileStorageKey = `voxen.profile.${user.id}`;
  communitiesStorageKey = accountStorageKey(communitiesStorageBaseKey, user);
  messagesStorageKey = accountStorageKey(messagesStorageBaseKey, user);
  localThemeStorageKey = accountStorageKey(LOCAL_THEME_KEY, user);
  testBotStateStorageKey = accountStorageKey(TEST_BOT_STATE_BASE_KEY, user);
  audioPreferencesStorageKey = accountStorageKey(AUDIO_STORAGE_KEY, user);
  screenSharePreferencesStorageKey = accountStorageKey(SCREEN_SHARE_STORAGE_KEY, user);

  const migrationKey = `voxen.accountLocalDataMigrated.${user.id}.v1`;
  if (!localStorage.getItem(migrationKey)) {
    const isCreator = String(user.tag) === '0';
    let migratedCommunities = [];
    if (localStorage.getItem(communitiesStorageKey) === null) {
      try {
        const legacy = JSON.parse(localStorage.getItem(communitiesStorageBaseKey) || '[]');
        if (Array.isArray(legacy)) {
          migratedCommunities = legacy.filter((community) => community && (isCreator || community.ownerId === user.id));
          if (migratedCommunities.length) localStorage.setItem(communitiesStorageKey, JSON.stringify(migratedCommunities));
        }
      } catch {}
    } else {
      try { migratedCommunities = JSON.parse(localStorage.getItem(communitiesStorageKey) || '[]'); } catch {}
    }
    if (localStorage.getItem(messagesStorageKey) === null) {
      try {
        const legacy = JSON.parse(localStorage.getItem(messagesStorageBaseKey) || '{}');
        if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
          const allowedCommunityIds = new Set(migratedCommunities.map((community) => community.id));
          const migratedMessages = Object.fromEntries(Object.entries(legacy).filter(([key]) => {
            if (isCreator) return true;
            const match = key.match(/^community:([^:]+):/);
            return Boolean(match && allowedCommunityIds.has(match[1]));
          }));
          if (Object.keys(migratedMessages).length) localStorage.setItem(messagesStorageKey, JSON.stringify(migratedMessages));
        }
      } catch {}
    }
    if (localStorage.getItem(testBotStateStorageKey) === null && isCreator) {
      const legacyBots = localStorage.getItem(TEST_BOT_STATE_BASE_KEY);
      if (legacyBots) localStorage.setItem(testBotStateStorageKey, legacyBots);
    }
    if (localStorage.getItem(profileStorageKey) === null && isCreator) {
      const legacyProfile = localStorage.getItem('voxen.profile');
      if (legacyProfile) localStorage.setItem(profileStorageKey, legacyProfile);
    }
    if (localStorage.getItem(localThemeStorageKey) === null) {
      const legacyTheme = isCreator ? localStorage.getItem(LOCAL_THEME_KEY) : null;
      if (legacyTheme) {
        try {
          const theme = normalizeLocalTheme(JSON.parse(legacyTheme));
          if (theme.backgroundId === 'local-theme-background') theme.backgroundId = themeBackgroundStorageId(user);
          localStorage.setItem(localThemeStorageKey, JSON.stringify(theme));
          if (theme.backgroundId) await copyLegacyThemeBackground(theme.backgroundId).catch(() => {});
        } catch { localStorage.setItem(localThemeStorageKey, JSON.stringify(normalizeLocalTheme())); }
      }
    }
    localStorage.setItem(migrationKey, '1');
  }

  communities = loadCommunities();
  localMessages = loadLocalMessages();
  testBotState = loadTestBotState();
  localTheme = loadLocalTheme(localThemeStorageKey);
  audioPreferences = getAudioPreferences(audioPreferencesStorageKey);
  screenSharePreferences = getScreenSharePreferences(screenSharePreferencesStorageKey);
  applyLocalTheme(localTheme, false);
  await refreshAudioDevices().catch(() => {});
}
function cloudBackendEnabled() { return window.VOXEN_SERVER_CONFIG?.roomScopedSignaling === true; }
function isCommunityOwner(community) { return !community?.ownerId || community.ownerId === currentAccount?.id; }
function communityCloudPayload(community) {
  return {
    id: community.id, name: community.name, icon: community.icon || '',
    channels: community.channels || [],
    voiceChannels: (community.voiceChannels || []).map(({ id, name, inviteCode }) => ({ id, name, inviteCode })),
  };
}
async function syncCloudCommunities() {
  if (!currentAccount || !cloudBackendEnabled()) return;
  for (const community of [...communities]) {
    if (community.ownerId && community.ownerId !== currentAccount.id) continue;
    const payload = communityCloudPayload(community);
    if (!community.ownerId) {
      try {
        await accountRequest('/communities', { method: 'POST', body: JSON.stringify(payload) });
        community.ownerId = currentAccount.id; community.role = 'owner';
        cloudOwnedCommunityIds.add(community.id);
      } catch (error) {
        if (error.message !== 'community_id_taken') throw error;
        const existing = await accountRequest('/communities');
        const remote = existing.communities.find((item) => item.id === community.id);
        if (!remote) throw error;
        Object.assign(community, remote);
        if (remote.ownerId === currentAccount.id) cloudOwnedCommunityIds.add(community.id);
      }
    } else {
      await accountRequest(`/communities/${encodeURIComponent(community.id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
      cloudOwnedCommunityIds.add(community.id);
    }
  }
  for (const id of [...cloudOwnedCommunityIds]) {
    if (communities.some((community) => community.id === id)) continue;
    await accountRequest(`/communities/${encodeURIComponent(id)}`, { method: 'DELETE' });
    cloudOwnedCommunityIds.delete(id);
  }
  const result = await accountRequest('/communities');
  const remoteCommunities = Array.isArray(result.communities) ? result.communities : [];
  const remoteIds = new Set(remoteCommunities.map((item) => item.id));
  const localOnly = communities.filter((item) => !remoteIds.has(item.id));
  communities = [...remoteCommunities, ...localOnly];
  cloudOwnedCommunityIds = new Set(remoteCommunities.filter((item) => item.ownerId === currentAccount.id).map((item) => item.id));
  localStorage.setItem(communitiesStorageKey, JSON.stringify(communities));
  renderCommunityRail();
  if (currentView === 'community' && currentCommunityId) {
    const active = communities.find((item) => item.id === currentCommunityId);
    if (active) {
      document.querySelector('#community-title').textContent = active.name;
      setCommunityHeaderIcon(active);
      document.querySelector('#community-settings-open').hidden = !isCommunityOwner(active);
      document.querySelector('#add-channel').hidden = !isCommunityOwner(active);
      document.querySelector('#add-voice-channel').hidden = !isCommunityOwner(active);
      renderChannels(); renderVoiceChannels(); renderMembers();
      refreshCommunityUnread(active.id).catch(() => {});
    }
  }
}
function scheduleCloudCommunitySync() {
  if (!currentAccount || !cloudBackendEnabled()) return;
  window.clearTimeout(communitySyncTimer);
  communitySyncTimer = window.setTimeout(() => {
    communitySyncQueue = communitySyncQueue.then(() => syncCloudCommunities()).catch((error) => {
      showToast(accountErrorMessage(error));
    });
  }, 400);
}
function saveCommunities() {
  localStorage.setItem(communitiesStorageKey, JSON.stringify(communities));
  scheduleCloudCommunitySync();
}
function saveLocalMessages() { localStorage.setItem(messagesStorageKey, JSON.stringify(localMessages)); }
function getKey(communityId, channel) { return `community:${communityId}:${channel}`; }
function getSelectedVoiceChannel() {
  const community = communities.find((item) => item.id === currentCommunityId);
  return community?.voiceChannels?.find((channel) => channel.id === selectedVoiceChannelId)
    || community?.voiceChannels?.find((channel) => channel.id === activeVoiceChannelId)
    || community?.voiceChannels?.[0] || null;
}
function getActiveVoiceChannel() {
  const community = communities.find((item) => item.id === activeVoiceCommunityId);
  return community?.voiceChannels?.find((channel) => channel.id === activeVoiceChannelId) || null;
}
function displayTime(timestamp) {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
}
function isOwnMessage(record) {
  if (typeof record.isMe === 'boolean') return record.isMe;
  if (currentAccount && typeof record.userId === 'string') return record.userId === currentAccount.id;
  return record.sender === 'Você' || record.sender === currentProfile.displayName;
}
function messageSenderKey(record) {
  if (isOwnMessage(record)) return `self:${currentProfile.username}`;
  const stableId = typeof record.userId === 'string' && record.userId ? record.userId : (record.sender || '?').trim().toLocaleLowerCase();
  return `user:${stableId}`;
}
function messageTimestamp(record) {
  if (typeof record.createdAt === 'number') return record.createdAt;
  const parsed = Date.parse(record.createdAt || record.timestamp || '');
  return Number.isFinite(parsed) ? parsed : Date.now();
}
function shouldGroupMessage(record, previous) {
  if (!previous || messageSenderKey(record) !== messageSenderKey(previous)) return false;
  const difference = messageTimestamp(record) - messageTimestamp(previous);
  return difference >= 0 && difference <= 5 * 60 * 1000;
}
function makeMessage(record, grouped = false, continuesGroup = false) {
  const article = document.createElement('article');
  article.className = `message${grouped ? ' message-continuation' : ''}${continuesGroup ? ' message-group-start' : ''}`;
  const avatar = document.createElement('div');
  const isSelf = isOwnMessage(record);
  const sender = isSelf ? currentProfile.displayName : (record.sender || '?');
  avatar.className = `avatar ${isSelf ? 'self profile-avatar' : (record.color || 'purple')}`;
  avatar.textContent = sender.slice(0, 1).toUpperCase();
  const avatarSource = isSelf ? currentProfile.avatar : record.avatar;
  if (avatarSource) { const image = document.createElement('img'); image.src = avatarSource; image.alt = ''; avatar.replaceChildren(image); }
  const body = document.createElement('div');
  const meta = document.createElement('div');
  meta.className = 'message-meta';
  const name = document.createElement('strong'); name.textContent = sender;
  const time = document.createElement('span'); time.textContent = record.time || displayTime(record.createdAt || Date.now());
  if (record.editedAt) { const edited = document.createElement('small'); edited.className = 'message-edited'; edited.textContent = 'editada'; time.append(' ', edited); }
  const text = document.createElement('p'); text.textContent = record.text || '';
  meta.append(name, time); body.append(meta);
  if (record.replyTo?.text) {
    const quote = document.createElement('button'); quote.type = 'button'; quote.className = 'message-reply-preview';
    quote.textContent = `${record.replyTo.sender || 'Mensagem'}: ${record.replyTo.text}`;
    quote.title = 'Mensagem respondida';
    body.append(quote);
  }
  body.append(text);
  if (record.deliveryState) {
    const state = document.createElement('small'); state.className = `message-delivery-state ${record.deliveryState}`;
    if (record.deliveryState === 'sending') state.textContent = 'Enviando…';
    else if (record.deliveryState === 'sent') state.textContent = 'Enviado';
    else {
      state.textContent = 'Falha ao enviar';
      if (record.retryTarget) {
        const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'message-retry';
        retry.textContent = 'Tentar novamente'; retry.addEventListener('click', () => retryConversationMessage(record));
        state.append(' · ', retry);
      }
    }
    body.append(state);
  }
  if ((record.reactions || []).length > 0) {
    const reactions = document.createElement('div'); reactions.className = 'message-reactions';
    (record.reactions || []).forEach((reaction) => {
      const chip = document.createElement('button'); chip.type = 'button';
      chip.className = `reaction-chip${reaction.reacted ? ' reacted' : ''}`;
      chip.textContent = `${reaction.emoji} ${reaction.count}`;
      chip.setAttribute('aria-label', `${reaction.emoji}, ${reaction.count} reação(ões)`);
      chip.addEventListener('click', () => toggleMessageReaction(record, reaction.emoji));
      reactions.append(chip);
    });
    body.append(reactions);
  }
  article.append(avatar, body);
  article.setAttribute('aria-label', `${sender}, ${time.textContent}: ${text.textContent}`);
  article.addEventListener('contextmenu', (event) => { event.preventDefault(); showMessageContextMenu(record, event.clientX, event.clientY); });
  return article;
}
let pendingReply = null;
function setPendingReply(record) {
  pendingReply = record || null;
  const box = document.querySelector('#replying-to');
  if (!box) return;
  box.hidden = !pendingReply;
  if (pendingReply) {
    document.querySelector('#replying-to-name').textContent = isOwnMessage(pendingReply) ? currentProfile.displayName : (pendingReply.sender || 'Mensagem');
    document.querySelector('#replying-to-text').textContent = pendingReply.text || '';
    document.querySelector('#message-input').focus();
  }
}
function beginReply(record) {
  if (!record.id) { showToast('Só é possível responder a uma mensagem já sincronizada.'); return; }
  setPendingReply(record);
}
document.querySelector('#cancel-reply')?.addEventListener('click', () => setPendingReply(null));
const messageContextMenu = document.querySelector('#message-context-menu');
let contextMessage = null;
function showMessageContextMenu(record, x, y) {
  contextMessage = record;
  messageContextMenu.replaceChildren();
  const addAction = (label, action, className = '') => {
    const button = document.createElement('button'); button.type = 'button'; button.role = 'menuitem'; button.textContent = label;
    if (className) button.className = className;
    button.addEventListener('click', () => { messageContextMenu.hidden = true; action(); });
    messageContextMenu.append(button);
  };
  const addReactions = document.createElement('div'); addReactions.className = 'context-reactions';
  ['👍','❤️','😂','😮','😢','🎉'].forEach((emoji) => {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = emoji; button.title = `Reagir com ${emoji}`;
    button.addEventListener('click', () => { messageContextMenu.hidden = true; toggleMessageReaction(record, emoji); });
    addReactions.append(button);
  });
  messageContextMenu.append(addReactions);
  addAction('Responder', () => beginReply(record));
  addAction('Compartilhar', () => openMessageShare(record));
  if (isOwnMessage(record) && !String(record.userId || '').startsWith('testbot:')) {
    addAction('Editar mensagem', () => openMessageEdit(record));
    addAction('Apagar mensagem', () => openMessageDelete(record), 'destructive');
  } else if (record.userId && !String(record.userId).startsWith('testbot:')) {
    addAction('Denunciar', () => openReportDialog({
      userId: record.userId, displayName: record.sender || 'Usuário', messageId: record.id || null,
      view: currentView, with: currentView === 'dm' ? activeDmUser?.id : null,
      communityId: currentView === 'community' ? currentCommunityId : null,
      channelId: currentView === 'community' ? `text-${document.querySelector('.channel.active')?.dataset.channel || 'geral'}` : null,
    }), 'destructive');
  }
  messageContextMenu.hidden = false;
  const bounds = messageContextMenu.getBoundingClientRect();
  messageContextMenu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8))}px`;
  messageContextMenu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8))}px`;
}
document.addEventListener('pointerdown', (event) => { if (!messageContextMenu.contains(event.target)) messageContextMenu.hidden = true; });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') messageContextMenu.hidden = true; });
function showPersonContextMenu(person, x, y) {
  messageContextMenu.replaceChildren();
  const button = document.createElement('button'); button.type = 'button'; button.setAttribute('role', 'menuitem'); button.className = 'destructive'; button.textContent = 'Denunciar';
  button.addEventListener('click', () => { messageContextMenu.hidden = true; openReportDialog({ userId: person.id, displayName: person.displayName, view: 'dm', with: person.id }); });
  messageContextMenu.append(button); messageContextMenu.hidden = false;
  const bounds = messageContextMenu.getBoundingClientRect();
  messageContextMenu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8))}px`;
  messageContextMenu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8))}px`;
}
let pendingReport = null;
const reportDialog = document.querySelector('#report-dialog');
function openReportDialog(target) {
  if (!currentAccount) { showToast('Entre na sua conta para enviar uma denúncia.'); return; }
  pendingReport = target;
  document.querySelector('#report-target-label').textContent = target.messageId
    ? `Mensagem de ${target.displayName}` : `Perfil de ${target.displayName}`;
  document.querySelector('#report-details').value = '';
  document.querySelector('#report-reason').value = 'abuse';
  reportDialog.showModal();
}
document.querySelector('#report-cancel').addEventListener('click', () => reportDialog.close());
document.querySelector('#report-submit').addEventListener('click', async () => {
  if (!pendingReport) return;
  const submit = document.querySelector('#report-submit'); submit.disabled = true;
  try {
    await accountRequest('/reports', { method: 'POST', body: JSON.stringify({
      targetUserId: pendingReport.userId, messageId: pendingReport.messageId || null,
      with: pendingReport.with || null, communityId: pendingReport.communityId || null,
      channelId: pendingReport.channelId || null, reason: document.querySelector('#report-reason').value,
      details: document.querySelector('#report-details').value.trim(),
    }) });
    reportDialog.close(); showToast('Denúncia enviada para análise.');
  } catch (error) { showToast(accountErrorMessage(error)); }
  finally { submit.disabled = false; }
});
const messageShareDialog = document.querySelector('#message-share-dialog');
const messageShareFriend = document.querySelector('#message-share-friend');
let sharedMessageTarget = null;
function openMessageShare(record) {
  if (!currentAccount) { showToast('Entre na sua conta para compartilhar mensagens.'); return; }
  if (!friendsState.friends.length) { showToast('Adicione um amigo antes de compartilhar uma mensagem.'); return; }
  sharedMessageTarget = record;
  messageShareFriend.replaceChildren();
  friendsState.friends.forEach((friend) => {
    const option = document.createElement('option'); option.value = friend.id; option.textContent = `${friend.displayName} · @${friend.username}#${friend.tag}`;
    messageShareFriend.append(option);
  });
  messageShareDialog.showModal();
}
document.querySelector('#message-share-cancel').addEventListener('click', () => messageShareDialog.close());
document.querySelector('#message-share-send').addEventListener('click', async () => {
  const record = sharedMessageTarget;
  const friend = friendsState.friends.find((item) => item.id === messageShareFriend.value);
  if (!record || !friend) return;
  const sender = isOwnMessage(record) ? currentProfile.displayName : (record.sender || 'VOXEN');
  const text = `↗ ${sender}: ${record.text || ''}`.slice(0, 4000);
  try {
    await accountRequest('/dms', { method: 'POST', body: JSON.stringify({ id: crypto.randomUUID(), to: friend.id, text }) });
    messageShareDialog.close(); showToast(`Mensagem compartilhada com ${friend.displayName}.`);
  } catch (error) { showToast(accountErrorMessage(error)); }
});
let messageActionTarget = null;
const messageEditDialog = document.querySelector('#message-edit-dialog');
const messageEditInput = document.querySelector('#message-edit-input');
const messageDeleteDialog = document.querySelector('#message-delete-dialog');
function openMessageEdit(record) {
  messageActionTarget = { record, key: activeConversationKey, view: currentView, dmUserId: activeDmUser?.id, communityId: currentCommunityId, channel: document.querySelector('.channel.active')?.dataset.channel || 'geral' };
  messageEditInput.value = record.text || '';
  messageEditDialog.showModal();
  messageEditInput.focus();
  messageEditInput.setSelectionRange(messageEditInput.value.length, messageEditInput.value.length);
}
function openMessageDelete(record) {
  messageActionTarget = { record, key: activeConversationKey, view: currentView, dmUserId: activeDmUser?.id, communityId: currentCommunityId, channel: document.querySelector('.channel.active')?.dataset.channel || 'geral' };
  messageDeleteDialog.showModal();
}
document.querySelector('#message-edit-cancel').addEventListener('click', () => messageEditDialog.close());
document.querySelector('#message-delete-cancel').addEventListener('click', () => messageDeleteDialog.close());
document.querySelector('#message-edit-save').addEventListener('click', () => updateOwnMessage());
document.querySelector('#message-delete-confirm').addEventListener('click', () => deleteOwnMessage());
async function updateOwnMessage() {
  const target = messageActionTarget;
  const text = messageEditInput.value.trim();
  if (!target || !text || text.length > 4000) { showToast('A mensagem precisa ter entre 1 e 4000 caracteres.'); return; }
  const { record, key, view, dmUserId, communityId, channel } = target;
  try {
    if (record.id && currentAccount && (view === 'dm' || cloudBackendEnabled())) {
      if (view === 'dm') await accountRequest('/dms/edit', { method: 'POST', body: JSON.stringify({ with: dmUserId, messageId: record.id, text }) });
      else {
        await accountRequest(`/communities/${encodeURIComponent(communityId)}/messages`, { method: 'PATCH', body: JSON.stringify({ channelId: `text-${channel}`, messageId: record.id, text }) });
      }
    }
    const saved = (localMessages[key] || []).find((message) => (message.id || message.localId) === (record.id || record.localId));
    if (saved) { saved.text = text; saved.editedAt = Date.now(); }
    saveLocalMessages(); messageEditDialog.close();
    if (key === activeConversationKey) renderMessages(currentView === 'dm' ? `@${activeDmUser?.username}#${activeDmUser?.tag}` : `# ${document.querySelector('.channel.active')?.dataset.channel || ''}`, '');
  } catch (error) { showToast(accountErrorMessage(error)); }
}
async function deleteOwnMessage() {
  const target = messageActionTarget;
  if (!target) return;
  const { record, key, view, dmUserId, communityId, channel } = target;
  try {
    if (record.id && currentAccount && (view === 'dm' || cloudBackendEnabled())) {
      if (view === 'dm') await accountRequest('/dms/delete', { method: 'POST', body: JSON.stringify({ with: dmUserId, messageId: record.id }) });
      else {
        await accountRequest(`/communities/${encodeURIComponent(communityId)}/messages`, { method: 'DELETE', body: JSON.stringify({ channelId: `text-${channel}`, messageId: record.id }) });
      }
    }
    localMessages[key] = (localMessages[key] || []).filter((message) => message !== record && message.id !== record.id && message.localId !== record.localId);
    saveLocalMessages(); messageDeleteDialog.close();
    if (key === activeConversationKey) renderMessages(currentView === 'dm' ? `@${activeDmUser?.username}#${activeDmUser?.tag}` : `# ${document.querySelector('.channel.active')?.dataset.channel || ''}`, '');
  } catch (error) { showToast(accountErrorMessage(error)); }
}
async function toggleMessageReaction(record, emoji) {
  if (!record.id) {
    const reactions = record.reactions || (record.reactions = []);
    const entry = reactions.find((reaction) => reaction.emoji === emoji);
    if (entry) {
      if (entry.reacted) { entry.count--; entry.reacted = false; }
      else { entry.count++; entry.reacted = true; }
      if (entry.count <= 0) reactions.splice(reactions.indexOf(entry), 1);
    } else reactions.push({ emoji, count: 1, reacted: true });
    saveLocalMessages();
    renderMessages(currentView === 'dm' ? `@${activeDmUser?.username}#${activeDmUser?.tag}` : `# ${document.querySelector('.channel.active')?.dataset.channel || ''}`, '');
    return;
  }
  if (!currentAccount) { showToast('Entre na sua conta para reagir.'); return; }
  const conversationKey = activeConversationKey;
  const view = currentView;
  const dmUserId = activeDmUser?.id;
  const communityId = currentCommunityId;
  const channel = document.querySelector('.channel.active')?.dataset.channel || 'geral';
  try {
    let result;
    if (view === 'dm' && dmUserId && !activeDmUser?.isTestBot) {
      result = await accountRequest('/dms/reactions', { method: 'POST', body: JSON.stringify({ with: dmUserId, messageId: record.id, emoji }) });
    } else if (view === 'community' && communityId) {
      result = await accountRequest(`/communities/${encodeURIComponent(communityId)}/reactions`, { method: 'POST', body: JSON.stringify({ channelId: `text-${channel}`, messageId: record.id, emoji }) });
    } else { showToast('Reações não estão disponíveis nesta conversa.'); return; }
    const stored = localMessages[conversationKey] || [];
    const target = stored.find((message) => message.id === record.id);
    if (target) target.reactions = result.reactions;
    saveLocalMessages();
    if (conversationKey === activeConversationKey) {
      const title = view === 'dm' ? `@${activeDmUser?.username}#${activeDmUser?.tag}` : `# ${channel}`;
      renderMessages(title, view === 'dm' ? `Conversa direta com ${activeDmUser?.displayName || ''}.` : 'Canal de texto da comunidade.');
    }
  } catch (error) { showToast(accountErrorMessage(error)); }
}
function createWelcome(title, description) {
  const block = document.createElement('div'); block.className = 'welcome-block';
  const icon = document.createElement('div'); icon.className = 'welcome-icon'; icon.textContent = '✳';
  const eyebrow = document.createElement('p'); eyebrow.className = 'eyebrow'; eyebrow.textContent = 'VOCÊ CHEGOU AO';
  const heading = document.createElement('h2'); heading.textContent = title;
  const text = document.createElement('p'); text.textContent = description;
  const rule = document.createElement('div'); rule.className = 'welcome-rule';
  block.append(icon, eyebrow, heading, text, rule); return block;
}
function renderMessages(title, description) {
  const olderButton = document.querySelector('#load-older-messages');
  olderButton.hidden = messageHistoryPage.key !== activeConversationKey || !messageHistoryPage.hasMore;
  olderButton.disabled = messageHistoryPage.loading;
  olderButton.textContent = messageHistoryPage.loading ? 'Carregando…' : 'Carregar mensagens anteriores';
  messageScroll.replaceChildren(olderButton);
  messageScroll.append(createWelcome(title, description));
  const saved = localMessages[activeConversationKey] || [];
  let previous = null;
  saved.forEach((record, index) => {
    const grouped = shouldGroupMessage(record, previous);
    const continuesGroup = saved[index + 1] ? shouldGroupMessage(saved[index + 1], record) : false;
    messageScroll.append(makeMessage(record, grouped, continuesGroup));
    previous = record;
  });
  messageScroll.scrollTop = messageScroll.scrollHeight;
}
function appendLocalConversationMessage(key, record) {
  localMessages[key] ||= [];
  const previous = localMessages[key].at(-1) || null;
  const grouped = shouldGroupMessage(record, previous);
  localMessages[key].push(record);
  saveLocalMessages();
  if (key !== activeConversationKey || messageScroll.hidden) return;
  if (grouped) messageScroll.querySelector('.message:last-of-type')?.classList.add('message-group-start');
  messageScroll.append(makeMessage(record, grouped));
  messageScroll.scrollTo({ top: messageScroll.scrollHeight, behavior: 'smooth' });
}
function replaceLocalConversationMessage(key, localId, replacement) {
  const records = (localMessages[key] || []).filter((record) => record.localId !== localId && (!replacement.id || record.id !== replacement.id));
  records.push(replacement);
  records.sort((first, second) => messageTimestamp(first) - messageTimestamp(second));
  localMessages[key] = records;
  saveLocalMessages();
  if (key === activeConversationKey && !messageScroll.hidden) {
    const wasAtBottom = messageScroll.scrollHeight - messageScroll.scrollTop - messageScroll.clientHeight < 80;
    const previousScrollTop = messageScroll.scrollTop;
    renderMessages(currentView === 'dm' ? `@${activeDmUser?.username}#${activeDmUser?.tag}` : `# ${document.querySelector('.channel.active')?.dataset.channel || ''}`,
      currentView === 'dm' ? `Conversa direta com ${activeDmUser?.displayName || ''}.` : 'Canal de texto da comunidade.');
    messageScroll.scrollTop = wasAtBottom ? messageScroll.scrollHeight : previousScrollTop;
  }
}
function scheduleTestBotReplies(botIds, key) {
  botIds.map(testBotById).filter(Boolean).forEach((bot, index) => {
    window.setTimeout(() => {
      const now = Date.now();
      appendLocalConversationMessage(key, {
        sender: bot.name, userId: `testbot:${bot.id}`, isMe: false, text: 'oi para recebeu',
        createdAt: now, time: displayTime(now), color: 'purple',
      });
    }, 350 + index * 180);
  });
}
function renderChannels() {
  const list = document.querySelector('#channel-list');
  list.replaceChildren();
  const community = communities.find((item) => item.id === currentCommunityId);
  document.querySelector('#add-channel').hidden = Boolean(community && !isCommunityOwner(community));
  (community?.channels || []).forEach((channel) => {
    const button = document.createElement('button');
    button.className = 'channel'; button.dataset.channel = channel;
    if (activeConversationKey === getKey(community.id, channel)) button.classList.add('active');
    const hash = document.createElement('span'); hash.className = 'hash'; hash.textContent = '#';
    button.append(hash, document.createTextNode(` ${channel}`));
    const unreadCount = Number(communityUnreadCounts[community.id]?.[`text-${channel}`] ?? 0);
    if (unreadCount > 0) {
      const badge = document.createElement('span'); badge.className = 'channel-unread';
      badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
      badge.setAttribute('aria-label', `${unreadCount} mensagens não lidas`);
      button.append(badge);
    }
    list.append(button);
  });
}
function renderVoiceChannels() {
  const list = document.querySelector('#voice-channel-list');
  list.replaceChildren();
  const community = communities.find((item) => item.id === currentCommunityId);
  document.querySelector('#add-voice-channel').hidden = Boolean(community && !isCommunityOwner(community));
  (community?.voiceChannels || []).forEach((channel) => {
    const entry = document.createElement('div'); entry.className = 'voice-channel-entry';
    const button = document.createElement('button');
    button.className = 'voice-channel'; button.dataset.voiceChannel = channel.id;
    const icon = document.createElement('span'); icon.className = 'voice-channel-icon'; icon.textContent = '◖';
    const name = document.createElement('span'); name.className = 'voice-channel-name'; name.textContent = channel.name;
    const state = document.createElement('small'); state.className = 'voice-channel-state';
    if (channel.id === selectedVoiceChannelId) button.classList.add('active');
    if (channel.id === activeVoiceChannelId && activeVoiceCommunityId === currentCommunityId) {
      state.textContent = voiceRoom.joined ? 'Conectado' : voiceRoom.joining ? 'Conectando…' : '';
    }
    button.append(icon, name, state);
    const tools = document.createElement('span'); tools.className = 'voice-channel-tools';
    tools.hidden = Boolean(community && !isCommunityOwner(community));
    const rename = document.createElement('button'); rename.type = 'button'; rename.dataset.voiceAction = 'rename'; rename.dataset.voiceChannel = channel.id; rename.setAttribute('aria-label', `Renomear ${channel.name}`); rename.title = 'Renomear'; rename.textContent = '✎';
    const remove = document.createElement('button'); remove.type = 'button'; remove.dataset.voiceAction = 'delete'; remove.dataset.voiceChannel = channel.id; remove.setAttribute('aria-label', `Excluir ${channel.name}`); remove.title = 'Excluir'; remove.textContent = '×';
    tools.append(rename, remove);
    entry.append(button, tools);
    if (channel.id === activeVoiceChannelId && activeVoiceCommunityId === currentCommunityId && (voiceRoom.joined || voiceRoom.joining)) {
      const participants = document.createElement('div'); participants.className = 'voice-participants';
      if (voiceRoom.joined) participants.textContent = voiceRoom.participants.size ? '' : 'Ninguém na sala';
      entry.append(participants);
    }
    list.append(entry);
  });
  // Rebuilds replace the voice channel DOM; restore the current roster at once
  // so a click on the already-connected channel never flashes an empty state.
  if (voiceRoom.joined && activeVoiceCommunityId === currentCommunityId) voiceRoom.publishParticipants();
}
function renderMembers() {
  const group = document.querySelector('#member-group');
  group.replaceChildren();
  const communityBots = (testBotState.communities[currentCommunityId] ?? []).map(testBotById).filter(Boolean);
  const heading = document.createElement('p'); heading.textContent = `ONLINE — ${communityBots.length + 1}`; group.append(heading);
  const community = communities.find((item) => item.id === currentCommunityId);
  const displayName = community?.nicknames?.[currentProfile.username]?.trim() || currentProfile.displayName;
  const card = document.createElement('div'); card.className = 'member-profile-card';
  if (profileBannerUrl) {
    const banner = document.createElement('div'); banner.className = 'member-profile-banner';
    banner.dataset.effect = normalizeBannerEffect(currentProfile.bannerEffect);
    const mediaFrame = document.createElement('div'); mediaFrame.className = 'member-profile-banner-media';
    const media = document.createElement(currentProfile.bannerType === 'video' ? 'video' : 'img');
    media.src = profileBannerUrl;
    if (currentProfile.bannerType === 'video') { media.autoplay = true; media.loop = true; media.muted = true; media.playsInline = true; }
    else media.alt = 'Banner do perfil';
    applyMediaCrop(media, currentProfile.bannerCrop); mediaFrame.append(media);
    appendBannerTransition(mediaFrame, normalizeBannerEffect(currentProfile.bannerEffect));
    banner.append(mediaFrame);
    const avatar = document.createElement('div'); avatar.className = 'avatar self member-profile-avatar';
    setImagePreview(avatar, currentProfile.avatar, displayName[0].toUpperCase(), currentProfile.avatarCrop);
    setPresenceIndicator(avatar, currentAccount ? normalizePresenceStatus(currentProfile.presenceStatus) : 'offline');
    banner.append(avatar); card.append(banner);
  }
  const row = document.createElement('div'); row.className = `member-profile-info${profileBannerUrl ? ' has-banner' : ''}`;
  if (!profileBannerUrl) {
    const avatar = document.createElement('div'); avatar.className = 'avatar self member-profile-avatar-inline';
    setImagePreview(avatar, currentProfile.avatar, displayName[0].toUpperCase(), currentProfile.avatarCrop);
    setPresenceIndicator(avatar, currentAccount ? normalizePresenceStatus(currentProfile.presenceStatus) : 'offline');
    row.append(avatar);
  }
  const copy = document.createElement('span'); copy.className = 'member-profile-copy';
  const label = document.createElement('strong'); label.textContent = displayName;
  const username = document.createElement('small'); username.textContent = `@${currentProfile.username}`;
  copy.append(label, username);
  if (currentAccount?.tag) { const tag = document.createElement('small'); tag.textContent = `#${currentAccount.tag}`; copy.append(tag); }
  row.append(copy); card.append(row);
  const activity = createGameActivityElement(gameActivity);
  if (activity) card.append(activity);
  group.append(card);
  card.tabIndex = 0; card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `Ver perfil de ${displayName}`);
  card.title = 'Clique para ver o perfil';
  card.addEventListener('click', () => showProfileDetails({ ...currentProfile, id: currentAccount?.id, activity: gameActivity, displayName }, profileBannerUrl));
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showProfileDetails({ ...currentProfile, id: currentAccount?.id, activity: gameActivity, displayName }, profileBannerUrl); }
  });
  communityBots.forEach((bot) => {
    const entry = document.createElement('button');
    entry.type = 'button'; entry.className = 'member test-bot-member';
    const avatar = document.createElement('span'); avatar.className = 'avatar purple'; avatar.textContent = bot.name[0].toUpperCase();
    const name = document.createElement('span'); name.className = 'test-bot-member-name'; name.textContent = bot.name;
    const badge = document.createElement('small'); badge.textContent = 'BOT';
    entry.append(avatar, name, badge);
    entry.addEventListener('click', () => openTestBotConversation(bot));
    group.append(entry);
  });
}
function showProfileDetails(profile, bannerUrl = '') {
  const content = document.querySelector('#profile-detail-content'); content.replaceChildren();
  document.querySelector('#profile-detail-dialog').dataset.profileId = profile.id || 'self';
  const banner = document.createElement('div'); banner.className = 'profile-detail-banner';
  if (bannerUrl) {
    const media = document.createElement(profile.bannerType === 'video' ? 'video' : 'img'); media.src = bannerUrl;
    if (profile.bannerType === 'video') { media.autoplay = true; media.loop = true; media.muted = true; media.playsInline = true; }
    else media.alt = 'Banner do perfil';
    if (profile.bannerCrop) applyMediaCrop(media, profile.bannerCrop);
    banner.append(media);
    appendBannerTransition(banner, normalizeBannerEffect(profile.bannerEffect));
  }
  const avatar = document.createElement('div'); avatar.className = 'avatar profile-detail-avatar';
  setImagePreview(avatar, profile.avatar || '', (profile.displayName || '?').slice(0, 1).toUpperCase(), profile.avatarCrop);
  setPresenceIndicator(avatar, profile.id === currentAccount?.id
    ? (currentAccount ? normalizePresenceStatus(currentProfile.presenceStatus) : 'offline')
    : (profile.presenceStatus || 'offline'));
  const name = document.createElement('h2'); name.id = 'profile-detail-name'; name.textContent = profile.displayName || 'Perfil';
  const handle = document.createElement('p'); handle.className = 'profile-detail-handle';
  handle.textContent = `@${profile.username || 'voxen'}${profile.tag ? `#${profile.tag}` : ''}`;
  const bioTitle = document.createElement('p'); bioTitle.className = 'eyebrow profile-detail-bio-label'; bioTitle.textContent = 'SOBRE MIM';
  const bio = document.createElement('p'); bio.className = 'profile-detail-bio'; bio.textContent = profile.bio?.trim() || 'Esta pessoa ainda não escreveu uma bio.';
  content.append(banner, avatar, name, handle, bioTitle, bio);
  const activity = createGameActivityElement(profile.activity || (profile.id === currentAccount?.id ? gameActivity : null));
  if (activity) content.append(activity);
  document.querySelector('#profile-detail-dialog').showModal();
}
const GAME_CATALOG = {
  minecraft: { name: 'Minecraft', cover: 'assets/game-covers/minecraft.svg' },
};
function formatGameElapsed(startedAt) {
  const minutes = Math.max(0, Math.floor((Date.now() - Number(startedAt || Date.now())) / 60_000));
  if (minutes < 1) return 'há menos de 1 min';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60); const remaining = minutes % 60;
  return remaining ? `há ${hours} h ${remaining} min` : `há ${hours} h`;
}
function createGameActivityElement(activity, compact = false) {
  const game = activity && GAME_CATALOG[activity.gameId];
  if (!game) return null;
  const item = document.createElement('div'); item.className = `game-activity${compact ? ' compact' : ''}`;
  const cover = document.createElement('img'); cover.className = 'game-activity-cover'; cover.src = game.cover; cover.alt = `Capa de ${game.name}`;
  const copy = document.createElement('span'); copy.className = 'game-activity-copy';
  const label = document.createElement('strong'); label.textContent = `Jogando ${game.name}`;
  const elapsed = document.createElement('small'); elapsed.textContent = formatGameElapsed(activity.startedAt);
  copy.append(label, elapsed); item.append(cover, copy); return item;
}
async function refreshGameActivity() {
  let detected = null;
  try {
    detected = await window.__TAURI__?.core?.invoke?.('get_game_activity') ?? null;
  } catch { detected = null; }
  if (detected && !GAME_CATALOG[detected]) detected = null;
  const changed = detected !== lastDetectedGameId;
  const heartbeatDue = Date.now() - lastGameActivityHeartbeat > 25_000;
  if (currentAccount && (changed || (detected && heartbeatDue))) {
    try {
      const result = await accountRequest('/me/activity', { method: 'POST', body: JSON.stringify({ gameId: detected }) });
      gameActivity = result.activity || null;
      currentAccount.activity = gameActivity;
      lastGameActivityHeartbeat = Date.now();
    } catch {
      lastGameActivityHeartbeat = Date.now();
      /* Activity remains local when the account server is offline. */
    }
  }
  if (!currentAccount) {
    if (detected !== lastDetectedGameId) gameActivity = detected ? { gameId: detected, startedAt: Date.now() } : null;
  }
  if (currentAccount && detected !== lastDetectedGameId) {
    gameActivity = detected ? { gameId: detected, startedAt: detected === gameActivity?.gameId ? gameActivity.startedAt : Date.now() } : null;
  }
  lastDetectedGameId = detected;
  const compact = createGameActivityElement(gameActivity, true);
  const slot = document.querySelector('#profile-game-activity');
  slot.replaceChildren(); slot.hidden = !compact;
  if (compact) slot.append(compact);
  if (currentView === 'community') renderMembers();
  const profileDialog = document.querySelector('#profile-detail-dialog');
  if (profileDialog.open && profileDialog.dataset.profileId === (currentAccount?.id || 'self')) {
    profileDialog.querySelector('.profile-detail-game-activity')?.remove();
    const detail = createGameActivityElement(gameActivity);
    if (detail) { detail.classList.add('profile-detail-game-activity'); profileDialog.querySelector('#profile-detail-content').append(detail); }
  }
}
async function openFriendProfile(user) {
  try {
    const { user: profile } = await accountRequest(`/users/${encodeURIComponent(user.id)}`);
    showProfileDetails(profile);
  } catch (error) { showToast(accountErrorMessage(error)); }
}
function updateConversationHeader(title, topic, prefix = '#') {
  const prefixElement = document.querySelector('#conversation-prefix');
  prefixElement.hidden = !prefix; prefixElement.textContent = prefix;
  document.querySelector('#channel-title').textContent = title;
  document.querySelector('.topbar-divider').hidden = !topic;
  document.querySelector('.channel-topic').textContent = topic;
}
function renderCommunityRail() {
  const list = document.querySelector('#server-list'); list.replaceChildren();
  communities.forEach((community) => {
    const button = document.createElement('button'); button.className = 'server-icon';
    button.dataset.community = community.id;
    if (community.icon) { const image = document.createElement('img'); image.src = community.icon; image.alt = ''; button.append(image); }
    else button.textContent = community.name.trim()[0].toUpperCase();
    button.title = community.name; button.setAttribute('aria-label', `Comunidade ${community.name}`);
    button.classList.toggle('selected', currentView === 'community' && community.id === currentCommunityId);
    list.append(button);
  });
}
function setCommunityHeaderIcon(community) {
  const icon = document.querySelector('#community-header-icon');
  icon.replaceChildren();
  if (community.icon) { const image = document.createElement('img'); image.src = community.icon; image.alt = ''; icon.append(image); }
  else icon.textContent = community.name.trim()[0]?.toUpperCase() || '?';
}
function openCommunity(communityId, channel = 'geral') {
  const community = communities.find((item) => item.id === communityId); if (!community) return;
  clearInterval(dmRefreshTimer); clearInterval(friendsRefreshTimer); activeDmUser = null;
  currentView = 'community'; currentCommunityId = communityId;
  voiceCallViewActive = false; document.querySelector('#voice-call-view').hidden = true; messageScroll.hidden = false;
  const voiceChannels = community.voiceChannels || [];
  if (!voiceChannels.some((item) => item.id === selectedVoiceChannelId))
    selectedVoiceChannelId = voiceChannels.find((item) => item.id === activeVoiceChannelId && activeVoiceCommunityId === communityId)?.id || voiceChannels[0]?.id || null;
  activeConversationKey = getKey(communityId, channel);
  document.querySelector('.app-shell').classList.remove('dm-mode');
  document.querySelector('#dm-sidebar').hidden = true;
  document.querySelector('#community-header').hidden = false;
  document.querySelector('#community-sidebar-empty').hidden = true;
  document.querySelector('#text-channel-heading').hidden = false;
  document.querySelector('#community-title').textContent = community.name;
  setCommunityHeaderIcon(community);
  document.querySelector('#community-settings-open').hidden = !isCommunityOwner(community);
  document.querySelector('#members-title-text').textContent = 'NA COMUNIDADE';
  document.querySelector('#member-group').hidden = false;
  document.querySelector('#voice-widget').hidden = true;
  document.querySelector('#voice-heading').hidden = false;
  document.querySelector('#voice-invite-open').hidden = false;
  document.querySelector('#voice-channel-list').hidden = false;
  renderCommunityRail(); renderChannels(); renderVoiceChannels(); renderMembers();
  document.querySelector('#voice-widget-name').textContent = getSelectedVoiceChannel()?.name.toLocaleUpperCase() || 'VOZ';
  if (voiceRoom.joined && activeVoiceCommunityId === currentCommunityId) voiceRoom.publishParticipants();
  document.querySelector('#open-dms').classList.remove('selected');
  refreshCommunityUnread(communityId).catch(() => {});
  selectChannel(channel, false);
}
function selectChannel(channel, announce = true) {
  const community = communities.find((item) => item.id === currentCommunityId);
  if (!community || !community.channels.includes(channel)) return;
  setPendingReply(null);
  activeConversationKey = getKey(currentCommunityId, channel);
  voiceCallViewActive = false; document.querySelector('#voice-call-view').hidden = true; messageScroll.hidden = false;
  document.querySelectorAll('.channel').forEach((item) => item.classList.toggle('active', item.dataset.channel === channel));
  updateConversationHeader(channel, community.name);
  document.querySelector('#message-input').placeholder = `Conversar em #${channel}`;
  document.querySelector('#composer-wrap').hidden = false;
  renderMessages(`# ${channel}`, `Canal de texto da comunidade ${community.name}.`);
  clearInterval(communityMessageRefreshTimer);
  activeCloudMessageIds = new Set();
  if (currentAccount && cloudBackendEnabled() && community.ownerId) {
    refreshCommunityMessages(true).catch((error) => showToast(accountErrorMessage(error)));
    communityMessageRefreshTimer = window.setInterval(() => refreshCommunityMessages(false).catch(() => {}), 5000);
  }
  if (voiceRoom.joined && activeVoiceCommunityId === currentCommunityId) voiceRoom.publishParticipants();
  if (announce) showToast(`#${channel}`);
}
async function refreshCommunityMessages(initial = false) {
  const community = communities.find((item) => item.id === currentCommunityId);
  const channel = document.querySelector('.channel.active')?.dataset.channel;
  if (!currentAccount || !community?.ownerId || currentView !== 'community' || !channel) return;
  const key = getKey(community.id, channel);
  const query = new URLSearchParams({ channel: `text-${channel}`, limit: '50' });
  const result = await accountRequest(`/communities/${encodeURIComponent(community.id)}/messages?${query}`);
  const messages = Array.isArray(result.messages) ? result.messages : [];
  if (activeConversationKey !== key) return;
  const signature = messages.map((message) => `${message.id}:${message.text}:${message.editedAt || ''}:${JSON.stringify(message.replyTo || null)}:${JSON.stringify(message.reactions || [])}`).join('|');
  if (initial || !messageHistoryPage.loaded || messageHistoryPage.key !== key) {
    const cached = localMessages[key] || [];
    const latestIds = new Set(messages.map((message) => message.id));
    const cachedOlder = cached.filter((message) => message.id && !latestIds.has(message.id));
    const localOnlyMessages = cached.filter((message) => !message.id && !latestIds.has(message.localId));
    localMessages[key] = [...cachedOlder, ...localOnlyMessages, ...messages]
      .filter((message, index, rows) => !message.id || rows.findIndex((candidate) => candidate.id === message.id) === index)
      .sort((first, second) => messageTimestamp(first) - messageTimestamp(second));
    activeCloudMessageIds = new Set(localMessages[key].map((message) => message.id).filter(Boolean));
    const oldestLoaded = localMessages[key].find((message) => message.id);
    messageHistoryPage = { key, hasMore: Boolean(result.hasMore), cursor: oldestLoaded ? { before: messageTimestamp(oldestLoaded), beforeId: oldestLoaded.id } : result.nextCursor || null, loading: false, loaded: true };
    communityMessagesSignature = signature;
    saveLocalMessages();
    renderMessages(`# ${channel}`, `Canal de texto da comunidade ${community.name}.`);
    await markCommunityChannelRead(key, community.id, `text-${channel}`, localMessages[key]);
    return;
  }
  if (signature !== communityMessagesSignature) {
    const byId = new Map(messages.map((message) => [message.id, message]));
    (localMessages[key] || []).forEach((message) => {
      const fresh = byId.get(message.id);
      if (fresh) { message.text = fresh.text; message.editedAt = fresh.editedAt || null; message.replyTo = fresh.replyTo || null; message.reactions = fresh.reactions || []; }
    });
    communityMessagesSignature = signature;
    saveLocalMessages();
    renderMessages(`# ${channel}`, `Canal de texto da comunidade ${community.name}.`);
  }
  let receivedNew = false;
  for (const message of messages) {
    if (activeCloudMessageIds.has(message.id)) continue;
    activeCloudMessageIds.add(message.id);
    receivedNew = true;
    const pending = (localMessages[key] || []).find((record) => record.localId === message.id);
    if (pending) replaceLocalConversationMessage(key, pending.localId, { ...message, isMe: message.userId === currentAccount.id,
      time: displayTime(message.createdAt), deliveryState: 'sent' });
    else appendLocalConversationMessage(key, message);
  }
  if (receivedNew) await markCommunityChannelRead(key, community.id, `text-${channel}`, localMessages[key]);
}
async function refreshCommunityUnread(communityId) {
  if (!currentAccount || !cloudBackendEnabled() || !communityId) return;
  const { unread } = await accountRequest(`/communities/${encodeURIComponent(communityId)}/unread`);
  communityUnreadCounts[communityId] = unread && typeof unread === 'object' ? unread : {};
  if (currentView === 'community' && currentCommunityId === communityId) renderChannels();
}
async function markCommunityChannelRead(key, communityId, channelId, messages = []) {
  if (!currentAccount || !cloudBackendEnabled() || !messages.length || currentView !== 'community'
    || currentCommunityId !== communityId || voiceCallViewActive || messageScroll.hidden
    || !document.hasFocus() || document.visibilityState !== 'visible') return;
  const latest = [...messages].reverse().find((message) => message.id);
  if (!latest || lastReadSubmitted.get(key) === latest.id) return;
  lastReadSubmitted.set(key, latest.id);
  try {
    await accountRequest(`/communities/${encodeURIComponent(communityId)}/read`, {
      method: 'POST', body: JSON.stringify({ channelId, messageId: latest.id }),
    });
    communityUnreadCounts[communityId] ||= {};
    communityUnreadCounts[communityId][channelId] = 0;
    if (currentView === 'community' && currentCommunityId === communityId) renderChannels();
    refreshCommunityUnread(communityId).catch(() => {});
  } catch { lastReadSubmitted.delete(key); }
}
function renderDmList() {
  const list = document.querySelector('#dm-list');
  list.replaceChildren();
  const botFriends = testBotState.dms.map(testBotById).filter(Boolean).map(getTestBotFriend);
  const contacts = [...friendsState.friends, ...botFriends];
  for (const friend of contacts) {
    const row = document.createElement('div'); row.className = 'dm-contact-row';
    const button = document.createElement('button'); button.type = 'button'; button.className = 'dm-contact';
    button.classList.toggle('active', activeDmUser?.id === friend.id);
    const avatar = document.createElement('span'); avatar.className = 'avatar';
    setImagePreview(avatar, friend.avatar, (friend.displayName || '?').slice(0, 1).toUpperCase());
    if (!friend.isTestBot) setPresenceIndicator(avatar, friend.presenceStatus || 'offline');
    const copy = document.createElement('span'); copy.className = 'dm-contact-copy';
    const name = document.createElement('strong'); name.textContent = friend.displayName;
    const handle = document.createElement('small'); handle.textContent = `@${friend.username}#${friend.tag}`;
    copy.append(name, handle); button.append(avatar, copy);
    if (Number(friend.unreadCount) > 0) {
      const unread = document.createElement('span'); unread.className = 'dm-unread-count';
      unread.textContent = friend.unreadCount > 99 ? '99+' : String(friend.unreadCount);
      unread.setAttribute('aria-label', `${friend.unreadCount} mensagens não lidas`);
      button.append(unread);
    }
    button.addEventListener('click', () => openDirectConversation(friend));
    const profileButton = document.createElement('button'); profileButton.type = 'button'; profileButton.className = 'dm-profile-button';
    profileButton.textContent = 'ⓘ'; profileButton.title = `Ver perfil de ${friend.displayName}`;
    profileButton.setAttribute('aria-label', `Ver perfil de ${friend.displayName}`);
    profileButton.addEventListener('click', () => friend.isTestBot
      ? showProfileDetails({ displayName: friend.displayName, username: friend.username, tag: 'BOT', bio: 'Bot local para testar mensagens privadas e chamadas.' })
      : openFriendProfile(friend));
    row.append(button, profileButton); list.append(row);
    if (!friend.isTestBot) row.addEventListener('contextmenu', (event) => {
      event.preventDefault(); showPersonContextMenu(friend, event.clientX, event.clientY);
    });
    const activity = createGameActivityElement(friend.activity, true);
    if (activity) { activity.classList.add('friend-game-activity'); row.append(activity); }
  }
  const empty = contacts.length === 0;
  document.querySelector('#dm-empty-note').hidden = !empty;
  document.querySelector('#dm-empty-note').textContent = !currentAccount
    ? 'Entre na conta para amigos reais; bots locais podem ser adicionados para testar.' : 'Ainda não há amigos. Use + para adicionar alguém.';
  const requests = document.querySelector('#friend-request-list'); requests.replaceChildren();
  document.querySelector('#friend-request-count').textContent = friendsState.incoming.length ? `(${friendsState.incoming.length})` : '';
  friendsState.incoming.forEach(({ id, user }) => {
    const row = document.createElement('div'); row.className = 'friend-request-row';
    const requestAvatar = document.createElement('span'); requestAvatar.className = 'avatar mini';
    setImagePreview(requestAvatar, user.avatar, (user.displayName || '?').slice(0, 1).toUpperCase());
    const description = document.createElement('span'); description.className = 'dm-contact-copy';
    const name = document.createElement('strong'); name.textContent = user.displayName;
    const handle = document.createElement('small'); handle.textContent = `@${user.username}#${user.tag}`;
    const actions = document.createElement('span'); actions.className = 'friend-request-actions';
    const accept = document.createElement('button'); accept.type = 'button'; accept.textContent = '✓'; accept.title = 'Aceitar';
    accept.addEventListener('click', () => respondFriendRequest(id, true));
    const reject = document.createElement('button'); reject.type = 'button'; reject.textContent = '×'; reject.title = 'Recusar';
    reject.addEventListener('click', () => respondFriendRequest(id, false));
    description.append(name, handle); actions.append(accept, reject); row.append(requestAvatar, description, actions); requests.append(row);
  });
  friendsState.outgoing.forEach(({ user }) => {
    const row = document.createElement('div'); row.className = 'friend-pending';
    row.textContent = `${user.displayName} · pedido enviado`;
    requests.append(row);
  });
}
async function refreshFriends() {
  if (!currentAccount) { friendsState = { friends: [], incoming: [], outgoing: [] }; renderDmList(); return; }
  try { friendsState = await accountRequest('/friends'); renderDmList(); }
  catch (error) { showToast(accountErrorMessage(error)); }
}
async function markDmConversationRead(records = localMessages[activeConversationKey] || []) {
  if (!currentAccount || !activeDmUser || activeDmUser.isTestBot || currentView !== 'dm'
    || !document.hasFocus() || document.visibilityState !== 'visible') return;
  const latest = [...records].reverse().find((message) => message.id && message.userId === activeDmUser.id);
  if (!latest || lastReadSubmitted.get(activeConversationKey) === latest.id) return;
  const key = activeConversationKey;
  lastReadSubmitted.set(key, latest.id);
  activeDmUser.unreadCount = 0;
  renderDmList();
  try {
    await accountRequest('/dms/read', { method: 'POST', body: JSON.stringify({ with: activeDmUser.id, messageId: latest.id }) });
    refreshFriends().catch(() => {});
  } catch { lastReadSubmitted.delete(key); }
}
async function respondFriendRequest(requestId, accept) {
  try { await accountRequest('/friends/respond', { method: 'POST', body: JSON.stringify({ requestId, accept }) }); await refreshFriends(); }
  catch (error) { showToast(accountErrorMessage(error)); }
}
async function refreshDirectConversation() {
  if (!activeDmUser || currentView !== 'dm') return;
  if (activeDmUser.isTestBot) {
    const records = localMessages[activeConversationKey] || [];
    const signature = records.map((message) => `${message.createdAt}:${message.text}`).join('|');
    if (signature === dmMessageSignature) return;
    const wasAtBottom = messageScroll.scrollHeight - messageScroll.scrollTop - messageScroll.clientHeight < 80;
    const previousScrollTop = messageScroll.scrollTop;
    renderMessages(`@${activeDmUser.username}#BOT`, `Conversa de teste com ${activeDmUser.displayName}.`);
    if (!wasAtBottom) messageScroll.scrollTop = previousScrollTop;
    dmMessageSignature = signature;
    return;
  }
  try {
    const conversationKey = activeConversationKey;
    const { messages, hasMore, nextCursor } = await accountRequest(`/dms?with=${encodeURIComponent(activeDmUser.id)}&limit=50`);
    if (conversationKey !== activeConversationKey || currentView !== 'dm') return;
    const signature = messages.map((message) => `${message.id}:${message.text}:${message.editedAt || ''}:${JSON.stringify(message.replyTo || null)}:${JSON.stringify(message.reactions || [])}`).join('|');
    if (signature === dmMessageSignature) { markDmConversationRead(localMessages[conversationKey] || []); return; }
    const wasAtBottom = messageScroll.scrollHeight - messageScroll.scrollTop - messageScroll.clientHeight < 80;
    const previousScrollTop = messageScroll.scrollTop;
    const pendingIds = new Set((localMessages[conversationKey] || []).filter((message) => !message.id).map((message) => message.localId));
    const records = messages.map((message) => ({
      sender: message.sender?.displayName || '?', avatar: message.sender?.avatar || '', userId: message.fromId, isMe: message.fromId === currentAccount?.id,
      text: message.text, editedAt: message.editedAt || null, replyTo: message.replyTo || null, reactions: message.reactions || [], createdAt: message.createdAt, time: displayTime(message.createdAt),
      ...(message.fromId === currentAccount?.id && pendingIds.has(message.id) ? { deliveryState: 'sent' } : {}),
    }));
    const cached = localMessages[conversationKey] || [];
    const latestIds = new Set(records.map((message) => message.id));
    const cachedOlder = cached.filter((message) => message.id && !latestIds.has(message.id));
    const unsent = cached.filter((message) => !message.id && message.deliveryState && !latestIds.has(message.localId));
    localMessages[conversationKey] = [...cachedOlder, ...records, ...unsent]
      .filter((message, index, rows) => !message.id || rows.findIndex((candidate) => candidate.id === message.id) === index)
      .sort((first, second) => messageTimestamp(first) - messageTimestamp(second));
    if (!messageHistoryPage.loaded || messageHistoryPage.key !== conversationKey) {
      const oldestLoaded = localMessages[conversationKey].find((message) => message.id);
      messageHistoryPage = { key: conversationKey, hasMore: Boolean(hasMore), cursor: oldestLoaded ? { before: messageTimestamp(oldestLoaded), beforeId: oldestLoaded.id } : nextCursor || null, loading: false, loaded: true };
    }
    renderMessages(`@${activeDmUser.username}#${activeDmUser.tag}`, `Conversa direta com ${activeDmUser.displayName}.`);
    if (!wasAtBottom) messageScroll.scrollTop = previousScrollTop;
    dmMessageSignature = signature;
    markDmConversationRead(localMessages[conversationKey] || []);
  } catch (error) { showToast(accountErrorMessage(error)); }
}

async function loadOlderMessages() {
  const state = messageHistoryPage;
  if (!state.hasMore || !state.cursor || state.loading || state.key !== activeConversationKey) return;
  const key = activeConversationKey;
  const oldHeight = messageScroll.scrollHeight;
  const oldTop = messageScroll.scrollTop;
  state.loading = true;
  const olderButton = document.querySelector('#load-older-messages');
  olderButton.disabled = true;
  olderButton.textContent = 'Carregando…';
  try {
    const query = new URLSearchParams({ limit: '50', before: String(state.cursor.before), beforeId: state.cursor.beforeId });
    let path;
    if (currentView === 'dm' && activeDmUser && !activeDmUser.isTestBot) {
      path = `/dms?with=${encodeURIComponent(activeDmUser.id)}&${query}`;
    } else if (currentView === 'community') {
      const community = communities.find((item) => item.id === currentCommunityId);
      const channel = document.querySelector('.channel.active')?.dataset.channel;
      if (!community?.ownerId || !channel) throw new Error('community_sync_pending');
      query.set('channel', `text-${channel}`);
      path = `/communities/${encodeURIComponent(community.id)}/messages?${query}`;
    } else return;
    const result = await accountRequest(path);
    if (key !== activeConversationKey) return;
    const older = (result.messages || []).map((message) => currentView === 'dm' ? ({
      id: message.id, sender: message.sender?.displayName || '?', avatar: message.sender?.avatar || '',
      userId: message.fromId, isMe: message.fromId === currentAccount?.id, text: message.text, editedAt: message.editedAt || null, replyTo: message.replyTo || null, reactions: message.reactions || [],
      createdAt: message.createdAt, time: displayTime(message.createdAt),
    }) : ({ ...message, isMe: message.userId === currentAccount?.id, time: displayTime(message.createdAt) }));
    const existingIds = new Set((localMessages[key] || []).map((message) => message.id).filter(Boolean));
    const uniqueOlder = older.filter((message) => !existingIds.has(message.id));
    localMessages[key] = [...uniqueOlder, ...(localMessages[key] || [])].sort((first, second) => messageTimestamp(first) - messageTimestamp(second));
    if (currentView === 'community') uniqueOlder.forEach((message) => activeCloudMessageIds.add(message.id));
    messageHistoryPage = { ...state, hasMore: Boolean(result.hasMore), cursor: result.nextCursor || null, loading: false, loaded: true };
    saveLocalMessages();
    renderMessages(currentView === 'dm' ? `@${activeDmUser.username}#${activeDmUser.tag}` : `# ${document.querySelector('.channel.active')?.dataset.channel || ''}`,
      currentView === 'dm' ? `Conversa direta com ${activeDmUser.displayName}.` : 'Canal de texto da comunidade.');
    messageScroll.scrollTop = oldTop + (messageScroll.scrollHeight - oldHeight);
  } catch (error) {
    if (key === activeConversationKey) {
      messageHistoryPage = { ...state, loading: false };
      renderMessages(currentView === 'dm' ? `@${activeDmUser?.username}#${activeDmUser?.tag}` : `# ${document.querySelector('.channel.active')?.dataset.channel || ''}`,
        currentView === 'dm' ? `Conversa direta com ${activeDmUser?.displayName || ''}.` : 'Canal de texto da comunidade.');
      showToast(accountErrorMessage(error));
    }
  }
}
document.querySelector('#load-older-messages').addEventListener('click', loadOlderMessages);

async function retryConversationMessage(record) {
  if (!record?.localId || !record.retryTarget) return;
  const key = activeConversationKey;
  const target = record.retryTarget;
  record.deliveryState = 'sending';
  replaceLocalConversationMessage(record.conversationKey, record.localId, record);
  try {
    let saved;
    if (target.type === 'dm') {
      const result = await accountRequest('/dms', { method: 'POST', body: JSON.stringify({ id: record.localId, to: target.to, text: record.text, replyToId: target.replyToId || null }) });
      saved = result.message;
      saved = { id: saved.id, sender: saved.sender?.displayName || record.sender, avatar: saved.sender?.avatar || '',
        userId: saved.fromId, isMe: true, text: saved.text, replyTo: saved.replyTo || record.replyTo, createdAt: saved.createdAt, time: displayTime(saved.createdAt), deliveryState: 'sent' };
    } else {
      const result = await accountRequest(`/communities/${encodeURIComponent(target.communityId)}/messages`, {
        method: 'POST', body: JSON.stringify({ id: record.localId, channelId: target.channelId, text: record.text, replyToId: target.replyToId || null }),
      });
      saved = { ...result.message, replyTo: result.message.replyTo || record.replyTo, isMe: true, time: displayTime(result.message.createdAt), color: 'self', deliveryState: 'sent' };
      if (record.conversationKey === activeConversationKey) activeCloudMessageIds.add(saved.id);
    }
    replaceLocalConversationMessage(record.conversationKey, record.localId, saved);
  } catch (error) {
    record.deliveryState = 'failed';
    replaceLocalConversationMessage(record.conversationKey, record.localId, record);
    if (key === record.conversationKey) showToast(accountErrorMessage(error));
  }
}

function queueCloudMessage({ key, text, target }) {
  const now = Date.now();
  const localId = crypto.randomUUID();
  const record = {
    localId, conversationKey: key, sender: currentProfile.displayName, avatar: currentProfile.avatar || '',
    userId: currentAccount?.id || currentProfile.username, isMe: true, text, createdAt: now,
    time: displayTime(now), color: 'self', deliveryState: 'sending', retryTarget: target,
    ...(pendingReply ? { replyTo: { id: pendingReply.id || pendingReply.localId, sender: isOwnMessage(pendingReply) ? currentProfile.displayName : (pendingReply.sender || 'Mensagem'), text: pendingReply.text || '' } } : {}),
  };
  if (pendingReply) record.retryTarget = { ...target, replyToId: pendingReply.id || null };
  setPendingReply(null);
  appendLocalConversationMessage(key, record);
  retryConversationMessage(record);
}
function openDirectConversation(friend) {
  setPendingReply(null);
  if (!currentAccount && !friend.isTestBot) { document.querySelector('#account-dialog').showModal(); return; }
  activeDmUser = friend; activeConversationKey = friend.isTestBot ? `testbot:${friend.botId}` : `dm:${friend.id}`; dmMessageSignature = '';
  messageHistoryPage = { key: activeConversationKey, hasMore: false, cursor: null, loading: false, loaded: Boolean(friend.isTestBot) };
  clearInterval(dmRefreshTimer);
  document.querySelector('#composer-wrap').hidden = false;
  document.querySelector('#message-input').placeholder = `Mensagem para @${friend.username}`;
  updateConversationHeader(friend.displayName, `@${friend.username}#${friend.tag}`, '');
  renderDmList();
  renderMessages(`@${friend.username}#${friend.tag}`, `Conversa direta com ${friend.displayName}.`);
  if (friend.isTestBot) dmMessageSignature = (localMessages[activeConversationKey] || []).map((message) => `${message.createdAt}:${message.text}`).join('|');
  else refreshDirectConversation();
  dmRefreshTimer = window.setInterval(refreshDirectConversation, 2500);
}
function openDirectMessages() {
  clearInterval(communityMessageRefreshTimer);
  currentView = 'dm'; currentCommunityId = null; activeConversationKey = null; activeDmUser = null;
  voiceCallViewActive = false; document.querySelector('#voice-call-view').hidden = true; messageScroll.hidden = false;
  clearInterval(dmRefreshTimer);
  document.querySelector('.app-shell').classList.add('dm-mode');
  document.querySelector('#dm-sidebar').hidden = false;
  document.querySelector('#community-header').hidden = true;
  document.querySelector('#community-sidebar-empty').hidden = true;
  document.querySelector('#text-channel-heading').hidden = true;
  document.querySelector('#voice-heading').hidden = true;
  document.querySelector('#voice-channel-list').hidden = true;
  document.querySelector('#voice-invite-open').hidden = true;
  document.querySelector('#composer-wrap').hidden = true;
  document.querySelector('#member-group').hidden = true;
  document.querySelector('#voice-widget').hidden = true;
  document.querySelector('#open-dms').classList.add('selected');
  document.querySelector('#members-title-text').textContent = 'VOXEN';
  renderCommunityRail(); renderDmList();
  updateConversationHeader('Mensagens diretas', '', '');
  document.querySelector('#composer-wrap').hidden = true;
  const hasTestBots = testBotState.dms.length > 0;
  renderMessages(currentAccount || hasTestBots ? 'Suas mensagens' : 'Entre no VOXEN',
    currentAccount ? 'Escolha um amigo para abrir uma conversa.' : hasTestBots ? 'Bots locais estão disponíveis para testar as PVs.' : 'Entre ou crie uma conta para adicionar amigos por @ ou #.');
  clearInterval(friendsRefreshTimer);
  if (currentAccount) { refreshFriends(); friendsRefreshTimer = window.setInterval(refreshFriends, 6000); }
}
const testBotDialog = document.querySelector('#test-bot-dialog');
const testBotChoice = document.querySelector('#test-bot-choice');
const testBotDestination = document.querySelector('#test-bot-destination');
const testBotAddButton = document.querySelector('#test-bot-add');
const testBotNote = document.querySelector('#test-bot-note');
const adminToolsDialog = document.querySelector('#admin-tools-dialog');
const adminUserChoice = document.querySelector('#admin-user-choice');
const adminUserStatus = document.querySelector('#admin-user-status');
const adminBanButton = document.querySelector('#admin-ban-user');
let adminUsers = [];
function canManageTestBots() { return currentAccount?.isCreator === true; }
function updateTestBotAccess() {
  const button = document.querySelector('#test-bot-add-open');
  const adminButton = document.querySelector('#admin-tools-open');
  if (button) button.hidden = !canManageTestBots();
  if (adminButton) adminButton.hidden = !canManageTestBots();
  if (!canManageTestBots() && testBotDialog.open) testBotDialog.close();
  if (!canManageTestBots() && adminToolsDialog.open) adminToolsDialog.close();
}
function requireTestBotAccess() {
  if (canManageTestBots()) return true;
  showToast(currentAccount ? 'Só a conta criadora #0 pode adicionar bots de teste.' : 'Entre na conta criadora #0 para adicionar bots de teste.');
  return false;
}
function testBotDestinations() {
  const options = [{ value: 'pv', label: 'PV de teste' }];
  const community = communities.find((item) => item.id === currentCommunityId);
  if (community && currentView === 'community') options.push({ value: `server:${community.id}`, label: `Servidor: ${community.name}` });
  const voiceChannel = getActiveVoiceChannel();
  if (voiceRoom.joined && voiceChannel) options.push({ value: 'call', label: `Chamada: ${voiceChannel.name}` });
  return options;
}
function testBotIdsInDestination(destination) {
  if (destination === 'pv') return testBotState.dms;
  if (destination.startsWith('server:')) return testBotState.communities[destination.slice('server:'.length)] ?? [];
  if (destination === 'call') return [...testBotVoiceManager.sessions.keys()];
  return [];
}
function refreshTestBotChoice() {
  const destination = testBotDestination.value;
  const alreadyAdded = new Set(testBotIdsInDestination(destination));
  testBotChoice.replaceChildren(...TEST_BOTS.filter((bot) => !alreadyAdded.has(bot.id)).map((bot) => new Option(bot.name, bot.id)));
  const available = testBotChoice.options.length > 0;
  testBotChoice.disabled = !available;
  testBotAddButton.disabled = !available;
  testBotNote.textContent = available
    ? 'No PV e nos canais de texto, o bot responde “oi para recebeu”. Na chamada, detecta sua voz, se muta e se desmuta após 1 s de silêncio.'
    : 'Você já adicionou todos os bots disponíveis neste destino.';
}
function openTestBotDialog() {
  if (!requireTestBotAccess()) return;
  const options = testBotDestinations();
  testBotDestination.replaceChildren(...options.map((option) => new Option(option.label, option.value)));
  const preferred = voiceCallViewActive && options.some((option) => option.value === 'call')
    ? 'call'
    : currentView === 'community' && options.some((option) => option.value.startsWith('server:'))
      ? options.find((option) => option.value.startsWith('server:')).value
      : 'pv';
  testBotDestination.value = preferred;
  refreshTestBotChoice();
  testBotDialog.showModal();
}
function openTestBotConversation(bot) {
  if (!requireTestBotAccess()) return;
  if (!testBotState.dms.includes(bot.id)) {
    testBotState.dms.push(bot.id);
    saveTestBotState();
  }
  const friend = getTestBotFriend(bot);
  openDirectMessages();
  renderDmList();
  openDirectConversation(friend);
}
document.querySelector('#test-bot-add-open').addEventListener('click', openTestBotDialog);
function selectedAdminUser() { return adminUsers.find((user) => user.id === adminUserChoice.value) ?? null; }
function updateAdminUserStatus() {
  const target = selectedAdminUser();
  adminUserStatus.textContent = target ? `${target.displayName} · @${target.username}#${target.tag}${target.banned ? ' · banida' : ''}` : 'Nenhuma conta comum disponível para gerenciar.';
  adminBanButton.disabled = !target;
  adminBanButton.textContent = target?.banned ? 'Desbanir conta' : 'Banir conta';
  adminBanButton.classList.toggle('danger-button', Boolean(target && !target.banned));
}
async function refreshAdminUsers() {
  if (!canManageTestBots()) return;
  adminUserStatus.textContent = 'Carregando contas…';
  try {
    const { users } = await accountRequest('/admin/users');
    adminUsers = users.filter((user) => !user.isCreator);
    const previous = adminUserChoice.value;
    adminUserChoice.replaceChildren(...adminUsers.map((user) => new Option(
      `${user.displayName} · @${user.username}#${user.tag}${user.banned ? ' (banida)' : ''}`, user.id,
    )));
    if (adminUsers.some((user) => user.id === previous)) adminUserChoice.value = previous;
    updateAdminUserStatus();
  } catch (error) {
    adminUsers = [];
    adminUserChoice.replaceChildren();
    adminUserStatus.textContent = accountErrorMessage(error);
    adminBanButton.disabled = true;
  }
}
async function openAdminTools() {
  if (!requireTestBotAccess()) return;
  adminToolsDialog.showModal();
  await refreshAdminUsers();
}
document.querySelector('#admin-tools-open').addEventListener('click', openAdminTools);
document.querySelector('#admin-open-test-bots').addEventListener('click', () => {
  if (!requireTestBotAccess()) return;
  adminToolsDialog.close();
  openTestBotDialog();
});
document.querySelector('#admin-refresh-users').addEventListener('click', refreshAdminUsers);
adminUserChoice.addEventListener('change', updateAdminUserStatus);
adminBanButton.addEventListener('click', async () => {
  if (!requireTestBotAccess()) return;
  const target = selectedAdminUser();
  if (!target) return;
  const banned = !target.banned;
  if (banned && !window.confirm(`Banir @${target.username}#${target.tag}? A conta será desconectada e não poderá entrar novamente até ser desbanida.`)) return;
  adminBanButton.disabled = true;
  try {
    await accountRequest(`/admin/users/${encodeURIComponent(target.id)}/ban`, {
      method: 'PATCH', body: JSON.stringify({ banned }),
    });
    showToast(banned ? `@${target.username} foi banido do VOXEN.` : `@${target.username} foi desbanido.`);
    await refreshAdminUsers();
  } catch (error) {
    adminUserStatus.textContent = accountErrorMessage(error);
    adminBanButton.disabled = false;
  }
});
testBotDestination.addEventListener('change', refreshTestBotChoice);
testBotAddButton.addEventListener('click', async () => {
  if (!requireTestBotAccess()) return;
  const bot = testBotById(testBotChoice.value);
  const destination = testBotDestination.value;
  if (!bot) return;
  testBotAddButton.disabled = true;
  try {
    if (destination === 'pv') {
      if (!testBotState.dms.includes(bot.id)) testBotState.dms.push(bot.id);
      saveTestBotState();
      testBotDialog.close();
      openDirectMessages();
      renderDmList();
      openDirectConversation(getTestBotFriend(bot));
      showToast(`${bot.name} adicionado às PVs de teste.`);
    } else if (destination.startsWith('server:')) {
      const communityId = destination.slice('server:'.length);
      testBotState.communities[communityId] ||= [];
      if (!testBotState.communities[communityId].includes(bot.id)) testBotState.communities[communityId].push(bot.id);
      saveTestBotState();
      if (currentCommunityId === communityId) renderMembers();
      testBotDialog.close();
      showToast(`${bot.name} adicionado ao servidor de teste.`);
    } else if (destination === 'call') {
      const channel = getActiveVoiceChannel();
      if (!voiceRoom.joined || !channel) throw new Error('Entre em uma chamada antes de adicionar um bot.');
      testBotVoiceManager.add(bot);
      testBotDialog.close();
      showToast(`${bot.name} entrou na chamada.`);
    }
  } catch (error) {
    showToast(error.message || 'Não foi possível adicionar o bot.');
  } finally {
    testBotAddButton.disabled = false;
    refreshTestBotChoice();
  }
});
document.querySelector('#open-dms').addEventListener('click', openDirectMessages);
document.querySelector('#add-friend-open').addEventListener('click', () => {
  if (!currentAccount) { document.querySelector('#account-dialog').showModal(); return; }
  document.querySelector('#friend-query').value = ''; document.querySelector('#add-friend-dialog').showModal(); document.querySelector('#friend-query').focus();
});
document.querySelector('#send-friend-request').addEventListener('click', async () => {
  const query = document.querySelector('#friend-query').value.trim();
  try {
    const result = await accountRequest('/friends/request', { method: 'POST', body: JSON.stringify({ query }) });
    document.querySelector('#add-friend-dialog').close(); await refreshFriends();
    showToast(result.accepted ? `Agora você e @${result.user.username}#${result.user.tag} são amigos.` : `Pedido enviado para @${result.user.username}#${result.user.tag}.`);
  } catch (error) { showToast(accountErrorMessage(error)); }
});
document.querySelector('#server-list').addEventListener('click', (event) => {
  const button = event.target.closest('.server-icon'); if (button) openCommunity(button.dataset.community);
});
const serverContextMenu = document.querySelector('#server-context-menu');
let serverContextCommunityId = null;
document.querySelector('#server-list').addEventListener('contextmenu', (event) => {
  const button = event.target.closest('.server-icon');
  if (!button) return;
  event.preventDefault();
  serverContextCommunityId = button.dataset.community;
  const community = communities.find((item) => item.id === serverContextCommunityId);
  for (const action of serverContextMenu.querySelectorAll('[data-server-action]')) action.hidden = !isCommunityOwner(community);
  serverContextMenu.hidden = false;
  const rect = serverContextMenu.getBoundingClientRect();
  serverContextMenu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - rect.width - 8))}px`;
  serverContextMenu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - rect.height - 8))}px`;
});
function closeServerContextMenu() { serverContextMenu.hidden = true; }
document.addEventListener('pointerdown', (event) => {
  if (!serverContextMenu.hidden && !serverContextMenu.contains(event.target)) closeServerContextMenu();
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeServerContextMenu(); });
document.querySelector('#channel-list').addEventListener('click', (event) => {
  const button = event.target.closest('.channel'); if (button) selectChannel(button.dataset.channel);
});
document.querySelector('#voice-channel-list').addEventListener('click', (event) => {
  const action = event.target.closest('[data-voice-action]');
  if (action) {
    const channel = communities.find((item) => item.id === currentCommunityId)?.voiceChannels.find((item) => item.id === action.dataset.voiceChannel);
    if (action.dataset.voiceAction === 'rename' && channel) showVoiceChannelDialog(channel);
    if (action.dataset.voiceAction === 'delete' && channel) deleteVoiceChannel(channel);
    return;
  }
  const button = event.target.closest('.voice-channel');
  if (button) openVoiceChannel(communities.find((item) => item.id === currentCommunityId)?.voiceChannels.find((item) => item.id === button.dataset.voiceChannel));
});
document.querySelector('#widget-join').addEventListener('click', () => openVoiceChannel(getSelectedVoiceChannel()));
document.querySelector('#voice-call-join').addEventListener('click', () => handleVoiceJoinAction(getSelectedVoiceChannel()));
document.querySelector('#voice-call-cancel').addEventListener('click', () => voiceRoom.cancelJoin());
document.querySelector('#voice-call-mute').addEventListener('click', toggleMicrophone);
document.querySelector('#voice-call-screen-share').addEventListener('click', toggleScreenShare);
const screenShareSettingsDialog = document.querySelector('#screen-share-settings-dialog');
const screenShareResolutionSelect = document.querySelector('#screen-share-resolution');
const screenShareFpsSelect = document.querySelector('#screen-share-fps');
const screenShareCustomFields = document.querySelector('#screen-share-custom');
function syncScreenShareSettingsForm() {
  const mode = document.querySelector('input[name="screen-share-mode"]:checked')?.value ?? 'auto';
  const customize = mode === 'custom';
  screenShareCustomFields.classList.toggle('disabled', !customize);
  screenShareResolutionSelect.disabled = !customize;
  screenShareFpsSelect.disabled = !customize;
}
function openScreenShareSettings() {
  document.querySelector(`input[name="screen-share-mode"][value="${screenSharePreferences.mode}"]`).checked = true;
  screenShareResolutionSelect.value = `${screenSharePreferences.width}x${screenSharePreferences.height}`;
  screenShareFpsSelect.value = String(screenSharePreferences.fps);
  syncScreenShareSettingsForm();
  screenShareSettingsDialog.showModal();
}
document.querySelectorAll('input[name="screen-share-mode"]').forEach((radio) => radio.addEventListener('change', syncScreenShareSettingsForm));
document.querySelector('#cancel-screen-share-settings').addEventListener('click', () => screenShareSettingsDialog.close());
document.querySelector('#save-screen-share-settings').addEventListener('click', async () => {
  const mode = document.querySelector('input[name="screen-share-mode"]:checked')?.value ?? 'auto';
  const [width, height] = screenShareResolutionSelect.value.split('x').map(Number);
  const nextPreferences = {
    mode: mode === 'custom' ? 'custom' : 'auto',
    width: [1280, 1920, 2560].includes(width) ? width : 1920,
    height: [720, 1080, 1440].includes(height) ? height : 1080,
    fps: [30, 45, 60].includes(Number(screenShareFpsSelect.value)) ? Number(screenShareFpsSelect.value) : 60,
  };
  const captureUpdated = await voiceRoom.updateScreenSharePreferences(nextPreferences);
  screenSharePreferences = nextPreferences;
  localStorage.setItem(screenSharePreferencesStorageKey, JSON.stringify({
    mode: screenSharePreferences.mode,
    resolution: `${screenSharePreferences.width}x${screenSharePreferences.height}`,
    fps: screenSharePreferences.fps,
  }));
  screenShareSettingsDialog.close();
  const modeLabel = screenSharePreferences.mode === 'auto' ? 'Automático' : `${screenSharePreferences.width}×${screenSharePreferences.height} · ${screenSharePreferences.fps} FPS`;
  showToast(captureUpdated ? `${modeLabel} salvo e aplicado.` : `${modeLabel} salvo; algumas mudanças valem no próximo compartilhamento.`);
});
document.querySelector('#voice-call-leave').addEventListener('click', leaveVoiceCall);
document.querySelector('#voice-call-audio').addEventListener('click', () => document.querySelector('#audio-settings-open').click());
const voiceChannelDialog = document.querySelector('#voice-channel-dialog');
const voiceChannelNameInput = document.querySelector('#voice-channel-name-input');
function showVoiceChannelDialog(channel = null) {
  editingVoiceChannelId = channel?.id || null;
  voiceChannelNameInput.value = channel?.name || '';
  document.querySelector('#voice-channel-dialog-eyebrow').textContent = channel ? 'PERSONALIZAR CANAL DE VOZ' : 'NOVO CANAL DE VOZ';
  document.querySelector('#voice-channel-dialog-title').textContent = channel ? 'Renomear canal de voz' : 'Criar canal de voz';
  document.querySelector('#save-voice-channel').textContent = channel ? 'Salvar alterações' : 'Criar canal';
  voiceChannelDialog.showModal(); voiceChannelNameInput.focus();
}
function saveVoiceChannel() {
  const community = communities.find((item) => item.id === currentCommunityId);
  const name = voiceChannelNameInput.value.trim().toLocaleLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '');
  if (!community) return;
  if (!name) { voiceChannelNameInput.focus(); showToast('Digite um nome válido para o canal.'); return; }
  const duplicate = community.voiceChannels.some((channel) => channel.name === name && channel.id !== editingVoiceChannelId);
  if (duplicate) { voiceChannelNameInput.focus(); showToast('Esse canal de voz já existe.'); return; }
  const channel = community.voiceChannels.find((item) => item.id === editingVoiceChannelId);
  if (channel) channel.name = name;
  else community.voiceChannels.push({ id: `voice-${crypto.randomUUID()}`, name, inviteCode: createInviteCode() });
  saveCommunities(); voiceChannelDialog.close(); renderVoiceChannels();
}
function deleteVoiceChannel(channel) {
  const community = communities.find((item) => item.id === currentCommunityId);
  if (!community) return;
  const wasCallView = voiceCallViewActive;
  if (voiceRoom.joined && activeVoiceCommunityId === community.id && activeVoiceChannelId === channel.id) leaveVoiceCall();
  else if (voiceRoom.joining && activeVoiceCommunityId === community.id && activeVoiceChannelId === channel.id) voiceRoom.cancelJoin();
  community.voiceChannels = community.voiceChannels.filter((item) => item.id !== channel.id);
  if (activeVoiceCommunityId === community.id && activeVoiceChannelId === channel.id) activeVoiceChannelId = null;
  if (selectedVoiceChannelId === channel.id) selectedVoiceChannelId = community.voiceChannels[0]?.id || null;
  voiceCallViewActive = false;
  document.querySelector('#voice-call-view').hidden = true; messageScroll.hidden = false;
  saveCommunities(); renderVoiceChannels();
  if (wasCallView && community.channels.length) selectChannel(community.channels[0], false);
}
document.querySelector('#add-voice-channel').addEventListener('click', () => showVoiceChannelDialog());
document.querySelector('#save-voice-channel').addEventListener('click', saveVoiceChannel);
voiceChannelNameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); saveVoiceChannel(); } });
const communityDialog = document.querySelector('#community-dialog');
const communityNameInput = document.querySelector('#community-name-input');
const communityImageInput = document.querySelector('#community-image-input');
let editingCommunityId = null;
let communityIconDraft = '';
function previewCommunityImage() {
  const fallback = communityNameInput.value.trim()[0]?.toUpperCase() || '?';
  setImagePreview(document.querySelector('#community-image-preview'), communityIconDraft, fallback);
}
function showCommunityDialog(communityId = null) {
  editingCommunityId = communityId;
  const community = communities.find((item) => item.id === communityId);
  communityNameInput.value = community?.name || '';
  communityIconDraft = community?.icon || '';
  communityImageInput.value = '';
  document.querySelector('#community-dialog-eyebrow').textContent = community ? 'PERSONALIZAR COMUNIDADE' : 'NOVA COMUNIDADE';
  document.querySelector('#community-dialog-title').textContent = community ? 'Editar comunidade' : 'Criar comunidade';
  document.querySelector('#save-community').textContent = community ? 'Salvar alterações' : 'Criar comunidade';
  document.querySelector('#community-join-open').hidden = Boolean(community);
  previewCommunityImage();
  communityDialog.showModal(); communityNameInput.focus();
}
const communityConfigDialog = document.querySelector('#community-config-dialog');
let configuringCommunityId = null;
let pendingDeleteCommunityId = null;
function showCommunityConfig(communityId) {
  const community = communities.find((item) => item.id === communityId);
  if (!community) return;
  configuringCommunityId = communityId;
  if (currentCommunityId !== communityId) openCommunity(communityId);
  document.querySelector('#community-config-title').textContent = `Configurar ${community.name}`;
  document.querySelector('#community-config-summary').textContent = `${community.channels.length} ${community.channels.length === 1 ? 'canal de texto' : 'canais de texto'} · ${community.voiceChannels.length} ${community.voiceChannels.length === 1 ? 'canal de voz' : 'canais de voz'}.`;
  const owner = isCommunityOwner(community);
  for (const id of ['config-edit-community', 'config-add-text-channel', 'config-add-voice-channel']) document.querySelector(`#${id}`).hidden = !owner;
  document.querySelector('#config-community-invite').hidden = !currentAccount || !cloudBackendEnabled();
  communityConfigDialog.showModal();
}
function showDeleteCommunity(communityId) {
  const community = communities.find((item) => item.id === communityId);
  if (!community) return;
  pendingDeleteCommunityId = communityId;
  document.querySelector('#delete-community-title').textContent = `Excluir ${community.name}?`;
  document.querySelector('#delete-community-description').textContent = 'A comunidade será removida para todos os membros. Canais e mensagens dela também serão apagados.';
  document.querySelector('#delete-community-dialog').showModal();
}
document.querySelector('#server-context-menu').addEventListener('click', (event) => {
  const action = event.target.closest('[data-server-action]')?.dataset.serverAction;
  const communityId = serverContextCommunityId;
  closeServerContextMenu();
  if (!communityId) return;
  if (action === 'edit') showCommunityDialog(communityId);
  else if (action === 'configure') showCommunityConfig(communityId);
  else if (action === 'delete') showDeleteCommunity(communityId);
});
document.querySelector('#config-edit-community').addEventListener('click', () => {
  communityConfigDialog.close(); showCommunityDialog(configuringCommunityId);
});
document.querySelector('#config-add-text-channel').addEventListener('click', () => {
  communityConfigDialog.close();
  if (currentCommunityId !== configuringCommunityId) openCommunity(configuringCommunityId);
  channelNameInput.value = ''; createChannelDialog.showModal(); channelNameInput.focus();
});
document.querySelector('#config-add-voice-channel').addEventListener('click', () => {
  communityConfigDialog.close();
  if (currentCommunityId !== configuringCommunityId) openCommunity(configuringCommunityId);
  showVoiceChannelDialog();
});
document.querySelector('#config-community-invite').addEventListener('click', async () => {
  if (!configuringCommunityId || !currentAccount) return;
  try {
    const { code, expiresAt } = await accountRequest(`/communities/${encodeURIComponent(configuringCommunityId)}/invites`, { method: 'POST', body: '{}' });
    try { await navigator.clipboard.writeText(code); } catch {}
    const expiration = new Date(expiresAt).toLocaleDateString('pt-BR');
    window.prompt(`Convite válido até ${expiration}. Copie e envie para um amigo:`, code);
  } catch (error) { showToast(accountErrorMessage(error)); }
});
document.querySelector('#community-join-open').addEventListener('click', () => {
  if (!currentAccount) { communityDialog.close(); document.querySelector('#account-dialog').showModal(); return; }
  if (!cloudBackendEnabled()) { showToast('Entre em uma versão conectada ao servidor VOXEN para usar convites.'); return; }
  communityDialog.close(); document.querySelector('#community-join-code').value = '';
  document.querySelector('#community-join-dialog').showModal(); document.querySelector('#community-join-code').focus();
});
document.querySelector('#community-join-confirm').addEventListener('click', async () => {
  const button = document.querySelector('#community-join-confirm');
  const codeInput = document.querySelector('#community-join-code');
  const code = codeInput.value.trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(code)) { showToast('O código do servidor precisa ter 32 caracteres hexadecimais.'); codeInput.focus(); return; }
  button.disabled = true;
  try {
    const result = await accountRequest('/community-invites/join', { method: 'POST', body: JSON.stringify({ code }) });
    const community = result.community;
    const index = communities.findIndex((item) => item.id === community.id);
    if (index >= 0) communities[index] = community; else communities.unshift(community);
    localStorage.setItem(communitiesStorageKey, JSON.stringify(communities));
    document.querySelector('#community-join-dialog').close();
    openCommunity(community.id, community.channels[0] || 'geral');
    showToast(`Você entrou em ${community.name}.`);
  } catch (error) { showToast(accountErrorMessage(error)); }
  finally { button.disabled = false; }
});
document.querySelector('#community-join-code').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); document.querySelector('#community-join-confirm').click(); }
});
document.querySelector('#config-voice-invite').addEventListener('click', () => {
  communityConfigDialog.close();
  if (currentCommunityId !== configuringCommunityId) openCommunity(configuringCommunityId);
  document.querySelector('#voice-invite-open').click();
});
document.querySelector('#cancel-delete-community').addEventListener('click', () => document.querySelector('#delete-community-dialog').close());
document.querySelector('#confirm-delete-community').addEventListener('click', () => {
  const community = communities.find((item) => item.id === pendingDeleteCommunityId);
  if (!community) return;
  if ((voiceRoom.joined || voiceRoom.joining) && activeVoiceCommunityId === community.id) {
    if (voiceRoom.joining) voiceRoom.cancelJoin(); else voiceRoom.leave();
  }
  communities = communities.filter((item) => item.id !== community.id);
  delete testBotState.communities[community.id];
  Object.keys(localMessages).filter((key) => key.startsWith(`community:${community.id}:`)).forEach((key) => delete localMessages[key]);
  saveCommunities(); saveLocalMessages(); saveTestBotState(); renderCommunityRail();
  document.querySelector('#delete-community-dialog').close(); pendingDeleteCommunityId = null;
  if (currentCommunityId === community.id) {
    if (communities.length) openCommunity(communities[0].id);
    else showHome();
  }
});
document.querySelector('#add-server').addEventListener('click', () => showCommunityDialog());
document.querySelector('#community-settings-open').addEventListener('click', () => showCommunityConfig(currentCommunityId));
communityNameInput.addEventListener('input', previewCommunityImage);
communityImageInput.addEventListener('change', async () => {
  try { communityIconDraft = await readImageFile(communityImageInput.files?.[0]); previewCommunityImage(); }
  catch (error) { communityImageInput.value = ''; showToast(error.message); }
});
document.querySelector('#clear-community-image').addEventListener('click', () => {
  communityIconDraft = ''; communityImageInput.value = ''; previewCommunityImage();
});
function saveCommunity() {
  const name = communityNameInput.value.trim().replace(/\s+/g, ' ');
  if (!name) { communityNameInput.focus(); showToast('Digite um nome para a comunidade.'); return; }
  let community = communities.find((item) => item.id === editingCommunityId);
  if (!community) {
    community = { id: `community-${crypto.randomUUID()}`, name, channels: ['geral'], voiceChannels: [{ id: `voice-${crypto.randomUUID()}`, name: 'Voz', inviteCode: createInviteCode() }], icon: '', nicknames: {} };
    communities.push(community);
  }
  community.name = name; community.icon = communityIconDraft;
  const selectedChannel = document.querySelector('.channel.active')?.dataset.channel || 'geral';
  saveCommunities(); communityDialog.close();
  openCommunity(community.id, community.channels.includes(selectedChannel) ? selectedChannel : 'geral');
}
document.querySelector('#save-community').addEventListener('click', saveCommunity);
communityNameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); saveCommunity(); } });
const createChannelDialog = document.querySelector('#create-channel-dialog');
const channelNameInput = document.querySelector('#channel-name-input');
document.querySelector('#add-channel').addEventListener('click', () => {
  if (!currentCommunityId) return;
  channelNameInput.value = ''; createChannelDialog.showModal(); channelNameInput.focus();
});
function createChannel() {
  const community = communities.find((item) => item.id === currentCommunityId);
  const name = channelNameInput.value.trim().toLocaleLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '');
  if (!community) return;
  if (!name) { channelNameInput.focus(); showToast('Digite um nome válido para o canal.'); return; }
  if (community.channels.includes(name)) { channelNameInput.focus(); showToast('Esse canal já existe.'); return; }
  community.channels.push(name); saveCommunities(); createChannelDialog.close(); renderChannels(); selectChannel(name, false);
}
document.querySelector('#create-channel-confirm').addEventListener('click', createChannel);
channelNameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); createChannel(); } });

const profileDialog = document.querySelector('#settings-dialog');
const profileImageInput = document.querySelector('#profile-image-input');
const profileBannerInput = document.querySelector('#profile-banner-input');
const profileBannerEffectInput = document.querySelector('#profile-banner-effect');
const themeBackgroundInput = document.querySelector('#theme-background-input');
const themeBaseColorInput = document.querySelector('#theme-base-color');
const themeAccentColorInput = document.querySelector('#theme-accent-color');
let profileAvatarDraft = currentProfile.avatar;
let profileAvatarCropDraft = normalizeCrop(currentProfile.avatarCrop);
let profileBannerCropDraft = normalizeCrop(currentProfile.bannerCrop);
let profileFieldsLoaded = false;
let profilePresenceDraft = normalizePresenceStatus(currentProfile.presenceStatus);
function selectSettingsTab(tabName) {
  const audioSelected = tabName === 'audio';
  const profileSelected = tabName === 'profile';
  document.querySelector('#settings-audio-tab').classList.toggle('active', audioSelected);
  document.querySelector('#settings-audio-tab').setAttribute('aria-selected', String(audioSelected));
  document.querySelector('#settings-profile-tab').classList.toggle('active', profileSelected);
  document.querySelector('#settings-profile-tab').setAttribute('aria-selected', String(profileSelected));
  document.querySelector('#settings-config-tab').classList.toggle('active', !audioSelected && !profileSelected);
  document.querySelector('#settings-config-tab').setAttribute('aria-selected', String(!audioSelected && !profileSelected));
  document.querySelector('#settings-audio-panel').hidden = !audioSelected;
  document.querySelector('#settings-profile-panel').hidden = !profileSelected;
  document.querySelector('#settings-config-panel').hidden = audioSelected || profileSelected;
  if (profileSelected && !profileFieldsLoaded) populateProfileFields();
  if (profileSelected && (micTestPending || micTestStream)) stopMicrophoneTest();
  if (!audioSelected) renderAccountSettings();
}
function renderAccountSettings() {
  const fields = document.querySelector('#account-config-fields');
  if (!fields) return;
  const signedIn = Boolean(currentAccount);
  if (!signedIn) accountEmailVisible = false;
  fields.hidden = !signedIn;
  document.querySelector('#account-logout').hidden = !signedIn;
  document.querySelector('#settings-account-email').textContent = signedIn
    ? (accountEmailVisible ? currentAccount.email || 'E-mail indisponível' : '••••••••••••')
    : 'Entre na sua conta para ver o e-mail.';
  const visibilityButton = document.querySelector('#toggle-account-email');
  visibilityButton.setAttribute('aria-label', accountEmailVisible ? 'Ocultar e-mail' : 'Mostrar e-mail');
  visibilityButton.title = accountEmailVisible ? 'Ocultar e-mail' : 'Mostrar e-mail';
  visibilityButton.dataset.visible = String(accountEmailVisible);
  document.querySelector('#change-password-open').disabled = !signedIn;
}
function populateProfileFields() {
  document.querySelector('#profile-display-input').value = currentProfile.displayName;
  document.querySelector('#profile-username-input').value = currentProfile.username;
  document.querySelector('#profile-birthdate-input').value = currentProfile.birthDate;
  document.querySelector('#profile-bio-input').value = currentProfile.bio;
  profilePresenceDraft = normalizePresenceStatus(currentProfile.presenceStatus);
  renderPresenceOptions();
  renderThemeSettings();
  const now = new Date();
  document.querySelector('#profile-birthdate-input').max = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  document.querySelector('#server-nickname-field').hidden = !currentCommunityId;
  document.querySelector('#server-nickname-input').value = communities.find((item) => item.id === currentCommunityId)?.nicknames?.[currentProfile.username] || '';
  profileAvatarDraft = currentProfile.avatar; profileImageInput.value = '';
  profileAvatarCropDraft = normalizeCrop(currentProfile.avatarCrop);
  profileBannerCropDraft = normalizeCrop(currentProfile.bannerCrop);
  profileBannerEffectInput.value = normalizeBannerEffect(currentProfile.bannerEffect);
  setCropControls('profile-avatar', profileAvatarCropDraft);
  setCropControls('profile-banner', profileBannerCropDraft);
  setImagePreview(document.querySelector('#profile-image-preview'), profileAvatarDraft, currentProfile.displayName[0].toUpperCase(), profileAvatarCropDraft);
  profileBannerInput.value = '';
  profileBannerRemoved = false; profileBannerDraftBlob = null;
  if (profileBannerDraftUrl) URL.revokeObjectURL(profileBannerDraftUrl);
  profileBannerDraftUrl = '';
  renderProfileBannerPreview();
  profileFieldsLoaded = true;
}
function renderThemeBackgroundPreview(url = '', type = 'image') {
  const preview = document.querySelector('#theme-background-preview');
  if (themeBackgroundPreviewUrl && themeBackgroundPreviewUrl !== url) URL.revokeObjectURL(themeBackgroundPreviewUrl);
  themeBackgroundPreviewUrl = url && url !== themeBackgroundDraftUrl ? url : '';
  preview.replaceChildren();
  if (!url) { const label = document.createElement('span'); label.textContent = 'Prévia do fundo'; preview.append(label); return; }
  const media = document.createElement(type === 'video' ? 'video' : 'img');
  media.src = url;
  if (media instanceof HTMLVideoElement) { media.autoplay = true; media.loop = true; media.muted = true; media.playsInline = true; }
  else media.alt = '';
  const shade = document.createElement('span'); shade.className = 'theme-preview-shade'; shade.textContent = 'Prévia com camada de contraste';
  preview.append(media, shade);
}
async function renderThemeSettings() {
  themeBaseColorInput.value = localTheme.base;
  themeAccentColorInput.value = localTheme.accent;
  document.querySelector('#theme-background-input').value = '';
  themeBackgroundRemoved = false;
  themeBackgroundDraftBlob = null;
  if (themeBackgroundDraftUrl) URL.revokeObjectURL(themeBackgroundDraftUrl);
  themeBackgroundDraftUrl = '';
  applyLocalTheme(localTheme, false);
  if (localTheme.name === 'custom' && localTheme.backgroundId) {
    try {
      const blob = await loadThemeBackgroundBlob();
      if (blob) renderThemeBackgroundPreview(URL.createObjectURL(blob), localTheme.backgroundType);
      else renderThemeBackgroundPreview();
    } catch { renderThemeBackgroundPreview(); }
  } else renderThemeBackgroundPreview();
}
function setCropControls(prefix, crop) {
  for (const key of ['zoom', 'x', 'y']) {
    const value = crop[key];
    document.querySelector(`#${prefix}-${key}`).value = String(value);
    document.querySelector(`#${prefix}-${key}-value`).value = `${value}%`;
    document.querySelector(`#${prefix}-${key}-value`).textContent = `${value}%`;
  }
}
function renderProfileBannerPreview() {
  const url = profileBannerRemoved ? '' : profileBannerDraftUrl || profileBannerUrl;
  const type = profileBannerDraftBlob && (profileBannerDraftBlob.type.startsWith('video/') || /\.(mp4|webm)$/i.test(profileBannerDraftBlob.name))
    ? 'video' : profileBannerDraftBlob ? 'image' : currentProfile.bannerType;
  const effect = document.querySelector('#profile-banner-effect').value;
  setBannerPreview(document.querySelector('#profile-banner-preview'), url, type, profileBannerCropDraft, effect);
}
for (const [prefix, key] of [['profile-avatar', 'avatar'], ['profile-banner', 'banner']]) {
  for (const field of ['zoom', 'x', 'y']) {
    document.querySelector(`#${prefix}-${field}`).addEventListener('input', (event) => {
      const next = { ...(key === 'avatar' ? profileAvatarCropDraft : profileBannerCropDraft), [field]: Number(event.currentTarget.value) };
      if (key === 'avatar') {
        profileAvatarCropDraft = next;
        setImagePreview(document.querySelector('#profile-image-preview'), profileAvatarDraft, currentProfile.displayName[0].toUpperCase(), profileAvatarCropDraft);
      } else {
        profileBannerCropDraft = next;
        renderProfileBannerPreview();
      }
      document.querySelector(`#${prefix}-${field}-value`).value = `${next[field]}%`;
      document.querySelector(`#${prefix}-${field}-value`).textContent = `${next[field]}%`;
    });
  }
}
document.querySelector('#settings-audio-tab').addEventListener('click', () => selectSettingsTab('audio'));
document.querySelector('#settings-profile-tab').addEventListener('click', () => selectSettingsTab('profile'));
document.querySelector('#settings-config-tab').addEventListener('click', () => selectSettingsTab('config'));
document.querySelector('#toggle-account-email').addEventListener('click', () => {
  accountEmailVisible = !accountEmailVisible;
  renderAccountSettings();
});
document.querySelector('#change-password-open').addEventListener('click', () => {
  if (!currentAccount) return;
  const panel = document.querySelector('#password-change-panel');
  panel.hidden = false;
  document.querySelector('#current-password-input').focus();
});
document.querySelector('#cancel-password-change').addEventListener('click', () => {
  document.querySelector('#password-change-panel').hidden = true;
  for (const id of ['current-password-input', 'new-password-input', 'confirm-password-input']) document.querySelector(`#${id}`).value = '';
  const feedback = document.querySelector('#password-change-feedback'); feedback.hidden = true; feedback.textContent = '';
});
document.querySelector('#save-password-change').addEventListener('click', async () => {
  const currentPassword = document.querySelector('#current-password-input').value;
  const newPassword = document.querySelector('#new-password-input').value;
  const confirmation = document.querySelector('#confirm-password-input').value;
  const feedback = document.querySelector('#password-change-feedback');
  const submit = document.querySelector('#save-password-change');
  const showPasswordError = (message) => { feedback.textContent = message; feedback.hidden = false; };
  if (!currentPassword) { showPasswordError('Digite sua senha atual.'); return; }
  if (newPassword.length < 8 || newPassword.length > 128) { showPasswordError('A nova senha precisa ter de 8 a 128 caracteres.'); return; }
  if (newPassword !== confirmation) { showPasswordError('A confirmação não corresponde à nova senha.'); return; }
  submit.disabled = true; feedback.hidden = true;
  try {
    await accountRequest('/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
    document.querySelector('#cancel-password-change').click();
    showToast('Senha alterada com sucesso.');
  } catch (error) { showPasswordError(accountErrorMessage(error)); }
  finally { submit.disabled = false; }
});
function renderPresenceOptions() {
  document.querySelectorAll('[data-presence-option]').forEach((button) => {
    const selected = button.dataset.presenceOption === profilePresenceDraft;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}
document.querySelectorAll('[data-color-theme]').forEach((button) => button.addEventListener('click', () => {
  applyLocalTheme({ ...localTheme, name: button.dataset.colorTheme });
}));
themeBackgroundInput.addEventListener('change', () => {
  const file = themeBackgroundInput.files?.[0];
  if (!file) return;
  const isVideo = ['video/mp4', 'video/webm'].includes(file.type) || /\.(mp4|webm)$/i.test(file.name);
  const isImage = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
  if (!isVideo && !isImage) { themeBackgroundInput.value = ''; showToast('Escolha uma imagem, GIF ou vídeo MP4/WebM.'); return; }
  if (file.size > 40 * 1024 * 1024) { themeBackgroundInput.value = ''; showToast('O fundo precisa ter até 40 MB.'); return; }
  if (themeBackgroundDraftUrl) URL.revokeObjectURL(themeBackgroundDraftUrl);
  themeBackgroundDraftBlob = file;
  themeBackgroundDraftType = isVideo ? 'video' : 'image';
  themeBackgroundDraftUrl = URL.createObjectURL(file);
  themeBackgroundRemoved = false;
  renderThemeBackgroundPreview(themeBackgroundDraftUrl, themeBackgroundDraftType);
});
document.querySelector('#clear-theme-background').addEventListener('click', () => {
  themeBackgroundInput.value = '';
  if (themeBackgroundDraftUrl) URL.revokeObjectURL(themeBackgroundDraftUrl);
  themeBackgroundDraftUrl = ''; themeBackgroundDraftBlob = null; themeBackgroundRemoved = true;
  renderThemeBackgroundPreview();
});
document.querySelector('#apply-custom-theme').addEventListener('click', async () => {
  try {
    if (themeBackgroundDraftBlob) await saveThemeBackgroundBlob(themeBackgroundDraftBlob);
    else if (themeBackgroundRemoved) await deleteThemeBackgroundBlob();
    applyLocalTheme({
      ...localTheme,
      name: 'custom',
      base: normalizeThemeColor(themeBaseColorInput.value, '#22202a'),
      accent: normalizeThemeColor(themeAccentColorInput.value, '#ad91ff'),
      backgroundId: themeBackgroundRemoved ? '' : themeBackgroundDraftBlob || localTheme.backgroundId ? themeBackgroundStorageId() : '',
      backgroundType: themeBackgroundDraftBlob ? themeBackgroundDraftType : localTheme.backgroundType,
    });
    if (themeBackgroundDraftUrl) URL.revokeObjectURL(themeBackgroundDraftUrl);
    themeBackgroundDraftUrl = ''; themeBackgroundDraftBlob = null; themeBackgroundRemoved = false;
    await renderThemeSettings();
    showToast(currentAccount ? 'Tema personalizado aplicado à sua conta neste dispositivo.' : 'Tema personalizado aplicado neste dispositivo.');
  } catch (error) { showToast(error.message || 'Não foi possível aplicar o tema.'); }
});
document.querySelectorAll('[data-presence-option]').forEach((button) => button.addEventListener('click', () => {
  profilePresenceDraft = normalizePresenceStatus(button.dataset.presenceOption);
  currentProfile.presenceStatus = profilePresenceDraft;
  saveProfile();
  renderPresenceOptions();
  updateProfileAppearance();
  if (currentAccount) sendPresenceHeartbeat();
}));
profileBannerEffectInput.addEventListener('change', renderProfileBannerPreview);
profileImageInput.addEventListener('change', async () => {
  try {
    profileAvatarDraft = await readImageFile(profileImageInput.files?.[0]);
    setImagePreview(document.querySelector('#profile-image-preview'), profileAvatarDraft, currentProfile.displayName[0].toUpperCase(), profileAvatarCropDraft);
  } catch (error) { profileImageInput.value = ''; showToast(error.message); }
});
document.querySelector('#clear-profile-image').addEventListener('click', () => {
  profileAvatarDraft = ''; profileImageInput.value = '';
  setImagePreview(document.querySelector('#profile-image-preview'), '', currentProfile.displayName[0].toUpperCase(), profileAvatarCropDraft);
});
profileBannerInput.addEventListener('change', () => {
  const file = profileBannerInput.files?.[0];
  if (!file) return;
  const isVideo = ['video/mp4', 'video/webm'].includes(file.type) || /\.(mp4|webm)$/i.test(file.name);
  const isImage = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
  if (!isVideo && !isImage) { profileBannerInput.value = ''; showToast('Escolha uma imagem, GIF ou vídeo MP4/WebM.'); return; }
  if (file.size > 40 * 1024 * 1024) { profileBannerInput.value = ''; showToast('O banner precisa ter até 40 MB.'); return; }
  if (profileBannerDraftUrl) URL.revokeObjectURL(profileBannerDraftUrl);
  profileBannerDraftBlob = file;
  profileBannerDraftUrl = URL.createObjectURL(file);
  profileBannerRemoved = false;
  renderProfileBannerPreview();
});
document.querySelector('#clear-profile-banner').addEventListener('click', () => {
  profileBannerInput.value = '';
  if (profileBannerDraftUrl) URL.revokeObjectURL(profileBannerDraftUrl);
  profileBannerDraftUrl = ''; profileBannerDraftBlob = null; profileBannerRemoved = true;
  renderProfileBannerPreview();
});
document.querySelector('#save-profile').addEventListener('click', async () => {
  const displayName = document.querySelector('#profile-display-input').value.trim();
  const username = document.querySelector('#profile-username-input').value.trim().replace(/^@/, '').toLowerCase();
  const birthDate = document.querySelector('#profile-birthdate-input').value;
  const bio = document.querySelector('#profile-bio-input').value.trim();
  const presenceStatus = normalizePresenceStatus(profilePresenceDraft);
  const nickname = document.querySelector('#server-nickname-input').value.trim();
  if (!displayName || displayName.length > 32) { showToast('O apelido precisa ter entre 1 e 32 caracteres.'); return; }
  if (!/^[a-z0-9_]{3,24}$/.test(username)) { showToast('O @ deve ter de 3 a 24 letras, números ou _.'); return; }
  const now = new Date();
  const latestBirthDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (birthDate && birthDate > latestBirthDate) { showToast('A data de nascimento não pode ser no futuro.'); return; }
  const previousUsername = currentProfile.username;
  const oldBannerId = currentProfile.bannerId;
  const oldBannerUrl = profileBannerUrl;
  let bannerId = currentProfile.bannerId;
  let bannerType = currentProfile.bannerType;
  if (profileBannerDraftBlob) {
    bannerId = `banner-${crypto.randomUUID()}`;
    bannerType = profileBannerDraftBlob.type.startsWith('video/') || /\.(mp4|webm)$/i.test(profileBannerDraftBlob.name) ? 'video' : 'image';
    try { await saveBannerBlob(bannerId, profileBannerDraftBlob); }
    catch (error) { showToast(error.message); return; }
  } else if (profileBannerRemoved) {
    bannerId = '';
  }
  let updatedAccount = null;
  if (currentAccount) {
    try {
      ({ user: updatedAccount } = await accountRequest('/me', { method: 'PATCH', body: JSON.stringify({ displayName, username, bio, avatar: profileAvatarDraft, presenceStatus }) }));
    } catch (error) { showToast(accountErrorMessage(error)); return; }
  }
  const community = communities.find((item) => item.id === currentCommunityId);
  currentProfile = {
    ...currentProfile, displayName, username, birthDate, bio, presenceStatus, avatar: profileAvatarDraft,
    avatarCrop: normalizeCrop(profileAvatarCropDraft), bannerId, bannerType,
    bannerCrop: normalizeCrop(profileBannerCropDraft), bannerEffect: normalizeBannerEffect(profileBannerEffectInput.value),
  };
  if (updatedAccount) { currentAccount = updatedAccount; currentProfile.tag = updatedAccount.tag; currentProfile.email = updatedAccount.email || currentProfile.email; }
  if (profileBannerDraftUrl && profileBannerDraftBlob) profileBannerUrl = profileBannerDraftUrl;
  if (profileBannerRemoved) profileBannerUrl = '';
  profileBannerDraftUrl = ''; profileBannerDraftBlob = null; profileBannerRemoved = false;
  if (community) {
    const oldNickname = community.nicknames?.[previousUsername];
    if (community.nicknames) delete community.nicknames[previousUsername];
    if (nickname) community.nicknames[username] = nickname;
    else if (oldNickname) community.nicknames[username] = oldNickname;
    saveCommunities();
  }
  saveProfile(); updateProfileAppearance(); profileFieldsLoaded = false; profileDialog.close();
  if (currentAccount) sendPresenceHeartbeat();
  if ((bannerId !== oldBannerId || !bannerId) && oldBannerId) deleteBannerBlob(oldBannerId).catch(() => {});
  if ((!bannerId || bannerId !== oldBannerId) && oldBannerUrl && oldBannerUrl !== profileBannerUrl) URL.revokeObjectURL(oldBannerUrl);
  if (voiceRoom.joined) showToast('Perfil salvo. O nome na chamada muda na próxima entrada.');
  else showToast(currentAccount ? 'Perfil salvo na sua conta neste servidor local.' : 'Perfil salvo neste PC.');
});
function showHome() {
  clearInterval(communityMessageRefreshTimer);
  clearInterval(dmRefreshTimer); clearInterval(friendsRefreshTimer); activeDmUser = null;
  currentView = 'empty'; currentCommunityId = null; activeConversationKey = null;
  voiceCallViewActive = false; document.querySelector('#voice-call-view').hidden = true; messageScroll.hidden = false;
  document.querySelector('.app-shell').classList.remove('dm-mode');
  document.querySelector('#community-header').hidden = true;
  document.querySelector('#community-sidebar-empty').hidden = false;
  document.querySelector('#text-channel-heading').hidden = true;
  document.querySelector('#voice-heading').hidden = true;
  document.querySelector('#voice-channel-list').hidden = true;
  document.querySelector('#voice-invite-open').hidden = true;
  document.querySelector('#dm-sidebar').hidden = true;
  document.querySelector('#composer-wrap').hidden = true;
  document.querySelector('#member-group').hidden = true;
  document.querySelector('#voice-widget').hidden = true;
  document.querySelector('#open-dms').classList.remove('selected');
  document.querySelector('#members-title-text').textContent = 'VOXEN';
  updateConversationHeader('VOXEN', 'Escolha ou crie uma comunidade', '');
  renderCommunityRail();
  renderMessages('Nenhuma comunidade ainda', 'Crie sua comunidade pelo botão + para começar.');
}
document.querySelector('#dm-list').replaceChildren();
if (communities.length) openCommunity(communities[0].id);
else showHome();

document.querySelector('#disconnect-voice').addEventListener('click', leaveVoiceCall);
micButton.addEventListener('click', toggleMicrophone);

const audioSettingsDialog = document.querySelector('#settings-dialog');
const inputDeviceSelect = document.querySelector('#input-device');
const outputDeviceSelect = document.querySelector('#output-device');
const audioSettingsNote = document.querySelector('#audio-settings-note');
const micTestButton = document.querySelector('#mic-test-button');
const micTestStatus = document.querySelector('#mic-test-status');
const micLevelFill = document.querySelector('#mic-level-fill');
const outputSelectionSupported = typeof HTMLMediaElement.prototype.setSinkId === 'function';
let micTestStream = null;
let micTestContext = null;
let micTestFrame = 0;
let micTestRequest = 0;
let micTestPending = false;
let micTestCancelReject = null;
let hasMicrophonePermission = false;

async function stopMicrophoneTest(message = 'Teste parado; o microfone não está sendo captado.') {
  micTestRequest += 1;
  micTestPending = false;
  micTestCancelReject?.(new DOMException('Teste cancelado.', 'AbortError'));
  micTestCancelReject = null;
  if (micTestFrame) cancelAnimationFrame(micTestFrame);
  micTestFrame = 0;
  const stream = micTestStream;
  const context = micTestContext;
  micTestStream = null;
  micTestContext = null;
  stream?.getTracks().forEach((track) => track.stop());
  micLevelFill.style.width = '0%';
  micTestButton.textContent = 'Testar microfone';
  micTestButton.disabled = voiceRoom.joining || (voiceRoom.joined && Boolean(voiceRoom.localStream));
  micTestStatus.textContent = message;
  if (context && context.state !== 'closed') await context.close().catch(() => {});
}

async function startMicrophoneTest() {
  const requestId = ++micTestRequest;
  micTestPending = true;
  micTestButton.disabled = voiceRoom.joined && Boolean(voiceRoom.localStream);
  micTestButton.textContent = 'Cancelar pedido';
  let permissionTimeout;
  let rejectCancellation;
  const cancellation = new Promise((_, reject) => { rejectCancellation = reject; });
  micTestCancelReject = rejectCancellation;
  try {
    const selectedId = inputDeviceSelect.value;
    const mediaRequest = navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: true },
        autoGainControl: { ideal: true },
        channelCount: { ideal: 1 },
        ...(selectedId && selectedId !== '__none__' ? { deviceId: { exact: selectedId } } : {}),
      },
      video: false,
    }).then((stream) => {
      if (requestId !== micTestRequest) {
        stream.getTracks().forEach((track) => track.stop());
        throw new DOMException('Teste cancelado.', 'AbortError');
      }
      return stream;
    });
    micTestStream = await Promise.race([
      mediaRequest,
      cancellation,
      new Promise((_, reject) => {
        permissionTimeout = window.setTimeout(() => {
          const error = new Error('O pedido de permissão do microfone não respondeu em 15 segundos.');
          error.name = 'PermissionTimeoutError';
          reject(error);
        }, 15000);
      }),
    ]);
    micTestPending = false;
    if (micTestCancelReject === rejectCancellation) micTestCancelReject = null;
    if (requestId !== micTestRequest) {
      micTestStream.getTracks().forEach((track) => track.stop());
      micTestStream = null;
      return;
    }
    hasMicrophonePermission = true;
    await refreshAudioDevices();
    if (requestId !== micTestRequest || !micTestStream) return;
    const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('O teste de nível de áudio não está disponível neste Windows.');
    micTestContext = new AudioContextClass();
    if (micTestContext.state !== 'running') await micTestContext.resume();
    if (requestId !== micTestRequest || !micTestStream) return;
    const source = micTestContext.createMediaStreamSource(micTestStream);
    const analyser = micTestContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    micTestButton.textContent = 'Parar teste';
    micTestButton.disabled = false;
    micTestStatus.textContent = 'Teste ativo: fale para conferir o nível do microfone.';
    const updateMeter = () => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        const normalized = (sample - 128) / 128;
        sum += normalized * normalized;
      }
      const level = Math.sqrt(sum / samples.length);
      micLevelFill.style.width = `${Math.min(100, Math.round(level * 320))}%`;
      micTestFrame = requestAnimationFrame(updateMeter);
    };
    updateMeter();
  } catch (error) {
    if (requestId !== micTestRequest) return;
    const message = error.name === 'NotAllowedError'
      ? 'Permissão negada. Libere o microfone nas configurações do Windows para testar.'
      : error.name === 'NotFoundError' || error.name === 'OverconstrainedError'
        ? 'O microfone escolhido não está disponível. Selecione outro dispositivo.'
        : error.name === 'PermissionTimeoutError'
          ? 'A permissão do microfone não respondeu em 15 segundos. Tente novamente ou confira as permissões do Windows.'
          : error.message || 'Não foi possível iniciar o teste de microfone.';
    await stopMicrophoneTest(message);
    showToast(micTestStatus.textContent);
  } finally {
    window.clearTimeout(permissionTimeout);
    if (micTestCancelReject === rejectCancellation) micTestCancelReject = null;
  }
}
async function refreshAudioDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    audioSettingsNote.textContent = 'Este ambiente não permite listar dispositivos de áudio.';
    return;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (devices.some((device) => device.kind === 'audioinput' && device.label)) {
      hasMicrophonePermission = true;
    }
    const fillSelect = (select, kind, preference, defaultLabel, deviceLabel) => {
      const currentSelection = select.value;
      const available = devices.filter((device) => device.kind === kind);
      const systemDefault = available.find((device) => device.deviceId === 'default');
      const shownDefaultLabel = systemDefault?.label
        ? `${defaultLabel} — ${systemDefault.label.replace(/^default\s*[-:—]?\s*/i, '')}`
        : defaultLabel;
      const namedDevices = available.filter((device) => device.deviceId !== 'default');
      select.replaceChildren(new Option(shownDefaultLabel, ''));
      namedDevices.forEach((device, index) => {
        const label = device.label || `${deviceLabel} ${index + 1}`;
        select.add(new Option(label, device.deviceId));
      });
      if (preference && !namedDevices.some((device) => device.deviceId === preference)) {
        select.add(new Option('Dispositivo salvo (indisponível)', preference));
      }
      select.value = namedDevices.some((device) => device.deviceId === currentSelection)
        ? currentSelection
        : preference || '';
      if (!namedDevices.length && !systemDefault) select.add(new Option(`Nenhum ${deviceLabel.toLowerCase()} encontrado`, '__none__'));
    };
    fillSelect(inputDeviceSelect, 'audioinput', audioPreferences.inputDeviceId, 'Padrão do Windows', 'Microfone');
    fillSelect(outputDeviceSelect, 'audiooutput', audioPreferences.outputDeviceId, 'Padrão do Windows', 'Saída de áudio');
    outputDeviceSelect.disabled = !outputSelectionSupported;
    micTestButton.disabled = voiceRoom.joining || (voiceRoom.joined && Boolean(voiceRoom.localStream));
    const connectionNote = voiceRoom.joining
      ? 'Salvar durante uma tentativa de entrada cancela essa tentativa; entre novamente para usar as mudanças. '
      : voiceRoom.joined && voiceRoom.muted && !voiceRoom.localStream
        ? 'As mudanças de microfone serão usadas quando você ativá-lo; a saída pode ser trocada agora. '
      : voiceRoom.joined
        ? 'Trocas de dispositivo são aplicadas durante a chamada. '
        : '';
    const deviceNote = !hasMicrophonePermission
      ? 'Clique em “Testar microfone” e permita o acesso; depois disso a lista pode mostrar os nomes dos dispositivos.'
      : 'Permissão concedida. Se algum dispositivo não aparecer, confira se o Windows está detectando-o.';
    audioSettingsNote.textContent = connectionNote + (outputSelectionSupported
      ? deviceNote
      : 'O WebView desta versão não permite escolher a saída de áudio; será usada a saída padrão do Windows.');
  } catch {
    audioSettingsNote.textContent = 'Não foi possível carregar a lista de dispositivos de áudio.';
  }
}

document.querySelector('#audio-settings-open').addEventListener('click', async () => {
  profileFieldsLoaded = false;
  selectSettingsTab('audio');
  if (voiceRoom.joining) {
    voiceRoom.cancelJoin();
    showToast('Tentativa de entrada cancelada para ajustar o áudio.');
  }
  await refreshAudioDevices();
  audioSettingsDialog.showModal();
});
document.querySelector('#profile-avatar-small').addEventListener('click', () => {
  profileFieldsLoaded = false;
  selectSettingsTab('profile');
  audioSettingsDialog.showModal();
});
document.querySelector('#refresh-audio-devices').addEventListener('click', refreshAudioDevices);
micTestButton.addEventListener('click', () => {
  if (micTestPending) stopMicrophoneTest('Teste cancelado; o microfone não está sendo captado.');
  else if (micTestStream) stopMicrophoneTest();
  else startMicrophoneTest();
});
inputDeviceSelect.addEventListener('change', () => {
  if (micTestStream) stopMicrophoneTest('Dispositivo alterado. Inicie o teste novamente para conferir este microfone.');
});
audioSettingsDialog.addEventListener('close', () => {
  stopMicrophoneTest();
  accountEmailVisible = false;
  renderAccountSettings();
  document.querySelector('#cancel-password-change').click();
});
document.querySelector('#save-audio-settings').addEventListener('click', async () => {
  await stopMicrophoneTest();
  const cancelledPendingJoin = voiceRoom.joining;
  if (cancelledPendingJoin) voiceRoom.cancelJoin();
  const nextPreferences = {
    inputDeviceId: inputDeviceSelect.value === '__none__' ? '' : inputDeviceSelect.value,
    outputDeviceId: outputDeviceSelect.value === '__none__' ? '' : outputDeviceSelect.value,
  };
  let inputApplied = false;
  if (voiceRoom.joined) {
    try {
      const micNotStarted = voiceRoom.muted && !voiceRoom.localStream;
      if (nextPreferences.inputDeviceId !== audioPreferences.inputDeviceId && !micNotStarted) {
        await voiceRoom.setInputDevice(nextPreferences.inputDeviceId);
        inputApplied = true;
      }
      if (nextPreferences.outputDeviceId !== audioPreferences.outputDeviceId) {
        await voiceRoom.setOutputDevice(nextPreferences.outputDeviceId);
      }
    } catch (error) {
      if (inputApplied) {
        audioPreferences = { ...audioPreferences, inputDeviceId: nextPreferences.inputDeviceId };
        localStorage.setItem(audioPreferencesStorageKey, JSON.stringify(audioPreferences));
      }
      const message = inputApplied
        ? 'Microfone atualizado; não foi possível trocar a saída de áudio.'
        : error.name === 'NotAllowedError'
        ? 'O Windows não permitiu abrir o microfone escolhido.'
        : error.name === 'NotFoundError' || error.name === 'OverconstrainedError'
          ? 'O dispositivo escolhido não está disponível.'
          : 'Não foi possível aplicar as configurações de áudio.';
      showToast(message);
      return;
    }
  }
  audioPreferences = nextPreferences;
  localStorage.setItem(audioPreferencesStorageKey, JSON.stringify(audioPreferences));
  audioSettingsDialog.close();
  showToast(cancelledPendingJoin
    ? 'Preferências salvas. Entre novamente para aplicar o microfone escolhido.'
    : voiceRoom.joined
      ? 'Dispositivos de áudio atualizados.'
      : 'Preferências de áudio salvas.');
});

const inviteDialog = document.querySelector('#voice-invite-dialog');
const inviteCodeInput = document.querySelector('#voice-invite-code');
const joinCodeInput = document.querySelector('#voice-join-code');
document.querySelector('#voice-invite-open').addEventListener('click', () => {
  const channel = getSelectedVoiceChannel();
  if (!channel) { showToast('Crie um canal de voz antes de gerar um convite.'); return; }
  inviteCode = channel.inviteCode;
  inviteCodeInput.value = inviteCode;
  document.querySelector('#voice-invite-title').textContent = `Convide alguém para ${channel.name}`;
  joinCodeInput.value = '';
  joinCodeInput.disabled = voiceRoom.joined || voiceRoom.joining;
  document.querySelector('#use-voice-invite').disabled = voiceRoom.joined || voiceRoom.joining;
  inviteDialog.showModal();
});
document.querySelector('#copy-voice-invite').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteCode);
    showToast('Código de convite copiado.');
  } catch {
    inviteCodeInput.focus();
    inviteCodeInput.select();
    showToast('Não foi possível copiar automaticamente. Selecione e copie o código.');
  }
});
document.querySelector('#use-voice-invite').addEventListener('click', () => {
  const candidate = joinCodeInput.value.replace(/\s/g, '').toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(candidate)) {
    showToast('O código precisa ter 32 caracteres hexadecimais.');
    joinCodeInput.focus();
    return;
  }
  inviteCode = candidate;
  localStorage.setItem(INVITE_STORAGE_KEY, inviteCode);
  const channel = getSelectedVoiceChannel();
  if (channel) { channel.inviteCode = inviteCode; saveCommunities(); }
  inviteDialog.close();
  showToast('Código salvo. Agora entre na sala de voz.');
});

function resizeMessageComposer(input = document.querySelector('#message-input')) {
  if (!input) return;
  input.style.height = '24px';
  const maxHeight = 144;
  input.style.height = `${Math.min(input.scrollHeight, maxHeight)}px`;
  input.style.overflowY = input.scrollHeight > maxHeight ? 'auto' : 'hidden';
}
async function sendMessage() {
  const input = document.querySelector('#message-input');
  const value = input.value.trim();
  if (!value || !activeConversationKey) return;
  if (currentView === 'dm') {
    if (!activeDmUser) return;
    if (activeDmUser.isTestBot) {
      const key = activeConversationKey;
      const now = Date.now();
      appendLocalConversationMessage(key, {
        sender: currentProfile.displayName, userId: currentAccount?.id || currentProfile.username,
        isMe: true, text: value, createdAt: now, time: displayTime(now), color: 'self',
        ...(pendingReply ? { replyTo: { id: pendingReply.id || pendingReply.localId, sender: pendingReply.sender || currentProfile.displayName, text: pendingReply.text || '' } } : {}),
      });
      input.value = '';
      resizeMessageComposer(input);
      setPendingReply(null);
      scheduleTestBotReplies([activeDmUser.botId], key);
      return;
    }
    if (!currentAccount) return;
    queueCloudMessage({ key: activeConversationKey, text: value, target: { type: 'dm', to: activeDmUser.id } });
    input.value = '';
    resizeMessageComposer(input);
    input.focus();
    return;
  }
  if (currentView !== 'community') return;
  const community = communities.find((item) => item.id === currentCommunityId);
  if (currentAccount && cloudBackendEnabled() && community) {
    try {
      if (!community.ownerId) await syncCloudCommunities();
      const syncedCommunity = communities.find((item) => item.id === currentCommunityId);
      if (!syncedCommunity?.ownerId) throw new Error('community_sync_pending');
      const channel = document.querySelector('.channel.active')?.dataset.channel || 'geral';
      const key = activeConversationKey;
      queueCloudMessage({ key, text: value, target: { type: 'community', communityId: syncedCommunity.id, channelId: `text-${channel}` } });
      input.value = '';
      resizeMessageComposer(input);
      scheduleTestBotReplies(testBotState.communities[currentCommunityId] ?? [], activeConversationKey);
    } catch (error) { showToast(accountErrorMessage(error)); }
    input.focus();
    return;
  }
  const record = { sender: currentProfile.displayName, isMe: true, text: value, createdAt: Date.now(), time: displayTime(Date.now()), color: 'self' };
  const key = activeConversationKey;
  if (pendingReply) record.replyTo = { id: pendingReply.id || pendingReply.localId, sender: pendingReply.sender || currentProfile.displayName, text: pendingReply.text || '' };
  appendLocalConversationMessage(key, record);
  input.value = '';
  resizeMessageComposer(input);
  setPendingReply(null);
  scheduleTestBotReplies(testBotState.communities[currentCommunityId] ?? [], key);
}

document.querySelector('#send-button').addEventListener('click', sendMessage);
const messageInput = document.querySelector('#message-input');
messageInput.addEventListener('input', () => resizeMessageComposer(messageInput));
messageInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); sendMessage(); }
});

let accountMode = 'login';
function setAccountFeedback(message = '') {
  const feedback = document.querySelector('#account-feedback');
  feedback.textContent = message;
  feedback.hidden = !message;
}
function selectAccountMode(mode) {
  accountMode = mode;
  const registering = mode === 'register';
  document.querySelector('#account-register-fields').hidden = !registering;
  document.querySelector('#account-title').textContent = registering ? 'Crie seu perfil VOXEN' : 'Entre na sua conta';
  document.querySelector('#account-submit').textContent = registering ? 'Criar conta' : 'Entrar';
  document.querySelector('#account-password-hint').textContent = registering ? '· mínimo de 8 caracteres' : '';
  document.querySelector('#account-password').autocomplete = registering ? 'new-password' : 'current-password';
  document.querySelector('#account-login-tab').classList.toggle('active', !registering);
  document.querySelector('#account-register-tab').classList.toggle('active', registering);
  setAccountFeedback('');
}
document.querySelector('#account-login-tab').addEventListener('click', () => selectAccountMode('login'));
document.querySelector('#account-register-tab').addEventListener('click', () => selectAccountMode('register'));
document.querySelector('#account-voice-help-open').addEventListener('click', async () => {
  try {
    if (window.__TAURI__?.core?.invoke) await window.__TAURI__.core.invoke('open_metered_setup');
    else window.open('https://www.metered.ca/tools/openrelay/', '_blank', 'noopener,noreferrer');
  } catch {
    showToast('Não foi possível abrir o site da Metered. Acesse metered.ca/tools/openrelay pelo navegador.');
  }
});
document.querySelector('#account-open').addEventListener('click', () => {
  selectAccountMode(currentAccount ? 'login' : 'register');
  document.querySelector('#account-email').value = currentAccount?.email || '';
  document.querySelector('#account-logout').hidden = !currentAccount;
  document.querySelector('#account-dialog').showModal();
});
document.querySelector('#account-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.querySelector('#account-email').value.trim();
  const password = document.querySelector('#account-password').value;
  const submit = document.querySelector('#account-submit'); submit.disabled = true;
  setAccountFeedback('');
  const displayName = document.querySelector('#account-display-name').value.trim();
  const username = document.querySelector('#account-username').value.trim().replace(/^@/, '').toLowerCase();
  if (accountMode === 'register' && (!displayName || displayName.length > 32)) {
    setAccountFeedback('Escolha um nome de exibição de até 32 caracteres.'); submit.disabled = false; return;
  }
  if (accountMode === 'register' && !/^[a-z0-9_]{3,24}$/.test(username)) {
    setAccountFeedback('O @ precisa ter de 3 a 24 letras minúsculas, números ou _.'); submit.disabled = false; return;
  }
  if (password.length < 8 || password.length > 128) {
    setAccountFeedback('A senha precisa ter de 8 a 128 caracteres.'); submit.disabled = false; return;
  }
  const payload = accountMode === 'register'
    ? { email, password, displayName, username, avatar: currentProfile.avatar }
    : { email, password };
  try {
    const data = await accountRequest(accountMode === 'register' ? '/auth/register' : '/auth/login', { method: 'POST', body: JSON.stringify(payload) });
    await startAccountSession(data);
  } catch (error) { setAccountFeedback(accountErrorMessage(error)); }
  finally { submit.disabled = false; }
});
document.querySelector('#continue-guest').addEventListener('click', () => document.querySelector('#account-dialog').close());
document.querySelector('#account-logout').addEventListener('click', async () => {
  closeConversationSocket();
  await sendPresenceHeartbeat(false);
  try { await accountRequest('/auth/logout', { method: 'POST', body: '{}' }); } catch {}
  localStorage.removeItem(ACCOUNT_TOKEN_KEY);
  currentAccount = null;
  communitiesStorageKey = communitiesStorageBaseKey;
  messagesStorageKey = messagesStorageBaseKey;
  localThemeStorageKey = LOCAL_THEME_KEY;
  testBotStateStorageKey = TEST_BOT_STATE_BASE_KEY;
  audioPreferencesStorageKey = AUDIO_STORAGE_KEY;
  screenSharePreferencesStorageKey = SCREEN_SHARE_STORAGE_KEY;
  communities = loadCommunities(); localMessages = loadLocalMessages(); testBotState = loadTestBotState();
  localTheme = loadLocalTheme(); applyLocalTheme(localTheme, false);
  audioPreferences = getAudioPreferences(); screenSharePreferences = getScreenSharePreferences();
  refreshAudioDevices().catch(() => {});
  profileStorageKey = 'voxen.profile'; currentProfile = loadProfile();
  if (currentView === 'community' && !communities.some((community) => community.id === currentCommunityId)) showHome();
  cloudOwnedCommunityIds.clear(); clearTimeout(communitySyncTimer); clearInterval(communityMessageRefreshTimer);
  updateTestBotAccess();
  friendsState = { friends: [], incoming: [], outgoing: [] }; activeDmUser = null; clearInterval(dmRefreshTimer); clearInterval(friendsRefreshTimer);
  updateProfileAppearance(); renderDmList(); document.querySelector('#account-dialog').close();
  if (currentView === 'dm') openDirectMessages();
  showToast('Você saiu da conta.');
});
restoreAccountSession().catch(() => {});
gameActivityTimer = window.setInterval(refreshGameActivity, 12_000);
gamePresenceRefreshTimer = window.setInterval(() => { if (currentAccount) refreshFriends(); }, 30_000);
presenceHeartbeatTimer = window.setInterval(() => { if (currentAccount) sendPresenceHeartbeat(); }, 15_000);
refreshGameActivity();
function markVisibleConversationRead() {
  if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
  if (currentView === 'dm') markDmConversationRead().catch(() => {});
  else if (currentView === 'community') {
    const community = communities.find((item) => item.id === currentCommunityId);
    const channel = document.querySelector('.channel.active')?.dataset.channel;
    if (community && channel) {
      const key = getKey(community.id, channel);
      markCommunityChannelRead(key, community.id, `text-${channel}`, localMessages[key] || []);
    }
  }
}
window.addEventListener('focus', markVisibleConversationRead);
document.addEventListener('visibilitychange', markVisibleConversationRead);

const invokeWindowAction = window.__TAURI__?.core?.invoke;
const windowControls = document.querySelector('.window-controls');
if (!invokeWindowAction) {
  windowControls.hidden = true;
} else {
  const maximizeControl = document.querySelector('#window-maximize');
  const syncWindowState = async (maximized = null) => {
    try {
      const isMaximized = maximized ?? await invokeWindowAction('window_action', { action: 'is-maximized' });
      maximizeControl.dataset.maximized = String(isMaximized);
      maximizeControl.setAttribute('aria-label', isMaximized ? 'Restaurar' : 'Maximizar');
      maximizeControl.title = isMaximized ? 'Restaurar' : 'Maximizar';
    } catch {}
  };
  document.querySelector('#window-minimize').addEventListener('click', () => invokeWindowAction('window_action', { action: 'minimize' }).catch((error) => console.error(error)));
  const toggleWindowMaximize = async () => {
    try {
      const maximized = await invokeWindowAction('window_action', { action: 'toggle-maximize' });
      syncWindowState(maximized);
    } catch (error) { console.error(error); }
  };
  maximizeControl.addEventListener('click', toggleWindowMaximize);
  document.querySelector('#window-close').addEventListener('click', () => invokeWindowAction('window_action', { action: 'close' }).catch((error) => console.error(error)));
  syncWindowState();
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'F11' || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    toggleWindowMaximize();
  });
}

window.addEventListener('beforeunload', () => {
  stopMicrophoneTest();
  voiceRoom.leave();
  const token = localStorage.getItem(ACCOUNT_TOKEN_KEY);
  if (token) {
    fetch(`${ACCOUNT_API}/me/presence`, {
      method: 'POST', keepalive: true,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ online: false }),
    }).catch(() => {});
  }
  if (token && gameActivity) {
    fetch(`${ACCOUNT_API}/me/activity`, {
      method: 'POST', keepalive: true,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: null }),
    }).catch(() => {});
  }
});
