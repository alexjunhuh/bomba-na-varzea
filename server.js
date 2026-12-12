'use strict';
/* Bomba na Várzea — servidor autoritativo do protótipo compartilhável.
   - Serve apenas os arquivos públicos do jogo.
   - Salas por código/link (?sala=ABC123), até 6 humanos, bots completam 3v3.
   - Clientes enviam intenções; a simulação compartilhada roda no servidor.
   - Chat da sala, frases rápidas, ping/emotes e reconexão com token por jogador.
   Uso local: node server.js [porta]  |  Deploy: PORT/HOST por ambiente. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Sim = require('./sim.js');

const VERSION = '0.2.3';
const INPUT_TTL_MS = 750; // sem pacote de input por ~0,75s, o vetor zera (aba oculta etc.)
const ROOT = __dirname;
const PUBLIC_FILES = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/style.css', 'style.css'],
  ['/game.js', 'game.js'], ['/sim.js', 'sim.js'],
  ['/manifest.webmanifest', 'manifest.webmanifest'],
  ['/bomba-na-varzea-icone-quadrado.png', 'bomba-na-varzea-icone-quadrado.png'],
]);
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png' };
const SLOT_ORDER = [0, 1, 2, 3, 4, 5]; // convidados preenchem primeiro o time do anfitrião
const BOT_NAMES = ['Bot Zé', 'Bot Lia', 'Bot Rafa', 'Bot Bia', 'Bot Tom', 'Bot Mel'];
const QUICK_PHRASES = ['Vem comigo!', 'Pega a brasa!', 'Entrega no fogão!', 'Cuidado com a bomba!', 'Ajuda aqui!', 'Boa!'];
const EMOTES = ['👍', '🔥', '😂', '😱', '❤️', '👏'];
const BAD_WORDS = ['puta', 'puto', 'merda', 'caralho', 'porra', 'foda', 'fodase', 'viado', 'buceta', 'cuzao', 'cuzão', 'arrombado', 'desgracado', 'desgraçado', 'fdp', 'vsf', 'vtnc'];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const nowMs = () => Date.now();
function cleanName(v) {
  const name = String(v == null ? '' : v).replace(/[<>\u0000-\u001f\u007f]/g, '').trim().slice(0, 14);
  return name || 'Jogador';
}
function cleanHero(v) { return clamp(Math.floor(Number(v) || 0), 0, 3); }
function filterText(v, max) {
  let text = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  for (const word of BAD_WORDS) {
    const re = new RegExp('(^|[^\\p{L}\\p{N}])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[^\\p{L}\\p{N}])', 'giu');
    text = text.replace(re, (m, pre) => pre + '*'.repeat(Math.min(6, word.length)));
  }
  return text;
}
function tokenHash(token) { return crypto.createHash('sha256').update(String(token || '')).digest(); }
function sameToken(player, token) {
  if (!player || !player.tokenHash || !token) return false;
  const a = Buffer.from(player.tokenHash, 'hex'), b = tokenHash(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function makeToken() { return crypto.randomBytes(24).toString('base64url'); }
function makeCode(rooms) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let tries = 0; tries < 100; tries++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[crypto.randomInt(chars.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('Não foi possível gerar código de sala.');
}

function createGameServer(options) {
  const opts = Object.assign({
    lobbyTtlMs: 2 * 60 * 60 * 1000,
    finishedTtlMs: 20 * 60 * 1000,
    matchTtlMs: 25 * 60 * 1000,
    disconnectGraceMs: 10 * 60 * 1000,
    maxRooms: 500,
    inputTtlMs: INPUT_TTL_MS,
    trustProxy: process.env.TRUST_PROXY === '1',
    log: process.env.VARZEA_LOG !== '0' && process.env.BRASA_LOG !== '0', // BRASA_LOG: compat. nome antigo
  }, options || {});
  const rooms = new Map();
  const rateBuckets = new Map();

  function log(event, fields) {
    if (!opts.log) return;
    // Sem IP, token, nome, mensagem ou código completo nos logs.
    console.log(JSON.stringify(Object.assign({ ts: new Date().toISOString(), event, version: VERSION }, fields || {})));
  }
  function clientIp(req) {
    if (opts.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return req.socket.remoteAddress || 'unknown';
  }
  function rateLimit(req, bucket, limit, windowMs) {
    const key = bucket + ':' + clientIp(req), now = nowMs();
    let hits = rateBuckets.get(key) || [];
    hits = hits.filter(t => now - t < windowMs);
    if (hits.length >= limit) { rateBuckets.set(key, hits); return false; }
    hits.push(now); rateBuckets.set(key, hits);
    if (rateBuckets.size > 10000) {
      for (const [k, v] of rateBuckets) if (!v.length || now - v[v.length - 1] > 10 * 60 * 1000) rateBuckets.delete(k);
    }
    return true;
  }
  function sendJson(res, obj, status) {
    const body = JSON.stringify(obj);
    res.writeHead(status || 200, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
    });
    res.end(body);
  }
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let data = '', tooBig = false;
      req.on('data', ch => { data += ch; if (data.length > 16384) { tooBig = true; req.destroy(); } });
      req.on('end', () => {
        if (tooBig) return reject(Object.assign(new Error('Dados grandes demais.'), { status: 413 }));
        try { resolve(data ? JSON.parse(data) : {}); }
        catch (e) { reject(Object.assign(new Error('JSON inválido.'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }
  function humans(room) { return room.slots.filter(Boolean); }
  function plannedHero(room, slot) {
    const defaults = [0, 1, 2, 2, 1, 0];
    return room.slots[slot] ? room.slots[slot].hero : defaults[slot];
  }
  function lobbyPayload(room) {
    return {
      type: 'lobby', version: VERSION, code: room.code, invitePath: '/?sala=' + room.code,
      started: room.started, finished: !!room.finishedAt, hostId: room.hostId,
      autoStartAt: room.autoStartAt || null, expiresAt: room.expiresAt,
      quickPhrases: QUICK_PHRASES, emotes: EMOTES,
      players: room.slots.map((h, id) => h ? {
        id, name: h.name, hero: h.hero, team: id < 3 ? 0 : 1, host: id === room.hostId,
        bot: false, ready: !!h.ready, connected: !!h.connected,
      } : {
        id, name: BOT_NAMES[id], hero: plannedHero(room, id), team: id < 3 ? 0 : 1,
        host: false, bot: true, ready: true, connected: true,
      }),
      chat: room.chat.slice(-40),
    };
  }
  function broadcast(room, obj) {
    const line = 'data: ' + JSON.stringify(obj) + '\n\n';
    for (const res of room.clients.values()) { try { res.write(line); } catch (e) { /* cliente caiu */ } }
  }
  function touch(room) { room.lastActivityAt = nowMs(); }
  function setExpiry(room, ms) { room.expiresAt = nowMs() + ms; }
  function transferHost(room) {
    const current = room.slots[room.hostId];
    if (current && current.connected) return;
    const next = humans(room).find(h => h.connected) || humans(room)[0];
    if (next) room.hostId = next.id;
  }
  function cancelAutoStart(room) {
    if (room.autoStartTimer) clearTimeout(room.autoStartTimer);
    room.autoStartTimer = null; room.autoStartAt = null;
  }
  function maybeAutoStart(room) {
    if (room.started) return;
    const hs = humans(room);
    const allReady = hs.length >= 2 && hs.every(h => h.ready && h.connected);
    if (!allReady) { cancelAutoStart(room); return; }
    if (room.autoStartTimer) return;
    room.autoStartAt = nowMs() + 3000;
    room.autoStartTimer = setTimeout(() => {
      room.autoStartTimer = null; room.autoStartAt = null;
      const current = humans(room);
      if (!room.started && current.length >= 2 && current.every(h => h.ready && h.connected)) startRoom(room);
      else broadcast(room, lobbyPayload(room));
    }, 3000);
    if (room.autoStartTimer.unref) room.autoStartTimer.unref();
  }
  function botChat(room, text) {
    const bots = room.state ? room.state.players.filter(p => p.bot) : [];
    if (!bots.length || room.started === false) return;
    const bot = bots[crypto.randomInt(bots.length)];
    pushChat(room, { playerId: bot.id, name: bot.name, team: bot.team, bot: true, kind: 'quick', text });
  }
  function pushChat(room, msg) {
    const entry = Object.assign({ id: ++room.chatSeq, at: nowMs() }, msg);
    room.chat.push(entry);
    if (room.chat.length > 80) room.chat.splice(0, room.chat.length - 80);
    broadcast(room, { type: 'chat', message: entry });
    return entry;
  }
  function startRoom(room) {
    if (room.started) return false;
    cancelAutoStart(room);
    room.started = true; room.finishedAt = null; room.startedAt = nowMs();
    setExpiry(room, opts.matchTtlMs); touch(room);
    const heroes = [], names = [], bots = [];
    for (let i = 0; i < 6; i++) {
      const h = room.slots[i];
      heroes[i] = plannedHero(room, i);
      names[i] = h ? h.name : BOT_NAMES[i];
      bots[i] = !h || !h.connected;
      if (h) h.ready = false;
    }
    room.state = Sim.createMatch({ heroes, names, bots, duration: 150, countdown: 3 });
    for (const h of humans(room)) h.lastInputAt = nowMs();
    room.lastTick = nowMs(); room.lastBotChatAt = nowMs();
    broadcast(room, lobbyPayload(room));
    broadcast(room, { type: 'snap', snap: Sim.snapshot(room.state) });
    log('match_started', { humans: humans(room).length });
    room.timer = setInterval(() => {
      const now = nowMs();
      // TTL de input: humano que parou de enviar pacote (aba oculta, rede
      // travada) para de andar em vez de seguir com o último vetor. Bots e
      // desconectados (bot temporário) não são afetados.
      for (const h of humans(room)) {
        const p = room.state.players[h.id];
        if (p && !p.bot && h.lastInputAt && now - h.lastInputAt > opts.inputTtlMs) {
          p.input.mx = 0; p.input.my = 0;
        }
      }
      let dt = Math.min(0.1, (now - room.lastTick) / 1000); room.lastTick = now;
      while (dt > 0) { const h = Math.min(dt, 1 / 60); Sim.step(room.state, h); dt -= h; }
      broadcast(room, { type: 'snap', snap: Sim.snapshot(room.state) });
      // Bots falam pouco: no máximo uma frase a cada ~25s de partida.
      if (room.state.phase === 'playing' && now - room.lastBotChatAt > 25000 && crypto.randomInt(100) < 35) {
        room.lastBotChatAt = now;
        botChat(room, QUICK_PHRASES[crypto.randomInt(QUICK_PHRASES.length)]);
      } else if (now - room.lastBotChatAt > 25000) room.lastBotChatAt = now;
      if (room.state.phase === 'finished') {
        clearInterval(room.timer); room.timer = null;
        room.started = false; room.finishedAt = nowMs(); setExpiry(room, opts.finishedTtlMs);
        for (const h of humans(room)) h.ready = false;
        broadcast(room, lobbyPayload(room));
        log('match_finished', { humans: humans(room).length });
      }
    }, 66);
    if (room.timer.unref) room.timer.unref();
    return true;
  }
  function destroyRoom(code, reason) {
    const room = rooms.get(code); if (!room) return;
    cancelAutoStart(room);
    if (room.timer) clearInterval(room.timer);
    for (const res of room.clients.values()) { try { res.end(); } catch (e) {} }
    rooms.delete(code);
    log('room_expired', { reason: reason || 'ttl' });
  }
  function cleanup() {
    const now = nowMs();
    for (const [code, room] of [...rooms]) {
      // Slot de lobby desconectado por muito tempo volta a ser bot/vaga.
      if (!room.started) {
        let changed = false;
        room.slots.forEach((h, id) => {
          if (h && !h.connected && h.disconnectedAt && now - h.disconnectedAt > opts.disconnectGraceMs) {
            room.slots[id] = null; changed = true;
          }
        });
        if (changed) { transferHost(room); maybeAutoStart(room); broadcast(room, lobbyPayload(room)); }
      }
      if (now > room.expiresAt) destroyRoom(code, room.started ? 'match_ttl' : 'lobby_ttl');
    }
  }
  const cleanupTimer = setInterval(cleanup, 30000);
  if (cleanupTimer.unref) cleanupTimer.unref();

  function getRoom(body) { return rooms.get(String((body && body.code) || '').trim().toUpperCase()); }
  function authPlayer(room, body) {
    if (!room) return null;
    const id = Math.floor(Number(body && body.playerId));
    const player = room.slots[id];
    return player && sameToken(player, body && body.token) ? player : null;
  }
  function publicJoin(room, player, token, extra) {
    return Object.assign({
      ok: true, version: VERSION, code: room.code,
      invitePath: '/?sala=' + room.code + '&time=' + (player.id < 3 ? 0 : 1),
      playerId: player.id, token, host: player.id === room.hostId, started: room.started,
      team: player.id < 3 ? 0 : 1, teamFallback: false,
      lobby: lobbyPayload(room),
    }, extra || {});
  }
  // Escolha de time ao entrar (v0.2.2): body.teamPref 0|1 é o time desejado;
  // body.inviteTeam 0|1 é o time de quem convidou (link &time=). Sem
  // preferência, convidado cai junto do anfitrião. Time pedido cheio ->
  // entra no outro com teamFallback sinalizado, nunca fica de fora por isso.
  function preferredTeam(room, body) {
    const valid = v => (v === 0 || v === 1 || v === '0' || v === '1') ? Number(v) : null;
    const pref = valid(body && body.teamPref);
    if (pref != null) return pref;
    const invite = valid(body && body.inviteTeam);
    if (invite != null) return invite;
    const host = room.slots[room.hostId];
    return host ? (host.id < 3 ? 0 : 1) : 0;
  }
  function addHuman(room, body) {
    const want = preferredTeam(room, body || {});
    const order = SLOT_ORDER.filter(slot => (slot < 3 ? 0 : 1) === want)
      .concat(SLOT_ORDER.filter(slot => (slot < 3 ? 0 : 1) !== want));
    const id = order.find(slot => !room.slots[slot]);
    if (id == null) return null;
    const teamFallback = (id < 3 ? 0 : 1) !== want && humans(room).length > 0;
    const token = makeToken();
    const player = {
      id, name: cleanName(body.name), hero: cleanHero(body.hero), ready: false,
      connected: false, disconnectedAt: null, lastSeenAt: nowMs(), lastInputAt: nowMs(),
      tokenHash: tokenHash(token).toString('hex'),
      chatTimes: [], quickTimes: [], pingTimes: [],
    };
    room.slots[id] = player;
    if (room.hostId == null || !room.slots[room.hostId]) room.hostId = id;
    touch(room);
    return { player, token, teamFallback };
  }

  const server = http.createServer(async (req, res) => {
    const startedReq = nowMs();
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { return sendJson(res, { error: 'URL inválida.' }, 400); }
    res.on('finish', () => {
      if (url.pathname.startsWith('/api/') && url.pathname !== '/api/room/input' && url.pathname !== '/api/room/events') {
        log('http', { method: req.method, path: url.pathname, status: res.statusCode, ms: nowMs() - startedReq });
      }
    });
    try {
      if ((url.pathname === '/api/health' || url.pathname === '/healthz') && req.method === 'GET') {
        return sendJson(res, { ok: true, version: VERSION, rooms: rooms.size, uptimeSec: Math.floor(process.uptime()) });
      }
      if (url.pathname === '/api/room/create' && req.method === 'POST') {
        if (!rateLimit(req, 'create', 20, 10 * 60 * 1000)) return sendJson(res, { error: 'Muitas salas criadas. Aguarde um pouco.' }, 429);
        if (rooms.size >= opts.maxRooms) return sendJson(res, { error: 'Servidor cheio no momento.' }, 503);
        const body = await readBody(req);
        const code = makeCode(rooms);
        const room = {
          code, slots: [null, null, null, null, null, null], hostId: null, clients: new Map(),
          started: false, state: null, timer: null, autoStartTimer: null, autoStartAt: null,
          createdAt: nowMs(), lastActivityAt: nowMs(), expiresAt: nowMs() + opts.lobbyTtlMs,
          finishedAt: null, chat: [], chatSeq: 0, lastBotChatAt: 0,
        };
        rooms.set(code, room);
        const joined = addHuman(room, body);
        log('room_created', { humans: 1 });
        return sendJson(res, publicJoin(room, joined.player, joined.token, { teamFallback: joined.teamFallback }), 201);
      }
      if (url.pathname === '/api/room/join' && req.method === 'POST') {
        if (!rateLimit(req, 'join', 60, 10 * 60 * 1000)) return sendJson(res, { error: 'Muitas tentativas. Aguarde um pouco.' }, 429);
        const body = await readBody(req), room = getRoom(body);
        if (!room) return sendJson(res, { error: 'Sala não encontrada. Confira o link ou código.' }, 404);
        if (room.started) return sendJson(res, { error: 'A partida já começou. Peça um novo convite para a próxima.' }, 409);
        const joined = addHuman(room, body);
        if (!joined) return sendJson(res, { error: 'Sala cheia (6 jogadores humanos).' }, 409);
        cancelAutoStart(room);
        broadcast(room, lobbyPayload(room));
        log('room_joined', { humans: humans(room).length });
        return sendJson(res, publicJoin(room, joined.player, joined.token, { teamFallback: joined.teamFallback }));
      }
      if (url.pathname === '/api/room/reconnect' && req.method === 'POST') {
        if (!rateLimit(req, 'reconnect', 60, 10 * 60 * 1000)) return sendJson(res, { error: 'Muitas tentativas. Aguarde um pouco.' }, 429);
        const body = await readBody(req), room = getRoom(body), player = authPlayer(room, body);
        if (!room || !player) return sendJson(res, { error: 'Sessão da sala não encontrada ou expirada.' }, 401);
        player.lastSeenAt = nowMs(); touch(room);
        return sendJson(res, publicJoin(room, player, body.token));
      }
      if (url.pathname === '/api/room/profile' && req.method === 'POST') {
        const body = await readBody(req), room = getRoom(body), player = authPlayer(room, body);
        if (!player) return sendJson(res, { error: 'Sessão inválida.' }, 401);
        if (!room.started) {
          if (body.name != null) player.name = cleanName(body.name);
          if (body.hero != null) { player.hero = cleanHero(body.hero); player.ready = false; }
          if (body.ready != null) player.ready = !!body.ready;
        }
        touch(room); maybeAutoStart(room); broadcast(room, lobbyPayload(room));
        return sendJson(res, { ok: true, lobby: lobbyPayload(room) });
      }
      if (url.pathname === '/api/room/start' && req.method === 'POST') {
        const body = await readBody(req), room = getRoom(body), player = authPlayer(room, body);
        if (!player) return sendJson(res, { error: 'Sessão inválida.' }, 401);
        if (player.id !== room.hostId) return sendJson(res, { error: 'Só o anfitrião começa a partida.' }, 403);
        startRoom(room);
        return sendJson(res, { ok: true, lobby: lobbyPayload(room) });
      }
      if (url.pathname === '/api/room/leave' && req.method === 'POST') {
        const body = await readBody(req), room = getRoom(body), player = authPlayer(room, body);
        if (!player) return sendJson(res, { error: 'Sessão inválida.' }, 401);
        const id = player.id;
        const client = room.clients.get(String(id));
        if (client) { try { client.end(); } catch (e) {} room.clients.delete(String(id)); }
        if (room.started && room.state && room.state.players[id]) {
          room.state.players[id].bot = true;
          room.state.players[id].input = { mx: 0, my: 0, bomb: false, ability: false, special: false };
        }
        room.slots[id] = null;
        if (!humans(room).length && !room.started) destroyRoom(room.code, 'empty');
        else { transferHost(room); cancelAutoStart(room); maybeAutoStart(room); broadcast(room, lobbyPayload(room)); }
        return sendJson(res, { ok: true });
      }
      if (url.pathname === '/api/room/chat' && req.method === 'POST') {
        const body = await readBody(req), room = getRoom(body), player = authPlayer(room, body);
        if (!player) return sendJson(res, { error: 'Sessão inválida.' }, 401);
        const kind = ['text', 'quick', 'emote', 'ping'].includes(body.kind) ? body.kind : 'text';
        const now = nowMs();
        const bucket = kind === 'text' ? 'chatTimes' : kind === 'ping' ? 'pingTimes' : 'quickTimes';
        const limit = kind === 'text' ? 8 : kind === 'ping' ? 12 : 10;
        player[bucket] = player[bucket].filter(t => now - t < 10000);
        if (player[bucket].length >= limit) return sendJson(res, { error: 'Calma aí: muitas mensagens seguidas.' }, 429);
        let text = '';
        if (kind === 'quick') {
          const idx = Math.floor(Number(body.phrase));
          if (!(idx >= 0 && idx < QUICK_PHRASES.length)) return sendJson(res, { error: 'Frase rápida inválida.' }, 400);
          text = QUICK_PHRASES[idx];
        } else if (kind === 'emote') {
          const idx = Math.floor(Number(body.emote));
          if (!(idx >= 0 && idx < EMOTES.length)) return sendJson(res, { error: 'Emote inválido.' }, 400);
          text = EMOTES[idx];
        } else if (kind === 'ping') {
          const x = clamp(Number(body.x) || 0, 0, Sim.W), y = clamp(Number(body.y) || 0, 0, Sim.H);
          text = '📍 ' + filterText(body.text || 'Olha aqui!', 40);
          player[bucket].push(now); touch(room);
          const entry = pushChat(room, { playerId: player.id, name: player.name, team: player.id < 3 ? 0 : 1, bot: false, kind, text, x, y });
          return sendJson(res, { ok: true, message: entry });
        } else {
          text = filterText(body.text, 160);
          if (!text) return sendJson(res, { error: 'Mensagem vazia.' }, 400);
        }
        player[bucket].push(now); touch(room);
        const entry = pushChat(room, { playerId: player.id, name: player.name, team: player.id < 3 ? 0 : 1, bot: false, kind, text });
        return sendJson(res, { ok: true, message: entry });
      }
      if (url.pathname === '/api/room/input' && req.method === 'POST') {
        if (!rateLimit(req, 'input', 2400, 60 * 1000)) return sendJson(res, { error: 'Muitos comandos.' }, 429);
        const body = await readBody(req), room = getRoom(body), player = authPlayer(room, body);
        if (!player) return sendJson(res, { error: 'Sessão inválida.' }, 401);
        if (!room.started || !room.state) return sendJson(res, { error: 'Partida não iniciada.' }, 409);
        const p = room.state.players[player.id];
        if (!p) return sendJson(res, { error: 'Jogador inválido.' }, 403);
        // Reconectar por input também devolve o controle ao humano.
        if (p.bot && player.connected) p.bot = false;
        const finite = v => Number.isFinite(Number(v)) ? Number(v) : 0;
        p.input.mx = clamp(finite(body.mx), -1, 1);
        p.input.my = clamp(finite(body.my), -1, 1);
        if (body.bomb === true) p.input.bomb = true;
        if (body.ability === true) p.input.ability = true;
        if (body.special === true) p.input.special = true;
        player.lastSeenAt = nowMs(); player.lastInputAt = nowMs();
        return sendJson(res, { ok: true });
      }
      if (url.pathname === '/api/room/events' && req.method === 'GET') {
        const room = rooms.get(String(url.searchParams.get('code') || '').trim().toUpperCase());
        const player = room && authPlayer(room, { playerId: url.searchParams.get('playerId'), token: url.searchParams.get('token') });
        if (!room || !player) return sendJson(res, { error: 'Sessão da sala inválida ou expirada.' }, 401);
        const previous = room.clients.get(String(player.id));
        if (previous) { try { previous.end(); } catch (e) {} }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive',
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
        });
        room.clients.set(String(player.id), res);
        player.connected = true; player.disconnectedAt = null; player.lastSeenAt = nowMs();
        player.lastInputAt = nowMs(); // reconexão: TTL conta a partir daqui, input já zerado abaixo
        touch(room);
        if (room.started && room.state && room.state.players[player.id]) {
          const p = room.state.players[player.id];
          p.bot = false; p.input = { mx: 0, my: 0, bomb: false, ability: false, special: false };
          if (p.alive) p.invuln = Math.max(p.invuln, 0.8);
        }
        res.write('data: ' + JSON.stringify(lobbyPayload(room)) + '\n\n');
        if (room.state) res.write('data: ' + JSON.stringify({ type: 'snap', snap: Sim.snapshot(room.state) }) + '\n\n');
        broadcast(room, lobbyPayload(room));
        const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { clearInterval(ping); } }, 20000);
        if (ping.unref) ping.unref();
        req.on('close', () => {
          clearInterval(ping);
          if (room.clients.get(String(player.id)) !== res) return;
          room.clients.delete(String(player.id));
          player.connected = false; player.disconnectedAt = nowMs(); player.ready = false;
          if (room.started && room.state && room.state.players[player.id]) {
            const p = room.state.players[player.id];
            p.bot = true; // substituição temporária até reconectar
            p.input = { mx: 0, my: 0, bomb: false, ability: false, special: false };
          }
          transferHost(room); cancelAutoStart(room); maybeAutoStart(room);
          broadcast(room, lobbyPayload(room));
          log('player_disconnected', { humans: humans(room).length, started: room.started });
        });
        return;
      }
      if (url.pathname.startsWith('/api/')) return sendJson(res, { error: 'Rota não encontrada.' }, 404);
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, { error: 'Método não permitido.' }, 405);
      const fileName = PUBLIC_FILES.get(url.pathname);
      if (!fileName) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
      fs.readFile(path.join(ROOT, fileName), (err, data) => {
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(fileName)] || 'application/octet-stream',
          'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'same-origin',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'self'",
        });
        res.end(req.method === 'HEAD' ? undefined : data);
      });
    } catch (e) {
      if (!res.headersSent) sendJson(res, { error: e.status ? e.message : 'Erro interno do servidor.' }, e.status || 500);
      else { try { res.end(); } catch (_) {} }
      if (!e.status) log('server_error', { path: url.pathname });
    }
  });
  server.on('close', () => clearInterval(cleanupTimer));
  return { server, rooms, cleanup, version: VERSION, quickPhrases: QUICK_PHRASES, emotes: EMOTES };
}

if (require.main === module) {
  const port = parseInt(process.env.PORT || process.argv[2] || '8077', 10);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createGameServer();
  server.listen(port, host, () => {
    console.log('Bomba na Várzea v' + VERSION + ' rodando em http://localhost:' + port);
    console.log('Na mesma rede Wi-Fi: http://<IP-desta-máquina>:' + port + '  ·  Sala: /?sala=CODIGO');
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
module.exports = { createGameServer, VERSION, QUICK_PHRASES, EMOTES, INPUT_TTL_MS };
