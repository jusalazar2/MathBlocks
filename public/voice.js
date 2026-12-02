/* Respuesta por voz: el reconocimiento se inicia solo con una acción del jugador. */
(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.MathBlocksVoice = api;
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

    function speakFeedback(result, win) {
        const text = feedbackMessage(result);
        if (!text || !win.speechSynthesis || !win.SpeechSynthesisUtterance) return false;
        try {
            win.speechSynthesis.cancel();
            const utterance = new win.SpeechSynthesisUtterance(text);
            utterance.lang = 'es-CO';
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
            return { sync, cancel };
        }
        button.addEventListener('click', () => {
            if (input.disabled) return;
            if (!win.isSecureContext) {
                report('Para usar el micrófono desde otro dispositivo necesitas abrir el juego con HTTPS. También puedes escribir.');
                return;
            }
            if (active) { cancel(); report('Micrófono detenido.'); return; }
            if (win.speechSynthesis && win.speechSynthesis.speaking) win.speechSynthesis.cancel();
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
        return { sync, cancel };
    }
    return { parseSpanishNumber, feedbackMessage, speakFeedback, createVoiceController };
});
