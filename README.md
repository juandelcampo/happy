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

**Controles:** mantener W empuja · espacio reacomoda · mouse mira ·
S/A/D sueltan la piedra y pasan a caminar · Shift corre · W mirando la piedra de cerca
la vuelve a agarrar · si baja rodando despacio, ponerse delante y W
la ataja · Esc pausa.

**Ocultos:** F2 abre el panel de depuración (parámetros en vivo, saltar
a cada tramo, guardar ajustes en el navegador) · Shift + Retroceso
mantenido 5 s reinicia.

## Herramientas

- `node tools/sim.ts`: mide velocidad y comportamiento al soltar en cada
  tramo, sin navegador. `OVR='{"pushGain":8}' ONLY=push node tools/sim.ts`
  prueba otros parámetros.
- `node tools/flow.ts`: ciclo completo de caída por error, caminar y retomar.
- `node tools/ascent.ts`: un jugador simulado sube todo el recorrido; registra escapes y su causa.
- `node tools/anchor-stats.ts`: frecuencia de anclaje al soltar, por pendiente.
- `node tools/catch-leash.ts`: atajar la piedra y la correa.
- `node tools/browser-check.mjs <url> <carpeta>`: prueba en Chrome sin
  pantalla, con capturas (necesita el servidor de desarrollo andando).

## Arquitectura

- `src/world/course.ts`: perfil, alturas y superficies (sin dependencias).
- `src/world/rockShape.ts`: forma de la piedra (malla y casco físico).
- `src/physics.ts`: Rapier: heightfield, frenos y la piedra.
- `src/player/push.ts`: empuje, desequilibrio, reacomodo, soltar, caída.
- `src/player/body.ts`: cansancio y cámara.
- `src/player/walk.ts`: caminar sin la piedra.
- `src/player/leash.ts`: la correa (no alejarse de la piedra).
- `src/render/post.ts`: posprocesado (desaturación salvo la piedra, viñeta, fundido).
- `src/player/hands.ts`: manos provisorias apoyadas por rayos.
- `src/audio/proto.ts`: sonido provisorio sintetizado.
- `src/config.ts`: todos los parámetros ajustables.

Empujar es híbrido: mientras se empuja, la piedra tiene menos agarre
con el suelo y un controlador lleva su velocidad hacia la deseada,
con un torque que la hace rodar. Al soltar vuelve el agarre completo
y la física decide sola.
