/* Respuesta por voz: el reconocimiento se inicia solo con una acción del jugador. */
(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.MathBlocksVoice = api; api.initSpeechControls(root); }
})(typeof window === 'undefined' ? null : window, function () {
    'use strict';

    // El juego usa enteros entre 0 y 10.000. Solo se aceptan frases numéricas completas.
    function parseSpanishNumber(transcript) {
        const text = String(transcript).toLowerCase().normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '').trim().replace(/[.,!?¡¿]+$/g, '');
        if (/^\d+$/.test(text)) return Number(text) <= 10000 ? text : null;
        if (!text || !/^[a-z\s]+$/.test(text)) return null;
        const units = { cero: 0, uno: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
            diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
            veinte: 20, veintiuno: 21, veintiun: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
            veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
            cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900 };
        const tokens = text.split(/\s+/);
        if (tokens.includes('cien') && (tokens.length !== 1)) return null;
        let sum = 0, group = 0, last = Infinity, sawNumber = false, lastWasY = false, sawThousand = false;
        for (const token of tokens) {
            if (token === 'y') {
                if (!sawNumber || lastWasY || last < 30 || last > 90 || last % 10 !== 0) return null;
                lastWasY = true; continue;
            }
            if (token === 'mil') {
                if (sawThousand || lastWasY || group >= 100 || (sawNumber && group === 0)) return null;
                sum = (group || 1) * 1000; group = 0; last = Infinity; sawThousand = true; sawNumber = true; continue;
            }
            if (!Object.prototype.hasOwnProperty.call(units, token)) return null;
            const value = units[token];
            if (lastWasY && (value < 1 || value > 9)) return null;
            if (!lastWasY && last >= 30 && last <= 90 && last % 10 === 0 && value < 10) return null;
            if (value >= last || (value === 0 && sawNumber)) return null;
            group += value; last = value; sawNumber = true; lastWasY = false;
        }
        const total = sum + group;
        return !lastWasY && sawNumber && total <= 10000 ? String(total) : null;
    }

    function feedbackMessage(result) {
        if (!result || result.operation === 'piramide' || result.operation === 'mapamundi') return '';
        if (result.operation === 'lectura') {
            if (result.isCorrect === true) return '¡Muy bien! Sigamos leyendo.';
            if (result.isCorrect === false) return 'Puedes intentarlo de nuevo.';
            if (result.isCorrect === 'skipped') return 'Pasamos al siguiente turno.';
            return '';
        }
        if (result.operation === 'trazo') {
            if (result.isCorrect === true) return '¡Correcto! Completaste la figura de un solo trazo.';
            if (result.isCorrect === false) return 'El recorrido no fue aceptado. Inténtalo de nuevo.';
            if (result.isCorrect === 'skipped') return 'Observa la solución. Después pasaremos al siguiente turno.';
            if (result.isCorrect === 'failed') return 'Se acabaron los tres intentos. Observa la solución antes del siguiente turno.';
            return '';
        }
        const answer = result.correctAnswer;
        if ((typeof answer !== 'string' && typeof answer !== 'number') || String(answer).trim() === '') return '';
        if (result.isCorrect === true && result.operation === 'capitales' && result.countryName) return `¡Correcto! La capital de ${result.countryName} es ${answer}.`;
        if (result.isCorrect === true) return `¡Correcto! La respuesta es ${answer}.`;
        if (result.isCorrect === false) return `La respuesta correcta era ${answer}. Sigue intentando.`;
        if (result.isCorrect === 'skipped') return `La respuesta correcta era ${answer}. Sigue intentando.`;
        return '';
    }

    // Estado por ventana: no se comparte entre dispositivos ni se persiste.
    const speechControllers = new WeakMap();
    const recognitionControllers = new WeakMap();

    function createSpeechController({ button, repeatButton, status, window: win }) {
        const synth = win.speechSynthesis;
        let lastFeedback = '';
        let request = 0;
        let watchdog = null;
        const supported = !!(synth && win.SpeechSynthesisUtterance && typeof synth.speak === 'function');
        const report = message => { status.textContent = message; };
        const clearWatchdog = () => {
            if (watchdog !== null) { win.clearTimeout(watchdog); watchdog = null; }
        };
        function cancel(message) {
            request++;
            clearWatchdog();
            if (supported) { try { synth.cancel(); } catch (_) { /* navegador no disponible */ } }
            if (message) report(message);
        }
        function stopRecognition() {
            const controller = recognitionControllers.get(win);
            if (controller && controller.isActive()) controller.cancel();
        }
        function chooseVoice() {
            try {
                const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
                return voices.find(v => /^es-CO$/i.test(v.lang || '')) ||
                    voices.find(v => /^es(?:-|$)/i.test(v.lang || '')) || null;
            } catch (_) { return null; }
        }
        function speak(text, isTest) {
            if (!supported) { report('Este navegador no ofrece voz. Puedes continuar leyendo y escribiendo.'); return false; }
            stopRecognition();
            cancel();
            const current = request;
            let started = false;
            let finished = false;
            try {
                const utterance = new win.SpeechSynthesisUtterance(text);
                const voice = chooseVoice();
                if (voice) utterance.voice = voice;
                utterance.lang = voice && voice.lang ? voice.lang : 'es-CO';
                utterance.rate = 1;
                utterance.onstart = () => {
                    if (current !== request) return;
                    started = true; clearWatchdog();
                    report(isTest ? 'La prueba de voz comenzó. Si no oyes nada, revisa el volumen y el modo silencio.' : 'La voz comenzó.');
                };
                utterance.onend = () => {
                    if (current !== request) return;
                    finished = true; clearWatchdog();
                    report(isTest ? 'Terminó la prueba de voz. Si no oíste nada, revisa el volumen y el modo silencio.' : 'Terminó la voz.');
                };
                utterance.onerror = event => {
                    if (current !== request) return;
                    finished = true; clearWatchdog();
                    report('No se pudo reproducir la voz. Pulsa Activar/probar voz, revisa el volumen o continúa leyendo.');
                };
                report(isTest ? 'Iniciando prueba de voz...' : 'Iniciando voz...');
                // Importante: se ejecuta sin await ni temporizador dentro del clic del usuario.
                synth.speak(utterance);
                if (current === request && !started && !finished && typeof win.setTimeout === 'function') {
                    watchdog = win.setTimeout(() => {
                        if (current !== request) return;
                        watchdog = null;
                        if (!started) report('La voz no ha comenzado. Pulsa Activar/probar voz y revisa el volumen o el modo silencio.');
                    }, 5000);
                }
                return true;
            } catch (_) {
                clearWatchdog();
                report('No se pudo iniciar la voz. Pulsa Activar/probar voz o continúa leyendo.');
                return false;
            }
        }
        function speakFeedbackText(text) {
            lastFeedback = text;
            repeatButton.disabled = !lastFeedback || !supported;
            return speak(text, false);
        }
        button.addEventListener('click', () => speak('Hola. Esta es una prueba de voz de MathBlocks.', true));
        repeatButton.addEventListener('click', () => { if (lastFeedback) speak(lastFeedback, false); });
        repeatButton.disabled = true;
        if (!supported) {
            button.disabled = true;
            report('Este navegador no ofrece voz. Puedes continuar leyendo y escribiendo.');
        }
        return { speakFeedbackText, speakText: text => speak(text, false), cancel };
    }

    // Se inicializa desde voice.js, que se carga al final del body, antes de app.js.
    function initSpeechControls(win) {
        if (speechControllers.has(win)) return speechControllers.get(win);
        const doc = win.document;
        if (!doc) return null;
        const button = doc.getElementById('speech-test-btn');
        const repeatButton = doc.getElementById('speech-repeat-btn');
        const status = doc.getElementById('speech-status');
        if (!button || !repeatButton || !status) return null;
        const controller = createSpeechController({ button, repeatButton, status, window: win });
        speechControllers.set(win, controller);
        return controller;
    }

    // Cancela también la solicitud y el temporizador del controlador, si existe.
    function cancelSpeech(win) {
        if (!win) return;
        const controller = speechControllers.get(win);
        if (controller) controller.cancel('Voz detenida para escuchar tu respuesta.');
        else if (win.speechSynthesis && typeof win.speechSynthesis.cancel === 'function') {
            try { win.speechSynthesis.cancel(); } catch (_) { /* navegador no disponible */ }
        }
    }

    function speakFeedback(result, win) {
        const text = feedbackMessage(result);
        if (!text) return false;
        const controller = speechControllers.get(win) || initSpeechControls(win);
        if (controller) return controller.speakFeedbackText(text);
        // Compatibilidad cuando se usa el módulo sin los controles globales.
        if (!win.speechSynthesis || !win.SpeechSynthesisUtterance) return false;
        try {
            const recognition = recognitionControllers.get(win);
            if (recognition && recognition.isActive()) recognition.cancel();
            win.speechSynthesis.cancel();
            const utterance = new win.SpeechSynthesisUtterance(text);
            let voices = [];
            try { voices = typeof win.speechSynthesis.getVoices === 'function' ? win.speechSynthesis.getVoices() : []; } catch (_) { /* voz predeterminada */ }
            const voice = voices.find(v => /^es-CO$/i.test(v.lang || '')) || voices.find(v => /^es(?:-|$)/i.test(v.lang || ''));
            if (voice) utterance.voice = voice;
            utterance.lang = voice ? voice.lang : 'es-CO';
            utterance.rate = 1;
            win.speechSynthesis.speak(utterance);
            return true;
        } catch (_) { return false; }
    }

    // El juego de lectura llama esto directamente desde su gesto; no altera la ultima respuesta.
    function speakText(text, win) {
        if (typeof text !== 'string' || !text.trim() || !win) return false;
        const controller = speechControllers.get(win) || initSpeechControls(win);
        if (controller) return controller.speakText(text.trim());
        if (!win.speechSynthesis || !win.SpeechSynthesisUtterance) return false;
        try {
            const recognition = recognitionControllers.get(win);
            if (recognition && recognition.isActive()) recognition.cancel();
            win.speechSynthesis.cancel();
            const utterance = new win.SpeechSynthesisUtterance(text.trim());
            let voices = [];
            try { voices = typeof win.speechSynthesis.getVoices === 'function' ? win.speechSynthesis.getVoices() : []; } catch (_) { /* voz predeterminada */ }
            const selected = voices.find(v => /^es-CO$/i.test(v.lang || '')) || voices.find(v => /^es(?:-|$)/i.test(v.lang || ''));
            if (selected) utterance.voice = selected;
            utterance.lang = selected ? selected.lang : 'es-CO';
            utterance.rate = 1;
            win.speechSynthesis.speak(utterance);
            return true;
        } catch (_) { return false; }
    }

    function createVoiceController({ button, input, status, window: win }) {
        const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
        let recognition = null;
        let active = false;
        let startedInputValue = '';
        let request = 0;
        const report = message => { status.textContent = message; };
        function sync() {
            button.disabled = input.disabled || !Recognition;
            if (input.disabled && active) cancel();
        }
        function cancel() {
            request++;
            if (recognition && active) {
                try { recognition.abort(); } catch (_) { /* ya se detuvo */ }
            }
            active = false;
            button.textContent = '🎙️ Responder hablando';
            button.setAttribute('aria-pressed', 'false');
        }
        if (!Recognition) {
            button.hidden = true;
            report('Este navegador no ofrece reconocimiento de voz; puedes escribir tu respuesta.');
            const controller = { sync, cancel, isActive: () => active };
            recognitionControllers.set(win, controller);
            return controller;
        }
        button.addEventListener('click', () => {
            if (input.disabled) return;
            if (!win.isSecureContext) {
                report('Para usar el micrófono desde otro dispositivo necesitas abrir el juego con HTTPS. También puedes escribir.');
                return;
            }
            if (active) { cancel(); report('Micrófono detenido.'); return; }
            cancelSpeech(win);
            const currentRequest = ++request;
            startedInputValue = input.value;
            recognition = new Recognition();
            recognition.lang = 'es-CO';
            recognition.interimResults = false;
            recognition.continuous = false;
            recognition.maxAlternatives = 1;
            recognition.onstart = () => {
                if (currentRequest !== request) return;
                active = true; button.textContent = '⏹️ Dejar de escuchar';
                button.setAttribute('aria-pressed', 'true');
                report('Te escucho… di tu respuesta.');
            };
            recognition.onresult = event => {
                if (currentRequest !== request || input.disabled || input.value !== startedInputValue) return;
                const transcript = String(event.results[event.resultIndex][0].transcript || '').trim();
                const result = input.type === 'number' ? parseSpanishNumber(transcript) : transcript.replace(/[.,!?¡¿]+$/g, '').trim();
                if (!result) { report('No entendí una respuesta válida. Inténtalo de nuevo o escríbela.'); return; }
                input.value = result;
                input.dispatchEvent(new win.Event('input', { bubbles: true }));
                report(`Escuché: ${result}. Revísalo y pulsa Verificar.`);
            };
            recognition.onnomatch = () => {
                if (currentRequest === request) report('No entendí la respuesta. Inténtalo otra vez o escríbela.');
            };
            recognition.onerror = event => {
                if (currentRequest !== request) return;
                const messages = { 'not-allowed': 'Permite el acceso al micrófono en el navegador para usar la voz.', 'service-not-allowed': 'El navegador bloqueó el servicio de voz.', 'no-speech': 'No escuché ninguna respuesta. Inténtalo otra vez.', 'audio-capture': 'No se encontró un micrófono disponible.', network: 'El servicio de voz necesita una conexión de red.' };
                report(messages[event.error] || 'No pude reconocer tu voz. Inténtalo otra vez o escribe tu respuesta.');
            };
            recognition.onend = () => {
                if (currentRequest !== request) return;
                active = false; button.textContent = '🎙️ Responder hablando'; button.setAttribute('aria-pressed', 'false');
            };
            try { active = true; recognition.start(); } catch (_) { active = false; report('No pude activar el micrófono. Inténtalo otra vez.'); }
        });
        sync();
        const controller = { sync, cancel, isActive: () => active };
        recognitionControllers.set(win, controller);
        return controller;
    }
    return { parseSpanishNumber, feedbackMessage, speakFeedback, speakText, cancelSpeech, createVoiceController, createSpeechController, initSpeechControls };
});
