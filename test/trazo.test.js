'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const trazo = require('../server/games/trazo');

const LEVELS = ['facil', 'medio', 'dificil'];
const key = (a, b) => JSON.stringify([a, b].sort());
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const EPS = 1e-8;

function onSegment(p, a, b) {
  return Math.abs(cross(a, b, p)) <= EPS &&
    p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS &&
    p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS;
}

function intersects(a, b, c, d) {
  const abC = cross(a, b, c), abD = cross(a, b, d);
  const cdA = cross(c, d, a), cdB = cross(c, d, b);
  if (((abC > EPS && abD < -EPS) || (abC < -EPS && abD > EPS)) &&
      ((cdA > EPS && cdB < -EPS) || (cdA < -EPS && cdB > EPS))) return true;
  return (Math.abs(abC) <= EPS && onSegment(c, a, b)) ||
    (Math.abs(abD) <= EPS && onSegment(d, a, b)) ||
    (Math.abs(cdA) <= EPS && onSegment(a, c, d)) ||
    (Math.abs(cdB) <= EPS && onSegment(b, c, d));
}

// Independent oracle: check the graph and the returned path, not just the engine's checker.
function assertProblem(problem, difficulty) {
  assert.equal(problem.type, 'trazo');
  assert.equal(problem.difficulty, difficulty);
  assert.equal(typeof problem.id, 'string');
  assert.ok(problem.id.length);
  assert.equal(typeof problem.name, 'string');
  assert.ok(problem.name.trim());
  assert.ok(Array.isArray(problem.nodes) && problem.nodes.length >= 2);
  assert.ok(Array.isArray(problem.edges) && problem.edges.length >= 1);
  assert.ok(problem.edges.length <= 80, 'problem must fit the bounded answer size');

  const nodes = new Map();
  const coords = new Set();
  for (const node of problem.nodes) {
    assert.equal(typeof node.id, 'string');
    assert.ok(node.id.length && !nodes.has(node.id), 'node IDs must be unique');
    assert.ok(Number.isFinite(node.x) && node.x >= 0 && node.x <= 100);
    assert.ok(Number.isFinite(node.y) && node.y >= 0 && node.y <= 100);
    assert.ok(!coords.has(`${node.x},${node.y}`), 'distinct nodes must not overlap');
    coords.add(`${node.x},${node.y}`);
    nodes.set(node.id, node);
  }
  const ids = new Set(), pairs = new Set();
  const adj = new Map([...nodes.keys()].map(id => [id, []]));
  for (const edge of problem.edges) {
    assert.equal(typeof edge.id, 'string');
    assert.ok(edge.id.length && !ids.has(edge.id), 'edge IDs must be unique');
    ids.add(edge.id);
    assert.ok(nodes.has(edge.a) && nodes.has(edge.b));
    assert.notEqual(edge.a, edge.b, 'self-loops are not drawable segments');
    const pair = key(edge.a, edge.b);
    assert.ok(!pairs.has(pair), 'duplicate undirected edge');
    pairs.add(pair);
    adj.get(edge.a).push(edge.b);
    adj.get(edge.b).push(edge.a);
    for (const node of nodes.values()) {
      if (node.id !== edge.a && node.id !== edge.b) {
        assert.ok(!onSegment(node, nodes.get(edge.a), nodes.get(edge.b)),
          `edge ${edge.id} passes through unrelated vertex ${node.id}`);
      }
    }
  }
  for (let i = 0; i < problem.edges.length; i++) {
    for (let j = i + 1; j < problem.edges.length; j++) {
      const e = problem.edges[i], f = problem.edges[j];
      if ([e.a, e.b].some(id => id === f.a || id === f.b)) continue;
      assert.ok(!intersects(nodes.get(e.a), nodes.get(e.b), nodes.get(f.a), nodes.get(f.b)),
        `edges ${e.id} and ${f.id} cross without a shared vertex`);
    }
  }
  const seen = new Set(), pending = [problem.nodes[0].id];
  while (pending.length) {
    const id = pending.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(...adj.get(id).filter(next => !seen.has(next)));
  }
  assert.equal(seen.size, nodes.size, 'all nodes must form one connected graph');
  const odd = [...adj.values()].filter(neighbors => neighbors.length % 2).length;
  assert.ok(odd === 0 || odd === 2, 'an Euler trail requires zero or two odd vertices');

  const path = trazo.solutionFor(problem);
  assert.ok(Array.isArray(path));
  assert.equal(path.length, problem.edges.length + 1);
  const remaining = new Set(pairs);
  for (let i = 1; i < path.length; i++) {
    const pair = key(path[i - 1], path[i]);
    assert.ok(remaining.delete(pair), 'solution must use each actual edge exactly once');
  }
  assert.equal(remaining.size, 0);
  assert.equal(trazo.checkAnswer(path, problem), true);
  assert.equal(trazo.checkAnswer([...path].reverse(), problem), true, 'undirected trails work in reverse');
  return path;
}

function withRandom(value, fn) {
  const original = Math.random;
  Math.random = () => value;
  try { return fn(); } finally { Math.random = original; }
}

test('exports the four requested engine operations', () => {
  for (const name of ['generateProblem', 'checkAnswer', 'solutionFor', 'generateProcedural']) {
    assert.equal(typeof trazo[name], 'function', name);
  }
});

