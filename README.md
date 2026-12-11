# Happy

Obra interactiva para el navegador. Ver el documento de diseño.

## Correr

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # salida estática en dist/
```

## Estado: hito 1 (prototipo de empuje)

Una rampa gris de ~215 m con todos los tipos de terreno en orden:
rellano, pendiente suave (8°), rellano, pedregal (14°), rellano,
pendiente con resalte (20°), rellano, pendiente fuerte (28°), rellano.

**Controles:** mantener W empuja con las dos manos · clic izquierdo o
derecho la gira sobre su eje (para elegir con qué cara rueda) ·
Espacio (un toque) toma envión y mete el hombro (para pasar una cara cuando
se traba) ·
sin la piedra, en lo muy empinado se resbala (y se cae rodando si va
rápido) · escalar: cada clic (izquierdo o derecho) lleva esa mano a donde
se mira, hasta donde llega el brazo (mirando arriba agarra arriba, mirando
abajo, abajo); W tira del cuerpo hacia las manos, S lo baja hasta quedar
colgado, A/D de costado; con una sola mano cuesta más y no se suelta la
única que sostiene · rodando, cuando ya va más despacio, un clic clava
una mano y frena ·
el mouse mira y dirige el empuje · A/D giran (y, donde la piedra se va de lado, la siguen con pasos al costado) · soltar W en pendiente la
sostiene · S suelta la piedra y pasa a caminar · Shift corre · W mirando la piedra de cerca la
vuelve a agarrar · si baja rodando despacio, ponerse delante y W la
ataja · Esc pausa.

**Título:** primero carga todo detrás de una pantalla con HAPPY y una línea
de progreso ("clic para continuar"); después, la piedra girando en el espacio
como un meteorito ([src/titleScene.ts](src/titleScene.ts));
empezar · opciones · créditos (↑ ↓ y Enter, o el mouse). Música:
"I Got A Plan To Rule The World" de MC Cullah, que se apaga al empezar.

**Presentación:** al empezar de cero, la piedra cae del cielo en el comienzo
del camino, vista desde el llano al amanecer: un punto encendido sobre la
montaña, el rugido, el golpe, y el polvo tapa la vista. Bajo el polvo aparece
el cráter y la imagen vuelve desde los ojos del jugador, con las manos en la
piedra, que humea y tiene grietas al rojo que se van apagando
([src/arrival.ts](src/arrival.ts), [src/meteor.ts](src/meteor.ts)). Al
continuar una partida, el cráter ya está.

**Final:** en la cima quedan las piedras de todos los que subieron antes
(variantes de la misma piedra, [src/world/relics.ts](src/world/relics.ts)).
La nuestra queda con ellas; de noche, otra piedra cruza el cielo, se mete en
el mar de nubes y lo enciende desde abajo, y el trueno llega tarde. Corte al
comienzo, al amanecer: el polvo se asienta en el cráter y la piedra nueva
humea ([src/finale.ts](src/finale.ts)).

**Progreso:** cada rellano es un punto de control. Al llegar se guarda en el
navegador (rellano, altura máxima y manos; aviso "guardado" abajo a la
derecha) y en el título aparece "continuar"; "nueva partida" pide confirmar.
Se borra al llegar a la cima, cuando empieza el final. Solo en
el recorrido del público (no en el selector de desarrollo); ver
[src/progress.ts](src/progress.ts).

**Opciones** (desde el título y la pausa, en pestañas; Q/E cambian; idioma español/inglés, por defecto el del navegador ([src/i18n.ts](src/i18n.ts)); se guardan en el navegador,
[src/settings.ts](src/settings.ts)): volumen general, de efectos y de música ·
resolución, 30/60 cuadros, sombras, campo de visión, brillo, gotas y vista
nublada, pantalla completa · sensibilidad del mouse, invertir vertical y la
lista de teclas.

**Para probar (solo con `npm run dev`):** en lugar del título aparece un
selector: seguir donde estabas, la base, cada rellano agrupado por sector,
la cima o un momento guardado, y cómo llegar (cansancio, manos, hora, sin
cansancio, sin correa). Elegir es el clic que pide el navegador para el
audio y el mouse. Teclas: Enter sigue · 0 la base · 1–9 el rellano · C la
cima. Lo jugado se guarda en el navegador cada 2 s.

En el juego: **Shift + Retroceso** mantenido 5 s reinicia · **F2** panel de depuración (parámetros en vivo, saltar a cada
tramo, guardar ajustes en el navegador) · **F3** cámara libre (mouse mira, WASD, Espacio/Q sube y baja,
Shift rápido, Alt lento; el mundo sigue andando) · **F4** velocidad del
tiempo (×1 → ×4 → ×0,25 → congelado) · en F2, "Momentos" guarda la
situación de ahora con un nombre para volver a ella desde el panel o el
selector ([src/debug/](src/debug/)).

Por URL, sin pasar por el selector (se combinan):

- `?seguir`: retoma directo · `?nuevo`: de cero · `?tramo=3` · `?cima`
- `?cansancio=0.8` · `?manos=limpias|media|destrozadas`
- `?hora=0.7` · `?sincansancio` · `?sincorrea`
- `?intro`: con la presentación completa, como el público (carga, título y
  menú, desde la base; en el selector, **P**). Para volver al selector, sacar
  `?intro` de la URL
- `?creditos`: en la cima, y con el primer clic arranca la cinemática del
  final (en la consola, `__happy.credits()` hace lo mismo)
- `?llegada`: la presentación (la piedra que cae del cielo), sin título; un
  clic prende el audio (en la consola, `__happy.arrival()`)

`nuevo`, `tramo`, `cima`, `creditos`, `cansancio` y `manos` se usan una vez: la URL
queda en `?seguir`, para que la próxima recarga retome lo jugado.

## Tests

- `npm test` (~1 min): manos que se gastan ([test/wear.test.ts](test/wear.test.ts)) y, en la
  rampa, empuje por pendiente, soltar sin que se escape, atajar y alejarse de la piedra
  ([test/ramp.test.ts](test/ramp.test.ts)); en la montaña, volver a ella desde lo negro
  ([test/void.test.ts](test/void.test.ts)).
- `npm run test:slow`: el jugador simulado sube cada tramo de la montaña
  ([test/slow/](test/slow/)).
- `npm run test:all`: typecheck + todo lo anterior.

Los umbrales dejan margen respecto de lo medido con las herramientas de
abajo; si un cambio de diseño los mueve a propósito, se ajustan en el test.
[test/harness.ts](test/harness.ts) corre un cuadro igual que el loop de `main.ts`.

## Herramientas

Las de la rampa (`sim`, `flow`, `ascent`, `anchor-stats`, `catch-leash`,
`trace`) eligen la rampa con `setTerrain(rampTerrain())`; `legs-bot` y
`climb-bot`, la montaña.

- `node tools/sim.ts`: mide velocidad y comportamiento al soltar en cada
  tramo, sin navegador. `OVR='{"pushGain":8}' ONLY=push node tools/sim.ts`
  prueba otros parámetros.
- `node tools/flow.ts`: ciclo completo de caída por error, caminar y retomar.
- `node tools/legs-bot.ts [desde] [hasta]`: ¿se puede subir cada tramo? (`TRACE=1` muestra el detalle, `OVR` prueba otros parámetros).
- `HUMAN=1 node tools/climb-bot.ts 60`: sube la montaña entera; con `HUMAN`, cada tanto suelta W en plena pendiente.
- `node tools/ascent.ts`: un jugador simulado sube todo el recorrido; registra escapes y su causa.
- `node tools/anchor-stats.ts`: frecuencia de anclaje al soltar, por pendiente.
- `node tools/catch-leash.ts`: atajar la piedra.
- `node tools/browser-check.mjs <url> <carpeta>`: prueba en Chrome sin
  pantalla, con capturas (necesita el servidor de desarrollo andando).
- `node tools/finale-shots.mjs <url> <carpeta> [tiempos]`: capturas de la
  cinemática del final en Chrome sin pantalla (lento: varios minutos).
- `node tools/arrival-shots.mjs <url> <carpeta> [tiempos]`: lo mismo con la
  presentación (la piedra que cae del cielo).
- `node tools/climb-check.ts`: escalar sin navegador en una ladera de ~50°:
  cuánto sube y baja cada ciclo, el cansancio, la caída rodando (sin saltos
  de la vista) y frenarla clavando una mano.
- `node tools/climb-shots.mjs <carpeta>`: capturas de escalar y rodar en Chrome
  sin pantalla (usa `__happy.climbClick(i)`, un clic de mano sin mouse tomado).

## Arquitectura

- `src/world/course.ts`: perfil, alturas y superficies (sin dependencias).
- `src/world/inscriptions.ts`: lo que dejaron otros que subieron antes, grabado en piedras, con su traducción como subtítulo al mirarlo de cerca. Al comienzo, en griego; sobre las nubes, un grafiti rúnico real de Maeshowe (Orcadas, ~1153; el texto en runas es aproximado: verificarlo con M. P. Barnes, *The Runic Inscriptions of Maeshowe*, 1994); junto al cartel, un grafiti de hoy (provisorio, texto por decidir).
- `src/player/shadowBody.ts`: la sombra del personaje: un maniquí animado e invisible (lo prepara `node tools/character-model.mjs` desde `assets-src/character/`), con los brazos en los puntos de agarre y los pies sobre el terreno.
- `src/world/rockShape.ts` y `src/world/rockModel.ts`: forma de la piedra. El casco de la física sale del modelo (`public/models/rock.glb`) y lo genera `node tools/rock-model.mjs`; la malla visible la carga `scene.ts`.
- `src/physics.ts`: Rapier: heightfield, frenos y la piedra.
- `src/player/push.ts`: empujar, sostener, soltar y perder la piedra.
- `src/player/body.ts`: cansancio y cámara.
- `src/player/walk.ts`: caminar sin la piedra, resbalar y caer rodando (el cuerpo rueda como un tronco, rebota y queda tirado de espaldas).
- `src/player/climb.ts`: escalar con las manos (agarres, tirar, bajar, cansancio) y dónde van los ojos pegados a la ladera.
- `src/player/leash.ts`: lejos de la piedra el mundo se apaga.
- `src/player/void.ts`: en lo negro no hay montaña: se camina por la nada hasta llegar a la piedra.
- `src/meteor.ts`: la piedra que cae del cielo: el vuelo, el calor en su
  material (la cara de adelante al rojo, después grietas que se apagan), la
  estela de fuego y humo, el destello, el polvo y los cascotes
  (partículas: `src/render/puffs.ts`). `src/world/crater.ts`: el cráter del
  comienzo (alto y color; se apaga y se prende en la presentación).
- `src/arrival.ts`: la presentación (la toma desde el llano, el polvo que
  tapa la vista y el paso a los ojos del jugador).
- `src/finale.ts`: la cinemática del final (la cima de noche y otra piedra
  que cae; la base al amanecer). `src/credits.ts`: los créditos que suben y
  la música. `src/world/relics.ts`: las piedras de la cima.
- `src/render/post.ts`: posprocesado (desaturación salvo la piedra, viñeta, fundido).
- `src/player/hands.ts`: dónde apoya cada mano (un rayo por mano contra la piedra).
- `src/player/armRig.ts`: brazos con esqueleto: codo por cinemática inversa, palma contra la piedra, dedos.
- `src/audio/proto.ts`: sonido provisorio sintetizado.
- `src/config.ts`: todos los parámetros ajustables.

Empujar es física: cada mano es una fuerza aplicada donde toca la
piedra (un rayo desde el hombro), en la dirección de la pendiente. La
fuerza sigue la curva de un músculo: máxima con la piedra quieta, nula
si la piedra se aleja más rápido de lo que acompaña el brazo, y un poco
mayor al aguantarla cuando viene hacia atrás. La piedra rueda o se
traba por su forma, su peso, la pendiente y el suelo; no hay velocidad
objetivo ni equilibrio inventado. Sin W, las manos sostienen hasta
donde les da la fuerza.

Cada mano queda agarrada a un punto de la piedra y lo acompaña cuando
rueda; cuando la piedra se lo llevó unos 25 cm hacia adelante o arriba,
se suelta y se apoya más abajo, de a una mano por vez y nunca mientras
la piedra viene hacia atrás. Reacomodándose no empuja, así que la fuerza
llega en pulsos. Las manos buscan apoyo a la altura del pecho, o por
encima del centro de la piedra si queda más alta (en pendiente fuerte).
Los brazos que se ven están en esos mismos puntos.

## Créditos

- Música de los créditos: ["Master of the Universe"](https://freemusicarchive.org/music/MC_Cullah/Be_Fear_Not_Love/01_-_Master_of_The_Universe/)
  de MC Cullah (disco *Be Fear Not Love*), en Free Music Archive, licencia
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
  (`public/audio/credits_song_Masteroftheuniverse_cullah.ogg`, sin modificar).
- Música de la subida, también de MC Cullah (*Be Fear Not Love*, Free Music Archive,
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), sin modificar):
  ["The Pouring Rain"](https://freemusicarchive.org/music/MC_Cullah/Be_Fear_Not_Love/10_-_The_Pouring_Rain/),
  un rato después de que empieza a llover (`public/audio/cullah_the_pouring_rain.ogg`), y
  ["Through Another Man's Eyes"](https://freemusicarchive.org/music/MC_Cullah/Be_Fear_Not_Love/02_-_Through_Another_Mans_Eyes/),
  al salir de las nubes y ver la noche
  (`public/audio/after_clouds_when_in_the_night-cullah_through_another_mans_eyes.ogg`).
  Suenan una vez cada uno (`src/zoneMusic.ts`).
- Brazos: ["Rigged Arms"](https://sketchfab.com/3d-models/rigged-arms-76f4c7ae0b3e4cf9a57613ab991fad06)
  de mrgyarmati, licencia [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
  Se usa el esqueleto original; la pose se calcula en `src/player/armRig.ts`.
- Truenos: ["Thunder Clap OWB KY"](https://freesound.org/people/Dave%20Welsh/sounds/194364/)
  de Dave Welsh (recortado: `public/audio/thunder_close.ogg`) y
  ["Thunder Strike"](https://freesound.org/people/AyaDrevis/sounds/652690/) de AyaDrevis
  (`public/audio/thunder_far.ogg`), licencia [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- Cuerpo de la sombra: ["Universal Animation Library"](https://quaternius.com/packs/universalanimationlibrary.html)
  de [Quaternius](https://quaternius.com), licencia [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
  Solo se usan cinco animaciones (`tools/character-model.mjs`); el cuerpo es invisible y solo proyecta sombra.
- Árboles muertos: ["Dead-tree-004"](https://sketchfab.com/3d-models/dead-tree-004-fdeabba6b92b4cb4a16da16088071d26),
  ["Dead-tree-005"](https://sketchfab.com/3d-models/dead-tree-005-168fd43e945b4e5187df2b1d5ab913a3),
  ["Dead-tree-009"](https://sketchfab.com/3d-models/dead-tree-009-4b735a5eece24deb8e2ab129405a82a4) y
  ["Dead-tree-010"](https://sketchfab.com/3d-models/dead-tree-010-fae93a1ce3014611bfeffea4d9c9ccf2)
  de [waffen2009](https://sketchfab.com/waffen2009), licencia
  [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). Texturas reducidas a 512 px.
- Lajas y rocas de la ruta: ["Block Sand Rock"](https://sketchfab.com/3d-models/block-sand-rock-21cd6b9b860d4b45940522823cea379e)
  de [bilgehan.korkmaz](https://sketchfab.com/bilgehan.korkmaz), licencia
  [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). Texturas reducidas a 512 px.
- Suelo: ["Rocky Trail 02"](https://polyhaven.com/a/rocky_trail_02) de Amal Kumar, en Poly Haven, CC0.
- Nieve: ["Snow Material"](https://sketchfab.com/3d-models/snow-material-8d443938cd9f4270a2232967bd12582f)
  de [Rares Orza](https://sketchfab.com/skypro86), licencia
  [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). Solo el color y el relieve, recortados
  a la parte limpia y con los bordes fundidos para que empalmen (768 px, `public/textures/snow_material_*.jpg`).
- Luna: mapa de color del [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720) de NASA
  (Scientific Visualization Studio, con datos del Lunar Reconnaissance Orbiter),
  dominio público (`public/textures/moon_lroc_1k.jpg`).
- La Tierra (final): "Blue Marble 2002" de NASA (Earth Observatory), dominio
  público, vía [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Blue_Marble_2002.png),
  reducida a 3840 × 1920 (`public/textures/earth_nasa_4k.jpg`).

Los originales descargados quedan en `assets-src/` (fuera de git). Las
texturas de los GLB de `public/models/` están reencodadas en JPEG para que
pesen menos; la geometría es la original.
- Quejidos de esfuerzo (`public/audio/grunt1.ogg`, `grunt2.ogg`): recortes de
  ["Grunting effort pushing something"](https://freesound.org/people/DeqstersLab/sounds/680135/)
  de [DeqstersLab](https://freesound.org/people/DeqstersLab/), en Freesound, CC0.
- Ambiente, todo en Freesound con licencia [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/):
  lluvia (`rain.ogg`): ["rain_session_41sec_2007"](https://freesound.org/people/vibe_crc/sounds/50062/) de vibe_crc;
  grillos (`crickets_ok.ogg`): ["crickets country field night nice chirping +distant road"](https://freesound.org/people/kyles/sounds/453858/) de kyles,
  y de fondo (`crickets.ogg`) ["Crickets at night"](https://freesound.org/people/stondi/sounds/330652/) de stondi;
  chicharras (`cicadas.ogg`): ["bugs buzzing loud"](https://freesound.org/people/longshot/sounds/104642/) de longshot;
  mosca (`fly.ogg`): ["fly near microphone"](https://freesound.org/people/mudflea2/sounds/703589/) de mudflea2;
  lobos (`wolf1.ogg`, `wolf2.ogg`, `wolf3.ogg`): recortes de
  ["Cooper Creek 20160313_014852 solitary wolf howl very clear"](https://freesound.org/people/betchkal/sounds/500646/) de betchkal.
- Susurro lejos de la piedra (`public/audio/whisperogg.ogg`): CC0.
- Las cosas del camino (`public/models/props/`, `src/world/props.ts`): 41 modelos de
  Sketchfab, todos con licencia [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/);
  título, autor y enlace de cada uno en `src/world/propCredits.gen.ts` (sacados de los
  datos que trae cada GLB; `tools/props.mjs`). Modificados: geometría simplificada,
  texturas reducidas y reencodadas en WebP, materiales especular-brillo convertidos.
- Piedra: ["MET01 Meteor"](https://sketchfab.com/3d-models/met01-meteor-af6e52792eed4302bf04368aa5e9a67e)
  de Hodisfut, licencia [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
  Escalada a ~1,6 m y con los ejes algo emparejados para que ruede (`tools/rock-model.mjs 0.81 0.65`), y las texturas reencodadas en WebP.
