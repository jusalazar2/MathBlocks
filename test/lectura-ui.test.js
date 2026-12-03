'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function setup(options = {}) {
    class Element {
        constructor(id) { this.id = id; this.children = []; this.handlers = {}; this.attributes = {}; this.isConnected = true; this.value = ''; this.disabled = false; this.textContent = ''; this.classList = { toggle: (name, active) => { this[name] = active; } }; }
        setAttribute(k, v) { this.attributes[k] = String(v); }
        addEventListener(k, fn) { this.handlers[k] = fn; }
        removeEventListener(k) { delete this.handlers[k]; }
        appendChild(child) { this.children.push(child); return child; }
        replaceChildren(...children) { this.children = children; }
        querySelector(selector) { return elements[selector.slice(1)] || null; }
        dispatch(event) { if (this.handlers[event]) this.handlers[event]({}); }
    }
    const ids = ['lectura-game','lectura-picture','lectura-syllables','lectura-tiles','lectura-speak','lectura-undo','lectura-reset','lectura-answer','lectura-verify','lectura-mic','lectura-status','speech-test-btn','speech-repeat-btn','speech-status'];
    const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
    const timers = new Map(); let n = 0, allowed = true; const submitted = [], spoken = [], recognitions = [];
    class Recognition {
        constructor() { recognitions.push(this); }
        start() { if (options.startError) throw Error('start'); }
        abort() { this.aborted = true; }
        result(text, isFinal = true, confidence = 0.95) { this.onresult({ resultIndex: 0, results: [{0:{transcript:text,confidence}, isFinal}] }); }
    }
    let synthesisCancelled = 0;
    const utterances = [], speechTimers = new Map(); let speechTimerId = 0;
    const window = { isSecureContext: options.secure !== false, speechSynthesis: { cancel() { synthesisCancelled++; }, speak(item) { utterances.push(item); }, getVoices() { return []; } },
        SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
        setTimeout(fn) { const id = ++speechTimerId; speechTimers.set(id, fn); return id; }, clearTimeout(id) { speechTimers.delete(id); },
        MathBlocksLectura: { canPlay: () => allowed, submit: text => { submitted.push(text); return options.submitResult !== false; }, speak: text => { spoken.push(text); return true; } },
        setInterval(fn) { const id = ++n; timers.set(id, fn); return id; }, clearInterval(id) { timers.delete(id); } };
    if (options.recognition !== false) window.SpeechRecognition = Recognition;
    const document = { getElementById: id => elements[id] || null, createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) };
    window.document = document;
    if (options.voice) vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/voice.js'), 'utf8'), { window, document, console });
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/games/lectura/lectura.js'), 'utf8'), { window, document, console });
    const problem = options.problem || { type:'lectura', id:'p1', level:'silabas', phrase:'mesa', syllables:['me','sa'] };
    const game = window.LecturaGame;
    game.update({currentProblem: problem});
    return { window, elements, game, problem, submitted, spoken, recognitions, timers, utterances, speechTimers, synthesisCount() { return synthesisCancelled; }, allow(value) { allowed = value; game.refresh(); } };
}

test('primer nivel usa sílabas verificadas, imagen local y lectura accesible', () => {
    const {game,elements,spoken} = setup();
    assert.equal(elements['lectura-picture'].attributes['aria-label'], 'Mesa');
    assert.equal(elements['lectura-picture'].children[0].id, 'svg');
    assert.deepEqual(elements['lectura-syllables'].children.map(x => x.textContent), ['me','sa']);
    elements['lectura-syllables'].children[1].dispatch('click');
    assert.equal(elements['lectura-syllables'].children[1].attributes['aria-pressed'], 'true');
    elements['lectura-speak'].dispatch('click'); assert.deepEqual(spoken, ['sa','mesa']);
    game.destroy();
});

test('fichas ordenables, deshacer y entrada manual envían solo al verificar', () => {
    const {game,elements,submitted} = setup();
    const tile = text => elements['lectura-tiles'].children.find(x => x.textContent === text);
    tile('me').dispatch('click'); tile('sa').dispatch('click');
    assert.equal(elements['lectura-answer'].value, 'mesa'); assert.deepEqual(submitted, []);
    elements['lectura-undo'].dispatch('click'); assert.equal(elements['lectura-answer'].value, 'me');
    tile('sa').dispatch('click'); elements['lectura-verify'].dispatch('click');
    assert.deepEqual(submitted, ['mesa']); assert.equal(game.pending, true);
    elements['lectura-verify'].dispatch('click'); assert.deepEqual(submitted, ['mesa']);
    game.showResult({problemId:'p1',operation:'lectura',isCorrect:false});
    assert.equal(game.pending, false);
    elements['lectura-answer'].value = 'mesa'; elements['lectura-answer'].dispatch('input');
    elements['lectura-verify'].dispatch('click'); assert.deepEqual(submitted, ['mesa','mesa']);
    game.showResult({problemId:'p1',isCorrect:true}); assert.equal(game.finished,true);
    game.destroy();
});