test('hundreds of seeded procedural graphs are deterministic, planar, connected and solvable', () => {
  for (const difficulty of LEVELS) {
    for (let seed = 0; seed < 150; seed++) {
      const problem = trazo.generateProcedural(difficulty, seed);
      assert.deepEqual(trazo.generateProcedural(difficulty, seed), problem,
        `same seed and difficulty must reproduce graph ${difficulty}/${seed}`);
      assertProblem(problem, difficulty);
    }
  }
});

test('procedural difficulties increase graph complexity and different seeds vary layouts', () => {
  for (let seed = 0; seed < 30; seed++) {
    const problems = LEVELS.map(level => trazo.generateProcedural(level, seed));
    assert.ok(problems[0].edges.length < problems[1].edges.length);
    assert.ok(problems[1].edges.length < problems[2].edges.length);
  }
  for (const level of LEVELS) {
    const layouts = new Set(Array.from({ length: 40 }, (_, seed) => {
      const p = trazo.generateProcedural(level, seed);
      return JSON.stringify([p.nodes, p.edges]);
    }));
    assert.ok(layouts.size > 1, `${level} seed must affect the actual layout, not just its ID`);
  }
});

test('generated games satisfy the contract and avoid recent repeats, including constant RNG', () => {
  for (const difficulty of LEVELS) for (const random of [0, 0.5, 0.999999]) {
    withRandom(random, () => {
      const game = { trazoDifficulty: difficulty };
      const seen = [], roundIds = new Set();
      for (let i = 0; i < 60; i++) {
        const problem = trazo.generateProblem(game);
        assertProblem(problem, difficulty);
        assert.equal(typeof problem.templateId, 'string');
        assert.ok(!roundIds.has(problem.id), 'round IDs must be unique');
        roundIds.add(problem.id);
        assert.ok(!seen.slice(-8).includes(problem.templateId), `recent repetition of ${problem.templateId}`);
        seen.push(problem.templateId);
      }
    });
  }
});

test('all 16 named templates are available, planar, connected and solvable', () => {
  const found = new Map();
  withRandom(0, () => {
    for (const difficulty of LEVELS) {
      const game = { trazoDifficulty: difficulty };
      for (let i = 0; i < 120; i++) {
        const p = trazo.generateProblem(game);
        if (!p.templateId.startsWith('procedural-')) {
          assertProblem(p, difficulty);
          found.set(p.templateId, difficulty);
        }
      }
    }
  });
  for (const id of ['casita', 'sobre', 'bandera', 'cometa', 'pez', 'montana', 'arbol', 'cohete',
    'barco', 'molino', 'flor', 'reloj', 'edificio', 'castillo', 'corona', 'escalera']) {
    assert.ok(found.has(id), `missing template ${id}`);
  }
  assert.equal(found.size, 16);
});

test('solutions reject partial, repeated, nonexistent, malformed and oversized paths', () => {
  const problem = trazo.generateProcedural('medio', 7);
  const path = assertProblem(problem, 'medio');
  const malformed = [null, undefined, 1, 'n0', {}, [], [path[0]],
    path.slice(0, -1), [...path, path[path.length - 1]],
    [path[0], path[0], ...path.slice(2)],
    [path[0], '__not_a_node__', ...path.slice(2)],
    [path[0], 42, ...path.slice(2)],
    Array(10000).fill(path[0])];
  for (const candidate of malformed) {
    assert.equal(trazo.checkAnswer(candidate, problem), false, `invalid path ${String(candidate).slice(0, 60)}`);
  }
  // Traverse one edge back and forth: all vertices are real and the length is plausible,
  // but an undirected edge is repeated and another one remains untraversed.
  assert.equal(trazo.checkAnswer([path[0], path[1], path[0], ...path.slice(3)], problem), false);
  assert.equal(trazo.checkAnswer(path, null), false);
  assert.equal(trazo.checkAnswer(path, {}), false);
});

test('solutionFor and checkAnswer reject invalid or unsolvable graph structures', () => {
  const problem = trazo.generateProcedural('facil', 5);
  const clone = () => structuredClone(problem);
  const path = trazo.solutionFor(problem);
  const duplicate = clone();
  duplicate.edges.push({ ...duplicate.edges[0], id: 'duplicate-edge' });
  const reverse = clone();
  reverse.edges.push({ id: 'reverse-edge', a: reverse.edges[0].b, b: reverse.edges[0].a });
  const selfLoop = clone();
  selfLoop.edges[0].b = selfLoop.edges[0].a;
  const missing = clone();
  missing.edges[0].a = '__missing__';
  const duplicateNode = clone();
  duplicateNode.nodes.push({ ...duplicateNode.nodes[0] });
  const disconnected = clone();
  disconnected.nodes.push({ id: 'isolated', x: 0, y: 0 });
  const moreOdd = {
    nodes: ['a', 'b', 'c', 'd'].map((id, i) => ({ id, x: i, y: 0 })),
    edges: ['b', 'c', 'd'].map((b, i) => ({ id: `e${i}`, a: 'a', b }))
  };
  for (const invalid of [null, {}, duplicate, reverse, selfLoop, missing, duplicateNode, moreOdd]) {
    assert.equal(trazo.solutionFor(invalid), null);
    assert.equal(trazo.checkAnswer(path, invalid), false);
  }
  // An isolated vertex makes the whole displayed graph disconnected; it must not
  // produce a purported solution for a figure with an unreachable vertex.
  assert.equal(trazo.solutionFor(disconnected), null);
  assert.equal(trazo.checkAnswer(path, disconnected), false);
});
