'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

function client(options = {}) {
  const elements = new Map();
  class Element {
    constructor(id = '') {
      this.id = id;
      this.style = {};
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.parentNode = null;
      this.textContent = '';
      this.value = '';
      this.disabled = false;
      this.className = '';
      this._classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(n => this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: name => this._classes.has(name),
        toggle: (name, force) => {
          const enabled = force === undefined ? !this._classes.has(name) : force;
          if (enabled) this._classes.add(name); else this._classes.delete(name);
          return enabled;
        }
      };
      this.parentElement = { style: {} };
    }
    set innerHTML(value) { this._html = value; this.children = []; }
    get innerHTML() { return this._html || ''; }
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
    remove() {
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
      this.parentNode = null;
    }
    addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    focus() { this.focused = true; }
    click() {
      if (this.disabled) return;
      if (this.onclick) this.onclick();
      for (const fn of this.listeners.click || []) fn.call(this, {});
    }
  }
  const el = id => {
    if (!elements.has(id)) elements.set(id, new Element(id));
    return elements.get(id);
  };
  const interaction = new Element();
  const doc = {
    getElementById: id => {
      if (id.startsWith('script-') || id.startsWith('css-')) {
        return [...doc.body.children, ...doc.head.children].find(child => child.id === id) || null;
      }
      return el(id);
    },
    createElement: () => new Element(),
    querySelector: selector => selector === '.interaction-card' ? interaction : null,
    querySelectorAll: selector => selector === '.identity-btn'
      ? el('available-players-container').children : [],
    body: new Element(), head: new Element()
  };
  // Avoid asynchronous network/module setup; the real UI still awaits the loader.
  el('game-mount-point').setAttribute('data-current', 'matematicas');
  const handlers = new Map();
  const sent = [];
  const socket = {
    connected: true, id: 'socket-A',
    on(name, fn) { handlers.set(name, fn); },
    emit(name, ...args) { sent.push({ name, args }); },
    async receive(name, payload) {
      assert.ok(handlers.has(name), `missing socket handler ${name}`);
      await handlers.get(name)(payload);
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  const alerts = [];
  const window = {
    MathBlocksVoice: {
      createVoiceController: () => ({ cancel() {}, sync() {} }),
      speakFeedback() {}
    },
    MathGame: { update() {}, showResult() {} },
    location: { reload() {} }
  };
  vm.runInNewContext(source, {
    io: () => socket, document: doc, window,
    alert: text => alerts.push(text), confirm: () => true,
    console, fetch: options.fetch || (async () => ({ text: async () => '' }))
  }, { filename: 'public/app.js' });
  return { socket, el, sent, alerts, doc, window };
}

function game(players, currentPlayerIndex = 0, extra = {}) {
  return { players, currentPlayerIndex, currentOperation: 'suma', currentProblem: { answer: 3 }, ...extra };
}
const free = name => ({ name, connected: false, socketId: null });
const owned = (name, id) => ({ name, connected: true, socketId: id });
const room = (gameData, isHost = false) => ({ roomCode: 'ABC12345', isHost, gameData });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
const messages = (c, name) => c.sent.filter(e => e.name === name);

async function claim(c, name, state) {
  const choice = c.el('available-players-container').children.find(e => e.textContent === name);
  assert.ok(choice);
  choice.click();
  assert.equal(c.el('my-name-text').textContent, '');
  await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: state });
}

test('invalid answer is rejected privately and current player can retry', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  const state = game([owned('Ana', c.socket.id)]);
  await claim(c, 'Ana', state);
  const input = c.el('answer-input');
  assert.equal(input.disabled, false);
  input.value = '1.5';
  c.el('verify-btn').click();
  assert.equal(input.disabled, true);
  assert.equal(messages(c, 'checkAnswer').at(-1).args[0], '1.5');
  await c.socket.receive('answerRejected', { message: 'Respuesta inválida', gameData: state });
  assert.equal(c.el('feedback-message').textContent, 'Respuesta inválida');
  assert.equal(input.disabled, false);
  input.value = '3';
  c.el('verify-btn').click();
  assert.equal(messages(c, 'checkAnswer').length, 2);
});

test('another player failure does not enable a spectator or a non-current player', async () => {
  for (const spectator of [false, true]) {
    const c = client();
    await c.socket.receive('roomFound', room(game([free('Ana'), free('Luis')])));
    const state = game([owned('Ana', 'other'), ...(spectator ? [free('Luis')] : [owned('Luis', c.socket.id)])]);
    if (spectator) {
      c.el('btn-spectator').click();
      await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: state });
    } else {
      await claim(c, 'Luis', state);
    }
    assert.equal(c.el('answer-input').disabled, true);
    await c.socket.receive('answerResult', { isCorrect: false, operation: 'suma', correctAnswer: 3, players: state.players });
    for (const id of ['answer-input', 'verify-btn', 'idk-btn']) assert.equal(c.el(id).disabled, true, id);
  }
});

