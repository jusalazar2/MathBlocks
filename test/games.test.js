const test = require('node:test');
const assert = require('node:assert/strict');
const math = require('../server/games/matematicas');
const flags = require('../server/games/banderas');
const map = require('../server/games/mapamundi');
const pyramid = require('../server/games/piramide');

function withRandom(value, fn) {
  const original = Math.random;
  Math.random = () => value;
  try { return fn(); } finally { Math.random = original; }
}

test('math problems respect operation, limits, and selected tables at both random extremes', () => {
  const game = { maxSuma: 20, maxResta: 12, tablesMultiplicacion: [3, 7], tablesDivision: [2, 9] };
  for (const r of [0, 0.999999]) withRandom(r, () => {
    const sum = math.generateProblem(game, 'suma');
    assert.equal(sum.type, 'math'); assert.equal(sum.num1 + sum.num2, sum.answer);
    assert.ok(sum.answer >= 0 && sum.answer <= 20);
    const sub = math.generateProblem(game, 'resta');
    assert.equal(sub.num1 - sub.num2, sub.answer);
    assert.ok(sub.num1 <= 12 && sub.num2 <= sub.num1 && sub.answer >= 0);
    const mul = math.generateProblem(game, 'multiplicacion');
    assert.ok(game.tablesMultiplicacion.includes(mul.num1));
    assert.ok(mul.num2 >= 1 && mul.num2 <= 10); assert.equal(mul.num1 * mul.num2, mul.answer);
    const div = math.generateProblem(game, 'division');
    assert.ok(game.tablesDivision.includes(div.num2));
    assert.ok(div.answer >= 1 && div.answer <= 10); assert.equal(div.num2 * div.answer, div.num1);
  });
});

test('math answers use numeric integer comparison', () => {
  assert.equal(math.checkAnswer(' 12 ', 12), true);
  assert.equal(math.checkAnswer('13', 12), false);
  assert.equal(math.checkAnswer('not a number', 12), false);
  assert.equal(math.checkAnswer('12abc', 12), false);
  assert.equal(math.checkAnswer('', 0), false);
  assert.equal(math.checkAnswer('12.0', 12), false);
});

test('flag selection filters continents, avoids recent codes and bounds history', () => {
  const game = { continents: ['Europa'] };
  withRandom(0, () => {
    const codes = [];
    for (let i = 0; i < 20; i++) {
      const p = flags.generateProblem(game);
      assert.equal(p.type, 'banderas'); assert.equal(p.continent, 'Europa');
      assert.match(p.code, /^[a-z]{2}$/); assert.equal(p.flagUrl, `https://flagcdn.com/w320/${p.code}.png`);
      assert.ok(!codes.slice(-15).includes(p.code)); codes.push(p.code);
    }
    assert.equal(game.recentFlags.length, 15);
  });
  const caribbean = withRandom(0, () => flags.generateProblem({ continents: ['América'] }));
  assert.equal(caribbean.continent, 'El Caribe');
  const fallback = withRandom(0, () => flags.generateProblem({ continents: ['not a continent'] }));
  assert.equal(fallback.code, 'ag');
});

test('flag exhaustion resets recent history and answers ignore case, accents and edge whitespace', () => {
  const game = { continents: ['Europa'], recentFlags: [] };
  withRandom(0, () => {
    // Load all European codes from map data to force the exhaustion branch.
    game.recentFlags = map.generateProblem({}).allFlags.filter(c => c.continent === 'Europa').map(c => c.code);
    const p = flags.generateProblem(game);
    assert.equal(p.code, 'al'); assert.deepEqual(game.recentFlags, ['al']);
  });
  assert.equal(flags.checkAnswer('  MÉXICO ', 'Mexico'), true);
  assert.equal(flags.checkAnswer('Colombia', 'Bolivia'), false);
});

test('world map returns valid country data with coordinates', () => {
  const result = map.generateProblem({});
  assert.equal(result.type, 'mapamundi'); assert.ok(result.allFlags.length > 100);
  assert.ok(result.allFlags.some(c => c.code === 'co' && c.name === 'Colombia'));
  for (const c of result.allFlags) {
    assert.match(c.code, /^[a-z]{2}$/); assert.equal(typeof c.name, 'string');
    assert.equal(c.coords.length, 2); assert.ok(c.coords[0] >= -90 && c.coords[0] <= 90);
    assert.ok(c.coords[1] >= -180 && c.coords[1] <= 180);
  }
  assert.equal(map.checkAnswer('anything', 'anything else'), true);
});

function makeGame() {
  const game = { players: [{ name: 'Ana' }, { name: 'Luis' }], currentPlayerIndex: 0 };
  withRandom(0.5, () => pyramid.generateProblem(game));
  return game;
}
function setCircles(game, name, values) {
  game.pyramidState.players[name].circles = values.map((val, id) => ({ id, val, active: true }));
}
function answer(game, value) { return pyramid.checkAnswer(value, 'VALID', game, 'Ana'); }

