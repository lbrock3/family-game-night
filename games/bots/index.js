// Computer players. A bot sees exactly what a person in its seat would see (the game's
// view for that seat) and answers with an ordinary game action.
const STRATEGIES = {
  spades: require('./spades'),
  hearts: require('./hearts'),
};

const LEVELS = ['easy', 'normal', 'hard'];
const LEVEL_NAMES = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
const NAMES = ['Robo-Rita', 'Chip', 'Bolt', 'Dot', 'Sprocket', 'Pixel', 'Gizmo', 'Byte', 'Widget'];

const supports = (gameType) => !!STRATEGIES[gameType];

function decide(gameType, view, level, me) {
  const s = STRATEGIES[gameType];
  if (!s) return null;
  return s.decide(view, LEVELS.includes(level) ? level : 'normal', me);
}

module.exports = { supports, decide, LEVELS, LEVEL_NAMES, NAMES, games: Object.keys(STRATEGIES) };
