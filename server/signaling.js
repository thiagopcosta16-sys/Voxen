import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const HOST = process.env.VOXEN_SIGNAL_HOST ?? (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const parseInteger = (name, fallback, min, max) => {
  const value = Number.parseInt(process.env[name] ?? String(fallback), 10);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
};
const PORT = parseInteger('VOXEN_SIGNAL_PORT', Number.parseInt(process.env.PORT ?? '17315', 10) || 17315, 1, 65535);
const MAX_ROOM_SIZE = parseInteger('VOXEN_MAX_ROOM_SIZE', 4, 2, 16);
const DEFAULT_ORIGINS = ['http://127.0.0.1:1430', 'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'];
const allowedOrigins = new Set((process.env.VOXEN_ALLOWED_ORIGINS ?? DEFAULT_ORIGINS.join(','))
  .split(',').map((origin) => origin.trim()).filter(Boolean));
const httpAllowedOrigins = new Set([...allowedOrigins, 'http://127.0.0.1:1430', 'http://localhost:1430']);
const rooms = new Map();
const accountStorePath = process.env.VOXEN_ACCOUNT_STORE
  ?? join(dirname(fileURLToPath(import.meta.url)), 'data', 'accounts.json');
let accountStore = { ownerId: null, users: [], sessions: {}, friendRequests: [], messages: [], dmReads: [], messageReactions: [], reports: [], readTrackingStartedAt: Date.now() };
const hostedPool = process.env.DATABASE_URL
  ? new (await import('pg')).Pool({ connectionString: process.env.DATABASE_URL, max: 4, idleTimeoutMillis: 10_000 })
  : null;
const gameActivities = new Map();
const livePresence = new Map();
let persistenceQueue = Promise.resolve();
const accountStoreReady = (async () => {
  if (hostedPool) {
    await hostedPool.query(`CREATE TABLE IF NOT EXISTS voxen_state (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      state JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const result = await hostedPool.query('SELECT state FROM voxen_state WHERE id=1');
    const saved = result.rows[0]?.state;
    if (saved && typeof saved === 'object') {
      accountStore = {
        ownerId: typeof saved.ownerId === 'string' ? saved.ownerId : null,
        users: Array.isArray(saved.users) ? saved.users : [],
        sessions: saved.sessions && typeof saved.sessions === 'object' ? saved.sessions : {},
        friendRequests: Array.isArray(saved.friendRequests) ? saved.friendRequests : [],
        messages: Array.isArray(saved.messages) ? saved.messages : [],
        dmReads: Array.isArray(saved.dmReads) ? saved.dmReads : [],
        messageReactions: Array.isArray(saved.messageReactions) ? saved.messageReactions : [],
        reports: Array.isArray(saved.reports) ? saved.reports : [],
        readTrackingStartedAt: Number.isSafeInteger(saved.readTrackingStartedAt) ? saved.readTrackingStartedAt : Date.now(),
      };
    }
    return;
  }
  try {
    const saved = JSON.parse(await readFile(accountStorePath, 'utf8'));
    accountStore = {
      ownerId: typeof saved.ownerId === 'string' ? saved.ownerId : null,
      users: Array.isArray(saved.users) ? saved.users : [],
      sessions: saved.sessions && typeof saved.sessions === 'object' ? saved.sessions : {},
      friendRequests: Array.isArray(saved.friendRequests) ? saved.friendRequests : [],
      messages: Array.isArray(saved.messages) ? saved.messages : [],
      dmReads: Array.isArray(saved.dmReads) ? saved.dmReads : [],
      messageReactions: Array.isArray(saved.messageReactions) ? saved.messageReactions : [],
      reports: Array.isArray(saved.reports) ? saved.reports : [],
      readTrackingStartedAt: Number.isSafeInteger(saved.readTrackingStartedAt) ? saved.readTrackingStartedAt : Date.now(),
    };
    if (!Number.isSafeInteger(saved.readTrackingStartedAt)) await saveAccountStore();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
})();
function saveAccountStore() {
  // Hosted sessions stay in memory only so bearer tokens are never persisted in the database.
  const snapshot = JSON.stringify(hostedPool ? { ...accountStore, sessions: {} } : accountStore);
  persistenceQueue = persistenceQueue.then(async () => {
    if (hostedPool) {
      await hostedPool.query(`INSERT INTO voxen_state(id,state,updated_at) VALUES(1,$1::jsonb,NOW())
        ON CONFLICT(id) DO UPDATE SET state=EXCLUDED.state,updated_at=NOW()`, [snapshot]);
      return;
    }
    await mkdir(dirname(accountStorePath), { recursive: true });
    const temporaryPath = `${accountStorePath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, snapshot, { mode: 0o600 });
    await rename(temporaryPath, accountStorePath);
  });
  return persistenceQueue;
}
function publicUser(user, includeEmail = false, includeBio = false, includeActivity = false, includePresence = false) {
  const result = {
    id: user.id, displayName: user.displayName, username: user.username,
    tag: user.tag, avatar: user.avatar ?? '', isCreator: user.id === accountStore.ownerId,
  };
  if (includeEmail) result.email = user.email;
  if (includeBio) result.bio = user.bio ?? '';
  if (includeActivity) result.activity = getLiveGameActivity(user.id);
  if (includePresence) {
    result.presenceSetting = ['online', 'dnd', 'idle', 'ghost'].includes(user.presenceStatus) ? user.presenceStatus : 'online';
    result.presenceStatus = getLivePresence(user.id);
  }
  return result;
}
function getLivePresence(userId) {
  const presence = livePresence.get(userId);
  if (presence && Date.now() - presence.updatedAt < 45_000) return presence.status;
  if (presence) livePresence.delete(userId);
  return 'offline';
}
function getLiveGameActivity(userId) {
  const activity = gameActivities.get(userId);
  if (activity && Date.now() - activity.updatedAt < 45_000) return { gameId: activity.gameId, startedAt: activity.startedAt };
  if (activity) gameActivities.delete(userId);
  return null;
}
function sendJson(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
}
function apiError(status, message) { const error = new Error(message); error.status = status; return error; }
function readMessagePage(url) {
  const parsedLimit = Number(url.searchParams.get('limit') ?? 50);
  const limit = Number.isInteger(parsedLimit) ? Math.min(100, Math.max(1, parsedLimit)) : 50;
  const rawBefore = url.searchParams.get('before');
  const beforeId = String(url.searchParams.get('beforeId') ?? '');
  if (!rawBefore && !beforeId) return { limit, before: 0, beforeId: '' };
  const before = Number(rawBefore);
  if (!Number.isSafeInteger(before) || before < 0 || !/^[\da-f-]{36}$/i.test(beforeId)) throw apiError(400, 'invalid_message_cursor');
  return { limit, before, beforeId };
}
async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) throw apiError(413, 'request_too_large');
  }
  try { return body ? JSON.parse(body) : {}; }
  catch { throw apiError(400, 'invalid_json'); }
}
function userFromRequest(request) {
  const token = request.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1]?.toLowerCase();
  const userId = token && accountStore.sessions[token];
  return accountStore.users.find((user) => user.id === userId) ?? null;
}
function createSession(user) {
  const token = randomBytes(32).toString('hex');
  accountStore.sessions[token] = user.id;
  return token;
}
function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, passwordHash: scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex') };
}
function passwordMatches(password, user) {
  const actual = scryptSync(password, user.passwordSalt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const expected = Buffer.from(user.passwordHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
function createUniqueTag() {
  const usedTags = new Set(accountStore.users.map((user) => String(user.tag)));
  for (let digits = 6; ; digits += 1) {
    const start = 10n ** BigInt(digits - 1);
    const capacity = 9n * start;
    const end = start + capacity;
    const used = new Set([...usedTags].filter((tag) => tag.length === digits && /^[1-9]\d+$/.test(tag)));
    if (BigInt(used.size) >= capacity) continue;

    for (let attempt = 0; attempt < 64; attempt += 1) {
      const candidate = (start + randomBigIntBelow(capacity)).toString();
      if (!used.has(candidate)) return candidate;
    }

    // At high occupancy, choose uniformly from the remaining gaps instead
    // of repeatedly sampling numbers that are already assigned.
    const sorted = [...used].map(BigInt).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const gaps = [];
    let cursor = start;
    for (const value of sorted) {
      if (value < cursor) continue;
      if (value > cursor) gaps.push([cursor, value - 1n]);
      cursor = value + 1n;
    }
    if (cursor < end) gaps.push([cursor, end - 1n]);
    const available = capacity - BigInt(used.size);
    let offset = randomBigIntBelow(available);
    for (const [first, last] of gaps) {
      const gapSize = last - first + 1n;
      if (offset < gapSize) return (first + offset).toString();
      offset -= gapSize;
    }
  }
}
function randomBigIntBelow(limit) {
  const bitLength = limit.toString(2).length;
  const byteLength = Math.ceil(bitLength / 8);
  const excessBits = byteLength * 8 - bitLength;
  for (;;) {
    const bytes = randomBytes(byteLength);
    if (excessBits) bytes[0] &= 0xff >>> excessBits;
    const value = BigInt(`0x${bytes.toString('hex')}`);
    if (value < limit) return value;
  }
}
async function prepareAccountStore() {
  const hasOwner = accountStore.users.some((user) => user.id === accountStore.ownerId);
  if (!hasOwner) accountStore.ownerId = accountStore.users[0]?.id ?? null;
  const owner = accountStore.users.find((user) => user.id === accountStore.ownerId);
  let changed = !hasOwner && Boolean(owner);
  if (owner && owner.tag !== '0') { owner.tag = '0'; changed = true; }
  const seenTags = new Set(owner ? ['0'] : []);
  for (const user of accountStore.users) {
    if (user.id === owner?.id) continue;
    if (!/^[1-9]\d{5,}$/.test(user.tag) || seenTags.has(user.tag)) {
      user.tag = createUniqueTag(); changed = true;
    }
    seenTags.add(user.tag);
  }
  if (changed) await saveAccountStore();
}
function areFriends(first, second) { return first.friends?.includes(second.id) && second.friends?.includes(first.id); }
function findUserByFriendQuery(query) {
  const value = String(query ?? '').trim().toLowerCase();
  const byTag = value.match(/^#(0|\d{6,})$/);
  if (byTag) return accountStore.users.find((user) => user.tag === byTag[1]) ?? null;
  const fullHandle = value.match(/^@?([a-z0-9_]{3,24})#(0|\d{6,})$/);
  if (fullHandle) return accountStore.users.find((user) => user.username === fullHandle[1] && user.tag === fullHandle[2]) ?? null;
  const handle = value.match(/^@?([a-z0-9_]{3,24})$/);
  if (handle) return accountStore.users.find((user) => user.username === handle[1]) ?? null;
  return null;
}
function pendingRequestBetween(fromId, toId) {
  return accountStore.friendRequests.find((item) => item.status === 'pending' && item.fromId === fromId && item.toId === toId);
}
const REACTION_EMOJIS = new Set(['👍','❤️','😂','😮','😢','🎉']);
const REPORT_REASONS = new Set(['abuse','spam','bullying','threats','harassment','other']);
function reactionsForMessage(messageId, userId) {
  const rows = accountStore.messageReactions.filter((reaction) => reaction.messageId === messageId);
  return [...new Set(rows.map((reaction) => reaction.emoji))].map((emoji) => ({
    emoji, count: rows.filter((reaction) => reaction.emoji === emoji).length,
    reacted: rows.some((reaction) => reaction.userId === userId && reaction.emoji === emoji),
  }));
}
async function handleAccountApi(request, response, url) {
  const origin = request.headers.origin;
  if (origin && !httpAllowedOrigins.has(origin)) return sendJson(response, 403, { error: 'origin_not_allowed' });
  if (origin) response.setHeader('access-control-allow-origin', origin);
  response.setHeader('vary', 'Origin');
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '600',
    });
    return response.end();
  }
  await accountStoreReady;
  const path = url.pathname;
  const body = ['POST', 'PATCH'].includes(request.method) ? await readJson(request) : {};

  if (request.method === 'POST' && path === '/api/auth/register') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const displayName = String(body.displayName ?? '').trim().replace(/\s+/g, ' ');
    const username = String(body.username ?? '').trim().replace(/^@/, '').toLowerCase();
    const password = String(body.password ?? '');
    const avatar = String(body.avatar ?? '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) throw apiError(400, 'invalid_email');
    if (displayName.length < 1 || displayName.length > 32) throw apiError(400, 'invalid_display_name');
    if (!/^[a-z0-9_]{3,24}$/.test(username)) throw apiError(400, 'invalid_username');
    if (password.length < 8 || password.length > 128) throw apiError(400, 'invalid_password');
    if (avatar && (!/^data:image\/(?:webp|png|jpeg|gif);base64,[a-z0-9+/]+=*$/i.test(avatar) || avatar.length > 512 * 1024)) throw apiError(400, 'invalid_avatar');
    if (accountStore.users.some((user) => user.email === email)) throw apiError(409, 'email_taken');
    if (accountStore.users.some((user) => user.username === username)) throw apiError(409, 'username_taken');
    const configuredCreatorEmail = String(process.env.VOXEN_CREATOR_EMAIL ?? '').trim().toLowerCase();
    if (hostedPool && !accountStore.ownerId && !configuredCreatorEmail) throw apiError(503, 'creator_setup_required');
    if (hostedPool && !accountStore.ownerId && email !== configuredCreatorEmail) throw apiError(403, 'creator_registration_required');
    const credentials = hashPassword(password);
    const isCreator = !accountStore.ownerId && accountStore.users.length === 0
      && (!hostedPool || email === configuredCreatorEmail);
    const user = {
      id: randomUUID(), email, displayName, username, tag: isCreator ? '0' : createUniqueTag(), bio: '', avatar, friends: [],
      passwordSalt: credentials.salt, passwordHash: credentials.passwordHash,
    };
    if (isCreator) accountStore.ownerId = user.id;
    accountStore.users.push(user);
    const token = createSession(user);
    await saveAccountStore();
    return sendJson(response, 201, { token, user: publicUser(user, true, true, false, true) });
  }

  if (request.method === 'POST' && path === '/api/auth/login') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const user = accountStore.users.find((item) => item.email === email);
    if (!user || !passwordMatches(password, user)) throw apiError(401, 'invalid_credentials');
    if (user.banned) throw apiError(403, 'account_banned');
    const token = createSession(user);
    await saveAccountStore();
    return sendJson(response, 200, { token, user: publicUser(user, true, true, false, true) });
  }

  const user = userFromRequest(request);
  if (request.method === 'POST' && path === '/api/auth/logout') {
    const token = request.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1]?.toLowerCase();
    if (token) delete accountStore.sessions[token];
    await saveAccountStore();
    return sendJson(response, 200, { ok: true });
  }
  if (!user) throw apiError(401, 'login_required');
  if (request.method === 'POST' && path === '/api/auth/password') {
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');
    if (!currentPassword) throw apiError(401, 'invalid_current_password');
    if (!passwordMatches(currentPassword, user)) throw apiError(401, 'invalid_current_password');
    if (newPassword.length < 8 || newPassword.length > 128) throw apiError(400, 'invalid_password');
    const credentials = hashPassword(newPassword);
    user.passwordSalt = credentials.salt;
    user.passwordHash = credentials.passwordHash;
    await saveAccountStore();
    return sendJson(response, 200, { ok: true });
  }

  if (path.startsWith('/api/admin/')) {
    if (user.id !== accountStore.ownerId) throw apiError(403, 'admin_required');
    if (request.method === 'GET' && path === '/api/admin/users') {
      const users = accountStore.users.map((item) => ({
        id: item.id, displayName: item.displayName, username: item.username,
        tag: item.tag, isCreator: item.id === accountStore.ownerId, banned: Boolean(item.banned),
      }));
      return sendJson(response, 200, { users });
    }
    const banMatch = path.match(/^\/api\/admin\/users\/([\da-f-]+)\/ban$/i);
    if (request.method === 'PATCH' && banMatch) {
      const target = accountStore.users.find((item) => item.id === banMatch[1]);
      if (!target) throw apiError(404, 'user_not_found');
      if (target.id === accountStore.ownerId) throw apiError(400, 'cannot_ban_creator');
      if (typeof body.banned !== 'boolean') throw apiError(400, 'invalid_ban_state');
      target.banned = body.banned;
      if (target.banned) {
        for (const [token, userId] of Object.entries(accountStore.sessions)) {
          if (userId === target.id) delete accountStore.sessions[token];
        }
      }
      await saveAccountStore();
      return sendJson(response, 200, { user: {
        id: target.id, displayName: target.displayName, username: target.username,
        tag: target.tag, banned: Boolean(target.banned),
      } });
    }
    throw apiError(404, 'not_found');
  }

  if (request.method === 'GET' && path === '/api/me') return sendJson(response, 200, { user: publicUser(user, true, true, true, true) });
  if (request.method === 'POST' && path === '/api/me/presence') {
    if (body.online === false) livePresence.delete(user.id);
    else {
      const status = String(body.status ?? user.presenceStatus ?? 'online');
      if (!['online', 'dnd', 'idle', 'ghost'].includes(status)) throw apiError(400, 'invalid_presence_status');
      const preferenceChanged = user.presenceStatus !== status;
      user.presenceStatus = status;
      livePresence.set(user.id, { status, updatedAt: Date.now() });
      if (preferenceChanged) await saveAccountStore();
    }
    return sendJson(response, 200, { presenceStatus: getLivePresence(user.id) });
  }
  if (request.method === 'POST' && path === '/api/me/activity') {
    const gameId = body.gameId === null ? null : String(body.gameId ?? '');
    if (gameId && gameId !== 'minecraft') throw apiError(400, 'unsupported_game');
    if (!gameId) gameActivities.delete(user.id);
    else {
      const previous = gameActivities.get(user.id);
      gameActivities.set(user.id, { gameId, startedAt: previous?.gameId === gameId ? previous.startedAt : Date.now(), updatedAt: Date.now() });
    }
    return sendJson(response, 200, { activity: getLiveGameActivity(user.id) });
  }
  if (request.method === 'PATCH' && path === '/api/me') {
    const displayName = String(body.displayName ?? '').trim().replace(/\s+/g, ' ');
    const username = String(body.username ?? '').trim().replace(/^@/, '').toLowerCase();
    const bio = String(body.bio ?? '').trim();
    const avatar = String(body.avatar ?? user.avatar ?? '');
    if (displayName.length < 1 || displayName.length > 32) throw apiError(400, 'invalid_display_name');
    if (!/^[a-z0-9_]{3,24}$/.test(username)) throw apiError(400, 'invalid_username');
    if (bio.length > 160) throw apiError(400, 'invalid_bio');
    if (avatar && (!/^data:image\/(?:webp|png|jpeg|gif);base64,[a-z0-9+/]+=*$/i.test(avatar) || avatar.length > 512 * 1024)) throw apiError(400, 'invalid_avatar');
    const presenceStatus = body.presenceStatus === undefined ? user.presenceStatus : String(body.presenceStatus);
    if (!['online', 'dnd', 'idle', 'ghost', undefined].includes(presenceStatus)) throw apiError(400, 'invalid_presence_status');
    if (accountStore.users.some((item) => item.id !== user.id && item.username === username)) throw apiError(409, 'username_taken');
    user.displayName = displayName; user.username = username; user.bio = bio; user.avatar = avatar;
    if (presenceStatus) user.presenceStatus = presenceStatus;
    await saveAccountStore();
    return sendJson(response, 200, { user: publicUser(user, true, true, false, true) });
  }
  if (request.method === 'GET' && path.startsWith('/api/users/')) {
    const targetId = path.slice('/api/users/'.length);
    const target = accountStore.users.find((item) => item.id === targetId);
    if (!target) throw apiError(404, 'user_not_found');
    const friends = areFriends(user, target);
    return sendJson(response, 200, { user: publicUser(target, false, true, friends, friends) });
  }
  if (request.method === 'GET' && path === '/api/friends') {
    const incoming = accountStore.friendRequests.filter((item) => item.toId === user.id && item.status === 'pending')
      .map((item) => ({ id: item.id, user: publicUser(accountStore.users.find((entry) => entry.id === item.fromId)) })).filter((item) => item.user);
    const outgoing = accountStore.friendRequests.filter((item) => item.fromId === user.id && item.status === 'pending')
      .map((item) => ({ id: item.id, user: publicUser(accountStore.users.find((entry) => entry.id === item.toId)) })).filter((item) => item.user);
    const friends = (user.friends ?? []).map((id) => accountStore.users.find((entry) => entry.id === id)).filter(Boolean).map((item) => {
      const read = accountStore.dmReads.find((entry) => entry.userId === user.id && entry.friendId === item.id);
      const unreadCount = accountStore.messages.filter((message) => message.fromId === item.id && message.toId === user.id
        && (read ? message.createdAt > read.lastReadAt || (message.createdAt === read.lastReadAt && message.id > read.lastReadMessageId)
          : message.createdAt >= accountStore.readTrackingStartedAt)).length;
      return { ...publicUser(item, false, false, true, true), unreadCount };
    });
    return sendJson(response, 200, { friends, incoming, outgoing });
  }
  if (request.method === 'POST' && path === '/api/friends/request') {
    const target = findUserByFriendQuery(body.query);
    if (!target) throw apiError(404, 'user_not_found');
    if (target.id === user.id) throw apiError(400, 'cannot_add_self');
    if (areFriends(user, target)) throw apiError(409, 'already_friends');
    const reverse = pendingRequestBetween(target.id, user.id);
    if (reverse) {
      reverse.status = 'accepted'; reverse.resolvedAt = Date.now();
      user.friends ||= []; target.friends ||= [];
      if (!user.friends.includes(target.id)) user.friends.push(target.id);
      if (!target.friends.includes(user.id)) target.friends.push(user.id);
      await saveAccountStore();
      return sendJson(response, 200, { accepted: true, user: publicUser(target) });
    }
    if (pendingRequestBetween(user.id, target.id)) throw apiError(409, 'request_already_sent');
    const friendRequest = { id: randomUUID(), fromId: user.id, toId: target.id, status: 'pending', createdAt: Date.now() };
    accountStore.friendRequests.push(friendRequest);
    await saveAccountStore();
    return sendJson(response, 201, { accepted: false, user: publicUser(target) });
  }
  if (request.method === 'POST' && path === '/api/friends/respond') {
    const friendRequest = accountStore.friendRequests.find((item) => item.id === body.requestId && item.toId === user.id && item.status === 'pending');
    if (!friendRequest) throw apiError(404, 'request_not_found');
    friendRequest.status = body.accept ? 'accepted' : 'rejected'; friendRequest.resolvedAt = Date.now();
    if (body.accept) {
      const other = accountStore.users.find((item) => item.id === friendRequest.fromId);
      if (!other) throw apiError(404, 'user_not_found');
      user.friends ||= []; other.friends ||= [];
      if (!user.friends.includes(other.id)) user.friends.push(other.id);
      if (!other.friends.includes(user.id)) other.friends.push(user.id);
    }
    await saveAccountStore();
    return sendJson(response, 200, { ok: true });
  }
  if (request.method === 'GET' && path === '/api/dms') {
    const other = accountStore.users.find((item) => item.id === url.searchParams.get('with'));
    if (!other || !areFriends(user, other)) throw apiError(403, 'friendship_required');
    const page = readMessagePage(url);
    const conversation = accountStore.messages.filter((item) =>
      (item.fromId === user.id && item.toId === other.id) || (item.fromId === other.id && item.toId === user.id))
      .sort((first, second) => first.createdAt - second.createdAt || first.id.localeCompare(second.id));
    const eligible = page.beforeId ? conversation.filter((item) => item.createdAt < page.before || (item.createdAt === page.before && item.id < page.beforeId)) : conversation;
    const selected = eligible.slice(-(page.limit + 1));
    const hasMore = selected.length > page.limit;
    const rows = selected.slice(-page.limit);
    const messages = rows.map((item) => ({ ...item, reactions: reactionsForMessage(item.id, user.id), sender: publicUser(accountStore.users.find((entry) => entry.id === item.fromId)),
      ...(item.replyToId ? { replyTo: (() => { const quoted = conversation.find((candidate) => candidate.id === item.replyToId); return quoted ? { id: quoted.id, text: quoted.text, sender: accountStore.users.find((entry) => entry.id === quoted.fromId)?.displayName || 'Mensagem' } : null; })() } : {}) }));
    const oldest = rows[0];
    return sendJson(response, 200, { messages, hasMore, nextCursor: oldest ? { before: oldest.createdAt, beforeId: oldest.id } : null });
  }
  if (request.method === 'POST' && path === '/api/dms') {
    const other = accountStore.users.find((item) => item.id === body.to);
    const text = String(body.text ?? '').trim();
    if (!other || !areFriends(user, other)) throw apiError(403, 'friendship_required');
    if (!text || text.length > 4000) throw apiError(400, 'invalid_message');
    const requestedId = String(body.id ?? '').toLowerCase();
    const messageId = requestedId || randomUUID();
    if (!/^[\da-f-]{36}$/i.test(messageId)) throw apiError(400, 'invalid_message_id');
    const replyToId = String(body.replyToId ?? '') || null;
    if (replyToId && !accountStore.messages.some((item) => item.id === replyToId && ((item.fromId === user.id && item.toId === other.id) || (item.fromId === other.id && item.toId === user.id)))) throw apiError(400, 'invalid_reply_target');
    let message = accountStore.messages.find((item) => item.id === messageId);
    if (message) {
      if (message.fromId !== user.id || message.toId !== other.id || message.text !== text) throw apiError(409, 'message_id_conflict');
    } else {
      message = { id: messageId, fromId: user.id, toId: other.id, text, replyToId, createdAt: Date.now() };
      accountStore.messages.push(message);
      await saveAccountStore();
    }
    sendChatEvent([user.id, other.id], { type: 'dm-message', fromId: user.id, toId: other.id, messageId: message.id });
    const quoted = replyToId && accountStore.messages.find((item) => item.id === replyToId);
    return sendJson(response, requestedId ? 200 : 201, { message: { ...message,
      ...(quoted ? { replyTo: { id: quoted.id, text: quoted.text, sender: accountStore.users.find((entry) => entry.id === quoted.fromId)?.displayName || 'Mensagem' } } : {}), sender: publicUser(user) } });
  }
  if (request.method === 'POST' && path === '/api/dms/read') {
    const friendId = String(body.with ?? '');
    const friend = accountStore.users.find((item) => item.id === friendId);
    if (!friend || !areFriends(user, friend)) throw apiError(403, 'friendship_required');
    const message = body.messageId
      ? accountStore.messages.find((item) => item.id === String(body.messageId) && item.fromId === friend.id && item.toId === user.id)
      : accountStore.messages.filter((item) => item.fromId === friend.id && item.toId === user.id)
        .sort((first, second) => second.createdAt - first.createdAt || second.id.localeCompare(first.id))[0];
    if (message) {
      let read = accountStore.dmReads.find((item) => item.userId === user.id && item.friendId === friend.id);
      if (!read) { read = { userId: user.id, friendId: friend.id, lastReadAt: message.createdAt, lastReadMessageId: message.id }; accountStore.dmReads.push(read); }
      else if (message.createdAt > read.lastReadAt || (message.createdAt === read.lastReadAt && message.id > read.lastReadMessageId)) {
        read.lastReadAt = message.createdAt; read.lastReadMessageId = message.id;
      }
      await saveAccountStore();
    }
    return sendJson(response, 200, { ok: true });
  }
  if (request.method === 'POST' && path === '/api/dms/reactions') {
    const friendId = String(body.with ?? '');
    const messageId = String(body.messageId ?? '');
    const emoji = String(body.emoji ?? '');
    const friend = accountStore.users.find((item) => item.id === friendId);
    const message = accountStore.messages.find((item) => item.id === messageId && ((item.fromId === user.id && item.toId === friendId) || (item.fromId === friendId && item.toId === user.id)));
    if (!friend || !areFriends(user, friend) || !message) throw apiError(404, 'message_not_found');
    if (!REACTION_EMOJIS.has(emoji)) throw apiError(400, 'invalid_reaction');
    const index = accountStore.messageReactions.findIndex((item) => item.messageId === messageId && item.userId === user.id && item.emoji === emoji);
    if (index >= 0) accountStore.messageReactions.splice(index, 1);
    else accountStore.messageReactions.push({ messageId, userId: user.id, emoji, createdAt: Date.now() });
    await saveAccountStore();
    return sendJson(response, 200, { reactions: reactionsForMessage(messageId, user.id) });
  }
  if (request.method === 'POST' && path === '/api/dms/edit') {
    const friendId = String(body.with ?? '');
    const friend = accountStore.users.find((item) => item.id === friendId);
    const message = accountStore.messages.find((item) => item.id === String(body.messageId ?? '') && item.fromId === user.id && item.toId === friendId);
    const text = String(body.text ?? '').trim();
    if (!friend || !areFriends(user, friend)) throw apiError(403, 'friendship_required');
    if (!message) throw apiError(404, 'message_not_found');
    if (!text || text.length > 4000) throw apiError(400, 'invalid_message');
    message.text = text; message.editedAt = Date.now();
    await saveAccountStore();
    sendChatEvent([user.id, friend.id], { type: 'dm-message', fromId: user.id, toId: friend.id, messageId: message.id });
    return sendJson(response, 200, { ok: true, editedAt: message.editedAt });
  }
  if (request.method === 'POST' && path === '/api/dms/delete') {
    const friendId = String(body.with ?? '');
    const friend = accountStore.users.find((item) => item.id === friendId);
    const messageId = String(body.messageId ?? '');
    const message = accountStore.messages.find((item) => item.id === messageId && item.fromId === user.id && item.toId === friendId);
    if (!friend || !areFriends(user, friend)) throw apiError(403, 'friendship_required');
    if (!message) throw apiError(404, 'message_not_found');
    accountStore.messages = accountStore.messages.filter((item) => item.id !== messageId);
    accountStore.messageReactions = accountStore.messageReactions.filter((item) => item.messageId !== messageId);
    await saveAccountStore();
    sendChatEvent([user.id, friend.id], { type: 'dm-message', fromId: user.id, toId: friend.id, messageId });
    return sendJson(response, 200, { ok: true });
  }
  if (request.method === 'POST' && path === '/api/reports') {
    const targetUserId = String(body.targetUserId ?? '');
    const messageId = String(body.messageId ?? '') || null;
    const reason = String(body.reason ?? '');
    const details = String(body.details ?? '').trim();
    const target = accountStore.users.find((item) => item.id === targetUserId);
    if (!target || targetUserId === user.id) throw apiError(400, 'invalid_report_target');
    if (!REPORT_REASONS.has(reason)) throw apiError(400, 'invalid_report_reason');
    if (details.length > 1000) throw apiError(400, 'report_details_too_long');
    if (!areFriends(user, target)) throw apiError(403, 'report_context_forbidden');
    if (messageId && !accountStore.messages.some((item) => item.id === messageId && item.fromId === targetUserId && item.toId === user.id)) throw apiError(400, 'invalid_report_context');
    const now = Date.now();
    if (accountStore.reports.filter((report) => report.reporterId === user.id && report.createdAt > now - 60 * 60 * 1000).length >= 10) throw apiError(429, 'report_rate_limited');
    const reportId = randomUUID();
    accountStore.reports.push({ id: reportId, reporterId: user.id, targetUserId, messageId, communityId: null, channelId: null, reason, details, status: 'open', createdAt: now });
    await saveAccountStore();
    return sendJson(response, 201, { ok: true, reportId });
  }
  throw apiError(404, 'not_found');
}
const httpServer = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (request.method === 'GET' && url.pathname === '/healthz') {
    accountStoreReady.then(async () => {
      if (hostedPool) await hostedPool.query('SELECT 1');
      sendJson(response, 200, { status: 'ok', service: 'voxen-server', database: 'ok' });
    }).catch(() => sendJson(response, 503, { status: 'error', service: 'voxen-server', database: 'unavailable' }));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    handleAccountApi(request, response, url).catch((error) => {
      if (!response.headersSent) sendJson(response, error.status ?? 500, { error: error.status ? error.message : 'server_error' });
      else response.destroy();
    });
    return;
  }
  response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  response.end('Not found');
});
const server = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const chatServer = new WebSocketServer({ noServer: true, maxPayload: 4096 });
const chatSockets = new Map();

