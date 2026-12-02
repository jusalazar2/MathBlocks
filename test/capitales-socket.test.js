'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const capitals = require('../server/games/capitales-data');

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

// Real Socket.IO packets over Engine.IO's WebSocket transport; no mock server.
class Client {
  constructor(port) {
    this.queue = [];
    this.waiters = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', ({ data }) => {
      const text = String(data);
      if (text.startsWith('0')) this.ws.send('40');
      else if (text.startsWith('40')) this.resolveReady();
      else if (text === '2') this.ws.send('3');
      else if (text.startsWith('42')) {
        const [name, payload] = JSON.parse(text.slice(2));
        const i = this.waiters.findIndex(waiter => waiter.name === name);
        if (i < 0) this.queue.push({ name, payload });
        else this.waiters.splice(i, 1)[0].resolve(payload);
      }
    });
  }
  emit(name, payload) {
    this.ws.send('42' + JSON.stringify(payload === undefined ? [name] : [name, payload]));
  }
  next(name, timeout = 4000) {
    const i = this.queue.findIndex(event => event.name === name);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0].payload);
    return new Promise((resolve, reject) => {
      const waiter = { name, resolve: value => { clearTimeout(timer); resolve(value); } };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter(candidate => candidate !== waiter);
        reject(new Error(`Timed out waiting for ${name}`));
      }, timeout);
      this.waiters.push(waiter);
    });
  }
  close() { this.ws.close(); }
}

async function start(t) {
  const port = await unusedPort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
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
  const clients = [new Client(port), new Client(port), new Client(port), new Client(port)];
  t.after(() => clients.forEach(client => client.close()));
  await Promise.all(clients.map(client => client.ready));
  const [host, ana, luis, maria] = clients;
  host.emit('createGame', { players: [{ name: 'Ana' }, { name: 'Luis' }], maxSuma: 10, maxResta: 10 });
  const created = await host.next('roomFound');
  assert.equal(created.isHost, true);
  await Promise.all([ana, luis, maria].map(async client => {
    client.emit('joinGame', created.roomCode);
    assert.equal((await client.next('roomFound')).isHost, false);
  }));
  ana.emit('claimIdentity', 'Ana');
  await host.next('syncState');
  luis.emit('claimIdentity', 'Luis');
  await host.next('syncState');
  return { host, ana, luis, maria, roomCode: created.roomCode };
}

function checkProblem(problem, allowed) {
  assert.equal(problem.type, 'capitales');
  assert.ok(allowed(problem.continent), `unexpected region ${problem.continent}`);
  assert.equal(problem.answer, capitals[problem.code], `incorrect capital for ${problem.code}`);
  assert.equal(typeof problem.countryName, 'string');
  assert.ok(problem.countryName.length);
  assert.equal(problem.options.length, 4);
  assert.equal(new Set(problem.options.map(option => option.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim())).size, 4);
  assert.equal(problem.options.filter(option => option === problem.answer).length, 1);
}

