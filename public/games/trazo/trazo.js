/* El orquestador controla la autorización y las comunicaciones con el servidor. */
(function () {
    'use strict';
    const NS = 'http://www.w3.org/2000/svg';
    const MOUSE_RADIUS = 5.5;
    // En pantallas pequeñas se busca un blanco de 44 px, sin invadir el
    // espacio de otros nodos o segmentos. La geometría prevalece sobre el tamaño.
    const TOUCH_RADIUS = 9;
    const TARGET_PX = 22;
    const NEIGHBOR_FRACTION = 0.45;
    const byId = id => document.getElementById(id);
    const svgElement = (tag, attrs) => {
        const el = document.createElementNS(NS, tag);
        Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, String(value)));
        return el;
    };

    const game = {
        root: null, board: null, problem: null, key: null, latest: null,
        nodes: new Map(), edges: [], route: [], used: new Set(), pointer: null,
        lastPoint: null, pointerType: null, pending: false, finished: false, error: '', observer: null,
        controlObserver: null, timer: null, listeners: null,
        solution: null, solutionStep: 0, solutionTimer: null,

        update(gameData) {
            const root = byId('trazo-game');
            const problem = gameData && gameData.currentProblem;
            if (!root || !problem || problem.type !== 'trazo') { this.destroy(); return; }
            if (this.root !== root) { this.destroy(); this.mount(root); }
            this.latest = gameData;
            const key = JSON.stringify([problem.id, problem.nodes, problem.edges]);
            if (this.key !== key) {
                this.cancelSilently();
                this.clearSolution();
                const newProblem = this.key === null || !this.problem || this.problem.id !== problem.id;
                this.key = key;
                // Un cambio tardío de geometría para el mismo id nunca permite
                // emitir una segunda respuesta ya enviada.
                if (newProblem) { this.pending = false; this.finished = false; }
                this.error = '';
                this.problem = this.validate(problem) ? problem : null;
                this.nodes = new Map(this.problem ? problem.nodes.map(node => [node.id, node]) : []);
                this.edges = this.problem ? problem.edges.slice() : [];
                this.draw();
            }
            byId('trazo-title').textContent = problem.name || 'Una figura, un recorrido';
            if (gameData.trazoReveal && !this.solution) this.showResult({ ...gameData.trazoReveal, restored: true });
            this.refresh();
        },

        validate(p) {
            if (typeof p.id !== 'string' || !Array.isArray(p.nodes) || !Array.isArray(p.edges) || p.nodes.length < 2 || !p.edges.length || p.edges.length >= 100) return false;
            const ids = new Set();
            for (const n of p.nodes) {
                if (!n || typeof n.id !== 'string' || ids.has(n.id) || !Number.isFinite(n.x) || !Number.isFinite(n.y) || n.x < 0 || n.x > 100 || n.y < 0 || n.y > 100) return false;
                ids.add(n.id);
            }
            const edges = new Set(), pairs = new Set();
            for (const e of p.edges) {
                if (!e || typeof e.id !== 'string' || edges.has(e.id) || !ids.has(e.a) || !ids.has(e.b) || e.a === e.b) return false;
                const pair = JSON.stringify([e.a, e.b].sort());
                if (pairs.has(pair)) return false;
                pairs.add(pair); edges.add(e.id);
            }
            return true;
        },

        mount(root) {
            this.root = root; this.board = byId('trazo-board');
            this.listeners = {
                down: e => this.down(e), move: e => this.move(e), up: e => this.up(e),
                cancel: e => this.cancel(e), lost: e => this.cancel(e), reset: () => this.reset()
            };
            this.board.addEventListener('pointerdown', this.listeners.down);
            this.board.addEventListener('pointermove', this.listeners.move);
            this.board.addEventListener('pointerup', this.listeners.up);
            this.board.addEventListener('pointercancel', this.listeners.cancel);
            this.board.addEventListener('lostpointercapture', this.listeners.lost);
            byId('trazo-reset').addEventListener('click', this.listeners.reset);
            if (typeof MutationObserver === 'function') {
                this.observer = new MutationObserver(() => { if (this.root && !this.root.isConnected) this.destroy(); });
                const mount = byId('game-mount-point');
                if (mount) this.observer.observe(mount, { childList: true, subtree: true });
                this.controlObserver = new MutationObserver(() => this.refresh());
                ['answer-input', 'verify-btn'].forEach(id => {
                    const control = byId(id);
                    if (control) this.controlObserver.observe(control, { attributes: true, attributeFilter: ['disabled'] });
                });
            }
            // canPlay puede cambiar sin mutaciones DOM (desconexión o cambio de turno).
            this.timer = window.setInterval(() => this.refresh(), 200);
        },

        allowed() {
            if (!this.root || !this.root.isConnected || !this.problem || this.pending || this.finished || (this.latest && this.latest.transitionPending)) return false;
            const bridge = window.MathBlocksTrazo;
            try { return !!(bridge && typeof bridge.canPlay === 'function' && bridge.canPlay()); }
            catch (_) { return false; }
        },

        refresh() {
            if (!this.root || !this.root.isConnected) return;
            const enabled = this.allowed();
            if (!enabled && this.pointer !== null) { this.cancelSilently(); this.draw(); }
            this.board.setAttribute('aria-disabled', String(!enabled));
            byId('trazo-reset').disabled = !enabled || this.pointer === null;
            byId('trazo-progress').textContent = `${this.used.size} de ${this.edges.length} segmentos`;
            const status = byId('trazo-status');
            status.classList.toggle('error', !!this.error && enabled);
            status.textContent = !this.problem ? 'Esta figura no está disponible.' : this.solution ? 'Solución: sigue los números en orden.' : this.finished ? (this.error || 'Figura completada.') : this.pending ? 'Comprobando el recorrido…' : !enabled ? 'Esperando el turno del jugador conectado. Los espectadores pueden ver la figura.' : this.error || (this.pointer !== null ? 'Continúa sin levantar el dedo ni repetir segmentos.' : 'Es tu turno: mantén pulsado un punto para comenzar.');
        },

        draw(preview) {
            if (!this.board) return;
            this.board.replaceChildren();
            for (const edge of this.edges) {
                const a = this.nodes.get(edge.a), b = this.nodes.get(edge.b);
                this.board.appendChild(svgElement('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'trazo-edge' + (this.used.has(edge.id) ? ' done' : '') }));
            }
            if (preview && this.route.length) {
                const node = this.nodes.get(this.route[this.route.length - 1]);
                this.board.appendChild(svgElement('line', { x1: node.x, y1: node.y, x2: preview.x, y2: preview.y, class: 'trazo-preview' }));
            }
            // La solución se dibuja solo tras un resultado terminal válido.
            if (this.solution) {
                for (let i = 1; i <= this.solutionStep; i++) {
                    const a = this.nodes.get(this.solution[i - 1]), b = this.nodes.get(this.solution[i]);
                    this.board.appendChild(svgElement('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'trazo-solution-edge' }));
                }
            }
            for (const node of this.nodes.values()) {
                const current = this.route[this.route.length - 1] === node.id;
                const visits = this.solution ? this.solution.flatMap((id, i) => id === node.id ? [i + 1] : []) : [];
                this.board.appendChild(svgElement('circle', { cx: node.x, cy: node.y, r: 3.8, class: 'trazo-node' + (visits.length ? ' solution' : current ? ' current' : this.route[0] === node.id ? ' start' : '') }));
                if (visits.length) {
                    // Las etiquetas se agrupan por nodo para que una revisita sea inequívoca.
                    const label = svgElement('text', { x: node.x, y: node.y - 5.5, class: 'trazo-node-label' });
                    const text = visits.join(', ');
                    // En nodos muy revisitados se limita el ancho; la lista conserva el detalle completo.
                    if (text.length > 7) { label.setAttribute('textLength', '15'); label.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
                    label.textContent = text;
                    this.board.appendChild(label);
                }
            }
            if (this.solution) {
                const current = this.nodes.get(this.solution[this.solutionStep]);
                this.board.appendChild(svgElement('circle', { cx: current.x, cy: current.y, r: 1.5, class: 'trazo-solution-current', 'aria-hidden': 'true' }));
            }
        },

        point(e) {
            const matrix = this.board.getScreenCTM();
            if (!matrix) return null;
            try {
                const point = this.board.createSVGPoint(); point.x = e.clientX; point.y = e.clientY;
                const transformed = point.matrixTransform(matrix.inverse());
                return Number.isFinite(transformed.x) && Number.isFinite(transformed.y) ? transformed : null;
            } catch (_) { return null; }
        },

        radius(node, pointerType) {
            let radius = MOUSE_RADIUS;
            if (pointerType === 'touch' || pointerType === 'pen') {
                // Usar el mayor eje evita ampliar demasiado un blanco con una
                // transformación no uniforme; normalmente el SVG es uniforme.
                const m = this.board.getScreenCTM();
                const scale = m && Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
                radius = Number.isFinite(scale) && scale > 0 ? Math.max(MOUSE_RADIUS, Math.min(TOUCH_RADIUS, TARGET_PX / scale)) : TOUCH_RADIUS;
            }
            for (const other of this.nodes.values()) {
                if (other.id !== node.id) radius = Math.min(radius, Math.hypot(node.x - other.x, node.y - other.y) * NEIGHBOR_FRACTION);
            }
            // Un punto puede estar cerca de un segmento que no lo toca. Evita
            // detectar ese punto cuando se recorre legítimamente dicho segmento.
            for (const edge of this.edges) {
                if (edge.a === node.id || edge.b === node.id) continue;
                const a = this.nodes.get(edge.a), b = this.nodes.get(edge.b);
                const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
                const t = length ? Math.max(0, Math.min(1, ((node.x - a.x) * dx + (node.y - a.y) * dy) / length)) : 0;
                radius = Math.min(radius, Math.hypot(node.x - a.x - t * dx, node.y - a.y - t * dy) * 0.8);
            }
            return radius;
        },

        down(e) {
            if (!this.allowed() || this.pointer !== null || e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0)) return;
            const point = this.point(e);
            if (!point) return;
            const candidates = [...this.nodes.values()].map(node => ({ node, distance: Math.hypot(point.x - node.x, point.y - node.y) })).filter(item => item.distance <= this.radius(item.node, e.pointerType)).sort((a, b) => a.distance - b.distance);
            // Dos nodos coincidentes no tienen una selección inequívoca.
            if (!candidates.length || (candidates.length > 1 && Math.abs(candidates[0].distance - candidates[1].distance) < 0.0000001)) return;
            e.preventDefault();
            this.pointer = e.pointerId;
            this.pointerType = e.pointerType;
            this.route = [candidates[0].node.id]; this.used.clear(); this.lastPoint = point; this.error = '';
            try { this.board.setPointerCapture(e.pointerId); } catch (_) { this.cancelSilently(); this.error = 'No se pudo iniciar el trazo. Inténtalo de nuevo; no cuenta como intento.'; this.draw(); this.refresh(); return; }
            this.draw(point); this.refresh();
        },

        // Primer impacto del segmento de movimiento en un círculo; ordena nodos
        // incluso cuando el navegador agrupa movimientos rápidos en un solo evento.
        hit(start, end, node, minT) {
            const dx = end.x - start.x, dy = end.y - start.y, len = dx * dx + dy * dy;
            if (!len) return null;
            const fx = start.x - node.x, fy = start.y - node.y;
            const radius = this.radius(node, this.pointerType);
            const b = 2 * (fx * dx + fy * dy), c = fx * fx + fy * fy - radius * radius;
            const disc = b * b - 4 * len * c;
            if (disc < 0) return null;
            const enter = (-b - Math.sqrt(disc)) / (2 * len), exit = (-b + Math.sqrt(disc)) / (2 * len);
            // No interpretar como un regreso estar todavía dentro del círculo
            // desde el que acaba de salir el puntero.
            if (enter < minT - 0.0000001 || exit < 0 || enter > 1) return null;
            return Math.max(enter, 0);
        },

        trace(start, end) {
            let t = 0;
            // Una iteración por arista como máximo; no se salta a nodos no conectados.
            for (let count = 0; count <= this.edges.length; count++) {
                const current = this.route[this.route.length - 1];
                const candidates = [];
                for (const edge of this.edges) {
                    const target = edge.a === current ? edge.b : edge.b === current ? edge.a : null;
                    if (target === null) continue;
                    const hit = this.hit(start, end, this.nodes.get(target), t);
                    if (hit !== null) candidates.push({ edge, target, hit });
                }
                if (!candidates.length) break;
                candidates.sort((a, b) => a.hit - b.hit);
                const chosen = candidates[0];
                if (this.used.has(chosen.edge.id)) { this.fail('repetido'); return; }
                this.used.add(chosen.edge.id); this.route.push(chosen.target);
                if (this.used.size === this.edges.length) { this.submit(); return; }
                t = chosen.hit + 0.000001;
                if (t > 1) break;
            }
        },

        move(e) {
            if (this.pointer !== e.pointerId) return;
            if (!this.allowed()) { this.cancelSilently(); this.draw(); this.refresh(); return; }
            e.preventDefault();
            const samples = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
            for (const sample of [...samples, e]) {
                const point = this.point(sample);
                if (!point || !this.lastPoint) continue;
                this.trace(this.lastPoint, point);
                if (this.pointer === null) return;
                this.lastPoint = point;
            }
            this.draw(this.lastPoint); this.refresh();
        },

        up(e) {
            if (this.pointer !== e.pointerId) return;
            this.move(e);
            if (this.pointer !== null) {
                if (this.allowed()) this.fail('incompleto');
                else { this.cancelSilently(); this.draw(); this.refresh(); }
            }
        },
        cancel(e) {
            if (this.pointer !== e.pointerId) return;
            const wasAllowed = this.allowed();
            this.cancelSilently();
            if (wasAllowed) this.error = 'El navegador interrumpió el trazo. No cuenta como intento; inténtalo de nuevo.';
            this.draw(); this.refresh();
        },
        reset() { if (this.pointer !== null && this.allowed()) this.fail('reiniciado'); },
        release() {
            const pointer = this.pointer; this.pointer = null; this.pointerType = null; this.lastPoint = null;
            if (pointer !== null && this.board) {
                try { if (this.board.hasPointerCapture(pointer)) this.board.releasePointerCapture(pointer); } catch (_) { /* captura ya liberada */ }
            }
        },
        cancelSilently() { this.release(); this.route = []; this.used.clear(); },
        fail(reason) {
            const bridge = window.MathBlocksTrazo;
            const canSend = this.allowed() && bridge && typeof bridge.fail === 'function';
            this.cancelSilently();
            this.error = reason === 'repetido' ? 'Ese segmento ya se recorrió. Inténtalo de nuevo.' : reason === 'reiniciado' ? 'Trazo reiniciado. Inténtalo de nuevo.' : 'Soltaste antes de terminar. Inténtalo de nuevo.';
            this.draw(); this.refresh();
            if (canSend) bridge.fail(reason);
        },
        submit() {
            const bridge = window.MathBlocksTrazo;
            if (!this.allowed() || !bridge || typeof bridge.submit !== 'function') { this.cancelSilently(); this.draw(); this.refresh(); return; }
            const route = this.route.slice();
            this.pending = true; this.release(); this.draw(); this.refresh();
            bridge.submit(route);
        },
        validSolution(path) {
            if (!Array.isArray(path) || path.length !== this.edges.length + 1) return false;
            const used = new Set();
            for (let i = 0; i < path.length; i++) {
                if (!this.nodes.has(path[i])) return false;
                if (i) {
                    const edge = this.edges.find(e => (e.a === path[i - 1] && e.b === path[i]) || (e.b === path[i - 1] && e.a === path[i]));
                    if (!edge || used.has(edge.id)) return false;
                    used.add(edge.id);
                }
            }
            return used.size === this.edges.length;
        },
        clearSolution() {
            if (this.solutionTimer !== null) window.clearInterval(this.solutionTimer);
            this.solutionTimer = null; this.solution = null; this.solutionStep = 0;
            const panel = byId('trazo-solution'), key = byId('trazo-solution-key');
            if (panel) panel.hidden = true;
            if (key) key.replaceChildren();
        },
        revealSolution(path, data) {
            this.clearSolution();
            this.solution = path.slice();
            const panel = byId('trazo-solution'), key = byId('trazo-solution-key');
            // Un identificador visual estable para cada punto permite leer la lista
            // completa incluso si las etiquetas de puntos cercanos se superponen.
            const names = new Map([...this.nodes.keys()].map((id, i) => [id, String.fromCharCode(65 + i % 26) + (i >= 26 ? Math.floor(i / 26) : '')]));
            for (const id of path) {
                const item = document.createElement('li');
                const node = this.nodes.get(id);
                item.textContent = `Punto ${names.get(id)} (${node.x}, ${node.y})`;
                key.appendChild(item);
            }
            panel.hidden = false;
            const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            // Reconexiones pueden llegar cerca del fin de la pausa: mostrar todo.
            if (reduce || data.restored) this.solutionStep = path.length - 1;
            else {
                const duration = Number.isFinite(data.revealMs) ? Math.max(0, data.revealMs - 4000) : 21000;
                const interval = Math.max(1, Math.min(350, Math.floor(duration / (path.length - 1))));
                this.solutionTimer = window.setInterval(() => {
                    if (!this.root || !this.root.isConnected || !this.solution) { this.clearSolution(); return; }
                    this.solutionStep++;
                    this.draw();
                    if (this.solutionStep >= this.solution.length - 1) {
                        window.clearInterval(this.solutionTimer); this.solutionTimer = null;
                    }
                }, interval);
            }
        },
        showResult(data) {
            if (!this.root || !this.root.isConnected || !data || (data.problemId != null && (!this.problem || data.problemId !== this.problem.id)) || (data.operation && data.operation !== 'trazo')) return;
            // Sin id solo se acepta la respuesta a un envío local; nunca una solución.
            if (data.problemId == null && !this.pending) return;
            if (data.isCorrect === 'skipped' || data.isCorrect === 'failed') {
                if (data.problemId == null) return;
                this.pending = false; this.finished = true; this.cancelSilently();
                if (this.validSolution(data.solution)) {
                    if (!this.solution) this.revealSolution(data.solution, data);
                } else { this.clearSolution(); this.error = 'No se pudo mostrar la solución.'; }
            } else if (data.isCorrect === true) {
                this.pending = false; this.finished = true; this.release();
            } else if (data.isCorrect === false && this.pending) {
                this.pending = false; this.cancelSilently(); this.error = 'El recorrido no fue aceptado. Inténtalo de nuevo.';
            }
            this.draw(); this.refresh();
        },
        destroy() {
            this.cancelSilently();
            this.clearSolution();
            if (this.observer) this.observer.disconnect();
            if (this.controlObserver) this.controlObserver.disconnect();
            if (this.timer !== null) window.clearInterval(this.timer);
            if (this.board && this.listeners) {
                this.board.removeEventListener('pointerdown', this.listeners.down);
                this.board.removeEventListener('pointermove', this.listeners.move);
                this.board.removeEventListener('pointerup', this.listeners.up);
                this.board.removeEventListener('pointercancel', this.listeners.cancel);
                this.board.removeEventListener('lostpointercapture', this.listeners.lost);
                const reset = this.root && this.root.querySelector('#trazo-reset');
                if (reset) reset.removeEventListener('click', this.listeners.reset);
            }
            this.root = null; this.board = null; this.problem = null; this.key = null; this.latest = null;
            this.nodes = new Map(); this.edges = []; this.route = []; this.used = new Set();
            this.pending = false; this.finished = false; this.error = ''; this.observer = null; this.controlObserver = null; this.timer = null; this.listeners = null;
        }
    };
    window.TrazoGame = game;
}());
