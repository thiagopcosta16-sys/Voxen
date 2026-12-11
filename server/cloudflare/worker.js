const PBKDF2_ITERATIONS = 310_000;
const MAX_REQUEST_BYTES = 1024 * 1024;
const DEV_ORIGINS = new Set([
  'http://127.0.0.1:1430', 'http://localhost:1430',
  'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost',
]);

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

function apiError(status, code) {
  const error = new Error(code);
  error.status = status;
  return error;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return {};
  const allowed = new Set([
    ...DEV_ORIGINS,
    ...(env.VOXEN_ALLOWED_ORIGINS ?? '').split(',').map((item) => item.trim()).filter(Boolean),
  ]);
  if (!allowed.has(origin)) throw apiError(403, 'origin_not_allowed');
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'Authorization, Content-Type',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

async function readJson(request) {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_REQUEST_BYTES) throw apiError(413, 'request_too_large');
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) throw apiError(413, 'request_too_large');
  try { return text ? JSON.parse(text) : {}; }
  catch { throw apiError(400, 'invalid_json'); }
}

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

async function publishConversationEvent(env, userIds, event) {
  await Promise.allSettled([...new Set(userIds)].map((userId) => {
    const id = env.CONVERSATIONS.idFromName(userId);
    return env.CONVERSATIONS.get(id).fetch('https://conversation/notify', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event),
    });
  }));
}

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function fromHex(value) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

async function sha256(value) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

async function hashPassword(password, salt = hex(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: PBKDF2_ITERATIONS }, key, 256);
  return { salt, hash: hex(bits) };
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let result = 0;
  for (let index = 0; index < left.length; index += 1) result |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return result === 0;
}

function publicUser(user, creatorId, includeEmail = false, includeBio = false, activity = undefined, presence = undefined) {
  if (!user) return null;
  const result = {
    id: user.id, displayName: user.display_name, username: user.username,
    tag: user.tag, avatar: user.avatar ?? '', isCreator: user.id === creatorId,
  };
  if (includeEmail) result.email = user.email;
  if (includeBio) result.bio = user.bio ?? '';
  if (activity !== undefined) result.activity = activity;
  if (presence !== undefined) {
    result.presenceSetting = presence.setting;
    result.presenceStatus = presence.status;
  }
  return result;
}

async function liveGameActivity(userId, env) {
  const row = await env.DB.prepare('SELECT game_id,started_at,updated_at FROM game_activities WHERE user_id=?').bind(userId).first();
  if (!row || Date.now() - row.updated_at > 45_000) return null;
  return { gameId: row.game_id, startedAt: row.started_at };
}

async function getPresence(userId, env) {
  const row = await env.DB.prepare('SELECT preferred_status,last_seen_at FROM user_presence WHERE user_id=?').bind(userId).first();
  const setting = row?.preferred_status ?? 'online';
  const online = row?.last_seen_at != null && Date.now() - row.last_seen_at < 45_000;
  return { setting, status: online ? setting : 'offline' };
}

function tokenFromRequest(request) {
  return request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1]?.toLowerCase() ?? null;
}

async function userFromRequest(request, env) {
  const token = tokenFromRequest(request);
  if (!token) return null;
  const tokenHash = await sha256(token);
  return env.DB.prepare(`SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=?`)
    .bind(tokenHash).first();
}

async function createSession(userId, env) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)')
    .bind(await sha256(token), userId, Date.now()).run();
  return token;
}

async function creatorId(env) {
  return (await env.DB.prepare(`SELECT value FROM app_meta WHERE key='creator_user_id'`).first())?.value || null;
}

async function uniqueTag(env) {
  for (let digits = 6; digits <= 128; digits += 1) {
    const first = 10n ** BigInt(digits - 1);
    const capacity = 9n * first;
    const count = Number((await env.DB.prepare('SELECT COUNT(*) AS count FROM users WHERE length(tag)=?').bind(digits).first())?.count ?? 0);
    if (BigInt(count) >= capacity) continue;

    const bitLength = (capacity - 1n).toString(2).length;
    const byteLength = Math.ceil(bitLength / 8);
    const excessBits = byteLength * 8 - bitLength;
    for (let attempt = 0; attempt < 128; attempt += 1) {
      const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
      if (excessBits > 0) bytes[0] &= 0xff >>> excessBits;
      const value = BigInt(`0x${hex(bytes)}`);
      if (value >= capacity) continue;
      const candidate = String(first + value);
      const exists = await env.DB.prepare('SELECT 1 FROM users WHERE tag=?').bind(candidate).first();
      if (!exists) return candidate;
    }
  }
  throw apiError(503, 'tag_allocation_failed');
}

