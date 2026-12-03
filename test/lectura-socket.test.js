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
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}
class Client {
  constructor(port) {
    this.queue = []; this.waiters = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve; this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', ({ data }) => {
      const text = String(data);
      if (text.startsWith('0')) this.ws.send('40');
      else if (text.startsWith('40')) this.resolveReady();
      else if (text === '2') this.ws.send('3');
      else if (text.startsWith('42')) {
        const [name, payload] = JSON.parse(text.slice(2));
        const i = this.waiters.findIndex(w => w.name === name);
        if (i < 0) this.queue.push({ name, payload });
        else this.waiters.splice(i, 1)[0].resolve(payload);
      }
    });
  }
  emit(name, payload) { this.ws.send('42' + JSON.stringify(payload === undefined ? [name] : [name, payload])); }
  next(name, timeout = 4000) {
    const i = this.queue.findIndex(e => e.name === name);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0].payload);
    return new Promise((resolve, reject) => {
      const waiter = { name, resolve: value => { clearTimeout(timer); resolve(value); } };
      const timer = setTimeout(() => { this.waiters = this.waiters.filter(w => w !== waiter); reject(new Error(`Timeout: ${name}`)); }, timeout);
      this.waiters.push(waiter);
    });
  }
  close() { this.ws.close(); }
}
async function start(t) {
  const port = await unusedPort();
  const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = ''; child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${stderr}`)), 5000);
    child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited: ${code}: ${stderr}`)); });
  });
  const clients = [new Client(port), new Client(port), new Client(port), new Client(port)];
  t.after(() => clients.forEach(client => client.close()));
  await Promise.all(clients.map(client => client.ready));
  const [host, ana, luis, maria] = clients;
  host.emit('createGame', { players: [{ name: 'Ana' }, { name: 'Luis' }], maxSuma: 10, maxResta: 10 });
  const created = await host.next('roomFound');
  await Promise.all([ana, luis, maria].map(async client => { client.emit('joinGame', created.roomCode); await client.next('roomFound'); }));
  ana.emit('claimIdentity', 'Ana'); await host.next('syncState');
  luis.emit('claimIdentity', 'Luis'); await host.next('syncState');
  return { host, ana, luis, maria };
}

test('lectura: authorized configuration, validation, retry, turns and skip over real sockets', { timeout: 20000 }, async t => {
  const { host, ana, luis, maria } = await start(t);
  host.emit('updateConfig', { operation: 'lectura', level: 'silabas' });
  let state = (await host.next('syncState')).gameData;
  assert.equal(state.lecturaLevel, 'silabas');
  ana.emit('changeOperation', 'lectura');
  state = await host.next('newProblem');
  const first = state.currentProblem;
  assert.equal(first.level, 'silabas'); assert.equal(first.type, 'lectura');
  assert.equal(first.syllables.join(''), first.phrase);
  assert.deepEqual(state.players[0].stats.lectura, { bien: 0, mal: 0 });
  // Out-of-turn responses are rejected only to the requester, without results.
  luis.emit('checkAnswer', { problemId: first.id, answer: first.phrase });
  let rejected = await luis.next('answerRejected');
  assert.equal(rejected.operation, 'lectura'); assert.equal(rejected.problemId, first.id);
  assert.equal(rejected.gameData.currentProblem.id, first.id);
  assert.equal(host.queue.some(e => e.name === 'answerResult'), false);
  luis.emit('updateConfig', { operation: 'lectura', level: 'palabras' });
  luis.emit('claimIdentity', 'Ana'); await luis.next('identityRejected');
  for (const payload of [first.phrase, {}, { problemId: 'old', answer: first.phrase }, { problemId: first.id, answer: '' }, { problemId: first.id, answer: 'x'.repeat(501) }]) {
    ana.emit('checkAnswer', payload);
    rejected = await ana.next('answerRejected');
    assert.equal(rejected.operation, 'lectura');
    assert.equal(rejected.problemId, payload && typeof payload === 'object' ? payload.problemId : undefined);
    assert.deepEqual(rejected.gameData.players[0].stats.lectura, { bien: 0, mal: 0 });
    assert.equal(rejected.gameData.currentProblem.id, first.id);
  }
  ana.emit('checkAnswer', { problemId: first.id, answer: 'palabra equivocada' });
  let result = await host.next('answerResult');
  assert.equal(result.isCorrect, false); assert.equal(result.problemId, first.id);
  assert.deepEqual(result.players[0].stats.lectura, { bien: 0, mal: 0 });
  ana.emit('checkAnswer', { problemId: first.id, answer: ` ${first.phrase.toUpperCase()}! ` });
  ana.emit('checkAnswer', { problemId: first.id, answer: first.phrase });
  result = await host.next('answerResult');
  assert.equal(result.isCorrect, true); assert.equal(result.correctAnswer, first.phrase);
  assert.deepEqual(result.players[0].stats.lectura, { bien: 1, mal: 0 });
  rejected = await ana.next('answerRejected');
  assert.equal(rejected.problemId, first.id); assert.equal(rejected.gameData.transitionPending, true);
  state = await host.next('newProblem');
  assert.equal(state.currentPlayerIndex, 1); assert.notEqual(state.currentProblem.id, first.id);
  assert.equal(host.queue.some(e => e.name === 'answerResult'), false);
  const second = state.currentProblem;
  luis.emit('checkAnswer', { problemId: first.id, answer: first.phrase });
  assert.equal((await luis.next('answerRejected')).gameData.currentProblem.id, second.id);
  host.emit('addPlayer', 'Maria');
  state = (await host.next('syncState')).gameData;
  assert.deepEqual(state.players[2].stats.lectura, { bien: 0, mal: 0 });
  maria.emit('claimIdentity', 'Maria'); await host.next('syncState');
  luis.emit('idkAnswer', { problemId: second.id });
  result = await host.next('answerResult');
  assert.equal(result.isCorrect, 'skipped'); assert.equal(result.problemId, second.id);
  assert.deepEqual(result.players[1].stats.lectura, { bien: 0, mal: 0 });
  state = await host.next('newProblem'); assert.equal(state.currentPlayerIndex, 2);
  host.emit('updateConfig', { operation: 'lectura', level: 'INVALID' });
  await host.next('errorMsg');
  for (const level of ['palabras', 'frases', 'parrafos', 'silabas']) {
    host.emit('updateConfig', { operation: 'lectura', level });
    state = await host.next('newProblem');
    assert.equal(state.lecturaLevel, level); assert.equal(state.currentProblem.level, level);
    assert.notEqual(state.currentProblem.id, second.id);
  }
});

