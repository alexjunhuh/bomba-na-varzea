/* Bomba na Várzea — simulação compartilhada cliente/servidor (UMD, sem dependências).
   O servidor online roda esta mesma simulação de forma autoritativa;
   o cliente apenas envia intenções (mover/plantar/habilidade/especial). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BrasaSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const W = 15, H = 11;
  const TILE = { EMPTY: 0, SOLID: 1, CRATE: 2, WALL: 3 }; // WALL = bloco temporário da Engenheira
  const HEROES = [
    { id: 'demolidora', name: 'Demolidora', role: 'Tanque / quebra-bloco', hp: 5, speed: 2.75, bombRange: 3, color: '#e4572e', dark: '#8f2d12', skin: '#8a5a3b', hair: '#2b1a12', ability: 'Martelo Sísmico', abilityDesc: 'Quebra caixotes ao redor e atordoa inimigos próximos.', special: 'Bomba-Mestra', specialDesc: 'Planta uma bomba gigante de alcance enorme.' },
    { id: 'corredor', name: 'Corredor', role: 'Velocidade / entrega', hp: 3, speed: 3.65, bombRange: 2, color: '#17a398', dark: '#0b5f59', skin: '#c98a5e', hair: '#101820', ability: 'Arrancada', abilityDesc: 'Dash rápido na direção que está olhando.', special: 'Turbo da Festa', specialDesc: 'Velocidade máxima e invencível por instantes.' },
    { id: 'engenheira', name: 'Engenheira', role: 'Controle / armadilha', hp: 4, speed: 3.05, bombRange: 2, color: '#f2b705', dark: '#9a7300', skin: '#6e4630', hair: '#3a2410', ability: 'Barraca Relâmpago', abilityDesc: 'Levanta um bloco temporário à frente.', special: 'Chuva de Bombinhas', specialDesc: 'Planta 5 bombas em cruz ao redor.' },
    { id: 'suporte', name: 'Suporte', role: 'Cura / brasas', hp: 4, speed: 3.15, bombRange: 2, color: '#7b5ea7', dark: '#46315f', skin: '#e0aa7e', hair: '#5b2a86', ability: 'Caldo da Vó', abilityDesc: 'Cura você e aliados próximos.', special: 'Mutirão', specialDesc: 'Cura o time, dá escudo e puxa brasas próximas.' },
  ];
  const PLAYER_RADIUS = 0.30;
  const POWERUPS = ['bomb', 'range', 'speed', 'shield', 'kick', 'magnet'];
  const POWER_LABEL = { bomb: '+1 Bomba', range: '+1 Alcance', speed: 'Velocidade', shield: 'Escudo', kick: 'Chute de bomba', magnet: 'Ímã de brasa' };

  function mulberry(seed) { let a = seed >>> 0; return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;

  function buildMap(rng) {
    const g = [];
    for (let y = 0; y < H; y++) { g.push(new Array(W).fill(TILE.EMPTY)); }
    for (let x = 0; x < W; x++) { g[0][x] = TILE.SOLID; g[H - 1][x] = TILE.SOLID; }
    for (let y = 0; y < H; y++) { g[y][0] = TILE.SOLID; g[y][W - 1] = TILE.SOLID; }
    for (let y = 2; y < H - 1; y += 2) for (let x = 2; x < W - 1; x += 2) g[y][x] = TILE.SOLID;
    const safe = new Set();
    const spawns = [[1, 1], [1, 5], [1, 9], [13, 1], [13, 5], [13, 9]];
    for (const [sx, sy] of spawns) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) safe.add((sx + dx) + ',' + (sy + dy));
    safe.add('7,5'); safe.add('6,5'); safe.add('8,5'); safe.add('7,4'); safe.add('7,6');
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (g[y][x] !== TILE.EMPTY || safe.has(x + ',' + y)) continue;
      // simetria horizontal para justiça entre times
      if (x <= 7 && y <= 5 && rng() < 0.80) { g[y][x] = TILE.CRATE; g[y][W - 1 - x] = TILE.CRATE; g[H - 1 - y][x] = TILE.CRATE; g[H - 1 - y][W - 1 - x] = TILE.CRATE; }
    }
    return g;
  }

  function createMatch(opts) {
    opts = opts || {};
    const rng = mulberry(opts.seed || (Date.now() % 2147483647));
    const duration = opts.duration || 150;
    const st = {
      t: 0, timeLeft: duration, duration, phase: 'countdown', countdown: opts.countdown != null ? opts.countdown : 3,
      suddenDeath: false, winner: null, grid: buildMap(rng), players: [], bombs: [], flames: [], embers: [], powerups: [],
      score: [0, 0], events: [], centerTimer: 10, regenTimer: 40, rngState: null, tutorial: !!opts.tutorial,
      telemetry: { startedAt: null, deathsByCause: {}, deliveries: 0, cratesDestroyed: 0, powerupsTaken: 0, deliveredBySource: { centro: 0, caixote: 0, queda: 0, outra: 0 } },
    };
    const spawns = [[1.5, 1.5], [1.5, 5.5], [1.5, 9.5], [13.5, 1.5], [13.5, 5.5], [13.5, 9.5]];
    const heroPick = opts.heroes || [0, 1, 2, 2, 1, 0];
    const names = opts.names || ['Você', 'Bot Zé', 'Bot Lia', 'Bot Rafa', 'Bot Bia', 'Bot Tom'];
    const bots = opts.bots || [false, true, true, true, true, true];
    for (let i = 0; i < 6; i++) {
      const hero = HEROES[heroPick[i] % 4];
      st.players.push({
        id: i, team: i < 3 ? 0 : 1, hero: hero.id, heroIdx: heroPick[i] % 4, name: names[i], bot: !!bots[i],
        x: spawns[i][0], y: spawns[i][1], spawnX: spawns[i][0], spawnY: spawns[i][1],
        hp: hero.hp, maxHp: hero.hp, alive: true, respawn: 0, invuln: 0, stun: 0,
        facing: i < 3 ? 0 : Math.PI, carrying: 0, carryingSources: [], bombCap: 1, range: hero.bombRange, speedBonus: 0,
        shield: false, kick: false, magnet: false, abilityCd: 0, special: 0, turbo: 0,
        input: { mx: 0, my: 0, bomb: false, ability: false, special: false },
        stats: { kos: 0, falls: 0, delivered: 0, crates: 0, assists: 0, bombs: 0 },
        ai: { think: Math.random() * 0.3, path: [], tx: null, ty: null, lastHurtBy: -1 },
      });
    }
    st._rng = rng;
    return st;
  }

  const tileAt = (st, x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? TILE.SOLID : st.grid[y][x];
  const solidAt = (st, x, y) => tileAt(st, x, y) !== TILE.EMPTY;
  function bombAt(st, cx, cy) { return st.bombs.find(b => Math.floor(b.x) === cx && Math.floor(b.y) === cy); }

  // O corpo do jogador é uma AABB. A bomba só vira sólida para quem já
  // saiu completamente da casa dela; usar apenas o centro prendia o jogador
  // na borda (centro fora, canto ainda dentro) até a explosão.
  function playerOverlapsBomb(p, b) {
    const bx = Math.floor(b.x), by = Math.floor(b.y), r = PLAYER_RADIUS;
    return p.x + r > bx && p.x - r < bx + 1 && p.y + r > by && p.y - r < by + 1;
  }

  function collides(st, p, nx, ny) {
    const r = PLAYER_RADIUS;
    const corners = [[nx - r, ny - r], [nx + r, ny - r], [nx - r, ny + r], [nx + r, ny + r]];
    for (const [cx, cy] of corners) {
      const tx = Math.floor(cx), ty = Math.floor(cy);
      if (solidAt(st, tx, ty)) return true;
      const b = bombAt(st, tx, ty);
      // Quem já sobrepõe a bomba nunca fica preso nela (plantio, respawn,
      // bomba chutada ou especial). Depois de sair por completo, a mesma
      // bomba volta a bloquear a reentrada normalmente.
      if (b && !b.pass[p.id] && !playerOverlapsBomb(p, b)) return true;
    }
    return false;
  }

  function movePlayer(st, p, dt) {
    if (!p.alive || p.stun > 0) return;
    let mx = clamp(p.input.mx || 0, -1, 1), my = clamp(p.input.my || 0, -1, 1);
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    if (len < 0.08) return;
    p.facing = Math.atan2(my, mx);
    const hero = HEROES[p.heroIdx];
    let speed = hero.speed + p.speedBonus * 0.35;
    speed *= 1 - p.carrying * 0.045;
    if (p.turbo > 0) speed *= 1.55;
    // Subpassos curtos: em dt grande (cliente local) o passo único enroscava
    // nas quinas. Assistência de esquina também quando só UM eixo diagonal
    // trava: desliza em direção ao centro da faixa livre (casa atual ou a
    // seguinte na direção do input), sempre com sonda de colisão e sem
    // mudar raio/passe da bomba — o bug de ficar preso nela não volta.
    const substeps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const step = speed * dt / substeps;
    for (let i = 0; i < substeps; i++) {
      const startX = p.x, startY = p.y;
      let blockedX = false, blockedY = false;
      const nx = p.x + mx * step;
      if (!collides(st, p, nx, p.y)) p.x = nx; else blockedX = true;
      const ny = p.y + my * step;
      if (!collides(st, p, p.x, ny)) p.y = ny; else blockedY = true;
      const diag = Math.abs(mx) > 0.2 && Math.abs(my) > 0.2;
      if (blockedX && !blockedY && diag) {
        // Eixo X travado numa quina: alinhar Y ao centro da faixa livre.
        for (const cy of [Math.floor(p.y) + 0.5, Math.floor(p.y + Math.sign(my)) + 0.5]) {
          const dy = clamp(cy - p.y, -step, step);
          if (dy && Math.sign(dy) === Math.sign(my) && !collides(st, p, p.x, p.y + dy)) { p.y += dy; break; }
        }
      } else if (blockedY && !blockedX && diag) {
        for (const cx of [Math.floor(p.x) + 0.5, Math.floor(p.x + Math.sign(mx)) + 0.5]) {
          const dx = clamp(cx - p.x, -step, step);
          if (dx && Math.sign(dx) === Math.sign(mx) && !collides(st, p, p.x + dx, p.y)) { p.x += dx; break; }
        }
      } else if (blockedX && Math.abs(my) < 0.2) {
        const dy = clamp(Math.floor(p.y) + 0.5 - p.y, -step, step);
        if (dy && !collides(st, p, p.x, p.y + dy)) p.y += dy;
      } else if (blockedY && Math.abs(mx) < 0.2) {
        const dx = clamp(Math.floor(p.x) + 0.5 - p.x, -step, step);
        if (dx && !collides(st, p, p.x + dx, p.y)) p.x += dx;
      } else if (blockedX && blockedY) {
        // Trava total (diagonal ou eixo único): contorna pelo centro da
        // faixa mais próxima, nos dois sentidos perpendiculares.
        const cx = Math.floor(p.x) + 0.5, cy = Math.floor(p.y) + 0.5;
        const dx = clamp(cx - p.x, -step, step), dy = clamp(cy - p.y, -step, step);
        if (Math.abs(mx) >= Math.abs(my)) {
          if (dy && !collides(st, p, p.x, p.y + dy)) p.y += dy;
          else if (dx && !collides(st, p, p.x + dx, p.y)) p.x += dx;
        } else {
          if (dx && !collides(st, p, p.x + dx, p.y)) p.x += dx;
          else if (dy && !collides(st, p, p.x, p.y + dy)) p.y += dy;
        }
      }
      if (p.x === startX && p.y === startY) break; // encostado de frente: sem jitter
    }
    p.x = clamp(p.x, 0.4, W - 0.4); p.y = clamp(p.y, 0.4, H - 0.4);
    p.moving = true;
  }

  function plantBomb(st, p, opts) {
    opts = opts || {};
    const cx = opts.cx != null ? opts.cx : Math.floor(p.x), cy = opts.cy != null ? opts.cy : Math.floor(p.y);
    if (solidAt(st, cx, cy) || bombAt(st, cx, cy)) return false;
    const mine = st.bombs.filter(b => b.owner === p.id).length;
    if (!opts.free && mine >= p.bombCap) return false;
    const bomb = { id: st.bombs.length + Math.floor(st.t * 1000) + cx * 31 + cy, x: cx + 0.5, y: cy + 0.5, timer: opts.fuse || 2.2, range: opts.range || p.range, owner: p.id, team: p.team, pass: {}, vx: 0, vy: 0, mega: !!opts.mega, age: 0 };
    // Dono, aliados, inimigos e bots que já estejam sobrepondo a casa
    // conseguem sair; ninguém nasce preso numa bomba recém-plantada.
    for (const other of st.players) if (other.alive && playerOverlapsBomb(other, bomb)) bomb.pass[other.id] = true;
    // Bombas adjacentes do especial da Engenheira começam como saída pendente:
    // a dona pode atravessar uma delas para escapar da cruz, e o passe só
    // expira depois que ela sobrepõe e sai completamente daquela casa.
    if (!bomb.pass[p.id]) bomb.pass[p.id] = 'pending';
    st.bombs.push(bomb); if (p.stats) p.stats.bombs++;
    st.events.push({ type: 'plant', x: cx + 0.5, y: cy + 0.5, player: p.id });
    return true;
  }

  function dropLoot(st, cx, cy) {
    // Bomba é a fonte principal de brasa (v0.2.2): caixote explodido rende
    // brasa na maioria das vezes; a brasa central gratuita é rara.
    const r = st._rng();
    if (r < 0.52) st.embers.push({ x: cx + 0.5, y: cy + 0.5, amount: 1, vx: 0, vy: 0, source: 'caixote' });
    else if (r < 0.72) st.powerups.push({ x: cx + 0.5, y: cy + 0.5, type: POWERUPS[Math.floor(st._rng() * POWERUPS.length)] });
  }

  function explode(st, bomb) {
    const cx = Math.floor(bomb.x), cy = Math.floor(bomb.y);
    const cells = [[cx, cy]];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      for (let i = 1; i <= bomb.range; i++) {
        const x = cx + dx * i, y = cy + dy * i, t = tileAt(st, x, y);
        if (t === TILE.SOLID) break;
        cells.push([x, y]);
        if (t === TILE.CRATE || t === TILE.WALL) {
          if (t === TILE.CRATE) { st.telemetry.cratesDestroyed++; const owner = st.players[bomb.owner]; if (owner) { owner.stats.crates++; addSpecial(st, owner, 7); } dropLoot(st, x, y); }
          st.grid[y][x] = TILE.EMPTY;
          st.events.push({ type: 'crate', x: x + 0.5, y: y + 0.5 });
          break;
        }
      }
    }
    for (const [x, y] of cells) {
      st.flames.push({ x, y, timer: 0.45, owner: bomb.owner, team: bomb.team, hit: {} });
      const other = bombAt(st, x, y);
      if (other && other !== bomb && other.timer > 0.15) other.timer = 0.15; // cadeia
      st.embers = st.embers.filter(e => !(Math.floor(e.x) === x && Math.floor(e.y) === y && st._rng() < 0.5));
    }
    st.events.push({ type: 'explode', x: bomb.x, y: bomb.y, cells, mega: bomb.mega });
  }

  function dropEmberFree(st, p) {
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    const cells = [];
    for (let y = Math.max(1, cy - 2); y <= Math.min(H - 2, cy + 2); y++)
      for (let x = Math.max(1, cx - 2); x <= Math.min(W - 2, cx + 2); x++)
        if (!solidAt(st, x, y) && !bombAt(st, x, y)) cells.push([x, y]);
    const c = cells.length ? cells[Math.floor(st._rng() * cells.length)] : [cx, cy];
    st.embers.push({ x: c[0] + 0.5, y: c[1] + 0.5, amount: 1, vx: 0, vy: 0, source: 'queda' });
  }
  function addSpecial(st, p, amt) { p.special = clamp(p.special + amt, 0, 100); }

  function hurt(st, p, sourceId, cause) {
    if (!p.alive || p.invuln > 0 || p.turbo > 0) return;
    if (p.shield) { p.shield = false; p.invuln = 1.2; st.events.push({ type: 'shieldPop', x: p.x, y: p.y, player: p.id }); return; }
    p.hp -= 1; p.invuln = 1.1; p.ai.lastHurtBy = sourceId;
    st.events.push({ type: 'hurt', x: p.x, y: p.y, player: p.id, hp: p.hp });
    const src = st.players[sourceId];
    if (src && src.team !== p.team) addSpecial(st, src, 10);
    if (p.carrying > 0) {
      const drop = Math.min(p.carrying, 2); p.carrying -= drop;
      p.carryingSources.splice(0, drop);
      for (let i = 0; i < drop; i++) dropEmberFree(st, p);
    }
    if (p.hp <= 0) {
      p.alive = false; p.respawn = 3; p.stats.falls++;
      st.telemetry.deathsByCause[cause || 'explosao'] = (st.telemetry.deathsByCause[cause || 'explosao'] || 0) + 1;
      if (src && src.team !== p.team) { src.stats.kos++; addSpecial(st, src, 18); }
      // perde parte dos power-ups temporários
      p.bombCap = Math.max(1, p.bombCap - 1); p.range = Math.max(HEROES[p.heroIdx].bombRange, p.range - 1);
      p.speedBonus = Math.max(0, p.speedBonus - 1); p.kick = false; p.magnet = false;
      while (p.carrying > 0) { p.carrying--; p.carryingSources.shift(); dropEmberFree(st, p); }
      st.events.push({ type: 'ko', x: p.x, y: p.y, player: p.id, by: sourceId });
    }
  }

  function useAbility(st, p) {
    if (!p.alive || p.abilityCd > 0 || p.stun > 0) return;
    const id = p.hero;
    if (id === 'demolidora') {
      p.abilityCd = 7; let broke = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = Math.floor(p.x) + dx, y = Math.floor(p.y) + dy;
        if (tileAt(st, x, y) === TILE.CRATE) { st.grid[y][x] = TILE.EMPTY; broke++; p.stats.crates++; st.telemetry.cratesDestroyed++; dropLoot(st, x, y); st.events.push({ type: 'crate', x: x + 0.5, y: y + 0.5 }); }
      }
      for (const e of st.players) if (e.alive && e.team !== p.team && dist2(p.x, p.y, e.x, e.y) < 2.6) { e.stun = Math.max(e.stun, 0.9); }
      st.events.push({ type: 'ability', hero: id, x: p.x, y: p.y, player: p.id });
    } else if (id === 'corredor') {
      p.abilityCd = 5;
      const dx = Math.cos(p.facing), dy = Math.sin(p.facing);
      for (let i = 0; i < 14; i++) { const nx = p.x + dx * 0.16, ny = p.y + dy * 0.16; if (collides(st, p, nx, ny)) break; p.x = nx; p.y = ny; }
      p.invuln = Math.max(p.invuln, 0.35);
      st.events.push({ type: 'ability', hero: id, x: p.x, y: p.y, player: p.id });
    } else if (id === 'engenheira') {
      const tx = Math.floor(p.x + Math.cos(p.facing)), ty = Math.floor(p.y + Math.sin(p.facing));
      if (tileAt(st, tx, ty) === TILE.EMPTY && !bombAt(st, tx, ty) && !(ty === 5 && (tx === 1 || tx === 13)) && !st.players.some(o => o.alive && Math.floor(o.x) === tx && Math.floor(o.y) === ty) && !st.embers.some(e => Math.floor(e.x) === tx && Math.floor(e.y) === ty)) {
        p.abilityCd = 8; st.grid[ty][tx] = TILE.WALL;
        st.events.push({ type: 'ability', hero: id, x: tx + 0.5, y: ty + 0.5, player: p.id });
        setTimeoutSafe(st, 9, () => { if (st.grid[ty] && st.grid[ty][tx] === TILE.WALL) st.grid[ty][tx] = TILE.EMPTY; });
      }
    } else if (id === 'suporte') {
      p.abilityCd = 9;
      for (const a of st.players) if (a.alive && a.team === p.team && dist2(p.x, p.y, a.x, a.y) < 7.3) { a.hp = Math.min(a.maxHp, a.hp + 1); st.events.push({ type: 'heal', x: a.x, y: a.y, player: a.id }); }
      st.events.push({ type: 'ability', hero: id, x: p.x, y: p.y, player: p.id });
    }
  }
  // timers internos da simulação (sem depender de relógio real)
  function setTimeoutSafe(st, sec, fn) { (st._timers = st._timers || []).push({ at: st.t + sec, fn }); }

  function useSpecial(st, p) {
    if (!p.alive || p.special < 100 || p.stun > 0) return;
    p.special = 0;
    const id = p.hero;
    if (id === 'demolidora') plantBomb(st, p, { free: true, range: p.range + 3, fuse: 2.6, mega: true });
    else if (id === 'corredor') { p.turbo = 4; p.invuln = Math.max(p.invuln, 1.2); }
    else if (id === 'engenheira') {
      plantBomb(st, p, { free: true });
      const cx = Math.floor(p.x), cy = Math.floor(p.y);
      plantBomb(st, p, { free: true, cx: cx + 1, cy }); plantBomb(st, p, { free: true, cx: cx - 1, cy });
      plantBomb(st, p, { free: true, cx, cy: cy + 1 }); plantBomb(st, p, { free: true, cx, cy: cy - 1 });
    } else if (id === 'suporte') {
      for (const a of st.players) if (a.team === p.team) { if (a.alive) { a.hp = Math.min(a.maxHp, a.hp + 2); a.shield = true; } }
      for (const e of st.embers) if (dist2(p.x, p.y, e.x, e.y) < 30) { e.x = p.x; e.y = p.y; }
    }
    st.events.push({ type: 'special', hero: id, x: p.x, y: p.y, player: p.id });
  }

  function dangerMap(st) {
    const d = new Set();
    for (const b of st.bombs) {
      const cx = Math.floor(b.x), cy = Math.floor(b.y); d.add(cx + ',' + cy);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (let i = 1; i <= b.range; i++) { const x = cx + dx * i, y = cy + dy * i, t = tileAt(st, x, y); if (t === TILE.SOLID) break; d.add(x + ',' + y); if (t !== TILE.EMPTY) break; }
      }
    }
    for (const f of st.flames) d.add(f.x + ',' + f.y);
    return d;
  }

  function bfsPath(st, sx, sy, tx, ty, danger, avoidDanger) {
    if (sx === tx && sy === ty) return [];
    const key = (x, y) => x + ',' + y;
    const prev = new Map([[key(sx, sy), null]]); const q = [[sx, sy]];
    while (q.length) {
      const [x, y] = q.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, k = key(nx, ny);
        if (prev.has(k) || solidAt(st, nx, ny) || bombAt(st, nx, ny)) continue;
        if (avoidDanger && danger.has(k) && !(nx === tx && ny === ty)) continue;
        prev.set(k, [x, y]);
        if (nx === tx && ny === ty) { const path = []; let cur = [nx, ny]; while (cur) { path.unshift(cur); cur = prev.get(key(cur[0], cur[1])); } return path.slice(1); }
        q.push([nx, ny]);
      }
    }
    return null;
  }

  function botThink(st, p, dt) {
    p.ai.think -= dt;
    const danger = dangerMap(st);
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    const inDanger = danger.has(cx + ',' + cy);
    if (p.ai.think <= 0) {
      p.ai.think = 0.22 + st._rng() * 0.15;
      let target = null;
      const stove = p.team === 0 ? [1, 5] : [13, 5];
      if (inDanger) {
        // procura casa segura mais próxima
        let best = null, bd = 1e9;
        for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
          if (solidAt(st, x, y) || bombAt(st, x, y) || danger.has(x + ',' + y)) continue;
          const path = bfsPath(st, cx, cy, x, y, danger, false);
          if (path && path.length < bd) { bd = path.length; best = path; }
        }
        p.ai.path = best || [];
      } else if (p.carrying >= 2 || (p.carrying >= 1 && st.timeLeft < 25)) {
        p.ai.path = bfsPath(st, cx, cy, stove[0], stove[1], danger, true) || bfsPath(st, cx, cy, stove[0], stove[1], danger, false) || [];
      } else {
        // alvo: brasa/power-up próximo, senão centro, senão caixote
        const items = [...st.embers.map(e => [Math.floor(e.x), Math.floor(e.y)]), ...st.powerups.map(e => [Math.floor(e.x), Math.floor(e.y)])];
        items.sort((a, b) => dist2(p.x, p.y, a[0], a[1]) - dist2(p.x, p.y, b[0], b[1]));
        for (const it of items.slice(0, 4)) { const path = bfsPath(st, cx, cy, it[0], it[1], danger, true); if (path) { target = path; break; } }
        if (!target) target = bfsPath(st, cx, cy, 7, 5, danger, true);
        if (!target) { // abre caminho explodindo caixote próximo
          outer: for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (st.grid[y][x] === TILE.CRATE) {
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const path = bfsPath(st, cx, cy, x + dx, y + dy, danger, true); if (path) { target = path; break outer; } }
          }
        }
        p.ai.path = target || [];
        // plantar bomba: perto de caixote ou inimigo, com rota de fuga
        const nearCrate = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => tileAt(st, cx + dx, cy + dy) === TILE.CRATE);
        const nearEnemy = st.players.some(e => e.alive && e.team !== p.team && dist2(p.x, p.y, e.x, e.y) < 4.5);
        if ((nearCrate || nearEnemy) && st._rng() < 0.75) {
          // simula perigo da própria bomba para garantir fuga
          const fake = { x: cx + 0.5, y: cy + 0.5, range: p.range };
          st.bombs.push(fake); const d2 = dangerMap(st); st.bombs.pop();
          let escape = false;
          for (let y = 1; y < H - 1 && !escape; y++) for (let x = 1; x < W - 1; x++) {
            if (solidAt(st, x, y) || d2.has(x + ',' + y)) continue;
            const path = bfsPath(st, cx, cy, x, y, d2, false);
            if (path && path.length <= 4) { escape = true; break; }
          }
          if (escape) p.input.bomb = true;
        }
        if (p.special >= 100 && st._rng() < 0.5) p.input.special = true;
        if (p.abilityCd <= 0 && st._rng() < 0.18) p.input.ability = true;
      }
    }
    // seguir caminho
    p.input.mx = 0; p.input.my = 0;
    if (p.ai.path && p.ai.path.length) {
      const [tx, ty] = p.ai.path[0];
      const dx = tx + 0.5 - p.x, dy = ty + 0.5 - p.y;
      if (Math.hypot(dx, dy) < 0.14) p.ai.path.shift();
      else { const l = Math.hypot(dx, dy); p.input.mx = dx / l; p.input.my = dy / l; }
    }
  }

  function step(st, dt) {
    st.events = [];
    if (st.phase === 'finished') return st;
    if (st.phase === 'countdown') { st.countdown -= dt; if (st.countdown <= 0) { st.phase = 'playing'; st.telemetry.startedAt = st.t; st.events.push({ type: 'start' }); } return st; }
    st.t += dt; st.timeLeft -= dt;
    if (st._timers) { const due = st._timers.filter(x => x.at <= st.t); st._timers = st._timers.filter(x => x.at > st.t); due.forEach(x => x.fn()); }
    if (st.timeLeft <= 0) {
      if (st.score[0] === st.score[1] && !st.suddenDeath) { st.suddenDeath = true; st.timeLeft = 30; st.events.push({ type: 'sudden' }); }
      else { finish(st); return st; }
    }
    // regeneração parcial de caixotes para o labirinto não sumir no fim
    st.regenTimer -= dt;
    if (st.regenTimer <= 0 && st.timeLeft > 25) {
      st.regenTimer = 40; let placed = 0;
      for (let tries = 0; tries < 80 && placed < 8; tries++) {
        const x = 2 + Math.floor(st._rng() * 11), y = 1 + Math.floor(st._rng() * 9);
        if (st.grid[y][x] === TILE.EMPTY && !bombAt(st, x, y) && !st.players.some(o => o.alive && Math.abs(o.x - x - 0.5) < 1.6 && Math.abs(o.y - y - 0.5) < 1.6)) {
          st.grid[y][x] = TILE.CRATE; st.grid[y][W - 1 - x] = TILE.CRATE; placed++;
          st.events.push({ type: 'crate', x: x + 0.5, y: y + 0.5 });
        }
      }
      if (placed) st.events.push({ type: 'regen' });
    }
    // brasa central periódica
    st.centerTimer -= dt;
    if (st.centerTimer <= 0) {
      // Brasa central rara e sem empilhar: se já há uma esperando perto do
      // centro, tenta de novo em 4s em vez de acumular farm gratuito.
      if (st.embers.some(e => Math.hypot(e.x - 7.5, e.y - 5.5) < 1.5)) st.centerTimer = 4;
      else { st.centerTimer = 20; st.embers.push({ x: 7.5, y: 5.5, amount: 1, vx: 0, vy: 0, source: 'centro' }); st.events.push({ type: 'centerEmber', x: 7.5, y: 5.5 }); }
    }

    for (const p of st.players) {
      p.moving = false;
      if (p.invuln > 0) p.invuln -= dt;
      if (p.stun > 0) p.stun -= dt;
      if (p.abilityCd > 0) p.abilityCd -= dt;
      if (p.turbo > 0) p.turbo -= dt;
      if (!p.alive) {
        p.respawn -= dt;
        if (p.respawn <= 0) { p.alive = true; p.hp = p.maxHp; p.x = p.spawnX; p.y = p.spawnY; p.invuln = 1.5; st.events.push({ type: 'respawn', x: p.x, y: p.y, player: p.id }); }
        continue;
      }
      if (p.bot) botThink(st, p, dt);
      movePlayer(st, p, dt);
      if (p.input.bomb) { plantBomb(st, p); p.input.bomb = false; }
      if (p.input.ability) { useAbility(st, p); p.input.ability = false; }
      if (p.input.special) { useSpecial(st, p); p.input.special = false; }
      // chute de bomba: encostar andando em direção a uma bomba já sólida.
      // O centro do jogador fica a ~0,8 do centro da bomba quando os corpos
      // se tocam, então o gatilho precisa considerar a AABB, não só 0,42.
      if (p.kick) for (const b of st.bombs) {
        const toBombX = b.x - p.x, toBombY = b.y - p.y;
        const toward = (p.input.mx || 0) * toBombX + (p.input.my || 0) * toBombY;
        if (!b.pass[p.id] && dist2(p.x, p.y, b.x, b.y) < 0.86 ** 2 && toward > 0.35 && b.vx === 0 && b.vy === 0 && (b.owner !== p.id || (b.age || 0) > 0.6)) {
          const dx = Math.abs(p.input.mx || 0) >= Math.abs(p.input.my || 0) ? Math.sign(p.input.mx) : 0;
          const dy = dx === 0 ? Math.sign(p.input.my) : 0;
          if (!dx && !dy) continue;
          b.vx = dx * 6; b.vy = dy * 6; st.events.push({ type: 'kick', x: b.x, y: b.y });
        }
      }
    }
    // bombas: pavio, chute, pass-through
    for (const b of st.bombs) {
      b.timer -= dt; b.age = (b.age || 0) + dt;
      if (b.vx || b.vy) {
        const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
        if (solidAt(st, Math.floor(nx + Math.sign(b.vx) * 0.4), Math.floor(ny + Math.sign(b.vy) * 0.4)) || bombAt(st, Math.floor(nx), Math.floor(ny)) && bombAt(st, Math.floor(nx), Math.floor(ny)) !== b) { b.vx = 0; b.vy = 0; b.x = Math.floor(b.x) + 0.5; b.y = Math.floor(b.y) + 0.5; }
        else { b.x = nx; b.y = ny; }
      }
      // Pass-through expira só quando a AABB inteira sai da casa. Se uma
      // bomba chutada parar/sobrepor alguém, concede saída em vez de prender.
      for (const p of st.players) {
        if (!p.alive) { delete b.pass[p.id]; continue; }
        if (playerOverlapsBomb(p, b)) b.pass[p.id] = true;
        else if (b.pass[p.id] === true) delete b.pass[p.id];
      }
    }
    const exploding = st.bombs.filter(b => b.timer <= 0);
    st.bombs = st.bombs.filter(b => b.timer > 0);
    for (const b of exploding) explode(st, b);
    // chamas causam dano (sem fogo amigo em aliados; quem plantou sofre)
    for (const f of st.flames) {
      f.timer -= dt;
      for (const p of st.players) {
        if (!p.alive || f.hit[p.id]) continue;
        if (Math.floor(p.x) === f.x && Math.floor(p.y) === f.y) {
          if (p.team === f.team && p.id !== f.owner) continue; // sem fogo amigo
          f.hit[p.id] = true; hurt(st, p, f.owner, 'explosao');
        }
      }
    }
    st.flames = st.flames.filter(f => f.timer > 0);
    // brasas: ímã, coleta, entrega
    for (const p of st.players) {
      if (!p.alive) continue;
      for (const e of st.embers) {
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (p.magnet && d < 2.2 && d > 0.01) { e.x += (p.x - e.x) * dt * 4; e.y += (p.y - e.y) * dt * 4; }
      }
      st.embers = st.embers.filter(e => {
        if (p.carrying < 3 && Math.hypot(p.x - e.x, p.y - e.y) < 0.55) { p.carrying += e.amount; for (let i = 0; i < e.amount; i++) p.carryingSources.push(e.source || 'outra'); addSpecial(st, p, 6); st.events.push({ type: 'pickEmber', x: e.x, y: e.y, player: p.id }); return false; }
        return true;
      });
      st.powerups = st.powerups.filter(pu => {
        if (Math.hypot(p.x - pu.x, p.y - pu.y) < 0.55) {
          applyPowerup(st, p, pu.type); st.telemetry.powerupsTaken++;
          st.events.push({ type: 'powerup', x: pu.x, y: pu.y, player: p.id, kind: pu.type });
          return false;
        }
        return true;
      });
      const stove = p.team === 0 ? [1.5, 5.5] : [13.5, 5.5];
      if (p.carrying > 0 && Math.hypot(p.x - stove[0], p.y - stove[1]) < 1.15) {
        st.score[p.team] += p.carrying; p.stats.delivered += p.carrying; st.telemetry.deliveries += p.carrying;
        for (const src of p.carryingSources) st.telemetry.deliveredBySource[src] = (st.telemetry.deliveredBySource[src] || 0) + 1;
        p.carryingSources = [];
        addSpecial(st, p, 14 * p.carrying);
        st.events.push({ type: 'deliver', x: stove[0], y: stove[1], player: p.id, amount: p.carrying, team: p.team });
        p.carrying = 0;
        if (st.suddenDeath) { finish(st); return st; }
      }
    }
    return st;
  }

  function applyPowerup(st, p, type) {
    if (type === 'bomb') p.bombCap = Math.min(4, p.bombCap + 1);
    else if (type === 'range') p.range = Math.min(6, p.range + 1);
    else if (type === 'speed') p.speedBonus = Math.min(3, p.speedBonus + 1);
    else if (type === 'shield') p.shield = true;
    else if (type === 'kick') p.kick = true;
    else if (type === 'magnet') p.magnet = true;
  }

  function finish(st) {
    st.phase = 'finished';
    st.winner = st.score[0] === st.score[1] ? -1 : (st.score[0] > st.score[1] ? 0 : 1);
    st.events.push({ type: 'finish', winner: st.winner, score: [...st.score] });
  }

  function snapshot(st) {
    return {
      t: st.t, timeLeft: Math.max(0, st.timeLeft), phase: st.phase, countdown: st.countdown, suddenDeath: st.suddenDeath,
      winner: st.winner, grid: st.grid, score: st.score,
      players: st.players.map(p => ({ id: p.id, team: p.team, heroIdx: p.heroIdx, name: p.name, bot: p.bot, x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, alive: p.alive, respawn: p.respawn, invuln: p.invuln, stun: p.stun, facing: p.facing, carrying: p.carrying, shield: p.shield, kick: p.kick, magnet: p.magnet, bombCap: p.bombCap, range: p.range, speedBonus: p.speedBonus, special: p.special, abilityCd: p.abilityCd, moving: !!p.moving, stats: p.stats })),
      bombs: st.bombs.map(b => ({ x: b.x, y: b.y, timer: b.timer, range: b.range, owner: b.owner, mega: b.mega })),
      flames: st.flames.map(f => ({ x: f.x, y: f.y, timer: f.timer })),
      embers: st.embers, powerups: st.powerups, events: st.events,
    };
  }

  return { W, H, TILE, HEROES, POWERUPS, POWER_LABEL, createMatch, step, snapshot, plantBomb, hurt, applyPowerup, dangerMap };
});
