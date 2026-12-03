# 🔢 MathBlocks

**Aprende matemáticas, lectura y geografía jugando en equipo.** MathBlocks es una plataforma educativa multijugador en tiempo real, pensada para familias y aulas. Crea una sala, comparte el código y participa desde distintos dispositivos.

![Pantalla de bienvenida de MathBlocks](docs/screenshots/bienvenida.png)

## 🎮 Juegos y actividades

### Matemáticas

Practica **sumas, restas, multiplicaciones y divisiones** con ejercicios generados en cada turno y personajes inspirados en Numberblocks. El anfitrión puede ajustar los límites de suma y resta y elegir las tablas de multiplicar y dividir.

![Partida de matemáticas, con panel de jugadores y respuesta por voz](docs/screenshots/matematicas.png)

### Banderas

Identifica el país al que pertenece cada bandera. El anfitrión puede elegir los continentes; las respuestas escritas se comparan sin distinguir mayúsculas ni tildes. También se muestra un mapa de referencia y, al resolver, se puede escuchar el nombre del país.

![Juego para reconocer banderas](docs/screenshots/banderas.png)

### Capitales

Descubre dónde está un país en el mapa, observa su bandera y elige su capital entre cuatro opciones. El anfitrión selecciona los continentes (el filtro se comparte con Banderas); al acertar se anuncia el país y su capital. Los aciertos y errores cuentan para las estadísticas y el podio. Si el mapa no carga se muestra una referencia textual con las coordenadas del país.

La selección omite países con capitales repartidas, estatus discutido o cambios en curso. Los datos se mantienen localmente y requieren revisión editorial periódica; los mapas y las banderas dependen de servicios externos.

![Juego de Capitales con bandera, mapa y opciones de respuesta](docs/screenshots/capitales.png)

### Un solo trazo

Recorre todas las líneas de una figura en un movimiento continuo, con ratón o dedo. Puedes empezar por cualquier punto y volver a visitarlo, pero no repetir una línea: si la repites o sueltas antes de terminar, el intento falla. Si el navegador interrumpe el gesto, la cancelación no cuenta como intento. Tras tres intentos fallidos o al pulsar **No lo sé**, se muestra un recorrido válido antes de pasar al siguiente turno. Las figuras aparecen automáticamente, con 127 diseños predefinidos y algunas variaciones generadas; el anfitrión elige entre tres dificultades. Los aciertos y fallos cuentan en las estadísticas y el podio.

En pantallas táctiles, desliza fuera del tablero para desplazar la página. Al jugar, la zona de detección de cada punto se amplía cuando el espacio de la figura lo permite.

![Juego Un solo trazo con una figura de líneas y puntos](docs/screenshots/un-solo-trazo.png)

### Lectura

El anfitrión elige entre sílabas, palabras, frases y párrafos. En el primer nivel, lee una palabra ilustrada y ordena sus sílabas; en todos los niveles puedes escribir o dictar y revisar el texto antes de verificar. Toca una sílaba o palabra para escucharla y seguirla visualmente. El reconocimiento de voz puede resaltar coincidencias al terminar de escuchar, pero es orientativo: no evalúa pronunciación y puedes corregir o seguir manualmente sin penalización por problemas del micrófono.

El micrófono requiere permiso, un navegador compatible y un contexto seguro (normalmente HTTPS para otros dispositivos); el navegador podría enviar el audio a un proveedor de reconocimiento. El juego no guarda audio. El botón **Activar/probar voz** permite probar la reproducción en cada dispositivo; se puede seguir jugando con texto si el sonido o el reconocimiento no están disponibles.

### Mapamundi interactivo

Explora países en un **mapa interactivo** con marcadores de banderas o cambia al **tablón de banderas**. Al seleccionar un país se reproduce su nombre con la voz del navegador; el anfitrión puede seleccionar español o inglés para la voz.

![Mapamundi interactivo con banderas](docs/screenshots/mapamundi.png)

### Pirámide Mística

Un juego por turnos con dados y círculos numerados. Cada jugador intenta apagar todos sus círculos; las tiradas y las reglas especiales pueden activar premios, castigos y acciones sobre otros jugadores. Las reglas están disponibles dentro del juego.

