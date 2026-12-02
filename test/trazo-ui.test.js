'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function setup(reduced = false) {
    class Element {
        constructor(tag) { this.tagName = tag; this.children = []; this.attributes = {}; this.isConnected = true; this.hidden = false; this.textContent = ''; this.classList = { toggle() {} }; this.handlers = {}; this.captured = new Set(); this.scale = 1; }
        setAttribute(key, value) { this.attributes[key] = String(value); }
        appendChild(child) { this.children.push(child); return child; }
        replaceChildren(...children) { this.children = children; }
        addEventListener(type, handler) { this.handlers[type] = handler; } removeEventListener(type) { delete this.handlers[type]; } querySelector() { return null; }
        dispatch(type, event) { if (this.handlers[type]) this.handlers[type](event); }
        setPointerCapture(id) { if (this.captureThrows) throw Error('capture'); this.captured.add(id); }
        hasPointerCapture(id) { return this.captured.has(id); }
        releasePointerCapture(id) { this.captured.delete(id); this.dispatch('lostpointercapture', { pointerId:id }); }
        getScreenCTM() { const s = this.scale; return { a:s, b:0, c:0, d:s, inverse() { return { scale:s }; } }; }
        createSVGPoint() { return { matrixTransform(m) { return { x: this.x / m.scale, y: this.y / m.scale }; } }; }
    }
    const ids = ['trazo-game','trazo-board','trazo-title','trazo-status','trazo-progress','trazo-reset','trazo-solution','trazo-solution-key'];
    const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
    const timers = new Map(); let timerId = 0;
    const window = { MathBlocksTrazo: { canPlay: () => true }, matchMedia: () => ({ matches: reduced }),
        setInterval(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; }, clearInterval(id) { timers.delete(id); } };
    const document = { getElementById: id => elements[id] || null, createElementNS: (_, tag) => new Element(tag), createElement: tag => new Element(tag) };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/games/trazo/trazo.js'), 'utf8'), { window, document, console });
    const problem = { type:'trazo', id:'p1', nodes:[{id:'a',x:10,y:10},{id:'b',x:90,y:10},{id:'c',x:50,y:90}], edges:[{id:'ab',a:'a',b:'b'},{id:'bc',a:'b',b:'c'},{id:'ca',a:'c',b:'a'}] };
    const game = window.TrazoGame;
    game.update({currentProblem: problem});
    return { game, problem, elements, timers, window };
}
const find = (board, cls) => board.children.filter(child => (child.attributes.class || '').split(' ').includes(cls));
const path1 = ['a','b','c','a'];

test('game starts from any node without numbers or a revealed solution', () => {
    for (const [x,y,id] of [[10,10,'a'],[90,10,'b'],[50,90,'c']]) {
        const {game,elements} = setup();
        assert.equal(find(elements['trazo-board'], 'trazo-node-label').length, 0);
        assert.equal(elements['trazo-solution'].hidden, true);
        game.down({clientX:x,clientY:y,pointerId:1,pointerType:'mouse',button:0,preventDefault(){}});
        assert.equal(game.route[0], id);
        assert.equal(find(elements['trazo-board'], 'trazo-node-label').length, 0);
        game.destroy();
    }
});

test('terminal reveal draws steps sequentially and groups revisits', () => {
    const {game,elements,timers} = setup();
    game.showResult({operation:'trazo',problemId:'p1',isCorrect:'failed',solution:path1,revealMs:9000});
    assert.equal(game.finished, true);
    assert.equal(elements['trazo-solution'].hidden, false);
    assert.equal(find(elements['trazo-board'], 'trazo-solution-edge').length, 0);
    assert.deepEqual(find(elements['trazo-board'], 'trazo-node-label').map(n=>n.textContent), ['1, 4','2','3']);
    assert.deepEqual(elements['trazo-solution-key'].children.map(n=>n.textContent), ['Punto A (10, 10)','Punto B (90, 10)','Punto C (50, 90)','Punto A (10, 10)']);
    const timer = [...timers.values()].find(t=>t.ms !== 200);
    assert.ok(timer.ms <= 450);
    timer.fn(); assert.equal(find(elements['trazo-board'], 'trazo-solution-edge').length, 1);
    timer.fn(); timer.fn(); assert.equal(find(elements['trazo-board'], 'trazo-solution-edge').length, 3);
    assert.equal(game.solutionTimer, null);
    game.destroy();
});

