'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  return port;
}

// Real Socket.IO over Engine.IO's WebSocket transport, without another dependency.
class Client {
  constructor(port) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    this.queue = [];
    this.waiters = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('error', reject, { once: true });
      this.ws.addEventListener('message', ({ data }) => {
        const text = String(data);
        if (text.startsWith('0')) this.ws.send('40');
        else if (text.startsWith('40')) resolve();
        else if (text === '2') this.ws.send('3');
        else if (text.startsWith('42')) {
          const [name, payload] = JSON.parse(text.slice(2));
          const i = this.waiters.findIndex(waiter => waiter.name === name);
          if (i === -1) this.queue.push({ name, payload });
          else this.waiters.splice(i, 1)[0].resolve(payload);
        }
      });
    });
  }
  emit(name, payload) { this.ws.send('42' + JSON.stringify(payload === undefined ? [name] : [name, payload])); }
  next(name, timeout = 4000) {
    const i = this.queue.findIndex(event => event.name === name);
    if (i !== -1) return Promise.resolve(this.queue.splice(i, 1)[0].payload);
    return new Promise((resolve, reject) => {
      const waiter = { name, resolve: value => { clearTimeout(timer); resolve(value); } };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter(item => item !== waiter);
        reject(new Error(`Timed out waiting for ${name}`));
      }, timeout);
      this.waiters.push(waiter);
    });
  }
  close() { this.ws.close(); }
}

async function setup(t, { accelerateReveal = false } = {}) {
  const port = await unusedPort();
  // In a test child only, shorten the long reveal timer while retaining the
  // server's advertised duration. All other timers and real sockets are intact.
  const timerHarness = `const original = global.setTimeout;
    global.setTimeout = (fn, delay, ...args) => original(fn, delay >= 8000 && delay <= 30000 ? 250 : delay, ...args);
    require('./server.js');`;
  const child = spawn(process.execPath, accelerateReveal ? ['-e', timerHarness] : ['server.js'], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${stderr}`)), 5000);
    child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited: ${code}: ${stderr}`)); });
  });
  const clients = [];
  t.after(() => clients.forEach(client => client.close()));
  async function connect() {
    const client = new Client(port);
    clients.push(client);
    await client.ready;
    return client;
  }
  const host = await connect(), ana = await connect(), luis = await connect(), spectator = await connect();
  host.emit('createGame', { players: [{ name: 'Ana' }, { name: 'Luis' }], maxSuma: 10, maxResta: 10 });
  const code = (await host.next('roomFound')).roomCode;
  for (const client of [ana, luis, spectator]) {
    client.emit('joinGame', code);
    await client.next('roomFound');
  }
  ana.emit('claimIdentity', 'Ana');
  await host.next('syncState');
  luis.emit('claimIdentity', 'Luis');
  await host.next('syncState');
  ana.emit('changeOperation', 'trazo');
  const state = await host.next('newProblem');
  assert.equal(state.currentOperation, 'trazo');
  assert.equal(state.currentPlayerIndex, 0);
  // Consume the initial broadcasts for every socket before testing later turns.
  await Promise.all([ana, luis, spectator].map(client => client.next('newProblem')));
  return { host, ana, luis, spectator, code, connect, state };
}

// Independent Hierholzer traversal using only the public nodes and edges.
function eulerPath(problem) {
  assert.ok(problem && typeof problem.id === 'string' && problem.id.length);
  assert.ok(Array.isArray(problem.nodes) && Array.isArray(problem.edges) && problem.edges.length);
  const adjacency = new Map(problem.nodes.map(node => [node.id, []]));
  assert.equal(adjacency.size, problem.nodes.length, 'unique vertex IDs');
  problem.edges.forEach((edge, i) => {
    assert.ok(adjacency.has(edge.a) && adjacency.has(edge.b));
    adjacency.get(edge.a).push({ next: edge.b, i });
    adjacency.get(edge.b).push({ next: edge.a, i });
  });
  const odd = [...adjacency].filter(([, edges]) => edges.length % 2).map(([id]) => id);
  assert.ok(odd.length === 0 || odd.length === 2, 'Eulerian graph');
  const stack = [odd[0] || problem.edges[0].a], trail = [], used = new Set();
  while (stack.length) {
    const id = stack[stack.length - 1];
    const edge = adjacency.get(id).find(candidate => !used.has(candidate.i));
    if (!edge) trail.push(stack.pop());
    else { used.add(edge.i); stack.push(edge.next); }
  }
  assert.equal(used.size, problem.edges.length, 'connected graph');
  assert.equal(trail.length, problem.edges.length + 1);
  return trail.reverse();
}

const failure = (problem, attemptId, reason) => ({ problemId: problem.id, attemptId, reason });
const answer = (problem, attemptId, path) => ({ problemId: problem.id, attemptId, path });