function findFriendQuery(query) {
  const value = String(query ?? '').trim().toLowerCase();
  const byTag = value.match(/^#(0|[1-9]\d{5,})$/);
  if (byTag) return { tag: byTag[1] };
  const full = value.match(/^@?([a-z0-9_]{3,24})#(0|[1-9]\d{5,})$/);
  if (full) return { username: full[1], tag: full[2] };
  const handle = value.match(/^@?([a-z0-9_]{3,24})$/);
  if (handle) return { username: handle[1] };
  return null;
}

async function queryUserByFriendQuery(query, env) {
  const parsed = findFriendQuery(query);
  if (!parsed) return null;
  if (parsed.username && parsed.tag) return env.DB.prepare('SELECT * FROM users WHERE username=? AND tag=?').bind(parsed.username, parsed.tag).first();
  if (parsed.tag) return env.DB.prepare('SELECT * FROM users WHERE tag=?').bind(parsed.tag).first();
  return env.DB.prepare('SELECT * FROM users WHERE username=?').bind(parsed.username).first();
}

async function areFriends(firstId, secondId, env) {
  return Boolean(await env.DB.prepare('SELECT 1 FROM friendships WHERE user_id=? AND friend_id=?')
    .bind(firstId, secondId).first());
}

async function getDmReply(messageId, firstId, secondId, env) {
  const row = await env.DB.prepare(`SELECT m.id,m.body,u.display_name FROM dm_messages m JOIN users u ON u.id=m.from_id
    WHERE m.id=? AND ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?))`)
    .bind(messageId, firstId, secondId, secondId, firstId).first();
  return row ? { id: row.id, text: row.body, sender: row.display_name } : null;
}

const REACTION_EMOJIS = new Set(['👍','❤️','😂','😮','😢','🎉']);
const REPORT_REASONS = new Set(['abuse','spam','bullying','threats','harassment','other']);
async function loadMessageReactions(messageIds, userId, env) {
  const result = Object.fromEntries(messageIds.map((id) => [id, []]));
  if (!messageIds.length) return result;
  const placeholders = messageIds.map(() => '?').join(',');
  const rows = await env.DB.prepare(`SELECT message_id,emoji,COUNT(*) AS count,SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine
    FROM message_reactions WHERE message_id IN (${placeholders}) GROUP BY message_id,emoji`)
    .bind(userId, ...messageIds).all();
  rows.results.forEach((row) => result[row.message_id]?.push({ emoji: row.emoji, count: Number(row.count), reacted: Number(row.mine) > 0 }));
  return result;
}
async function toggleMessageReaction(messageId, userId, emoji, now, env) {
  if (!REACTION_EMOJIS.has(emoji)) throw apiError(400, 'invalid_reaction');
  const existing = await env.DB.prepare('SELECT 1 FROM message_reactions WHERE message_id=? AND user_id=? AND emoji=?').bind(messageId, userId, emoji).first();
  if (existing) await env.DB.prepare('DELETE FROM message_reactions WHERE message_id=? AND user_id=? AND emoji=?').bind(messageId, userId, emoji).run();
  else await env.DB.prepare('INSERT INTO message_reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)').bind(messageId, userId, emoji, now).run();
  return (await loadMessageReactions([messageId], userId, env))[messageId];
}

async function communitySnapshot(communityId, env) {
  const community = await env.DB.prepare('SELECT * FROM communities WHERE id=?').bind(communityId).first();
  if (!community) return null;
  const rows = await env.DB.prepare('SELECT * FROM community_channels WHERE community_id=? ORDER BY position, name').bind(communityId).all();
  return {
    id: community.id, name: community.name, icon: community.icon,
    channels: rows.results.filter((channel) => channel.type === 'text').map((channel) => channel.name),
    voiceChannels: rows.results.filter((channel) => channel.type === 'voice').map((channel) => ({
      id: channel.id, name: channel.name, inviteCode: channel.invite_code,
    })),
  };
}

function normalizeCommunityChannels(body) {
  const textChannels = Array.isArray(body.channels) ? body.channels : [];
  const voiceChannels = Array.isArray(body.voiceChannels) ? body.voiceChannels : [];
  if (textChannels.length > 100 || voiceChannels.length > 100) throw apiError(400, 'too_many_channels');
  const channels = [
    ...textChannels.map((channel) => typeof channel === 'string' ? { id: `text-${channel}`, name: channel, type: 'text' } : { ...channel, type: 'text' }),
    ...voiceChannels.map((channel) => ({ ...channel, type: 'voice' })),
  ];
  const ids = new Set();
  for (const [index, channel] of channels.entries()) {
    channel.id = String(channel.id ?? '').trim();
    channel.name = String(channel.name ?? '').trim().replace(/\s+/g, ' ');
    if (!/^[\p{L}\p{N}_-]{1,80}$/u.test(channel.id) || !channel.name || channel.name.length > 64 || ids.has(channel.id)) throw apiError(400, 'invalid_channel');
    if (channel.type === 'voice' && !/^[a-f0-9]{32}$/i.test(String(channel.inviteCode ?? ''))) throw apiError(400, 'invalid_channel');
    ids.add(channel.id);
    channel.position = index;
  }
  return channels;
}

async function saveCommunitySnapshot(communityId, userId, body, env, now, create = false) {
  const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
  const icon = String(body.icon ?? '');
  if (name.length < 1 || name.length > 64) throw apiError(400, 'invalid_community_name');
  if (icon && (!/^data:image\/(?:webp|png|jpeg|gif);base64,[a-z0-9+/]+=*$/i.test(icon) || icon.length > 700 * 1024)) throw apiError(400, 'invalid_community_icon');
  const channels = normalizeCommunityChannels(body);
  if (!channels.some((channel) => channel.type === 'text')) channels.unshift({ id: 'text-geral', name: 'geral', type: 'text', position: 0 });
  const existing = await env.DB.prepare('SELECT owner_id FROM communities WHERE id=?').bind(communityId).first();
  if (create && existing) throw apiError(409, 'community_id_taken');
  if (!create && (!existing || existing.owner_id !== userId)) throw apiError(existing ? 403 : 404, existing ? 'community_owner_required' : 'community_not_found');
  const statements = create
    ? [
        env.DB.prepare('INSERT INTO communities(id,owner_id,name,icon,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(communityId, userId, name, icon, now, now),
        env.DB.prepare("INSERT INTO community_members(community_id,user_id,role,joined_at) VALUES(?,?,'owner',?)").bind(communityId, userId, now),
      ]
    : [env.DB.prepare('UPDATE communities SET name=?,icon=?,updated_at=? WHERE id=?').bind(name, icon, now, communityId)];
  for (const channel of channels) statements.push(env.DB.prepare(`INSERT INTO community_channels(id,community_id,name,type,invite_code,position)
    VALUES(?,?,?,?,?,?) ON CONFLICT(community_id,id) DO UPDATE SET name=excluded.name,type=excluded.type,invite_code=excluded.invite_code,position=excluded.position`)
    .bind(channel.id, communityId, channel.name, channel.type, channel.type === 'voice' ? channel.inviteCode.toLowerCase() : null, channel.position));
  if (channels.length) {
    const placeholders = channels.map(() => '?').join(',');
    statements.push(env.DB.prepare(`DELETE FROM community_channels WHERE community_id=? AND id NOT IN (${placeholders})`).bind(communityId, ...channels.map((channel) => channel.id)));
  } else statements.push(env.DB.prepare('DELETE FROM community_channels WHERE community_id=?').bind(communityId));
  await env.DB.batch(statements);
  return communitySnapshot(communityId, env);
}

async function isCommunityMember(communityId, userId, env) {
  return Boolean(await env.DB.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').bind(communityId, userId).first());
}

async function routeApi(request, env, url, cors) {
  const { pathname: path } = url;
  const method = request.method;
  const body = ['POST', 'PATCH'].includes(method) ? await readJson(request) : {};
  const now = Date.now();

  if (method === 'POST' && path === '/api/auth/register') {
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
    if (await env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first()) throw apiError(409, 'email_taken');
    if (await env.DB.prepare('SELECT 1 FROM users WHERE username=?').bind(username).first()) throw apiError(409, 'username_taken');

    const currentCreator = await creatorId(env);
    const configuredCreatorEmail = String(env.VOXEN_CREATOR_EMAIL ?? '').trim().toLowerCase();
    if (!currentCreator && !configuredCreatorEmail) throw apiError(503, 'creator_setup_required');
    if (!currentCreator && email !== configuredCreatorEmail) throw apiError(403, 'creator_registration_required');

    const isCreator = !currentCreator && email === configuredCreatorEmail;
    const credentials = await hashPassword(password);
    const id = crypto.randomUUID();
    let tag = isCreator ? '0' : null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      tag ??= await uniqueTag(env);
      try {
        await env.DB.prepare(`INSERT INTO users(id,email,display_name,username,tag,bio,avatar,password_salt,password_hash,password_algorithm,created_at)
          VALUES(?,?,?,?,?,'',?,?,?,'pbkdf2-sha256',?)`)
          .bind(id, email, displayName, username, tag, avatar, credentials.salt, credentials.hash, now).run();
        break;
      } catch (error) {
        if (/UNIQUE constraint failed: users\.email/i.test(error.message)) throw apiError(409, 'email_taken');
        if (/UNIQUE constraint failed: users\.username/i.test(error.message)) throw apiError(409, 'username_taken');
        if (/UNIQUE constraint failed: users\.tag/i.test(error.message)) {
          if (isCreator) throw apiError(409, 'creator_already_registered');
          tag = null;
          if (attempt < 7) continue;
          throw apiError(503, 'tag_allocation_failed');
        }
        throw error;
      }
    }
    if (isCreator) await env.DB.prepare(`UPDATE app_meta SET value=? WHERE key='creator_user_id' AND value=''`).bind(id).run();
    const creator = await creatorId(env);
    if (isCreator && creator !== id) throw apiError(409, 'creator_already_registered');
    const user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
    const token = await createSession(id, env);
    return json({ token, user: publicUser(user, creator, true, true, undefined, await getPresence(user.id, env)) }, 201, cors);
  }

  if (method === 'POST' && path === '/api/auth/login') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    if (!user || user.password_algorithm !== 'pbkdf2-sha256') {
      await hashPassword(password.slice(0, 128), '00000000000000000000000000000000');
      throw apiError(401, 'invalid_credentials');
    }
    const actual = await hashPassword(password, user.password_salt);
    if (!constantTimeEqual(actual.hash, user.password_hash)) throw apiError(401, 'invalid_credentials');
    if (user.banned) throw apiError(403, 'account_banned');
    const token = await createSession(user.id, env);
    const creator = await creatorId(env);
    return json({ token, user: publicUser(user, creator, true, true, undefined, await getPresence(user.id, env)) }, 200, cors);
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    const token = tokenFromRequest(request);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, cors);
  }

  const user = await userFromRequest(request, env);
  if (!user) throw apiError(401, 'login_required');
  if (user.banned) throw apiError(403, 'account_banned');
  const creator = await creatorId(env);

  if (method === 'POST' && path === '/api/auth/password') {
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');
    if (!currentPassword) throw apiError(401, 'invalid_current_password');
    if (user.password_algorithm !== 'pbkdf2-sha256') throw apiError(401, 'invalid_current_password');
    const actual = await hashPassword(currentPassword, user.password_salt);
    if (!constantTimeEqual(actual.hash, user.password_hash)) throw apiError(401, 'invalid_current_password');
    if (newPassword.length < 8 || newPassword.length > 128) throw apiError(400, 'invalid_password');
    const credentials = await hashPassword(newPassword);
    await env.DB.prepare("UPDATE users SET password_salt=?,password_hash=?,password_algorithm='pbkdf2-sha256' WHERE id=?")
      .bind(credentials.salt, credentials.hash, user.id).run();
    return json({ ok: true }, 200, cors);
  }

  if (path.startsWith('/api/admin/')) {
    if (user.id !== creator) throw apiError(403, 'admin_required');
    if (method === 'GET' && path === '/api/admin/users') {
      const rows = await env.DB.prepare('SELECT * FROM users ORDER BY created_at').all();
      return json({ users: rows.results.map((item) => ({
        id: item.id, displayName: item.display_name, username: item.username,
        tag: item.tag, isCreator: item.id === creator, banned: Boolean(item.banned),
      })) }, 200, cors);
    }
    const banMatch = path.match(/^\/api\/admin\/users\/([\da-f-]+)\/ban$/i);
    if (method === 'PATCH' && banMatch) {
      const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(banMatch[1]).first();
      if (!target) throw apiError(404, 'user_not_found');
      if (target.id === creator) throw apiError(400, 'cannot_ban_creator');
      if (typeof body.banned !== 'boolean') throw apiError(400, 'invalid_ban_state');
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET banned=? WHERE id=?').bind(body.banned ? 1 : 0, target.id),
        ...(body.banned ? [env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(target.id)] : []),
      ]);
      return json({ user: { id: target.id, displayName: target.display_name, username: target.username, tag: target.tag, banned: body.banned } }, 200, cors);
    }
    throw apiError(404, 'not_found');
  }

  if (method === 'GET' && path === '/api/me') {
    const [activity, presence] = await Promise.all([liveGameActivity(user.id, env), getPresence(user.id, env)]);
    return json({ user: publicUser(user, creator, true, true, activity, presence) }, 200, cors);
  }
  if (method === 'POST' && path === '/api/me/presence') {
    if (body.online === false) {
      await env.DB.prepare(`INSERT INTO user_presence(user_id,preferred_status,last_seen_at) VALUES(?,? ,NULL)
        ON CONFLICT(user_id) DO UPDATE SET last_seen_at=NULL`).bind(user.id, user.presenceSetting ?? 'online').run();
    } else {
      const status = String(body.status ?? 'online');
      if (!['online', 'dnd', 'idle', 'ghost'].includes(status)) throw apiError(400, 'invalid_presence_status');
      await env.DB.prepare(`INSERT INTO user_presence(user_id,preferred_status,last_seen_at) VALUES(?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET preferred_status=excluded.preferred_status,last_seen_at=excluded.last_seen_at`)
        .bind(user.id, status, Date.now()).run();
    }
    return json({ presence: await getPresence(user.id, env) }, 200, cors);
  }
  if (method === 'POST' && path === '/api/me/activity') {
    const gameId = body.gameId === null ? null : String(body.gameId ?? '');
    if (gameId && gameId !== 'minecraft') throw apiError(400, 'unsupported_game');
    if (!gameId) await env.DB.prepare('DELETE FROM game_activities WHERE user_id=?').bind(user.id).run();
    else {
      const now = Date.now();
      const previous = await env.DB.prepare('SELECT game_id,started_at FROM game_activities WHERE user_id=?').bind(user.id).first();
      const startedAt = previous?.game_id === gameId && now - previous.updated_at < 45_000 ? previous.started_at : now;
      await env.DB.prepare(`INSERT INTO game_activities(user_id,game_id,started_at,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET game_id=excluded.game_id,started_at=excluded.started_at,updated_at=excluded.updated_at`)
        .bind(user.id, gameId, startedAt, now).run();
    }
    return json({ activity: await liveGameActivity(user.id, env) }, 200, cors);
  }
  if (method === 'PATCH' && path === '/api/me') {
    const displayName = String(body.displayName ?? '').trim().replace(/\s+/g, ' ');
    const username = String(body.username ?? '').trim().replace(/^@/, '').toLowerCase();
    const bio = String(body.bio ?? '').trim();
    const avatar = String(body.avatar ?? user.avatar ?? '');
    const presenceStatus = body.presenceStatus === undefined ? null : String(body.presenceStatus);
    if (displayName.length < 1 || displayName.length > 32) throw apiError(400, 'invalid_display_name');
    if (!/^[a-z0-9_]{3,24}$/.test(username)) throw apiError(400, 'invalid_username');
    if (bio.length > 160) throw apiError(400, 'invalid_bio');
    if (avatar && (!/^data:image\/(?:webp|png|jpeg|gif);base64,[a-z0-9+/]+=*$/i.test(avatar) || avatar.length > 512 * 1024)) throw apiError(400, 'invalid_avatar');
    if (presenceStatus !== null && !['online', 'dnd', 'idle', 'ghost'].includes(presenceStatus)) throw apiError(400, 'invalid_presence_status');
    const taken = await env.DB.prepare('SELECT 1 FROM users WHERE username=? AND id<>?').bind(username, user.id).first();
    if (taken) throw apiError(409, 'username_taken');
    await env.DB.prepare('UPDATE users SET display_name=?,username=?,bio=?,avatar=? WHERE id=?')
      .bind(displayName, username, bio, avatar, user.id).run();
    if (presenceStatus !== null) await env.DB.prepare(`INSERT INTO user_presence(user_id,preferred_status,last_seen_at) VALUES(?,?,NULL)
      ON CONFLICT(user_id) DO UPDATE SET preferred_status=excluded.preferred_status`).bind(user.id, presenceStatus).run();
    const updated = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(user.id).first();
    return json({ user: publicUser(updated, creator, true, true, undefined, await getPresence(user.id, env)) }, 200, cors);
  }

  if (method === 'GET' && path.startsWith('/api/users/')) {
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(path.slice('/api/users/'.length)).first();
    if (!target) throw apiError(404, 'user_not_found');
    const friends = await areFriends(user.id, target.id, env);
    const [activity, presence] = friends
      ? await Promise.all([liveGameActivity(target.id, env), getPresence(target.id, env)])
      : [null, undefined];
    return json({ user: publicUser(target, creator, false, true, activity, presence) }, 200, cors);
  }

  if (method === 'GET' && path === '/api/friends') {
    const [incoming, outgoing, friendRows] = await Promise.all([
      env.DB.prepare(`SELECT r.id,u.* FROM friend_requests r JOIN users u ON u.id=r.from_id WHERE r.to_id=? AND r.status='pending' ORDER BY r.created_at`).bind(user.id).all(),
      env.DB.prepare(`SELECT r.id,u.* FROM friend_requests r JOIN users u ON u.id=r.to_id WHERE r.from_id=? AND r.status='pending' ORDER BY r.created_at`).bind(user.id).all(),
      env.DB.prepare('SELECT u.* FROM friendships f JOIN users u ON u.id=f.friend_id WHERE f.user_id=? ORDER BY u.created_at').bind(user.id).all(),
    ]);
    return json({
      incoming: incoming.results.map((item) => ({ id: item.id, user: publicUser(item, creator) })),
      outgoing: outgoing.results.map((item) => ({ id: item.id, user: publicUser(item, creator) })),
      friends: await Promise.all(friendRows.results.map(async (item) => {
        const [activity, presence, unread] = await Promise.all([
          liveGameActivity(item.id, env), getPresence(item.id, env),
          env.DB.prepare(`SELECT COUNT(*) AS count FROM dm_messages m LEFT JOIN dm_read_state r
            ON r.user_id=? AND r.friend_id=? WHERE m.from_id=? AND m.to_id=?
            AND ((r.user_id IS NULL AND m.created_at >= (SELECT CAST(value AS INTEGER) FROM app_meta WHERE key='conversation_read_tracking_started_at'))
              OR (r.user_id IS NOT NULL AND (m.created_at>r.last_read_at OR (m.created_at=r.last_read_at AND m.id>r.last_read_message_id))))`)
            .bind(user.id, item.id, item.id, user.id).first(),
        ]);
        return { ...publicUser(item, creator, false, false, activity, presence), unreadCount: Number(unread?.count ?? 0) };
      })),
    }, 200, cors);
  }

  if (method === 'POST' && path === '/api/friends/request') {
    const target = await queryUserByFriendQuery(body.query, env);
    if (!target) throw apiError(404, 'user_not_found');
    if (target.id === user.id) throw apiError(400, 'cannot_add_self');
    if (await areFriends(user.id, target.id, env)) throw apiError(409, 'already_friends');
    const reverse = await env.DB.prepare(`SELECT * FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'`)
      .bind(target.id, user.id).first();
    if (reverse) {
      await env.DB.batch([
        env.DB.prepare(`UPDATE friend_requests SET status='accepted',resolved_at=? WHERE id=?`).bind(now, reverse.id),
        env.DB.prepare('INSERT OR IGNORE INTO friendships(user_id,friend_id,created_at) VALUES(?,?,?)').bind(user.id, target.id, now),
        env.DB.prepare('INSERT OR IGNORE INTO friendships(user_id,friend_id,created_at) VALUES(?,?,?)').bind(target.id, user.id, now),
      ]);
      return json({ accepted: true, user: publicUser(target, creator) }, 200, cors);
    }
    const duplicate = await env.DB.prepare(`SELECT 1 FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'`)
      .bind(user.id, target.id).first();
    if (duplicate) throw apiError(409, 'request_already_sent');
    await env.DB.prepare(`INSERT INTO friend_requests(id,from_id,to_id,status,created_at) VALUES(?,?,?,'pending',?)`)
      .bind(crypto.randomUUID(), user.id, target.id, now).run();
    return json({ accepted: false, user: publicUser(target, creator) }, 201, cors);
  }

  if (method === 'POST' && path === '/api/friends/respond') {
    const requestRow = await env.DB.prepare(`SELECT * FROM friend_requests WHERE id=? AND to_id=? AND status='pending'`)
      .bind(String(body.requestId ?? ''), user.id).first();
    if (!requestRow) throw apiError(404, 'request_not_found');
    const accept = Boolean(body.accept);
    const statements = [env.DB.prepare(`UPDATE friend_requests SET status=?,resolved_at=? WHERE id=?`)
      .bind(accept ? 'accepted' : 'rejected', now, requestRow.id)];
    if (accept) {
      statements.push(
        env.DB.prepare('INSERT OR IGNORE INTO friendships(user_id,friend_id,created_at) VALUES(?,?,?)').bind(user.id, requestRow.from_id, now),
        env.DB.prepare('INSERT OR IGNORE INTO friendships(user_id,friend_id,created_at) VALUES(?,?,?)').bind(requestRow.from_id, user.id, now),
      );
    }
    await env.DB.batch(statements);
    return json({ ok: true }, 200, cors);
  }

  if (method === 'GET' && path === '/api/dms') {
    const otherId = url.searchParams.get('with') ?? '';
    const other = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(otherId).first();
    if (!other || !(await areFriends(user.id, other.id, env))) throw apiError(403, 'friendship_required');
    const page = readMessagePage(url);
    const cursorWhere = page.beforeId ? ' AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))' : '';
    const bindings = [user.id, other.id, other.id, user.id];
    if (page.beforeId) bindings.push(page.before, page.before, page.beforeId);
    bindings.push(page.limit + 1);
    const messages = await env.DB.prepare(`SELECT m.* FROM dm_messages m WHERE ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?))${cursorWhere} ORDER BY m.created_at DESC,m.id DESC LIMIT ?`)
      .bind(...bindings).all();
    const hasMore = messages.results.length > page.limit;
    const rows = messages.results.slice(0, page.limit).reverse();
    const reactions = await loadMessageReactions(rows.map((row) => row.id), user.id, env);
    const mappedMessages = await Promise.all(rows.map(async (item) => ({
      id: item.id, fromId: item.from_id, toId: item.to_id, text: item.body, editedAt: item.edited_at, createdAt: item.created_at,
      reactions: reactions[item.id] || [],
      ...(item.reply_to_id ? { replyTo: await getDmReply(item.reply_to_id, user.id, other.id, env) } : {}),
      sender: publicUser(item.from_id === user.id ? user : other, creator),
    })));
    return json({ messages: mappedMessages, hasMore, nextCursor: rows.length ? { before: rows[0].created_at, beforeId: rows[0].id } : null }, 200, cors);
  }

  if (method === 'POST' && path === '/api/dms') {
    const other = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(String(body.to ?? '')).first();
    const text = String(body.text ?? '').trim();
    if (!other || !(await areFriends(user.id, other.id, env))) throw apiError(403, 'friendship_required');
    if (!text || text.length > 4000) throw apiError(400, 'invalid_message');
    const requestedId = String(body.id ?? '').toLowerCase();
    const messageId = requestedId || crypto.randomUUID();
    if (!/^[\da-f-]{36}$/i.test(messageId)) throw apiError(400, 'invalid_message_id');
    const replyToId = String(body.replyToId ?? '') || null;
    if (replyToId && !await getDmReply(replyToId, user.id, other.id, env)) throw apiError(400, 'invalid_reply_target');
    await env.DB.prepare('INSERT OR IGNORE INTO dm_messages(id,from_id,to_id,body,reply_to_id,created_at) VALUES(?,?,?,?,?,?)')
      .bind(messageId, user.id, other.id, text, replyToId, now).run();
    const saved = await env.DB.prepare('SELECT * FROM dm_messages WHERE id=?').bind(messageId).first();
    if (!saved || saved.from_id !== user.id || saved.to_id !== other.id || saved.body !== text) throw apiError(409, 'message_id_conflict');
    await publishConversationEvent(env, [user.id, other.id], { type: 'dm-message', fromId: user.id, toId: other.id, messageId: saved.id });
    return json({ message: { id: saved.id, fromId: saved.from_id, toId: saved.to_id, text: saved.body, createdAt: saved.created_at,
      ...(saved.reply_to_id ? { replyTo: await getDmReply(saved.reply_to_id, user.id, other.id, env) } : {}),
      sender: publicUser(user, creator) } }, requestedId ? 200 : 201, cors);
  }

  if (method === 'POST' && path === '/api/dms/read') {
    const friendId = String(body.with ?? '');
    if (!(await areFriends(user.id, friendId, env))) throw apiError(403, 'friendship_required');
    const messageId = String(body.messageId ?? '');
    const message = messageId
      ? await env.DB.prepare('SELECT id,created_at FROM dm_messages WHERE id=? AND from_id=? AND to_id=?').bind(messageId, friendId, user.id).first()
      : await env.DB.prepare('SELECT id,created_at FROM dm_messages WHERE from_id=? AND to_id=? ORDER BY created_at DESC,id DESC LIMIT 1').bind(friendId, user.id).first();
    if (!message) return json({ ok: true, unreadCount: 0 }, 200, cors);
    await env.DB.prepare(`INSERT INTO dm_read_state(user_id,friend_id,last_read_at,last_read_message_id) VALUES(?,?,?,?)
      ON CONFLICT(user_id,friend_id) DO UPDATE SET last_read_at=excluded.last_read_at,last_read_message_id=excluded.last_read_message_id
      WHERE excluded.last_read_at>dm_read_state.last_read_at OR (excluded.last_read_at=dm_read_state.last_read_at AND excluded.last_read_message_id>dm_read_state.last_read_message_id)`)
      .bind(user.id, friendId, message.created_at, message.id).run();
    return json({ ok: true }, 200, cors);
  }

  if (method === 'POST' && path === '/api/dms/reactions') {
    const friendId = String(body.with ?? '');
    const messageId = String(body.messageId ?? '');
    if (!(await areFriends(user.id, friendId, env))) throw apiError(403, 'friendship_required');
    const message = await env.DB.prepare('SELECT id FROM dm_messages WHERE id=? AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))')
      .bind(messageId, user.id, friendId, friendId, user.id).first();
    if (!message) throw apiError(404, 'message_not_found');
    const reactions = await toggleMessageReaction(messageId, user.id, String(body.emoji ?? ''), now, env);
    return json({ reactions }, 200, cors);
  }
  if (method === 'POST' && path === '/api/dms/edit') {
    const friendId = String(body.with ?? '');
    const messageId = String(body.messageId ?? '');
    const text = String(body.text ?? '').trim();
    if (!text || text.length > 4000) throw apiError(400, 'invalid_message');
    if (!(await areFriends(user.id, friendId, env))) throw apiError(403, 'friendship_required');
    const message = await env.DB.prepare('SELECT id FROM dm_messages WHERE id=? AND from_id=? AND to_id=?').bind(messageId, user.id, friendId).first();
    if (!message) throw apiError(404, 'message_not_found');
    await env.DB.prepare('UPDATE dm_messages SET body=?,edited_at=? WHERE id=? AND from_id=?').bind(text, now, messageId, user.id).run();
    await publishConversationEvent(env, [user.id, friendId], { type: 'dm-message', fromId: user.id, toId: friendId, messageId });
    return json({ ok: true, editedAt: now }, 200, cors);
  }
  if (method === 'POST' && path === '/api/dms/delete') {
    const friendId = String(body.with ?? '');
    const messageId = String(body.messageId ?? '');
    if (!(await areFriends(user.id, friendId, env))) throw apiError(403, 'friendship_required');
    const message = await env.DB.prepare('SELECT id FROM dm_messages WHERE id=? AND from_id=? AND to_id=?').bind(messageId, user.id, friendId).first();
    if (!message) throw apiError(404, 'message_not_found');
    await env.DB.prepare('DELETE FROM message_reactions WHERE message_id=?').bind(messageId).run();
    await env.DB.prepare('DELETE FROM dm_messages WHERE id=? AND from_id=?').bind(messageId, user.id).run();
    await publishConversationEvent(env, [user.id, friendId], { type: 'dm-message', fromId: user.id, toId: friendId, messageId });
    return json({ ok: true }, 200, cors);
  }

  if (method === 'POST' && path === '/api/reports') {
    const targetUserId = String(body.targetUserId ?? '');
    const messageId = String(body.messageId ?? '') || null;
    const communityId = String(body.communityId ?? '') || null;
    const channelId = String(body.channelId ?? '') || null;
    const reason = String(body.reason ?? '');
    const details = String(body.details ?? '').trim();
    if (!targetUserId || targetUserId === user.id) throw apiError(400, 'invalid_report_target');
    if (!REPORT_REASONS.has(reason)) throw apiError(400, 'invalid_report_reason');
    if (details.length > 1000) throw apiError(400, 'report_details_too_long');
    const target = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(targetUserId).first();
    if (!target) throw apiError(404, 'user_not_found');
    let permitted = false;
    if (communityId) {
      if (!await isCommunityMember(communityId, user.id, env) || !await isCommunityMember(communityId, targetUserId, env)) throw apiError(403, 'report_context_forbidden');
      permitted = true;
      if (messageId) {
        const message = await env.DB.prepare('SELECT 1 FROM community_messages WHERE id=? AND community_id=? AND channel_id=? AND user_id=?')
          .bind(messageId, communityId, channelId, targetUserId).first();
        if (!message) throw apiError(400, 'invalid_report_context');
      }
    } else if (await areFriends(user.id, targetUserId, env)) {
      permitted = true;
      if (messageId) {
        const message = await env.DB.prepare('SELECT 1 FROM dm_messages WHERE id=? AND from_id=? AND to_id=?').bind(messageId, targetUserId, user.id).first();
        if (!message) throw apiError(400, 'invalid_report_context');
      }
    } else if (!messageId) {
      permitted = Boolean(await env.DB.prepare(`SELECT 1 FROM community_members a JOIN community_members b ON b.community_id=a.community_id
        WHERE a.user_id=? AND b.user_id=? LIMIT 1`).bind(user.id, targetUserId).first());
    }
    if (!permitted) throw apiError(403, 'report_context_forbidden');
    const recent = await env.DB.prepare('SELECT COUNT(*) AS count FROM user_reports WHERE reporter_id=? AND created_at>?').bind(user.id, now - 60 * 60 * 1000).first();
    if (Number(recent?.count || 0) >= 10) throw apiError(429, 'report_rate_limited');
    const reportId = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO user_reports(id,reporter_id,target_user_id,message_id,community_id,channel_id,reason,details,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).bind(reportId, user.id, targetUserId, messageId, communityId, channelId, reason, details, now).run();
    return json({ ok: true, reportId }, 201, cors);
  }

  if (method === 'GET' && path === '/api/communities') {
    const memberships = await env.DB.prepare(`SELECT c.*,m.role FROM communities c JOIN community_members m ON m.community_id=c.id
      WHERE m.user_id=? ORDER BY m.joined_at`).bind(user.id).all();
    const results = await Promise.all(memberships.results.map(async (item) => ({
      ...(await communitySnapshot(item.id, env)), role: item.role, ownerId: item.owner_id,
    })));
    return json({ communities: results }, 200, cors);
  }

  if (method === 'POST' && path === '/api/communities') {
    const id = String(body.id ?? '');
    if (!/^community-[\da-f-]{36}$/i.test(id)) throw apiError(400, 'invalid_community_id');
    const community = await saveCommunitySnapshot(id, user.id, body, env, now, true);
    return json({ community: { ...community, role: 'owner', ownerId: user.id } }, 201, cors);
  }

  const communityMatch = path.match(/^\/api\/communities\/(community-[\da-f-]{36})(?:\/(messages|invites|unread|read|reactions))?$/i);
  if (communityMatch) {
    const communityId = communityMatch[1];
    const subresource = communityMatch[2] ?? '';
    const community = await env.DB.prepare('SELECT * FROM communities WHERE id=?').bind(communityId).first();
    if (!community) throw apiError(404, 'community_not_found');
    if (!await isCommunityMember(communityId, user.id, env)) throw apiError(403, 'community_membership_required');

    if (!subresource && method === 'PATCH') {
      const updated = await saveCommunitySnapshot(communityId, user.id, body, env, now);
      return json({ community: { ...updated, role: 'owner', ownerId: user.id } }, 200, cors);
    }
    if (!subresource && method === 'DELETE') {
      if (community.owner_id !== user.id) throw apiError(403, 'community_owner_required');
      await env.DB.prepare('DELETE FROM communities WHERE id=?').bind(communityId).run();
      return json({ ok: true }, 200, cors);
    }
    if (subresource === 'invites' && method === 'POST') {
      const code = hex(crypto.getRandomValues(new Uint8Array(16)));
      await env.DB.prepare('INSERT INTO community_invites(code_hash,community_id,created_by,expires_at,created_at) VALUES(?,?,?,?,?)')
        .bind(await sha256(code), communityId, user.id, now + 7 * 24 * 60 * 60 * 1000, now).run();
      return json({ code, expiresAt: now + 7 * 24 * 60 * 60 * 1000 }, 201, cors);
    }
    if (subresource === 'unread' && method === 'GET') {
      const result = await env.DB.prepare(`SELECT c.id AS channel_id,COUNT(m.id) AS unread_count
        FROM community_channels c
        LEFT JOIN community_channel_reads r ON r.user_id=? AND r.community_id=c.community_id AND r.channel_id=c.id
        LEFT JOIN community_messages m ON m.community_id=c.community_id AND m.channel_id=c.id AND m.user_id<>
          ? AND ((r.user_id IS NULL AND m.created_at >= (SELECT CAST(value AS INTEGER) FROM app_meta WHERE key='conversation_read_tracking_started_at'))
            OR (r.user_id IS NOT NULL AND (m.created_at>r.last_read_at OR (m.created_at=r.last_read_at AND m.id>r.last_read_message_id))))
        WHERE c.community_id=? AND c.type='text' GROUP BY c.id`)
        .bind(user.id, user.id, communityId).all();
      return json({ unread: Object.fromEntries(result.results.map((row) => [row.channel_id, Number(row.unread_count)])) }, 200, cors);
    }
    if (subresource === 'read' && method === 'POST') {
      const channelId = String(body.channelId ?? '');
      const channel = await env.DB.prepare("SELECT 1 FROM community_channels WHERE community_id=? AND id=? AND type='text'").bind(communityId, channelId).first();
      if (!channel) throw apiError(404, 'channel_not_found');
      const messageId = String(body.messageId ?? '');
      const message = messageId
        ? await env.DB.prepare('SELECT id,created_at FROM community_messages WHERE id=? AND community_id=? AND channel_id=?').bind(messageId, communityId, channelId).first()
        : await env.DB.prepare('SELECT id,created_at FROM community_messages WHERE community_id=? AND channel_id=? ORDER BY created_at DESC,id DESC LIMIT 1').bind(communityId, channelId).first();
      if (!message) return json({ ok: true }, 200, cors);
      await env.DB.prepare(`INSERT INTO community_channel_reads(user_id,community_id,channel_id,last_read_at,last_read_message_id) VALUES(?,?,?,?,?)
        ON CONFLICT(user_id,community_id,channel_id) DO UPDATE SET last_read_at=excluded.last_read_at,last_read_message_id=excluded.last_read_message_id
        WHERE excluded.last_read_at>community_channel_reads.last_read_at OR (excluded.last_read_at=community_channel_reads.last_read_at AND excluded.last_read_message_id>community_channel_reads.last_read_message_id)`)
        .bind(user.id, communityId, channelId, message.created_at, message.id).run();
      return json({ ok: true }, 200, cors);
    }
    if (subresource === 'reactions' && method === 'POST') {
      const channelId = String(body.channelId ?? '');
      const messageId = String(body.messageId ?? '');
      const message = await env.DB.prepare("SELECT 1 FROM community_messages m JOIN community_channels c ON c.community_id=m.community_id AND c.id=m.channel_id WHERE m.id=? AND m.community_id=? AND m.channel_id=? AND c.type='text'")
        .bind(messageId, communityId, channelId).first();
      if (!message) throw apiError(404, 'message_not_found');
      const reactions = await toggleMessageReaction(messageId, user.id, String(body.emoji ?? ''), now, env);
      return json({ reactions }, 200, cors);
    }
    if (subresource === 'messages' && method === 'GET') {
      const channelId = String(url.searchParams.get('channel') ?? '');
      const channel = await env.DB.prepare("SELECT 1 FROM community_channels WHERE community_id=? AND id=? AND type='text'").bind(communityId, channelId).first();
      if (!channel) throw apiError(404, 'channel_not_found');
      const page = readMessagePage(url);
      const cursorWhere = page.beforeId ? ' AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))' : '';
      const bindings = [communityId, channelId];
      if (page.beforeId) bindings.push(page.before, page.before, page.beforeId);
      bindings.push(page.limit + 1);
      const result = await env.DB.prepare(`SELECT m.*,u.display_name,u.username,u.tag,u.avatar,ru.display_name AS reply_sender,rm.body AS reply_body FROM community_messages m
        JOIN users u ON u.id=m.user_id LEFT JOIN community_messages rm ON rm.id=m.reply_to_id AND rm.community_id=m.community_id AND rm.channel_id=m.channel_id
        LEFT JOIN users ru ON ru.id=rm.user_id WHERE m.community_id=? AND m.channel_id=?${cursorWhere} ORDER BY m.created_at DESC,m.id DESC LIMIT ?`)
        .bind(...bindings).all();
      const hasMore = result.results.length > page.limit;
      const rows = result.results.slice(0, page.limit).reverse();
      const reactions = await loadMessageReactions(rows.map((row) => row.id), user.id, env);
      return json({ messages: rows.map((item) => ({
        id: item.id, userId: item.user_id, sender: item.display_name, username: item.username,
        tag: item.tag, avatar: item.avatar, text: item.body, editedAt: item.edited_at, createdAt: item.created_at,
        reactions: reactions[item.id] || [],
        ...(item.reply_to_id && item.reply_body != null ? { replyTo: { id: item.reply_to_id, text: item.reply_body, sender: item.reply_sender || 'Mensagem' } } : {}),
      })), hasMore, nextCursor: rows.length ? { before: rows[0].created_at, beforeId: rows[0].id } : null }, 200, cors);
    }
    if (subresource === 'messages' && method === 'POST') {
      const channelId = String(body.channelId ?? '');
      const text = String(body.text ?? '').trim();
      const channel = await env.DB.prepare("SELECT 1 FROM community_channels WHERE community_id=? AND id=? AND type='text'").bind(communityId, channelId).first();
      if (!channel) throw apiError(404, 'channel_not_found');
      if (!text || text.length > 4000) throw apiError(400, 'invalid_message');
      const requestedId = String(body.id ?? '').toLowerCase();
      const messageId = requestedId || crypto.randomUUID();
      if (!/^[\da-f-]{36}$/i.test(messageId)) throw apiError(400, 'invalid_message_id');
      const replyToId = String(body.replyToId ?? '') || null;
      if (replyToId && !await env.DB.prepare('SELECT 1 FROM community_messages WHERE id=? AND community_id=? AND channel_id=?').bind(replyToId, communityId, channelId).first()) throw apiError(400, 'invalid_reply_target');
      await env.DB.prepare('INSERT OR IGNORE INTO community_messages(id,community_id,channel_id,user_id,body,reply_to_id,created_at) VALUES(?,?,?,?,?,?,?)')
        .bind(messageId, communityId, channelId, user.id, text, replyToId, now).run();
      const saved = await env.DB.prepare('SELECT * FROM community_messages WHERE id=?').bind(messageId).first();
      if (!saved || saved.community_id !== communityId || saved.channel_id !== channelId || saved.user_id !== user.id || saved.body !== text) throw apiError(409, 'message_id_conflict');
      const memberRows = await env.DB.prepare('SELECT user_id FROM community_members WHERE community_id=?').bind(communityId).all();
      await publishConversationEvent(env, memberRows.results.map((member) => member.user_id), {
        type: 'community-message', communityId, channelId, messageId: saved.id, userId: user.id,
      });
      const reply = saved.reply_to_id ? await env.DB.prepare(`SELECT m.id,m.body,u.display_name FROM community_messages m JOIN users u ON u.id=m.user_id
        WHERE m.id=? AND m.community_id=? AND m.channel_id=?`).bind(saved.reply_to_id, communityId, channelId).first() : null;
      return json({ message: { id: saved.id, userId: saved.user_id, sender: user.display_name, username: user.username, tag: user.tag,
        ...(reply ? { replyTo: { id: reply.id, text: reply.body, sender: reply.display_name } } : {}),
        avatar: user.avatar, text: saved.body, createdAt: saved.created_at } }, requestedId ? 200 : 201, cors);
    }
    if (subresource === 'messages' && method === 'PATCH') {
      const channelId = String(body.channelId ?? '');
      const messageId = String(body.messageId ?? '');
      const text = String(body.text ?? '').trim();
      if (!text || text.length > 4000) throw apiError(400, 'invalid_message');
      const message = await env.DB.prepare("SELECT id FROM community_messages WHERE id=? AND community_id=? AND channel_id=? AND user_id=?")
        .bind(messageId, communityId, channelId, user.id).first();
      if (!message) throw apiError(404, 'message_not_found');
      await env.DB.prepare('UPDATE community_messages SET body=?,edited_at=? WHERE id=? AND user_id=?').bind(text, now, messageId, user.id).run();
      const memberRows = await env.DB.prepare('SELECT user_id FROM community_members WHERE community_id=?').bind(communityId).all();
      await publishConversationEvent(env, memberRows.results.map((member) => member.user_id), { type: 'community-message', communityId, channelId, messageId, userId: user.id });
      return json({ ok: true, editedAt: now }, 200, cors);
    }
    if (subresource === 'messages' && method === 'DELETE') {
      const channelId = String(body.channelId ?? '');
      const messageId = String(body.messageId ?? '');
      const message = await env.DB.prepare("SELECT id FROM community_messages WHERE id=? AND community_id=? AND channel_id=? AND user_id=?")
        .bind(messageId, communityId, channelId, user.id).first();
      if (!message) throw apiError(404, 'message_not_found');
      await env.DB.prepare('DELETE FROM message_reactions WHERE message_id=?').bind(messageId).run();
      await env.DB.prepare('DELETE FROM community_messages WHERE id=? AND user_id=?').bind(messageId, user.id).run();
      const memberRows = await env.DB.prepare('SELECT user_id FROM community_members WHERE community_id=?').bind(communityId).all();
      await publishConversationEvent(env, memberRows.results.map((member) => member.user_id), { type: 'community-message', communityId, channelId, messageId, userId: user.id });
      return json({ ok: true }, 200, cors);
    }
    throw apiError(404, 'not_found');
  }

  if (method === 'POST' && path === '/api/community-invites/join') {
    const code = String(body.code ?? '').toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(code)) throw apiError(400, 'invalid_invite');
    const invite = await env.DB.prepare('SELECT * FROM community_invites WHERE code_hash=? AND expires_at>?').bind(await sha256(code), now).first();
    if (!invite) throw apiError(404, 'invite_expired');
    await env.DB.prepare("INSERT OR IGNORE INTO community_members(community_id,user_id,role,joined_at) VALUES(?,?,'member',?)")
      .bind(invite.community_id, user.id, now).run();
    const membership = await env.DB.prepare('SELECT role FROM community_members WHERE community_id=? AND user_id=?').bind(invite.community_id, user.id).first();
    return json({ community: { ...(await communitySnapshot(invite.community_id, env)), role: membership.role, ownerId: (await env.DB.prepare('SELECT owner_id FROM communities WHERE id=?').bind(invite.community_id).first())?.owner_id } }, 200, cors);
  }

  throw apiError(404, 'not_found');
}

