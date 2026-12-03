const socket = io();

// Los nombres proceden de otros dispositivos: nunca insertarlos como HTML sin escapar.
function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

// Elementos DOM Básicos
const appWrapper = document.getElementById('app-wrapper');
const sidebar = document.getElementById('sidebar');
const gameControlsArea = document.getElementById('game-controls-area');
const playerListEl = document.getElementById('player-list');
const hostControls = document.getElementById('host-controls');
const identityDisplay = document.getElementById('identity-display');
const myNameText = document.getElementById('my-name-text');

// Modales GLOBALES
const welcomeModal = document.getElementById('welcome-modal');
const joinModal = document.getElementById('join-modal');
const setupModal = document.getElementById('setup-modal');
const identityModal = document.getElementById('identity-modal');
const statsModal = document.getElementById('stats-modal');

// Elementos Globales (HUD)
const answerInput = document.getElementById('answer-input');
const verifyBtn = document.getElementById('verify-btn');
const feedbackMessage = document.getElementById('feedback-message');
const currentPlayerDisplay = document.getElementById('current-player');
const idkBtn = document.getElementById('idk-btn');
const questionTitle = document.getElementById('question-title');
const voiceController = window.MathBlocksVoice.createVoiceController({
    button: document.getElementById('voice-answer-btn'), input: answerInput,
    status: document.getElementById('voice-status'), window
});

// Variables Locales
let myIdentity = null; 
let isHost = false;
let localPlayers = [];
let roomCode = null;
let pendingIdentity = null;
let reconnectIdentity = null;
let awaitingRejoin = false;
let latestGameData = null;
let uiRevision = 0;
let trazoSubmissionPending = false;
let lecturaSubmissionPending = false;
let trazoAttemptCounter = 0;
const trazoAttemptPrefix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function disableAnswerControls() {
    answerInput.disabled = true; verifyBtn.disabled = true; idkBtn.disabled = true;
    voiceController.sync();
}

function canAnswer(gameData) {
    const player = gameData && gameData.players[gameData.currentPlayerIndex];
    return !!(socket.connected && myIdentity && myIdentity !== 'Espectador' && player &&
        player.name === myIdentity && player.connected && player.socketId === socket.id && !gameData.transitionPending);
}

function newTrazoAttemptId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return `${trazoAttemptPrefix}-${++trazoAttemptCounter}`;
}

// El módulo solo captura gestos; el orquestador comprueba turno y conexión.
window.MathBlocksTrazo = {
    canPlay() {
        return !trazoSubmissionPending && latestGameData?.currentOperation === 'trazo' &&
            latestGameData.currentProblem?.type === 'trazo' && canAnswer(latestGameData);
    },
    submit(path) {
        if (!this.canPlay() || !Array.isArray(path)) return;
        const problemId = latestGameData.currentProblem.id;
        trazoSubmissionPending = true;
        disableAnswerControls();
        socket.emit('checkAnswer', { problemId, attemptId: newTrazoAttemptId(), path });
    },
    fail(reason) {
        if (!this.canPlay() || !['incompleto', 'repetido', 'reiniciado'].includes(reason)) return;
        socket.emit('trazoFail', { problemId: latestGameData.currentProblem.id, attemptId: newTrazoAttemptId(), reason });
    }
};

// El módulo de lectura prepara la respuesta; el servidor valida turno y problema.
window.MathBlocksLectura = {
    canPlay() {
        return !lecturaSubmissionPending && latestGameData?.currentOperation === 'lectura' &&
            latestGameData.currentProblem?.type === 'lectura' && canAnswer(latestGameData);
    },
    submit(text) {
        if (!this.canPlay() || typeof text !== 'string' || !text.trim() || text.length > 500) return false;
        lecturaSubmissionPending = true;
        disableAnswerControls();
        socket.emit('checkAnswer', { problemId: latestGameData.currentProblem.id, answer: text.trim() });
        return true;
    },
    speak(text) {
        return !!window.MathBlocksVoice.speakText?.(text, window);
    }
};

function showRoomIdentity(identity) {
    myIdentity = identity;
    identityModal.classList.remove('active');
    sidebar.style.display = '';
    document.body.classList.add('in-room');
    gameControlsArea.style.display = 'flex';
    identityDisplay.style.display = 'block';
    document.getElementById('btn-leave-room').style.display = 'inline-block';
    myNameText.textContent = identity === 'Espectador' ? 'Espectador 👀' : identity;
    const toggleBtn = document.getElementById('btn-toggle-player');
    toggleBtn.style.display = isHost ? 'inline-block' : 'none';
    toggleBtn.textContent = identity === 'Espectador' ? '🎮 Unirme' : '👀 Volver a mirar';
    toggleBtn.style.background = identity === 'Espectador' ? '#2ECC71' : '#F39C12';
    hostControls.style.display = isHost ? 'block' : 'none';
}

function requestIdentity(name) {
    if (!socket.connected || pendingIdentity) return;
    pendingIdentity = name;
    document.querySelectorAll('.identity-btn').forEach(btn => { btn.disabled = true; });
    socket.emit('claimIdentity', name);
}

function renderIdentityChoices(gameData) {
    localPlayers = gameData.players;
    const container = document.getElementById('available-players-container');
    container.innerHTML = '';
    gameData.players.forEach(p => {
        const btn = document.createElement('button');
        btn.className = 'identity-btn';
        btn.textContent = p.name + (p.connected ? ' (Ya en uso)' : '');
        btn.disabled = p.connected || !!pendingIdentity;
        if (!p.connected) btn.onclick = () => requestIdentity(p.name);
        container.appendChild(btn);
    });
}

// --- MEMORIA CACHÉ PARA LOS MÓDULOS ---
const gameCache = {}; 
let currentGameModuleObj = null; // Sabrá si usar 'MathGame' o 'FlagsGame'

// --- LÓGICA DEL MENÚ MÓVIL ---
const mobileMenuBtn = document.getElementById('mobile-menu-btn');
if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener('click', () => {
        const isOpen = sidebar.classList.toggle('mobile-active');
        mobileMenuBtn.setAttribute('aria-expanded', String(isOpen));
    });
}

