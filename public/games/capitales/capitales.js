/* Módulo cargado por el orquestador: no envía eventos directamente al servidor. */
(function () {
    'use strict';

    const game = {
        mapInstance: null,
        mapKey: null,
        questionKey: null,
        pending: false,
        finished: false,
        latest: null,
        root: null,
        observer: null,
        controlObserver: null,

        update(gameData) {
            const root = document.getElementById('capitales-game');
            const problem = gameData && gameData.currentProblem;
            if (!root || !problem || problem.type !== 'capitales') {
                this.destroy();
                return;
            }
            if (this.root !== root) {
                this.destroy();
                this.root = root;
                this.watchUnmount();
                this.watchControls();
            }
            this.latest = gameData;
            // No incluir answer: nunca se necesita para pintar ni guardar la solución.
            const key = JSON.stringify([problem.countryName, problem.code, problem.continent, problem.coords, problem.flagUrl, problem.options]);
            if (this.questionKey !== key) {
                this.questionKey = key;
                this.pending = false;
                this.finished = false;
            }
            document.getElementById('capitales-country').textContent = problem.countryName || 'este país';
            document.getElementById('capitales-continent').textContent = problem.continent || 'Planeta Tierra';
            this.renderFlag(problem);
            this.renderMap(problem);
            this.renderOptions(problem.options);
            // app.js habilita los controles después de llamar update(). El observador
            // también detecta desconexión, envío, rechazo y reintento.
            this.syncControls();
        },

        renderFlag(problem) {
            const image = document.getElementById('capitales-flag');
            const fallback = document.getElementById('capitales-flag-fallback');
            const country = String(problem.countryName || 'el país');
            image.alt = 'Bandera de ' + country;
            fallback.textContent = 'Bandera de ' + country + ' no disponible.';
            image.onerror = () => { image.hidden = true; fallback.hidden = false; };
            image.onload = () => { image.hidden = false; fallback.hidden = true; };
            let url;
            try { url = new URL(problem.flagUrl, document.baseURI); } catch (_) { url = null; }
            if (url && (url.protocol === 'https:' || url.protocol === 'http:')) {
                if (image.getAttribute('src') !== url.href) {
                    image.hidden = true;
                    fallback.hidden = false;
                    image.src = url.href;
                }
            } else {
                image.removeAttribute('src');
                image.hidden = true;
                fallback.hidden = false;
            }
        },

        renderMap(problem) {
            const el = document.getElementById('capitales-map');
            const description = document.getElementById('capitales-map-description');
            const country = String(problem.countryName || 'el país');
            const continent = problem.continent ? ', ' + String(problem.continent) : '';
            const coords = Array.isArray(problem.coords) && problem.coords.length === 2 &&
                problem.coords.every(Number.isFinite) && Math.abs(problem.coords[0]) <= 90 && Math.abs(problem.coords[1]) <= 180
                ? problem.coords : null;
            const code = typeof problem.code === 'string' && /^[a-z]{2}$/i.test(problem.code) ? problem.code.toUpperCase() : null;
            const position = coords ? ` Coordenadas: ${coords[0]}°, ${coords[1]}°.` : '';
            const mapKey = JSON.stringify([country, code, coords]);
            if (this.mapKey === mapKey) return;
            this.clearMap();
            this.mapKey = mapKey;
            description.textContent = 'Ubicación de ' + country + continent + '.' + position;
            try {
                if (typeof window.jsVectorMap !== 'function' || (!coords && !code)) throw new Error('Mapa no disponible');
                this.mapInstance = new window.jsVectorMap({
                    selector: '#capitales-map', map: 'world', zoomOnScroll: false, zoomButtons: false,
                    selectedRegions: code ? [code] : [],
                    markers: coords ? [{ coords: coords }] : [],
                    regionStyle: { initial: { fill: '#b8cbd0', stroke: '#ffffff', strokeWidth: 0.5 }, selected: { fill: '#1f9c76' } },
                    markerStyle: { initial: { fill: '#ed8d28', stroke: '#ffffff', strokeWidth: 2, r: 6 } }
                });
                description.textContent = 'Mapa: ' + country + continent + '.' + position;
            } catch (_) {
                this.clearMap();
                this.mapKey = mapKey;
                description.textContent = 'Mapa no disponible. Ubicación de ' + country + continent + '.' + position;
            }
        },

        renderOptions(options) {
            const container = document.getElementById('capitales-options');
            container.replaceChildren();
            if (!Array.isArray(options) || options.length !== 4 || !options.every(value => typeof value === 'string' && value.trim())) {
                document.getElementById('capitales-status').textContent = 'No hay cuatro opciones disponibles.';
                return;
            }
            options.forEach((option) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'capitales-option';
                button.textContent = option;
                button.disabled = true;
                button.addEventListener('click', () => this.choose(option));
                container.appendChild(button);
            });
        },

        choose(option) {
            const input = document.getElementById('answer-input');
            const verify = document.getElementById('verify-btn');
            if (!input || !verify || input.disabled || verify.disabled || this.pending || this.finished || !this.isCurrentPlayer()) return;
            // El orquestador debe poner type=text para capitales antes de update().
            if (input.type !== 'text') return;
            this.pending = true;
            input.value = option;
            verify.click();
            this.syncControls();
        },

        isCurrentPlayer() {
            const data = this.latest;
            const player = data && Array.isArray(data.players) && data.players[data.currentPlayerIndex];
            // canAnswer y socket son bindings globales de app.js, no propiedades de window.
            return !!(player && player.connected && !data.transitionPending &&
                typeof canAnswer === 'function' && canAnswer(data));
        },

        syncControls() {
            if (!this.root || !this.root.isConnected) return;
            const input = document.getElementById('answer-input');
            const verify = document.getElementById('verify-btn');
            const enabled = !!(input && verify && !input.disabled && !verify.disabled && this.isCurrentPlayer());
            this.root.querySelectorAll('.capitales-option').forEach(button => {
                button.disabled = !enabled || this.pending || this.finished;
            });
            const status = document.getElementById('capitales-status');
            if (this.root.querySelectorAll('.capitales-option').length !== 4) status.textContent = 'No hay cuatro opciones disponibles.';
            else if (this.finished) status.textContent = 'Ronda terminada.';
            else if (this.pending) status.textContent = 'Comprobando respuesta…';
            else if (enabled) status.textContent = 'Es tu turno: elige una opción.';
            else status.textContent = 'Esperando el turno del jugador conectado.';
        },

        showResult(data) {
            if (!this.root || !this.root.isConnected || !data) return;
            this.pending = false;
            this.finished = data.isCorrect === true || data.isCorrect === 'skipped';
            if (this.finished && data.correctAnswer != null) {
                this.root.querySelectorAll('.capitales-option').forEach(button => {
                    button.classList.toggle('is-correct', button.textContent === String(data.correctAnswer));
                });
            }
            this.syncControls();
        },

        watchControls() {
            const input = document.getElementById('answer-input');
            const verify = document.getElementById('verify-btn');
            if (!input || !verify || typeof MutationObserver !== 'function') return;
            this.controlObserver = new MutationObserver(records => {
                // Solo un cambio real de habilitación puede liberar un envío pendiente.
                if (records.some(record => record.attributeName === 'disabled') && !input.disabled && !verify.disabled) this.pending = false;
                this.syncControls();
            });
            this.controlObserver.observe(input, { attributes: true, attributeFilter: ['disabled'] });
            this.controlObserver.observe(verify, { attributes: true, attributeFilter: ['disabled'] });
        },

        watchUnmount() {
            const mount = document.getElementById('game-mount-point');
            if (!mount || typeof MutationObserver !== 'function') return;
            this.observer = new MutationObserver(() => {
                if (this.root && !this.root.isConnected) this.destroy();
            });
            this.observer.observe(mount, { childList: true });
        },

        clearMap() {
            if (this.mapInstance) {
                try { this.mapInstance.destroy(); } catch (_) { /* ya fue destruido */ }
            }
            this.mapInstance = null;
            const el = document.getElementById('capitales-map');
            if (el) el.replaceChildren();
        },

        destroy() {
            if (this.observer) this.observer.disconnect();
            if (this.controlObserver) this.controlObserver.disconnect();
            this.observer = null;
            this.controlObserver = null;
            this.clearMap();
            this.mapKey = null;
            this.questionKey = null;
            this.pending = false;
            this.finished = false;
            this.latest = null;
            this.root = null;
        }
    };
    window.CapitalesGame = game;
}());