export class VoiceRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required', { status: 426 });
    }
    const roomKey = new URL(request.url).pathname.split('/').at(-1) ?? '';
    if (!/^[a-f0-9]{64}$/.test(roomKey)) return new Response('Invalid room', { status: 400 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, ['room-participant']);
    server.serializeAttachment({ roomKey, joined: false, peerId: null, name: 'VOXEN user', muted: true, sharingScreen: false });
    return new Response(null, { status: 101, webSocket: client });
  }

  sockets() { return this.ctx.getWebSockets('room-participant'); }

  send(socket, payload) {
    try { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload)); }
    catch { /* A connection may close between state check and send. */ }
  }

  participants() {
    return this.sockets().map((socket) => ({ socket, info: socket.deserializeAttachment() ?? {} }));
  }

  broadcast(payload, exceptPeerId = null) {
    for (const item of this.participants()) {
      if (item.info.joined && item.info.peerId !== exceptPeerId) this.send(item.socket, payload);
    }
  }

  async webSocketMessage(socket, raw) {
    if (typeof raw !== 'string' || raw.length > 64 * 1024) {
      this.send(socket, { type: 'error', code: 'invalid-message' });
      return;
    }
    let message;
    try { message = JSON.parse(raw); }
    catch { this.send(socket, { type: 'error', code: 'invalid-message' }); return; }
    const info = socket.deserializeAttachment() ?? { joined: false };

    if (message.type === 'join') {
      if (info.joined) return;
      const inviteCode = String(message.inviteCode ?? '').toLowerCase();
      const peerId = String(message.peerId ?? '').slice(0, 80);
      if (!/^[a-f0-9]{32}$/.test(inviteCode) || !peerId || await sha256(inviteCode) !== info.roomKey) {
        this.send(socket, { type: 'error', code: 'invalid-join' });
        return;
      }
      const peers = this.participants().filter((item) => item.info.joined);
      const maxRoomSize = Math.min(16, Math.max(2, Number.parseInt(this.env.MAX_ROOM_SIZE ?? '4', 10) || 4));
      if (peers.length >= maxRoomSize || peers.some((item) => item.info.peerId === peerId)) {
        this.send(socket, { type: 'error', code: peers.length >= maxRoomSize ? 'room-full' : 'duplicate-id' });
        return;
      }
      const name = String(message.name ?? 'VOXEN user').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) || 'VOXEN user';
      const participant = { ...info, joined: true, peerId, name, muted: Boolean(message.muted), sharingScreen: false };
      socket.serializeAttachment(participant);
      this.send(socket, { type: 'joined', peerId, roomId: info.roomKey, peers: peers.map(({ info: peer }) => ({ id: peer.peerId, name: peer.name, muted: peer.muted, sharingScreen: Boolean(peer.sharingScreen) })), iceServers: await this.iceServers() });
      this.broadcast({ type: 'peer-joined', peer: { id: peerId, name, muted: participant.muted, sharingScreen: false } }, peerId);
      return;
    }

    if (!info.joined) return;
    if (message.type === 'leave') { this.remove(socket); return; }
    if (message.type === 'peer-state') {
      if (typeof message.muted === 'boolean') info.muted = message.muted;
      if (typeof message.sharingScreen === 'boolean') info.sharingScreen = message.sharingScreen;
      socket.serializeAttachment(info);
      this.broadcast({ type: 'peer-state', peerId: info.peerId, ...(typeof message.muted === 'boolean' ? { muted: info.muted } : {}), ...(typeof message.sharingScreen === 'boolean' ? { sharingScreen: info.sharingScreen } : {}) }, info.peerId);
      return;
    }
    if (message.type === 'signal' && typeof message.to === 'string' && message.data && ['description', 'candidate', 'sharing-screen'].includes(message.data.kind)) {
      const target = this.participants().find((item) => item.info.joined && item.info.peerId === message.to);
      if (target) this.send(target.socket, { type: 'signal', from: info.peerId, data: message.data });
    }
  }

  async iceServers() {
    const meteredApp = String(this.env.METERED_TURN_APP_NAME ?? '').trim().toLowerCase();
    const meteredApiKey = this.env.METERED_TURN_API_KEY;
    if (/^[a-z0-9-]{1,63}$/.test(meteredApp) && meteredApiKey) {
      try {
        const endpoint = new URL(`https://${meteredApp}.metered.live/api/v1/turn/credentials`);
        endpoint.searchParams.set('apiKey', meteredApiKey);
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(3500) });
        if (response.ok) {
          const result = await response.json();
          if (Array.isArray(result) && result.some((server) => server && (typeof server.urls === 'string' || Array.isArray(server.urls)))) return result;
          if (Array.isArray(result.iceServers) && result.iceServers.some((server) => server && (typeof server.urls === 'string' || Array.isArray(server.urls)))) return result.iceServers;
        }
      } catch { /* Use the configured Cloudflare TURN or STUN if Metered is unavailable. */ }
    }

    const keyId = this.env.TURN_KEY_ID;
    const apiToken = this.env.TURN_KEY_API_TOKEN;
    if (keyId && apiToken) {
      try {
        const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
          method: 'POST',
          headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ ttl: 3600 }),
        });
        if (response.ok) {
          const result = await response.json();
          if (Array.isArray(result.iceServers)) return result.iceServers;
        }
      } catch { /* Fall back to optional static TURN settings or STUN. */ }
    }
    const url = this.env.VOXEN_TURN_URL;
    const username = this.env.VOXEN_TURN_USERNAME;
    const credential = this.env.VOXEN_TURN_CREDENTIAL;
    if (url && username && credential) return [{ urls: url.split(',').map((item) => item.trim()).filter(Boolean), username, credential }];
    return [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }];
  }

  remove(socket) {
    const info = socket.deserializeAttachment() ?? {};
    if (info.joined) this.broadcast({ type: 'peer-left', peerId: info.peerId }, info.peerId);
    try { socket.close(1000, 'leave'); } catch {}
  }

  webSocketClose(socket) { this.remove(socket); }
  webSocketError(socket) { this.remove(socket); }
}

