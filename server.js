const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { randomBytes } = require('crypto');

const mathGame = require('./server/games/matematicas');
const flagsGame = require('./server/games/banderas');
const capitalsGame = require('./server/games/capitales');
const lecturaGame = require('./server/games/lectura');
const trazoGame = require('./server/games/trazo');
const mapamundiGame = require('./server/games/mapamundi'); 
const piramideGame = require('./server/games/piramide');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));
const games = Object.create(null);
const operations = new Set(['suma', 'resta', 'multiplicacion', 'division', 'banderas', 'capitales', 'trazo', 'mapamundi', 'piramide', 'lectura']);
const continents = new Set(['Am\u00e9rica', 'Europa', 'Asia', '\u00c1frica', 'Ocean\u00eda']);
const MAX_PLAYERS = 20;

function generateRoomCode() {
    let code;
    do { code = randomBytes(4).toString('hex').toUpperCase(); } while (games[code]);
    return code;
}

// Names are also used as HTML and as CIRCLE_<name>_<id> protocol fields.
function validName(name) {
    return typeof name === 'string' && name.length > 0 && name.length <= 40 &&
        name === name.trim() && /^[\p{L}\p{M}\p{N} .-]+$/u.test(name) &&
        !['espectador', 'prototype', ...Object.getOwnPropertyNames(Object.prototype).map(key => key.toLowerCase())].includes(name.toLowerCase());
}
function nameKey(name) { return name.normalize('NFC').toLocaleLowerCase('es'); }
function validLimit(value) { return Number.isSafeInteger(value) && value >= 0 && value <= 10000; }
function validList(list, allowed) {
    return Array.isArray(list) && list.length > 0 && list.length <= allowed.size &&
        list.every(item => allowed.has(item)) && new Set(list).size === list.length;
}
function isCurrentPlayer(socket, game) {
    const player = game && game.players[game.currentPlayerIndex];
    return !!player && player.connected && player.socketId === socket.id && !game.transitionPending;
}
function validPyramidAction(action, game) {
    if (typeof action !== 'string' || action.length > 60 || !game.pyramidState) return false;
    const state = game.pyramidState;
    if (action === 'ROLL') return state.mode === 'NORMAL' && state.diceValue === 0 && !state.modalMsg;
    if (action === 'ROLL_6') return state.mode === 'RULE_6_ROLL' && !state.modalMsg;
    if (action === 'CLEAR_MODAL') return !!state.modalMsg;
    if (action === 'SKIP') return state.mode !== 'NORMAL' || state.diceValue > 0;
    if (state.modalMsg || state.mode === 'RULE_6_ROLL') return false;
    const match = /^CIRCLE_([^_]+)_(0|[1-9]\d?)$/.exec(action);
    if (!match || !game.players.some(p => p.name === match[1])) return false;
    const target = Object.prototype.hasOwnProperty.call(state.players, match[1]) && state.players[match[1]];
    const circle = target && target.circles[Number(match[2])];
    return !!circle && circle.id === Number(match[2]) &&
        (state.mode !== 'NORMAL' || state.diceValue > 0);
}
function validTrazoAttemptId(id) { return typeof id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(id); }
function recordTrazoAttempt(game, id) {
    if (!game.trazoAttempts) game.trazoAttempts = new Set();
    if (game.trazoAttempts.has(id) || game.trazoAttempts.size >= 1000) return false;
    game.trazoAttempts.add(id);
    return true;
}
function validAnswer(answer, game) {
    if (game.currentOperation === 'piramide') return validPyramidAction(answer, game);
    if (game.currentOperation === 'lectura') return !!answer && typeof answer === 'object' && !Array.isArray(answer) &&
        answer.problemId === game.currentProblem.id && typeof answer.answer === 'string' &&
        answer.answer.length <= 500 && !!lecturaGame.normalizeText(answer.answer);
    if (game.currentOperation === 'trazo') return !!answer && typeof answer === 'object' && answer.problemId === game.currentProblem.id && validTrazoAttemptId(answer.attemptId) && Array.isArray(answer.path) && answer.path.length <= 100 && answer.path.every(id => typeof id === 'string' && id.length <= 40);
    if (game.currentOperation === 'banderas') return typeof answer === 'string' && answer.length > 0 && answer.length <= 100;
    if (game.currentOperation === 'capitales') return typeof answer === 'string' && Array.isArray(game.currentProblem.options) && game.currentProblem.options.includes(answer);
    if (game.currentOperation === 'mapamundi') return false;
    return (typeof answer === 'string' && /^-?\d{1,10}$/.test(answer)) ||
        (typeof answer === 'number' && Number.isSafeInteger(answer));
}
// Reading requests are correlated to the problem that produced them, even if
// the room has since switched games. Never reinterpret one as another action.
function isReadingRequest(data) {
    return !!data && typeof data === 'object' && !Array.isArray(data) &&
        (Object.prototype.hasOwnProperty.call(data, 'problemId') &&
            !Object.prototype.hasOwnProperty.call(data, 'attemptId') &&
            !Object.prototype.hasOwnProperty.call(data, 'path'));
}
function rejectReading(socket, game, data) {
    const problemId = data && typeof data === 'object' && typeof data.problemId === 'string' && data.problemId.length <= 100 ? data.problemId : undefined;
    // Other games may keep their answer in currentProblem; a delayed reading
    // request must not disclose it in a rejection.
    const gameData = game.currentOperation === 'lectura' ? game : {
        currentOperation: game.currentOperation, currentPlayerIndex: game.currentPlayerIndex,
        transitionPending: !!game.transitionPending
    };
    socket.emit('answerRejected', { message: 'La respuesta ya no corresponde al turno o problema actual.',
        operation: 'lectura', problemId, gameData });
}
function scheduleNextTurn(roomCode, game, delay = 1500) {
    game.transitionPending = true;
    setTimeout(() => {
        if (games[roomCode] !== game || !game.transitionPending) return;
        game.transitionPending = false;
        advanceTurn(roomCode);
        updateProblem(roomCode, game.currentOperation);
        io.to(roomCode).emit('newProblem', game);
    }, delay);
}