test('reduced motion and restored reveal show full path immediately', () => {
    for (const restored of [false,true]) {
        const {game,elements,problem} = setup(!restored);
        const data = {problemId:'p1',isCorrect:'skipped',solution:path1};
        if (restored) game.update({currentProblem:problem,transitionPending:true,trazoReveal:data});
        else game.showResult(data);
        assert.equal(find(elements['trazo-board'], 'trazo-solution-edge').length, 3);
        assert.equal(game.solutionTimer, null);
        game.destroy();
    }
});

test('rejects stale or malformed solutions and clears state on new problem', () => {
    const {game,elements,problem,timers} = setup();
    game.showResult({problemId:'old',isCorrect:'failed',solution:path1});
    assert.equal(game.finished, false);
    game.showResult({problemId:'p1',isCorrect:'skipped',solution:['a','b','a','c']});
    assert.equal(game.finished, true); assert.equal(game.solution, null);
    assert.match(elements['trazo-status'].textContent, /No se pudo mostrar/);
    game.update({currentProblem:{...problem,id:'p2'}});
    assert.equal(game.finished, false);
    game.showResult({problemId:'p2',isCorrect:'skipped',solution:path1});
    const timerId = game.solutionTimer;
    assert.ok(timers.has(timerId));
    game.update({currentProblem:{...problem,id:'p3'}});
    assert.equal(timers.has(timerId), false);
    assert.equal(elements['trazo-solution'].hidden, true);
    assert.equal(find(elements['trazo-board'], 'trazo-node-label').length, 0);
    game.destroy();
});

test('correct and nonterminal results never reveal a supplied solution', () => {
    for (const outcome of [true,false]) {
        const {game,elements} = setup();
        game.showResult({problemId:'p1',isCorrect:outcome,solution:path1});
        assert.equal(game.solution, null);
        assert.equal(elements['trazo-solution'].hidden, true);
        game.destroy();
    }
});

function pointer(x, y, options = {}) {
    return { clientX:x, clientY:y, pointerId:1, pointerType:'touch', button:0, isPrimary:true,
        prevented:false, preventDefault() { this.prevented = true; }, ...options };
}
function calls(window) {
    const failures = [], submissions = [];
    window.MathBlocksTrazo.fail = reason => failures.push(reason);
    window.MathBlocksTrazo.submit = route => submissions.push(Array.from(route));
    return { failures, submissions };
}
function geometry(game, nodes, edges) {
    game.update({currentProblem:{type:'trazo',id:'custom',nodes,edges}});
}

test('touch and pen gain a bounded target, while mouse retains its original radius', () => {
    for (const type of ['touch','pen','mouse']) {
        const {game,elements} = setup(), board = elements['trazo-board'];
        const e = pointer(17,10,{pointerType:type});
        board.dispatch('pointerdown',e);
        assert.equal(game.pointer, type === 'mouse' ? null : 1);
        assert.equal(e.prevented, type !== 'mouse');
        assert.equal(board.hasPointerCapture(1), type !== 'mouse');
        game.destroy();
    }
    const {game,elements} = setup(), board = elements['trazo-board'];
    board.scale = 4;
    assert.equal(game.radius(game.nodes.get('a'), 'touch'), 5.5);
    const tooFar = pointer(40 + 6*4,40);
    board.dispatch('pointerdown',tooFar);
    assert.equal(game.pointer,null);
    board.scale = 2;
    assert.equal(game.radius(game.nodes.get('a'), 'touch'), 9);
    game.destroy();
});

test('close and even coincident points do not acquire overlapping targets', () => {
    const {game,elements} = setup(), board = elements['trazo-board'];
    const nodes = [{id:'a',x:10,y:10},{id:'b',x:20,y:10},{id:'c',x:60,y:10}];
    const edges = [{id:'ab',a:'a',b:'b'},{id:'bc',a:'b',b:'c'}];
    geometry(game,nodes,edges);
    assert.equal(game.radius(nodes[0],'touch'),4.5);
    for (const [x,expected] of [[14.4,'a'],[15,null],[15.6,'b']]) {
        board.dispatch('pointerdown',pointer(x,10));
        assert.equal(game.route[0] || null,expected);
        game.cancelSilently();
    }
    geometry(game,[nodes[0],{...nodes[1],x:10},nodes[2]],edges);
    assert.equal(game.radius(game.nodes.get('a'),'touch'),0);
    // Exact coincidence has no unambiguous start target.
    board.dispatch('pointerdown',pointer(10,10));
    assert.equal(game.pointer,null);
    game.destroy();
});