export class ConversationHub {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/notify') {
      let event;
      try { event = await request.json(); } catch { return json({ error: 'invalid_json' }, 400); }
      const safeEvent = event?.type === 'dm-message'
        ? { type: event.type, fromId: String(event.fromId ?? ''), toId: String(event.toId ?? ''), messageId: String(event.messageId ?? '') }
        : event?.type === 'community-message'
          ? { type: event.type, communityId: String(event.communityId ?? ''), channelId: String(event.channelId ?? ''), messageId: String(event.messageId ?? ''), userId: String(event.userId ?? '') }
          : null;
      if (!safeEvent) return json({ error: 'invalid_event' }, 400);
      for (const socket of this.ctx.getWebSockets('conversation-client')) {
        const attachment = socket.deserializeAttachment() ?? {};
        if (attachment.authenticated && socket.readyState === WebSocket.OPEN) {
          try { socket.send(JSON.stringify(safeEvent)); } catch {}
        }
      }
      return json({ ok: true });
    }
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Not found', { status: 404 });
    const userId = url.pathname.match(/^\/chat\/([\da-f-]{36})$/i)?.[1];
    if (!userId) return new Response('Not found', { status: 404 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, ['conversation-client']);
    server.serializeAttachment({ userId, authenticated: false });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, raw) {
    if (typeof raw !== 'string' || raw.length > 4096) { try { socket.close(1008, 'invalid message'); } catch {} return; }
    let message;
    try { message = JSON.parse(raw); } catch { try { socket.close(1008, 'invalid message'); } catch {} return; }
    const attachment = socket.deserializeAttachment() ?? {};
    if (!attachment.authenticated) {
      if (message.type !== 'auth' || !/^[a-f0-9]{64}$/i.test(String(message.token ?? ''))) { try { socket.close(1008, 'authentication required'); } catch {} return; }
      const tokenHash = await sha256(String(message.token).toLowerCase());
      const session = await this.env.DB.prepare('SELECT u.id,u.banned FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?')
        .bind(tokenHash).first();
      if (!session || session.id !== attachment.userId || session.banned) { try { socket.close(1008, 'unauthorized'); } catch {} return; }
      socket.serializeAttachment({ ...attachment, authenticated: true });
      try { socket.send(JSON.stringify({ type: 'ready' })); } catch {}
    }
  }

  webSocketClose() {}
  webSocketError() {}
}

