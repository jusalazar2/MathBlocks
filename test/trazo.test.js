'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const trazo = require('../server/games/trazo');

const LEVELS = ['facil', 'medio', 'dificil'];
const key = (a, b) => JSON.stringify([a, b].sort());
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const EPS = 1e-8;
// Coordinates are in a 100×100 viewBox. Eight units is a conservative
// readability floor for adjacent targets, rather than merely non-overlap.
const MIN_NODE_DISTANCE = 8;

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
  for (let i = 0; i < problem.nodes.length; i++) {
    for (let j = i + 1; j < problem.nodes.length; j++) {
      const a = problem.nodes[i], b = problem.nodes[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= MIN_NODE_DISTANCE - EPS,
        `vertices ${a.id} and ${b.id} must be separated by at least ${MIN_NODE_DISTANCE}`);
    }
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

// Compare drawings as embedded undirected graphs under any similarity
// transformation (translation, rotation, reflection and uniform scale).
// Enumerating a mapped ordered pair determines each possible transform; IDs,
// array order and edge direction have no bearing on the result.
function geometricallyEquivalent(left, right) {
  if (left.nodes.length !== right.nodes.length || left.edges.length !== right.edges.length) return false;
  const [a, b] = left.nodes;
  const dx = b.x - a.x, dy = b.y - a.y;
  const norm = dx * dx + dy * dy;
  if (norm < EPS) throw new Error('similarity comparison requires distinct nodes');
  const targetEdges = new Set(right.edges.map(edge => key(edge.a, edge.b)));
  for (const u of right.nodes) for (const v of right.nodes) {
    if (u === v) continue;
    const ux = v.x - u.x, uy = v.y - u.y;
    for (const reflected of [false, true]) {
      // Reflection in the x axis before rotation/scale, if requested.
      const sy = reflected ? -dy : dy;
      const real = (ux * dx + uy * sy) / norm;
      const imag = (uy * dx - ux * sy) / norm;
      const mapped = new Map();
      const claimed = new Set();
      for (const node of left.nodes) {
        const x = node.x - a.x, y = (node.y - a.y) * (reflected ? -1 : 1);
        const tx = u.x + real * x - imag * y;
        const ty = u.y + imag * x + real * y;
        const match = right.nodes.find(candidate => !claimed.has(candidate.id) &&
          Math.hypot(candidate.x - tx, candidate.y - ty) <= 1e-6);
        if (!match) break;
        mapped.set(node.id, match.id);
        claimed.add(match.id);
      }
      if (mapped.size === left.nodes.length &&
          left.edges.every(edge => targetEdges.has(key(mapped.get(edge.a), mapped.get(edge.b))))) return true;
    }
  }
  return false;
}

function transformed(problem, fn) {
  const ids = new Map(problem.nodes.map((node, i) => [node.id, `renamed-${i}`]));
  return {
    nodes: [...problem.nodes].reverse().map(node => ({ id: ids.get(node.id), ...fn(node) })),
    edges: [...problem.edges].reverse().map(edge => ({ a: ids.get(edge.b), b: ids.get(edge.a) }))
  };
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

test('similarity oracle recognizes transformations, reordering and changed graph topology', () => {
  const p = {
    nodes: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 3, y: 0 },
      { id: 'c', x: 1, y: 2 }, { id: 'd', x: 5, y: 4 }],
    edges: [{ a: 'a', b: 'b' }, { a: 'b', b: 'c' }, { a: 'c', b: 'd' }]
  };
  const angle = Math.PI / 7, c = Math.cos(angle), s = Math.sin(angle);
  for (const fn of [
    n => ({ x: n.x + 13, y: n.y - 7 }),
    n => ({ x: c * n.x - s * n.y, y: s * n.x + c * n.y }),
    n => ({ x: -n.x, y: n.y }),
    n => ({ x: 2.4 * n.x, y: 2.4 * n.y }),
    n => ({ x: 5 + 2 * (-c * n.x - s * n.y), y: 11 + 2 * (-s * n.x + c * n.y) })
  ]) assert.ok(geometricallyEquivalent(p, transformed(p, fn)));
  const stretched = transformed(p, n => ({ x: 2 * n.x, y: n.y }));
  assert.equal(geometricallyEquivalent(p, stretched), false, 'non-uniform scaling is not a similarity');
  const changed = transformed(p, n => ({ x: n.x, y: n.y }));
  changed.edges[0] = { a: 'renamed-0', b: 'renamed-3' };
  assert.equal(geometricallyEquivalent(p, changed), false, 'same points with different edges are different drawings');
});

test('geometry oracle rejects crossings, implicit vertices and insufficient separation', () => {
  const figure = (points, pairs) => ({ type: 'trazo', id: 'fixture', name: 'Fixture', difficulty: 'facil',
    nodes: points.map(([x, y], i) => ({ id: `n${i}`, x, y })),
    edges: pairs.map(([a, b], i) => ({ id: `e${i}`, a: `n${a}`, b: `n${b}` })) });
  const crossing = figure([[10, 10], [90, 90], [10, 90], [90, 10]],
    [[0, 1], [1, 2], [2, 3], [3, 0]]);
  assert.throws(() => assertProblem(crossing, 'facil'), /cross without a shared vertex/);
  const implicit = figure([[10, 50], [90, 50], [50, 50], [50, 90]],
    [[0, 1], [1, 2], [2, 3], [3, 0]]);
  assert.throws(() => assertProblem(implicit, 'facil'), /passes through unrelated vertex/);
  const overlap = figure([[10, 50], [90, 50], [50, 50]], [[0, 1], [0, 2], [1, 2]]);
  assert.throws(() => assertProblem(overlap, 'facil'), /passes through unrelated vertex/);
  const close = figure([[10, 10], [15, 10], [50, 50]], [[0, 1], [1, 2], [2, 0]]);
  assert.throws(() => assertProblem(close, 'facil'), /separated by at least/);
});

