// ¿Se puede subir la montaña del juego (montana4limpia)? Un jugador simulado
// la sube entera, de la salida a la cima, y dice cuándo pasó por cada punto.
// Uso: node tools/montana-bot.ts   (VERBOSE=1: el detalle; EVERY=s cada cuánto)
import { readFileSync } from 'node:fs';
import { climb, useGameMountain } from '../test/montanaBot.ts';

await useGameMountain(new Uint16Array(readFileSync('public/prueba/montana4limpia.bin').buffer.slice(0)));
const t0 = performance.now();
const r = climb(!!process.env.VERBOSE);
console.log(r.ok ? `llegó a la cima en ${r.minutes.toFixed(1)} min` : `NO llegó: quedó en h=${r.height.toFixed(0)} a los ${r.minutes.toFixed(0)} min`);
for (const s of r.splits) console.log(`  ${s.name}: ${s.at.toFixed(1)} min`);
console.log(`  escapes: ${r.escapes.length ? r.escapes.map((e) => `${e.cause} a los ${e.at.toFixed(1)} min`).join(', ') : 'ninguno'}`);
console.log(`  peor caída: ${r.maxFall.toFixed(1)} m (${r.fallAt})`);
console.log(`  (${((performance.now() - t0) / 1000).toFixed(0)} s de cálculo)`);