export class AuthRateLimiter {
  constructor(ctx) {
    this.ctx = ctx;
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS auth_rate_limit (id INTEGER PRIMARY KEY, window_start INTEGER NOT NULL, hits INTEGER NOT NULL)');
  }

  async fetch(request) {
    if (request.method !== 'POST') return json({ allowed: false }, 405);
    let payload;
    try { payload = await request.json(); }
    catch { return json({ allowed: false }, 400); }
    const limit = Math.min(60, Math.max(1, Number(payload.limit) || 10));
    const windowMs = Math.min(300_000, Math.max(10_000, Number(payload.windowMs) || 60_000));
    const now = Date.now();
    const result = this.ctx.storage.transactionSync(() => {
      const row = this.ctx.storage.sql.exec('SELECT window_start, hits FROM auth_rate_limit WHERE id=1').toArray()[0];
      if (!row || now - row.window_start >= windowMs) {
        this.ctx.storage.sql.exec('INSERT INTO auth_rate_limit(id,window_start,hits) VALUES(1,?,1) ON CONFLICT(id) DO UPDATE SET window_start=excluded.window_start,hits=1', now);
        return { allowed: true, retryAfterMs: 0 };
      }
      if (row.hits >= limit) return { allowed: false, retryAfterMs: Math.max(1, windowMs - (now - row.window_start)) };
      this.ctx.storage.sql.exec('UPDATE auth_rate_limit SET hits=hits+1 WHERE id=1');
      return { allowed: true, retryAfterMs: 0 };
    });
    return json(result);
  }
}