// --- NAVEGACIÓN DE MENÚS ---
document.getElementById('btn-show-create').addEventListener('click', () => {
    welcomeModal.classList.remove('active'); setupModal.classList.add('active'); generateNameInputs();
});
document.getElementById('btn-show-join').addEventListener('click', () => {
    welcomeModal.classList.remove('active'); joinModal.classList.add('active');
});
document.getElementById('btn-back-from-setup').addEventListener('click', () => {
    setupModal.classList.remove('active'); welcomeModal.classList.add('active');
});
document.getElementById('btn-back-from-join').addEventListener('click', () => {
    joinModal.classList.remove('active'); welcomeModal.classList.add('active');
});
document.getElementById('btn-leave-room').addEventListener('click', () => {
    window.location.reload(); 
});

// --- CREAR Y UNIRSE ---
function generateNameInputs() {
    const container = document.getElementById('names-container');
    container.innerHTML = '';
    const count = parseInt(document.getElementById('num-players-input').value) || 1;
    for (let i = 0; i < count; i++) {
        container.innerHTML += `<input type="text" class="player-name-input" placeholder="Nombre Jugador ${i+1}" required style="width: 100%; padding: 8px; margin-bottom: 5px; border-radius: 5px; border: 1px solid #ccc;">`;
    }
}
document.getElementById('num-players-input').addEventListener('change', generateNameInputs);

document.getElementById('btn-start-game').addEventListener('click', () => {
    const inputs = document.querySelectorAll('.player-name-input');
    const newPlayers = [];
    inputs.forEach(input => {
        const name = input.value.trim() || 'Jugador';
        newPlayers.push({ name: name });
    });
    socket.emit('createGame', { 
        players: newPlayers, 
        maxSuma: 20, 
        maxResta: 20
    });
});

document.getElementById('btn-join-game').addEventListener('click', () => {
    const code = document.getElementById('join-code-input').value.trim();
    if(code.length > 0) socket.emit('joinGame', code);
});

socket.on('errorMsg', (msg) => {
    if (awaitingRejoin) {
        // A missing room (for example, after the host left) cannot be restored.
        awaitingRejoin = false;
        reconnectIdentity = null;
        roomCode = null;
        identityModal.classList.remove('active');
        disableAnswerControls();
    }
    alert(msg);
});


// --- SELECCIÓN DE IDENTIDAD Y ESPECTADOR ---
socket.on('roomFound', (data) => {
    setupModal.classList.remove('active');
    joinModal.classList.remove('active');
    roomCode = data.roomCode;
    isHost = !!data.isHost;
    document.getElementById('display-room-code').textContent = roomCode;
    latestGameData = data.gameData;
    renderIdentityChoices(data.gameData);
    document.getElementById('btn-spectator').onclick = () => {
        // No cancelar localmente un claim que ya está en el servidor.
        if (pendingIdentity) return;
        reconnectIdentity = null;
        showRoomIdentity('Espectador');
        updateGameUI(latestGameData);
    };

    if (awaitingRejoin) {
        awaitingRejoin = false;
        const desired = reconnectIdentity;
        if (desired === 'Espectador') {
            reconnectIdentity = null;
            showRoomIdentity('Espectador');
            updateGameUI(data.gameData);
            return;
        }
        if (desired) {
            identityModal.classList.add('active');
            // The old socket may not have been released yet. Do not bind the
            // client to the identity if the fresh room snapshot says it is busy.
            if (data.gameData.players.some(p => p.name === desired && !p.connected)) {
                requestIdentity(desired);
            } else {
                reconnectIdentity = null;
                alert('No se pudo recuperar ese jugador. Selecciona otro o mira como espectador.');
            }
            return;
        }
    }
    identityModal.classList.add('active');
});

// --- RENDERIZAR PANEL LATERAL (SIDEBAR) ---
function renderSidebar(gameData) {
    playerListEl.innerHTML = '';
    gameData.players.forEach((p, index) => {
        const li = document.createElement('li');
        li.className = 'player-item';
        
        if (index === gameData.currentPlayerIndex) {
            li.classList.add('is-turn');
        }

        const statusClass = p.connected ? 'status-online' : 'status-offline';
        const statusText = p.connected ? '' : '<span style="font-size: 10px; color:#aaa;">(Desconectado)</span>';
        
        let turnIndicator = '';
        if (index === gameData.currentPlayerIndex) turnIndicator = ' 👉 Turno';
        
        li.innerHTML = `
            <div><span class="status-dot ${statusClass}"></span> <strong>${escapeHtml(p.name)}</strong> ${statusText}</div>
            <div style="font-size: 12px; color: #F1C40F; font-weight: bold;">${turnIndicator}</div>
        `;
        playerListEl.appendChild(li);
    });
}

document.getElementById('btn-add-player').addEventListener('click', () => {
    const input = document.getElementById('new-player-name');
    const name = input.value.trim();
    if(name) {
        socket.emit('addPlayer', name);
        input.value = '';
    }
});


