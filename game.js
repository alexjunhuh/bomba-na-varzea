'use strict';
/* Bomba na Várzea — cliente (render, input, áudio, UI). Simulação em sim.js. */
const Sim = window.BrasaSim;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = id => document.getElementById(id);
const TILE_PX = 64, OY = 56;
/* v0.2.4 — tela cheia na horizontal: em paisagem o canvas estica na largura
   (campo continua centrado e do mesmo tamanho; as laterais viram cenário). */
let VW = 1024, OX = (VW - Sim.W * TILE_PX) / 2;
/* v0.2.5 — câmera com zoom no celular deitado: o campo ocupa a largura da tela
   e a câmera segue o seu herói (estilo Brawl Stars). No PC e em pé fica igual. */
const cam = { z: 1, x: 512, y: 384, ready: false };
function camZoomTarget() {
  if (!document.body.classList.contains('wide-canvas') || !isCoarseTouch()) return 1;
  return Math.max(1, Math.min(1.3, VW / (Sim.W * TILE_PX)));
}
function updateCamera(snap) {
  const z = camZoomTarget();
  const me = snap && snap.players && snap.players[myId];
  let tx = VW / 2, ty = 384;
  if (z > 1 && me) { tx = OX + me.x * TILE_PX; ty = OY + me.y * TILE_PX; }
  const hw = VW / (2 * z), hh = 384 / z;
  const fx0 = OX, fx1 = OX + Sim.W * TILE_PX;
  tx = fx1 - fx0 <= 2 * hw ? (fx0 + fx1) / 2 : Math.max(fx0 + hw, Math.min(fx1 - hw, tx));
  ty = Math.max(hh, Math.min(768 - hh, ty));
  if (!cam.ready || Math.abs(cam.z - z) > 0.3) { cam.x = tx; cam.y = ty; cam.z = z; cam.ready = true; }
  else { cam.x += (tx - cam.x) * 0.15; cam.y += (ty - cam.y) * 0.15; cam.z += (z - cam.z) * 0.15; }
}
function applyCamera(c) {
  if (cam.z === 1 && cam.x === VW / 2 && cam.y === 384) return;
  c.translate(VW / 2, 384); c.scale(cam.z, cam.z); c.translate(-cam.x, -cam.y);
}
const settings = JSON.parse(localStorage.getItem('brasa-settings') || '{}');
settings.volume = settings.volume != null ? settings.volume : 70;
settings.shake = settings.shake !== false; settings.particles = settings.particles !== false;
settings.autoFullscreen = settings.autoFullscreen !== false; // ligado por padrão; opt-out persiste
function persistSettings() { localStorage.setItem('brasa-settings', JSON.stringify(settings)); }

let mode = 'menu'; // menu | local | tutorial | online
let state = null, myId = 0, selectedHero = 0, paused = false;
let particles = [], floaters = [], shake = 0, lastTs = 0, fps = 60, frameCount = 0, fpsTimer = 0;
let tutorialStep = 0, tutorialDone = false;
const keys = {};
const VERSION = '0.2.9';
const touchInput = { mx: 0, my: 0 };
/* Joystick flutuante (v0.2.3): nasce onde o dedo toca na metade esquerda. */
const joystick = { active: false, pointerId: null, pointerType: null, originX: 0, originY: 0, x: 0, y: 0, lastReset: null };
/* Fullscreen honesto (v0.2.3): só em gesto de entrada ou botão ⛶. */
const fsState = { enteredByGame: false, optOut: !settings.autoFullscreen, pending: false, exitingByGame: false, lastError: null, lastSource: null };
let online = null; // {code, playerId, token, host, es, snap, lobby, pending, lastSent}
const QUICK_PHRASES = ['Vem comigo!', 'Pega a brasa!', 'Entrega no fogão!', 'Cuidado com a bomba!', 'Ajuda aqui!', 'Boa!'];
const EMOTES = ['👍', '🔥', '😂', '😱', '❤️', '👏'];
let pingArmed = false;
let commPanelOpen = false, commHintShown = false;
let pings = [];
const mutedPlayers = new Set((JSON.parse(localStorage.getItem('brasa-muted-players') || '[]')).filter(k => typeof k === 'string'));
function muteKey(msg) { return (online ? online.code : '') + ':' + msg.playerId + ':' + String(msg.name || '').toLowerCase(); }
settings.chatMuted = !!settings.chatMuted;
const telemetryLog = [];

/* ---------- áudio sintetizado ---------- */
let audioCtx = null;
function beep(freq, dur, type, vol, slide) {
  if (settings.mute) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), audioCtx.currentTime + dur);
    g.gain.value = (vol || 0.15) * (settings.volume / 100);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* sem áudio */ }
}
function noiseBurst(dur, vol) {
  if (settings.mute) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const len = audioCtx.sampleRate * dur, buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = audioCtx.createBufferSource(); src.buffer = buf;
    const g = audioCtx.createGain(); g.gain.value = vol * (settings.volume / 100);
    const f = audioCtx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    src.connect(f).connect(g).connect(audioCtx.destination); src.start();
  } catch (e) { /* sem áudio */ }
}
const SFX = {
  plant: () => beep(220, 0.12, 'triangle', 0.12, -80),
  explode: () => { noiseBurst(0.45, 0.5); beep(90, 0.4, 'sine', 0.35, -50); },
  crate: () => noiseBurst(0.15, 0.2),
  pickEmber: () => beep(880, 0.12, 'sine', 0.14, 440),
  deliver: () => { beep(659, 0.14, 'triangle', 0.2); setTimeout(() => beep(988, 0.22, 'triangle', 0.2), 110); },
  hurt: () => beep(300, 0.16, 'square', 0.1, -160),
  ko: () => beep(520, 0.35, 'sawtooth', 0.12, -380),
  powerup: () => beep(1046, 0.18, 'triangle', 0.16, 520),
  special: () => { beep(523, 0.15, 'triangle', 0.18); setTimeout(() => beep(784, 0.2, 'triangle', 0.18), 100); },
  start: () => beep(784, 0.25, 'triangle', 0.2),
  finish: () => { beep(659, 0.2, 'triangle', 0.2); setTimeout(() => beep(880, 0.35, 'triangle', 0.2), 160); },
};

/* ---------- telas ---------- */
const screens = ['menu', 'hero', 'online', 'settings', 'result', 'pause'];
function show(name) {
  resetJoystick('screen'); // troca de tela nunca deixa o personagem andando sozinho
  pingArmed = false; // ping armado nunca atravessa troca de tela/fim de partida
  const commBtn = $('btnComm'); if (commBtn) commBtn.classList.remove('armed');
  if (name === 'menu') exitGameFullscreen(); // voltar ao menu sai do fullscreen que o jogo pediu
  if (name === 'result') unlockOrientation(); // resultado/revanche mantém fullscreen, sem travar a rotação
  if (name === 'online') refreshShareButtons();
  for (const s of screens) $('screen-' + s).classList.toggle('hidden', s !== name);
  const inGame = !name;
  document.body.classList.toggle('in-match', inGame); // touch-action:none só na partida
  $('hud').classList.toggle('hidden', !inGame);
  const commAvailable = inGame && mode === 'online' && !!online;
  $('btnComm').classList.toggle('hidden', !commAvailable);
  if (!commAvailable) setCommPanel(false);
  $('quickBar').classList.toggle('hidden', !(commAvailable && commPanelOpen));
  if (commAvailable && !commHintShown) { commHintShown = true; setTimeout(() => toast('💬 frases, ping e silenciar chat', 2600), 600); }
  updateTouchVisibility();
  updateFullscreenButtons();
}
function updateTouchVisibility() {
  const want = (mode === 'local' || mode === 'tutorial' || mode === 'online') && !$('hud').classList.contains('hidden') &&
    (settings.forceTouch || 'ontouchstart' in window || navigator.maxTouchPoints > 0);
  $('touch').classList.toggle('hidden', !want);
}
function toast(msg, ms) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms || 2200);
}
function banner(msg, ms) {
  const b = $('banner'); b.textContent = msg; b.classList.remove('hidden');
  clearTimeout(b._h); b._h = setTimeout(() => b.classList.add('hidden'), ms || 1200);
}

/* ---------- cartas de herói ---------- */
function buildHeroCards() {
  const wrap = $('heroCards'); wrap.innerHTML = '';
  Sim.HEROES.forEach((h, i) => {
    const card = document.createElement('div');
    card.className = 'herocard' + (i === selectedHero ? ' selected' : '');
    card.innerHTML = `<canvas width="340" height="200"></canvas><h3 style="color:${h.dark}">${h.name}</h3>
      <div class="role">${h.role}</div>
      <p><strong>✦ ${h.ability}:</strong> ${h.abilityDesc}</p>
      <p><strong>★ ${h.special}:</strong> ${h.specialDesc}</p>
      <div class="stat">❤ ${h.hp} &nbsp; 🏃 ${h.speed.toFixed(1)} &nbsp; 💣 alcance ${h.bombRange}</div>`;
    card.onclick = () => { selectedHero = i; buildHeroCards(); beep(700, 0.08, 'triangle', 0.1); };
    wrap.appendChild(card);
    const c = card.querySelector('canvas').getContext('2d');
    c.fillStyle = '#ffe9c9'; c.fillRect(0, 0, 340, 200);
    drawHero(c, { heroIdx: i, x: 0, y: 0, facing: 0.4, alive: true, carrying: 0, team: 0, name: '', bot: false, hp: h.hp, maxHp: h.hp }, 170, 118, 2.1, 0);
  });
}

