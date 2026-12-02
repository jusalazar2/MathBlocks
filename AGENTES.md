# Guía de continuidad para agentes — MathBlocks

## Propósito

MathBlocks es una plataforma educativa multijugador para practicar matemáticas y geografía y jugar a la Pirámide Mística. Está pensada principalmente para familias o aulas en una **red de confianza**, con un anfitrión y jugadores o espectadores en distintos dispositivos. No requiere compilación del frontend.

## Rama y trabajo realizado

En `openclawv.1`, creada desde `main` el 1 de diciembre de 2026:

- Renovación visual del menú, cabecera, navegación de juegos, panel de jugadores y área de respuesta. `public/modern.css` es una capa sobre `public/style.css`; conserva los selectores e IDs que utiliza la lógica existente. El aspecto mantiene el azul y los personajes de Numberblocks, con tarjetas y controles más legibles, adaptación a móviles, foco visible, estado accesible de respuesta y respeto por movimiento reducido.
- Se encapsularon los estilos de los modales del juego de pirámide para evitar que cambien los modales globales después de cargar dicho juego.
- El servidor valida datos de creación, códigos de sala, nombres, operaciones, respuestas y configuraciones. Los nombres deben ser únicos, de 1 a 40 caracteres y usar letras, números, espacios, puntos o guiones; `_` no se admite porque interviene en el protocolo de pirámide. El socket del jugador en turno es el único autorizado para responder, saltar o cambiar el modo; se evitan envíos duplicados durante la transición de 1,5 segundos. La configuración y el fin de partida siguen reservados al anfitrión. Se generan códigos de ocho caracteres hexadecimales con `crypto.randomBytes`.
- Se escaparon los nombres en los lugares principales donde se insertan en HTML y se endureció la comparación de respuestas matemáticas: `12abc` ya no equivale a `12`.
- Se añadió `npm test` con pruebas de los cuatro motores y de un flujo real de Socket.IO. No se añadieron dependencias; el test de Socket usa `WebSocket` integrado de Node.
- Se agregó respuesta por voz para matemáticas y banderas en `public/voice.js`. El jugador activa el micrófono y revisa la transcripción antes de pulsar Verificar; se aborta la escucha al cambiar el turno o la pregunta. Reconoce números españoles entre 0 y 10.000. El navegador puede enviar audio a un servicio externo de reconocimiento; se requiere navegador compatible y autorización de micrófono. En dispositivos remotos, HTTP por IP LAN no es un contexto seguro y hay que habilitar HTTPS confiable. El dominio HTTPS de Render no necesita certificados locales. Se mantiene la respuesta escrita como alternativa. Los resultados escritos y hablados reciben un mensaje de voz; al fallar el servidor incluye y revela la respuesta correcta, por solicitud expresa del usuario.

## Juego de Capitales

En la rama `juego-capitales` se añadió un juego de cuatro opciones con nombre, bandera y ubicación del país. `server/games/capitales.js` reutiliza la geografía de Mapamundi y `capitales-data.js` contiene capitales y exclusiones; el filtro de continentes es compartido con Banderas. El servidor acepta únicamente una de las opciones publicadas, respeta turnos y registra estadísticas. El cliente usa `public/games/capitales/`, marca el país en jsVectorMap y ofrece coordenadas textuales si el mapa no carga. El acierto se anuncia mediante `voice.js`.

El conjunto omite casos ambiguos y no es exhaustivo: verificar periódicamente la base de capitales con fuentes confiables. El mapa y las banderas dependen de CDN. Se probaron generación, selección de continentes, estadísticas y turnos mediante Socket.IO; mantener también pruebas visuales para pantallas pequeñas y fallos de recursos.

## Juego Un solo trazo

`server/games/trazo.js` selecciona figuras predefinidas y variaciones generadas, y valida en el servidor que el recorrido use cada arista exactamente una vez. Las figuras deben ser conexas y admitir un recorrido euleriano. El cliente en `public/games/trazo/` captura el gesto continuo con ratón o dedo; repetir una línea o soltar antes de terminar falla el intento. Tras tres fallos, o al pulsar «No lo sé», el servidor revela una solución euleriana y permite verla antes de avanzar de turno. La dificultad se configura desde la sala. El protocolo de respuestas y fallos identifica el problema y el intento para evitar resultados atrasados o duplicados. Como en los demás juegos, la validación no demuestra físicamente el gesto y la aplicación solo es apropiada para redes de confianza.

## Arquitectura y operación

- `server.js`: Express, Socket.IO, salas en memoria, validación, turnos y difusión del estado.
- `server/games/`: lógica de matemáticas, banderas, mapamundi y pirámide.
- `public/index.html`, `public/app.js`: estructura global, modales, Socket.IO, gestión de jugadores y carga dinámica de módulos.
- `public/games/<juego>/`: HTML, CSS y lógica de interfaz de cada módulo. `public/assets/` contiene los personajes.
- `public/style.css` y `public/modern.css`: estilos originales y capa moderna, respectivamente; revisar especificidad y estilos inline antes de cambiar componentes.
- `test/`: pruebas con el ejecutor integrado de Node.

Desde la raíz del proyecto:

```bash
npm install
npm start          # http://localhost:3000; PORT permite otro puerto
npm run dev        # nodemon
npm test           # Node.js 22+ recomendado por el WebSocket integrado
```

Para jugar: el anfitrión crea la sala, define nombres y comparte el código alfanumérico de 8 caracteres; cada participante selecciona su identidad o entra como espectador. El anfitrión puede gestionar dificultad y jugadores. El estado desaparece si se reinicia el servidor, y la desconexión del anfitrión termina la sala.

## Verificación efectuada

- `npm test`: pruebas unitarias de generación, respuestas y reglas de juegos, más creación/unión, identidad, respuestas, turnos y cierre por Socket.IO.
- Comprobación de sintaxis con `node --check` para servidor y cliente principal.
- Revisión visual en navegador de bienvenida, creación de sala, matemáticas, pirámide y modal de estadísticas. El diseño móvil usa desplazamiento horizontal para los modos.

## Advertencias y siguientes pasos

- **No asumir seguridad para Internet:** conocer el código permite reclamar cualquier identidad libre; se envían respuestas dentro del estado y no hay autenticación real, límites de frecuencia ni persistencia. Las validaciones no sustituyen un modelo de seguridad de producción.
- Banderas, mapa y confeti dependen de servicios/CDN externos; jsVectorMap no está fijado a una versión. Comprobar disponibilidad y considerar empaquetar y fijar recursos para uso sin conexión.
- La carga dinámica de módulos no maneja completamente errores de red ni carreras entre cargas. Ampliar pruebas en múltiples dispositivos, reconexiones y casos de pirámide, y añadir pruebas visuales automatizadas.
- El tablero de pirámide conserva un tamaño grande y puede requerir desplazamiento en pantallas pequeñas. Explorar una composición verdaderamente adaptable sin alterar sus reglas.
- La documentación anterior (`README.md`, `INSTALL.md`) puede contener información previa; actualizarla cuando cambien funciones o requisitos.
- Evitar reescribir el frontend o cambiar el protocolo Socket.IO sin pruebas de regresión. Revisar `git status` antes de trabajar y preservar los cambios presentes.
