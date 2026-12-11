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
// (En el juego está apagada: acá se prueba prendida, con los valores con que se midió.)
Object.assign(P, { veer: 1, veerLose: 0.6, veerTime: 1.6 });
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

describe('para atrás no se pierde', () => {
  /** Cansado y con la piedra que ya se viene para atrás a `speed` m/s y de costado. */
  function rollback(hold: boolean, speed: number) {
    const sim = simAtRock(0, segmentStarts()[5].z + 3);
    const { s, ph } = sim;
    for (let f = 0; f < 30; f++) frame(sim, idle({ push: true }));
    const y = s.pushYaw;
    ph.rock.setLinvel({ x: Math.sin(y) * speed - Math.cos(y) * 0.3, y: 0, z: Math.cos(y) * speed + Math.sin(y) * 0.3 }, true);
    let escaped = false, t = 0;
    for (let f = 0; f < 240 && !escaped; f++) {
      s.fatigue = 0.95; // al límite: con flojeras
      escaped = frame(sim, idle({ push: hold })).some((e) => e.type === 'escape');
      t = f / 30;
    }
    return { escaped, t, s };
  }
  for (const hold of [false, true]) for (const speed of [0.4, 0.8]) {
    test(`${hold ? 'empujando' : 'con W suelta'}, la frena aunque esté al límite (${speed} m/s)`, () => {
      const r = rollback(hold, speed);
      assert.equal(r.escaped, false, `se fue a los ${r.t.toFixed(1)} s (${r.s.lastEscape})`);
      if (!hold) assert.ok(Math.abs(r.s.rockSpeedAlong) < 0.1, `sigue a ${r.s.rockSpeedAlong.toFixed(2)} m/s`);
    });
  }
});
