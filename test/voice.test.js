const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseSpanishNumber, feedbackMessage, speakFeedback, createVoiceController } = require('../public/voice');

test('reconoce cantidades habituales en español sin aceptar frases ambiguas', () => {
  const valid = { 'cero': '0', 'uno': '1', '16': '16', 'veintidós': '22', 'treinta y cuatro': '34', 'ciento uno': '101', 'quinientos cuarenta y seis': '546', 'mil': '1000', 'dos mil trescientos': '2300', 'diez mil': '10000', '  veinte. ': '20' };
  for (const [spoken, expected] of Object.entries(valid)) assert.equal(parseSpanishNumber(spoken), expected, spoken);
  for (const spoken of ['hola', 'el resultado es diez', 'diez once', 'treinta cuatro', 'cien cinco', 'doscientos cien', 'dos mil mil', '10001', 'treinta y']) assert.equal(parseSpanishNumber(spoken), null, spoken);
});

test('feedback habla aciertos y errores en matemáticas y banderas una sola vez', () => {
  assert.equal(feedbackMessage({ isCorrect: true, correctAnswer: 0, operation: 'suma' }), '¡Correcto! La respuesta es 0.');
  assert.equal(feedbackMessage({ isCorrect: false, correctAnswer: 'Colombia', operation: 'banderas' }), 'La respuesta correcta era Colombia. Sigue intentando.');
  assert.equal(feedbackMessage({ isCorrect: true, correctAnswer: 'Bogotá', countryName: 'Colombia', operation: 'capitales' }), '¡Correcto! La capital de Colombia es Bogotá.');
  assert.equal(feedbackMessage({ isCorrect: 'skipped', correctAnswer: 5, operation: 'suma' }), 'La respuesta correcta era 5. Sigue intentando.');
  assert.equal(feedbackMessage({ isCorrect: true, correctAnswer: 1, operation: 'piramide' }), '');
  const spoken = [];
  const win = { SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } }, speechSynthesis: { cancel() {}, speak(item) { spoken.push(item); } } };
  assert.equal(speakFeedback({ isCorrect: false, correctAnswer: 6, operation: 'suma' }, win), true);
  assert.equal(spoken.length, 1); assert.equal(spoken[0].text, 'La respuesta correcta era 6. Sigue intentando.'); assert.equal(spoken[0].lang, 'es-CO');
  assert.equal(speakFeedback({ isCorrect: true, correctAnswer: 1, operation: 'suma' }, {}), false);
});

function setup({ secure = true, supported = true } = {}) {
  let instance;
  class FakeRecognition { constructor() { instance = this; } start() { this.onstart(); } abort() { this.aborted = true; } }
  const button = { disabled: false, hidden: false, textContent: '', attributes: {}, setAttribute(k,v) { this.attributes[k] = v; }, addEventListener(_,fn) { this.click = fn; } };
  const input = { disabled: false, value: '', type: 'number', dispatchEvent() {} };
  const status = { textContent: '' };
  const win = { isSecureContext: secure, Event: class {}, ...(supported ? { SpeechRecognition: FakeRecognition } : {}) };
  const controller = createVoiceController({ button, input, status, window: win });
  return { button, input, status, controller, instance: () => instance };
}
function result(instance, text) { instance.onresult({ resultIndex: 0, results: [[{ transcript: text }]] }); }

test('transcripción llena la respuesta sin enviarla y permite corrección manual', () => {
  const s = setup(); s.button.click(); result(s.instance(), 'veintidós');
  assert.equal(s.input.value, '22'); assert.match(s.status.textContent, /pulsa Verificar/);
  s.input.value = '23'; assert.equal(s.input.value, '23');
});
test('el reconocimiento no puede escribir después de cancelar o perder turno', () => {
  const s = setup(); s.button.click(); const r = s.instance();
  s.input.disabled = true; s.controller.sync(); assert.equal(r.aborted, true); result(r, 'cinco'); assert.equal(s.input.value, ''); assert.equal(s.button.disabled, true);
});
test('ignora resultado tardío si el usuario ya cambió la respuesta', () => {
  const s = setup(); s.button.click(); s.input.value = '7'; result(s.instance(), 'cinco'); assert.equal(s.input.value, '7');
});
test('banderas aceptan texto; permisos y contextos inseguros explican el bloqueo', () => {
  const s = setup(); s.input.type = 'text'; s.button.click(); result(s.instance(), 'Colombia.'); assert.equal(s.input.value, 'Colombia');
  s.instance().onerror({ error: 'not-allowed' }); assert.match(s.status.textContent, /Permite/);
  const insecure = setup({ secure: false }); insecure.button.click(); assert.match(insecure.status.textContent, /HTTPS/); assert.equal(insecure.instance(), undefined);
  const unsupported = setup({ supported: false }); assert.equal(unsupported.button.hidden, true); assert.match(unsupported.status.textContent, /escribir/);
});