/* ---------- partida local / tutorial ---------- */
function startLocal(tutorial) {
  mode = tutorial ? 'tutorial' : 'local'; myId = 0; paused = false;
  const others = [0, 1, 2, 3].filter(i => i !== selectedHero);
  state = Sim.createMatch({
    heroes: [selectedHero, others[0], others[1], others[1], others[0], selectedHero],
    names: ['Você', 'Bot Zé', 'Bot Lia', 'Bot Rafa', 'Bot Bia', 'Bot Tom'],
    bots: [false, true, true, true, true, true],
    duration: tutorial ? 180 : 150, countdown: tutorial ? 0.5 : 3, tutorial,
  });
  particles = []; floaters = []; tutorialStep = 0; tutorialDone = false;
  show(null);
  if (isFullscreen()) tryLockLandscape(); // partida começou: agora pode travar paisagem
  if (tutorial) toast('Tutorial: use WASD ou o joystick para andar!', 4000);
}
function endToResult(snap) {
  pingArmed = false; // fim de partida desarma o ping (show('result') também limpa)
  const me = snap.players[myId];
  const won = snap.winner === me.team, draw = snap.winner === -1;
  $('resultTitle').textContent = draw ? 'Empate!' : won ? '🎉 Vitória!' : 'Derrota';
  $('resultScore').textContent = `Brasas entregues: ${snap.score[0]} × ${snap.score[1]}`;
  let html = '<tr><th>Jogador</th><th>Herói</th><th>🔥</th><th>KO</th><th>Quedas</th><th>Caixotes</th></tr>';
  for (const p of snap.players) {
    html += `<tr${p.id === myId ? ' style="font-weight:900"' : ''}><td>${p.team === 0 ? '🟠' : '🟢'} ${escapeHtml(p.name)}${p.bot ? ' 🤖' : ''}</td><td>${Sim.HEROES[p.heroIdx].name}</td><td>${p.stats.delivered}</td><td>${p.stats.kos}</td><td>${p.stats.falls}</td><td>${p.stats.crates}</td></tr>`;
  }
  $('resultTable').innerHTML = html;
  telemetryLog.push({ at: new Date().toISOString(), mode, score: snap.score, winner: snap.winner, fps: Math.round(fps) });
  show('result');
}
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- input ---------- */
function readInput() {
  let mx = touchInput.mx, my = touchInput.my;
  if (keys['arrowleft'] || keys['a']) mx -= 1;
  if (keys['arrowright'] || keys['d']) mx += 1;
  if (keys['arrowup'] || keys['w']) my -= 1;
  if (keys['arrowdown'] || keys['s']) my += 1;
  return { mx, my };
}
window.addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const k = e.key.toLowerCase(); keys[k] = true;
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
  if (!state && !online) return;
  if (k === ' ' || k === 'j') queueAction('bomb');
  if (k === 'shift' || k === 'q' || k === 'k') queueAction('ability');
  if (k === 'e' || k === 'r' || k === 'l') queueAction('special');
  if (mode === 'online' && /^[1-6]$/.test(k)) sendChat('quick', { phrase: Number(k) - 1 });
  if (mode === 'online' && k === 'g') sendPingAtMe();
  if (mode === 'online' && k === 'm') toggleChatMute();
  if (k === 'escape' || k === 'p') togglePause();
});
window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('mousedown', e => {
  if (pingArmed && mode === 'online' && online && inMatch()) { sendPingFromEvent(e); return; }
  if (pingArmed) disarmPing(); // ping de sala antiga não vaza p/ jogo local: clique segue normal
  if (e.button === 0) queueAction('bomb'); if (e.button === 2) queueAction('ability');
});
/* toque com ping armado é tratado no pointerdown do #app (precedência sobre o joystick) */
canvas.addEventListener('contextmenu', e => e.preventDefault());
function queueAction(a) {
  if (mode === 'online' && online) { online.pending[a] = true; return; }
  if (state && state.players[myId]) state.players[myId].input[a] = true;
}
function togglePause() {
  // Online não pausa e NÃO reseta o joystick: o dedo continua mandando.
  if (mode === 'online') { toast('Online não pausa — a partida continua!'); return; }
  resetJoystick('pause');
  if (!state) return;
  paused = !paused;
  if (paused) show('pause'); else show(null);
}
/* ---------- joystick flutuante (v0.2.3) ----------
   Nasce exatamente onde o dedo toca na metade esquerda da área de jogo
   (padrão Brawl Stars), com base fantasma em repouso para descoberta.
   Origem fixa durante o arrasto; segundo dedo não rouba nem recentra;
   botões da direita são independentes (mover + bomba ao mesmo tempo).
   Mouse fica fora do joystick: no PC, clique no canvas planta bomba. */
const JOY_DEADZONE = 8;      // px sem movimento
const JOY_FULL = 38;         // px para velocidade cheia
const JOY_KNOB_MAX = 48;     // raio visual máximo do knob
const JOY_ZONE_W = 0.48;     // metade esquerda (~48vw)
const JOY_TOP_EXCLUDE = 64;  // faixa superior do HUD (placar, 💬, pausa)
const JOY_EDGE_EXCLUDE = 10; // margem p/ gesto de voltar do sistema
function inMatch() {
  return (mode === 'local' || mode === 'tutorial' || mode === 'online') &&
    !$('hud').classList.contains('hidden') && !paused;
}
function setKnob(dx, dy) {
  $('joyKnob').style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
}
function resetJoystick(reason) {
  joystick.active = false; joystick.pointerId = null; joystick.pointerType = null;
  joystick.lastReset = reason || null;
  touchInput.mx = 0; touchInput.my = 0;
  const joy = $('joy');
  if (joy) {
    joy.classList.add('ghost'); joy.classList.remove('active');
    joy.style.left = ''; joy.style.top = ''; joy.style.bottom = '';
  }
  if ($('joyKnob')) setKnob(0, 0);
}
function resetAllInput(reason) {
  resetJoystick(reason);
  for (const k in keys) keys[k] = false;
}
function isInteractiveTarget(e) {
  return !!(e.target && e.target.closest &&
    e.target.closest('button,input,select,textarea,a,#quickBar,#touchBtns,.screen'));
}
function joyBirthAllowed(e) {
  if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return false; // mouse nunca
  if (joystick.active) return false; // um pointerId por vez; segundo dedo não rouba
  if (!inMatch() || $('touch').classList.contains('hidden')) return false;
  if (isInteractiveTarget(e)) return false; // 💣/✦/★, 💬, pausa, quickBar/chat
  const w = window.innerWidth, h = window.innerHeight;
  if (e.clientX < JOY_EDGE_EXCLUDE || e.clientX > w * JOY_ZONE_W) return false;
  if (e.clientY < JOY_TOP_EXCLUDE || e.clientY > h - JOY_EDGE_EXCLUDE) return false;
  return true;
}
function joyBirth(e) {
  joystick.active = true; joystick.pointerId = e.pointerId; joystick.pointerType = e.pointerType;
  joystick.originX = e.clientX; joystick.originY = e.clientY; // origem lógica = ponto do toque
  joystick.x = e.clientX; joystick.y = e.clientY;
  touchInput.mx = 0; touchInput.my = 0; // vetor inicial zero, sem salto
  const joy = $('joy'), size = joy.offsetWidth || 112, half = size / 2;
  // Centro visual SEMPRE no dedo (knob nasce sob o polegar), mesmo perto
  // das bordas: a base pode transbordar parcialmente p/ fora da tela.
  // Origem lógica = origem visual, sem deslocamento escondido.
  joy.style.left = (e.clientX - half) + 'px';
  joy.style.top = (e.clientY - half) + 'px';
  joy.style.bottom = 'auto';
  joy.classList.remove('ghost'); joy.classList.add('active');
  setKnob(0, 0);
  if (commPanelOpen) setCommPanel(false);
  try { $('app').setPointerCapture(e.pointerId); } catch (_) { /* evento sintético/sem captura */ }
}
function joyMove(e) {
  if (!joystick.active || e.pointerId !== joystick.pointerId) return;
  joystick.x = e.clientX; joystick.y = e.clientY;
  const dx = e.clientX - joystick.originX, dy = e.clientY - joystick.originY;
  const len = Math.hypot(dx, dy);
  if (len > 0) { const k = Math.min(len, JOY_KNOB_MAX); setKnob(dx / len * k, dy / len * k); }
  else setKnob(0, 0);
  if (len <= JOY_DEADZONE) { touchInput.mx = 0; touchInput.my = 0; return; }
  const t = Math.min(1, (len - JOY_DEADZONE) / (JOY_FULL - JOY_DEADZONE));
  const mag = Math.pow(t, 1.2); // resposta analógica com curva suave, direção livre 360°
  touchInput.mx = dx / len * mag; touchInput.my = dy / len * mag;
}
$('app').addEventListener('pointerdown', e => {
  // Ping armado tem precedência SÓ dentro da arena, em partida online:
  // toque no mapa manda o ping e NÃO nasce joystick. Fora do mapa, desarma
  // com aviso e o mesmo toque pode nascer joystick na zona esquerda.
  if (pingArmed && e.pointerType !== 'mouse' && !isInteractiveTarget(e)) {
    if (mode !== 'online' || !online || !inMatch()) {
      disarmPing(); // ping de sala antiga nunca é enviado em jogo local/fora de partida
    } else {
      const pt = arenaPointFromEvent(e);
      if (pt.inside) { e.preventDefault(); sendPingAt(pt.x, pt.y); return; }
      disarmPing('Ping cancelado: toque fora do mapa.');
    }
  }
  if (!joyBirthAllowed(e)) return;
  e.preventDefault();
  joyBirth(e);
});
window.addEventListener('pointermove', e => {
  if (joystick.active && e.pointerId === joystick.pointerId) { e.preventDefault(); joyMove(e); }
}, { passive: false });
const joyEnd = e => { if (joystick.active && e.pointerId === joystick.pointerId) resetJoystick(e.type); };
window.addEventListener('pointerup', joyEnd);
window.addEventListener('pointercancel', joyEnd);
window.addEventListener('lostpointercapture', joyEnd);
/* Aba oculta/janela sem foco em partida online: além de zerar o input
   local, avisa o servidor na hora (sendBeacon/fetch keepalive) p/ o
   personagem não seguir andando com o último vetor. O servidor também
   tem TTL de input como rede de segurança. */
function onInputInterrupted(reason) {
  resetAllInput(reason);
  sendZeroOnlineInput();
}
window.addEventListener('blur', () => onInputInterrupted('blur'));
window.addEventListener('pagehide', () => onInputInterrupted('pagehide'));
document.addEventListener('visibilitychange', () => { if (document.hidden) onInputInterrupted('hidden'); });
(function () {
  const bind = (id, a) => $(id).addEventListener('pointerdown', e => { e.preventDefault(); queueAction(a); });
  bind('tBomb', 'bomb'); bind('tAbility', 'ability'); bind('tSpecial', 'special');
})();

/* ---------- fullscreen honesto (v0.2.3) ----------
   Rotação não é gesto: fullscreen é pedido sincronamente nos gestos de
   entrada (Entrar na arena / Começar partida / Estou pronto / Jogar de
   novo) ou pelo botão "⛶ Tela cheia". Só em aparelho touch
   (pointer coarse), nunca no PC. Saída manual = opt-out PERSISTENTE
   (settings.autoFullscreen=false): gestos de entrada não pedem mais até
   tocar no botão ⛶ ou religar em Configurações. Lock de paisagem só com
   a partida começada (nunca no lobby/ready). iOS Safari (iPhone) não tem
   fullscreen de elemento: sem erro e sem botão morto — fica o layout
   100dvh/visualViewport/safe-area. */