// The host's subsequent config update acts as a barrier, proving all preceding
// packets from that same socket were processed before inspecting the state.
test('Capitales: host configuration, authorization, retries, transition, skip and new player over Socket.IO', { timeout: 20000 }, async t => {
  const { host, ana, luis, maria } = await start(t);
  host.emit('updateConfig', { operation: 'capitales', continents: ['Europa'] });
  let state = (await host.next('syncState')).gameData;
  assert.deepEqual(state.continents, ['Europa']);
  ana.emit('changeOperation', 'capitales');
  state = await host.next('newProblem');
  assert.equal(state.currentOperation, 'capitales');
  assert.equal(state.currentPlayerIndex, 0);
  checkProblem(state.currentProblem, continent => continent === 'Europa');
  const problem = state.currentProblem;
  assert.deepEqual(state.players[0].stats.capitales, { bien: 0, mal: 0 });
  assert.deepEqual(state.players[1].stats.capitales, { bien: 0, mal: 0 });

  // A non-host cannot change geography or add players. An out-of-turn player
  // cannot answer, skip or switch modes. The next incorrect answer is the
  // barrier for both of Luis's packets (FIFO on his connection).
  luis.emit('updateConfig', { operation: 'capitales', continents: ['Asia'] });
  luis.emit('addPlayer', 'Intruso');
  luis.emit('changeOperation', 'suma');
  luis.emit('checkAnswer', problem.answer);
  luis.emit('idkAnswer');
  ana.emit('checkAnswer', { option: problem.answer });
  let rejection = await ana.next('answerRejected');
  assert.match(rejection.message, /inválida/i);
  assert.deepEqual(rejection.gameData.players[0].stats.capitales, { bien: 0, mal: 0 });
  ana.emit('checkAnswer', 'respuesta que no es una opción');
  rejection = await ana.next('answerRejected');
  assert.deepEqual(rejection.gameData.currentProblem, problem);
  assert.deepEqual(rejection.gameData.players[0].stats.capitales, { bien: 0, mal: 0 });

  // A host update supplies a round-trip state snapshot after unauthorized actions.
  host.emit('updateConfig', { operation: 'suma', limit: 10 });
  state = (await host.next('syncState')).gameData;
  assert.equal(state.currentOperation, 'capitales');
  assert.deepEqual(state.continents, ['Europa']);
  assert.equal(state.players.length, 2);
  assert.deepEqual(state.currentProblem, problem);
  assert.equal(state.currentPlayerIndex, 0);
  assert.deepEqual(state.players[0].stats.capitales, { bien: 0, mal: 0 });
  assert.equal(host.queue.some(event => event.name === 'answerRejected' || event.name === 'answerResult'), false);
  assert.equal(luis.queue.some(event => event.name === 'answerRejected'), false);

  const wrong = problem.options.find(option => option !== problem.answer);
  ana.emit('checkAnswer', wrong);
  let result = await host.next('answerResult');
  assert.equal(result.isCorrect, false);
  assert.equal(result.operation, 'capitales');
  assert.equal(result.correctAnswer, problem.answer);
  assert.equal(result.countryName, problem.countryName);
  assert.deepEqual(result.players[0].stats.capitales, { bien: 0, mal: 1 });
  ana.emit('checkAnswer', problem.answer);
  ana.emit('checkAnswer', problem.answer); // duplicate is blocked during transition
  result = await host.next('answerResult');
  assert.equal(result.isCorrect, true);
  assert.equal(result.countryName, problem.countryName);
  assert.equal(result.correctAnswer, problem.answer);
  assert.deepEqual(result.players[0].stats.capitales, { bien: 1, mal: 1 });
  state = await host.next('newProblem');
  assert.equal(state.currentPlayerIndex, 1);
  assert.equal(state.currentOperation, 'capitales');
  assert.deepEqual(state.players[0].stats.capitales, { bien: 1, mal: 1 });
  checkProblem(state.currentProblem, continent => continent === 'Europa');
  assert.equal(host.queue.some(event => event.name === 'answerResult'), false);

  host.emit('addPlayer', 'María');
  state = (await host.next('syncState')).gameData;
  assert.equal(state.players[2].name, 'María');
  assert.deepEqual(state.players[2].stats.capitales, { bien: 0, mal: 0 });
  maria.emit('claimIdentity', 'María');
  state = (await host.next('syncState')).gameData;
  assert.equal(state.players[2].connected, true);
  const skipped = state.currentProblem;
  luis.emit('idkAnswer');
  result = await host.next('answerResult');
  assert.equal(result.isCorrect, 'skipped');
  assert.equal(result.operation, 'capitales');
  assert.equal(result.correctAnswer, skipped.answer);
  assert.equal(result.countryName, skipped.countryName);
  assert.deepEqual(result.players[1].stats.capitales, { bien: 0, mal: 0 });
  state = await host.next('newProblem');
  assert.equal(state.currentPlayerIndex, 2);
  assert.equal(state.players[2].name, 'María');
  checkProblem(state.currentProblem, continent => continent === 'Europa');
});

test('Capitales: América host selection includes the Caribbean through real Socket.IO', { timeout: 20000 }, async t => {
  const { host, ana } = await start(t);
  host.emit('updateConfig', { operation: 'capitales', continents: ['América'] });
  assert.deepEqual((await host.next('syncState')).gameData.continents, ['América']);
  ana.emit('changeOperation', 'capitales');
  let state = await host.next('newProblem');
  let foundCaribbean = false;
  // The game's recent-history avoidance exhausts the American pool before a
  // repeat if fewer than 15 options remain; use an ample bound and check every
  // generated question. No timers or sleeps are needed for operation changes.
  for (let i = 0; i < 150; i++) {
    checkProblem(state.currentProblem, continent => continent.includes('América') || continent === 'El Caribe');
    if (state.currentProblem.continent === 'El Caribe') { foundCaribbean = true; break; }
    ana.emit('changeOperation', 'capitales');
    state = await host.next('newProblem');
  }
  assert.equal(foundCaribbean, true, 'América selection must generate Caribbean countries');
});