// --- 🚀 EL MOTOR MODULAR: FUNCIÓN PARA CARGAR HTML, JS Y CSS DINÁMICO ---
async function loadGameModule(operation, revision) {
    let folder = 'matematicas';
    let jsFile = 'math.js';
    let moduleObjName = 'MathGame';
    
    if (operation === 'banderas') {
        folder = 'banderas';
        jsFile = 'flags.js';
        moduleObjName = 'FlagsGame';
    } else if (operation === 'capitales') {
        folder = 'capitales';
        jsFile = 'capitales.js';
        moduleObjName = 'CapitalesGame';
    } else if (operation === 'trazo') {
        folder = 'trazo';
        jsFile = 'trazo.js';
        moduleObjName = 'TrazoGame';
    } else if (operation === 'lectura') {
        folder = 'lectura';
        jsFile = 'lectura.js';
        moduleObjName = 'LecturaGame';
    } else if (operation === 'mapamundi') { 
        folder = 'mapamundi';
        jsFile = 'mapamundi.js';
        moduleObjName = 'MapamundiGame';
    } else if (operation === 'piramide') { 
        folder = 'piramide';
        jsFile = 'piramide.js';
        moduleObjName = 'PiramideGame';
    }

    const mountPoint = document.getElementById('game-mount-point');
    if (mountPoint.getAttribute('data-current') === 'capitales' && folder !== 'capitales' && window.CapitalesGame?.destroy) {
        window.CapitalesGame.destroy();
    }
    if (mountPoint.getAttribute('data-current') === 'trazo' && folder !== 'trazo' && window.TrazoGame?.destroy) {
        window.TrazoGame.destroy();
    }
    if (mountPoint.getAttribute('data-current') === 'lectura' && folder !== 'lectura' && window.LecturaGame?.destroy) {
        window.LecturaGame.destroy();
    }

    // La marca del HTML no implica que el script haya terminado de cargar.
    if (mountPoint.getAttribute('data-current') !== folder) {
        if (gameCache[folder]) {
            mountPoint.innerHTML = gameCache[folder];
        } else {
            try {
                const response = await fetch(`/games/${folder}/index.html`);
                const htmlText = await response.text();
                gameCache[folder] = htmlText;
                if (revision !== uiRevision || !socket.connected) return moduleObjName;
                mountPoint.innerHTML = htmlText;
            } catch (error) { console.error("Error cargando HTML del juego:", error); }
        }
        if (revision !== uiRevision || !socket.connected) return moduleObjName;
        mountPoint.setAttribute('data-current', folder);
    }

    // Una sola carga por carpeta; las actualizaciones concurrentes la comparten.
    const loads = loadGameModule.scriptLoads ||= new Map();
    let loading = loads.get(folder);
    if (!loading && !window[moduleObjName]) {
        const script = document.createElement('script');
        script.id = `script-${folder}`;
        script.src = `/games/${folder}/${jsFile}`;
        loading = new Promise(resolve => {
            script.onload = () => resolve(true);
            script.onerror = () => {
                script.remove();
                console.error(`Error cargando el script del juego: ${script.src}`);
                resolve(false);
            };
        });
        loads.set(folder, loading);
        document.body.appendChild(script);
    }
    if (loading) {
        const loaded = await loading;
        if (loads.get(folder) === loading) loads.delete(folder);
        if (!loaded) {
            // Evitar que el estado fallido continúe habilitando controles sin módulo.
            if (revision === uiRevision) ++uiRevision;
            return moduleObjName;
        }
    }

    if (revision !== uiRevision || !socket.connected) return moduleObjName;

    // 4. 🎨 INYECTAR EL CSS DINÁMICAMENTE SI NO EXISTE AÚN
    if (!document.getElementById(`css-${folder}`)) {
        const link = document.createElement('link');
        link.id = `css-${folder}`;
        link.rel = 'stylesheet';
        link.href = `/games/${folder}/style.css`;
        document.head.appendChild(link); // Esto lo pega "invisiblemente" en el código de la página
    }
    
    return moduleObjName;
}

