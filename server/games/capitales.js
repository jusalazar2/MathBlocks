'use strict';

// Reutiliza la clasificación y las coordenadas geográficas (del país, no de
// la capital) del mapamundi para mantener ambos juegos en sincronía.
const geography = require('./mapamundi').generateProblem({}).allFlags;
const capitals = require('./capitales-data');

// Se excluyen de forma deliberada países sin una única respuesta inequívoca.
const countries = geography
    .filter(country => Object.hasOwn(capitals, country.code))
    .map(country => ({ ...country, capital: capitals[country.code] }));

const normalizeText = text => typeof text === 'string'
    ? text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()
    : null;

function shuffle(values) {
    const result = values.slice();
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

module.exports = {
    generateProblem(game) {
        if (!Array.isArray(game.recentCapitals)) game.recentCapitals = [];
        const activeContinents = game.continents || ['América', 'Europa', 'Asia', 'África', 'Oceanía'];
        let filtered = countries.filter(country => activeContinents.some(continent =>
            (continent === 'América' && country.continent === 'El Caribe') ||
            country.continent.includes(continent)
        ));
        // Como Banderas, un filtro vacío o sin coincidencias usa el mundo entero.
        if (filtered.length === 0) filtered = countries;

        let available = filtered.filter(country => !game.recentCapitals.includes(country.code));
        if (available.length === 0) {
            game.recentCapitals = [];
            available = filtered;
        }
        const country = available[Math.floor(Math.random() * available.length)];
        game.recentCapitals.push(country.code);
        if (game.recentCapitals.length > 15) game.recentCapitals.shift();

        // Primero usa distractores del filtro; si este es pequeño, completa con
        // todo el mundo. La comparación normalizada impide respuestas equivalentes.
        const answerKey = normalizeText(country.capital);
        const seen = new Set([answerKey]);
        const distractors = [];
        for (const candidate of [...shuffle(filtered), ...shuffle(countries)]) {
            const key = normalizeText(candidate.capital);
            if (!seen.has(key)) {
                seen.add(key);
                distractors.push(candidate.capital);
                if (distractors.length === 3) break;
            }
        }
        if (distractors.length !== 3) throw new Error('No hay suficientes capitales distintas');
        return {
            type: 'capitales',
            countryName: country.name,
            code: country.code,
            continent: country.continent,
            coords: country.coords.slice(),
            flagUrl: `https://flagcdn.com/w320/${country.code}.png`,
            options: shuffle([country.capital, ...distractors]),
            answer: country.capital
        };
    },
    checkAnswer(answer, correctAnswer) {
        return typeof answer === 'string' && typeof correctAnswer === 'string' &&
            normalizeText(answer) === normalizeText(correctAnswer);
    }
};
