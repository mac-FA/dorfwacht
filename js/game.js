'use strict';

// ===============================================================
// Dorfwacht – rundenbasiertes Taktik-Puzzle
// ===============================================================

// ---------- Hilfsfunktionen ----------
const $ = (id) => document.getElementById(id);
const key = (x, y) => x + ',' + y;
const inBoard = (x, y) => x >= 0 && x < GRID_W && y >= 0 && y < GRID_H;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (arr) => arr[Math.floor(Math.random() * arr.length)];
function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Zustand ----------
let S = null; // Laufzustand (Run)
const UI = {
  menuSquad: 0, menuDiff: 1,
  selU: null, selE: null,
  targeting: false, targets: [], rays: [],
  busy: false, attackingId: null,
  confirmEnd: false, confirmTimer: null,
};

const tileAt = (x, y) => S.grid[y][x];
const unitAt = (x, y) => S.units.find((u) => u.x === x && u.y === y);
const enemyAt = (x, y) => S.enemies.find((e) => e.x === x && e.y === y);
const entityAt = (x, y) => unitAt(x, y) || enemyAt(x, y);
const selUnit = () => S.units.find((u) => u.key === UI.selU) || null;
const selEnemy = () => S.enemies.find((e) => e.id === UI.selE) || null;

// ---------- Sound ----------
let audioCtx = null;
let soundOn = localStorage.getItem('dorfwacht_sound') !== 'off';
function tone(freq, dur, type, vol, slide) {
  const t = audioCtx.currentTime;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.linearRampToValueAtTime(freq + slide, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(audioCtx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function sfx(kind) {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const P = {
      move:   [340, 0.07, 'sine', 0.03, 60],
      select: [520, 0.05, 'sine', 0.025, 0],
      hit:    [150, 0.14, 'square', 0.05, -40],
      push:   [500, 0.08, 'triangle', 0.04, -150],
      rock:   [95, 0.18, 'sawtooth', 0.05, -30],
      splash: [750, 0.25, 'sine', 0.04, -500],
      house:  [110, 0.35, 'sawtooth', 0.06, -50],
      heal:   [440, 0.12, 'sine', 0.035, 180],
      build:  [220, 0.12, 'square', 0.035, 40],
      spawn:  [180, 0.2, 'triangle', 0.04, 120],
    };
    if (kind === 'win') { [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'sine', 0.045, 0), i * 120)); return; }
    if (kind === 'lose') { [330, 262, 220, 165].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'triangle', 0.05, -20), i * 160)); return; }
    const p = P[kind]; if (p) tone(...p);
  } catch (e) { /* Audio nicht verfügbar */ }
}

// ---------- Bildschirme ----------
function showScreen(name) {
  for (const s of ['menu', 'battle', 'inter', 'end']) {
    $('screen-' + s).classList.toggle('hidden', s !== name);
  }
}

// ---------- Neuer Lauf ----------
function startRun() {
  const diff = DIFFICULTIES[UI.menuDiff];
  S = {
    squadIdx: UI.menuSquad,
    diff,
    dorfleben: diff.life,
    battle: 1,
    round: 1,
    stats: { kills: 0 },
    nextId: 1,
    grid: null, units: [], enemies: [], spawns: [],
    snapshot: null, over: null,
  };
  localStorage.setItem('dorfwacht_last', JSON.stringify({ squad: UI.menuSquad, diff: UI.menuDiff }));
  startBattle();
}

function makeUnits() {
  return SQUADS[S.squadIdx].units.map((def) => ({
    key: def.key, name: def.name, icon: def.icon,
    hp: def.hp, maxHp: def.hp, move: def.move,
    weapon: def.weapon, isUnit: true,
    x: 0, y: 0, moved: false, acted: false,
  }));
}

function spawnEnemy(typeKey, elite, x, y) {
  const t = ENEMY_TYPES[typeKey];
  S.enemies.push({
    id: S.nextId++, type: typeKey, isEnemy: true, elite,
    name: (elite ? 'Alpha-' : '') + t.name, icon: t.icon,
    hp: t.hp + (elite ? 2 : 0), maxHp: t.hp + (elite ? 2 : 0),
    move: t.move, atk: t.atk + (elite ? 1 : 0), kind: t.kind,
    x, y, intent: null,
  });
}

// ---------- Kartenerzeugung ----------
function genMap() {
  const cfg = S.cfg;
  for (let tries = 0; tries < 120; tries++) {
    const grid = [];
    for (let y = 0; y < GRID_H; y++) {
      const row = [];
      for (let x = 0; x < GRID_W; x++) row.push({ type: 'grass', hp: 0 });
      grid.push(row);
    }
    const free = (x, y) => grid[y][x].type === 'grass';
    // Häuser: mittlerer Bereich
    const houseCand = [];
    for (let y = 2; y <= 4; y++) for (let x = 1; x <= 5; x++) houseCand.push([x, y]);
    const houses = shuffled(houseCand).slice(0, cfg.houseCount);
    for (const [x, y] of houses) grid[y][x] = { type: 'house', hp: HOUSE_HP };
    // Wasser: kleiner Tümpel
    if (cfg.waterCount > 0) {
      const seedCand = [];
      for (let y = 1; y <= 5; y++) for (let x = 0; x < GRID_W; x++) if (free(x, y)) seedCand.push([x, y]);
      let pool = [rnd(seedCand)];
      grid[pool[0][1]][pool[0][0]] = { type: 'water', hp: 0 };
      while (pool.length < cfg.waterCount) {
        const [bx, by] = rnd(pool);
        const opts = DIRS.map((d) => [bx + d.dx, by + d.dy])
          .filter(([x, y]) => inBoard(x, y) && free(x, y) && y >= 1 && y <= 5);
        if (!opts.length) break;
        const [nx, ny] = rnd(opts);
        grid[ny][nx] = { type: 'water', hp: 0 };
        pool.push([nx, ny]);
      }
    }
    // Felsen
    const rockCand = [];
    for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) if (free(x, y)) rockCand.push([x, y]);
    for (const [x, y] of shuffled(rockCand).slice(0, cfg.rockCount)) grid[y][x] = { type: 'rock', hp: 0 };
    // Prüfen: Erreichbarkeit von der unteren Kante aus
    if (validMap(grid, cfg)) { S.grid = grid; return; }
  }
  // Notfall: karge Karte ohne Hindernisse
  const grid = [];
  for (let y = 0; y < GRID_H; y++) {
    const row = [];
    for (let x = 0; x < GRID_W; x++) row.push({ type: 'grass', hp: 0 });
    grid.push(row);
  }
  for (let i = 0; i < cfg.houseCount; i++) grid[3][1 + i] = { type: 'house', hp: HOUSE_HP };
  S.grid = grid;
}

