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

**Controles:** mantener W empuja · empujando, el mouse corre las manos
sobre la piedra y la endereza · A/D giran · espacio se afirma (frena el
vuelco, cansa mucho) · soltar W en pendiente la sostiene · S suelta la
piedra y pasa a caminar · Shift corre · W mirando la piedra de cerca la
vuelve a agarrar · si baja rodando despacio, ponerse delante y W la
ataja · Esc pausa.

**Ocultos:** F2 abre el panel de depuración (parámetros en vivo, saltar
a cada tramo, guardar ajustes en el navegador) · Shift + Retroceso
mantenido 5 s reinicia.

## Herramientas

- `node tools/sim.ts`: mide velocidad y comportamiento al soltar en cada
  tramo, sin navegador. `OVR='{"pushGain":8}' ONLY=push node tools/sim.ts`
  prueba otros parámetros.
- `node tools/flow.ts`: ciclo completo de caída por error, caminar y retomar.
- `HUMAN=1 node tools/climb-bot.ts 15`: sube la montaña equilibrando como una persona (`DELAY`, `SLOP`, `REACT`); sin `HUMAN`, equilibra perfecto.
- `node tools/ascent.ts`: un jugador simulado sube todo el recorrido; registra escapes y su causa.
- `node tools/anchor-stats.ts`: frecuencia de anclaje al soltar, por pendiente.
- `node tools/catch-leash.ts`: atajar la piedra y la correa.
- `node tools/browser-check.mjs <url> <carpeta>`: prueba en Chrome sin
  pantalla, con capturas (necesita el servidor de desarrollo andando).

## Arquitectura

- `src/world/course.ts`: perfil, alturas y superficies (sin dependencias).
- `src/world/rockShape.ts` y `src/world/rockModel.ts`: forma de la piedra. El casco de la física sale del modelo (`public/models/rock.glb`) y lo genera `node tools/rock-model.mjs`; la malla visible la carga `scene.ts`.
- `src/physics.ts`: Rapier: heightfield, frenos y la piedra.
- `src/player/push.ts`: empuje, equilibrio (la piedra como péndulo invertido que las manos enderezan), soltar, caída.
- `src/player/body.ts`: cansancio y cámara.
- `src/player/walk.ts`: caminar sin la piedra.
- `src/player/leash.ts`: la correa (no alejarse de la piedra).
- `src/render/post.ts`: posprocesado (desaturación salvo la piedra, viñeta, fundido).
- `src/player/hands.ts`: dónde apoya cada mano (un rayo por mano contra la piedra).
- `src/player/armRig.ts`: brazos con esqueleto: codo por cinemática inversa, palma contra la piedra, dedos.
- `src/audio/proto.ts`: sonido provisorio sintetizado.
- `src/config.ts`: todos los parámetros ajustables.

Empujar es híbrido: mientras se empuja, la piedra tiene menos agarre
con el suelo y un controlador lleva su velocidad hacia la deseada,
con un torque que la hace rodar. Al soltar vuelve el agarre completo
y la física decide sola.

## Créditos

- Brazos: ["Rigged Arms"](https://sketchfab.com/3d-models/rigged-arms-76f4c7ae0b3e4cf9a57613ab991fad06)
  de mrgyarmati, licencia [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
  Se usa el esqueleto original; la pose se calcula en `src/player/armRig.ts`.
- Piedra: ["Realistic boulder"](https://sketchfab.com/3d-models/realistic-boulder-620936a382274ab5bc108e1a64e17adc)
  de Luke.G, licencia [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
  Escalada a ~1,6 m y con los ejes algo emparejados para que ruede (`tools/rock-model.mjs`).