// --- ACTUALIZACIÓN VISUAL DEL JUEGO (ORQUESTADOR) ---
async function updateGameUI(gameData) {
    // Invalidate asynchronous module loads when a newer state arrives.
    const revision = ++uiRevision;
    if (latestGameData?.currentOperation !== gameData.currentOperation ||
        latestGameData?.currentProblem?.id !== gameData.currentProblem?.id) trazoSubmissionPending = false;
    if (latestGameData?.currentOperation !== gameData.currentOperation ||
        latestGameData?.currentProblem?.id !== gameData.currentProblem?.id) lecturaSubmissionPending = false;
    latestGameData = gameData;
    voiceController.cancel();
    disableAnswerControls();
    localPlayers = gameData.players;
    renderSidebar(gameData);
    
    document.querySelectorAll('.op-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-op') === gameData.currentOperation);
    });

    // 🚀 ORQUESTACIÓN: Cargamos el juego y descubrimos cómo se llama su módulo JS
    const moduleName = await loadGameModule(gameData.currentOperation, revision);
    if (revision !== uiRevision || !socket.connected) return;
    currentGameModuleObj = moduleName;

    // 1. HUD Global (Controlado por app.js)
    const interactionCard = document.querySelector('.interaction-card');
    const turnIndicator = document.getElementById('current-player') ? document.getElementById('current-player').parentElement : null;


    if (gameData.currentOperation === 'mapamundi' || gameData.currentOperation === 'piramide') { // <- MODIFICA ESTA LÍNEA
        // 👁️ MODO EXPLORACIÓN O PIRÁMIDE: Apagamos los inputs y el turno
        if(interactionCard) interactionCard.style.display = 'none';
        
        if (gameData.currentOperation === 'piramide') {
            questionTitle.textContent = "¡Selecciona tus círculos iluminados!";
        } else {
            questionTitle.textContent = "🗺️ Pasa el mouse para descubrir los países";
        }
    } else {
        // 🎮 MODO JUEGO: Encendemos los inputs y el turno
        if(interactionCard) interactionCard.style.display = 'block';
        if (turnIndicator) turnIndicator.style.display = 'flex';
        
        // Textos normales
        if (gameData.currentOperation === 'banderas') {
            questionTitle.textContent = "¿A qué país pertenece esta bandera?";
            answerInput.type = 'text';
        } else if (gameData.currentOperation === 'capitales') {
            questionTitle.textContent = "¿Cuál es la capital? Selecciona una opción.";
            answerInput.type = 'text';
        } else if (gameData.currentOperation === 'trazo') {
            questionTitle.textContent = 'Recorre todos los segmentos sin levantar el dedo ni repetirlos.';
            answerInput.type = 'text';
        } else if (gameData.currentOperation === 'lectura') {
            questionTitle.textContent = 'Lee y forma la palabra.';
            answerInput.type = 'text';
        } else {
            questionTitle.textContent = "¿Cuál es el resultado?";
            answerInput.type = 'number';
        }
    }
    // Capitales y Trazo usan sus propios controles, pero conservan «No lo sé».
    const usesOwnControls = ['capitales', 'trazo', 'lectura'].includes(gameData.currentOperation);
    answerInput.hidden = usesOwnControls;
    verifyBtn.hidden = usesOwnControls;
    document.getElementById('voice-answer-btn').hidden = usesOwnControls;
    document.getElementById('voice-status').hidden = usesOwnControls;

    // Lógica de Turnos (Global)
    if (gameData.players.length > 0) {
        const playerInTurn = gameData.players[gameData.currentPlayerIndex];
        currentPlayerDisplay.textContent = playerInTurn ? `Turno de: ${playerInTurn.name}` : 'Esperando...';
        
        if (canAnswer(gameData) && !(gameData.currentOperation === 'trazo' && trazoSubmissionPending) &&
            !(gameData.currentOperation === 'lectura' && lecturaSubmissionPending)) {
            answerInput.disabled = false; verifyBtn.disabled = false; idkBtn.disabled = false;
            answerInput.placeholder = "¡Tu turno!";
            if (!usesOwnControls) answerInput.focus();
        } else {
            answerInput.disabled = true; verifyBtn.disabled = true; idkBtn.disabled = true;
            answerInput.placeholder = playerInTurn ? `Esperando a ${playerInTurn.name}...` : '';
            answerInput.value = "";
        }
    }

    // El módulo recibe el estado después de habilitar/deshabilitar el turno.
    if (window[currentGameModuleObj] && window[currentGameModuleObj].update) {
        window[currentGameModuleObj].update(gameData);
    }
    voiceController.sync();

    // ⚙️ MOSTRAR CONFIGURACIÓN DINÁMICA SOLO AL HOST
    if (isHost) {
        document.querySelectorAll('.game-config').forEach(el => el.style.display = 'none');
        const activeConfig = document.getElementById(`config-${gameData.currentOperation}`);
        if (activeConfig) activeConfig.style.display = 'block';
        
        if (gameData.maxSuma) document.getElementById('host-limit-suma').value = gameData.maxSuma;
        if (gameData.maxResta) document.getElementById('host-limit-resta').value = gameData.maxResta;

        // Mantener la botonera sincronizada
        if (gameData.tablesMultiplicacion) {
            document.querySelectorAll('#btn-group-mult .table-btn').forEach(btn => {
                btn.classList.toggle('active', gameData.tablesMultiplicacion.includes(parseInt(btn.getAttribute('data-val'))));
            });
        }
        if (gameData.tablesDivision) {
            document.querySelectorAll('#btn-group-div .table-btn').forEach(btn => {
                btn.classList.toggle('active', gameData.tablesDivision.includes(parseInt(btn.getAttribute('data-val'))));
            });
        }
        if (gameData.continents) {
            document.querySelectorAll('#btn-group-banderas .continent-btn, #btn-group-capitales .continent-btn').forEach(btn => {
                btn.classList.toggle('active', gameData.continents.includes(btn.getAttribute('data-val')));
            });
        }
        if (gameData.mapMode) document.getElementById('host-map-mode').value = gameData.mapMode;
        if (gameData.mapLang) document.getElementById('host-map-lang').value = gameData.mapLang;
        if (gameData.trazoDifficulty) document.getElementById('host-trazo-difficulty').value = gameData.trazoDifficulty;
        if (gameData.lecturaLevel) document.getElementById('host-lectura-level').value = gameData.lecturaLevel;
    }
}

// Eventos desde el Servidor
socket.on('disconnect', () => {
    ++uiRevision;
    trazoSubmissionPending = false;
    lecturaSubmissionPending = false;
    if (window.TrazoGame?.destroy) window.TrazoGame.destroy();
    if (window.LecturaGame?.destroy) window.LecturaGame.destroy();
    voiceController.cancel();
    disableAnswerControls();
    pendingIdentity = null;
    if (roomCode && !isHost) {
        if (myIdentity) reconnectIdentity = myIdentity;
        awaitingRejoin = true;
    } else if (roomCode && isHost) {
        // The server closes the room when its host disconnects.
        roomCode = null;
        reconnectIdentity = null;
        awaitingRejoin = false;
        isHost = false;
        hostControls.style.display = 'none';
        document.getElementById('btn-toggle-player').style.display = 'none';
        feedbackMessage.textContent = 'La conexión del anfitrión se perdió y la sala se cerró.';
    }
    myIdentity = null;
    myNameText.textContent = '';
});
socket.on('connect', () => {
    if (awaitingRejoin && roomCode) socket.emit('joinGame', roomCode);
});
socket.on('syncState', async (data) => {
    if (pendingIdentity && data.gameData.players.some(p =>
        p.name === pendingIdentity && p.connected && p.socketId === socket.id)) {
        const confirmed = pendingIdentity;
        pendingIdentity = null;
        reconnectIdentity = null;
        showRoomIdentity(confirmed);
    }
    await updateGameUI(data.gameData);
});
socket.on('identityRejected', ({ message, gameData }) => {
    pendingIdentity = null;
    reconnectIdentity = null;
    disableAnswerControls();
    if (myIdentity === 'Espectador') showRoomIdentity('Espectador');
    if (gameData) {
        renderIdentityChoices(gameData);
        updateGameUI(gameData);
    }
    identityModal.classList.add('active');
    alert(message || 'No se pudo seleccionar ese jugador.');
});
socket.on('answerRejected', ({ message, gameData, operation, problemId }) => {
    // Un rechazo tardío de Lectura no debe reinstalar un estado anterior.
    if (operation === 'lectura' && (latestGameData?.currentOperation !== 'lectura' ||
        problemId !== latestGameData?.currentProblem?.id)) return;
    if (latestGameData?.currentOperation === 'lectura') {
        lecturaSubmissionPending = false;
        window.LecturaGame?.showResult({ operation: 'lectura', isCorrect: false });
    }
    if (latestGameData?.currentOperation === 'trazo') {
        trazoSubmissionPending = false;
        window.TrazoGame?.showResult({ operation: 'trazo', isCorrect: false });
    }
    feedbackMessage.textContent = message || 'Respuesta inválida.';
    feedbackMessage.className = 'feedback error';
    if (gameData) updateGameUI(gameData);
});
socket.on('newProblem', async (gameData) => {
    trazoSubmissionPending = false;
    lecturaSubmissionPending = false;
    answerInput.value = ''; feedbackMessage.textContent = "";
    await updateGameUI(gameData);
});