function validMap(grid, cfg) {
  // Flutung über Gras von der untersten Reihe
  const seen = new Set();
  const q = [];
  for (let x = 0; x < GRID_W; x++) {
    if (grid[6][x].type === 'grass') { q.push([x, 6]); seen.add(key(x, 6)); }
  }
  while (q.length) {
    const [x, y] = q.shift();
    for (const d of DIRS) {
      const nx = x + d.dx, ny = y + d.dy;
      if (!inBoard(nx, ny) || seen.has(key(nx, ny))) continue;
      if (grid[ny][nx].type !== 'grass') continue;
      seen.add(key(nx, ny)); q.push([nx, ny]);
    }
  }
  if (seen.size < 22) return false;
  // Startplätze unten (3 Wächter)
  let bottom = 0;
  for (let y = 5; y <= 6; y++) for (let x = 0; x < GRID_W; x++) if (seen.has(key(x, y))) bottom++;
  if (bottom < 3) return false;
  // Feind-Startplätze oben
  let top = 0;
  for (let y = 0; y <= 1; y++) for (let x = 0; x < GRID_W; x++) if (seen.has(key(x, y))) top++;
  if (top < cfg.initial.length) return false;
  // Jedes Haus muss mind. 1 erreichbaren Gras-Nachbarn haben
  for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) {
    if (grid[y][x].type !== 'house') continue;
    const ok = DIRS.some((d) => inBoard(x + d.dx, y + d.dy) && seen.has(key(x + d.dx, y + d.dy)));
    if (!ok) return false;
  }
  return true;
}

// ---------- Gefecht starten ----------
function startBattle() {
  S.cfg = battleConfig(S.battle);
  S.enemies = []; S.spawns = []; S.over = null; S.round = 1;
  genMap();
  // Wächter unten platzieren
  S.units = makeUnits();
  const starts = [];
  for (let y = 6; y >= 5; y--) for (let x = 0; x < GRID_W; x++) {
    if (tileAt(x, y).type === 'grass') starts.push([x, y]);
  }
  const picked = shuffled(starts).slice(0, 3);
  S.units.forEach((u, i) => { u.x = picked[i][0]; u.y = picked[i][1]; });
  // Anfangsfeinde oben
  const tops = [];
  for (let y = 0; y <= 1; y++) for (let x = 0; x < GRID_W; x++) {
    if (tileAt(x, y).type === 'grass' && !entityAt(x, y)) tops.push([x, y]);
  }
  const spots = shuffled(tops);
  S.cfg.initial.forEach((typeKey, i) => {
    if (spots[i]) spawnEnemy(typeKey, Math.random() < S.cfg.eliteChance, spots[i][0], spots[i][1]);
  });
  // Runde 1 ist eine Aufstellungsrunde: Die Tiere nähern sich erst nach deinem ersten Zug.
  planSpawns();
  takeSnapshot();
  clearSelection();
  UI.busy = false;
  showScreen('battle');
  render();
}

// ---------- Feind-KI ----------
function enemyReachable(e) {
  const res = [{ x: e.x, y: e.y }];
  const dist = { [key(e.x, e.y)]: 0 };
  const q = [[e.x, e.y]];
  while (q.length) {
    const [x, y] = q.shift();
    const d0 = dist[key(x, y)];
    if (d0 >= e.move) continue;
    for (const d of DIRS) {
      const nx = x + d.dx, ny = y + d.dy;
      if (!inBoard(nx, ny) || key(nx, ny) in dist) continue;
      if (tileAt(nx, ny).type !== 'grass') continue;
      if (entityAt(nx, ny)) continue;
      dist[key(nx, ny)] = d0 + 1;
      q.push([nx, ny]);
      res.push({ x: nx, y: ny });
    }
  }
  return res;
}

function scoreCell(e, x, y, di) {
  const d = DIRS[di];
  if (e.kind === 'melee') {
    const tx = x + d.dx, ty = y + d.dy;
    if (!inBoard(tx, ty)) return 0;
    const t = tileAt(tx, ty);
    if (t.type === 'house') return 9 + Math.random();
    const u = unitAt(tx, ty);
    if (u) return 7 + Math.random();
    return 0;
  }
  // Fernkampf: Strahl vom Kandidatenfeld aus (eigene alte Position zählt als frei)
  let cx = x + d.dx, cy = y + d.dy;
  while (inBoard(cx, cy)) {
    const en = enemyAt(cx, cy);
    if (en === e) { cx += d.dx; cy += d.dy; continue; }
    const t = tileAt(cx, cy);
    if (t.type === 'house') return 9 + Math.random();
    if (t.type === 'rock' || t.type === 'ruin') return 0;
    const u = unitAt(cx, cy);
    if (u) return 7 + Math.random();
    if (en) return 0; // anderes Tier im Weg
    cx += d.dx; cy += d.dy;
  }
  return 0;
}

