'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const capitals = require('../server/games/capitales');
const map = require('../server/games/mapamundi');

const geography = map.generateProblem({}).allFlags;
const byCode = new Map(geography.map(country => [country.code, country]));
const normalize = value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

function withRandom(value, callback) {
  const original = Math.random;
  Math.random = () => value;
  try { return callback(); } finally { Math.random = original; }
}

function assertValidProblem(problem) {
  assert.equal(problem.type, 'capitales');
  assert.match(problem.code, /^[a-z]{2}$/);
  const country = byCode.get(problem.code);
  assert.ok(country, `unknown country code ${problem.code}`);
  assert.equal(problem.countryName, country.name);
  assert.equal(problem.continent, country.continent);
  assert.deepEqual(problem.coords, country.coords);
  assert.equal(problem.coords.length, 2);
  assert.ok(problem.coords[0] >= -90 && problem.coords[0] <= 90);
  assert.ok(problem.coords[1] >= -180 && problem.coords[1] <= 180);
  assert.equal(problem.flagUrl, `https://flagcdn.com/w320/${problem.code}.png`);
  assert.equal(typeof problem.answer, 'string');
  assert.ok(problem.answer.trim().length > 0);
  assert.ok(Array.isArray(problem.options));
  assert.equal(problem.options.length, 4);
  for (const option of problem.options) {
    assert.equal(typeof option, 'string');
    assert.ok(option.trim().length > 0);
  }
  assert.equal(new Set(problem.options.map(normalize)).size, 4, 'options must remain distinct after normalization');
  assert.equal(problem.options.filter(option => option === problem.answer).length, 1);
  for (const option of problem.options) {
    assert.equal(capitals.checkAnswer(option, problem.answer), option === problem.answer);
  }
}

test('problems have coherent country metadata and four unique, checkable choices', () => {
  for (const random of [0, 0.5, 0.999999]) withRandom(random, () => {
    const game = {};
    for (let i = 0; i < 40; i++) assertValidProblem(capitals.generateProblem(game));
  });
});

test('continent selection includes Caribbean in America and respects multiple filters', () => {
  for (const [continents, accepts] of [
    [['Europa'], c => c === 'Europa'],
    [['Asia', 'Oceanía'], c => c === 'Asia' || c === 'Oceanía'],
    [['América'], c => c.includes('América') || c === 'El Caribe'],
    [['El Caribe'], c => c === 'El Caribe']
  ]) {
    for (const random of [0, 0.999999]) withRandom(random, () => {
      const game = { continents };
      for (let i = 0; i < 30; i++) {
        const problem = capitals.generateProblem(game);
        assert.ok(accepts(problem.continent), `${continents}: got ${problem.continent}`);
        assertValidProblem(problem);
      }
    });
  }
  // Force the available pool to Caribbean countries without relying on ordering.
  const recentCapitals = geography.filter(c => c.continent.includes('América')).map(c => c.code);
  const caribbean = withRandom(0, () => capitals.generateProblem({ continents: ['América'], recentCapitals }));
  assert.equal(caribbean.continent, 'El Caribe');
});

test('narrow region still offers four distinct answers and resets when exhausted', () => {
  // America del Norte contains only a few countries; distractors must use the wider pool if needed.
  const game = { continents: ['América del Norte'] };
  withRandom(0, () => {
    const first = capitals.generateProblem(game);
    assert.equal(first.continent, 'América del Norte');
    assertValidProblem(first);
    game.recentCapitals = geography.filter(c => c.continent === 'América del Norte').map(c => c.code);
    const afterExhaustion = capitals.generateProblem(game);
    assert.equal(afterExhaustion.continent, 'América del Norte');
    assert.deepEqual(game.recentCapitals, [afterExhaustion.code]);
    assertValidProblem(afterExhaustion);
  });
});

test('empty and unrecognized filters fall back to the full default pool', () => {
  for (const random of [0, 0.999999]) withRandom(random, () => {
    const expected = capitals.generateProblem({});
    for (const continents of [[], ['no-such-continent']]) {
      const actual = capitals.generateProblem({ continents });
      assert.equal(actual.code, expected.code);
      assertValidProblem(actual);
    }
  });
});

test('recent history stores codes, avoids last 15 and evicts the oldest', () => {
  const game = { continents: ['Europa'] };
  withRandom(0, () => {
    const seen = [];
    for (let i = 0; i < 35; i++) {
      const problem = capitals.generateProblem(game);
      assert.ok(!seen.slice(-15).includes(problem.code), `recent code repeated: ${problem.code}`);
      seen.push(problem.code);
      assert.deepEqual(game.recentCapitals, seen.slice(-15));
    }
    assert.equal(game.recentCapitals.length, 15);
  });
});

test('answers ignore case, accents, decomposed accents and surrounding whitespace only', () => {
  for (const [response, expected] of [
    ['  BOGOTÁ  ', 'Bogota'],
    ['bogota\u0301', 'BOGOTÁ'],
    ['  MÉXICO ', 'Mexico'],
    ['Paris', 'Londres']
  ]) assert.equal(capitals.checkAnswer(response, expected), normalize(response) === normalize(expected));
  assert.equal(capitals.checkAnswer('Bog ota', 'Bogota'), false);
  for (const invalid of [null, undefined, 123, {}, []]) {
    assert.equal(capitals.checkAnswer(invalid, 'Bogotá'), false);
    assert.equal(capitals.checkAnswer('Bogotá', invalid), false);
  }
});

test('well-known countries map to correct capitals', () => {
  const expected = new Map([
    ['co', 'Bogotá'], ['fr', 'París'], ['jp', 'Tokio'], ['es', 'Madrid'], ['ar', 'Buenos Aires']
  ]);
  // Exclude every other country, making each target deterministic if present in the pool.
  for (const [code, answer] of expected) {
    const game = { recentCapitals: geography.filter(c => c.code !== code).map(c => c.code) };
    const problem = withRandom(0, () => capitals.generateProblem(game));
    assert.equal(problem.code, code, `country ${code} must be available`);
    assert.equal(capitals.checkAnswer(problem.answer, answer), true, `${code} has incorrect capital ${problem.answer}`);
    assertValidProblem(problem);
  }
});