test('only the active primary pointer can start or control a trace', () => {
    const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
    for (const event of [pointer(10,10,{isPrimary:false}),pointer(10,10,{pointerType:'mouse',button:2}),pointer(40,40)]) {
        board.dispatch('pointerdown',event);
        assert.equal(game.pointer,null); assert.equal(event.prevented,false);
    }
    board.dispatch('pointerdown',pointer(10,10));
    board.dispatch('pointerdown',pointer(90,10,{pointerId:2}));
    board.dispatch('pointermove',pointer(90,10,{pointerId:2}));
    board.dispatch('pointerup',pointer(90,10,{pointerId:2}));
    board.dispatch('pointercancel',pointer(90,10,{pointerId:2}));
    assert.equal(game.pointer,1); assert.deepEqual(Array.from(game.route),['a']);
    assert.deepEqual(result.failures,[]); assert.deepEqual(result.submissions,[]);
    game.destroy();
});

test('fast, coalesced and final pointerup samples visit connected nodes in order', () => {
    const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
    geometry(game,[{id:'a',x:10,y:10},{id:'b',x:40,y:10},{id:'c',x:70,y:10},{id:'d',x:90,y:10}],
        [{id:'ab',a:'a',b:'b'},{id:'bc',a:'b',b:'c'},{id:'cd',a:'c',b:'d'}]);
    board.dispatch('pointerdown',pointer(10,10));
    board.dispatch('pointermove',pointer(69,10,{getCoalescedEvents:()=>[pointer(20,10),pointer(50,10)]}));
    assert.deepEqual(Array.from(game.route),['a','b','c']);
    board.dispatch('pointerup',pointer(90,10));
    assert.deepEqual(result.submissions,[['a','b','c','d']]);
    assert.deepEqual(result.failures,[]); assert.equal(game.pending,true); assert.equal(board.hasPointerCapture(1),false);
    game.destroy();
});

test('expanded targets cannot skip an unconnected node or an edge', () => {
    const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
    geometry(game,[{id:'a',x:10,y:10},{id:'b',x:40,y:10},{id:'c',x:70,y:10},{id:'d',x:90,y:10}],
        [{id:'ab',a:'a',b:'b'},{id:'bd',a:'b',b:'d'},{id:'dc',a:'d',b:'c'}]);
    board.dispatch('pointerdown',pointer(10,10));
    board.dispatch('pointermove',pointer(70,10));
    assert.deepEqual(Array.from(game.route),['a','b']);
    board.dispatch('pointerup',pointer(70,10));
    assert.deepEqual(result.failures,['incompleto']); assert.deepEqual(result.submissions,[]);
    game.destroy();
});

test('slow movement does not repeat a node until the pointer leaves and returns', () => {
    const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
    board.dispatch('pointerdown',pointer(10,10));
    for (const x of [15,20,40,70,82,84,86,88,90,89]) board.dispatch('pointermove',pointer(x,10));
    assert.deepEqual(Array.from(game.route),['a','b']);
    assert.deepEqual(result.failures,[]);
    board.dispatch('pointermove',pointer(70,10));
    board.dispatch('pointermove',pointer(10,10));
    assert.deepEqual(result.failures,['repetido']);
    game.destroy();
});

