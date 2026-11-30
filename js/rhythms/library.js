// Classic rhythms by region and metre.
// Each voice is a step string: X accent, x hit, g ghost, . rest. All voices in a rhythm have
// `steps` characters. `beat` = steps per counted beat (the BPM unit). `groups` = how the
// cycle is felt (additive metres, tala divisions), used for the diagram and the beat grid.
// Voices: low (kick, dum, surdo, bayan), mid (snare, tek, rim, dayan), high (hat, shaker),
// bell (clave, gankogui, agogo, cowbell), clap (palmas, handclap).

export const REGIONS = [
  'West & Central Africa', 'Cuba & Caribbean', 'Brazil', 'Middle East & North Africa',
  'Balkans', 'South Asia', 'Spain (flamenco)', 'Rock, pop & dance',
];

// Additive metres: low drum on every group start (first accented), mid on each group's
// second pulse, light shaker on every pulse.
function additive(groups) {
  let low = '', mid = '', high = '';
  groups.forEach((g, gi) => {
    for (let i = 0; i < g; i++) {
      low += i === 0 ? (gi === 0 ? 'X' : 'x') : '.';
      mid += i === 1 ? 'x' : '.';
      high += 'g';
    }
  });
  return { low, mid, high };
}

// Tabla bols -> voices (bayan = low, dayan = mid/high)
const BOL = { dha: ['low', 'mid'], dhin: ['low', 'mid'], dhi: ['low', 'mid'], ge: ['low'], na: ['mid'], ta: ['mid'], tin: ['high'], ti: ['high'], ka: ['high'], ke: ['high'] };
function theka(bols, accents = []) {
  const v = { low: '', mid: '', high: '' };
  bols.forEach((b, i) => {
    const hit = BOL[b.toLowerCase()] || [];
    for (const k of Object.keys(v)) v[k] += hit.includes(k) ? (accents.includes(i) ? 'X' : 'x') : '.';
  });
  return v;
}

// Doumbek dum/tek strings -> voices
function durub(s) { return { low: s.replace(/D/g, 'X').replace(/[^X]/g, '.'), mid: s.replace(/T/g, 'x').replace(/k/g, 'g').replace(/[^xg]/g, '.') }; }