function nearestTargetDist(x, y) {
  let best = 99;
  for (let ty = 0; ty < GRID_H; ty++) for (let tx = 0; tx < GRID_W; tx++) {
    if (tileAt(tx, ty).type === 'house') best = Math.min(best, Math.abs(tx - x) + Math.abs(ty - y));
  }
  for (const u of S.units) best = Math.min(best, Math.abs(u.x - x) + Math.abs(u.y - y));
  return best;
}

function planEnemies() {
  for (const e of S.enemies) {
    const cells = enemyReachable(e);
    let best = null;
    for (const c of cells) {
      for (let di = 0; di < 4; di++) {
        const sc = scoreCell(e, c.x, c.y, di);
        if (sc > 0 && (!best || sc > best.sc)) best = { x: c.x, y: c.y, di, sc };
      }
    }
    if (best) {
      e.x = best.x; e.y = best.y;
      e.intent = { dir: best.di };
    } else {
      let bc = null;
      for (const c of cells) {
        const dd = nearestTargetDist(c.x, c.y) + Math.random() * 0.3;
        if (!bc || dd < bc.dd) bc = { ...c, dd };
      }
      if (bc) { e.x = bc.x; e.y = bc.y; }
      e.intent = null;
    }
  }
}

function planSpawns() {
  if (S.round >= ROUNDS_PER_BATTLE) return; // letzte Runde: nichts gräbt mehr
  const room = MAX_ENEMIES - (S.enemies.length + S.spawns.length);
  const n = Math.min(S.cfg.spawnsPerRound, Math.max(0, room));
  const cand = [];
  for (let y = 0; y <= 5; y++) for (let x = 0; x < GRID_W; x++) {
    if (tileAt(x, y).type !== 'grass') continue;
    if (entityAt(x, y)) continue;
    if (S.spawns.some((s) => s.x === x && s.y === y)) continue;
    cand.push([x, y]);
  }
  for (const [x, y] of shuffled(cand).slice(0, n)) {
    S.spawns.push({ x, y, type: rnd(S.cfg.spawnPool), elite: Math.random() < S.cfg.eliteChance });
  }
}

// ---------- Angriffsvorschau (rote Felder) ----------
function threatTiles() {
  const list = [];
  for (const e of S.enemies) {
    if (!e.intent) continue;
    const d = DIRS[e.intent.dir];
    if (e.kind === 'melee') {
      const x = e.x + d.dx, y = e.y + d.dy;
      if (inBoard(x, y)) list.push({ x, y, impact: true, e });
    } else {
      let x = e.x + d.dx, y = e.y + d.dy;
      while (inBoard(x, y)) {
        const t = tileAt(x, y);
        const blocked = !!entityAt(x, y) || t.type === 'rock' || t.type === 'house' || t.type === 'ruin';
        list.push({ x, y, impact: blocked, e });
        if (blocked) break;
        x += d.dx; y += d.dy;
      }
    }
  }
  return list;
}

// ---------- Schaden & Schieben ----------
function setOver(reason) { if (!S.over) S.over = reason; }

function removeEntity(ent) {
  if (ent.isEnemy) {
    S.enemies = S.enemies.filter((e) => e !== ent);
    S.stats.kills++;
  } else {
    S.units = S.units.filter((u) => u !== ent);
    if (UI.selU === ent.key) UI.selU = null;
    if (S.units.length === 0) setOver('units');
  }
}

function hurt(ent, dmg) {
  ent.hp -= dmg;
  floatText(ent.x, ent.y, '-' + dmg, 'dmg');
  sfx('hit');
  if (ent.hp <= 0) {
    floatText(ent.x, ent.y, ent.isEnemy ? '💨' : '💫', 'death');
    removeEntity(ent);
  }
}

function drown(ent) {
  floatText(ent.x, ent.y, '💦', 'splash');
  sfx('splash');
  removeEntity(ent);
}

function smashRock(x, y) {
  tileAt(x, y).type = 'grass';
  floatText(x, y, '💥', 'rockhit');
  sfx('rock');
}

function damageHouse(x, y, dmg) {
  const t = tileAt(x, y);
  const loss = Math.min(dmg, t.hp);
  t.hp -= dmg;
  S.dorfleben = Math.max(0, S.dorfleben - loss);
  floatText(x, y, '-' + loss + ' ❤️', 'house');
  sfx('house');
  if (t.hp <= 0) t.type = 'ruin';
  if (S.dorfleben <= 0) setOver('village');
}

// Allgemeiner Treffer (Feind-Angriffe): trifft, was auch immer dort steht
function applyDamage(x, y, dmg) {
  const ent = entityAt(x, y);
  if (ent) { hurt(ent, dmg); return; }
  const t = tileAt(x, y);
  if (t.type === 'rock') { smashRock(x, y); return; }
  if (t.type === 'house') { damageHouse(x, y, dmg); return; }
  floatText(x, y, '·', 'miss');
}

// Spieler-Treffer: Häuser sind ausgenommen (Zielwahl verhindert das)
function hitCell(x, y, dmg) {
  const ent = entityAt(x, y);
  if (ent) { hurt(ent, dmg); return; }
  if (tileAt(x, y).type === 'rock') smashRock(x, y);
}