test('touch and mouse can trace valid complete routes across every fixed figure', () => {
    const engine = require('../server/games/trazo');
    // Compatibilidad con el catálogo extendido y con la rama original.
    const figures = engine.FIGURAS_PREDEFINIDAS || ['facil','medio','dificil'].flatMap(level =>
        Array.from({length:20}, (_, seed) => engine.generateProcedural(level,seed)));
    assert.ok(Array.isArray(figures) && figures.length > 0);
    for (const figure of figures) for (const type of ['touch','mouse']) {
        const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
        geometry(game,figure.nodes,figure.edges);
        const path = engine.solutionFor(figure);
        // El generador excluye figuras sin solución; se prueban las jugables.
        if (!path) { game.destroy(); continue; }
        const node = id => figure.nodes.find(n => n.id === id);
        const first = node(path[0]);
        board.dispatch('pointerdown',pointer(first.x,first.y,{pointerType:type}));
        for (let i = 1; i < path.length; i++) {
            const a = node(path[i-1]), b = node(path[i]);
            for (let step = 1; step <= 10; step++) {
                board.dispatch('pointermove',pointer(a.x+(b.x-a.x)*step/10,a.y+(b.y-a.y)*step/10,{pointerType:type}));
                assert.deepEqual(result.failures,[],`${figure.id} ${type}: edge ${path[i-1]}-${path[i]} step ${step}`);
            }
        }
        assert.deepEqual(result.failures,[],`${figure.id} ${type}: unexpected failure`);
        assert.equal(result.submissions.length,1,`${figure.id} ${type}: incomplete`);
        assert.equal(engine.checkAnswer(result.submissions[0],figure),true,`${figure.id} ${type}: invalid route`);
        game.destroy();
    }
});

test('captured pointer keeps receiving moves outside the board and releases cleanly', () => {
    const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
    board.dispatch('pointerdown',pointer(10,10));
    assert.equal(board.hasPointerCapture(1),true);
    board.dispatch('pointermove',pointer(-30,-30));
    assert.equal(game.pointer,1); assert.deepEqual(Array.from(game.route),['a']);
    board.dispatch('pointerup',pointer(-30,-30));
    assert.equal(board.hasPointerCapture(1),false);
    assert.deepEqual(result.failures,['incompleto']);
    assert.deepEqual(result.submissions,[]);
    game.destroy();
});

test('repeated edges fail, incomplete pointerup counts, cancellation never counts', () => {
    for (const mode of ['repeat','incomplete','pointercancel','lostpointercapture']) {
        const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
        board.dispatch('pointerdown',pointer(10,10));
        board.dispatch('pointermove',pointer(90,10));
        if (mode === 'repeat') board.dispatch('pointermove',pointer(10,10));
        else board.dispatch(mode === 'incomplete' ? 'pointerup' : mode,pointer(90,10));
        assert.deepEqual(result.failures, mode === 'repeat' ? ['repetido'] : mode === 'incomplete' ? ['incompleto'] : []);
        assert.equal(game.pointer,null); assert.equal(game.route.length,0); assert.equal(game.used.size,0);
        assert.equal(board.hasPointerCapture(1),false); assert.deepEqual(result.submissions,[]);
        if (mode.startsWith('pointerc') || mode.startsWith('lost')) assert.match(elements['trazo-status'].textContent,/interrumpió.*No cuenta como intento/);
        board.dispatch('lostpointercapture',pointer(90,10));
        assert.equal(result.failures.length, mode === 'repeat' || mode === 'incomplete' ? 1 : 0);
        game.destroy();
    }
});

test('capture failure and permission loss cancel without a recorded attempt', () => {
    const {game,elements,window} = setup(), board = elements['trazo-board'], result = calls(window);
    board.captureThrows = true;
    board.dispatch('pointerdown',pointer(10,10));
    assert.equal(game.pointer,null); assert.match(elements['trazo-status'].textContent,/no cuenta como intento/i);
    assert.deepEqual(result.failures,[]);
    board.captureThrows = false;
    board.dispatch('pointerdown',pointer(10,10));
    window.MathBlocksTrazo.canPlay = () => false;
    game.refresh();
    assert.equal(game.pointer,null); assert.equal(board.hasPointerCapture(1),false);
    assert.deepEqual(result.failures,[]); assert.deepEqual(result.submissions,[]);
    game.destroy();
});

test('touch-action is scoped to the drawing surface, not its wrapper or page controls', () => {
    const css = fs.readFileSync(path.join(__dirname,'../public/games/trazo/style.css'),'utf8');
    const html = fs.readFileSync(path.join(__dirname,'../public/games/trazo/index.html'),'utf8');
    const declarations = [...css.matchAll(/([^{}]+)\{([^{}]*touch-action\s*:[^{}]+)\}/g)];
    assert.equal(declarations.length,2);
    assert.equal(declarations[0][1].trim(),'.trazo-board');
    assert.match(declarations[0][2],/touch-action\s*:\s*none/);
    assert.equal(declarations[1][1].trim(),'.trazo-board[aria-disabled="true"]');
    assert.match(declarations[1][2],/touch-action\s*:\s*auto/);
    assert.match(html,/desliza fuera del tablero/i);
});