const FS_EXPLICIT_SOURCES = new Set(['button', 'pause-button']); // toque direto no ⛶ religa o auto
function setAutoFullscreen(enabled) {
  settings.autoFullscreen = !!enabled;
  fsState.optOut = !settings.autoFullscreen;
  persistSettings();
  const toggle = $('setAutoFullscreen');
  if (toggle) toggle.checked = settings.autoFullscreen;
}
function isCoarseTouch() {
  try {
    if (window.matchMedia && matchMedia('(pointer: coarse)').matches) return true;
    if (navigator.maxTouchPoints > 0 && window.matchMedia && matchMedia('(hover: none)').matches) return true;
  } catch (_) { /* sem matchMedia */ }
  return false;
}
function fullscreenSupported() {
  const app = $('app');
  return !!(document.fullscreenEnabled && app && typeof app.requestFullscreen === 'function');
}
function isFullscreen() { return !!document.fullscreenElement; }
function isLandscape() { return window.innerWidth >= window.innerHeight; }
/* Partida começada de verdade (contagem ou jogando), incluindo pausa
   local — lobby/ready, resultado e menu não travam a rotação. */
function matchStartedForLock() {
  if (mode === 'local' || mode === 'tutorial') return !!state && state.phase !== 'finished';
  if (mode === 'online') return !!(online && online.snap && online.snap.phase !== 'finished');
  return false;
}
function tryLockLandscape() {
  if (!matchStartedForLock()) return;
  try {
    if (isLandscape() && screen.orientation && typeof screen.orientation.lock === 'function') {
      const p = screen.orientation.lock('landscape');
      if (p && p.catch) p.catch(() => {});
    }
  } catch (_) { /* lock é bônus, nunca erro */ }
}
function unlockOrientation() {
  try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (_) {}
}
function updateFullscreenButtons() {
  const supported = fullscreenSupported() && isCoarseTouch() && !isFullscreen();
  const hudBtn = $('btnFullscreen'), pauseBtn = $('btnPauseFullscreen'), pauseExitBtn = $('btnPauseExitFullscreen');
  if (hudBtn) hudBtn.classList.toggle('hidden', !(supported && inMatch()));
  if (pauseBtn) pauseBtn.classList.toggle('hidden', !(supported && paused));
  if (pauseExitBtn) pauseExitBtn.classList.toggle('hidden', !(paused && isFullscreen()));
}
function requestGameFullscreen(source) {
  fsState.lastSource = source || null;
  if (fsState.pending) return false; // guarda: um pedido por vez, sem concorrência
  if (!isCoarseTouch()) { updateFullscreenButtons(); return false; } // nunca no PC
  const explicit = FS_EXPLICIT_SOURCES.has(source);
  if (!explicit && !settings.autoFullscreen) { updateFullscreenButtons(); return false; } // opt-out: auto desligado
  if (isFullscreen()) {
    if (explicit) setAutoFullscreen(true);
    tryLockLandscape(); updateFullscreenButtons(); return true;
  }
  if (!fullscreenSupported()) { updateFullscreenButtons(); return false; } // iOS: fallback silencioso
  if (explicit) setAutoFullscreen(true); // tocar no ⛶ religa o automático
  fsState.pending = true;
  const app = $('app'); // fullscreen de #app, nunca do canvas
  const onOk = () => {
    fsState.pending = false; fsState.enteredByGame = true; fsState.lastError = null;
    tryLockLandscape(); updateFullscreenButtons();
  };
  const onFail = err => {
    fsState.pending = false;
    fsState.lastError = String((err && err.name) || err || 'erro');
    updateFullscreenButtons(); // botão ⛶ continua disponível, sem spam de retry
  };
  const attempt = withOptions => withOptions ? app.requestFullscreen({ navigationUI: 'hide' }) : app.requestFullscreen();
  let result;
  try { result = attempt(true); }
  catch (err) {
    if (err && err.name === 'TypeError') { // navegador que não aceita opções
      try { result = attempt(false); } catch (err2) { onFail(err2); return false; }
    } else { onFail(err); return false; }
  }
  if (result && typeof result.then === 'function') {
    result.then(onOk, err => {
      if (err && err.name === 'TypeError') {
        let retry;
        try { retry = attempt(false); } catch (err2) { onFail(err2); return; }
        if (retry && typeof retry.then === 'function') retry.then(onOk, onFail); else onOk();
      } else onFail(err);
    });
  } else if (isFullscreen()) onOk();
  else setTimeout(() => { // retorno undefined: confirmação vem do fullscreenchange
    if (fsState.pending && !isFullscreen()) { fsState.pending = false; updateFullscreenButtons(); }
  }, 800);
  updateFullscreenButtons();
  return true;
}
function exitGameFullscreen(opts) {
  const options = opts || {};
  if (options.optOut) setAutoFullscreen(false); // saída manual pela pausa desliga o auto (persistente)
  unlockOrientation();
  // Menu: só sai do fullscreen que o jogo pediu. Pausa (force): sai de qualquer um.
  if ((fsState.enteredByGame || options.force) && isFullscreen() && typeof document.exitFullscreen === 'function') {
    fsState.exitingByGame = true;
    try {
      const p = document.exitFullscreen();
      if (p && p.catch) p.catch(() => { fsState.exitingByGame = false; fsState.enteredByGame = true; updateFullscreenButtons(); });
    } catch (_) { fsState.exitingByGame = false; }
  }
  fsState.enteredByGame = false;
  updateFullscreenButtons();
}
document.addEventListener('fullscreenchange', () => {
  resetJoystick('fullscreenchange');
  if (isFullscreen()) {
    if (fsState.pending || fsState.enteredByGame) { fsState.enteredByGame = true; fsState.pending = false; }
    fsState.optOut = !settings.autoFullscreen; // entrar pelo navegador não religa o auto sozinho
    tryLockLandscape();
  } else {
    unlockOrientation();
    if (fsState.enteredByGame && !fsState.exitingByGame) setAutoFullscreen(false); // saída manual: opt-out persistente
    fsState.enteredByGame = false; fsState.pending = false; fsState.exitingByGame = false;
  }
  updateFullscreenButtons();
});
$('btnFullscreen').onclick = () => requestGameFullscreen('button');
$('btnPauseFullscreen').onclick = () => requestGameFullscreen('pause-button');
$('btnPauseExitFullscreen').onclick = () => exitGameFullscreen({ optOut: true, force: true });
/* Rotação: tenta só com ativação do usuário; senão destaca o botão ⛶
   uma vez por transição (sem loop/spam). Debounce p/ resize/visualViewport. */
let lastOrientationLandscape = isLandscape(), viewportTimer = null;
function syncViewportHeight() {
  const h = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  document.documentElement.style.setProperty('--app-h', Math.round(h) + 'px');
}
function fitCanvasToScreen() {
  const app = $('app');
  const w = (app && app.clientWidth) || window.innerWidth, h = (app && app.clientHeight) || window.innerHeight;
  const wide = isLandscape() && h > 0 && w / h > 4 / 3 + 0.02;
  const target = wide ? Math.max(1024, Math.min(2600, Math.round(768 * w / h))) : 1024;
  document.body.classList.toggle('wide-canvas', wide);
  if (canvas.width !== target) { canvas.width = target; VW = target; OX = (VW - Sim.W * TILE_PX) / 2; }
}
function onViewportSettled() {
  syncViewportHeight();
  fitCanvasToScreen();
  const land = isLandscape();
  if (land !== lastOrientationLandscape) {
    const wasLandscape = lastOrientationLandscape;
    lastOrientationLandscape = land;
    resetJoystick('rotation');
    if (land && !wasLandscape && inMatch() && isCoarseTouch() && fullscreenSupported() &&
        !isFullscreen() && !fsState.optOut) {
      if (navigator.userActivation && navigator.userActivation.isActive) {
        requestGameFullscreen('rotation');
      } else {
        const btn = $('btnFullscreen');
        btn.classList.remove('hidden', 'pulse'); void btn.offsetWidth; btn.classList.add('pulse');
        setTimeout(() => btn.classList.remove('pulse'), 3200);
      }
    }
    if (land && isFullscreen() && inMatch()) tryLockLandscape();
  }
  updateFullscreenButtons();
}
function scheduleViewportCheck() { clearTimeout(viewportTimer); viewportTimer = setTimeout(onViewportSettled, 200); }
window.addEventListener('orientationchange', () => { resetJoystick('orientationchange'); scheduleViewportCheck(); });
window.addEventListener('resize', scheduleViewportCheck);
if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleViewportCheck);
syncViewportHeight();
fitCanvasToScreen();
document.addEventListener('fullscreenchange', scheduleViewportCheck);