function pushEntity(ent, di) {
  const d = DIRS[di];
  const nx = ent.x + d.dx, ny = ent.y + d.dy;
  if (!inBoard(nx, ny)) return; // Spielfeldrand: bleibt stehen
  const other = entityAt(nx, ny);
  if (other) { // Zusammenstoß: beide 1 Schaden
    hurt(ent, 1);
    hurt(other, 1);
    return;
  }
  const t = tileAt(nx, ny);
  if (t.type === 'rock') { hurt(ent, 1); smashRock(nx, ny); return; }
  if (t.type === 'house' || t.type === 'ruin') { hurt(ent, 1); return; }
  ent.x = nx; ent.y = ny;
  sfx('push');
  if (t.type === 'water') drown(ent);
}

// ---------- Wächter: Bewegung ----------
function unitMoves(u) {
  const res = [];
  const dist = { [key(u.x, u.y)]: 0 };
  const q = [[u.x, u.y]];
  while (q.length) {
    const [x, y] = q.shift();
    const d0 = dist[key(x, y)];
    if (d0 >= u.move) continue;
    for (const d of DIRS) {
      const nx = x + d.dx, ny = y + d.dy;
      if (!inBoard(nx, ny) || key(nx, ny) in dist) continue;
      if (tileAt(nx, ny).type !== 'grass') continue;
      if (enemyAt(nx, ny)) continue; // Tiere blockieren
      dist[key(nx, ny)] = d0 + 1;
      q.push([nx, ny]);
      if (!unitAt(nx, ny)) res.push({ x: nx, y: ny }); // durch Freunde hindurch, nicht darauf
    }
  }
  return res;
}

// ---------- Wächter: Ziele ----------
function computeTargets(u) {
  const w = u.weapon;
  const targets = [];
  const rays = [];
  const T = (x, y, extra = {}) => targets.push({ x, y, ...extra });

  if (w.type === 'melee') {
    DIRS.forEach((d, di) => {
      const x = u.x + d.dx, y = u.y + d.dy;
      if (!inBoard(x, y)) return;
      if (entityAt(x, y) || tileAt(x, y).type === 'rock') T(x, y, { dir: di });
    });
  } else if (w.type === 'line') {
    DIRS.forEach((d, di) => {
      let x = u.x + d.dx, y = u.y + d.dy;
      const path = [];
      while (inBoard(x, y)) {
        const t = tileAt(x, y);
        if (t.type === 'house' || t.type === 'ruin') break; // nie aufs Dorf schießen
        if (entityAt(x, y) || t.type === 'rock') {
          rays.push(...path);
          T(x, y, { dir: di });
          break;
        }
        path.push({ x, y });
        x += d.dx; y += d.dy;
      }
    });
  } else if (w.type === 'artillery') {
    DIRS.forEach((d, di) => {
      for (let s = 2; ; s++) {
        const x = u.x + d.dx * s, y = u.y + d.dy * s;
        if (!inBoard(x, y)) break;
        const t = tileAt(x, y);
        if (t.type === 'house' || t.type === 'ruin' || t.type === 'water') continue;
        T(x, y, { dir: di });
      }
    });
  } else if (w.type === 'charge') {
    DIRS.forEach((d, di) => {
      let px = u.x, py = u.y;
      let x = u.x + d.dx, y = u.y + d.dy;
      while (inBoard(x, y)) {
        const t = tileAt(x, y);
        if (t.type === 'water' || t.type === 'house' || t.type === 'ruin') break;
        if (entityAt(x, y) || t.type === 'rock') { T(x, y, { dir: di, destX: px, destY: py }); break; }
        px = x; py = y;
        x += d.dx; y += d.dy;
      }
    });
  } else if (w.type === 'wind') {
    DIRS.forEach((d) => {
      const x = u.x + d.dx, y = u.y + d.dy;
      if (inBoard(x, y) && entityAt(x, y)) T(x, y, { all: true });
    });
  } else if (w.type === 'pull') {
    DIRS.forEach((d, di) => {
      let s = 1, x = u.x + d.dx, y = u.y + d.dy;
      while (inBoard(x, y)) {
        const t = tileAt(x, y);
        if (t.type === 'rock' || t.type === 'house' || t.type === 'ruin') break;
        const ent = entityAt(x, y);
        if (ent) { if (s >= 2) { for (let i = 1; i < s; i++) rays.push({ x: u.x + d.dx * i, y: u.y + d.dy * i }); T(x, y, { dir: di }); } break; }
        s++; x += d.dx; y += d.dy;
      }
    });
  } else if (w.type === 'summon') {
    for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) {
      const md = Math.abs(x - u.x) + Math.abs(y - u.y);
      if (md >= 1 && md <= 2 && tileAt(x, y).type === 'grass' && !entityAt(x, y)) T(x, y, {});
    }
  }
  return { targets, rays };
}