// A valid request on the same socket acts as a processing barrier: Socket.IO
// delivers each client's packets in order, avoiding fragile sleeps for no-event checks.
test('trazo enforces turn, spectator, stale-problem and duplicate attempts; scores failures and success', { timeout: 20000 }, async t => {
  const { host, ana, luis, spectator, state } = await setup(t);
  const problem = state.currentProblem;
  const path = eulerPath(problem);
  const stale = { ...problem, id: `${problem.id}-stale` };
  for (const client of [host, luis, spectator]) {
    client.emit('checkAnswer', answer(problem, 'foreign-answer', path));
    client.emit('trazoFail', failure(problem, 'foreign-fail', 'incompleto'));
    client.emit('changeOperation', 'suma');
  }
  ana.emit('trazoFail', failure(stale, 'old-fail', 'incompleto'));
  ana.emit('trazoFail', failure(problem, 'invalid-reason', 'otro'));
  ana.emit('trazoFail', failure(problem, 'fail-incomplete', 'incompleto'));
  let result = await host.next('trazoAttemptFailed');
  assert.equal(result.problemId, problem.id);
  assert.equal(result.reason, 'incompleto');
  assert.deepEqual(result.players[0].stats.trazo, { bien: 0, mal: 1 });
  assert.deepEqual(result.players[1].stats.trazo, { bien: 0, mal: 0 });
  ana.emit('trazoFail', failure(problem, 'fail-incomplete', 'incompleto'));
  ana.emit('checkAnswer', answer(problem, 'fail-incomplete', path)); // cross-event deduplication
  ana.emit('trazoFail', failure(problem, 'fail-repeat', 'repetido'));
  result = await host.next('trazoAttemptFailed');
  assert.equal(result.reason, 'repetido');
  assert.deepEqual(result.players[0].stats.trazo, { bien: 0, mal: 2 });
  ana.emit('checkAnswer', answer(stale, 'old-answer', path));
  const rejected = await ana.next('answerRejected');
  assert.equal(rejected.gameData.currentProblem.id, problem.id);
  assert.deepEqual(rejected.gameData.players[0].stats.trazo, { bien: 0, mal: 2 });
  ana.emit('checkAnswer', answer(problem, 'correct-path', path));
  ana.emit('checkAnswer', answer(problem, 'correct-path', path));
  ana.emit('trazoFail', failure(problem, 'after-correct', 'reiniciado'));
  result = await host.next('answerResult');
  assert.equal(result.operation, 'trazo');
  assert.equal(result.isCorrect, true);
  assert.deepEqual(result.players[0].stats.trazo, { bien: 1, mal: 2 });
  const next = await host.next('newProblem');
  assert.equal(next.currentOperation, 'trazo');
  assert.equal(next.currentPlayerIndex, 1);
  assert.notEqual(next.currentProblem.id, problem.id);
  assert.deepEqual(next.players[0].stats.trazo, { bien: 1, mal: 2 });
  assert.deepEqual(next.players[1].stats.trazo, { bien: 0, mal: 0 });
  eulerPath(next.currentProblem);
});

test('trazo difficulty is host-only, rejects invalid levels and makes the previous problem stale', { timeout: 15000 }, async t => {
  const { host, ana, luis, state } = await setup(t);
  const original = state.currentProblem;
  luis.emit('updateConfig', { operation: 'trazo', difficulty: 'dificil' });
  host.emit('updateConfig', { operation: 'trazo', difficulty: 'imposible' });
  assert.match(await host.next('errorMsg'), /invalida/i);
  host.emit('updateConfig', { operation: 'trazo', difficulty: 'medio' });
  let next = await host.next('newProblem');
  assert.equal(next.trazoDifficulty, 'medio');
  assert.equal(next.currentProblem.difficulty, 'medio');
  assert.notEqual(next.currentProblem.id, original.id);
  eulerPath(next.currentProblem);
  ana.emit('checkAnswer', answer(original, 'obsolete', eulerPath(original)));
  const rejected = await ana.next('answerRejected');
  assert.equal(rejected.gameData.currentProblem.id, next.currentProblem.id);
  assert.deepEqual(rejected.gameData.players[0].stats.trazo, { bien: 0, mal: 0 });
  ana.emit('trazoFail', failure(original, 'obsolete-fail', 'repetido'));
  ana.emit('trazoFail', failure(next.currentProblem, 'fresh-fail', 'incompleto'));
  const result = await host.next('trazoAttemptFailed');
  assert.equal(result.problemId, next.currentProblem.id);
  assert.deepEqual(result.players[0].stats.trazo, { bien: 0, mal: 1 });
  host.emit('updateConfig', { operation: 'trazo', difficulty: 'dificil' });
  next = await host.next('newProblem');
  assert.equal(next.trazoDifficulty, 'dificil');
  assert.equal(next.currentProblem.difficulty, 'dificil');
  eulerPath(next.currentProblem);
});