function sendChatEvent(userIds, event) {
  for (const userId of new Set(userIds)) {
    for (const socket of chatSockets.get(userId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
    }
  }
}

chatServer.on('connection', (socket) => {
  socket.chatUserId = null;
  socket.on('message', (raw) => {
    let message;
    try { message = JSON.parse(raw.toString()); } catch { socket.close(1008, 'invalid message'); return; }
    if (raw.length > 4096) { socket.close(1008, 'invalid message'); return; }
    if (!socket.chatUserId) {
      const token = String(message.token ?? '').toLowerCase();
      const userId = accountStore.sessions[token];
      const user = accountStore.users.find((item) => item.id === userId && !item.banned);
      if (message.type !== 'auth' || !user || user.id !== socket.requestedChatUserId) { socket.close(1008, 'unauthorized'); return; }
      socket.chatUserId = user.id;
      if (!chatSockets.has(user.id)) chatSockets.set(user.id, new Set());
      chatSockets.get(user.id).add(socket);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ready' }));
    }
  });
  socket.on('close', () => {
    const peers = chatSockets.get(socket.chatUserId);
    peers?.delete(socket);
    if (peers?.size === 0) chatSockets.delete(socket.chatUserId);
  });
});

httpServer.on('upgrade', (request, socket, head) => {
  const pathname = request.url?.split('?')[0] ?? '/';
  const origin = request.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const chatMatch = pathname.match(/^\/chat\/([\da-f-]{36})$/i);
  if (chatMatch) {
    chatServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocket.requestedChatUserId = chatMatch[1];
      chatServer.emit('connection', webSocket, request);
    });
    return;
  }
  if (pathname !== '/signal') {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  server.handleUpgrade(request, socket, head, (webSocket) => server.emit('connection', webSocket, request));
});

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function safeName(value) {
  return String(value ?? 'VOXEN user').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) || 'VOXEN user';
}

