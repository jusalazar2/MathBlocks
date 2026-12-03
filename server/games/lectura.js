'use strict';

const { randomBytes } = require('node:crypto');

// All content is local and curated; images are optional so that the game works
// offline without relying on third-party image services or emoji rendering.
const CONTENT = {
    silabas: [
        { phrase: 'mesa', syllables: ['me', 'sa'] },
        { phrase: 'casa', syllables: ['ca', 'sa'] },
        { phrase: 'luna', syllables: ['lu', 'na'] },
        { phrase: 'pato', syllables: ['pa', 'to'] },
        { phrase: 'gato', syllables: ['ga', 'to'] },
        { phrase: 'sapo', syllables: ['sa', 'po'] },
        { phrase: 'mano', syllables: ['ma', 'no'] },
        { phrase: 'pelo', syllables: ['pe', 'lo'] },
        { phrase: 'taza', syllables: ['ta', 'za'] },
        { phrase: 'pipa', syllables: ['pi', 'pa'] },
        { phrase: 'tomate', syllables: ['to', 'ma', 'te'] },
        { phrase: 'paloma', syllables: ['pa', 'lo', 'ma'] },
        { phrase: 'mariposa', syllables: ['ma', 'ri', 'po', 'sa'] },
        { phrase: 'camino', syllables: ['ca', 'mi', 'no'] },
        { phrase: 'pelota', syllables: ['pe', 'lo', 'ta'] },
        { phrase: 'zapato', syllables: ['za', 'pa', 'to'] }
    ],
    palabras: [
        { phrase: 'árbol' }, { phrase: 'familia' }, { phrase: 'ventana' },
        { phrase: 'escuela' }, { phrase: 'estrella' }, { phrase: 'jardín' },
        { phrase: 'mariposa' }, { phrase: 'aventura' }, { phrase: 'bicicleta' },
        { phrase: 'elefante' }, { phrase: 'guitarra' }, { phrase: 'biblioteca' }
    ],
    frases: [
        { phrase: 'El gato duerme en la cama.' },
        { phrase: 'La luna brilla en el cielo.' },
        { phrase: 'Mi mamá prepara una sopa.' },
        { phrase: 'El perro juega en el jardín.' },
        { phrase: 'La niña lleva una pelota.' },
        { phrase: 'Los pájaros cantan por la mañana.' },
        { phrase: 'Mi amigo lee un cuento.' },
        { phrase: 'Las flores crecen con el sol.' }
    ],
    parrafos: [
        { phrase: 'Ana encontró una semilla. La sembró en una maceta y la regó cada mañana.' },
        { phrase: 'El gato miró por la ventana. Afuera, una mariposa volaba entre las flores.' },
        { phrase: 'Hoy fuimos al parque. Jugamos con la pelota y luego descansamos bajo un árbol.' },
        { phrase: 'Tomás abrió un libro de cuentos. Leyó una historia y se la contó a su hermana.' },
        { phrase: 'La lluvia cayó sobre el jardín. Cuando salió el sol, apareció un arcoíris en el cielo.' },
        { phrase: 'Una pequeña tortuga caminaba junto al río. Se detuvo para beber agua y siguió su camino.' }
    ]
};
const LEVELS = Object.freeze(Object.keys(CONTENT));

// Speech recognizers often omit punctuation and accents or add whitespace.
// Preserve ñ and word boundaries: año is not ano, and casa is not ca sa.
function normalizeText(text) {
    if (typeof text !== 'string') return null;
    return text.toLocaleLowerCase('es').normalize('NFD')
        .replace(/n\u0303/g, 'ñ')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\p{P}\p{S}]+/gu, ' ')
        .replace(/\s+/gu, ' ').trim();
}

function generateProblem(game) {
    const level = LEVELS.includes(game.lecturaLevel) ? game.lecturaLevel : 'silabas';
    const pool = CONTENT[level];
    if (!game.recentLectura || typeof game.recentLectura !== 'object') game.recentLectura = Object.create(null);
    const recent = Array.isArray(game.recentLectura[level]) ? game.recentLectura[level] : [];
    let available = pool.filter(item => !recent.includes(item.phrase));
    if (!available.length) available = pool;
    const item = available[Math.floor(Math.random() * available.length)];
    game.recentLectura[level] = [...recent.filter(phrase => phrase !== item.phrase), item.phrase].slice(-Math.min(5, pool.length - 1));
    const problem = { type: 'lectura', id: randomBytes(12).toString('hex'), level, phrase: item.phrase };
    if (item.syllables) problem.syllables = item.syllables.slice();
    return problem;
}

function checkAnswer(answer, problem) {
    const actual = normalizeText(answer);
    const expected = problem && normalizeText(problem.phrase);
    return !!actual && !!expected && actual === expected;
}

module.exports = { LEVELS, generateProblem, normalizeText, checkAnswer };