test('trazo reconnect preserves scores and rejects attempts for a disconnected turn’s old figure', { timeout: 15000 }, async t => {
  const { host, ana, luis, code, connect, state } = await setup(t);
  const old = state.currentProblem;
  ana.emit('trazoFail', failure(old, 'before-disconnect', 'incompleto'));
  assert.equal((await host.next('trazoAttemptFailed')).players[0].stats.trazo.mal, 1);
  ana.close();
  let next = await host.next('newProblem');
  assert.equal(next.currentPlayerIndex, 1);
  assert.equal(next.players[0].connected, false);
  assert.notEqual(next.currentProblem.id, old.id);
  assert.deepEqual(next.players[0].stats.trazo, { bien: 0, mal: 1 });
  const rejoined = await connect();
  rejoined.emit('joinGame', code);
  await rejoined.next('roomFound');
  rejoined.emit('claimIdentity', 'Ana');
  next = (await rejoined.next('syncState')).gameData;
  assert.equal(next.players[0].connected, true);
  assert.equal(next.currentPlayerIndex, 1);
  assert.deepEqual(next.players[0].stats.trazo, { bien: 0, mal: 1 });
  rejoined.emit('checkAnswer', answer(next.currentProblem, 'not-turn', eulerPath(next.currentProblem)));
  luis.emit('checkAnswer', answer(old, 'stale-after-disconnect', eulerPath(old)));
  assert.equal((await luis.next('answerRejected')).gameData.currentProblem.id, next.currentProblem.id);
  luis.emit('checkAnswer', answer(next.currentProblem, 'luis-correct', eulerPath(next.currentProblem)));
  const result = await host.next('answerResult');
  assert.equal(result.isCorrect, true);
  assert.deepEqual(result.players[0].stats.trazo, { bien: 0, mal: 1 });
  assert.deepEqual(result.players[1].stats.trazo, { bien: 1, mal: 0 });
  next = await host.next('newProblem');
  assert.equal(next.currentPlayerIndex, 0);
  assert.deepEqual(next.players[0].stats.trazo, { bien: 0, mal: 1 });
});

// Validate the revealed traversal independently rather than comparing with a
// single canonical Euler path: some figures have several correct solutions.
function assertSolution(problem, solution) {
  assert.ok(Array.isArray(solution));
  assert.equal(solution.length, problem.edges.length + 1);
  const available = new Set(problem.edges.map(({ a, b }) => [a, b].sort().join('\0')));
  const used = new Set();
  for (let i = 1; i < solution.length; i++) {
    const key = [solution[i - 1], solution[i]].sort().join('\0');
    assert.ok(available.has(key), 'solution uses an existing edge');
    assert.ok(!used.has(key), 'solution does not repeat an edge');
    used.add(key);
  }
  assert.equal(used.size, problem.edges.length);
}

function assertNoSolution(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    assert.notEqual(key, 'solution', 'solution must remain hidden before the outcome');
    assertNoSolution(child);
  }
}

