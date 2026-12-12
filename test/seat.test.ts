// Dejar la piedra sola (push.ts): en lo tendido se queda; en lo empinado cede
// enseguida y a la vista, con tiempo de volver a agarrarla o embestirla.
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { P } from '../src/config.ts';
import { canEngage, placeAtRock } from '../src/player/push.ts';
import { segmentStarts } from '../src/world/course.ts';
import { frame, idle, simAtRock, useTerrain } from './harness.ts';

function leave(segment: number, seconds: number) {
  const sim = simAtRock(0, segmentStarts()[segment].z + 4);
  for (let i = 0; i < 20; i++) sim.ph.world.step();
  placeAtRock(sim.s, sim.ph);
  for (let i = 0; i < 45; i++) frame(sim, idle());
  const a = sim.ph.rock.translation();
  frame(sim, idle({ leave: true }));
  let grab = 0, far = 0, early = 0;
  for (let t = 0; t < seconds; t += 1 / 30) {
    frame(sim, idle());
    const r = sim.ph.rock.translation();
    far = Math.hypot(r.x - a.x, r.z - a.z);
    if (t < 1) early = far;
    if (canEngage(sim.s, sim.ph) && grab >= t - 0.05) grab = t;
  }
  return { sim, far, grab, early };
}

describe('dejar la piedra', () => {
  before(() => useTerrain('ramp'));

  it('en 14° se queda donde la dejan, y después se la empuja como siempre', () => {
    const { sim, far } = leave(3, 60);
    assert.ok(far < 0.01, `se corrió ${far.toFixed(2)} m`);
    const z = sim.ph.rock.translation().z;
    for (let i = 0; i < 240; i++) frame(sim, idle({ push: true }));
    assert.ok(sim.ph.rock.translation().z - z > 1, 'no arrancó');
  });

  it('en 20° cede enseguida (no engaña), se la puede agarrar mientras cede, y al final se va', () => {
    const { far, grab, early } = leave(5, 25);
    assert.ok(early > 0.04, `en el primer segundo se corrió solo ${(early * 100).toFixed(0)} cm`);
    assert.ok(grab > P.yieldSeconds * 0.9, `solo ${grab.toFixed(1)} s`);
    assert.ok(far > 3, `quedó a ${far.toFixed(1)} m`);
  });

  it('en 20°, soltarla, retroceder y volver corriendo la embiste: sube más que con W en ese rato', () => {
    const sim = simAtRock(0, segmentStarts()[5].z + 4);
    for (let i = 0; i < 20; i++) sim.ph.world.step();
    placeAtRock(sim.s, sim.ph);
    for (let i = 0; i < 45; i++) frame(sim, idle());
    const z0 = sim.ph.rock.translation().z;
    for (let i = 0; i < 24; i++) frame(sim, idle({ push: true }));
    const wOnly = sim.ph.rock.translation().z - z0; // 0,8 s con W
    frame(sim, idle({ leave: true }));
    for (let i = 0; i < 30; i++) frame(sim, idle({ fwd: -1 }));
    let zRam = NaN, gain = NaN;
    for (let i = 0; i < 90 && Number.isNaN(gain); i++) {
      const ev = frame(sim, idle({ push: true, fwd: 1, run: true }));
      if (ev.some((e) => e.type === 'heave')) zRam = sim.ph.rock.translation().z;
      else if (!Number.isNaN(zRam) && sim.s.heaveT <= 0) gain = sim.ph.rock.translation().z - zRam;
    }
    assert.ok(!Number.isNaN(gain), 'no la embistió');
    assert.ok(gain > wOnly * 2, `embestida ${gain.toFixed(2)} m, con W ${wOnly.toFixed(2)} m`);
  });
});