async function enforceAuthLimit(request, env, operation) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const id = env.AUTH_LIMITERS.idFromName(`${operation}:${await sha256(ip)}`);
  const limit = operation === 'register' ? 5 : 20;
  const response = await env.AUTH_LIMITERS.get(id).fetch('https://limiter/check', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ limit, windowMs: 60_000 }),
  });
  const result = await response.json();
  if (!result.allowed) throw apiError(429, 'rate_limited');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/healthz' && request.method === 'GET') {
      try {
        const initialized = await env.DB.prepare("SELECT value FROM app_meta WHERE key='creator_user_id'").first();
        if (!initialized) throw new Error('database_schema_missing');
        return json({
          status: 'ok', service: 'voxen-cloudflare', database: 'ok',
          turnConfigured: Boolean(
            (env.METERED_TURN_APP_NAME && env.METERED_TURN_API_KEY)
            || (env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN)
            || (env.VOXEN_TURN_URL && env.VOXEN_TURN_USERNAME && env.VOXEN_TURN_CREDENTIAL)
          ),
        });
      } catch {
        return json({ status: 'error', service: 'voxen-cloudflare', database: 'unavailable' }, 503);
      }
    }
    let cors = {};
    try {
      cors = corsHeaders(request, env);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (url.pathname.startsWith('/api/')) {
        if (request.method === 'POST' && url.pathname === '/api/auth/register') await enforceAuthLimit(request, env, 'register');
        if (request.method === 'POST' && url.pathname === '/api/auth/login') await enforceAuthLimit(request, env, 'login');
        return await routeApi(request, env, url, cors);
      }
      const chatMatch = url.pathname.match(/^\/chat\/([\da-f-]{36})$/i);
      if (chatMatch && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        const id = env.CONVERSATIONS.idFromName(chatMatch[1].toLowerCase());
        return env.CONVERSATIONS.get(id).fetch(request);
      }
      const signalMatch = url.pathname.match(/^\/signal\/([a-f0-9]{64})$/);
      if (signalMatch && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        const id = env.VOICE_ROOMS.idFromName(signalMatch[1]);
        // South America is currently served from the nearest supported region, usually eastern North America.
        return env.VOICE_ROOMS.get(id, { locationHint: 'sam' }).fetch(request);
      }
      return new Response('Not found', { status: 404 });
    } catch (error) {
      return json({ error: error.status ? error.message : 'server_error' }, error.status ?? 500, cors);
    }
  },
};
