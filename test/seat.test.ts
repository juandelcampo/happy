// Dejar la piedra sola (push.ts): en lo tendido se queda; en lo empinado cede
// despacio, con tiempo de volver a agarrarla.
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
  let grab = 0, far = 0;
  for (let t = 0; t < seconds; t += 1 / 30) {
    frame(sim, idle());
    const r = sim.ph.rock.translation();
    far = Math.hypot(r.x - a.x, r.z - a.z);
    if (canEngage(sim.s, sim.ph) && grab >= t - 0.05) grab = t;
  }
  return { sim, far, grab };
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

  it('en 20° cede: hay varios segundos para agarrarla, y al final se va', () => {
    const { far, grab } = leave(5, 25);
    assert.ok(grab > P.yieldSeconds * 0.6, `solo ${grab.toFixed(1)} s`);
    assert.ok(far > 3, `quedó a ${far.toFixed(1)} m`);
  });
});