export const RHYTHMS = [
  // ---- West & Central Africa ------------------------------------------------------------
  { id: 'standard-bell', name: 'Standard bell (Agbekor)', region: 'West & Central Africa', meter: '12/8', steps: 12, beat: 3, groups: [3, 3, 3, 3], bpm: 110,
    voices: { bell: 'X.x.xx.x.x.x', low: 'X.....x.....', high: '..g..g..g..g' },
    about: 'The 7-in-12 Ewe bell (gankogui) behind Agbekor, also the Cuban bembé bell. Toussaint: it is the Euclidean rhythm E(7,12).' },
  { id: 'gahu', name: 'Gahu bell', region: 'West & Central Africa', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 112,
    voices: { bell: 'X..x..x...x...x.', low: 'X.......x.......', high: 'g.g.g.g.g.g.g.g.' },
    about: 'Ewe (Ghana/Togo) social dance bell, one of Toussaint\'s six "fundamental" 4/4 timelines.' },
  { id: 'shiko', name: 'Shiko', region: 'West & Central Africa', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 108,
    voices: { bell: 'X...x.x...x.x...', low: 'X.......x.......' },
    about: 'Nigerian timeline; Toussaint shows it as the most "central" of the six fundamental clave/bell patterns.' },
  { id: 'soukous', name: 'Soukous', region: 'West & Central Africa', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 124,
    voices: { bell: 'X..x..x...xx....', low: 'X...x...X...x...', high: 'g.g.g.g.g.g.g.g.' },
    about: 'Congolese dance-music timeline (Toussaint\'s six).' },

  // ---- Cuba & Caribbean -----------------------------------------------------------------
  { id: 'son-clave', name: 'Son clave 3-2', region: 'Cuba & Caribbean', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 104,
    voices: { bell: 'X..x..x...x.x...', low: '...x.......x....', high: 'g.g.g.g.g.g.g.g.' },
    about: 'The key pattern of son and salsa. Its first half is the tresillo (3+3+2). Low drum plays the tumbao "bombo" on the and-of-2.' },
  { id: 'rumba-clave', name: 'Rumba clave 3-2', region: 'Cuba & Caribbean', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 112,
    voices: { bell: 'X..x...x..x.x...', low: 'x.......x.......' },
    about: 'Rumba\'s clave: like son clave but the third stroke is pushed one pulse later.' },
  { id: 'tresillo', name: 'Tresillo', region: 'Cuba & Caribbean', meter: '2/4', steps: 8, beat: 4, groups: [3, 3, 2], bpm: 100,
    voices: { low: 'X..x..x.', high: 'g.g.g.g.' },
    about: '3+3+2: the Euclidean rhythm E(3,8), the cell under habanera, son, dembow and much of the Americas.' },
  { id: 'cinquillo', name: 'Cinquillo', region: 'Cuba & Caribbean', meter: '2/4', steps: 8, beat: 4, groups: [2, 1, 2, 1, 2], bpm: 96,
    voices: { bell: 'X.xx.xx.', low: 'x...x...' },
    about: 'E(5,8). The danzón and Haitian méringue cell.' },
  { id: 'one-drop', name: 'Reggae one drop', region: 'Cuba & Caribbean', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 76,
    voices: { low: '........X.......', mid: '........x.......', high: 'x.x.x.x.x.x.x.x.' },
    about: 'Jamaica: kick and rimshot together on beat 3 only, leaving beat 1 "dropped".' },
  { id: 'dembow', name: 'Dembow', region: 'Cuba & Caribbean', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 96,
    voices: { low: 'X...x...X...x...', mid: '...x.x.....x.x..' },
    about: 'Jamaican/Panamanian, then reggaeton: four-on-the-floor kick under a tresillo-based snare.' },

  // ---- Brazil ---------------------------------------------------------------------------
  { id: 'bossa', name: 'Bossa nova clave', region: 'Brazil', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 132,
    voices: { mid: 'X..x..x...x..x..', low: 'x.......x.......', high: 'g.g.g.g.g.g.g.g.' },
    about: 'The cross-stick pattern of bossa nova (Toussaint\'s six). Like son clave with the last stroke delayed.' },
  { id: 'samba', name: 'Samba (surdo + pandeiro)', region: 'Brazil', meter: '2/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 100,
    voices: { low: 'g...X...g...X...', high: 'x.gxx.gxx.gxx.gx' },
    about: 'Two bars of 2/4: the surdo answers on beat 2; pandeiro sixteenths accent the off-pulses.' },

  // ---- Middle East & North Africa (doumbek D = dum, T = tek) ------------------------------
  { id: 'maqsum', name: 'Maqsum', region: 'Middle East & North Africa', meter: '4/4', steps: 8, beat: 2, groups: [2, 2, 2, 2], bpm: 100,
    voices: durub('DT.TD.T.'), about: 'D T . T D . T . The everyday Egyptian rhythm; the tek on beat 2 distinguishes it from baladi.' },
  { id: 'baladi', name: 'Baladi', region: 'Middle East & North Africa', meter: '4/4', steps: 8, beat: 2, groups: [2, 2, 2, 2], bpm: 96,
    voices: durub('DD.TD.T.'), about: 'D D . T D . T . Maqsum\'s heavier folk cousin, with two dums at the top.' },
  { id: 'saidi', name: 'Saidi', region: 'Middle East & North Africa', meter: '4/4', steps: 8, beat: 2, groups: [2, 2, 2, 2], bpm: 104,
    voices: durub('DT.DD.T.'), about: 'D T . D D . T . From Upper Egypt (the Sa\'id), the stick-dance rhythm.' },
  { id: 'malfuf', name: 'Malfuf', region: 'Middle East & North Africa', meter: '2/4', steps: 8, beat: 4, groups: [3, 3, 2], bpm: 90,
    voices: durub('D..T..T.'), about: 'D . . T . . T . A rolling 3+3+2 used for entrances and fast passages.' },

  // ---- Balkans (aksak) ------------------------------------------------------------------
  { id: 'rachenitsa', name: 'Rachenitsa', region: 'Balkans', meter: '7/8', steps: 7, beat: 1, groups: [2, 2, 3], bpm: 360, voices: additive([2, 2, 3]), about: 'Bulgarian 7/8 felt 2+2+3 (quick-quick-slow).' },
  { id: 'lesnoto', name: 'Lesnoto', region: 'Balkans', meter: '7/8', steps: 7, beat: 1, groups: [3, 2, 2], bpm: 300, voices: additive([3, 2, 2]), about: 'Macedonian 7/8 felt 3+2+2 (slow-quick-quick).' },
  { id: 'daichovo', name: 'Daichovo', region: 'Balkans', meter: '9/8', steps: 9, beat: 1, groups: [2, 2, 2, 3], bpm: 380, voices: additive([2, 2, 2, 3]), about: 'Bulgarian 9/8, 2+2+2+3.' },
  { id: 'kopanitsa', name: 'Kopanitsa', region: 'Balkans', meter: '11/8', steps: 11, beat: 1, groups: [2, 2, 3, 2, 2], bpm: 400, voices: additive([2, 2, 3, 2, 2]), about: 'Bulgarian 11/8, 2+2+3+2+2.' },

  // ---- South Asia (Hindustani tala, theka on tabla) ---------------------------------------
  { id: 'teentaal', name: 'Teentaal', region: 'South Asia', meter: '16 matras', steps: 16, beat: 1, groups: [4, 4, 4, 4], bpm: 160,
    voices: theka('Dha Dhin Dhin Dha Dha Dhin Dhin Dha Dha Tin Tin Ta Ta Dhin Dhin Dha'.split(' '), [0]), about: '4+4+4+4. Sam on 1; the khali (empty) section is matras 9–12, where the bass drops out.' },
  { id: 'jhaptaal', name: 'Jhaptaal', region: 'South Asia', meter: '10 matras', steps: 10, beat: 1, groups: [2, 3, 2, 3], bpm: 150,
    voices: theka('Dhi Na Dhi Dhi Na Ti Na Dhi Dhi Na'.split(' '), [0]), about: '2+3+2+3. Khali on matra 6.' },
  { id: 'rupak', name: 'Rupak', region: 'South Asia', meter: '7 matras', steps: 7, beat: 1, groups: [3, 2, 2], bpm: 140,
    voices: theka('Tin Tin Na Dhi Na Dhi Na'.split(' '), [3]), about: '3+2+2. Unusually, the cycle begins on khali (the light section).' },
  { id: 'dadra', name: 'Dadra', region: 'South Asia', meter: '6 matras', steps: 6, beat: 1, groups: [3, 3], bpm: 160,
    voices: theka('Dha Dhi Na Dha Ti Na'.split(' '), [0]), about: '3+3, the light-classical six.' },
  { id: 'keherwa', name: 'Keherwa', region: 'South Asia', meter: '8 matras', steps: 8, beat: 1, groups: [4, 4], bpm: 180,
    voices: theka('Dha Ge Na Ti Na Ka Dhi Na'.split(' '), [0]), about: '4+4, the folk and film eight.' },

  // ---- Spain ----------------------------------------------------------------------------
  { id: 'solea', name: 'Soleá / bulerías compás', region: 'Spain (flamenco)', meter: '12 counts', steps: 12, beat: 1, groups: [3, 3, 2, 2, 2], bpm: 180,
    voices: { clap: 'ggXggXgXgXgX', low: '..x..x.x.x.x' }, about: 'Twelve counts with accents on 3, 6, 8, 10 and 12 (3+3+2+2+2). Played faster it is bulerías.' },
  { id: 'seguiriya', name: 'Seguiriya', region: 'Spain (flamenco)', meter: '12 counts', steps: 12, beat: 1, groups: [2, 2, 3, 3, 2], bpm: 150,
    voices: { clap: 'XgXgXggXggXg', low: 'x.x.x..x..x.' }, about: 'Five uneven pulses, short-short-long-long-short (2+2+3+3+2).' },

  // ---- Rock, pop & dance ----------------------------------------------------------------
  { id: 'backbeat', name: 'Rock backbeat', region: 'Rock, pop & dance', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 116,
    voices: { low: 'X.......x.x.....', mid: '....X.......X...', high: 'x.x.x.x.x.x.x.x.' }, about: 'Snare on 2 and 4.' },
  { id: 'four-floor', name: 'Four on the floor', region: 'Rock, pop & dance', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 124,
    voices: { low: 'X...X...X...X...', clap: '....x.......x...', high: '..x...x...x...x.' }, about: 'Disco and house: kick on every beat, open hat on the off-beats.' },
  { id: 'breakbeat', name: 'Breakbeat', region: 'Rock, pop & dance', meter: '4/4', steps: 16, beat: 4, groups: [4, 4, 4, 4], bpm: 96,
    voices: { low: 'X.X.......X.....', mid: '....X..g.g..X..g', high: 'x.x.x.x.x.x.x.x.' }, about: 'A funk-break style pattern with ghost snares.' },
  { id: 'shuffle', name: 'Shuffle', region: 'Rock, pop & dance', meter: '12/8', steps: 12, beat: 3, groups: [3, 3, 3, 3], bpm: 88,
    voices: { low: 'X.....x.....', mid: '...X.....X..', high: 'x.xx.xx.xx.x' }, about: 'Triplet swing: blues and boogie.' },
  { id: 'waltz', name: 'Waltz', region: 'Rock, pop & dance', meter: '3/4', steps: 3, beat: 1, groups: [3], bpm: 150,
    voices: { low: 'X..', mid: '.xx' }, about: 'Oom-pah-pah.' },
  { id: 'five-four', name: 'Five (3+2)', region: 'Rock, pop & dance', meter: '5/4', steps: 10, beat: 2, groups: [6, 4], bpm: 170,
    voices: { low: 'X.....x...', mid: '..x.x...x.', high: 'g.g.g.g.g.' }, about: 'Five beats felt 3+2, as in modal jazz.' },
];