test('niveles posteriores leen palabras y no inventan sílabas', () => {
    for (const level of ['palabras','frases','parrafos']) {
        const {game,elements,submitted} = setup({problem:{type:'lectura',id:'p2',level,phrase:'El gato duerme.'}});
        assert.deepEqual(elements['lectura-syllables'].children.map(x => x.textContent),['El','gato','duerme']);
        assert.equal(elements['lectura-tiles'].children.length,0);
        elements['lectura-syllables'].children[1].dispatch('click'); assert.equal(elements['lectura-syllables'].children[1].attributes['aria-pressed'],'true');
        elements['lectura-answer'].value='El gato duerme.'; elements['lectura-answer'].dispatch('input'); elements['lectura-verify'].dispatch('click');
        assert.deepEqual(submitted,['El gato duerme.']); game.destroy();
    }
});

test('la lectura incompleta o incorrecta se revisa localmente sin penalización', () => {
    const {game,elements,submitted} = setup();
    elements['lectura-answer'].value = 'masa'; elements['lectura-answer'].dispatch('input'); elements['lectura-verify'].dispatch('click');
    assert.deepEqual(submitted, []); assert.match(elements['lectura-status'].textContent, /no cuenta como intento/);
    elements['lectura-answer'].value = 'Mesa.'; elements['lectura-answer'].dispatch('input'); elements['lectura-verify'].dispatch('click');
    assert.deepEqual(submitted, ['Mesa.']); game.destroy();
});

test('datos silábicos erróneos se omiten, sin segmentación falsa', () => {
    const {game,elements} = setup({problem:{type:'lectura',id:'p',level:'silabas',phrase:'tomate',syllables:['to','malo']}});
    assert.equal(elements['lectura-tiles'].children.length,0);
    assert.deepEqual(elements['lectura-syllables'].children.map(x => x.textContent),['tomate']);
    game.destroy();
});

test('voz requiere gesto y contexto seguro, pide revisión y nunca envía automáticamente', () => {
    const {game,elements,recognitions,submitted} = setup();
    assert.equal(recognitions.length,0);
    elements['lectura-mic'].dispatch('click'); assert.equal(recognitions.length,1);
    recognitions[0].result('mesa');
    assert.equal(elements['lectura-answer'].value,'mesa'); assert.deepEqual(submitted,[]);
    assert.match(elements['lectura-status'].textContent,/Revisa/);
    elements['lectura-verify'].dispatch('click'); assert.deepEqual(submitted,['mesa']); assert.equal(recognitions[0].aborted,true);
    game.destroy();
    const insecure = setup({secure:false}); insecure.elements['lectura-mic'].dispatch('click'); assert.equal(insecure.recognitions.length,0); assert.match(insecure.elements['lectura-status'].textContent,/HTTPS/); insecure.game.destroy();
});

test('resaltado por voz solo marca palabras completas consecutivas y confiables; permite corrección', () => {
    const {game,elements,recognitions,submitted} = setup({problem:{type:'lectura',id:'p',level:'frases',phrase:'La luna brilla'}});
    elements['lectura-mic'].dispatch('click'); recognitions[0].result('La luna salta');
    assert.deepEqual(elements['lectura-syllables'].children.map(x => !!x.recognized),[true,true,false]);
    assert.match(elements['lectura-status'].textContent,/orientativo/); assert.deepEqual(submitted, []);
    elements['lectura-answer'].dispatch('input'); assert.deepEqual(elements['lectura-syllables'].children.map(x => !!x.recognized),[false,false,false]);
    game.destroy();
    const low = setup(); low.elements['lectura-mic'].dispatch('click'); low.recognitions[0].result('mesa',true,0.2);
    assert.deepEqual(low.elements['lectura-syllables'].children.map(x => !!x.recognized),[false,false]);
    low.game.destroy();
    const high = setup(); high.elements['lectura-mic'].dispatch('click'); high.recognitions[0].result('mesa',true,0.9); assert.deepEqual(high.elements['lectura-syllables'].children.map(x => !!x.recognized),[true,true]); high.game.destroy();
});

