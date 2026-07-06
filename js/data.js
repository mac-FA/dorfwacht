'use strict';

// ---------------------------------------------------------------
// Dorfwacht – Spieldaten
// ---------------------------------------------------------------

const GRID_W = 7;
const GRID_H = 7;
const MAX_BATTLES = 6;
const ROUNDS_PER_BATTLE = 5;
const MAX_ENEMIES = 7;
const HOUSE_HP = 2;

const DIRS = [
  { dx: 0,  dy: -1, name: 'oben',   arrow: '↑' },
  { dx: 1,  dy: 0,  name: 'rechts', arrow: '→' },
  { dx: 0,  dy: 1,  name: 'unten',  arrow: '↓' },
  { dx: -1, dy: 0,  name: 'links',  arrow: '←' },
];

const DIFFICULTIES = [
  { key: 'sanft',    name: 'Entspannt', icon: '🌿', life: 10, maxLife: 12, regen: 3,
    desc: 'Viel Dorfleben, viel Puffer – zum gemütlichen Knobeln.' },
  { key: 'normal',   name: 'Normal',    icon: '⚖️', life: 8,  maxLife: 10, regen: 2,
    desc: 'So ist das Spiel gedacht.' },
  { key: 'knifflig', name: 'Knifflig',  icon: '🔥', life: 6,  maxLife: 8,  regen: 1,
    desc: 'Jeder Treffer aufs Dorf tut richtig weh.' },
];

const ENEMY_TYPES = {
  ratte: {
    name: 'Ratte', icon: '🐀', hp: 2, move: 3, atk: 1, kind: 'melee',
    desc: 'Beißt ein Nachbarfeld: 1 Schaden.',
  },
  kroete: {
    name: 'Kröte', icon: '🐸', hp: 2, move: 2, atk: 1, kind: 'ranged',
    desc: 'Spuckt in gerader Linie: 1 Schaden am ersten Ziel.',
  },
  keiler: {
    name: 'Keiler', icon: '🐗', hp: 4, move: 2, atk: 2, kind: 'melee',
    desc: 'Rammt ein Nachbarfeld: 2 Schaden.',
  },
};

function battleConfig(n) {
  const initial = {
    1: ['ratte', 'ratte'],
    2: ['ratte', 'ratte', 'kroete'],
    3: ['ratte', 'kroete', 'keiler'],
    4: ['ratte', 'ratte', 'kroete', 'keiler'],
    5: ['ratte', 'kroete', 'kroete', 'keiler'],
    6: ['ratte', 'kroete', 'keiler', 'keiler'],
  }[n];
  return {
    initial,
    spawnsPerRound: n <= 3 ? 1 : 2,
    spawnPool: n < 3 ? ['ratte', 'ratte', 'kroete'] : ['ratte', 'kroete', 'keiler'],
    eliteChance: n >= 5 ? (n === 6 ? 0.5 : 0.3) : 0,
    waterCount: n >= 3 ? 3 : 0,
    rockCount: 7,
    houseCount: 5,
  };
}

// Waffentypen: melee, line, artillery, charge, wind, pull, summon
const SQUADS = [
  {
    name: 'Die Dorfwache', icon: '🛡️',
    desc: 'Ausgewogener Trupp – ideal für den Anfang.',
    units: [
      { key: 'falk', name: 'Ritter Falk', icon: '🛡️', hp: 4, move: 3,
        weapon: { type: 'melee', name: 'Schildstoß', dmg: 2, push: true,
          desc: 'Trifft ein Nachbarfeld: 2 Schaden, das Ziel wird 1 Feld weggeschoben.' } },
      { key: 'ronja', name: 'Jägerin Ronja', icon: '🏹', hp: 3, move: 3,
        weapon: { type: 'line', name: 'Pfeilschuss', dmg: 1, push: true,
          desc: 'Schießt in gerader Linie: 1 Schaden am ersten Ziel, schiebt es 1 Feld weiter.' } },
      { key: 'kuno', name: 'Kuno Katapult', icon: '🎯', hp: 2, move: 2,
        weapon: { type: 'artillery', name: 'Steinwurf', dmg: 1, pushNeighbors: true,
          desc: 'Wirft über alles hinweg (gerade Linie, mind. 2 Felder Abstand): 1 Schaden am Einschlag, alle Nachbarn des Einschlags werden weggeschoben.' } },
    ],
  },
  {
    name: 'Der Sturmtrupp', icon: '🌀',
    desc: 'Wenig Schaden – aber alles fliegt durch die Gegend.',
    units: [
      { key: 'widar', name: 'Widder Widar', icon: '🐏', hp: 5, move: 3,
        weapon: { type: 'charge', name: 'Sturmangriff', dmg: 2, push: true,
          desc: 'Rennt in gerader Linie bis zum ersten Hindernis: 2 Schaden, das Ziel wird weggeschoben.' } },
      { key: 'wilma', name: 'Windläuferin Wilma', icon: '🌀', hp: 3, move: 4,
        weapon: { type: 'wind', name: 'Windstoß', dmg: 0,
          desc: 'Schiebt ALLE vier Nachbarn 1 Feld von ihr weg. Macht keinen Schaden – außer etwas prallt an oder fällt ins Wasser.' } },
      { key: 'anke', name: 'Ankerwerferin Anke', icon: '⚓', hp: 3, move: 3,
        weapon: { type: 'pull', name: 'Ankerhaken', dmg: 0,
          desc: 'Zieht das erste Ziel in gerader Linie direkt vor sie heran. Kein Schaden – aber Vorsicht: Wasser dazwischen wird zur Falle.' } },
    ],
  },
  {
    name: 'Die Felsbrüder', icon: '🗿',
    desc: 'Rohe Kraft und dicke Mauern.',
    units: [
      { key: 'brok', name: 'Brocken Brok', icon: '🗿', hp: 5, move: 2,
        weapon: { type: 'melee', name: 'Felsfaust', dmg: 3, push: false,
          desc: 'Trifft ein Nachbarfeld: 3 Schaden. Schiebt nicht.' } },
      { key: 'splint', name: 'Splint Sprengmeister', icon: '🧨', hp: 2, move: 3,
        weapon: { type: 'artillery', name: 'Knallfrosch', dmg: 2, pushNeighbors: false,
          desc: 'Wirft über alles hinweg (gerade Linie, mind. 2 Felder Abstand): 2 Schaden am Einschlag.' } },
      { key: 'greta', name: 'Maurerin Greta', icon: '🧱', hp: 4, move: 3,
        weapon: { type: 'summon', name: 'Mauer bauen', dmg: 0,
          desc: 'Baut einen Felsblock auf ein freies Feld in der Nähe (bis 2 Felder). Blockiert Wege, Schüsse und Erdlöcher.' } },
    ],
  },
];
