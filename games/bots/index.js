// Computer players. A bot sees exactly what a person in its seat would see (the game's
// view for that seat) and answers with an ordinary game action.
const STRATEGIES = {
  yahtzee: require('./yahtzee'),
  ohhell: require('./ohhell'),
  uno: require('./uno'),
  wahoo: require('./wahoo'),
  spades: require('./spades'),
  hearts: require('./hearts'),
  rummy: require('./rummy'),
  jacktionary: require('./jacktionary'),
  president: require('./president'),
  mexicantrain: require('./mexicantrain'),
  holdem: require('./holdem'),
  spite: require('./spite'),
  mancala: require('./mancala'),
  chess: require('./chess'),
  boggle: require('./boggle'),
  wumpus: require('./wumpus'),
  oregon: require('./oregon'),
  flip7: require('./flip7'),
  mao: require('./mao'),
  risk: require('./risk'),
};

const LEVELS = ['easy', 'normal', 'hard'];
const LEVEL_NAMES = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
const NAMES = ['Robo-Rita', 'Chip', 'Bolt', 'Dot', 'Sprocket', 'Pixel', 'Gizmo', 'Byte', 'Widget', 'Cog'];

const supports = (gameType) => !!STRATEGIES[gameType];

function decide(gameType, view, level, me) {
  const s = STRATEGIES[gameType];
  if (!s) return null;
  return s.decide(view, LEVELS.includes(level) ? level : 'normal', me);
}

module.exports = { supports, decide, LEVELS, LEVEL_NAMES, NAMES, games: Object.keys(STRATEGIES) };