function removeFromRoom(socket) {
  const { roomId, peerId } = socket;
  if (!roomId || !peerId) return;
  const room = rooms.get(roomId);
  if (!room) return;
  room.delete(peerId);
  for (const member of room.values()) send(member.socket, { type: 'peer-left', peerId });
  if (room.size === 0) rooms.delete(roomId);
  socket.roomId = null;
  socket.peerId = null;
}

server.on('connection', (socket) => {
  socket.roomId = null;
  socket.peerId = null;

  socket.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      send(socket, { type: 'error', code: 'invalid-message' });
      return;
    }

    if (message.type === 'join') {
      if (socket.roomId) return;
      const inviteCode = String(message.inviteCode ?? '').toLowerCase();
      const peerId = String(message.peerId ?? '').slice(0, 80);
      if (!/^[a-f0-9]{32}$/.test(inviteCode) || !peerId) {
        send(socket, { type: 'error', code: 'invalid-join' });
        return;
      }

      const roomId = createHash('sha256').update(inviteCode).digest('hex');

      const room = rooms.get(roomId) ?? new Map();
      if (room.size >= MAX_ROOM_SIZE || room.has(peerId)) {
        send(socket, { type: 'error', code: room.size >= MAX_ROOM_SIZE ? 'room-full' : 'duplicate-id' });
        return;
      }

      const participant = { peerId, name: safeName(message.name), muted: Boolean(message.muted), sharingScreen: false, socket };
      const existingPeers = [...room.values()].map(({ peerId: id, name, muted, sharingScreen }) => ({ id, name, muted, sharingScreen: Boolean(sharingScreen) }));
      room.set(peerId, participant);
      rooms.set(roomId, room);
      socket.roomId = roomId;
      socket.peerId = peerId;

      send(socket, { type: 'joined', peerId, roomId, peers: existingPeers, iceServers: [] });
      for (const member of room.values()) {
        if (member.peerId !== peerId) send(member.socket, { type: 'peer-joined', peer: { id: peerId, name: participant.name, muted: participant.muted, sharingScreen: participant.sharingScreen } });
      }
      return;
    }

    if (!socket.roomId || !socket.peerId) return;
    const room = rooms.get(socket.roomId);
    if (!room) return;

    if (message.type === 'leave') {
      removeFromRoom(socket);
      return;
    }

    if (message.type === 'peer-state') {
      const participant = room.get(socket.peerId);
      if (!participant) return;
      if (typeof message.muted === 'boolean') participant.muted = message.muted;
      if (typeof message.sharingScreen === 'boolean') participant.sharingScreen = message.sharingScreen;
      for (const member of room.values()) {
        if (member.peerId !== socket.peerId) send(member.socket, { type: 'peer-state', peerId: socket.peerId, muted: participant.muted, sharingScreen: participant.sharingScreen });
      }
      return;
    }

    if (message.type === 'signal' && typeof message.to === 'string') {
      const recipient = room.get(message.to);
      if (!recipient || !message.data || !['description', 'candidate', 'sharing-screen'].includes(message.data.kind)) return;
      send(recipient.socket, { type: 'signal', from: socket.peerId, data: message.data });
    }
  });

  socket.on('close', () => removeFromRoom(socket));
});

accountStoreReady.then(prepareAccountStore).then(() => httpServer.listen(PORT, HOST, () => console.log(`VOXEN local API e sinalização em http://${HOST}:${PORT}`)))
  .catch((error) => { console.error(`VOXEN account store: ${error.message}`); process.exitCode = 1; });
httpServer.on('error', (error) => {
  console.error(`VOXEN signaling: ${error.message}`);
  process.exitCode = 1;
});
