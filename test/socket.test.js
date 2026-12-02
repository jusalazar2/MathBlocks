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

// Exercise the actual Engine.IO/Socket.IO wire protocol with Node's built-in WebSocket,
// avoiding a new socket.io-client dependency. WebSocket transport only.
class Client {
  constructor(port) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    this.queue = []; this.waiters = [];
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.ws.addEventListener('error', reject, { once: true }); });
    this.ws.addEventListener('message', ({ data }) => {
      const text = String(data);
      if (text.startsWith('0')) this.ws.send('40');
      else if (text.startsWith('40')) this.resolveReady();
      else if (text === '2') this.ws.send('3');
      else if (text.startsWith('42')) {
        const [name, payload] = JSON.parse(text.slice(2));
        const i = this.waiters.findIndex(w => w.name === name);
        if (i >= 0) this.waiters.splice(i, 1)[0].resolve(payload);
        else this.queue.push({ name, payload });
      }
    });
  }
  emit(name, payload) { this.ws.send('42' + JSON.stringify(payload === undefined ? [name] : [name, payload])); }
  next(name, timeout = 4000) {
    const i = this.queue.findIndex(e => e.name === name);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0].payload);
    return new Promise((resolve, reject) => {
      const waiter = { name, resolve: value => { clearTimeout(timer); resolve(value); } };
      const timer = setTimeout(() => { this.waiters = this.waiters.filter(w => w !== waiter); reject(new Error(`Timed out waiting for ${name}`)); }, timeout);
      this.waiters.push(waiter);
    });
  }
  close() { this.ws.close(); }
}

test('Socket.IO create, join, claim, answer, turn advance and host termination', { timeout: 15000 }, async t => {
  const port = await unusedPort();
  const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => { child.kill(); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${stderr}`)), 5000);
    child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited: ${code}: ${stderr}`)); });
  });
  const host = new Client(port); const ana = new Client(port); const luis = new Client(port);
  t.after(() => { host.close(); ana.close(); luis.close(); });
  await Promise.all([host.ready, ana.ready, luis.ready]);
  host.emit('createGame', { players: [{ name: 'Ana' }, { name: 'Luis' }], maxSuma: 10, maxResta: 10 });
  const created = await host.next('roomFound');
  assert.equal(created.isHost, true); assert.match(created.roomCode, /^[A-Z0-9]+$/);
  const code = created.roomCode;
  ana.emit('joinGame', code.toLowerCase()); luis.emit('joinGame', code);
  assert.equal((await ana.next('roomFound')).isHost, false); await luis.next('roomFound');
  ana.emit('claimIdentity', 'Ana');
  let state = (await host.next('syncState')).gameData;
  assert.equal(state.players[0].connected, true); assert.equal(state.currentPlayerIndex, 0);
  luis.emit('claimIdentity', 'Luis');
  state = (await host.next('syncState')).gameData;
  assert.equal(state.players[1].connected, true);
  // Invalid syntax is reported only to the player in turn and does not count
  // as a wrong answer or reveal a rejection to the rest of the room.
  ana.emit('checkAnswer', '1.5');
  const rejected = await ana.next('answerRejected');
  assert.match(rejected.message, /inválida/);
  assert.equal(rejected.gameData.players[0].stats.suma.mal, 0);
  assert.equal(host.queue.some(event => event.name === 'answerRejected'), false);
  assert.equal(luis.queue.some(event => event.name === 'answerRejected'), false);
  // Spectators and players outside their turn cannot act on behalf of Ana.
  host.emit('checkAnswer', String(state.currentProblem.answer));
  luis.emit('changeOperation', 'division');
  host.emit('idkAnswer');
  ana.emit('checkAnswer', String(state.currentProblem.answer + 1));
  let result = await host.next('answerResult');
  assert.equal(result.isCorrect, false); assert.equal(result.correctAnswer, state.currentProblem.answer); assert.equal(result.operation, 'suma'); assert.equal(result.players[0].stats.suma.mal, 1);
  assert.equal(result.players[0].stats.suma.bien, 0);
  ana.emit('checkAnswer', String(state.currentProblem.answer));
  ana.emit('checkAnswer', String(state.currentProblem.answer));
  result = await host.next('answerResult');
  assert.equal(result.isCorrect, true); assert.equal(result.players[0].stats.suma.bien, 1);
  state = await host.next('newProblem');
  assert.equal(state.currentPlayerIndex, 1); assert.equal(state.currentOperation, 'suma');
  assert.equal(state.players[0].stats.suma.bien, 1);
  host.emit('endGame', code);
  const ended = await ana.next('gameEnded');
  assert.equal(ended.players[0].stats.suma.bien, 1);
  luis.emit('joinGame', code);
  assert.equal(typeof (await luis.next('errorMsg')), 'string');
});

test('disconnecting player can rejoin and claim only an available identity; host disconnect closes room', { timeout: 15000 }, async t => {
  const port = await unusedPort();
  const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${stderr}`)), 5000);
    child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited: ${code}: ${stderr}`)); });
  });
  const host = new Client(port), ana = new Client(port), other = new Client(port);
  const clients = [host, ana, other];
  t.after(() => clients.forEach(client => client.close()));
  await Promise.all(clients.map(client => client.ready));
  host.emit('createGame', { players: [{ name: 'Ana' }, { name: 'Luis' }], maxSuma: 10, maxResta: 10 });
  const code = (await host.next('roomFound')).roomCode;
  ana.emit('joinGame', code); other.emit('joinGame', code);
  await Promise.all([ana.next('roomFound'), other.next('roomFound')]);
  ana.emit('claimIdentity', 'Ana');
  await host.next('syncState');
  other.emit('claimIdentity', 'Luis');
  await host.next('syncState');
  ana.close();
  let state = await host.next('newProblem');
  assert.equal(state.players[0].connected, false);
  assert.equal(state.currentPlayerIndex, 1);
  state = (await host.next('syncState')).gameData;
  assert.equal(state.players[0].connected, false);
  const reconnected = new Client(port); clients.push(reconnected); await reconnected.ready;
  reconnected.emit('joinGame', code);
  assert.equal((await reconnected.next('roomFound')).isHost, false);
  reconnected.emit('claimIdentity', 'Luis');
  assert.match((await reconnected.next('identityRejected')).message, /jugador/);
  reconnected.emit('claimIdentity', 'Ana');
  state = (await reconnected.next('syncState')).gameData;
  assert.equal(state.players[0].connected, true);
  assert.equal(state.currentPlayerIndex, 1);
  // A rejoined participant never inherits host powers.
  reconnected.emit('endGame', code);
  reconnected.emit('updateConfig', { operation: 'suma', limit: 123 });
  other.emit('checkAnswer', String(state.currentProblem.answer + 1));
  assert.equal((await host.next('answerResult')).players[1].stats.suma.mal, 1);
  host.close();
  await other.next('gameEnded');
  const outsider = new Client(port); clients.push(outsider); await outsider.ready;
  outsider.emit('joinGame', code);
  assert.match(await outsider.next('errorMsg'), /no encontrado/i);
});