test('claim is confirmed by socket ownership, not by another player winning the race', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana'), free('Luis')])));
  c.el('available-players-container').children[0].click();
  assert.equal(messages(c, 'claimIdentity').length, 1);
  c.el('btn-spectator').click(); // cannot abandon an in-flight claim locally
  const wonByOther = game([owned('Ana', 'competitor'), free('Luis')]);
  await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: wonByOther });
  assert.equal(c.el('my-name-text').textContent, '');
  assert.equal(c.el('answer-input').disabled, true);
  assert.equal(c.el('identity-modal').classList.contains('active'), true);
  await c.socket.receive('identityRejected', { message: 'En uso', gameData: wonByOther });
  assert.equal(c.alerts.at(-1), 'En uso');
  assert.equal(c.el('available-players-container').children[0].disabled, true);
  c.el('available-players-container').children[1].click();
  const mine = game([owned('Ana', 'competitor'), owned('Luis', c.socket.id)], 1);
  await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: mine });
  assert.equal(c.el('my-name-text').textContent, 'Luis');
  assert.equal(c.el('answer-input').disabled, false);
});

test('non-host reconnects by joining then claiming, and handles a rejected reclaim', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  await claim(c, 'Ana', game([owned('Ana', c.socket.id)]));
  c.socket.connected = false;
  await c.socket.receive('disconnect');
  assert.equal(c.el('answer-input').disabled, true);
  c.socket.id = 'socket-B'; c.socket.connected = true;
  await c.socket.receive('connect');
  assert.equal(messages(c, 'joinGame').at(-1).args[0], 'ABC12345');
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  assert.equal(messages(c, 'claimIdentity').at(-1).args[0], 'Ana');
  assert.equal(c.el('my-name-text').textContent, '');
  const contested = game([owned('Ana', 'other')]);
  await c.socket.receive('identityRejected', { message: 'Ya ocupada', gameData: contested });
  assert.equal(c.el('my-name-text').textContent, '');
  assert.equal(c.el('identity-modal').classList.contains('active'), true);
  assert.equal(c.el('answer-input').disabled, true);
});

test('non-host reconnect successfully reclaims identity only on confirmation', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  await claim(c, 'Ana', game([owned('Ana', c.socket.id)]));
  c.socket.connected = false; await c.socket.receive('disconnect');
  c.socket.id = 'new-id'; c.socket.connected = true; await c.socket.receive('connect');
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  assert.equal(c.el('my-name-text').textContent, '');
  await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: game([owned('Ana', 'new-id')]) });
  assert.equal(c.el('my-name-text').textContent, 'Ana');
  assert.equal(c.el('answer-input').disabled, false);
});

test('spectator reconnects without claiming and host disconnect never restores host', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  c.el('btn-spectator').click(); await flush();
  c.socket.connected = false; await c.socket.receive('disconnect');
  c.socket.id = 'spectator-2'; c.socket.connected = true; await c.socket.receive('connect');
  await c.socket.receive('roomFound', room(game([owned('Ana', 'another')])));
  assert.equal(c.el('my-name-text').textContent, 'Espectador 👀');
  assert.equal(messages(c, 'claimIdentity').length, 0);
  assert.equal(c.el('btn-toggle-player').style.display, 'none');
  const host = client();
  await host.socket.receive('roomFound', room(game([free('Ana')]), true));
  host.el('btn-spectator').click(); await flush();
  assert.equal(host.el('host-controls').style.display, 'block');
  host.socket.connected = false; await host.socket.receive('disconnect');
  host.socket.connected = true; host.socket.id = 'new-host'; await host.socket.receive('connect');
  assert.equal(messages(host, 'joinGame').length, 0);
  assert.equal(host.el('host-controls').style.display, 'none');
  assert.match(host.el('feedback-message').textContent, /sala se cerró/);
});

test('a stale asynchronous state cannot reactivate controls after disconnect', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  await claim(c, 'Ana', game([owned('Ana', c.socket.id)]));
  const pending = c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: game([owned('Ana', c.socket.id)]) });
  c.socket.connected = false;
  await c.socket.receive('disconnect');
  await pending;
  assert.equal(c.el('answer-input').disabled, true);
});

test('late module fetch cannot replace a newer game screen', async () => {
  let resolveFetch;
  const c = client({ fetch: () => new Promise(resolve => { resolveFetch = resolve; }) });
  const mount = c.el('game-mount-point');
  mount.innerHTML = 'math screen';
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  c.el('btn-spectator').click(); await flush();
  const oldState = c.socket.receive('syncState', {
    roomCode: 'ABC12345', gameData: game([free('Ana')], 0, { currentOperation: 'banderas' })
  });
  await flush();
  assert.equal(typeof resolveFetch, 'function');
  await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: game([free('Ana')]) });
  resolveFetch({ text: async () => 'stale flags screen' });
  await oldState;
  assert.equal(mount.innerHTML, 'math screen');
  assert.equal(mount.getAttribute('data-current'), 'matematicas');
});