// Give every player time to see the complete animated Eulerian solution.
function revealTrazoSolution(roomCode, game, outcome) {
    const solution = trazoGame.solutionFor(game.currentProblem);
    const delay = Math.max(9000, Math.min(25000, (solution?.length || 1) * 450 + 4000));
    const result = { isCorrect: outcome, operation: 'trazo', problemId: game.currentProblem.id,
        solution, players: game.players, failures: game.trazoFailures, revealMs: delay };
    game.trazoReveal = result;
    game.transitionPending = true;
    io.to(roomCode).emit('answerResult', result);
    scheduleNextTurn(roomCode, game, delay);
}

function failTrazoAttempt(roomCode, game, reason) {
    game.trazoFailures++;
    game.players[game.currentPlayerIndex].stats.trazo.mal++;
    const data = { reason, players: game.players, problemId: game.currentProblem.id, failures: game.trazoFailures, remaining: Math.max(0, 3 - game.trazoFailures) };
    io.to(roomCode).emit('trazoAttemptFailed', data);
    if (game.trazoFailures >= 3) revealTrazoSolution(roomCode, game, 'failed');
}

function advanceTurn(roomCode) {
    const game = games[roomCode];
    if (!game || game.players.length === 0) return;
    
    // Visit each connected candidate in turn; consume a pyramid penalty on the
    // player whose turn would be skipped, never on the player who just played.
    for (let attempts = 0; attempts < game.players.length * 2; attempts++) {
        game.currentPlayerIndex = (game.currentPlayerIndex + 1) % game.players.length;
        const player = game.players[game.currentPlayerIndex];
        if (!player.connected) continue;
        const state = game.currentOperation === 'piramide' && game.pyramidState && game.pyramidState.players[player.name];
        if (state && state.missedTurns > 0) { state.missedTurns--; continue; }
        return;
    }
}

function ensureActiveTurn(roomCode) {
    const game = games[roomCode];
    if (!game || game.players.length === 0) return;
    
    if (!game.players[game.currentPlayerIndex].connected) {
        let found = false;
        for (let i = 0; i < game.players.length; i++) {
            if (game.players[i].connected) {
                game.currentPlayerIndex = i;
                found = true;
                break;
            }
        }
    }
}