function executeAttack(u, tgt) {
  const w = u.weapon;
  if (w.type === 'melee' || w.type === 'line') {
    hitCell(tgt.x, tgt.y, w.dmg);
    if (w.push) {
      const ent = entityAt(tgt.x, tgt.y);
      if (ent) pushEntity(ent, tgt.dir);
    }
  } else if (w.type === 'artillery') {
    hitCell(tgt.x, tgt.y, w.dmg);
    sfx('rock');
    if (w.pushNeighbors) {
      DIRS.forEach((d, di) => {
        const nx = tgt.x + d.dx, ny = tgt.y + d.dy;
        if (!inBoard(nx, ny)) return;
        const ent = entityAt(nx, ny);
        if (ent) pushEntity(ent, di);
      });
    }
  } else if (w.type === 'charge') {
    u.x = tgt.destX; u.y = tgt.destY;
    hitCell(tgt.x, tgt.y, w.dmg);
    if (w.push) {
      const ent = entityAt(tgt.x, tgt.y);
      if (ent) pushEntity(ent, tgt.dir);
    }
  } else if (w.type === 'wind') {
    DIRS.forEach((d, di) => {
      const nx = u.x + d.dx, ny = u.y + d.dy;
      if (!inBoard(nx, ny)) return;
      const ent = entityAt(nx, ny);
      if (ent) pushEntity(ent, di);
    });
  } else if (w.type === 'pull') {
    const ent = entityAt(tgt.x, tgt.y);
    if (ent) {
      const d = DIRS[tgt.dir];
      ent.x = u.x + d.dx; ent.y = u.y + d.dy;
      sfx('push');
      if (tileAt(ent.x, ent.y).type === 'water') drown(ent);
    }
  } else if (w.type === 'summon') {
    tileAt(tgt.x, tgt.y).type = 'rock';
    sfx('build');
    const before = S.spawns.length;
    S.spawns = S.spawns.filter((sp) => !(sp.x === tgt.x && sp.y === tgt.y));
    if (S.spawns.length < before) floatText(tgt.x, tgt.y, 'Verschüttet!', 'info');
  }
  u.acted = true; u.moved = true;
  UI.targeting = false; UI.targets = []; UI.rays = [];
  afterPlayerAction();
}

function afterPlayerAction() {
  if (S.over) { render(); setTimeout(() => finishRun(false), 700); return; }
  if (S.enemies.length === 0 && S.spawns.length === 0) {
    render();
    setTimeout(() => battleWon(), 700);
    return;
  }
  render();
}

// ---------- Rundenauflösung ----------
function takeSnapshot() {
  S.snapshot = structuredClone({
    grid: S.grid, units: S.units, enemies: S.enemies,
    spawns: S.spawns, dorfleben: S.dorfleben,
  });
}

function resetTurn() {
  if (UI.busy || !S || S.over) return;
  const s = structuredClone(S.snapshot);
  S.grid = s.grid; S.units = s.units; S.enemies = s.enemies;
  S.spawns = s.spawns; S.dorfleben = s.dorfleben;
  clearSelection();
  sfx('select');
  render();
}

async function resolveEnemyAttacks() {
  const order = [...S.enemies];
  for (const e of order) {
    if (!S.enemies.includes(e) || !e.intent) continue;
    const di = e.intent.dir;
    UI.attackingId = e.id;
    render();
    await sleep(360);
    const d = DIRS[di];
    if (e.kind === 'melee') {
      const tx = e.x + d.dx, ty = e.y + d.dy;
      if (inBoard(tx, ty)) applyDamage(tx, ty, e.atk);
    } else {
      let x = e.x + d.dx, y = e.y + d.dy;
      while (inBoard(x, y)) {
        const ent = entityAt(x, y);
        if (ent) { hurt(ent, e.atk); break; }
        const t = tileAt(x, y);
        if (t.type === 'rock') { smashRock(x, y); break; }
        if (t.type === 'house') { damageHouse(x, y, e.atk); break; }
        if (t.type === 'ruin') break;
        x += d.dx; y += d.dy;
      }
    }
    e.intent = null;
    UI.attackingId = null;
    render();
    await sleep(280);
    if (S.over) return;
  }
}

async function emergeSpawns() {
  for (const sp of [...S.spawns]) {
    const t = tileAt(sp.x, sp.y);
    if (t.type !== 'grass') { S.spawns = S.spawns.filter((o) => o !== sp); continue; }
    const occ = entityAt(sp.x, sp.y);
    if (occ) {
      floatText(sp.x, sp.y, 'Blockiert!', 'info');
      hurt(occ, 1);
      render();
      await sleep(300);
      if (S.over) return;
      continue; // Erdloch bleibt
    }
    if (S.enemies.length >= MAX_ENEMIES) continue;
    spawnEnemy(sp.type, sp.elite, sp.x, sp.y);
    S.spawns = S.spawns.filter((o) => o !== sp);
    sfx('spawn');
    render();
    await sleep(220);
  }
}

async function endTurn() {
  if (UI.busy || !S || S.over) return;
  // Nachfrage, wenn noch Wächter untätig sind
  const idle = S.units.filter((u) => !u.acted).length;
  if (idle > 0 && !UI.confirmEnd) {
    UI.confirmEnd = true;
    render();
    clearTimeout(UI.confirmTimer);
    UI.confirmTimer = setTimeout(() => { UI.confirmEnd = false; render(); }, 2600);
    return;
  }
  UI.confirmEnd = false;
  clearTimeout(UI.confirmTimer);
  UI.busy = true;
  clearSelection();
  render();
  await resolveEnemyAttacks();
  if (S.over) { finishRun(false); return; }
  await emergeSpawns();
  if (S.over) { finishRun(false); return; }
  S.round++;
  if (S.enemies.length === 0 && S.spawns.length === 0) { battleWon(); return; }
  if (S.round > ROUNDS_PER_BATTLE) { battleWon(); return; }
  planSpawns();
  planEnemies();
  for (const u of S.units) { u.moved = false; u.acted = false; }
  takeSnapshot();
  UI.busy = false;
  render();
}

// ---------- Sieg / Niederlage ----------
function battleWon() {
  UI.busy = false;
  sfx('win');
  if (S.battle >= MAX_BATTLES) { finishRun(true); return; }
  const regen = S.diff.regen;
  const gain = Math.min(regen, S.diff.maxLife - S.dorfleben);
  $('inter-content').innerHTML = `
    <div class="big-icon">🎉</div>
    <h2>Gefecht ${S.battle} überstanden!</h2>
    <p>Die Tiere ziehen sich in den Wald zurück. Das Dorf atmet auf.</p>
    <ul class="inter-list">
      <li>💚 Alle Wächter sind wieder vollständig geheilt.</li>
      <li>❤️ Das Dorf erholt sich: <b>+${gain} Dorfleben</b> (jetzt ${Math.min(S.diff.maxLife, S.dorfleben + regen)}).</li>
      <li>⚔️ Nächstes Gefecht: <b>${S.battle + 1} von ${MAX_BATTLES}</b> – es wird schwieriger!</li>
    </ul>
    <button class="btn primary" id="btn-next-battle">Weiter ⏩</button>`;
  $('btn-next-battle').onclick = () => {
    S.dorfleben = Math.min(S.diff.maxLife, S.dorfleben + regen);
    S.battle++;
    startBattle();
  };
  showScreen('inter');
}