socket.on('answerResult', (data) => {
    if (data.operation === 'lectura' && (latestGameData?.currentOperation !== 'lectura' ||
        (data.problemId != null && data.problemId !== latestGameData.currentProblem?.id))) return;
    if (data.operation === 'lectura') lecturaSubmissionPending = false;
    if (data.operation === 'trazo' && (latestGameData?.currentOperation !== 'trazo' ||
        (data.problemId != null && data.problemId !== latestGameData.currentProblem?.id))) return;
    if (data.operation === 'trazo') trazoSubmissionPending = false;
    if (Array.isArray(data.players) && latestGameData) {
        localPlayers = data.players;
        latestGameData = { ...latestGameData, players: data.players };
        renderSidebar(latestGameData);
    }
    appWrapper.classList.remove('party-animation', 'shake-animation');
    void appWrapper.offsetWidth; 

    // Una sola locución por resultado; se aplica también a respuestas escritas.
    window.MathBlocksVoice.speakFeedback(data, window);

    if (data.isCorrect === true) {
        if (latestGameData) latestGameData = { ...latestGameData, transitionPending: true };
        disableAnswerControls();
        feedbackMessage.textContent = data.operation === 'capitales' && data.countryName
            ? `¡Correcto! La capital de ${data.countryName} es ${data.correctAnswer}. 🎉`
            : data.operation !== 'piramide' && data.correctAnswer != null
                ? `¡Correcto! La respuesta es ${data.correctAnswer}. 🎉` : "¡Excelente! 🎉";
        feedbackMessage.className = "feedback success";
        feedbackMessage.style.color = ""; 
        appWrapper.classList.add('party-animation');
        
        // 🚀 DELEGACIÓN: El mini-juego decide cómo mostrar la respuesta exitosa
        if (window[currentGameModuleObj] && window[currentGameModuleObj].showResult) {
            window[currentGameModuleObj].showResult(data);
        }
        
        if (typeof confetti !== 'undefined') {
            confetti({ particleCount: 150, spread: 160, startVelocity: 30, gravity: 0.6, origin: { y: 0.5 }, colors: ['#3498DB', '#E74C3C', '#F1C40F', '#2ECC71', '#9B59B6'], zIndex: 1000 });
        }
        
    } else if (data.isCorrect === 'skipped' || (data.operation === 'trazo' && data.isCorrect === 'failed')) {
        if (latestGameData) latestGameData = { ...latestGameData, transitionPending: true };
        disableAnswerControls();
        feedbackMessage.textContent = data.operation === 'trazo'
            ? (data.isCorrect === 'failed' ? 'Tres intentos agotados. Observa la solución antes del siguiente turno.' : 'Observa la solución antes del siguiente turno.')
            : `La respuesta es: ${data.correctAnswer} 👀`;
        feedbackMessage.className = "feedback";
        feedbackMessage.style.color = "#F39C12"; 
        
        // 🚀 DELEGACIÓN: El mini-juego muestra la respuesta al rendirse
        if (window[currentGameModuleObj] && window[currentGameModuleObj].showResult) {
            window[currentGameModuleObj].showResult(data);
        }

    } else {
        feedbackMessage.textContent = data.operation === 'lectura' ? 'Puedes volver a intentarlo o usar una pista.' : data.operation !== 'piramide' && data.correctAnswer != null
            ? `La respuesta correcta era ${data.correctAnswer}. Sigue intentando. 🤔` : "¡Ups! Inténtalo de nuevo. 🤔";
        feedbackMessage.className = "feedback error";
        feedbackMessage.style.color = ""; 
        appWrapper.classList.add('shake-animation');
        
        // El resultado se difunde a todos; solo quien tiene el turno puede reintentar.
        if (canAnswer(latestGameData)) {
            answerInput.disabled = false;
            verifyBtn.disabled = false;
            idkBtn.disabled = false;
            answerInput.value = '';
            if (!answerInput.hidden) answerInput.focus();
        }
        voiceController.sync();
        if (window[currentGameModuleObj] && window[currentGameModuleObj].showResult) {
            window[currentGameModuleObj].showResult(data);
        }
    }
});

socket.on('trazoAttemptFailed', (data) => {
    if (latestGameData?.currentOperation !== 'trazo' || data.problemId !== latestGameData.currentProblem?.id || !Array.isArray(data.players)) return;
    localPlayers = data.players;
    latestGameData = { ...latestGameData, players: data.players, trazoFailures: data.failures };
    renderSidebar(latestGameData);
    if (data.remaining > 0) {
        feedbackMessage.textContent = `Intento ${data.failures} de 3. Te quedan ${data.remaining}.`;
        feedbackMessage.className = 'feedback error';
    }
});

// Enviar que no se sabe la respuesta
idkBtn.addEventListener('click', () => {
    if (!idkBtn.disabled) {
        // 🛡️ BLOQUEO INMEDIATO
        answerInput.disabled = true; verifyBtn.disabled = true; idkBtn.disabled = true;
        if (latestGameData?.currentOperation === 'trazo') trazoSubmissionPending = true;
        const lectura = latestGameData?.currentOperation === 'lectura';
        if (lectura) {
            lecturaSubmissionPending = true;
            window.LecturaGame?.refresh();
        }
        voiceController.sync();
        if (lectura) socket.emit('idkAnswer', { problemId: latestGameData.currentProblem.id });
        else socket.emit('idkAnswer');
    }
});

// Enviar respuesta validada
function sendAnswer() {
    if (answerInput.disabled) return;
    const userAnswer = answerInput.value.trim();
    
    if (userAnswer !== "") {
        // 🛡️ BLOQUEO INMEDIATO
        answerInput.disabled = true; verifyBtn.disabled = true; idkBtn.disabled = true;
        voiceController.sync();
        socket.emit('checkAnswer', userAnswer);
    }
}

