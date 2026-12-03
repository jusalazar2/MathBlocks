'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const voice = require('../public/voice');

function element() {
  return { disabled: false, textContent: '', attributes: {}, listeners: {},
    setAttribute(k, v) { this.attributes[k] = v; },
    addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); },
    click() { if (!this.disabled) for (const fn of this.listeners.click || []) fn(); } };
}
function setup({ supported = true, voices = [], getVoicesThrows = false, syncEnd = false } = {}) {
  const button = element(), repeatButton = element(), status = element();
  const elements = { 'speech-test-btn': button, 'speech-repeat-btn': repeatButton, 'speech-status': status };
  const utterances = [], timers = new Map();
  let nextTimer = 0, cancels = 0, gesture = false, spokenDuringGesture = false;
  class Utterance { constructor(text) { this.text = text; } }
  const synth = {
    getVoices() { if (getVoicesThrows) throw Error('unavailable'); return voices; },
    cancel() { cancels++; },
    speak(item) { spokenDuringGesture = gesture; utterances.push(item); if (syncEnd) item.onend(); }
  };
  const win = {
    document: { getElementById(id) { return elements[id] || null; } },
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    ...(supported ? { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance } : {})
  };
  const controller = voice.initSpeechControls(win);
  return { button, repeatButton, status, elements, utterances, timers, win, controller,
    click(el) { gesture = true; try { el.click(); } finally { gesture = false; } },
    spokenDuringGesture: () => spokenDuringGesture, cancels: () => cancels };
}
const answer = n => ({ operation: 'suma', isCorrect: true, correctAnswer: n });

test('la prueba se inicia en el gesto y usa voz es-CO, luego es-* y fallback', () => {
  const esMx = { lang: 'es-MX' }, esCo = { lang: 'es-CO' };
  const s = setup({ voices: [{ lang: 'en-US' }, esMx, esCo] });
  assert.equal(s.repeatButton.disabled, true);
  s.click(s.button);
  assert.equal(s.spokenDuringGesture(), true);
  assert.equal(s.utterances[0].voice, esCo);
  assert.equal(s.utterances[0].lang, 'es-CO');
  assert.match(s.status.textContent, /Iniciando/);
  s.utterances[0].onstart(); assert.match(s.status.textContent, /comenz/);
  s.utterances[0].onend(); assert.match(s.status.textContent, /Termin/);
  const fallback = setup({ voices: [{ lang: 'en-US' }, esMx] });
  fallback.click(fallback.button); assert.equal(fallback.utterances[0].voice, esMx);
  const empty = setup({ getVoicesThrows: true });
  empty.click(empty.button); assert.equal(empty.utterances[0].lang, 'es-CO'); assert.equal(empty.utterances[0].voice, undefined);
});

test('feedback de lectura es breve y no revela la respuesta', () => {
  const answer = 'Un párrafo largo que no debe leerse en el feedback.';
  for (const [isCorrect, expected] of [[true, '¡Muy bien! Sigamos leyendo.'], [false, 'Puedes intentarlo de nuevo.'], ['skipped', 'Pasamos al siguiente turno.']]) {
    assert.equal(voice.feedbackMessage({ operation: 'lectura', isCorrect, correctAnswer: answer }), expected);
  }
  assert.equal(voice.feedbackMessage({ operation: 'lectura', isCorrect: 'failed', correctAnswer: answer }), '');
  const s = setup();
  assert.equal(voice.speakFeedback({ operation: 'lectura', isCorrect: true, correctAnswer: answer }, s.win), true);
  assert.equal(s.utterances[0].text, '¡Muy bien! Sigamos leyendo.');
});

test('repite exactamente el ultimo feedback, incluso si la locucion automatica falla', () => {
  const s = setup();
  assert.equal(voice.speakFeedback(answer(5), s.win), true);
  s.utterances[0].onerror({ error: 'not-allowed' });
  assert.match(s.status.textContent, /No se pudo reproducir/);
  s.click(s.button); // La prueba no sustituye la ultima respuesta.
  s.click(s.repeatButton);
  assert.equal(s.spokenDuringGesture(), true);
  assert.equal(s.utterances[2].text, '¡Correcto! La respuesta es 5.');
  assert.equal(s.cancels(), 3);
  assert.equal(voice.speakFeedback({ operation: 'piramide' }, s.win), false);
  s.click(s.repeatButton);
  assert.equal(s.utterances[3].text, s.utterances[2].text);
});

test('eventos antiguos no pisan estado actual; timeout no afirma haber oido sonido', () => {
  const s = setup();
  s.click(s.button); const stale = s.utterances[0];
  s.click(s.button); const current = s.utterances[1];
  stale.onerror({ error: 'canceled' }); assert.match(s.status.textContent, /Iniciando/);
  assert.equal(s.timers.size, 1);
  [...s.timers.values()][0](); assert.match(s.status.textContent, /no ha comenzado/);
  current.onstart(); assert.match(s.status.textContent, /comenz/);
  const ended = setup({ syncEnd: true }); ended.click(ended.button); assert.equal(ended.timers.size, 0);
});

