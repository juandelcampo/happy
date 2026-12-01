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
derecho empuja con esa mano sola (la piedra gira hacia el otro lado) ·
el mouse mira y dirige el empuje · A/D giran · soltar W en pendiente la
sostiene · S suelta la piedra y pasa a caminar · Shift corre · W mirando la piedra de cerca la
vuelve a agarrar · si baja rodando despacio, ponerse delante y W la
ataja · Esc pausa.

**Ocultos:** F2 abre el panel de depuración (parámetros en vivo, saltar
a cada tramo, guardar ajustes en el navegador) · Shift + Retroceso
mantenido 5 s reinicia.

**Para probar (solo con `npm run dev`):** en lugar del título aparece un
selector: seguir donde estabas, la base, cada rellano agrupado por sector,
la cima o un momento guardado, y cómo llegar (cansancio, manos, hora, sin
cansancio, sin correa). Elegir es el clic que pide el navegador para el
audio y el mouse. Teclas: Enter sigue · 0 la base · 1–9 el rellano · C la
cima. Lo jugado se guarda en el navegador cada 2 s.

En el juego: **F3** cámara libre (mouse mira, WASD, Espacio/Q sube y baja,
Shift rápido, Alt lento; el mundo sigue andando) · **F4** velocidad del
tiempo (×1 → ×4 → ×0,25 → congelado) · en F2, "Momentos" guarda la
situación de ahora con un nombre para volver a ella desde el panel o el
selector ([src/debug/](src/debug/)).

Por URL, sin pasar por el selector (se combinan):

- `?seguir`: retoma directo · `?nuevo`: de cero · `?tramo=3` · `?cima`
- `?cansancio=0.8` · `?manos=limpias|media|destrozadas`
- `?hora=0.7` · `?sincansancio` · `?sincorrea`
- `?intro`: con la presentación completa, como el público

`nuevo`, `tramo`, `cima`, `cansancio` y `manos` se usan una vez: la URL
queda en `?seguir`, para que la próxima recarga retome lo jugado.

## Tests

- `npm test` (~1 min): manos que se gastan ([test/wear.test.ts](test/wear.test.ts)) y, en la
  rampa, empuje por pendiente, soltar sin que se escape, atajar y la correa
  ([test/ramp.test.ts](test/ramp.test.ts)).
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
- `node tools/catch-leash.ts`: atajar la piedra y la correa.
- `node tools/browser-check.mjs <url> <carpeta>`: prueba en Chrome sin
  pantalla, con capturas (necesita el servidor de desarrollo andando).

## Arquitectura

- `src/world/course.ts`: perfil, alturas y superficies (sin dependencias).
- `src/player/shadowBody.ts`: la sombra del personaje: un maniquí animado e invisible (lo prepara `node tools/character-model.mjs` desde `assets-src/character/`), con los brazos en los puntos de agarre y los pies sobre el terreno.
- `src/world/rockShape.ts` y `src/world/rockModel.ts`: forma de la piedra. El casco de la física sale del modelo (`public/models/rock.glb`) y lo genera `node tools/rock-model.mjs`; la malla visible la carga `scene.ts`.
- `src/physics.ts`: Rapier: heightfield, frenos y la piedra.
- `src/player/push.ts`: empujar, sostener, soltar y perder la piedra.
- `src/player/body.ts`: cansancio y cámara.
- `src/player/walk.ts`: caminar sin la piedra.
- `src/player/leash.ts`: la correa (no alejarse de la piedra).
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
- Suelo: ["Rocky Trail 02"](https://polyhaven.com/a/rocky_trail_02) de Amal Kumar y
  ["Snow 02"](https://polyhaven.com/a/snow_02) de Rob Tuytel, en Poly Haven, CC0.

Los originales descargados quedan en `assets-src/` (fuera de git). Las
texturas de los GLB de `public/models/` están reencodadas en JPEG para que
pesen menos; la geometría es la original.
- Quejidos de esfuerzo (`public/audio/grunt1.ogg`, `grunt2.ogg`): recortes de
  ["Grunting effort pushing something"](https://freesound.org/people/DeqstersLab/sounds/680135/)
  de [DeqstersLab](https://freesound.org/people/DeqstersLab/), en Freesound, CC0.
- Piedra: ["Realistic boulder"](https://sketchfab.com/3d-models/realistic-boulder-620936a382274ab5bc108e1a64e17adc)
  de Luke.G, licencia [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
  Escalada a ~1,6 m y con los ejes algo emparejados para que ruede (`tools/rock-model.mjs`).