/* ---------- online compartilhável (link/WhatsApp + chat) ---------- */
async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}
let inviteTeamFromUrl = null; // time de quem convidou, vindo do link &time=
function myLobbyTeam() {
  return online && online.lobby && online.lobby.players[online.playerId]
    ? online.lobby.players[online.playerId].team : null;
}
function inviteUrl(code, team) {
  const url = new URL(location.href);
  url.search = ''; url.hash = ''; url.searchParams.set('sala', code);
  const t = team != null ? team : myLobbyTeam();
  if (t === 0 || t === 1) url.searchParams.set('time', String(t));
  return url.toString();
}
function chosenTeamPref() {
  const v = $('onlineTeam') ? $('onlineTeam').value : 'junto';
  if (v === '0' || v === '1') return Number(v);
  if (inviteTeamFromUrl == null) return null; // servidor cai junto do anfitrião
  return v === 'contra' ? 1 - inviteTeamFromUrl : inviteTeamFromUrl;
}
function saveOnlineSession() {
  if (!online) return;
  localStorage.setItem('brasa-online-session', JSON.stringify({
    code: online.code, playerId: online.playerId, token: online.token,
    name: $('onlineName').value || 'Jogador', hero: selectedHero, savedAt: Date.now(),
  }));
  localStorage.setItem('brasa-online-profile', JSON.stringify({ name: $('onlineName').value || 'Jogador', hero: selectedHero }));
  updateContinueRoomButton();
}
function savedSession() {
  try { return JSON.parse(localStorage.getItem('brasa-online-session') || 'null'); } catch (e) { return null; }
}
function clearOnlineSession() {
  localStorage.removeItem('brasa-online-session');
  updateContinueRoomButton();
}
function updateContinueRoomButton() {
  const session = savedSession();
  const btn = $('btnContinueRoom');
  if (!btn) return;
  btn.classList.toggle('hidden', !session);
  if (session) btn.textContent = '↩ Continuar na sala ' + session.code;
}
function setOnlineStatus(msg) { $('onlineStatus').textContent = msg || ''; }
async function createRoom() {
  try {
    selectedHero = +$('onlineHero').value;
    const res = await api('/api/room/create', { name: $('onlineName').value || 'Jogador', hero: selectedHero });
    joinRoomUI(res);
    setOnlineStatus('Sala criada! Compartilhe o link no WhatsApp. Você pode começar com bots ou esperar os amigos.');
  } catch (e) { setOnlineStatus('Não consegui criar a sala: ' + e.message + ' (o servidor está rodando? Veja o README.)'); }
}
async function joinRoom() {
  const code = $('roomCode').value.trim().toUpperCase();
  try {
    if (!code) { setOnlineStatus('Digite o código ou abra o link do convite.'); return; }
    selectedHero = +$('onlineHero').value;
    const res = await api('/api/room/join', { code, name: $('onlineName').value || 'Jogador', hero: selectedHero, teamPref: chosenTeamPref(), inviteTeam: inviteTeamFromUrl });
    joinRoomUI(res);
    setOnlineStatus(res.teamFallback
      ? 'O time que você escolheu estava cheio — você entrou no outro time. Marque “Estou pronto”!'
      : 'Você entrou no time ' + (res.team === 1 ? '🟢 Verde' : '🟠 Laranja') + '! Marque “Estou pronto” ou aguarde o anfitrião começar.');
  } catch (e) {
    // Convite de sala que não existe mais (servidor reiniciou ou a sala fechou): sai do modo convite e oferece sala nova
    if (/encontrad/i.test(e.message || '') && document.body.classList.contains('invite-mode')) { sairDoConvite('A sala ' + code + ' já fechou (o convite expirou). Crie uma sala nova aqui e mande o link de novo para os amigos.'); return; }
    setOnlineStatus('Não consegui entrar: ' + e.message);
  }
}
function sairDoConvite(msg) {
  document.body.classList.remove('invite-mode');
  $('inviteBanner').classList.add('hidden');
  $('btnJoinRoom').textContent = 'Entrar na sala';
  $('roomCode').value = '';
  inviteTeamFromUrl = null;
  try { const u = new URL(location.href); u.searchParams.delete('sala'); u.searchParams.delete('room'); u.searchParams.delete('time'); history.replaceState(null, '', u.pathname + u.search + u.hash); } catch (e) {}
  setOnlineStatus(msg || '');
}
async function reconnectRoom(session) {
  const res = await api('/api/room/reconnect', { code: session.code, playerId: session.playerId, token: session.token });
  $('onlineName').value = session.name || $('onlineName').value;
  selectedHero = session.hero != null ? session.hero : selectedHero;
  $('onlineHero').value = String(selectedHero);
  joinRoomUI(res);
  setOnlineStatus(res.started ? 'Reconectado à partida!' : 'Reconectado à sala!');
  return res;
}
function joinRoomUI(res) {
  if (online && online.es) online.es.close();
  online = {
    code: res.code, playerId: res.playerId, token: res.token, host: !!res.host,
    snap: null, lobby: res.lobby || null, pending: {}, lastSent: 0, es: null,
  };
  myId = res.playerId;
  selectedHero = res.lobby && res.lobby.players[res.playerId] ? res.lobby.players[res.playerId].hero : selectedHero;
  $('onlineHero').value = String(selectedHero);
  $('roomCode').value = res.code;
  $('roomCodeShow').textContent = res.code;
  $('inviteLink').value = inviteUrl(res.code);
  $('roomInfo').classList.remove('hidden');
  $('joinActions').classList.add('hidden');
  document.body.classList.add('in-room');
  history.replaceState(null, '', inviteUrl(res.code));
  saveOnlineSession();
  if (res.lobby) renderLobby(res.lobby);
  connectEvents();
  show('online');
}
function connectEvents() {
  if (!online) return;
  if (online.es) online.es.close();
  const es = new EventSource(`/api/room/events?code=${encodeURIComponent(online.code)}&playerId=${online.playerId}&token=${encodeURIComponent(online.token)}`);
  online.es = es;
  es.onopen = () => { if (mode === 'online') toast('Conectado à sala ✅', 1600); };
  es.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'lobby') {
      online.lobby = msg;
      online.host = msg.hostId === online.playerId;
      renderLobby(msg);
    } else if (msg.type === 'chat') {
      receiveChat(msg.message);
    } else if (msg.type === 'snap') {
      const first = !online.snap || mode !== 'online';
      online.snap = msg.snap;
      if (first && msg.snap.phase !== 'finished') { mode = 'online'; show(null); if (isFullscreen()) tryLockLandscape(); banner(msg.snap.phase === 'countdown' ? 'PREPARA!' : 'VALENDO!', 900); }
      handleEvents(msg.snap.events || []);
      if (msg.snap.phase === 'finished' && mode === 'online') { mode = 'menu'; endToResult(msg.snap); }
    }
  };
  es.onerror = () => {
    if (online) setOnlineStatus('Conexão caiu. Tentando reconectar automaticamente…');
    if (mode === 'online') toast('Conexão caiu. Reconectando…', 2600);
  };
}
function renderLobby(lobby) {
  if (!lobby) return;
  $('roomCodeShow').textContent = lobby.code;
  $('inviteLink').value = inviteUrl(lobby.code);
  const teamHtml = team => {
    const slots = lobby.players.filter(p => p.team === team).map(p => {
      const status = p.bot ? '🤖 bot completa' : !p.connected ? '🔌 reconectando' : p.ready ? '✅ pronto' : '⏳ aguardando';
      const host = p.host ? ' · anfitrião' : '';
      return `<div class="slot${p.id === myId ? ' me' : ''}"><span>${team === 0 ? '🟠' : '🟢'} <strong>${escapeHtml(p.name)}</strong>${p.id === myId ? ' (você)' : ''}</span><span class="meta">${Sim.HEROES[p.hero].name}<br>${status}${host}</span></div>`;
    }).join('');
    return `<div class="teamCol team${team}"><h3>${team === 0 ? '🟠 Time Laranja' : '🟢 Time Verde'}</h3>${slots}</div>`;
  };
  $('roomPlayers').innerHTML = teamHtml(0) + teamHtml(1);
  const me = lobby.players[myId];
  if (me && !me.bot) {
    $('btnReady').textContent = me.ready ? '⏳ Cancelar pronto' : '✅ Estou pronto';
    if (document.activeElement !== $('onlineHero')) $('onlineHero').value = String(me.hero);
  }
  $('btnStartOnline').classList.toggle('hidden', !(online && online.host && !lobby.started));
  if (lobby.autoStartAt) setOnlineStatus('Todos prontos! A partida começa em instantes…');
  else if (!lobby.started && online) {
    const humans = lobby.players.filter(p => !p.bot).length;
    setOnlineStatus(humans < 6
      ? `Sala ${lobby.code}: ${humans}/6 humanos. Compartilhe o link ou comece com bots.`
      : 'Sala cheia com 6 humanos! Marquem pronto para começar.');
  }
  if (Array.isArray(lobby.chat)) renderChatHistory(lobby.chat);
}
async function updateOnlineProfile(patch) {
  if (!online) return;
  try {
    const res = await api('/api/room/profile', Object.assign({ code: online.code, playerId: online.playerId, token: online.token }, patch || {}));
    if (res.lobby) { online.lobby = res.lobby; renderLobby(res.lobby); }
    saveOnlineSession();
  } catch (e) { setOnlineStatus(e.message); }
}
async function toggleReady() {
  if (!online || !online.lobby) return;
  const me = online.lobby.players[myId];
  await updateOnlineProfile({ name: $('onlineName').value, hero: +$('onlineHero').value, ready: !(me && me.ready) });
}
async function startOnline() {
  if (!online) return;
  try { await api('/api/room/start', { code: online.code, playerId: online.playerId, token: online.token }); }
  catch (e) { setOnlineStatus(e.message); }
}
async function leaveRoom() {
  if (!online) { show('menu'); return; }
  const current = online;
  try { await api('/api/room/leave', { code: current.code, playerId: current.playerId, token: current.token }); } catch (e) {}
  if (current.es) current.es.close();
  online = null; mode = 'menu'; state = null;
  clearOnlineSession();
  $('roomInfo').classList.add('hidden');
  $('joinActions').classList.remove('hidden');
  document.body.classList.remove('in-room');
  if (document.body.classList.contains('invite-mode')) sairDoConvite('');
  history.replaceState(null, '', location.pathname);
  show('menu');
}
function shareText(includeUrl) {
  const base = `💣⚽ Vem jogar Bomba na Várzea comigo! Sala ${online.code} — entra pelo link e já cai na mesma sala:`;
  return includeUrl ? `${base} ${inviteUrl(online.code)}` : base;
}
function refreshShareButtons() {
  $('btnShareNative').classList.toggle('hidden', !navigator.share);
}
function shareWhatsApp() {
  if (!online) return;
  const text = shareText(true);
  const win = window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
  if (!win) copyText(text, 'Abertura bloqueada: convite copiado! Cole no WhatsApp.');
}
async function shareNative() {
  if (!online || !navigator.share) return;
  try { await navigator.share({ title: 'Bomba na Várzea', text: shareText(false), url: inviteUrl(online.code) }); }
  catch (e) { if (!e || e.name !== 'AbortError') toast('Não consegui abrir os outros apps. Use Copiar link.', 2600); }
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || 'Copiado!'); }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(okMsg || 'Copiado!'); }
    catch (_) { prompt('Copie aqui:', text); }
    ta.remove();
  }
}