/** Bjorklund / Euclidean rhythm E(k, n), rotated by r. Returns a step string. */
export function euclid(k, n, r = 0) {
  k = Math.max(0, Math.min(n, k | 0)); n = Math.max(1, n | 0);
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor((i * k) / n) !== Math.floor(((i - 1) * k) / n) || (i === 0 && k > 0) ? 'x' : '.';
  // the floor formula gives a maximally even rotation starting with an onset
  const rr = ((r % n) + n) % n;
  s = s.slice(n - rr) + s.slice(0, n - rr);
  return s.replace('x', 'X');
}
export function euclidRhythm(k, n, r, voice = 'bell') {
  return { id: `euclid-${k}-${n}-${r}`, name: `Euclid E(${k},${n})`, region: 'Make your own', meter: `${n} steps`, steps: n, beat: n % 3 === 0 && n % 4 !== 0 ? 3 : 4, groups: [n], bpm: 110,
    voices: { [voice]: euclid(k, n, r), low: 'X' + '.'.repeat(n - 1) }, about: `k = ${k} onsets spread as evenly as possible over n = ${n} steps (Bjorklund's algorithm; Toussaint 2005). E(3,8) is the tresillo, E(5,8) the cinquillo, E(7,12) the West African bell.` };
}

export const VOICES = {
  low: { label: 'Low drum', pan: 0 },
  mid: { label: 'Snare / tek', pan: 0.15 },
  high: { label: 'Shaker / hat', pan: 0.5 },
  bell: { label: 'Bell / clave', pan: -0.4 },
  clap: { label: 'Clap', pan: -0.15 },
};

export const getRhythm = (id) => RHYTHMS.find(r => r.id === id) || null;
