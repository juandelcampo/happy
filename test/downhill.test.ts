// En bajada: empujándola se embala y se va sola; soltando W a tiempo, no.
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { placeAtRock } from '../src/player/push.ts';
import { type Sim, frame, idle, simAtRock, useTerrain } from './harness.ts';

/** Baja la rampa de 20° (z 112 a 150) `seconds` s, con W cuando dice `push`. */
function down(seconds: number, push: (sim: Sim) => boolean) {
  const sim = simAtRock(0, 140);
  placeAtRock(sim.s, sim.ph, 0);
  const from = sim.ph.rock.translation().z;
  let escaped = false;
  for (let t = 0; t < seconds && !escaped; t += 1 / 30) escaped = frame(sim, idle({ push: push(sim) })).some((e) => e.type === 'escape');
  return { sim, escaped, moved: from - sim.ph.rock.translation().z };
}

describe('en bajada', () => {
  before(() => useTerrain('ramp'));

  it('con W apretada se embala y se va sola, para adelante', () => {
    const { sim, escaped } = down(15, () => true);
    assert.ok(escaped);
    assert.equal(sim.s.lastEscape, 'downhill');
    const at = sim.ph.rock.translation().z;
    for (let i = 0; i < 60; i++) frame(sim, idle());
    assert.ok(at - sim.ph.rock.translation().z > 2, 'no siguió rodando');
  });

  it('soltando W a tiempo, se la baja sin perderla', () => {
    let go = true;
    const r = down(15, ({ s }) => (go = s.rockSpeedAlong > 1.2 ? false : s.rockSpeedAlong < 0.4 ? true : go));
    assert.equal(r.escaped, false, `se fue (${r.sim.s.lastEscape})`);
    assert.ok(r.moved > 3, `bajó ${r.moved.toFixed(1)} m`);
  });
});
