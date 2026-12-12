// ¿Se puede subir la montaña del juego (montana4limpia) de una vez, como la
// juega alguien? El jugador simulado de test/montanaBot.ts arranca en la
// salida con la piedra y la empuja hasta la cima por el camino más fácil
// entre los puntos de la ruta, con los valores del juego (PRUEBA_LOOK) y la
// dificultad de por defecto. Descansa donde la piedra se queda sola, suelta W
// en las bajadas y la rodea si quedó del lado equivocado.
// Medido el 2026-12-11: 101,8 min, sin escapes, peor caída 2,4 m.
// Tarda ~4 min. Uso: npm run test:slow   (el detalle: node tools/montana-bot.ts)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { climb, useGameMountain } from '../montanaBot.ts';

/** Lo más que puede tardar (min): Juan quiere unas 2 h de juego, y una persona se demora más que el bot. */
const MAX_MINUTES = 130;

await useGameMountain(new Uint16Array(readFileSync('public/prueba/montana4limpia.bin').buffer.slice(0)));

test('la montaña del juego se sube entera, de la salida a la cima', (t) => {
  const r = climb(false, MAX_MINUTES + 10);
  t.diagnostic(r.splits.map((s) => `${s.name}: ${s.at.toFixed(1)} min`).join(' · '));
  const last = r.splits.at(-1)?.name ?? 'la salida';
  assert.ok(r.ok, `no llegó a la cima: pasó ${last} y quedó en h=${r.height.toFixed(0)}`);
  assert.ok(r.minutes < MAX_MINUTES, `tardó ${r.minutes.toFixed(1)} min`);
  assert.ok(r.escapes.length <= 1, `${r.escapes.length} escapes (${r.escapes.map((e) => `${e.cause}, ${e.at.toFixed(1)} min`).join('; ')})`);
  assert.ok(r.maxFall < 5, `la piedra cayó ${r.maxFall.toFixed(1)} m (${r.fallAt})`);
});
