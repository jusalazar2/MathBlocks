'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const lectura = require('../server/games/lectura');

test('all levels generate curated local problems and non-repeating fresh IDs', () => {
  assert.deepEqual(lectura.LEVELS, ['silabas', 'palabras', 'frases', 'parrafos']);
  for (const level of lectura.LEVELS) {
    const game = { lecturaLevel: level };
    const ids = new Set();
    const recent = [];
    for (let i = 0; i < 40; i++) {
      const p = lectura.generateProblem(game);
      assert.equal(p.type, 'lectura');
      assert.equal(p.level, level);
      assert.match(p.id, /^[a-f0-9]{24}$/);
      assert.ok(!ids.has(p.id));
      ids.add(p.id);
      assert.equal(typeof p.phrase, 'string');
      assert.ok(p.phrase.length);
      assert.ok(!recent.slice(-5).includes(p.phrase));
      recent.push(p.phrase);
      if (level === 'silabas') {
        assert.ok(Array.isArray(p.syllables));
        assert.ok(p.syllables.length >= 2);
        assert.equal(p.syllables.join(''), p.phrase);
      } else assert.equal(p.syllables, undefined);
      assert.equal(p.image, undefined);
      assert.equal(lectura.checkAnswer(p.phrase, p), true);
    }
  }
  assert.equal(lectura.generateProblem({ lecturaLevel: 'bogus' }).level, 'silabas');
});

test('normalization tolerates accents, casing, punctuation and whitespace without losing ñ or words', () => {
  for (const [answer, phrase, expected] of [
    ['  EL GATO  duerme EN la cama ', 'El gato duerme en la cama.', true],
    ['mama preparo sopa', 'Mamá preparó sopa.', true],
    ['  piñata  ', 'piñata', true],
    ['ano', 'año', false],
    ['cas a', 'casa', false],
    ['otra frase', 'La frase', false],
    ['!!!', '!!!', false],
    [null, 'hola', false],
    ['hola', null, false]
  ]) assert.equal(lectura.checkAnswer(answer, { phrase }), expected);
});