test('intermediate syncState waits for the same slow module and renders only the latest state', async () => {
  const c = client();
  const updates = [];
  const first = game([free('Ana')], 0, { currentOperation: 'banderas', currentProblem: { id: 1 } });
  const latest = game([free('Ana')], 0, { currentOperation: 'banderas', currentProblem: { id: 2 } });
  const pendingFirst = c.socket.receive('syncState', { gameData: first });
  await flush(); await flush();
  const script = c.doc.getElementById('script-banderas');
  assert.ok(script);
  assert.equal(c.el('game-mount-point').getAttribute('data-current'), 'banderas');
  let secondFinished = false;
  const pendingLatest = c.socket.receive('syncState', { gameData: latest }).then(() => { secondFinished = true; });
  await flush();
  assert.equal(secondFinished, false);
  assert.equal(c.doc.body.children.filter(child => child.id === 'script-banderas').length, 1);
  c.window.FlagsGame = { update: state => updates.push(state.currentProblem.id) };
  script.onload();
  await Promise.all([pendingFirst, pendingLatest]);
  assert.deepEqual(updates, [2]);
  assert.ok(c.doc.getElementById('css-banderas'));
});

test('script error releases concurrent updates, keeps controls disabled and permits retry', async () => {
  const c = client();
  const state = game([free('Ana')], 0, { currentOperation: 'banderas', currentProblem: { id: 1 } });
  const first = c.socket.receive('syncState', { gameData: state });
  await flush(); await flush();
  const script = c.doc.getElementById('script-banderas');
  assert.ok(script);
  const second = c.socket.receive('syncState', { gameData: state });
  await flush();
  script.onerror();
  await Promise.all([first, second]);
  assert.equal(c.doc.getElementById('script-banderas'), null);
  assert.equal(c.el('answer-input').disabled, true);
  assert.equal(c.el('verify-btn').disabled, true);
  const retry = c.socket.receive('syncState', { gameData: state });
  await flush();
  const retryScript = c.doc.getElementById('script-banderas');
  assert.ok(retryScript);
  assert.notEqual(retryScript, script);
  const updates = [];
  c.window.FlagsGame = { update: value => updates.push(value.currentProblem.id) };
  retryScript.onload();
  await retry;
  assert.deepEqual(updates, [1]);
  assert.ok(c.doc.getElementById('css-banderas'));
});

test('closed room after participant reconnect is not retried indefinitely', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  c.el('btn-spectator').click(); await flush();
  c.socket.connected = false; await c.socket.receive('disconnect');
  c.socket.connected = true; await c.socket.receive('connect');
  await c.socket.receive('errorMsg', 'Código no encontrado.');
  c.socket.connected = false; await c.socket.receive('disconnect');
  c.socket.connected = true; await c.socket.receive('connect');
  assert.equal(messages(c, 'joinGame').length, 1);
  assert.equal(c.alerts.at(-1), 'Código no encontrado.');
});

test('correct and skipped answers lock controls until the next state', async () => {
  for (const isCorrect of [true, 'skipped']) {
    const c = client();
    await c.socket.receive('roomFound', room(game([free('Ana')])));
    const state = game([owned('Ana', c.socket.id)]);
    await claim(c, 'Ana', state);
    await c.socket.receive('answerResult', { isCorrect, operation: 'suma', correctAnswer: 3, players: state.players });
    assert.equal(c.el('verify-btn').disabled, true);
    await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: { ...state, transitionPending: true } });
    assert.equal(c.el('verify-btn').disabled, true);
    await c.socket.receive('newProblem', state);
    assert.equal(c.el('verify-btn').disabled, false);
  }
});

test('host spectator claim failure keeps spectator role and can retry', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana'), free('Luis')]), true));
  c.el('btn-spectator').click(); await flush();
  c.el('btn-toggle-player').click();
  c.el('available-players-container').children[0].click();
  const occupied = game([owned('Ana', 'other'), free('Luis')]);
  await c.socket.receive('identityRejected', { message: 'En uso', gameData: occupied });
  assert.equal(c.el('my-name-text').textContent, 'Espectador 👀');
  assert.equal(c.el('btn-toggle-player').textContent, '🎮 Unirme');
  c.el('available-players-container').children[1].click();
  await c.socket.receive('syncState', { roomCode: 'ABC12345', gameData: game([owned('Ana', 'other'), owned('Luis', c.socket.id)], 1) });
  assert.equal(c.el('my-name-text').textContent, 'Luis');
});

test('reconnect snapshot showing identity occupied requires user selection', async () => {
  const c = client();
  await c.socket.receive('roomFound', room(game([free('Ana')])));
  await claim(c, 'Ana', game([owned('Ana', c.socket.id)]));
  c.socket.connected = false; await c.socket.receive('disconnect');
  c.socket.id = 'new'; c.socket.connected = true; await c.socket.receive('connect');
  await c.socket.receive('roomFound', room(game([owned('Ana', 'other')])));
  assert.equal(messages(c, 'claimIdentity').length, 1);
  assert.equal(c.el('my-name-text').textContent, '');
  assert.equal(c.el('identity-modal').classList.contains('active'), true);
  assert.match(c.alerts.at(-1), /recuperar/);
});