/* chat, frases rápidas, emotes e ping */
function chatVisible(msg) {
  return !settings.chatMuted && !mutedPlayers.has(muteKey(msg));
}
function chatHtml(msg, withMute) {
  const bot = msg.bot ? ' 🤖' : '';
  const mute = withMute && msg.playerId !== myId && !msg.bot
    ? `<button class="muteOne" data-mute-player="${msg.playerId}" data-mute-name="${escapeHtml(msg.name)}" title="Silenciar este jogador">silenciar</button>` : '';
  return `<span class="who">${msg.team === 0 ? '🟠' : '🟢'} ${escapeHtml(msg.name)}${bot}:</span> ${escapeHtml(msg.text)}${mute}`;
}
function renderChatHistory(messages) {
  const box = $('chatMessages');
  box.innerHTML = messages.filter(chatVisible).map(m => `<div class="chatMsg team${m.team}">${chatHtml(m, true)}</div>`).join('');
  box.scrollTop = box.scrollHeight;
  box.querySelectorAll('[data-mute-player]').forEach(btn => {
    btn.onclick = () => mutePlayer({ playerId: Number(btn.dataset.mutePlayer), name: btn.dataset.muteName });
  });
}
function receiveChat(msg) {
  if (!msg) return;
  if (online && online.lobby) {
    online.lobby.chat = online.lobby.chat || [];
    if (!online.lobby.chat.some(m => m.id === msg.id)) online.lobby.chat.push(msg);
    renderChatHistory(online.lobby.chat);
  }
  if (!chatVisible(msg)) return;
  if (msg.kind === 'ping' && Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
    pings.push({ x: msg.x, y: msg.y, team: msg.team, name: msg.name, until: performance.now() + 3500 });
  }
  if (mode === 'online') {
    const feed = $('chatFeed');
    const div = document.createElement('div');
    div.className = 'feedMsg team' + msg.team;
    div.innerHTML = chatHtml(msg, false);
    feed.appendChild(div);
    while (feed.children.length > 5) feed.firstChild.remove();
    setTimeout(() => div.remove(), 5200);
  }
  if (msg.kind === 'quick' || msg.kind === 'emote') beep(msg.team === (online && online.lobby && online.lobby.players[myId] ? online.lobby.players[myId].team : 0) ? 760 : 520, 0.07, 'triangle', 0.06);
}
async function sendChat(kind, extra) {
  if (!online) return;
  try {
    await api('/api/room/chat', Object.assign({ code: online.code, playerId: online.playerId, token: online.token, kind }, extra || {}));
  } catch (e) { toast(e.message, 2400); setOnlineStatus(e.message); }
}
function mutePlayer(msg) {
  mutedPlayers.add(muteKey(msg));
  localStorage.setItem('brasa-muted-players', JSON.stringify([...mutedPlayers]));
  if (online && online.lobby) renderChatHistory(online.lobby.chat || []);
  toast('Jogador silenciado neste aparelho.');
}
function toggleChatMute() {
  settings.chatMuted = !settings.chatMuted;
  persistSettings();
  setCommPanel(false); // silenciar pelo painel fecha o painel
  syncMuteButtons();
  if (online && online.lobby) renderChatHistory(online.lobby.chat || []);
  toast(settings.chatMuted ? 'Chat silenciado.' : 'Chat ativado.');
}
function syncMuteButtons() {
  const label = settings.chatMuted ? '🔊 Ativar chat' : '🔇 Silenciar chat';
  $('btnMuteChat').textContent = settings.chatMuted ? 'Ativar chat' : 'Silenciar chat';
  const quickMute = $('btnQuickMute');
  if (quickMute) { quickMute.textContent = label; quickMute.setAttribute('aria-pressed', String(settings.chatMuted)); }
}
function setCommPanel(open) {
  commPanelOpen = !!open;
  const bar = $('quickBar'), btn = $('btnComm');
  if (bar) bar.classList.toggle('hidden', !commPanelOpen);
  if (btn) { btn.setAttribute('aria-expanded', String(commPanelOpen)); btn.classList.toggle('armed', pingArmed); }
}
function buildQuickBar() {
  const bar = $('quickBar'); bar.innerHTML = '';
  const actions = document.createElement('div'); actions.className = 'quickActions';
  const ping = document.createElement('button');
  ping.className = 'quickBtn primaryQuick'; ping.id = 'btnPing'; ping.textContent = '📍 Ping no mapa';
  ping.title = 'Toque no mapa ou aperte G';
  ping.onclick = () => {
    pingArmed = !pingArmed;
    setCommPanel(false);
    toast(pingArmed ? 'Toque no mapa para marcar o ping.' : 'Ping cancelado.', 1800);
  };
  actions.appendChild(ping);
  const mute = document.createElement('button');
  mute.className = 'quickBtn'; mute.id = 'btnQuickMute';
  mute.title = 'Silenciar/ativar chat (M)';
  mute.onclick = toggleChatMute;
  actions.appendChild(mute);
  bar.appendChild(actions);
  const phrases = document.createElement('div'); phrases.className = 'quickPhrases';
  QUICK_PHRASES.forEach((phrase, i) => {
    const b = document.createElement('button');
    b.className = 'quickBtn'; b.textContent = phrase; b.title = 'Tecla ' + (i + 1);
    b.onclick = () => { setCommPanel(false); sendChat('quick', { phrase: i }); };
    phrases.appendChild(b);
  });
  bar.appendChild(phrases);
  const emotes = document.createElement('div'); emotes.className = 'quickEmotes';
  EMOTES.forEach((emote, i) => {
    const b = document.createElement('button');
    b.className = 'quickBtn emoteBtn'; b.textContent = emote; b.setAttribute('aria-label', 'Emote ' + emote);
    b.onclick = () => { setCommPanel(false); sendChat('emote', { emote: i }); };
    emotes.appendChild(b);
  });
  bar.appendChild(emotes);
  syncMuteButtons();
}
function disarmPing(message) {
  if (!pingArmed) return;
  pingArmed = false;
  setCommPanel(false);
  if (message) toast(message, 1800);
}
function sendPingAt(x, y) {
  pingArmed = false;
  setCommPanel(false);
  sendChat('ping', { x, y, text: 'Olha aqui!' });
}
function sendPingAtMe() {
  const snap = online && online.snap;
  const me = snap && snap.players[myId];
  if (me) sendPingAt(me.x, me.y);
}
function arenaPointFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  let cx = (e.clientX - rect.left) * (canvas.width / rect.width);
  let cy = (e.clientY - rect.top) * (canvas.height / rect.height);
  cx = (cx - VW / 2) / cam.z + cam.x; cy = (cy - 384) / cam.z + cam.y;
  const x = (cx - OX) / TILE_PX, y = (cy - OY) / TILE_PX;
  return { x, y, inside: x >= 0 && x <= Sim.W && y >= 0 && y <= Sim.H };
}
function sendPingFromEvent(e) {
  const pt = arenaPointFromEvent(e);
  if (pt.inside) { sendPingAt(pt.x, pt.y); return true; }
  disarmPing('Ping cancelado: clique fora do mapa.');
  return false;
}
function sendOnlineInput(now) {
  if (!online || mode !== 'online' || now - online.lastSent < 50) return;
  online.lastSent = now;
  const { mx, my } = readInput();
  const body = { code: online.code, playerId: online.playerId, token: online.token, mx, my, bomb: !!online.pending.bomb, ability: !!online.pending.ability, special: !!online.pending.special };
  online.pending = {};
  fetch('/api/room/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
}
/* Input zerado imediato ao ocultar a aba/perder foco (blur+hidden costumam
   vir juntos: dedupe curto). sendBeacon sobrevive à aba oculta/fechando;
   fetch keepalive é o plano B. O TTL do servidor cobre o resto. */
function sendZeroOnlineInput() {
  if (mode !== 'online' || !online) return false;
  const now = performance.now();
  if (online.lastZeroSentAt && now - online.lastZeroSentAt < 300) return true;
  online.lastZeroSentAt = now;
  online.pending = {};
  online.lastSent = now;
  const body = JSON.stringify({
    code: online.code, playerId: online.playerId, token: online.token,
    mx: 0, my: 0, bomb: false, ability: false, special: false,
  });
  try {
    if (navigator.sendBeacon && navigator.sendBeacon('/api/room/input', new Blob([body], { type: 'application/json' }))) return true;
  } catch (_) { /* cai p/ fetch keepalive */ }
  try {
    fetch('/api/room/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  } catch (_) { /* TTL do servidor zera em ~0,75s */ }
  return true;
}
async function initOnlineFromUrl() {
  try {
    const profile = JSON.parse(localStorage.getItem('brasa-online-profile') || 'null');
    if (profile) {
      if (profile.name) $('onlineName').value = profile.name;
      if (profile.hero != null) { selectedHero = profile.hero; $('onlineHero').value = String(selectedHero); }
    }
  } catch (e) {}
  updateContinueRoomButton();
  $('btnMuteChat').textContent = settings.chatMuted ? 'Ativar chat' : 'Silenciar chat';
  const params = new URLSearchParams(location.search);
  const code = String(params.get('sala') || params.get('room') || '').trim().toUpperCase();
  const timeParam = params.get('time');
  inviteTeamFromUrl = (timeParam === '0' || timeParam === '1') ? Number(timeParam) : null;
  if (!/^[A-Z0-9]{6}$/.test(code)) return;
  $('roomCode').value = code;
  document.body.classList.add('invite-mode');
  show('online');
  $('inviteBanner').classList.remove('hidden');
  $('inviteBanner').textContent = '🎉 Você foi convidado para a sala ' + code + '! Confira nome, time e herói e toque em Entrar na sala.';
  $('btnJoinRoom').textContent = '▶ Entrar na sala ' + code;
  const session = savedSession();
  if (session && session.code === code) {
    try { await reconnectRoom(session); return; }
    catch (e) { clearOnlineSession(); setOnlineStatus('Sua sessão antiga expirou. Toque em Entrar na sala para voltar.'); }
  }
}


/* ---------- eventos -> som/partículas ---------- */
function burst(x, y, color, n, speed) {
  if (!settings.particles) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = (0.4 + Math.random()) * (speed || 2.4);
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 1.2, life: 0.5 + Math.random() * 0.4, color, r: 3 + Math.random() * 5 });
  }
}
function handleEvents(events) {
  for (const ev of events) {
    if (SFX[ev.type]) SFX[ev.type]();
    if (ev.type === 'explode') { burst(ev.x, ev.y, '#ffb703', ev.mega ? 46 : 26, 3.6); burst(ev.x, ev.y, '#fb8500', 16, 2.6); if (settings.shake) shake = Math.max(shake, ev.mega ? 10 : 6); }
    if (ev.type === 'crate') burst(ev.x, ev.y, '#c98a5e', 10, 2);
    if (ev.type === 'deliver') { burst(ev.x, ev.y, '#ffd166', 30, 3); floaters.push({ x: ev.x, y: ev.y - 0.6, text: '+' + ev.amount + ' 🔥', life: 1.2, color: '#ffd166' }); if (ev.player === myId) toast('Brasa entregue! +' + ev.amount); }
    if (ev.type === 'pickEmber' && ev.player === myId) floaters.push({ x: ev.x, y: ev.y - 0.5, text: '🔥', life: 0.7, color: '#ffb703' });
    if (ev.type === 'powerup' && ev.player === myId) toast('Power-up: ' + Sim.POWER_LABEL[ev.kind] + '!');
    if (ev.type === 'hurt' && ev.player === myId) { shake = Math.max(shake, 5); toast('Ai! Você perdeu vida e derrubou brasas!', 1400); }
    if (ev.type === 'ko') { burst(ev.x, ev.y, '#ffffff', 22, 3); if (ev.player === myId) banner('KO!', 900); }
    if (ev.type === 'regen') toast('Novos caixotes na arena! 📦');
    if (ev.type === 'sudden') banner('MORTE SÚBITA!', 1600);
    if (ev.type === 'centerEmber') floaters.push({ x: 7.5, y: 4.6, text: '🔥 no centro!', life: 1.4, color: '#ffd166' });
    if (mode === 'tutorial') tutorialEvent(ev);
  }
}
const TUTORIAL = [
  'Ande com WASD/setas ou joystick',
  'Plante uma bomba com Espaço (ou botão 💣) perto de um caixote',
  'Fuja da explosão! Não fique na linha da bomba',
  'Pegue uma brasa 🔥 dos caixotes ou do centro',
  'Entregue a brasa no seu fogão (esquerda)',
  'Pronto! Agora é só jogar: vença entregando mais brasas 🎉',
];
function tutorialEvent(ev) {
  if (tutorialStep === 1 && ev.type === 'plant' && ev.player === myId) advanceTutorial();
  else if (tutorialStep === 2 && ev.type === 'explode') advanceTutorial();
  else if (tutorialStep === 3 && ev.type === 'pickEmber' && ev.player === myId) advanceTutorial();
  else if (tutorialStep === 4 && ev.type === 'deliver' && ev.player === myId) advanceTutorial();
}
function advanceTutorial() {
  tutorialStep++;
  if (tutorialStep >= TUTORIAL.length - 1) { tutorialDone = true; toast(TUTORIAL[TUTORIAL.length - 1], 5000); }
  else toast('Tutorial: ' + TUTORIAL[tutorialStep], 4500);
}

