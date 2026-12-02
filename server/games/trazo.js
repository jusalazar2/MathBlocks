'use strict';

// Graphlib is a general graph library; it does not provide this game's planar
// figure generator or answer validation. These small graphs need no dependency.
const { randomUUID } = require('node:crypto');
const MAX_EDGES = 80;
const RECENT_LIMIT = 8;
const LEVELS = ['facil', 'medio', 'dificil'];

// Edges are indexed into points. Every figure is a connected Eulerian graph;
// shared vertices are explicit, including where strokes meet.
const FIGURES = [
    ['casita', 'Casita', 'facil', [[15,85],[85,85],[85,45],[50,15],[15,45]], [[0,1],[1,2],[2,3],[3,4],[4,0],[4,2]]],
    ['sobre', 'Sobre', 'facil', [[15,25],[85,25],[85,75],[15,75],[50,50]], [[0,1],[1,2],[2,3],[3,0],[0,4],[1,4]]],
    ['bandera', 'Bandera', 'facil', [[20,15],[20,85],[20,55],[80,55],[80,15]], [[0,2],[2,1],[0,4],[4,3],[3,2]]],
    ['cometa', 'Cometa', 'facil', [[50,10],[20,40],[50,70],[80,40],[50,90]], [[0,1],[1,2],[2,3],[3,0],[2,4]]],
    ['pez', 'Pez', 'facil', [[15,50],[45,25],[80,50],[45,75],[10,25],[10,75]], [[0,1],[1,2],[2,3],[3,0],[0,4],[4,5],[5,0]]],
    ['montana', 'Montaña', 'facil', [[10,80],[40,20],[60,60],[75,35],[95,80]], [[0,1],[1,2],[2,3],[3,4],[4,0]]],
    ['arbol', 'Árbol', 'facil', [[50,10],[15,65],[35,65],[35,90],[65,90],[65,65],[85,65]], [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,0]]],
    ['cohete', 'Cohete', 'facil', [[50,10],[25,40],[25,75],[50,90],[75,75],[75,40]], [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[2,4]]],
    ['barco', 'Barco', 'medio', [[10,65],[25,85],[75,85],[90,65],[50,65],[50,10],[20,55],[50,55]], [[0,1],[1,2],[2,3],[3,4],[4,0],[4,7],[7,5],[5,6],[6,7]]],
    ['molino', 'Molino', 'medio', [[50,50],[50,10],[65,10],[65,35],[90,50],[90,65],[65,65],[50,90],[35,90],[35,65],[10,50],[10,35],[35,35]], [[0,1],[1,2],[2,3],[3,0],[0,4],[4,5],[5,6],[6,0],[0,7],[7,8],[8,9],[9,0],[0,10],[10,11],[11,12],[12,0]]],
    ['flor', 'Flor', 'medio', [[50,45],[50,15],[70,20],[80,40],[70,65],[50,75],[30,65],[20,40],[30,20]], [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[8,1],[1,3],[3,5],[5,7],[7,0]]],
    ['reloj', 'Reloj', 'medio', [[50,10],[80,20],[90,50],[80,80],[50,90],[20,80],[10,50],[20,20],[50,50]], [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,0],[0,8],[8,2]]],
    ['edificio', 'Edificio', 'medio', [[15,90],[85,90],[85,10],[15,10],[15,50],[85,50]], [[0,1],[1,5],[5,2],[2,3],[3,4],[4,0],[4,5]]],
    ['castillo', 'Castillo', 'dificil', [[10,90],[90,90],[90,25],[75,25],[75,45],[60,45],[60,20],[40,20],[40,45],[25,45],[25,25],[10,25],[10,65],[90,65]], [[0,1],[1,13],[13,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[8,9],[9,10],[10,11],[11,12],[12,0],[12,13]]],
    ['corona', 'Corona', 'dificil', [[10,80],[90,80],[90,30],[70,55],[50,15],[30,55],[10,30],[10,65],[90,65]], [[0,1],[1,8],[8,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,0],[7,8]]],
    ['escalera', 'Escalera', 'dificil', [[15,90],[85,90],[85,10],[70,10],[70,30],[55,30],[55,50],[40,50],[40,70],[25,70],[25,90]], [[0,10],[10,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[8,9],[9,10]]]
];

function makeProblem(id, name, difficulty, points, pairs) {
    return {
        type: 'trazo', id, name,
        nodes: points.map(([x, y], i) => ({ id: `n${i}`, x, y })),
        edges: pairs.map(([a, b], i) => ({ id: `e${i}`, a: `n${a}`, b: `n${b}` })),
        difficulty
    };
}

function edgeKey(a, b) { return a < b ? `${a}\0${b}` : `${b}\0${a}`; }

// Also validates arbitrary problem objects before any answer is accepted.
function graphOf(problem) {
    if (!problem || !Array.isArray(problem.nodes) || !Array.isArray(problem.edges) ||
        problem.nodes.length < 2 || problem.nodes.length > MAX_EDGES + 1 ||
        problem.edges.length < 1 || problem.edges.length > MAX_EDGES) return null;
    const graph = new Map();
    for (const node of problem.nodes) {
        if (!node || typeof node.id !== 'string' || !node.id || node.id.length > 128 || graph.has(node.id)) return null;
        graph.set(node.id, []);
    }
    const edges = new Set();
    for (const edge of problem.edges) {
        if (!edge || typeof edge.a !== 'string' || typeof edge.b !== 'string' ||
            edge.a === edge.b || !graph.has(edge.a) || !graph.has(edge.b)) return null;
        const key = edgeKey(edge.a, edge.b);
        if (edges.has(key)) return null;
        edges.add(key);
        graph.get(edge.a).push(edge.b);
        graph.get(edge.b).push(edge.a);
    }
    if ([...graph.values()].some(neighbors => neighbors.length === 0)) return null;
    return { graph, edges };
}

function checkAnswer(path, problem) {
    if (!Array.isArray(path) || path.length < 2 || path.length > MAX_EDGES + 1) return false;
    const data = graphOf(problem);
    if (!data || path.length !== data.edges.size + 1) return false;
    const used = new Set();
    for (let i = 0; i < path.length; i++) {
        if (typeof path[i] !== 'string' || !data.graph.has(path[i])) return false;
        if (i) {
            const key = edgeKey(path[i - 1], path[i]);
            if (!data.edges.has(key) || used.has(key)) return false;
            used.add(key);
        }
    }
    return used.size === data.edges.size;
}

// Hierholzer, with a final validation that also rejects disconnected graphs.
function solutionFor(problem) {
    const data = graphOf(problem);
    if (!data) return null;
    const odd = [...data.graph].filter(([, neighbors]) => neighbors.length % 2).map(([id]) => id);
    if (odd.length !== 0 && odd.length !== 2) return null;
    const start = odd[0] || [...data.graph].find(([, neighbors]) => neighbors.length)?.[0];
    const stack = [start], result = [], used = new Set();
    while (stack.length) {
        const node = stack[stack.length - 1];
        const next = data.graph.get(node).find(neighbor => !used.has(edgeKey(node, neighbor)));
        if (next === undefined) result.push(stack.pop());
        else { used.add(edgeKey(node, next)); stack.push(next); }
    }
    result.reverse();
    return checkAnswer(result, problem) ? result : null;
}

// Reproducible PRNG; same difficulty and seed produce the identical layout.
function randomFrom(seed) {
    const text = String(seed);
    let state = 2166136261;
    for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 16777619);
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let n = state;
        n = Math.imul(n ^ n >>> 15, n | 1);
        n ^= n + Math.imul(n ^ n >>> 7, n | 61);
        return ((n ^ n >>> 14) >>> 0) / 4294967296;
    };
}