test('lectura: stale skips, transition and operation changes cannot mutate another turn or game', { timeout: 20000 }, async t => {
  const { host, ana, luis } = await start(t);
  ana.emit('changeOperation', 'lectura');
  let state = await host.next('newProblem');
  const first = state.currentProblem;
  for (const payload of [undefined, {}, { problemId: 'old' }]) {
    ana.emit('idkAnswer', payload);
    const rejected = await ana.next('answerRejected');
    assert.equal(rejected.operation, 'lectura');
    assert.equal(rejected.problemId, payload?.problemId);
    assert.equal(rejected.gameData.currentProblem.id, first.id);
    assert.equal(rejected.gameData.currentPlayerIndex, 0);
  }
  luis.emit('idkAnswer', { problemId: first.id });
  let rejected = await luis.next('answerRejected');
  assert.equal(rejected.problemId, first.id);
  assert.deepEqual(rejected.gameData.players[0].stats.lectura, { bien: 0, mal: 0 });
  assert.equal(host.queue.some(e => e.name === 'answerResult'), false);
  ana.emit('idkAnswer', { problemId: first.id });
  assert.equal((await host.next('answerResult')).isCorrect, 'skipped');
  ana.emit('idkAnswer', { problemId: first.id });
  rejected = await ana.next('answerRejected');
  assert.equal(rejected.problemId, first.id); assert.equal(rejected.gameData.transitionPending, true);
  luis.emit('checkAnswer', { problemId: first.id, answer: first.phrase });
  rejected = await luis.next('answerRejected');
  assert.equal(rejected.problemId, first.id); assert.equal(rejected.gameData.transitionPending, true);
  state = await host.next('newProblem');
  const second = state.currentProblem;
  assert.notEqual(first.id, second.id); assert.equal(state.currentPlayerIndex, 1);
  luis.emit('idkAnswer', { problemId: first.id });
  rejected = await luis.next('answerRejected');
  assert.equal(rejected.problemId, first.id); assert.equal(rejected.gameData.currentProblem.id, second.id);
  assert.equal(host.queue.some(e => e.name === 'answerResult'), false);
  luis.emit('changeOperation', 'suma');
  state = await host.next('newProblem');
  assert.equal(state.currentOperation, 'suma');
  for (const [event, payload] of [
    ['idkAnswer', { problemId: second.id }],
    ['checkAnswer', { problemId: second.id, answer: second.phrase }]
  ]) {
    luis.emit(event, payload);
    rejected = await luis.next('answerRejected');
    assert.equal(rejected.operation, 'lectura'); assert.equal(rejected.problemId, second.id);
    assert.equal(rejected.gameData.currentOperation, 'suma');
    assert.equal(rejected.gameData.currentProblem, undefined);
    assert.equal(rejected.gameData.currentPlayerIndex, 1);
  }
  assert.equal(host.queue.some(e => e.name === 'answerResult'), false);
  // Legacy, payload-less skip for non-reading games remains supported.
  luis.emit('idkAnswer');
  const result = await host.next('answerResult');
  assert.equal(result.operation, 'suma'); assert.equal(result.isCorrect, 'skipped');
});