document.querySelectorAll('.op-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        if (canAnswer(latestGameData) && !trazoSubmissionPending && !lecturaSubmissionPending && !answerInput.disabled) socket.emit('changeOperation', btn.getAttribute('data-op'));
        else alert("¡Solo el jugador de turno puede cambiar la operación!");
    });
});

verifyBtn.addEventListener('click', sendAnswer);
answerInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') sendAnswer(); });

// Botón de Estadísticas
document.getElementById('btn-open-stats').addEventListener('click', () => {
    const container = document.getElementById('stats-container');
    container.innerHTML = '';
    
    localPlayers.forEach(p => {
        if (!p.stats) return; 

        container.innerHTML += `
            <div class="player-stat-card" style="background: #f0f8ff; padding: 15px; margin-bottom: 15px; border-radius: 10px; text-align: left; border-left: 5px solid #2980B9;">
                <h3 style="color: #2980B9; margin-bottom: 10px; font-size: 18px;">🧑‍🚀 ${escapeHtml(p.name)}</h3>
                
                <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #ddd; padding: 5px 0;">
                    <span style="color: #333; font-weight: 500;">Sumas:</span> 
                    <span><span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.suma.bien}</span> <span style="color: #ccc;">|</span> <span style="color: #E74C3C; font-weight: bold;">✖ ${p.stats.suma.mal}</span></span>
                </div>
                
                <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #ddd; padding: 5px 0;">
                    <span style="color: #333; font-weight: 500;">Restas:</span> 
                    <span><span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.resta.bien}</span> <span style="color: #ccc;">|</span> <span style="color: #E74C3C; font-weight: bold;">✖ ${p.stats.resta.mal}</span></span>
                </div>
                
                <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #ddd; padding: 5px 0;">
                    <span style="color: #333; font-weight: 500;">Multiplicación:</span> 
                    <span><span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.multiplicacion.bien}</span> <span style="color: #ccc;">|</span> <span style="color: #E74C3C; font-weight: bold;">✖ ${p.stats.multiplicacion.mal}</span></span>
                </div>
                
                <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #ddd; padding: 5px 0;">
                    <span style="color: #333; font-weight: 500;">División:</span> 
                    <span><span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.division.bien}</span> <span style="color: #ccc;">|</span> <span style="color: #E74C3C; font-weight: bold;">✖ ${p.stats.division.mal}</span></span>
                </div>

                <div style="display: flex; justify-content: space-between; padding: 5px 0; background: rgba(41, 128, 185, 0.1); border-radius: 5px; margin-top: 5px;">
                    <span style="color: #333; font-weight: bold;">🌍 Banderas:</span> 
                    <span><span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.banderas?.bien || 0}</span> <span style="color: #ccc;">|</span> <span style="color: #E74C3C; font-weight: bold;">✖ ${p.stats.banderas?.mal || 0}</span></span>
                </div>
                <div style="display: flex; justify-content: space-between; padding: 5px 0; background: rgba(41, 128, 185, 0.1); border-radius: 5px; margin-top: 5px;">
                    <span style="color: #333; font-weight: bold;">🏙️ Capitales:</span>
                    <span><span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.capitales?.bien || 0}</span> <span style="color: #ccc;">|</span> <span style="color: #E74C3C; font-weight: bold;">✖ ${p.stats.capitales?.mal || 0}</span></span>
                </div>
                <div style="display: flex; justify-content: space-between; padding: 5px 0; background: rgba(41, 128, 185, 0.1); border-radius: 5px; margin-top: 5px;">
                    <span style="color: #333; font-weight: bold;">✏️ Un solo trazo:</span>
                    <span><span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.trazo?.bien || 0}</span> <span style="color: #ccc;">|</span> <span style="color: #E74C3C; font-weight: bold;">✖ ${p.stats.trazo?.mal || 0}</span></span>
                </div>
                <div style="display: flex; justify-content: space-between; padding: 5px 0; background: rgba(41, 128, 185, 0.1); border-radius: 5px; margin-top: 5px;">
                    <span style="color: #333; font-weight: bold;">📖 Lectura:</span>
                    <span style="color: #2ECC71; font-weight: bold;">✔ ${p.stats.lectura?.bien || 0}</span>
                </div>
            </div>`;
    });
    
    statsModal.classList.add('active');
});

document.getElementById('btn-close-stats').addEventListener('click', () => { statsModal.classList.remove('active'); });

// Scroll Horizontal para Menú
const slider = document.querySelector('.operation-buttons');
let isDown = false; let startX; let scrollLeft;

if (slider) {
    slider.addEventListener('mousedown', (e) => {
        isDown = true; slider.style.cursor = 'grabbing'; 
        startX = e.pageX - slider.offsetLeft; scrollLeft = slider.scrollLeft;
    });
    slider.addEventListener('mouseleave', () => { isDown = false; slider.style.cursor = 'default'; });
    slider.addEventListener('mouseup', () => { isDown = false; slider.style.cursor = 'default'; });
    slider.addEventListener('mousemove', (e) => {
        if (!isDown) return; 
        e.preventDefault(); 
        const x = e.pageX - slider.offsetLeft;
        const walk = (x - startX) * 2; 
        slider.scrollLeft = scrollLeft - walk;
    });
}

// --- EVENTOS DE CONFIGURACIÓN DEL HOST ---
const btnUpdateSuma = document.getElementById('btn-update-suma');
if (btnUpdateSuma) {
    btnUpdateSuma.addEventListener('click', () => {
        const limit = parseInt(document.getElementById('host-limit-suma').value) || 20;
        socket.emit('updateConfig', { operation: 'suma', limit: limit });
    });
}

const btnUpdateResta = document.getElementById('btn-update-resta');
if (btnUpdateResta) {
    btnUpdateResta.addEventListener('click', () => {
        const limit = parseInt(document.getElementById('host-limit-resta').value) || 20;
        socket.emit('updateConfig', { operation: 'resta', limit: limit });
    });
}

document.getElementById('btn-update-trazo').addEventListener('click', () => {
    socket.emit('updateConfig', { operation: 'trazo', difficulty: document.getElementById('host-trazo-difficulty').value });
});