function updateProblem(roomCode, operation) {
    const game = games[roomCode];
    if (!game) return;
    
    game.currentOperation = operation;
    game.trazoAttempts = undefined;
    game.trazoFailures = 0;
    game.trazoReveal = undefined;

    if (operation === 'piramide') {
        ensureActiveTurn(roomCode);
        game.currentProblem = piramideGame.generateProblem(game); 
    } else if (operation === 'banderas') {
        game.currentProblem = flagsGame.generateProblem(game);
    } else if (operation === 'capitales') {
        game.currentProblem = capitalsGame.generateProblem(game);
    } else if (operation === 'lectura') {
        game.currentProblem = lecturaGame.generateProblem(game);
    } else if (operation === 'trazo') {
        game.currentProblem = trazoGame.generateProblem(game);
    } else if (operation === 'mapamundi') {
        game.currentProblem = mapamundiGame.generateProblem(game); 
    } else {
        game.currentProblem = mathGame.generateProblem(game, operation);
    }
}

io.on('connection', (socket) => {
    socket.on('createGame', (data) => {
        if (socket.roomId || !data || typeof data !== 'object' || !Array.isArray(data.players) ||
            data.players.length < 1 || data.players.length > MAX_PLAYERS ||
            !data.players.every(p => p && validName(p.name)) ||
            new Set(data.players.map(p => nameKey(p.name))).size !== data.players.length ||
            !validLimit(data.maxSuma) || !validLimit(data.maxResta)) {
            socket.emit('errorMsg', 'Datos de partida invalidos: revisa nombres unicos y limites.');
            return;
        }
        const roomCode = generateRoomCode();
        games[roomCode] = {
            hostSocketId: socket.id,
            players: data.players.map(p => ({ 
                name: p.name, connected: false, socketId: null,
                stats: { suma: {bien:0, mal:0}, resta: {bien:0, mal:0}, multiplicacion: {bien:0, mal:0}, division: {bien:0, mal:0}, banderas: {bien:0, mal:0}, capitales: {bien:0, mal:0}, trazo: {bien:0, mal:0}, piramide: {bien:0, mal:0}, lectura: {bien:0, mal:0} }
            })),
            maxSuma: data.maxSuma, maxResta: data.maxResta,
            tablesMultiplicacion: [1,2,3,4,5,6,7,8,9,10], tablesDivision: [1,2,3,4,5,6,7,8,9,10],       
            continents: ['América', 'Europa', 'Asia', 'África', 'Oceanía'], 
            mapMode: 'mapa', mapLang: 'es-ES', trazoDifficulty: 'facil', lecturaLevel: 'silabas',
            currentPlayerIndex: 0, currentOperation: 'suma', currentProblem: {}, pyramidState: null
        };
        socket.join(roomCode); socket.roomId = roomCode;
        updateProblem(roomCode, 'suma');
        socket.emit('roomFound', { roomCode, gameData: games[roomCode], isHost: true });
    });

    socket.on('joinGame', (roomCode) => {
        if (socket.roomId || typeof roomCode !== 'string' || !/^[a-zA-Z0-9]{8}$/.test(roomCode)) {
            socket.emit('errorMsg', 'Codigo de sala invalido.');
            return;
        }
        roomCode = roomCode.toUpperCase();
        if (games[roomCode]) {
            socket.join(roomCode); socket.roomId = roomCode;
            socket.emit('roomFound', { roomCode, gameData: games[roomCode], isHost: false });
        } else { 
            socket.emit('errorMsg', 'Código no encontrado.'); 
        }
    });

    socket.on('claimIdentity', (playerName) => {
        const roomCode = socket.roomId;
        const game = games[roomCode];
        if (game && typeof playerName === 'string' && !game.players.some(p => p.socketId === socket.id)) {
            const player = game.players.find(p => p.name === playerName);
            if (player && !player.connected) {
                player.connected = true; player.socketId = socket.id;
                
                const activePlayers = game.players.filter(p => p.connected);
                if (activePlayers.length === 1 && !game.transitionPending) {
                    game.currentPlayerIndex = game.players.indexOf(player);
                    if (game.currentOperation === 'piramide') {
                        updateProblem(roomCode, 'piramide');
                    }
                }
                io.to(roomCode).emit('syncState', { roomCode, gameData: game });
                return;
            }
        }
        socket.emit('identityRejected', { message: 'No se pudo seleccionar ese jugador.', gameData: game || null });
    });

    socket.on('addPlayer', (newPlayerName) => {
        const roomCode = socket.roomId;
        const game = games[roomCode];
        if (game && game.hostSocketId === socket.id) {
            if (game.transitionPending || (game.currentOperation === 'piramide' && game.pyramidState.mode !== 'NORMAL') || !validName(newPlayerName) || game.players.length >= MAX_PLAYERS ||
                game.players.some(p => nameKey(p.name) === nameKey(newPlayerName))) {
                socket.emit('errorMsg', 'Nombre invalido, repetido o partida en transicion.');
                return;
            }
            game.players.push({
                name: newPlayerName, connected: false, socketId: null,
                stats: { suma: {bien:0, mal:0}, resta: {bien:0, mal:0}, multiplicacion: {bien:0, mal:0}, division: {bien:0, mal:0}, banderas: {bien:0, mal:0}, capitales: {bien:0, mal:0}, trazo: {bien:0, mal:0}, piramide: {bien:0, mal:0}, lectura: {bien:0, mal:0} }
            });
            if (game.pyramidState) {
                game.pyramidState.players[newPlayerName] = {
                    missedTurns: 0,
                    score: 0,
                    circles: Array.from({ length: 15 }, (_, id) => ({ id, val: Math.floor(Math.random() * 6) + 1, active: true }))
                };
                game.pyramidState.players[newPlayerName].score = game.pyramidState.players[newPlayerName].circles.reduce((sum, circle) => sum + circle.val, 0);
            }
            io.to(roomCode).emit('syncState', { roomCode, gameData: game });
        }
    });

    socket.on('changeOperation', (operation) => {
        const roomCode = socket.roomId;
        const game = games[roomCode];
        if (!isCurrentPlayer(socket, game) || !operations.has(operation)) return;
        updateProblem(roomCode, operation);
        io.to(roomCode).emit('newProblem', game);
    });

    socket.on('checkAnswer', (userAnswer) => {
        const roomCode = socket.roomId;
        if (!roomCode || !games[roomCode]) return;
        const game = games[roomCode];
        if (game.currentOperation !== 'lectura' && isReadingRequest(userAnswer)) {
            rejectReading(socket, game, userAnswer);
            return;
        }
        if (game.currentOperation === 'lectura' && (!isCurrentPlayer(socket, game) || !validAnswer(userAnswer, game))) {
            rejectReading(socket, game, userAnswer);
            return;
        }
        if (!isCurrentPlayer(socket, game)) return;
        if (!validAnswer(userAnswer, game)) {
            socket.emit('answerRejected', { message: 'Respuesta inválida. Revisa el formato e inténtalo de nuevo.', gameData: game });
            return;
        }
        if (game.currentOperation === 'trazo' && !recordTrazoAttempt(game, userAnswer.attemptId)) return;
        const playerInTurnName = game.players[game.currentPlayerIndex].name;
        let isCorrect = false;

        if (game.currentOperation === 'banderas') {
            isCorrect = flagsGame.checkAnswer(userAnswer, game.currentProblem.answer);
        } else if (game.currentOperation === 'capitales') {
            isCorrect = capitalsGame.checkAnswer(userAnswer, game.currentProblem.answer);
        } else if (game.currentOperation === 'lectura') {
            isCorrect = lecturaGame.checkAnswer(userAnswer.answer, game.currentProblem);
        } else if (game.currentOperation === 'trazo') {
            isCorrect = trazoGame.checkAnswer(userAnswer.path, game.currentProblem);
        } else if (game.currentOperation === 'piramide') { 
            isCorrect = piramideGame.checkAnswer(userAnswer, game.currentProblem.answer, game, playerInTurnName);
            
            // 🌟 NUEVO: Manejo del Game Over de la Pirámide
            if (typeof isCorrect === 'string' && isCorrect.startsWith('GAME_OVER_')) {
                const winnerName = isCorrect.slice('GAME_OVER_'.length);
                
                // Preparar las estadísticas para que el podio funcione
                // El ganador tendrá los puntos máximos (o 0 puntaje restante), los demás se ordenan por su score actual
                game.players.forEach(p => {
                    const pState = game.pyramidState.players[p.name];
                    // Para que el podio los ordene correctamente (el que tiene más puntos en 'bien' gana),
                    // Invertimos el puntaje: si le quedan 0 puntos, tiene 100 "bien". 
                    // Si le quedan 40 puntos, tiene 100 - 40 = 60 "bien".
                    let scoreInverted = 100 - (pState ? pState.score : 100); 
                    if (p.name === winnerName) scoreInverted = 1000; // Garantizar que el ganador sea el primero
                    
                    p.stats.piramide = { bien: scoreInverted, mal: 0 }; 
                });

                io.to(roomCode).emit('gameEnded', { players: game.players });
                delete games[roomCode];
                return;
            }

            if (isCorrect === 'ROLL') {
                io.to(roomCode).emit('newProblem', game);
                return; 
            }
        } else {
            isCorrect = mathGame.checkAnswer(userAnswer, game.currentProblem.answer);
        }
        
        // A recognition mismatch is feedback, not a recorded failure; retry or skip.
        if (game.currentOperation === 'lectura') {
            if (isCorrect) game.players[game.currentPlayerIndex].stats.lectura.bien++;
            io.to(roomCode).emit('answerResult', { isCorrect, operation: 'lectura',
                problemId: game.currentProblem.id, correctAnswer: game.currentProblem.phrase, players: game.players });
            if (isCorrect) scheduleNextTurn(roomCode, game);
            return;
        }

        if (isCorrect && game.players.length > 0) {
            if (game.currentOperation !== 'mapamundi' && game.currentOperation !== 'piramide') {
                game.players[game.currentPlayerIndex].stats[game.currentOperation].bien++;
            }
            io.to(roomCode).emit('answerResult', { isCorrect: true, correctAnswer: game.currentProblem.answer, countryName: game.currentOperation === 'capitales' ? game.currentProblem.countryName : undefined, problemId: game.currentOperation === 'trazo' ? game.currentProblem.id : undefined, operation: game.currentOperation, players: game.players });
            
            scheduleNextTurn(roomCode, game);

        } else if (!isCorrect && game.players.length > 0) {
            if (game.currentOperation === 'trazo') {
                failTrazoAttempt(roomCode, game, 'recorrido');
                return;
            }
            if (game.currentOperation !== 'mapamundi' && game.currentOperation !== 'piramide') {
                game.players[game.currentPlayerIndex].stats[game.currentOperation].mal++;
            }
            io.to(roomCode).emit('answerResult', { isCorrect: false, correctAnswer: game.currentProblem.answer, countryName: game.currentOperation === 'capitales' ? game.currentProblem.countryName : undefined, problemId: game.currentOperation === 'trazo' ? game.currentProblem.id : undefined, operation: game.currentOperation, players: game.players });
        }
    });

    // El fallo de un gesto incompleto se registra sin revelar ni cambiar la figura.
    socket.on('trazoFail', (data) => {
        const game = games[socket.roomId];
        if (!isCurrentPlayer(socket, game) || game.currentOperation !== 'trazo' || !data || data.problemId !== game.currentProblem.id) return;
        if (!['incompleto', 'repetido', 'reiniciado'].includes(data.reason) || !validTrazoAttemptId(data.attemptId) || !recordTrazoAttempt(game, data.attemptId)) return;
        failTrazoAttempt(socket.roomId, game, data.reason);
    });

    socket.on('idkAnswer', (data) => {
        const roomCode = socket.roomId;
        if (!roomCode || !games[roomCode]) return;
        const game = games[roomCode];
        if (game.currentOperation !== 'lectura' && isReadingRequest(data)) {
            rejectReading(socket, game, data);
            return;
        }
        if (game.currentOperation === 'lectura' && (!isCurrentPlayer(socket, game) ||
            !data || typeof data !== 'object' || Array.isArray(data) || data.problemId !== game.currentProblem.id)) {
            rejectReading(socket, game, data);
            return;
        }
        if (!isCurrentPlayer(socket, game) || game.currentOperation === 'mapamundi') return;
        if (game.currentOperation === 'trazo') {
            revealTrazoSolution(roomCode, game, 'skipped');
            return;
        }
        io.to(roomCode).emit('answerResult', { isCorrect: 'skipped', correctAnswer: game.currentOperation === 'lectura' ? game.currentProblem.phrase : game.currentProblem.answer, problemId: game.currentOperation === 'lectura' ? game.currentProblem.id : undefined, countryName: game.currentOperation === 'capitales' ? game.currentProblem.countryName : undefined, operation: game.currentOperation, players: game.players });
        scheduleNextTurn(roomCode, game);
    });

    socket.on('endGame', (roomCode) => {
        if (typeof roomCode !== 'string' || roomCode !== socket.roomId) return;
        const game = games[roomCode];
        if (game && game.hostSocketId === socket.id) {
            io.to(roomCode).emit('gameEnded', { players: game.players });
            delete games[roomCode]; 
        }
    });

    socket.on('disconnect', () => {
        for (const roomCode in games) {
            const game = games[roomCode];
            if (game.hostSocketId === socket.id) {
                io.to(roomCode).emit('gameEnded', { players: game.players }); 
                delete games[roomCode]; 
                break; 
            }
            const player = game.players.find(p => p.socketId === socket.id);
            if (player) {
                player.connected = false; player.socketId = null;
                if (game.players[game.currentPlayerIndex] === player && !game.transitionPending) {
                    advanceTurn(roomCode); updateProblem(roomCode, game.currentOperation); io.to(roomCode).emit('newProblem', game);
                }
                io.to(roomCode).emit('syncState', { roomCode, gameData: game });
            }
        }
    });

    socket.on('updateConfig', (data) => {
        const roomCode = socket.roomId;
        if (roomCode && games[roomCode] && games[roomCode].hostSocketId === socket.id) {
            const game = games[roomCode];
            if (!data || typeof data !== 'object' || game.transitionPending) return;
            const tables = new Set([1,2,3,4,5,6,7,8,9,10]);
            const valid = ((data.operation === 'suma' || data.operation === 'resta') && validLimit(data.limit)) ||
                ((data.operation === 'multiplicacion' || data.operation === 'division') && validList(data.tables, tables)) ||
                (['banderas', 'capitales'].includes(data.operation) && validList(data.continents, continents)) ||
                (data.operation === 'mapamundi' && ['mapa', 'tablon'].includes(data.mapMode) && ['es-ES', 'en-US'].includes(data.mapLang)) ||
                (data.operation === 'trazo' && ['facil', 'medio', 'dificil'].includes(data.difficulty)) ||
                (data.operation === 'lectura' && lecturaGame.LEVELS.includes(data.level));
            if (!valid) { socket.emit('errorMsg', 'Configuracion invalida.'); return; }
            if (data.operation === 'suma') game.maxSuma = data.limit;
            if (data.operation === 'resta') game.maxResta = data.limit;                
            if (data.operation === 'multiplicacion') game.tablesMultiplicacion = data.tables;
            if (data.operation === 'division') game.tablesDivision = data.tables;          
            if (data.operation === 'banderas' || data.operation === 'capitales') game.continents = data.continents;
            if (data.operation === 'mapamundi') { game.mapMode = data.mapMode; game.mapLang = data.mapLang; }
            if (data.operation === 'trazo') game.trazoDifficulty = data.difficulty;
            if (data.operation === 'lectura') game.lecturaLevel = data.level;
            if (game.currentOperation === data.operation) {
                updateProblem(roomCode, game.currentOperation);
                io.to(roomCode).emit('newProblem', game);
            } else {
                io.to(roomCode).emit('syncState', { roomCode, gameData: game });
            }
        }
    });

    socket.on('releaseIdentity', () => {
        const roomCode = socket.roomId;
        const game = games[roomCode];
        if (game) {
            const player = game.players.find(p => p.socketId === socket.id);
            if (player) {
                player.connected = false; player.socketId = null;
                if (game.players[game.currentPlayerIndex] === player && !game.transitionPending) {
                    advanceTurn(roomCode); updateProblem(roomCode, game.currentOperation); io.to(roomCode).emit('newProblem', game);
                } else {
                    io.to(roomCode).emit('syncState', { roomCode, gameData: game });
                }
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => { console.log(`🚀 Servidor corriendo en el puerto ${PORT}`); });