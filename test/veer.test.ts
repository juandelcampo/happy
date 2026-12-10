// La piedra que se va de lado (P.veer): en la rampa, con todo el
// terreno marcado como el de la subida del rellano 2 al 3.
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { P } from '../src/config.ts';
import { segmentStarts } from '../src/world/course.ts';
import { setTerrain } from '../src/world/terrain.ts';
import { type Sim, frame, idle, simAtRock, useTerrain } from './harness.ts';

const ramp = await useTerrain('ramp');
setTerrain({ ...ramp, veerAt: () => 1 });
afterEach(() => { P.veer = 1; });

/** Un empujoncito de costado y W; `steer` decide los pasos. */
function push(steer: (s: Sim['s']) => number, seconds: number, halt = false) {
  const sim = simAtRock(0, segmentStarts()[5].z + 3);
  let worst = 0, escaped = false;
  for (let f = 0; f < seconds * 30 && !escaped; f++) {
    if (f === 30) sim.s.side = 0.3;
    const go = !(halt && f >= 30);
    escaped = frame(sim, idle({ push: go, strafe: steer(sim.s) })).some((e) => e.type === 'escape');
    if (f > 30) worst = Math.max(worst, Math.abs(sim.s.side));
  }
  return { sim, worst, escaped };
}
const follow = (s: Sim['s']) => (Math.abs(s.side) > 0.08 ? -Math.sign(s.side) : 0);

describe('la piedra que se va de lado', () => {
  test('apagada, el cuerpo la sigue solo, como siempre', () => {
    P.veer = 0;
    const r = push(() => 0, 6);
    assert.ok(Math.abs(r.sim.s.side) < 1e-3, `corrido ${r.sim.s.side}`);
  });
  test('siguiéndola con A/D, queda detrás', () => {
    const r = push(follow, 8);
    assert.equal(r.escaped, false);
    assert.ok(r.worst < 0.4, `corrido ${r.worst.toFixed(2)}`);
  });
  test('ir para el lado equivocado la pierde', () => {
    const r = push((s) => Math.sign(s.side), 8);
    assert.equal(r.escaped, true);
    assert.equal(r.sim.s.lastEscape, 'side');
  });
  test('soltar W la salva: el cuerpo se acomoda solo', () => {
    const r = push(() => 0, 5, true);
    assert.equal(r.escaped, false);
    assert.ok(Math.abs(r.sim.s.side) < 0.1, `corrido ${r.sim.s.side.toFixed(2)}`);
  });
});