function finishRun(victory) {
  UI.busy = false;
  sfx(victory ? 'win' : 'lose');
  let reason = '';
  if (!victory) {
    reason = S.over === 'village'
      ? 'Das Dorfleben ist aufgebraucht – die Tiere haben das Dorf überrannt.'
      : 'Alle Wächter sind gefallen – niemand beschützt mehr das Dorf.';
  }
  if (victory) {
    const wins = JSON.parse(localStorage.getItem('dorfwacht_wins') || '{}');
    wins[S.squadIdx] = (wins[S.squadIdx] || 0) + 1;
    localStorage.setItem('dorfwacht_wins', JSON.stringify(wins));
  }
  $('end-content').innerHTML = `
    <div class="big-icon">${victory ? '🏆' : '💔'}</div>
    <h2>${victory ? 'Das Dorf ist gerettet!' : 'Das Dorf ist verloren …'}</h2>
    <p>${victory
      ? `Du hast alle ${MAX_BATTLES} Gefechte überstanden. ${SQUADS[S.squadIdx].name} werden als Helden gefeiert!`
      : reason}</p>
    <ul class="inter-list">
      <li>⚔️ Gefechte geschafft: <b>${victory ? MAX_BATTLES : S.battle - 1} von ${MAX_BATTLES}</b></li>
      <li>🐾 Vertriebene Tiere: <b>${S.stats.kills}</b></li>
      <li>${DIFFICULTIES[UI.menuDiff].icon} Schwierigkeit: <b>${DIFFICULTIES[UI.menuDiff].name}</b></li>
    </ul>
    <button class="btn primary" id="btn-back-menu">Zurück zum Dorfplatz 🏡</button>`;
  $('btn-back-menu').onclick = () => { renderMenu(); showScreen('menu'); };
  showScreen('end');
}

// ---------- Eingabe ----------
function clearSelection() {
  UI.selU = null; UI.selE = null;
  UI.targeting = false; UI.targets = []; UI.rays = [];
}

function startTargeting(u) {
  const { targets, rays } = computeTargets(u);
  if (!targets.length) return false;
  UI.targeting = true; UI.targets = targets; UI.rays = rays;
  return true;
}

function onTileClick(x, y) {
  if (UI.busy || !S || S.over) return;
  if (UI.targeting) {
    const tgt = UI.targets.find((t) => t.x === x && t.y === y);
    const u = selUnit();
    if (tgt && u && !u.acted) { executeAttack(u, tgt); return; }
    UI.targeting = false; UI.targets = []; UI.rays = [];
    // weiter unten: evtl. neue Auswahl
  }
  const u = unitAt(x, y);
  if (u) {
    UI.selE = null;
    UI.selU = u.key;
    UI.targeting = false; UI.targets = []; UI.rays = [];
    sfx('select');
    render();
    return;
  }
  const e = enemyAt(x, y);
  if (e) {
    UI.selU = null; UI.selE = e.id;
    UI.targeting = false; UI.targets = []; UI.rays = [];
    sfx('select');
    render();
    return;
  }
  const su = selUnit();
  if (su && !su.moved && !su.acted) {
    const mv = unitMoves(su);
    if (mv.some((m) => m.x === x && m.y === y)) {
      su.x = x; su.y = y; su.moved = true;
      sfx('move');
      startTargeting(su); // Ziele direkt anzeigen
      render();
      return;
    }
  }
  clearSelection();
  render();
}

function handlePanelAction(act) {
  if (UI.busy || !S || S.over) return;
  const u = selUnit();
  if (act === 'weapon' && u && !u.acted) {
    if (UI.targeting) { UI.targeting = false; UI.targets = []; UI.rays = []; }
    else if (!startTargeting(u)) floatText(u.x, u.y, 'Kein Ziel!', 'info');
    render();
  } else if (act === 'rest' && u && !u.acted) {
    u.hp = Math.min(u.maxHp, u.hp + 1);
    u.acted = true; u.moved = true;
    UI.targeting = false; UI.targets = []; UI.rays = [];
    floatText(u.x, u.y, '+1 ❤', 'heal');
    sfx('heal');
    render();
  } else if (act === 'done' && u) {
    u.acted = true; u.moved = true;
    UI.targeting = false; UI.targets = []; UI.rays = [];
    UI.selU = null;
    render();
  } else if (act === 'cancel') {
    UI.targeting = false; UI.targets = []; UI.rays = [];
    render();
  }
}

// ---------- Darstellung ----------
function floatText(x, y, txt, cls = '') {
  const layer = $('floaters');
  if (!layer) return;
  const d = document.createElement('div');
  d.className = 'floater ' + cls;
  d.textContent = txt;
  d.style.left = ((x + 0.5) * 100 / GRID_W) + '%';
  d.style.top = ((y + 0.15) * 100 / GRID_H) + '%';
  layer.appendChild(d);
  setTimeout(() => d.remove(), 950);
}