test('three unique trazo failures reveal a valid solution to every client and advance once', { timeout: 12000 }, async t => {
  const { host, ana, luis, spectator, connect, code, state } = await setup(t, { accelerateReveal: true });
  const clients = [host, ana, luis, spectator];
  const problem = state.currentProblem;
  assertNoSolution(state);

  // Other players and an obsolete figure cannot consume attempts.
  for (const client of [host, luis, spectator]) client.emit('trazoFail', failure(problem, 'foreign', 'incompleto'));
  ana.emit('trazoFail', failure({ ...problem, id: `${problem.id}-old` }, 'stale', 'incompleto'));
  ana.emit('trazoFail', failure(problem, 'first', 'incompleto'));
  let failed = await host.next('trazoAttemptFailed');
  assert.equal(failed.problemId, problem.id);
  assert.equal(failed.failures, 1);
  assert.equal(failed.remaining, 2);
  assertNoSolution(failed);

  // A late-joining client receives the authoritative state with no answer.
  const observer = await connect();
  observer.emit('joinGame', code);
  const before = (await observer.next('roomFound')).gameData;
  assert.equal(before.currentProblem.id, problem.id);
  assertNoSolution(before);
  clients.push(observer);

  ana.emit('trazoFail', failure(problem, 'first', 'incompleto'));
  ana.emit('trazoFail', failure(problem, 'second', 'repetido'));
  failed = await host.next('trazoAttemptFailed');
  assert.equal(failed.failures, 2);
  assert.equal(failed.remaining, 1);
  assert.deepEqual(failed.players[0].stats.trazo, { bien: 0, mal: 2 });
  assertNoSolution(failed);
  ana.emit('checkAnswer', answer({ ...problem, id: `${problem.id}-old` }, 'stale-answer', eulerPath(problem)));
  const rejected = await ana.next('answerRejected');
  assertNoSolution(rejected);
  assert.equal(rejected.gameData.currentProblem.id, problem.id);
  assert.deepEqual(rejected.gameData.players[0].stats.trazo, { bien: 0, mal: 2 });

  ana.emit('trazoFail', failure(problem, 'third', 'reiniciado'));
  failed = await host.next('trazoAttemptFailed');
  assert.equal(failed.failures, 3);
  assert.equal(failed.remaining, 0);
  const results = await Promise.all(clients.map(client => client.next('answerResult')));
  for (const result of results) {
    assert.equal(result.isCorrect, 'failed');
    assert.equal(result.operation, 'trazo');
    assert.equal(result.problemId, problem.id);
    assert.equal(result.failures, 3);
    assert.ok(result.revealMs >= 9000 && result.revealMs <= 25000, 'reveal accommodates the length of the solution');
    assert.deepEqual(result.players[0].stats.trazo, { bien: 0, mal: 3 });
    assertSolution(problem, result.solution);
    assert.deepEqual(result.solution, results[0].solution);
  }
  // No action in the reveal window should score or schedule a second turn.
  ana.emit('trazoFail', failure(problem, 'fourth', 'incompleto'));
  ana.emit('idkAnswer');
  ana.emit('checkAnswer', answer(problem, 'after-reveal', eulerPath(problem)));
  const nextStates = await Promise.all(clients.map(client => client.next('newProblem')));
  for (const next of nextStates) {
    assert.equal(next.currentPlayerIndex, 1);
    assert.notEqual(next.currentProblem.id, problem.id);
    assert.deepEqual(next.players[0].stats.trazo, { bien: 0, mal: 3 });
    assertNoSolution(next);
  }
  assert.equal(host.queue.filter(event => event.name === 'answerResult').length, 0);
  assert.equal(host.queue.filter(event => event.name === 'trazoAttemptFailed').length, 0);

  // Old attempts cannot penalize the next player's fresh figure.
  luis.emit('trazoFail', failure(problem, 'old-after-transition', 'incompleto'));
  luis.emit('trazoFail', failure(nextStates[0].currentProblem, 'fresh', 'incompleto'));
  const fresh = await host.next('trazoAttemptFailed');
  assert.equal(fresh.problemId, nextStates[0].currentProblem.id);
  assert.equal(fresh.failures, 1);
  assert.deepEqual(fresh.players[1].stats.trazo, { bien: 0, mal: 1 });
});

test('idkAnswer reveals to all clients without a penalty and advances to the next player', { timeout: 12000 }, async t => {
  const { host, ana, luis, spectator, state } = await setup(t, { accelerateReveal: true });
  const clients = [host, ana, luis, spectator];
  const problem = state.currentProblem;
  assertNoSolution(state);
  ana.emit('trazoFail', failure(problem, 'before-skip', 'incompleto'));
  const failureEvent = await host.next('trazoAttemptFailed');
  assertNoSolution(failureEvent);
  assert.equal(failureEvent.failures, 1);
  // Only the current player may skip. This barrier checks other clients cannot
  // cause a reveal before Ana's valid failure is processed.
  for (const client of [host, luis, spectator]) client.emit('idkAnswer');
  ana.emit('trazoFail', failure(problem, 'before-skip-2', 'repetido'));
  const second = await host.next('trazoAttemptFailed');
  assert.equal(second.failures, 2);
  assertNoSolution(second);
  ana.emit('idkAnswer');
  const results = await Promise.all(clients.map(client => client.next('answerResult')));
  for (const result of results) {
    assert.equal(result.isCorrect, 'skipped');
    assert.equal(result.problemId, problem.id);
    assert.equal(result.operation, 'trazo');
    assert.ok(result.revealMs >= 9000 && result.revealMs <= 25000);
    assert.deepEqual(result.players[0].stats.trazo, { bien: 0, mal: 2 });
    assertSolution(problem, result.solution);
    assert.deepEqual(result.solution, results[0].solution);
  }
  ana.emit('idkAnswer');
  ana.emit('trazoFail', failure(problem, 'after-skip', 'incompleto'));
  const states = await Promise.all(clients.map(client => client.next('newProblem')));
  for (const next of states) {
    assert.equal(next.currentPlayerIndex, 1);
    assert.notEqual(next.currentProblem.id, problem.id);
    assert.deepEqual(next.players[0].stats.trazo, { bien: 0, mal: 2 });
    assert.deepEqual(next.players[1].stats.trazo, { bien: 0, mal: 0 });
    assertNoSolution(next);
  }
  assert.equal(host.queue.filter(event => event.name === 'answerResult').length, 0);
});