test('síntesis y reconocimiento no se solapan', () => {
    const {game,elements,recognitions,spoken,synthesisCount} = setup();
    elements['lectura-mic'].dispatch('click'); assert.equal(synthesisCount(),1);
    elements['lectura-syllables'].children[0].dispatch('click'); assert.equal(recognitions[0].aborted,true); assert.deepEqual(spoken,['me']);
    elements['lectura-mic'].dispatch('click'); elements['lectura-speak'].dispatch('click'); assert.equal(recognitions[1].aborted,true);
    elements['lectura-mic'].dispatch('click'); elements['speech-test-btn'].dispatch('click'); assert.equal(recognitions[2].aborted,true);
    elements['lectura-mic'].dispatch('click'); elements['speech-repeat-btn'].dispatch('click'); assert.equal(recognitions[3].aborted,true);
    assert.equal(synthesisCount(),4); game.destroy();
});

test('micrófono de lectura invalida la locución y su timeout mediante el controlador real', () => {
    const {window,game,elements,utterances,speechTimers,recognitions} = setup({voice:true});
    assert.equal(window.MathBlocksVoice.speakText('Primera locución', window), true);
    const stale = utterances[0], staleTimeout = [...speechTimers.values()][0];
    elements['lectura-mic'].dispatch('click');
    assert.equal(recognitions.length,1);
    assert.match(elements['speech-status'].textContent,/detenida para escuchar/);
    assert.equal(speechTimers.size,0);
    stale.onstart(); stale.onend(); stale.onerror({error:'canceled'}); staleTimeout();
    assert.match(elements['speech-status'].textContent,/detenida para escuchar/);
    assert.equal(window.MathBlocksVoice.speakText('Otra locución', window), true);
    stale.onstart(); stale.onend(); stale.onerror({error:'canceled'}); staleTimeout();
    assert.match(elements['speech-status'].textContent,/Iniciando/);
    assert.equal(speechTimers.size,1);
    utterances[1].onstart(); assert.match(elements['speech-status'].textContent,/comenz/);
    assert.equal(speechTimers.size,0);
    game.destroy();
});

test('fallos de reconocimiento y retirada del turno no penalizan ni aceptan resultados tardíos', () => {
    const {game,elements,recognitions,submitted,allow} = setup();
    elements['lectura-mic'].dispatch('click'); recognitions[0].onerror({error:'not-allowed'});
    assert.match(elements['lectura-status'].textContent,/permiso/); assert.deepEqual(submitted,[]);
    allow(false); assert.equal(recognitions[0].aborted,true); recognitions[0].result('mesa');
    assert.equal(elements['lectura-answer'].value,''); assert.deepEqual(submitted,[]); game.destroy();
});

test('resultados y audio obsoletos se ignoran al cambiar problema', () => {
    const {game,elements,recognitions,problem,timers} = setup();
    elements['lectura-mic'].dispatch('click');
    game.update({currentProblem:{...problem,id:'p2',phrase:'casa',syllables:['ca','sa']}});
    recognitions[0].result('mesa'); game.showResult({problemId:'p1',isCorrect:true});
    assert.equal(elements['lectura-answer'].value,''); assert.equal(game.finished,false);
    assert.equal(elements['lectura-picture'].attributes['aria-label'],'Una casa');
    game.destroy(); assert.equal(timers.size,0);
});

test('permiso y resultado del puente impiden envíos duplicados o fuera de turno', () => {
    const {game,elements,submitted,allow} = setup({submitResult:false});
    elements['lectura-answer'].value='mesa'; allow(false); elements['lectura-verify'].dispatch('click'); assert.deepEqual(submitted,[]);
    allow(true); elements['lectura-verify'].dispatch('click'); assert.equal(game.pending,false); assert.match(elements['lectura-status'].textContent,/No se pudo enviar/);
    game.destroy();
});

test('las dieciséis palabras del primer nivel tienen representación local', () => {
    for (const phrase of ['mesa','casa','luna','pato','gato','sapo','mano','pelo','taza','pipa','tomate','paloma','mariposa','camino','pelota','zapato']) {
        const {game,elements} = setup({problem:{type:'lectura',id:'p',level:'silabas',phrase}});
        assert.notEqual(elements['lectura-picture'].attributes['aria-label'],'Un libro de lectura',phrase); game.destroy();
    }
});