function ovDiv(x, y, cls, html = '') {
  const d = document.createElement('div');
  d.className = 'ov ' + cls;
  d.style.left = (x * 100 / GRID_W) + '%';
  d.style.top = (y * 100 / GRID_H) + '%';
  if (html) d.innerHTML = html;
  return d;
}

function renderTiles() {
  const layer = $('tiles');
  layer.innerHTML = '';
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      const t = tileAt(x, y);
      const d = document.createElement('div');
      d.className = 'tile ' + t.type + ((x + y) % 2 ? ' alt' : '');
      d.dataset.x = x; d.dataset.y = y;
      if (t.type === 'rock') d.textContent = '⛰️';
      else if (t.type === 'house') {
        d.textContent = '🏠';
        if (t.hp < HOUSE_HP) d.classList.add('damaged');
      }
      else if (t.type === 'ruin') d.textContent = '🏚️';
      layer.appendChild(d);
    }
  }
}

function renderOverlays() {
  const layer = $('overlays');
  layer.innerHTML = '';
  // Erdlöcher
  for (const sp of S.spawns) {
    layer.appendChild(ovDiv(sp.x, sp.y, 'ov-spawn', '<span>🕳️</span>'));
  }
  // Angriffs-Vorschau
  const selE = selEnemy();
  for (const th of threatTiles()) {
    const strong = selE && th.e === selE ? ' strong' : '';
    layer.appendChild(ovDiv(th.x, th.y, (th.impact ? 'ov-threat' : 'ov-ray') + strong,
      th.impact ? '<span class="claw">⚔️</span>' : ''));
  }
  const su = selUnit();
  if (su) layer.appendChild(ovDiv(su.x, su.y, 'ov-select'));
  if (selE) layer.appendChild(ovDiv(selE.x, selE.y, 'ov-select enemy-sel'));
  if (UI.targeting) {
    for (const r of UI.rays) layer.appendChild(ovDiv(r.x, r.y, 'ov-shotline'));
    for (const t of UI.targets) layer.appendChild(ovDiv(t.x, t.y, 'ov-target'));
  } else if (su && !su.moved && !su.acted) {
    for (const m of unitMoves(su)) layer.appendChild(ovDiv(m.x, m.y, 'ov-move'));
  }
}

function hpPips(ent) {
  let s = '';
  for (let i = 0; i < ent.maxHp; i++) s += `<i class="${i < ent.hp ? 'on' : 'off'}"></i>`;
  return `<span class="hp">${s}</span>`;
}

function renderEntities() {
  const layer = $('entities');
  const seen = new Set();
  const all = [
    ...S.units.map((u) => ({ id: 'u_' + u.key, ent: u, isUnit: true })),
    ...S.enemies.map((e, i) => ({ id: 'e_' + e.id, ent: e, isUnit: false, order: i + 1 })),
  ];
  for (const { id, ent, isUnit, order } of all) {
    seen.add(id);
    let div = layer.querySelector(`[data-eid="${id}"]`);
    if (!div) {
      div = document.createElement('div');
      div.dataset.eid = id;
      layer.appendChild(div);
    }
    div.className = 'entity ' + (isUnit ? 'unit' : 'enemy')
      + (ent.elite ? ' elite' : '')
      + (isUnit && ent.acted ? ' done' : '')
      + (!isUnit && UI.attackingId === ent.id ? ' attacking' : '');
    div.style.left = (ent.x * 100 / GRID_W) + '%';
    div.style.top = (ent.y * 100 / GRID_H) + '%';
    let badges = '';
    if (!isUnit) {
      badges += `<span class="order">${order}</span>`;
      if (ent.intent) badges += `<span class="intent">${DIRS[ent.intent.dir].arrow}</span>`;
      else badges += `<span class="intent idle">…</span>`;
    }
    div.innerHTML = `<span class="icon">${ent.icon}</span>${hpPips(ent)}${badges}`;
  }
  for (const div of [...layer.children]) {
    if (!seen.has(div.dataset.eid)) div.remove();
  }
}

function renderHUD() {
  let hearts = '';
  for (let i = 0; i < S.diff.maxLife; i++) hearts += i < S.dorfleben ? '❤️' : '🤍';
  $('hud-life').innerHTML = `<span class="label">Dorfleben</span><span class="hearts">${hearts}</span>`;
  $('hud-info').innerHTML =
    `<b>⚔️ Gefecht ${S.battle}/${MAX_BATTLES}</b> · <b>⏳ Runde ${S.round}/${ROUNDS_PER_BATTLE}</b>`;
  $('btn-end').textContent = UI.confirmEnd ? 'Wirklich? Wächter warten noch!' : 'Zug beenden ⏭';
  $('btn-end').classList.toggle('confirm', UI.confirmEnd);
  $('btn-end').disabled = UI.busy;
  $('btn-reset').disabled = UI.busy;
}

function weaponHint(w) {
  return `<b>${w.name}:</b> ${w.desc}`;
}