// --- LÓGICA DEL PODIO Y FIN DE JUEGO ---

// 1. Botón del Host para terminar el juego manualmente
const btnEndGame = document.getElementById('btn-end-game');
if (btnEndGame) {
    btnEndGame.addEventListener('click', () => {
        if (confirm("¿Estás seguro de que quieres terminar el juego y ver a los ganadores?")) {
            const currentRoomCode = document.getElementById('display-room-code').textContent;
            socket.emit('endGame', currentRoomCode); 
        }
    });
}

// 2. Escuchar cuando el servidor dice que el juego terminó y armar el Super Podio
socket.on('gameEnded', (data) => {
    trazoSubmissionPending = false;
    if (window.TrazoGame?.destroy) window.TrazoGame.destroy();
    roomCode = null;
    awaitingRejoin = false;
    reconnectIdentity = null;
    pendingIdentity = null;
    myIdentity = null;
    isHost = false;
    ++uiRevision;
    disableAnswerControls();
    hostControls.style.display = 'none';
    document.getElementById('btn-toggle-player').style.display = 'none';
    const players = data.players;
    const podiumContainer = document.getElementById('podium-container');
    podiumContainer.innerHTML = '';

    const modalContent = document.querySelector('#podium-modal .modal-content');
    if(modalContent) {
        modalContent.style.maxWidth = '1000px'; 
        modalContent.style.width = '95%';
    }

    // 🌟 AQUÍ ESTÁ LA MAGIA: Agregamos la Pirámide a las categorías del podio
    const categories = [
        { key: 'suma', label: 'SUMAS', icon: '➕', color: '#2980B9' },
        { key: 'resta', label: 'RESTAS', icon: '➖', color: '#8E44AD' },
        { key: 'multiplicacion', label: 'MULTIPLICACIÓN', icon: '✖️', color: '#2C3E50' },
        { key: 'division', label: 'DIVISIÓN', icon: '➗', color: '#16A085' },
        { key: 'banderas', label: 'BANDERAS', icon: '🌍', color: '#005C53' },
        { key: 'capitales', label: 'CAPITALES', icon: '🏙️', color: '#1765cd' },
        { key: 'trazo', label: 'UN SOLO TRAZO', icon: '✏️', color: '#d97706' },
        { key: 'lectura', label: 'LECTURA', icon: '📖', color: '#7954a8' },
        { key: 'piramide', label: 'PIRÁMIDE MÍSTICA', icon: '🔺', color: '#9333ea' } // <-- ¡NUEVO!
    ];

    let hayGanadores = false;

    const renderStep = (player, place, catKey) => {
        if (!player) return `<div style="flex: 1; min-width: 70px;"></div>`;
        
        let aciertos = player.stats[catKey]?.bien || 0;
        let displayScore = `${aciertos} pts`;
        
        // Formato especial de puntaje para la Pirámide
        if (catKey === 'piramide') {
            if (aciertos >= 1000) {
                displayScore = "¡GANADOR!";
            } else {
                // Matemáticas inversas para mostrar cuántos puntos le faltaron a los perdedores
                displayScore = `Faltaron: ${100 - aciertos}`; 
            }
        }

        let height, bgColor, badge;

        if (place === 1) {
            height = '80px'; bgColor = 'linear-gradient(to bottom, #F1C40F, #F39C12)'; badge = '👑';
        } else if (place === 2) {
            height = '55px'; bgColor = 'linear-gradient(to bottom, #E0E0E0, #BDC3C7)'; badge = '🥈';
        } else {
            height = '35px'; bgColor = 'linear-gradient(to bottom, #E67E22, #D35400)'; badge = '🥉';
        }

        return `
            <div style="flex: 1; min-width: 70px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end;">
                <div style="font-size: 13px; font-weight: bold; color: #2C3E50; margin-bottom: 2px; text-align: center; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                    ${badge} ${escapeHtml(player.name)}
                </div>
                <div style="font-size: 11px; color: #27AE60; font-weight: bold; margin-bottom: 5px;">${displayScore}</div>
                <img src="assets/numberblock_${place}.png" alt="NB ${place}" style="height: 45px; object-fit: contain; margin-bottom: -12px; z-index: 2; filter: drop-shadow(0px 3px 3px rgba(0,0,0,0.4));">
                <div style="width: 100%; height: ${height}; background: ${bgColor}; border-radius: 5px 5px 0 0; display: flex; justify-content: center; box-shadow: inset 0 2px 5px rgba(255,255,255,0.5), 0 5px 10px rgba(0,0,0,0.15); border: 1px solid rgba(0,0,0,0.1); border-bottom: none;">
                    <span style="font-size: 24px; font-weight: bold; color: rgba(255,255,255,0.8); margin-top: 5px; text-shadow: 1px 1px 2px rgba(0,0,0,0.3);">${place}</span>
                </div>
            </div>
        `;
    };

    categories.forEach(cat => {
        let jugadoresValidos = players.filter(p => p.stats && p.stats[cat.key] && p.stats[cat.key].bien > 0);
        jugadoresValidos.sort((a, b) => b.stats[cat.key].bien - a.stats[cat.key].bien);

        if (jugadoresValidos.length > 0) {
            hayGanadores = true;
            const oro = jugadoresValidos[0];
            const plata = jugadoresValidos[1]; 
            const bronce = jugadoresValidos[2]; 

            podiumContainer.innerHTML += `
                <div style="background: linear-gradient(to bottom, #ffffff, #f4f6f7); border: 2px solid #e1e8ed; padding: 20px 10px 0 10px; border-radius: 20px; width: 280px; display: flex; flex-direction: column; align-items: center; box-shadow: 0 10px 20px rgba(0,0,0,0.08); overflow: hidden;">
                    <div style="font-size: 40px; margin-bottom: 5px; filter: drop-shadow(0px 2px 2px rgba(0,0,0,0.2));">${cat.icon}</div>
                    <h3 style="color: ${cat.color}; font-size: 16px; margin: 0 0 20px 0; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; text-align: center;">${cat.label}</h3>
                    <div style="display: flex; width: 100%; align-items: flex-end; justify-content: center; gap: 5px; margin-top: auto;">
                        ${renderStep(plata, 2, cat.key)}
                        ${renderStep(oro, 1, cat.key)}
                        ${renderStep(bronce, 3, cat.key)}
                    </div>
                </div>
            `;
        }
    });

    if (!hayGanadores) {
        podiumContainer.innerHTML = `
            <div style="text-align: center; padding: 40px;">
                <p style="color: #95a5a6; font-size: 22px; font-weight: bold;">Nadie obtuvo aciertos esta vez.<br>¡Sigan practicando!</p>
            </div>
        `;
    }

    document.querySelectorAll('.modal').forEach(m => m.classList.remove('active'));
    document.getElementById('podium-modal').classList.add('active');

    if (typeof confetti !== 'undefined') {
        confetti({ particleCount: 500, spread: 200, startVelocity: 60, gravity: 0.8, origin: { y: 0.4 }, zIndex: 99999, colors: ['#FFD700', '#C0C0C0', '#CD7F32', '#3498DB', '#E74C3C', '#9333ea'] });
    }
});

