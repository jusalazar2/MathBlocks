'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function setup(reduced = false) {
    class Element {
        constructor(tag) { this.tagName = tag; this.children = []; this.attributes = {}; this.isConnected = true; this.hidden = false; this.textContent = ''; this.classList = { toggle() {} }; }
        setAttribute(key, value) { this.attributes[key] = String(value); }
        appendChild(child) { this.children.push(child); return child; }
        replaceChildren(...children) { this.children = children; }
        addEventListener() {} removeEventListener() {} querySelector() { return null; }
        setPointerCapture() {} hasPointerCapture() { return false; }
        getScreenCTM() { return { inverse() { return {}; } }; }
        createSVGPoint() { return { matrixTransform() { return { x: this.x, y: this.y }; } }; }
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
    return { game, problem, elements, timers };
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