![Tablero de Pirámide Mística](docs/screenshots/piramide.png)

## ✨ Funciones de la plataforma

- **Salas en tiempo real:** el anfitrión crea una partida y comparte un código alfanumérico de ocho caracteres. Los participantes pueden elegir un jugador disponible o entrar como espectadores.
- **Turnos y controles del anfitrión:** panel con jugadores conectados, turno actual, configuración de dificultad y opción para agregar jugadores o finalizar la partida.
- **Respuesta escrita o por voz:** en matemáticas y banderas se puede activar el micrófono, revisar la transcripción y pulsar **Verificar**. La escritura sigue disponible como alternativa.
- **Aprender sin frustración:** el botón **No lo sé** muestra la respuesta sin contabilizar un error. La aplicación ofrece retroalimentación visual y voz, además de estadísticas y podio.
- **Interfaz adaptable:** pantalla de bienvenida, navegación por actividades y panel de jugadores para escritorio y dispositivos móviles.

> **Voz y privacidad:** el reconocimiento depende del navegador y del permiso de micrófono; el audio puede enviarse al servicio de reconocimiento del navegador. Desde otro dispositivo suele requerir HTTPS confiable; `localhost` funciona como contexto seguro. La voz puede no estar disponible en todos los navegadores.

## 🚀 Instalación y uso

Necesitas Node.js y npm. Para ejecutar también las pruebas, se recomienda **Node.js 22 o posterior**, por el `WebSocket` integrado que utiliza la prueba de Socket.IO.

```bash
git clone https://github.com/jusalazar2/MathBlocks.git
cd MathBlocks
npm install
npm start
```

1. Abre **http://localhost:3000** en el dispositivo anfitrión y selecciona **Crear una partida**.
2. Añade los nombres de los jugadores y comparte el código de la sala.
3. Los demás dispositivos de la misma red pueden abrir `http://IP-DEL-ANFITRION:3000` y unirse con el código. Para usar el micrófono desde esos dispositivos, utiliza una dirección HTTPS confiable.
4. Elige una identidad o entra como espectador. El jugador en turno puede seleccionar la actividad y responder.

Para desarrollo y pruebas:

```bash
npm run dev  # servidor con reinicio automático
npm test     # pruebas de juegos, voz y flujo Socket.IO
```

Puedes cambiar el puerto mediante la variable de entorno `PORT`.

## 🛠️ Tecnologías y estructura

- **Servidor:** Node.js, Express y Socket.IO.
- **Cliente:** HTML, CSS y JavaScript sin framework; Web Speech API para voz cuando el navegador la soporta.
- **Recursos externos:** FlagCDN para imágenes de banderas, jsVectorMap para mapas y canvas-confetti para celebraciones. Algunas funciones necesitan conexión a Internet.

```text
MathBlocks/
├── server.js                 # Salas, turnos y eventos Socket.IO
├── server/games/             # Reglas y generación de actividades
├── public/
│   ├── index.html            # Interfaz y modales
│   ├── app.js                # Cliente y carga de juegos
│   ├── voice.js              # Reconocimiento y respuesta por voz
│   ├── style.css             # Estilos base
│   ├── modern.css            # Capa visual actual
│   ├── games/                # Interfaces de matemáticas, banderas, capitales, mapa y pirámide
│   └── assets/               # Personajes e imágenes
├── docs/screenshots/         # Capturas actuales del README
├── test/                     # Pruebas automatizadas
└── AGENTES.md                # Arquitectura, cambios y guía de continuidad
```

## 🔒 Uso y limitaciones

La aplicación está pensada para una **red de confianza**, no para exposición pública sin medidas adicionales: el código de sala no es una autenticación robusta y el estado compartido contiene respuestas. Las partidas viven en memoria: se pierden al reiniciar el servidor y terminan si se desconecta el anfitrión.

Para detalles de mantenimiento y advertencias técnicas, consulta [AGENTES.md](AGENTES.md). Para instalación ampliada, consulta [INSTALL.md](INSTALL.md).

---
Desarrollado por [Juan Salazar](https://github.com/jusalazar2). ¡Haciendo que el aprendizaje sea divertido!