test('fixed exported catalogue has at least 100 figures', () => {
  const catalogue = trazo.FIGURAS_PREDEFINIDAS;
  assert.ok(Array.isArray(catalogue), 'FIGURAS_PREDEFINIDAS must be an exported array of figure objects');
  assert.ok(catalogue.length >= 100, `expected at least 100 fixed figures, got ${catalogue.length}`);
});

test('all 16 original figures remain available', () => {
  const ids = new Set(trazo.FIGURAS_PREDEFINIDAS.map(p => p.id));
  for (const id of ['casita', 'sobre', 'bandera', 'cometa', 'pez', 'montana', 'arbol', 'cohete',
    'barco', 'molino', 'flor', 'reloj', 'edificio', 'castillo', 'corona', 'escalera']) {
    assert.ok(ids.has(id), `missing original figure ${id}`);
  }
});

test('every catalogue figure is planar, well spaced, connected and Eulerian', () => {
  const catalogue = trazo.FIGURAS_PREDEFINIDAS;
  assert.ok(Array.isArray(catalogue));
  const ids = new Set(), count = Object.fromEntries(LEVELS.map(level => [level, 0]));
  for (const figure of catalogue) {
    assert.ok(LEVELS.includes(figure.difficulty), `unknown difficulty in ${figure.id}`);
    assert.ok(!ids.has(figure.id), `duplicate figure id ${figure.id}`);
    ids.add(figure.id);
    count[figure.difficulty]++;
    try { assertProblem(figure, figure.difficulty); }
    catch (error) { throw new Error(`invalid catalogue figure ${figure.id}: ${error.message}`, { cause: error }); }
  }
  for (const level of LEVELS) assert.ok(count[level] >= 10, `${level} needs at least 10 distinct figures`);
});

test('difficult figures have decisions and are never simple cycles', () => {
  for (const figure of trazo.FIGURAS_PREDEFINIDAS.filter(p => p.difficulty === 'dificil')) {
    const degree = new Map(figure.nodes.map(node => [node.id, 0]));
    for (const edge of figure.edges) {
      degree.set(edge.a, degree.get(edge.a) + 1);
      degree.set(edge.b, degree.get(edge.b) + 1);
    }
    assert.ok([...degree.values()].some(d => d >= 3), `${figure.id} is not branching`);
  }
  assert.equal(trazo.FIGURAS_PREDEFINIDAS.find(p => p.id === 'b-buho').difficulty, 'medio');
  assert.equal(trazo.FIGURAS_PREDEFINIDAS.find(p => p.id === 'flor-petalos').difficulty, 'dificil');
});

test('each level includes structurally branching figures, not only contours', () => {
  for (const level of LEVELS) {
    const branching = trazo.FIGURAS_PREDEFINIDAS.filter(p => {
      if (p.difficulty !== level) return false;
      const degree = new Map(p.nodes.map(n => [n.id, 0]));
      for (const edge of p.edges) {
        degree.set(edge.a, degree.get(edge.a) + 1);
        degree.set(edge.b, degree.get(edge.b) + 1);
      }
      return [...degree.values()].filter(d => d >= 3).length >= 2;
    });
    assert.ok(branching.length >= 8, `${level} needs at least 8 branching designs, got ${branching.length}`);
  }
});

test('fixed catalogue contains at least 100 similarity-distinct embedded graphs', () => {
  const catalogue = trazo.FIGURAS_PREDEFINIDAS;
  assert.ok(Array.isArray(catalogue));
  const unique = [];
  for (const figure of catalogue) {
    if (!unique.some(other => geometricallyEquivalent(other, figure))) unique.push(figure);
  }
  assert.ok(unique.length >= 100,
    `expected at least 100 geometrically distinct figures, got ${unique.length} from ${catalogue.length}`);
});

test('fixed catalogue generation respects difficulty, history and defensive copying', () => {
  const catalogue = trazo.FIGURAS_PREDEFINIDAS;
  assert.ok(Array.isArray(catalogue));
  const byId = new Map(catalogue.map(p => [p.id, p]));
  for (const level of LEVELS) withRandom(0, () => {
    const game = { trazoDifficulty: level, recentTrazos: [] };
    for (let i = 0; i < 40; i++) {
      const history = [...game.recentTrazos];
      const p = trazo.generateProblem(game);
      assert.ok(byId.has(p.templateId), `${p.templateId} is not from the fixed catalogue`);
      assert.equal(byId.get(p.templateId).difficulty, level);
      assert.ok(!history.includes(p.templateId), 'do not reuse a recent template');
      assert.deepEqual(game.recentTrazos, [...history, p.templateId].slice(-8));
      assert.deepEqual(p.nodes, byId.get(p.templateId).nodes);
      assert.deepEqual(p.edges, byId.get(p.templateId).edges);
      assert.notEqual(p.nodes, byId.get(p.templateId).nodes);
      assert.notEqual(p.nodes[0], byId.get(p.templateId).nodes[0]);
      assert.notEqual(p.edges[0], byId.get(p.templateId).edges[0]);
      assert.notEqual(p.id, p.templateId);
    }
  });
  withRandom(0, () => {
    assert.equal(trazo.generateProblem({ trazoDifficulty: 'invalid' }).difficulty, 'facil');
    assert.equal(trazo.generateProblem({}).difficulty, 'facil');
  });
  withRandom(0.999999, () => {
    for (const level of LEVELS) {
      const problem = trazo.generateProblem({ trazoDifficulty: level });
      assert.ok(problem.templateId.startsWith(`procedural-${level}-`));
      assertProblem(problem, level);
    }
  });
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