/* ---------- desenho ---------- */
function px(x) { return OX + x * TILE_PX; }
function py(y) { return OY + y * TILE_PX; }
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

function drawHero(c, p, cx, cy, scale, time) {
  const h = Sim.HEROES[p.heroIdx];
  const s = (scale || 1) * TILE_PX / 64;
  const bob = p.moving ? Math.abs(Math.sin(time * 14 + p.id * 2)) * 4 * s : Math.sin(time * 3 + p.id) * 1.5 * s;
  c.save(); c.translate(cx, cy);
  // sombra + anel do time
  c.fillStyle = 'rgba(0,0,0,.28)'; c.beginPath(); c.ellipse(0, 24 * s, 20 * s, 7 * s, 0, 0, 7); c.fill();
  c.strokeStyle = p.team === 0 ? '#ffb703' : '#2ec4b6'; c.lineWidth = 4 * s;
  c.beginPath(); c.ellipse(0, 24 * s, 21 * s, 8 * s, 0, 0, 7); c.stroke();
  if (p.invuln > 0 && Math.floor(time * 12) % 2 === 0) c.globalAlpha = 0.45;
  c.translate(0, -bob);
  // pernas
  const legSwing = p.moving ? Math.sin(time * 14 + p.id * 2) * 7 * s : 0;
  c.fillStyle = h.dark;
  roundRect(c, -13 * s + legSwing * 0.4, 12 * s, 10 * s, 13 * s, 4 * s); c.fill();
  roundRect(c, 3 * s - legSwing * 0.4, 12 * s, 10 * s, 13 * s, 4 * s); c.fill();
  // corpo
  c.fillStyle = h.color; roundRect(c, -17 * s, -12 * s, 34 * s, 28 * s, 12 * s); c.fill();
  c.strokeStyle = p.team === 0 ? '#ffb703' : '#2ec4b6'; c.lineWidth = 4.5 * s; roundRect(c, -17 * s, -12 * s, 34 * s, 28 * s, 12 * s); c.stroke();
  c.fillStyle = 'rgba(255,255,255,.85)'; roundRect(c, -9 * s, -4 * s, 18 * s, 16 * s, 7 * s); c.fill();
  // braços
  c.fillStyle = h.skin;
  c.beginPath(); c.arc(-19 * s, 2 * s - legSwing * 0.5, 6.5 * s, 0, 7); c.fill();
  c.beginPath(); c.arc(19 * s, 2 * s + legSwing * 0.5, 6.5 * s, 0, 7); c.fill();
  // cabeça
  c.fillStyle = h.skin; c.beginPath(); c.arc(0, -26 * s, 16 * s, 0, 7); c.fill();
  // acessório por herói
  if (p.heroIdx === 0) { // capacete de obra
    c.fillStyle = '#ffd166'; c.beginPath(); c.arc(0, -30 * s, 17 * s, Math.PI, 0); c.fill();
    roundRect(c, -19 * s, -32 * s, 38 * s, 6 * s, 3 * s); c.fill();
  } else if (p.heroIdx === 1) { // faixa de corredor
    c.fillStyle = '#ff6b9d'; roundRect(c, -16 * s, -38 * s, 32 * s, 9 * s, 4 * s); c.fill();
    c.beginPath(); c.moveTo(14 * s, -34 * s); c.lineTo(26 * s, -28 * s); c.lineTo(14 * s, -26 * s); c.fill();
  } else if (p.heroIdx === 2) { // óculos + coque
    c.fillStyle = h.hair; c.beginPath(); c.arc(0, -44 * s, 8 * s, 0, 7); c.fill();
    c.strokeStyle = '#33241a'; c.lineWidth = 3 * s;
    c.beginPath(); c.arc(-7 * s, -27 * s, 6 * s, 0, 7); c.stroke();
    c.beginPath(); c.arc(7 * s, -27 * s, 6 * s, 0, 7); c.stroke();
  } else { // chapéu de festa / suporte
    c.fillStyle = '#ff6b9d'; c.beginPath(); c.moveTo(-13 * s, -38 * s); c.lineTo(0, -60 * s); c.lineTo(13 * s, -38 * s); c.fill();
    c.fillStyle = '#ffd166'; c.beginPath(); c.arc(0, -60 * s, 5 * s, 0, 7); c.fill();
  }
  // olhos olhando na direção
  const ex = Math.cos(p.facing || 0) * 3 * s, ey = Math.sin(p.facing || 0) * 2 * s;
  c.fillStyle = '#221610';
  c.beginPath(); c.arc(-6 * s + ex, -25 * s + ey, 2.6 * s, 0, 7); c.fill();
  c.beginPath(); c.arc(6 * s + ex, -25 * s + ey, 2.6 * s, 0, 7); c.fill();
  c.strokeStyle = '#221610'; c.lineWidth = 2 * s;
  c.beginPath(); c.arc(ex, -19 * s + ey, 5 * s, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
  // brasas carregadas
  for (let i = 0; i < (p.carrying || 0); i++) {
    const fx = -14 * s + i * 14 * s, fy = -52 * s + Math.sin(time * 6 + i) * 2 * s;
    drawFlame(c, fx, fy, 9 * s, time + i);
  }
  if (p.shield) { c.strokeStyle = 'rgba(120,220,255,.9)'; c.lineWidth = 3.5 * s; c.beginPath(); c.arc(0, -14 * s, 30 * s, 0, 7); c.stroke(); }
  if (p.stun > 0) { c.font = `${18 * s}px serif`; c.fillText('💫', -10 * s, -52 * s); }
  c.restore();
}
function drawFlame(c, x, y, r, t) {
  const w = Math.sin(t * 9) * r * 0.18;
  c.save(); c.translate(x, y);
  c.fillStyle = '#fb8500'; c.beginPath(); c.moveTo(0, -r * 1.5 + w); c.quadraticCurveTo(r, -r * 0.2, r * 0.62, r * 0.7); c.quadraticCurveTo(0, r * 1.05, -r * 0.62, r * 0.7); c.quadraticCurveTo(-r, -r * 0.2, 0, -r * 1.5 + w); c.fill();
  c.fillStyle = '#ffd166'; c.beginPath(); c.moveTo(0, -r * 0.75); c.quadraticCurveTo(r * 0.5, 0, r * 0.32, r * 0.55); c.quadraticCurveTo(0, r * 0.8, -r * 0.32, r * 0.55); c.quadraticCurveTo(-r * 0.5, 0, 0, -r * 0.75); c.fill();
  c.restore();
}

function draw(snap, time) {
  ctx.clearRect(0, 0, VW, 768);
  const grad = ctx.createLinearGradient(0, 0, 0, 800);
  grad.addColorStop(0, '#2a1b4a'); grad.addColorStop(1, '#1d1430');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, VW, 768);
  // bandeirinhas
  const cols = ['#ff6b9d', '#ffb703', '#2ec4b6', '#7b5ea7'];
  for (let i = 0, n = Math.ceil(VW / 40) + 1; i < n; i++) { ctx.fillStyle = cols[i % 4]; ctx.beginPath(); const x = i * 40; ctx.moveTo(x, 0); ctx.lineTo(x + 40, 0); ctx.lineTo(x + 20, 30); ctx.fill(); }
  if (!snap) return;
  ctx.save();
  updateCamera(snap); applyCamera(ctx);
  if (shake > 0.2) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  // gramado de várzea (quadriculado + linhas de campo de bairro)
  for (let y = 0; y < Sim.H; y++) for (let x = 0; x < Sim.W; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#3f7d4e' : '#478a57';
    ctx.fillRect(px(x), py(y), TILE_PX, TILE_PX);
  }
  ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 4;
  ctx.strokeRect(px(0.5), py(0.5), (Sim.W - 1) * TILE_PX, (Sim.H - 1) * TILE_PX);
  ctx.beginPath(); ctx.moveTo(px(Sim.W / 2), py(0.5)); ctx.lineTo(px(Sim.W / 2), py(Sim.H - 0.5)); ctx.stroke();
  ctx.beginPath(); ctx.arc(px(Sim.W / 2), py(Sim.H / 2), TILE_PX * 1.15, 0, 7); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.7)';
  ctx.beginPath(); ctx.arc(px(Sim.W / 2), py(Sim.H / 2), 5, 0, 7); ctx.fill();
  // áreas (grandes áreas da várzea) atrás de cada fogão
  ctx.strokeRect(px(0.5), py(3), TILE_PX * 2.2, TILE_PX * 5);
  ctx.strokeRect(px(Sim.W - 2.7), py(3), TILE_PX * 2.2, TILE_PX * 5);
  // bases
  for (const [bx, team] of [[1, 0], [13, 1]]) {
    ctx.fillStyle = team === 0 ? 'rgba(255,183,3,.30)' : 'rgba(46,196,182,.30)';
    ctx.beginPath(); ctx.arc(px(bx + 0.5), py(5.5), TILE_PX * 1.35, 0, 7); ctx.fill();
  }
  // fogões
  for (const [bx, team] of [[1, 0], [13, 1]]) {
    const cx = px(bx + 0.5), cy = py(5.5);
    ctx.fillStyle = '#5a4632'; roundRect(ctx, cx - 26, cy - 8, 52, 34, 8); ctx.fill();
    ctx.fillStyle = '#33241a'; ctx.beginPath(); ctx.arc(cx, cy + 8, 15, 0, 7); ctx.fill();
    drawFlame(ctx, cx, cy + 4, 13 + Math.sin(time * 7 + team) * 2, time + team * 2);
    ctx.fillStyle = '#8a6d3b'; roundRect(ctx, cx - 30, cy - 22, 60, 12, 6); ctx.fill();
  }
  // perigo das bombas (telegrafia)
  for (const b of snap.bombs) {
    ctx.fillStyle = `rgba(255,45,30,${0.26 + 0.16 * Math.abs(Math.sin(time * 8))})`;
    const cx = Math.floor(b.x), cy = Math.floor(b.y);
    ctx.fillRect(px(cx), py(cy), TILE_PX, TILE_PX);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let i = 1; i <= b.range; i++) {
        const x = cx + dx * i, y = cy + dy * i, t = snap.grid[y] && snap.grid[y][x];
        if (t === 1) break;
        ctx.fillRect(px(x), py(y), TILE_PX, TILE_PX);
        if (t !== 0) break;
      }
    }
  }
  // blocos
  for (let y = 0; y < Sim.H; y++) for (let x = 0; x < Sim.W; x++) {
    const t = snap.grid[y][x], X = px(x), Y = py(y);
    if (t === 1) {
      ctx.fillStyle = '#6b5b8f'; roundRect(ctx, X + 3, Y + 3, TILE_PX - 6, TILE_PX - 6, 9); ctx.fill();
      ctx.fillStyle = '#8574ad'; roundRect(ctx, X + 3, Y + 3, TILE_PX - 6, 20, 9); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.arc(X + 18, Y + 16, 4, 0, 7); ctx.arc(X + 46, Y + 16, 4, 0, 7); ctx.fill();
    } else if (t === 2) {
      ctx.fillStyle = '#b07a45'; roundRect(ctx, X + 5, Y + 5, TILE_PX - 10, TILE_PX - 10, 7); ctx.fill();
      ctx.strokeStyle = '#7d5227'; ctx.lineWidth = 5;
      ctx.strokeRect(X + 9, Y + 9, TILE_PX - 18, TILE_PX - 18);
      ctx.beginPath(); ctx.moveTo(X + 9, Y + 9); ctx.lineTo(X + TILE_PX - 9, Y + TILE_PX - 9);
      ctx.moveTo(X + TILE_PX - 9, Y + 9); ctx.lineTo(X + 9, Y + TILE_PX - 9); ctx.stroke();
    } else if (t === 3) {
      ctx.fillStyle = '#f2b705'; roundRect(ctx, X + 4, Y + 4, TILE_PX - 8, TILE_PX - 8, 8); ctx.fill();
      ctx.fillStyle = '#fff3d6'; ctx.font = '900 26px Segoe UI'; ctx.textAlign = 'center'; ctx.fillText('⛺', X + 32, Y + 42);
    }
  }
  // brasas e power-ups
  for (const e of snap.embers) drawFlame(ctx, px(e.x), py(e.y) - 4 + Math.sin(time * 5 + e.x) * 3, 13, time + e.x);
  const PU_ICON = { bomb: '💣', range: '↔️', speed: '👟', shield: '🛡️', kick: '🦵', magnet: '🧲' };
  for (const pu of snap.powerups) {
    const X = px(pu.x), Y = py(pu.y) + Math.sin(time * 4 + pu.x * 2) * 3;
    ctx.fillStyle = 'rgba(255,248,236,.95)'; ctx.beginPath(); ctx.arc(X, Y, 21, 0, 7); ctx.fill();
    ctx.strokeStyle = '#ffb703'; ctx.lineWidth = 4; ctx.stroke();
    ctx.font = '24px serif'; ctx.textAlign = 'center'; ctx.fillText(PU_ICON[pu.type], X, Y + 8);
  }
  // bombas
  for (const b of snap.bombs) {
    const X = px(b.x), Y = py(b.y), urgent = b.timer < 0.6;
    const r = (b.mega ? 27 : 20) * (1 + Math.sin(time * (urgent ? 22 : 9)) * 0.08);
    ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(X, Y + 18, r * 0.9, 7, 0, 0, 7); ctx.fill();
    ctx.fillStyle = urgent && Math.floor(time * 14) % 2 ? '#e63946' : '#2b2d42';
    ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.arc(X - r * 0.35, Y - r * 0.4, r * 0.28, 0, 7); ctx.fill();
    ctx.strokeStyle = '#8a6d3b'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(X + 4, Y - r); ctx.quadraticCurveTo(X + 14, Y - r - 12, X + 20, Y - r - 8); ctx.stroke();
    drawFlame(ctx, X + 21, Y - r - 10, 7, time * 2);
  }
  // chamas
  for (const f of snap.flames) {
    const X = px(f.x + 0.5), Y = py(f.y + 0.5), a = Math.min(1, f.timer / 0.45);
    ctx.fillStyle = `rgba(251,133,0,${0.75 * a})`; roundRect(ctx, X - 30, Y - 30, 60, 60, 14); ctx.fill();
    drawFlame(ctx, X, Y, 24 * a + 6, time * 1.7 + f.x);
  }
  // jogadores ordenados por Y
  const sorted = [...snap.players].sort((a, b) => a.y - b.y);
  for (const p of sorted) {
    const X = px(p.x), Y = py(p.y);
    if (!p.alive) {
      ctx.font = '30px serif'; ctx.textAlign = 'center'; ctx.fillText('👻', X, Y);
      ctx.font = '900 15px Segoe UI'; ctx.fillStyle = '#fff'; ctx.fillText(Math.ceil(p.respawn) + 's', X, Y + 24);
      continue;
    }
    drawHero(ctx, p, X, Y, 1, time);
    // nome + vida
    ctx.font = '800 14px Segoe UI'; ctx.textAlign = 'center';
    ctx.fillStyle = p.team === 0 ? 'rgba(146,84,0,.88)' : 'rgba(4,92,86,.88)';
    const label = (p.team === 0 ? '▲ ' : '● ') + p.name + (p.bot ? ' 🤖' : '');
    const w = ctx.measureText(label).width + 14;
    roundRect(ctx, X - w / 2, Y - 86, w, 20, 9); ctx.fill();
    ctx.fillStyle = p.id === myId ? '#ffd166' : '#fff'; ctx.fillText(label, X, Y - 72);
    for (let i = 0; i < p.maxHp; i++) {
      ctx.fillStyle = i < p.hp ? '#ff5964' : 'rgba(255,255,255,.28)';
      ctx.beginPath(); ctx.arc(X - (p.maxHp - 1) * 8 + i * 16, Y - 58, 6, 0, 7); ctx.fill();
    }
  }
  // pings contextuais dos jogadores
  pings = pings.filter(ping => ping.until > performance.now());
  for (const ping of pings) {
    const X = px(ping.x), Y = py(ping.y);
    const pulse = 18 + Math.sin(time * 10) * 5;
    ctx.strokeStyle = ping.team === 0 ? '#ffb703' : '#2ec4b6'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(X, Y, pulse, 0, 7); ctx.stroke();
    ctx.font = '28px serif'; ctx.textAlign = 'center'; ctx.fillText('📍', X, Y - 18);
    ctx.font = '800 13px Segoe UI'; ctx.fillStyle = '#fff'; ctx.fillText(ping.name, X, Y + 38);
  }
  // partículas e textos flutuantes
  for (const pt of particles) { ctx.globalAlpha = Math.max(0, pt.life * 1.6); ctx.fillStyle = pt.color; ctx.beginPath(); ctx.arc(px(pt.x), py(pt.y), pt.r, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  ctx.font = '900 22px Segoe UI'; ctx.textAlign = 'center';
  for (const f of floaters) { ctx.globalAlpha = Math.min(1, f.life); ctx.fillStyle = f.color; ctx.fillText(f.text, px(f.x), py(f.y)); }
  ctx.globalAlpha = 1;
  // Rótulos do objetivo por último: nenhum bloco/jogador corta as letras.
  const myTeam = snap.players[myId] ? snap.players[myId].team : 0;
  for (const [bx, team] of [[1, 0], [13, 1]]) {
    const cx = px(bx + 0.5) + (team === 0 ? 14 : -14), cy = py(5.5) + 42;
    const label = team === myTeam ? 'SEU FOGÃO' : 'FOGÃO DELES';
    ctx.font = '900 13px Segoe UI'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(label).width + 16;
    ctx.fillStyle = team === 0 ? 'rgba(146,84,0,.92)' : 'rgba(4,92,86,.92)';
    roundRect(ctx, cx - w / 2, cy - 11, w, 22, 11); ctx.fill();
    ctx.strokeStyle = team === 0 ? '#ffb703' : '#2ec4b6'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillText(label, cx, cy + 1);
  }
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
  if (snap.phase === 'countdown') {
    ctx.fillStyle = 'rgba(20,12,38,.45)'; ctx.fillRect(0, 0, VW, 768);
    ctx.fillStyle = '#ffd166'; ctx.font = '900 130px Segoe UI'; ctx.textAlign = 'center';
    ctx.fillText(Math.ceil(snap.countdown), VW / 2, 400);
    ctx.font = '800 28px Segoe UI'; ctx.fillStyle = '#fff';
    ctx.fillText('Pegue brasas 🔥 e entregue no seu fogão!', VW / 2, 460);
  }
}

/* ---------- HUD ---------- */
function updateHud(snap) {
  $('score0').textContent = snap.score[0]; $('score1').textContent = snap.score[1];
  const t = Math.max(0, Math.ceil(snap.timeLeft));
  $('timer').textContent = Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  $('timer').style.color = snap.suddenDeath ? '#ff5964' : t <= 15 ? '#ffb703' : '#fff';
  const me = snap.players[myId];
  if (me) {
    $('hpbar').textContent = '❤️'.repeat(Math.max(0, me.hp)) + '🖤'.repeat(Math.max(0, me.maxHp - me.hp));
    $('carry').textContent = me.carrying ? '🔥'.repeat(me.carrying) + ' leve ao fogão!' : '';
    $('specialfill').style.width = me.special + '%';
    $('specialbar').style.boxShadow = me.special >= 100 ? '0 0 16px #ffb703' : 'none';
    const pu = [];
    if (me.bombCap > 1) pu.push('💣×' + me.bombCap);
    if (me.range > Sim.HEROES[me.heroIdx].bombRange) pu.push('↔️' + me.range);
    if (me.speedBonus) pu.push('👟+' + me.speedBonus);
    if (me.shield) pu.push('🛡️');
    if (me.kick) pu.push('🦵');
    if (me.magnet) pu.push('🧲');
    $('powerbar').textContent = (me.abilityCd > 0 ? '✦ ' + me.abilityCd.toFixed(0) + 's  ' : '✦ pronta  ') + pu.join(' ');
  }
}

/* ---------- loop principal ---------- */
function frame(ts) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0.016); lastTs = ts;
  frameCount++; fpsTimer += dt;
  if (fpsTimer >= 1) { fps = frameCount / fpsTimer; frameCount = 0; fpsTimer = 0; }
  shake = Math.max(0, shake - dt * 26);
  for (const pt of particles) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 5 * dt; pt.life -= dt; }
  particles = particles.filter(p => p.life > 0);
  for (const f of floaters) { f.y -= dt * 0.7; f.life -= dt; }
  floaters = floaters.filter(f => f.life > 0);

  let snap = null;
  if ((mode === 'local' || mode === 'tutorial') && state && !paused) {
    const me = state.players[myId];
    const inp = readInput(); me.input.mx = inp.mx; me.input.my = inp.my;
    if (mode === 'tutorial' && tutorialStep === 0 && Math.hypot(inp.mx, inp.my) > 0.2) advanceTutorial();
    // passo fixo para estabilidade
    let acc = dt;
    while (acc > 0) { const h = Math.min(acc, 1 / 60); Sim.step(state, h); acc -= h; handleEvents(state.events); }
    snap = Sim.snapshot(state);
    if (state.phase === 'finished' && mode !== 'menu') { const m = mode; mode = 'menu'; if (m === 'tutorial' && !tutorialDone) toast('Fim do treino! Jogue uma partida de verdade 🎉', 4000); endToResult(snap); }
  } else if (mode === 'online' && online) {
    sendOnlineInput(ts);
    snap = online.snap;
  } else if (state) {
    snap = Sim.snapshot(state);
  }
  draw(snap, ts / 1000);
  if (snap && !$('hud').classList.contains('hidden')) updateHud(snap);
}