// --- LÓGICA DE LOS BOTONES DE TABLAS ---
document.querySelectorAll('.table-btn').forEach(btn => {
    btn.addEventListener('click', function() {
        this.classList.toggle('active'); // Prende o apaga el botón
    });
});

const btnUpdateMult = document.getElementById('btn-update-mult');
if (btnUpdateMult) {
    btnUpdateMult.addEventListener('click', () => {
        // Obtenemos solo los números de los botones que están verdes
        const activeTables = Array.from(document.querySelectorAll('#btn-group-mult .table-btn.active')).map(b => parseInt(b.getAttribute('data-val')));
        if(activeTables.length === 0) return alert('¡Debes seleccionar al menos una tabla!');
        socket.emit('updateConfig', { operation: 'multiplicacion', tables: activeTables });
    });
}

const btnUpdateDiv = document.getElementById('btn-update-div');
if (btnUpdateDiv) {
    btnUpdateDiv.addEventListener('click', () => {
        const activeTables = Array.from(document.querySelectorAll('#btn-group-div .table-btn.active')).map(b => parseInt(b.getAttribute('data-val')));
        if(activeTables.length === 0) return alert('¡Debes seleccionar al menos una tabla!');
        socket.emit('updateConfig', { operation: 'division', tables: activeTables });
    });
}

// --- LÓGICA DE LOS BOTONES DE CONTINENTES (BANDERAS) ---
document.querySelectorAll('.continent-btn').forEach(btn => {
    btn.addEventListener('click', function() {
        this.classList.toggle('active');
    });
});

const btnUpdateBanderas = document.getElementById('btn-update-banderas');
if (btnUpdateBanderas) {
    btnUpdateBanderas.addEventListener('click', () => {
        // Obtenemos el texto de data-val de los botones que están verdes
        const activeContinents = Array.from(document.querySelectorAll('#btn-group-banderas .continent-btn.active')).map(b => b.getAttribute('data-val'));
        if(activeContinents.length === 0) return alert('¡Debes seleccionar al menos un continente!');
        socket.emit('updateConfig', { operation: 'banderas', continents: activeContinents });
    });
}

const btnUpdateCapitales = document.getElementById('btn-update-capitales');
if (btnUpdateCapitales) {
    btnUpdateCapitales.addEventListener('click', () => {
        const activeContinents = Array.from(document.querySelectorAll('#btn-group-capitales .continent-btn.active')).map(b => b.getAttribute('data-val'));
        if (activeContinents.length === 0) return alert('¡Debes seleccionar al menos un continente!');
        socket.emit('updateConfig', { operation: 'capitales', continents: activeContinents });
    });
}

// --- LÓGICA PARA ENTRAR Y SALIR DEL MODO ESPECTADOR (SOLO HOST) ---
const btnUpdateLectura = document.getElementById('btn-update-lectura');
if (btnUpdateLectura) {
    btnUpdateLectura.addEventListener('click', () => {
        socket.emit('updateConfig', { operation: 'lectura', level: document.getElementById('host-lectura-level').value });
    });
}

const btnTogglePlayer = document.getElementById('btn-toggle-player');
if (btnTogglePlayer) {
    btnTogglePlayer.addEventListener('click', () => {
        if (!socket.connected || pendingIdentity || !myIdentity) return;
        
        if (myIdentity === 'Espectador') {
            // 1. Quiere unirse: Le mostramos las plazas disponibles
            if (latestGameData) renderIdentityChoices(latestGameData);
            identityModal.classList.add('active');
            
        } else {
            // 2. Está jugando y quiere salirse (Volver a ser espectador)
            socket.emit('releaseIdentity'); // Le avisa al server que suelte al personaje
            myIdentity = 'Espectador';
            myNameText.textContent = 'Espectador 👀';
            
            // Transformamos el botón de vuelta a "Unirme"
            btnTogglePlayer.textContent = '🎮 Unirme';
            btnTogglePlayer.style.background = '#2ECC71'; // Verde
            
            // Le bloqueamos el teclado localmente por seguridad
            answerInput.disabled = true; 
            verifyBtn.disabled = true; 
            idkBtn.disabled = true;
            answerInput.placeholder = "Modo Espectador...";
            voiceController.sync();
        }
    });
}

// 🔊 NUEVO: Función global para leer texto en voz alta
function hablarPais(texto) {
    if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel(); // Corta cualquier audio anterior
        const utterance = new SpeechSynthesisUtterance(texto);
        utterance.lang = 'es-ES'; // Español
        utterance.rate = 1;       // Velocidad normal
        window.speechSynthesis.speak(utterance);
    }
}

// --- LÓGICA DEL MAPAMUNDI ---
const btnUpdateMapamundi = document.getElementById('btn-update-mapamundi');
if (btnUpdateMapamundi) {
    btnUpdateMapamundi.addEventListener('click', () => {
        const mode = document.getElementById('host-map-mode').value;
        const lang = document.getElementById('host-map-lang').value;
        socket.emit('updateConfig', { operation: 'mapamundi', mapMode: mode, mapLang: lang });
    });
}