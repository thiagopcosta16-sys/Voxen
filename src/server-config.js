// Development defaults. Release workflows replace this file with the shared HTTPS/WSS origin.
window.VOXEN_SERVER_CONFIG = Object.freeze({
  apiBase: 'http://127.0.0.1:17315/api',
  signalingBase: 'ws://127.0.0.1:17315/signal',
  roomScopedSignaling: false,
});