/* ---------- botões ---------- */
$('btnPlay').onclick = () => { $('btnHeroGo').dataset.tutorial = ''; buildHeroCards(); show('hero'); };
$('btnTutorial').onclick = () => { buildHeroCards(); show('hero'); $('btnHeroGo').dataset.tutorial = '1'; };
$('btnHeroBack').onclick = () => show('menu');
$('btnHeroGo').onclick = () => { requestGameFullscreen('hero-go'); const t = $('btnHeroGo').dataset.tutorial === '1'; $('btnHeroGo').dataset.tutorial = ''; startLocal(t); };
$('btnOnline').onclick = () => show('online');
$('btnContinueRoom').onclick = async () => { const session=savedSession(); if(!session) return; show('online'); try{ await reconnectRoom(session); }catch(e){ clearOnlineSession(); setOnlineStatus('Sessão expirada. Crie ou entre em outra sala.'); } };
$('btnOnlineBack').onclick = () => { if (document.body.classList.contains('invite-mode')) sairDoConvite(''); show('menu'); };
$('btnReady').onclick = () => {
  const me = online && online.lobby && online.lobby.players[myId];
  if (!me || !me.ready) requestGameFullscreen('ready'); // gesto de entrada: ao ficar pronto
  toggleReady();
};
$('btnLeaveRoom').onclick = leaveRoom;
$('btnComm').onclick = () => {
  if (pingArmed) { pingArmed = false; setCommPanel(false); toast('Ping cancelado.', 1600); return; }
  setCommPanel(!commPanelOpen);
};
$('btnShareWhats').onclick = shareWhatsApp;
$('btnShareNative').onclick = shareNative;
$('btnCopyLink').onclick = () => online && copyText(inviteUrl(online.code), 'Link copiado! Cole no WhatsApp.');
$('btnCopyCode').onclick = () => online && copyText(online.code, 'Código copiado!');
$('btnMuteChat').onclick = toggleChatMute;
$('chatForm').addEventListener('submit', e => { e.preventDefault(); const text=$('chatInput').value.trim(); if(!text) return; $('chatInput').value=''; sendChat('text', {text}); });
$('onlineHero').addEventListener('change', () => { selectedHero=+$('onlineHero').value; if(online) updateOnlineProfile({hero:selectedHero, ready:false}); });
$('onlineName').addEventListener('change', () => { if(online) updateOnlineProfile({name:$('onlineName').value}); });
$('btnCreateRoom').onclick = createRoom;
$('btnJoinRoom').onclick = joinRoom;
$('btnStartOnline').onclick = () => { requestGameFullscreen('start-online'); startOnline(); };
$('btnSettings').onclick = () => {
  $('setVolume').value = settings.volume; $('setMute').checked = !!settings.mute;
  $('setShake').checked = settings.shake; $('setParticles').checked = settings.particles;
  $('setTouch').checked = !!settings.forceTouch;
  $('setAutoFullscreen').checked = settings.autoFullscreen; show('settings');
};
$('btnSettingsBack').onclick = () => {
  settings.volume = +$('setVolume').value; settings.mute = $('setMute').checked;
  settings.shake = $('setShake').checked; settings.particles = $('setParticles').checked;
  settings.forceTouch = $('setTouch').checked;
  setAutoFullscreen($('setAutoFullscreen').checked); // persiste + sincroniza o opt-out
  show(state && mode !== 'menu' ? null : 'menu');
};
$('btnPause').onclick = togglePause;
$('btnResume').onclick = togglePause;
$('btnQuit').onclick = () => { paused = false; if (online) { leaveRoom(); return; } mode = 'menu'; state = null; show('menu'); };
$('btnAgain').onclick = async () => {
  if (online) {
    requestGameFullscreen('again-online'); // gesto de entrada também na revanche online
    mode = 'menu'; show('online'); await updateOnlineProfile({ ready: true });
  } else { requestGameFullscreen('again-local'); startLocal(false); }
};
$('btnChangeHero').onclick = () => { if (online) { show('online'); $('onlineHero').focus(); } else { buildHeroCards(); show('hero'); } };
$('btnMenu').onclick = () => { mode = 'menu'; state = null; show('menu'); };

