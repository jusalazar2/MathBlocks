/* El servidor valida la respuesta; este módulo nunca envía audio. */
(function () {
    'use strict';
    const byId = id => document.getElementById(id);
    const images = Object.freeze({
        casa: ['🏠', 'Una casa'], gato: ['🐱', 'Un gato'], perro: ['🐶', 'Un perro'],
        sol: ['☀️', 'El sol'], luna: ['🌙', 'La luna'], mesa: ['🪑', 'Mesa'],
        pelota: ['⚽', 'Una pelota'], flor: ['🌸', 'Una flor'], libro: ['📖', 'Un libro'],
        mariposa: ['🦋', 'Una mariposa'], manzana: ['🍎', 'Una manzana'], pez: ['🐟', 'Un pez'],
        pato: ['🦆', 'Un pato'], sapo: ['🐸', 'Un sapo'], mano: ['✋', 'Una mano'], pelo: ['💇', 'Pelo'],
        taza: ['☕', 'Una taza'], pipa: ['🪁', 'Una pipa de juguete'], tomate: ['🍅', 'Un tomate'],
        paloma: ['🕊️', 'Una paloma'], camino: ['🛤️', 'Un camino'], zapato: ['👞', 'Un zapato'],
        mamá: ['👩', 'Una mamá'], papa: ['👨', 'Un papá'], papá: ['👨', 'Un papá']
    });
    const normalize = text => text.normalize('NFC').toLocaleLowerCase('es').replace(/[^\p{L}\p{M}]/gu, '');
    const words = text => text.match(/[\p{L}\p{M}]+/gu) || [];
    const readingKey = text => text.toLocaleLowerCase('es').normalize('NFD').replace(/n\u0303/g, 'ñ').replace(/[\u0300-\u036f]/g, '').replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
    const sameReading = (a, b) => readingKey(a) === readingKey(b);

    // No adivinar sílabas: solo se usan las proporcionadas y verificadas contra cada palabra.
    function validatedSyllables(problem) {
        const phraseWords = words(problem.phrase);
        if (!phraseWords.length || !Array.isArray(problem.syllables) || !problem.syllables.length || problem.syllables.length > 100) return null;
        let groups;
        if (problem.syllables.every(Array.isArray)) groups = problem.syllables;
        else if (problem.syllables.every(item => typeof item === 'string')) {
            groups = []; let group = [], index = 0, built = '';
            for (const part of problem.syllables) {
                if (!phraseWords[index]) return null;
                group.push(part); built += normalize(part);
                if (built === normalize(phraseWords[index])) { groups.push(group); group = []; built = ''; index++; }
                else if (!normalize(phraseWords[index]).startsWith(built)) return null;
            }
            if (group.length || index !== phraseWords.length) return null;
        } else return null;
        if (groups.length !== phraseWords.length) return null;
        const result = [];
        for (let i = 0; i < groups.length; i++) {
            if (!groups[i].length || !groups[i].every(s => typeof s === 'string' && /^[\p{L}\p{M}]+$/u.test(s)) || normalize(groups[i].join('')) !== normalize(phraseWords[i])) return null;
            groups[i].forEach((text, j) => result.push({ text, word: i, first: j === 0 }));
        }
        return result.length <= 100 ? result : null;
    }
    function mixedIndices(length) {
        const values = Array.from({ length }, (_, i) => i);
        for (let i = values.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [values[i], values[j]] = [values[j], values[i]];
        }
        if (length > 1 && values.every((v, i) => v === i)) values.push(values.shift());
        return values;
    }
    const game = {
        root: null, problem: null, latest: null, key: null, pieces: null, order: [], used: [], activeSyllable: -1, recognizedWords: 0,
        pending: false, finished: false, message: '', recognition: null, recognitionToken: 0, listening: false,
        timer: null, listeners: null,
        update(gameData) {
            const root = byId('lectura-game');
            const problem = gameData && gameData.currentProblem;
            if (!root || !problem || problem.type !== 'lectura') { this.destroy(); return; }
            if (this.root !== root) { this.destroy(); this.mount(root); }
            this.latest = gameData;
            const key = JSON.stringify([problem.id, problem.level, problem.phrase, problem.syllables, problem.image]);
            if (this.key !== key) {
                this.stopRecognition();
                const newProblem = !this.problem || this.problem.id !== problem.id;
                this.key = key; this.problem = problem;
                if (newProblem) { this.pending = false; this.finished = false; }
                this.order = []; this.used = []; this.activeSyllable = -1; this.recognizedWords = 0; this.message = '';
                this.pieces = typeof problem.phrase === 'string' && problem.phrase.length <= 300 ? validatedSyllables(problem) : null;
                this.tileOrder = this.pieces ? mixedIndices(this.pieces.length) : [];
                byId('lectura-answer').value = '';
                this.draw();
            }
            this.refresh();
        },
        mount(root) {
            this.root = root;
            this.listeners = {
                speak: () => this.speak(), undo: () => this.undo(), reset: () => this.reset(),
                verify: () => this.submit(), mic: () => this.toggleMic(),
                globalSpeech: () => { if (this.listening) { this.stopRecognition(); this.message = 'Micrófono detenido para reproducir voz.'; this.refresh(); } },
                input: () => { if (!this.allowed()) return; this.order = []; this.used = []; this.recognizedWords = 0; this.message = ''; this.drawSyllables(); this.drawTiles(); this.refresh(); }
            };
            for (const [id, event, name] of [['lectura-speak','click','speak'],['lectura-undo','click','undo'],['lectura-reset','click','reset'],['lectura-verify','click','verify'],['lectura-mic','click','mic'],['lectura-answer','input','input']]) byId(id).addEventListener(event, this.listeners[name]);
            for (const id of ['speech-test-btn', 'speech-repeat-btn']) { const control = byId(id); if (control) control.addEventListener('click', this.listeners.globalSpeech, true); }
            this.timer = window.setInterval(() => {
                if (this.root && !this.root.isConnected) { this.destroy(); return; }
                this.refresh();
            }, 200);
        },
        supported() { return !!(this.problem && [1, '1', 'silabas', 'palabras', 'frases', 'parrafos'].includes(this.problem.level) && typeof this.problem.id === 'string' && typeof this.problem.phrase === 'string' && this.problem.phrase.trim() && this.problem.phrase.length <= 300); },
        allowed() {
            if (!this.root || !this.root.isConnected || !this.supported() || this.pending || this.finished || (this.latest && this.latest.transitionPending)) return false;
            try { return !!(window.MathBlocksLectura && typeof window.MathBlocksLectura.canPlay === 'function' && window.MathBlocksLectura.canPlay()); } catch (_) { return false; }
        },
        draw() {
            const p = this.problem, picture = byId('lectura-picture');
            const imageKey = typeof p.image === 'string' ? p.image.toLocaleLowerCase('es') : '';
            const phraseKey = typeof p.phrase === 'string' ? p.phrase.trim().toLocaleLowerCase('es') : '';
            const image = images[imageKey] || images[phraseKey] || ['📖', 'Un libro de lectura'];
            picture.replaceChildren();
            if (imageKey === 'mesa' || (!images[imageKey] && phraseKey === 'mesa')) {
                const illustration = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                illustration.setAttribute('viewBox', '0 0 120 100'); illustration.setAttribute('aria-hidden', 'true');
                for (const [x, y, width, height] of [[10,25,100,16],[18,41,12,48],[90,41,12,48]]) {
                    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                    shape.setAttribute('x', x); shape.setAttribute('y', y); shape.setAttribute('width', width); shape.setAttribute('height', height);
                    shape.setAttribute('rx', '4'); shape.setAttribute('fill', '#a66536'); illustration.appendChild(shape);
                }
                picture.appendChild(illustration);
            } else picture.textContent = image[0];
            picture.setAttribute('aria-label', image[1]);
            const board = byId('lectura-syllables'); board.replaceChildren();
            if (this.pieces) this.pieces.forEach((piece, index) => {
                const b = document.createElement('button'); b.type = 'button'; b.className = 'lectura-syllable'; b.textContent = piece.text;
                b.setAttribute('aria-label', `Sílaba ${piece.text}, ${index + 1} de ${this.pieces.length}`);
                b.addEventListener('click', () => { if (!this.allowed()) return; this.activeSyllable = index; this.drawSyllables(); this.speakPart(piece.text); }); board.appendChild(b);
            });
            if (!this.pieces && this.supported()) words(p.phrase).forEach((word, index) => {
                const b = document.createElement('button'); b.type = 'button'; b.className = 'lectura-syllable'; b.textContent = word;
                b.setAttribute('aria-label', `Palabra ${word}, ${index + 1}`);
                b.addEventListener('click', () => { if (!this.allowed()) return; this.activeSyllable = index; this.drawSyllables(); this.speakPart(word); }); board.appendChild(b);
            });
            this.drawSyllables(); this.drawTiles();
        },
        drawSyllables() {
            const children = byId('lectura-syllables').children;
            for (let i = 0; i < children.length; i++) {
                children[i].classList.toggle('active', i === this.activeSyllable);
                children[i].classList.toggle('recognized', (this.pieces ? this.pieces[i].word : i) < this.recognizedWords);
                children[i].setAttribute('aria-pressed', String(i === this.activeSyllable));
            }
        },
        drawTiles() {
            const board = byId('lectura-tiles'); board.replaceChildren();
            if (!this.pieces) return;
            for (const index of this.tileOrder) {
                const b = document.createElement('button'); b.type = 'button'; b.className = 'lectura-tile'; b.textContent = this.pieces[index].text;
                b.disabled = !this.allowed() || this.used.includes(index);
                b.setAttribute('aria-label', `Añadir sílaba ${this.pieces[index].text}`);
                b.addEventListener('click', () => this.addTile(index)); board.appendChild(b);
            }
        },
        addTile(index) {
            if (!this.allowed() || this.used.includes(index) || !this.pieces[index]) return;
            if (this.listening) this.stopRecognition();
            this.recognizedWords = 0; this.drawSyllables();
            this.used.push(index); this.order.push(index);
            // Los límites de palabra vienen del problema, no de una segmentación automática.
            let text = '';
            for (const i of this.order) { const piece = this.pieces[i]; if (piece.first && text) text += ' '; text += piece.text; }
            byId('lectura-answer').value = text; this.message = ''; this.drawTiles(); this.refresh();
        },
        undo() { if (!this.allowed() || !this.order.length) return; if (this.listening) this.stopRecognition(); this.recognizedWords = 0; this.drawSyllables(); this.order.pop(); this.used.pop(); const saved = this.order.slice(); this.order = []; this.used = []; byId('lectura-answer').value = ''; for (const i of saved) this.addTile(i); this.drawTiles(); this.refresh(); },
        reset() { if (!this.allowed()) return; if (this.listening) this.stopRecognition(); this.recognizedWords = 0; this.drawSyllables(); this.order = []; this.used = []; byId('lectura-answer').value = ''; this.message = ''; this.drawTiles(); this.refresh(); },
        speakPart(text) {
            if (this.listening) this.stopRecognition();
            const bridge = window.MathBlocksLectura;
            try { if (!bridge || typeof bridge.speak !== 'function' || !bridge.speak(text)) this.message = 'No se pudo reproducir esta parte de la lectura.'; }
            catch (_) { this.message = 'No se pudo reproducir esta parte de la lectura.'; }
            this.refresh();
        },
        speak() {
            if (!this.supported()) return;
            if (this.listening) this.stopRecognition();
            const bridge = window.MathBlocksLectura;
            try { if (bridge && typeof bridge.speak === 'function' && bridge.speak(this.problem.phrase)) { this.message = 'Escucha la frase y sigue las sílabas a tu ritmo.'; } else this.message = 'La lectura en voz alta no está disponible en este dispositivo.'; }
            catch (_) { this.message = 'No se pudo reproducir la frase.'; }
            this.refresh();
        },
        submit() {
            const input = byId('lectura-answer'); const text = input.value.trim(); const bridge = window.MathBlocksLectura;
            if (!this.allowed() || !text || !bridge || typeof bridge.submit !== 'function') return;
            if (!sameReading(text, this.problem.phrase)) {
                this.message = 'La lectura no coincide todavía. Revísala y vuelve a intentarlo; no cuenta como intento.';
                this.refresh(); return;
            }
            this.stopRecognition(); this.pending = true; this.message = 'Comprobando tu respuesta…'; this.refresh();
            try {
                if (bridge.submit(text) !== true) { this.pending = false; this.message = 'No se pudo enviar. Comprueba tu turno y vuelve a intentarlo.'; }
            } catch (_) { this.pending = false; this.message = 'No se pudo enviar. Inténtalo de nuevo.'; }
            this.refresh();
        },
        showResult(data) {
            if (!this.root || !this.root.isConnected || !data || (data.operation && data.operation !== 'lectura') || (data.problemId != null && (!this.problem || data.problemId !== this.problem.id))) return;
            if (data.problemId == null && !this.pending) return;
            if (data.isCorrect === true || data.isCorrect === 'skipped' || data.isCorrect === 'failed') {
                this.pending = false; this.finished = true; this.stopRecognition();
                this.message = data.isCorrect === true ? '¡Muy bien! Leíste la frase.' : 'Este turno terminó.';
            } else if (data.isCorrect === false && this.pending) { this.pending = false; this.message = 'Revisa la frase y vuelve a intentarlo.'; }
            this.refresh();
        },
        stopRecognition() {
            this.recognitionToken++; const recognition = this.recognition; this.recognition = null; this.listening = false;
            if (recognition) { try { recognition.abort(); } catch (_) {} }
        },
        toggleMic() {
            if (!this.allowed()) return;
            if (this.listening) { this.stopRecognition(); this.message = 'Micrófono detenido; puedes escribir.'; this.refresh(); return; }
            if (!window.isSecureContext) { this.message = 'El micrófono requiere una conexión segura (HTTPS). Puedes escribir.'; this.refresh(); return; }
            const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (!Recognition) { this.message = 'Este navegador no ofrece reconocimiento de voz; puedes escribir.'; this.refresh(); return; }
            const token = ++this.recognitionToken, initialText = byId('lectura-answer').value;
            try {
                if (window.MathBlocksVoice && typeof window.MathBlocksVoice.cancelSpeech === 'function') window.MathBlocksVoice.cancelSpeech(window);
                else if (window.speechSynthesis) window.speechSynthesis.cancel();
            } catch (_) { /* síntesis no disponible */ }
            try {
                const recognition = new Recognition(); this.recognition = recognition; this.listening = true;
                recognition.lang = 'es-CO'; recognition.interimResults = false; recognition.continuous = false; recognition.maxAlternatives = 1;
                recognition.onresult = event => {
                    if (token !== this.recognitionToken || !this.allowed() || byId('lectura-answer').value !== initialText) return;
                    const result = event.results && event.results[event.resultIndex];
                    const transcript = result && result.isFinal && result[0] && typeof result[0].transcript === 'string' ? result[0].transcript.trim() : '';
                    if (!transcript) { this.message = 'No se entendió la frase. Puedes escribir o intentar de nuevo.'; this.refresh(); return; }
                    byId('lectura-answer').value = transcript.slice(0, 300); this.order = []; this.used = []; this.drawTiles();
                    // Sólo palabras completas consecutivas y con confianza explícita suficiente.
                    this.recognizedWords = 0;
                    if (typeof result[0].confidence === 'number' && result[0].confidence >= 0.8) {
                        const expected = words(this.problem.phrase), heard = words(transcript);
                        while (this.recognizedWords < expected.length && this.recognizedWords < heard.length && sameReading(expected[this.recognizedWords], heard[this.recognizedWords])) this.recognizedWords++;
                    }
                    this.drawSyllables();
                    this.message = 'Revisa y corrige la transcripción; el color es orientativo, no evalúa pronunciación. Luego pulsa Verificar.'; this.refresh();
                };
                recognition.onnomatch = () => { if (token === this.recognitionToken) { this.message = 'No se entendió la frase. Puedes escribir o intentar de nuevo.'; this.refresh(); } };
                recognition.onerror = event => {
                    if (token !== this.recognitionToken) return;
                    this.message = event.error === 'not-allowed' || event.error === 'service-not-allowed' ? 'El micrófono no tiene permiso. Puedes escribir tu respuesta.' : 'No se pudo reconocer la voz. Puedes escribir o intentar de nuevo.';
                    this.refresh();
                };
                recognition.onend = () => { if (token === this.recognitionToken) { this.recognition = null; this.listening = false; this.refresh(); } };
                this.message = 'Te escucho: lee la frase completa.'; recognition.start();
            } catch (_) { this.stopRecognition(); this.message = 'No se pudo activar el micrófono. Puedes escribir.'; }
            this.refresh();
        },
        refresh() {
            if (!this.root || !this.root.isConnected) return;
            const enabled = this.allowed();
            if (!enabled && this.listening) this.stopRecognition();
            byId('lectura-answer').disabled = !enabled;
            byId('lectura-verify').disabled = !enabled || !byId('lectura-answer').value.trim();
            byId('lectura-undo').disabled = !enabled || !this.order.length;
            byId('lectura-reset').disabled = !enabled || (!this.order.length && !byId('lectura-answer').value);
            byId('lectura-mic').disabled = !enabled;
            byId('lectura-mic').textContent = this.listening ? '⏹ Dejar de escuchar' : '🎙️ Dictar frase';
            byId('lectura-mic').setAttribute('aria-pressed', String(this.listening));
            byId('lectura-speak').disabled = !this.supported();
            for (const child of byId('lectura-syllables').children) child.disabled = !enabled;
            const tiles = byId('lectura-tiles').children;
            for (let i = 0; i < tiles.length; i++) tiles[i].disabled = !enabled || this.used.includes(this.tileOrder[i]);
            byId('lectura-status').textContent = !this.supported() ? 'Este nivel de lectura aún no está disponible.' : this.finished ? this.message : this.pending ? 'Comprobando tu respuesta…' : !enabled ? 'Esperando el turno del jugador conectado.' : this.message || (!this.pieces ? 'Lee en voz alta, toca las palabras a tu ritmo y escribe o dicta la lectura.' : 'Lee en voz alta y toca las sílabas a tu ritmo.');
        },
        destroy() {
            this.stopRecognition();
            if (this.timer !== null) window.clearInterval(this.timer);
            if (this.listeners) for (const id of ['speech-test-btn', 'speech-repeat-btn']) { const control = byId(id); if (control) control.removeEventListener('click', this.listeners.globalSpeech, true); }
            if (this.listeners) for (const [id, event, name] of [['lectura-speak','click','speak'],['lectura-undo','click','undo'],['lectura-reset','click','reset'],['lectura-verify','click','verify'],['lectura-mic','click','mic'],['lectura-answer','input','input']]) {
                const el = this.root && this.root.querySelector('#' + id); if (el) el.removeEventListener(event, this.listeners[name]);
            }
            this.root = null; this.problem = null; this.latest = null; this.key = null; this.pieces = null; this.order = []; this.used = []; this.activeSyllable = -1; this.recognizedWords = 0;
            this.pending = false; this.finished = false; this.message = ''; this.timer = null; this.listeners = null;
        }
    };
    window.LecturaGame = game;
}());