// A chain of triangular petals, each attached at exactly one shared vertex.
// Increasing x coordinates guarantee a planar layout with spacious vertices.
function generateProcedural(difficulty, seed) {
    if (!LEVELS.includes(difficulty)) difficulty = 'facil';
    const random = randomFrom(seed);
    const count = { facil: 2, medio: 3, dificil: 4 }[difficulty];
    const points = [], pairs = [];
    const middle = 50 + Math.round((random() - 0.5) * 8);
    for (let i = 0; i <= count; i++) points.push([10 + 80 * i / count, middle]);
    for (let i = 0; i < count; i++) {
        const x = 10 + 80 * (i + 0.5) / count;
        const rise = 17 + Math.round(random() * 12);
        const side = (i + (random() < 0.5 ? 0 : 1)) % 2 ? 1 : -1;
        const tip = points.length;
        points.push([x, middle + side * rise]);
        pairs.push([i, i + 1], [i + 1, tip], [tip, i]);
    }
    // Geometry can be mirrored and shifted by the seed, still without crossings.
    if (random() < 0.5) for (const point of points) point[0] = 100 - point[0];
    const suffix = encodeURIComponent(String(seed)).slice(0, 160);
    return makeProblem(`procedural-${difficulty}-${suffix}`, 'Cadena de triángulos', difficulty, points, pairs);
}

const templates = [...FIGURES, ...require('./trazo-figuras')].map(([id, name, difficulty, points, pairs]) =>
    makeProblem(id, name, difficulty, points, pairs));
// Validate fixed graphs once, rather than solving the whole pool every round.
const templatesByLevel = Object.fromEntries(LEVELS.map(level => [level,
    templates.filter(figure => figure.difficulty === level && solutionFor(figure))]));

function generateProblem(game) {
    if (!game || typeof game !== 'object') game = {};
    const difficulty = LEVELS.includes(game.trazoDifficulty) ? game.trazoDifficulty : 'facil';
    if (!Array.isArray(game.recentTrazos)) game.recentTrazos = [];
    const pool = templatesByLevel[difficulty];
    let candidates = pool.filter(figure => !game.recentTrazos.includes(figure.id));
    // If a caller supplies a stale or full history, fall back to the whole pool.
    if (!candidates.length) candidates = pool;
    let problem;
    if (Math.random() < 0.9) {
        const chosen = candidates[Math.floor(Math.random() * candidates.length)];
        problem = { ...chosen, nodes: chosen.nodes.map(node => ({ ...node })), edges: chosen.edges.map(edge => ({ ...edge })) };
    } else {
        // A monotonic suffix prevents a constant RNG from repeating a recent seed.
        const sequence = (game.trazoSequence = (Number.isSafeInteger(game.trazoSequence) && game.trazoSequence >= 0 && game.trazoSequence < Number.MAX_SAFE_INTEGER ? game.trazoSequence : 0) + 1);
        const seed = `${Math.floor(Math.random() * 0x100000000).toString(36)}-${sequence}`;
        problem = generateProcedural(difficulty, seed);
    }
    const templateId = problem.id;
    game.recentTrazos.push(templateId);
    if (game.recentTrazos.length > RECENT_LIMIT) game.recentTrazos.splice(0, game.recentTrazos.length - RECENT_LIMIT);
    // A fresh round ID is distinct from its template, even across process restarts.
    problem.templateId = templateId;
    problem.id = randomUUID();
    return problem;
}

module.exports = { generateProblem, checkAnswer, solutionFor, generateProcedural, FIGURAS_PREDEFINIDAS: templates };