buildHeroCards();
buildQuickBar();
refreshShareButtons();
show('menu');
initOnlineFromUrl();
requestAnimationFrame(frame);
/* exposto para testes automatizados */
window.__brasa = {
  Sim, VERSION, startLocal,
  get state() { return state; }, get mode() { return mode; }, get online() { return online; },
  telemetryLog, queueAction, setHero: i => { selectedHero = i; }, sendChat, inviteUrl,
  touchInput,
  get joystick() { return Object.assign({}, joystick, { mx: touchInput.mx, my: touchInput.my }); },
  resetJoystick,
  get fullscreen() {
    return {
      supported: fullscreenSupported(), active: isFullscreen(), coarseTouch: isCoarseTouch(),
      enteredByGame: fsState.enteredByGame, optOut: fsState.optOut, pending: fsState.pending,
      autoFullscreen: settings.autoFullscreen,
      lastError: fsState.lastError, lastSource: fsState.lastSource,
    };
  },
  requestGameFullscreen, sendZeroOnlineInput,
  get pingArmed() { return pingArmed; },
  armPing: () => { pingArmed = true; },
};

/* v0.2.7 — iPhone no Safari: a Apple não deixa site entrar em tela cheia.
   Mostra no menu como instalar na Tela de Início (abre sem barra). */
(function iphoneFullscreenHint() {
  const iphone = /iPhone|iPod/.test(navigator.userAgent);
  const standalone = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches);
  if (!iphone || standalone) return;
  const menu = document.getElementById('screen-menu'); if (!menu) return;
  const p = document.createElement('p');
  p.className = 'hint'; p.id = 'iphoneHint';
  p.style.cssText = 'background:rgba(255,183,3,.15);border:1px solid #ffb703;border-radius:10px;padding:8px 10px;margin:8px auto;max-width:520px';
  p.innerHTML = '📱 <b>Tela cheia no iPhone:</b> toque em <b>☰</b> ou <b>aA</b> lá em cima → <b>"Ocultar Barra de Ferramentas"</b>.<br>Ou, para virar app: Compartilhar <b>⬆</b> → <b>"Adicionar à Tela de Início"</b>.';
  const tag = menu.querySelector('.tagline'); (tag && tag.parentNode === menu ? tag : menu.firstChild).after(p);
})();

/* v0.2.8 — iPhone no Safari, deitado e com a barra visível: aviso grande com seta
   para o menu ☰ / aA ("Ocultar Barra de Ferramentas"). Some sozinho quando a barra some. */
(function iphoneBarCoach() {
  const iphone = /iPhone|iPod/.test(navigator.userAgent);
  const standalone = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches);
  if (!iphone || standalone) return;
  const el = document.createElement('div');
  el.id = 'barCoach';
  el.style.cssText = 'position:fixed;inset:0;z-index:9999;display:none;background:rgba(20,12,38,.72);color:#fff;font:800 20px system-ui,sans-serif;text-align:center';
  el.innerHTML = '<div id="bcArrow" style="position:absolute;left:18px;top:6px;font-size:54px;line-height:1;animation:bcPulse 1s infinite alternate">⬆</div>' +
    '<div style="position:absolute;left:84px;top:18px;right:16px;text-align:left;max-width:560px">Para jogar em <span style="color:#ffd166">tela cheia</span>: toque em <b style="background:#fff;color:#1d1430;border-radius:6px;padding:0 6px">☰</b> ou <b style="background:#fff;color:#1d1430;border-radius:6px;padding:0 6px">aA</b> na barra do endereço e escolha <span style="color:#ffd166">“Ocultar Barra de Ferramentas”</span>.</div>' +
    '<button id="barCoachOk" style="position:absolute;left:50%;bottom:22px;transform:translateX(-50%);font:800 18px system-ui;padding:10px 22px;border-radius:14px;border:0;background:#ffb703;color:#2a1b00">Jogar com a barra</button>' +
    '<style>@keyframes bcPulse{from{transform:translateY(0)}to{transform:translateY(-8px)}}</style>';
  document.body.appendChild(el);
  let dismissed = false;
  el.querySelector('#barCoachOk').onclick = () => { dismissed = true; el.style.display = 'none'; };
  function barsVisible() {
    const land = window.innerWidth > window.innerHeight;
    const longSide = Math.max(screen.width, screen.height), shortSide = Math.min(screen.width, screen.height);
    return window.innerHeight < (land ? shortSide : longSide) - 30;
  }
  // v0.2.9: ensina na PRIMEIRA TELA (menu); nunca interrompe a partida
  function check() {
    const show = !dismissed && mode === 'menu' && barsVisible();
    el.style.display = show ? 'block' : 'none';
    if (!show) return;
    // em pé o Safari do iPhone costuma ter a barra EMBAIXO: seta para baixo, no canto esquerdo
    const a = el.querySelector('#bcArrow'), btn = el.querySelector('#barCoachOk');
    const land = window.innerWidth > window.innerHeight;
    if (land) { a.textContent = '⬆'; a.style.top = '6px'; a.style.bottom = ''; btn.style.bottom = '22px'; btn.style.top = ''; }
    else { a.textContent = '⬇'; a.style.top = ''; a.style.bottom = '6px'; btn.style.top = '58%'; btn.style.bottom = ''; }
  }
  setInterval(check, 1000);
  window.addEventListener('resize', () => setTimeout(check, 250));
  window.addEventListener('orientationchange', () => setTimeout(check, 400));
  setTimeout(check, 600);
})();