test('pyramid initializes players and preserves circles while resetting per-turn state', () => {
  const game = makeGame(); const state = game.pyramidState;
  assert.equal(state.turnCounter, 1); assert.equal(state.diceValue, 0); assert.equal(state.mode, 'NORMAL');
  for (const name of ['Ana', 'Luis']) {
    assert.equal(state.players[name].circles.length, 15); assert.equal(state.players[name].score, 60);
    assert.ok(state.players[name].circles.every(c => c.active && c.val === 4));
  }
  state.diceValue = 3; state.mode = 'REWARD_OFF_OWN'; state.modalMsg = { title: 'old' };
  const first = state.players.Ana.circles[0];
  const problem = pyramid.generateProblem(game);
  assert.equal(problem.answer, 'VALID'); assert.equal(problem.pyramidState, state);
  assert.equal(state.turnCounter, 2); assert.equal(state.diceValue, 0); assert.equal(state.mode, 'NORMAL');
  assert.equal(state.modalMsg, null); assert.equal(state.players.Ana.circles[0], first);
});

test('pyramid rolls, rejects invalid selection, and applies rule 1 to next player', () => {
  const game = makeGame(); setCircles(game, 'Ana', [1, 3]); setCircles(game, 'Luis', [2, 4]);
  assert.equal(withRandom(0, () => answer(game, 'ROLL')), 'ROLL');
  assert.equal(game.pyramidState.diceValue, 1);
  assert.equal(answer(game, 'CIRCLE_Luis_0'), false);
  assert.equal(answer(game, 'CIRCLE_Ana_1'), false);
  assert.equal(answer(game, 'CIRCLE_Ana_0'), 'ROLL');
  assert.equal(game.pyramidState.mode, 'RULE_1_ADD');
  assert.equal(answer(game, 'CIRCLE_Ana_1'), false);
  assert.equal(answer(game, 'CIRCLE_Luis_0'), true);
  assert.equal(game.pyramidState.players.Luis.circles[0].val, 3);
  assert.equal(game.pyramidState.players.Ana.score, 3);
});

test('pyramid reward, punishment, and winner paths', () => {
  for (const [random, mode] of [[0, 'REWARD_OFF_OWN'], [0.3, 'REWARD_OFF_OPP'], [0.6, 'PUNISH_ON_OWN']]) {
    const game = makeGame(); setCircles(game, 'Ana', [2, 3, 4]); setCircles(game, 'Luis', [3, 4]);
    game.pyramidState.diceValue = 2;
    assert.equal(withRandom(random, () => answer(game, 'CIRCLE_Ana_0')), 'ROLL');
    assert.equal(game.pyramidState.mode, mode);
    const target = mode === 'REWARD_OFF_OPP' ? 'CIRCLE_Luis_0' : mode === 'PUNISH_ON_OWN' ? 'CIRCLE_Ana_0' : 'CIRCLE_Ana_1';
    assert.equal(answer(game, target), true);
    if (mode === 'PUNISH_ON_OWN') assert.deepEqual(game.pyramidState.players.Ana.circles[0], { id: 0, val: 6, active: true });
  }
  const game = makeGame(); setCircles(game, 'Ana', [3]); setCircles(game, 'Luis', [2]);
  game.pyramidState.diceValue = 3;
  assert.equal(withRandom(0, () => answer(game, 'CIRCLE_Ana_0')), 'GAME_OVER_Ana');
  assert.equal(game.pyramidState.players.Ana.score, 0);
});

test('pyramid rule 6 handles subtract and add sequences', () => {
  const game = makeGame(); setCircles(game, 'Ana', [6, 2, 3]); setCircles(game, 'Luis', [1, 3]);
  game.pyramidState.diceValue = 6;
  assert.equal(answer(game, 'CIRCLE_Ana_0'), 'ROLL');
  assert.equal(game.pyramidState.mode, 'RULE_6_ROLL');
  assert.equal(withRandom(0.99, () => answer(game, 'ROLL_6')), 'ROLL');
  assert.equal(game.pyramidState.mode, 'RULE_6_SUBTRACT');
  assert.equal(answer(game, 'CIRCLE_Luis_0'), 'ROLL');
  assert.equal(game.pyramidState.players.Luis.circles[0].active, false);
  assert.equal(answer(game, 'CIRCLE_Luis_1'), false);
  assert.equal(answer(game, 'CIRCLE_Ana_1'), true);
  const other = makeGame(); setCircles(other, 'Ana', [6, 2, 3]); setCircles(other, 'Luis', [2]);
  other.pyramidState.diceValue = 6; answer(other, 'CIRCLE_Ana_0');
  assert.equal(withRandom(0, () => answer(other, 'ROLL_6')), 'ROLL');
  assert.equal(other.pyramidState.mode, 'RULE_6_ADD');
  assert.equal(answer(other, 'CIRCLE_Ana_1'), 'ROLL');
  assert.equal(answer(other, 'CIRCLE_Ana_2'), 'ROLL');
  assert.equal(answer(other, 'CIRCLE_Luis_0'), true);
});