test('cancelSpeech invalida eventos y watchdog antiguos sin alterar la locución nueva', () => {
  const s = setup();
  s.click(s.button);
  const stale = s.utterances[0], staleTimeout = [...s.timers.values()][0];
  voice.cancelSpeech(s.win);
  assert.match(s.status.textContent, /detenida para escuchar/);
  assert.equal(s.timers.size, 0);
  stale.onstart(); stale.onend(); stale.onerror({ error: 'canceled' }); staleTimeout();
  assert.match(s.status.textContent, /detenida para escuchar/);
  s.click(s.button);
  const current = s.utterances[1];
  stale.onstart(); stale.onend(); stale.onerror({ error: 'canceled' }); staleTimeout();
  assert.match(s.status.textContent, /Iniciando/);
  assert.equal(s.timers.size, 1);
  current.onstart(); assert.match(s.status.textContent, /comenz/);
  assert.equal(s.timers.size, 0);
  current.onend(); assert.match(s.status.textContent, /Termin/);
});

test('cancelSpeech usa síntesis directamente si no hay controles y tolera ausencia o fallo', () => {
  let calls = 0;
  voice.cancelSpeech({ speechSynthesis: { cancel() { calls++; } } });
  assert.equal(calls, 1);
  assert.doesNotThrow(() => voice.cancelSpeech({ speechSynthesis: { cancel() { throw Error('fallo'); } } }));
  assert.doesNotThrow(() => voice.cancelSpeech({}));
  assert.doesNotThrow(() => voice.cancelSpeech(null));
});

test('ausencia de sintetizador es explicita y no bloquea el resto de la interfaz', () => {
  const s = setup({ supported: false });
  assert.equal(s.button.disabled, true); assert.equal(s.repeatButton.disabled, true);
  assert.match(s.status.textContent, /leyendo y escribiendo/);
  assert.equal(voice.speakFeedback(answer(5), s.win), false);
});

test('sintesis y microfono se cancelan entre si sin aceptar resultados tardios', () => {
  const s = setup();
  let recognition;
  class Recognition { constructor() { recognition = this; } start() { this.onstart(); } abort() { this.aborted = true; } }
  s.win.SpeechRecognition = Recognition;
  s.win.isSecureContext = true;
  s.win.Event = class {};
  const button = element(), input = { disabled: false, value: '', type: 'number', dispatchEvent() {} }, status = element();
  voice.createVoiceController({ button, input, status, window: s.win });
  button.click();
  s.click(s.button);
  assert.equal(recognition.aborted, true);
  recognition.onresult({ resultIndex: 0, results: [[{ transcript: 'cinco' }]] });
  assert.equal(input.value, '');
  const oldSpeech = s.utterances[0];
  button.click();
  assert.match(s.status.textContent, /detenida para escuchar/);
  oldSpeech.onerror({ error: 'canceled' });
  assert.match(s.status.textContent, /detenida para escuchar/);
  assert.equal(input.disabled, false);
});

test('cada ventana conserva su propia respuesta y la inicializacion es idempotente', () => {
  const a = setup(), b = setup();
  assert.equal(voice.initSpeechControls(a.win), a.controller);
  assert.equal(a.button.listeners.click.length, 1);
  voice.speakFeedback(answer(2), a.win);
  assert.equal(b.repeatButton.disabled, true);
  voice.speakFeedback(answer(3), b.win);
  a.click(a.repeatButton); b.click(b.repeatButton);
  assert.match(a.utterances[1].text, /2/); assert.match(b.utterances[1].text, /3/);
});

test('script real se autoinicializa y HTML conserva intacto el menu de juegos', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  for (const id of ['speech-test-btn', 'speech-repeat-btn', 'speech-status']) assert.match(html, new RegExp(`id="${id}"`));
  assert.ok(html.indexOf('id="speech-test-btn"') < html.indexOf('id="game-controls-area"'));
  const s = setup();
  // Fresh DOM to prove the browser bootstrap rather than the CommonJS instance.
  for (const el of Object.values(s.elements)) { el.listeners = {}; el.disabled = false; }
  const source = fs.readFileSync(path.join(__dirname, '../public/voice.js'), 'utf8');
  vm.runInNewContext(source, { window: s.win });
  assert.equal(s.button.listeners.click.length, 1);
  s.click(s.button); assert.equal(s.spokenDuringGesture(), true);
});

test('speakText permite lectura desde gesto sin sustituir ultima respuesta', () => {
  const s = setup({ voices: [{ lang: 'es-ES' }] });
  voice.speakFeedback(answer(7), s.win);
  let ok = false;
  const read = element(); read.addEventListener('click', () => { ok = voice.speakText('  Hola mundo  ', s.win); });
  s.click(read);
  assert.equal(ok, true); assert.equal(s.spokenDuringGesture(), true);
  assert.equal(s.utterances[1].text, 'Hola mundo'); assert.equal(s.utterances[1].lang, 'es-ES');
  s.click(s.repeatButton); assert.match(s.utterances[2].text, /7/);
  assert.equal(voice.speakText('  ', s.win), false);
  assert.equal(voice.speakText('Hola', {}), false);
});

test('lectura figura en el menu y su configuracion tiene todos los niveles', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /class="op-btn" data-op="lectura"/);
  assert.match(html, /id="config-lectura" class="game-config"/);
  assert.match(html, /id="host-lectura-level"/);
  assert.match(html, /id="btn-update-lectura"/);
  for (const level of ['silabas', 'palabras', 'frases', 'parrafos']) assert.match(html, new RegExp(`value="${level}"`));
});