function renderPanel() {
  const p = $('panel');
  const u = selUnit();
  const e = selEnemy();
  if (UI.busy) {
    p.innerHTML = `<div class="hint">🐾 Die Tiere sind am Zug …</div>`;
    return;
  }
  if (u) {
    const canAct = !u.acted;
    const moveHint = u.acted ? '✅ Hat diese Runde gehandelt.'
      : UI.targeting ? '🎯 Wähle ein <b>orangenes Ziel</b> – oder brich ab.'
      : !u.moved ? '👣 Klicke ein <b>grünes Feld</b> zum Laufen – oder nutze gleich eine Aktion.'
      : '⚡ Jetzt eine Aktion wählen (laufen geht nicht mehr).';
    p.innerHTML = `
      <div class="card unit-card">
        <div class="portrait">${u.icon}</div>
        <div class="info">
          <div class="name">${u.name} <span class="hp-text">${'❤'.repeat(u.hp)}${'♡'.repeat(u.maxHp - u.hp)}</span></div>
          <div class="desc">${weaponHint(u.weapon)}</div>
          <div class="hint-line">${moveHint}</div>
        </div>
        <div class="actions">
          <button class="btn" data-act="weapon" ${canAct ? '' : 'disabled'}>${UI.targeting ? '✖ Abbrechen' : '⚡ ' + u.weapon.name}</button>
          <button class="btn" data-act="rest" ${canAct && u.hp < u.maxHp ? '' : 'disabled'}>💤 Ausruhen +1❤</button>
          <button class="btn" data-act="done">✔ Fertig</button>
        </div>
      </div>`;
    return;
  }
  if (e) {
    const d = e.intent ? DIRS[e.intent.dir] : null;
    const plan = !d ? '🚶 Streift nur umher – greift diese Runde <b>nicht</b> an.'
      : e.kind === 'melee'
        ? `⚔️ Greift das Feld <b>${d.name}</b> von sich an: <b>${e.atk} Schaden</b>.`
        : `🎯 Spuckt in gerader Linie nach <b>${d.name}</b>: <b>${e.atk} Schaden</b> am ersten Ziel.`;
    p.innerHTML = `
      <div class="card enemy-card">
        <div class="portrait">${e.icon}</div>
        <div class="info">
          <div class="name">${e.name} <span class="hp-text">${'❤'.repeat(e.hp)}${'♡'.repeat(Math.max(0, e.maxHp - e.hp))}</span></div>
          <div class="desc">${ENEMY_TYPES[e.type].desc}${e.elite ? ' <b>(Alpha: stärker!)</b>' : ''}</div>
          <div class="hint-line">${plan}</div>
        </div>
      </div>`;
    return;
  }
  const waiting = S.units.filter((un) => !un.acted);
  p.innerHTML = `
    <div class="hint">
      ${waiting.length
        ? `👆 Wähle einen Wächter: ${waiting.map((w) => `<span class="mini-icon">${w.icon}</span>`).join(' ')}
           &nbsp;·&nbsp; 🔴 Rote Felder werden gleich angegriffen!`
        : '✅ Alle Wächter fertig – drücke <b>Zug beenden</b>.'}
    </div>`;
}

function render() {
  if (!S || !S.grid) return;
  renderTiles();
  renderOverlays();
  renderEntities();
  renderHUD();
  renderPanel();
}

// ---------- Menü ----------
function renderMenu() {
  const wins = JSON.parse(localStorage.getItem('dorfwacht_wins') || '{}');
  const sq = $('squad-list');
  sq.innerHTML = '';
  SQUADS.forEach((s, i) => {
    const d = document.createElement('div');
    d.className = 'squad-card' + (i === UI.menuSquad ? ' sel' : '');
    d.innerHTML = `
      <div class="squad-head">${s.icon} <b>${s.name}</b>
        ${wins[i] ? `<span class="wins">🏆×${wins[i]}</span>` : ''}</div>
      <div class="squad-desc">${s.desc}</div>
      <ul class="squad-units">
        ${s.units.map((un) => `<li><span class="ui-icon">${un.icon}</span> <b>${un.name}</b> – <i>${un.weapon.name}:</i> ${un.weapon.desc}</li>`).join('')}
      </ul>`;
    d.onclick = () => { UI.menuSquad = i; renderMenu(); sfx('select'); };
    sq.appendChild(d);
  });
  const dl = $('diff-list');
  dl.innerHTML = '';
  DIFFICULTIES.forEach((df, i) => {
    const b = document.createElement('button');
    b.className = 'diff-btn' + (i === UI.menuDiff ? ' sel' : '');
    b.innerHTML = `${df.icon} <b>${df.name}</b><br><small>${df.desc}</small>`;
    b.onclick = () => { UI.menuDiff = i; renderMenu(); sfx('select'); };
    dl.appendChild(b);
  });
}

// ---------- Start ----------
function init() {
  try {
    const last = JSON.parse(localStorage.getItem('dorfwacht_last') || 'null');
    if (last) { UI.menuSquad = last.squad ?? 0; UI.menuDiff = last.diff ?? 1; }
  } catch (e) { /* egal */ }
  renderMenu();

  $('btn-start').onclick = () => startRun();
  $('btn-end').onclick = () => endTurn();
  $('btn-reset').onclick = () => resetTurn();
  $('btn-rules').onclick = () => $('modal-help').classList.remove('hidden');
  $('btn-help-menu').onclick = () => $('modal-help').classList.remove('hidden');
  $('btn-help-close').onclick = () => $('modal-help').classList.add('hidden');
  $('modal-help').onclick = (ev) => { if (ev.target === $('modal-help')) $('modal-help').classList.add('hidden'); };
  $('btn-giveup').onclick = () => {
    if (S && !S.over && confirm('Diesen Lauf wirklich aufgeben?')) { setOver('village'); finishRun(false); }
  };

  const sBtn = $('btn-sound');
  const updSound = () => { sBtn.textContent = soundOn ? '🔊' : '🔇'; };
  sBtn.onclick = () => {
    soundOn = !soundOn;
    localStorage.setItem('dorfwacht_sound', soundOn ? 'on' : 'off');
    updSound();
    sfx('select');
  };
  updSound();

  $('tiles').addEventListener('click', (ev) => {
    const t = ev.target.closest('.tile');
    if (!t) return;
    onTileClick(+t.dataset.x, +t.dataset.y);
  });
  $('panel').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (b && !b.disabled) handlePanelAction(b.dataset.act);
  });

  showScreen('menu');
}

document.addEventListener('DOMContentLoaded', init);
