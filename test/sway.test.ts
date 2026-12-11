// El vaivén (push.ts, updateSway): un escalón en la rampa, donde con W no alcanza.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { smoothstep } from '../src/player/state.ts';
import { segmentStarts } from '../src/world/course.ts';
import { setTerrain } from '../src/world/terrain.ts';
import { frame, idle, simAtRock, useTerrain } from './harness.ts';

const ramp = await useTerrain('ramp');
const EDGE = segmentStarts()[5].z + 8;
setTerrain({
  ...ramp,
  heightAt: (x, z) => {
    const d = z - EDGE;
    return ramp.heightAt(x, z) + 1.1 * smoothstep(-0.6, 0.6, d) * (1 - smoothstep(1.2, 8, d))
      - 0.3 * smoothstep(-2.6, -1.2, d) * (1 - smoothstep(-0.7, 0.1, d));
  },
  swayAt: (_x, z) => z > EDGE - 5 && z < EDGE + 2.5,
});

/** Empuja 90 s como diga `how`; corta si pasa el escalón o la pierde. */
function climb(how: 'w' | 'vaivén' | 'a destiempo') {
  const sim = simAtRock(0, EDGE - 4);
  const { s, ph } = sim;
  let let_ = false, wait = 0, go = 0, sways = 0, escaped = false, passed = false;
  for (let f = 0; f < 90 * 30 && !escaped && !passed; f++) {
    s.fatigue = 0.3;
    let push = true, body = false;
    if (how !== 'w') {
      if (let_) {
        push = false;
        // A tiempo: cuando ya dio la vuelta. A destiempo: mientras se viene.
        const when = how === 'vaivén' ? s.swayPeak > 0.04 && s.rockSpeedAlong > -0.03 : s.swaying && s.rockSpeedAlong < -0.15;
        wait = when ? wait + 1 : 0;
        if (wait > (how === 'vaivén' ? 5 : 0)) { let_ = false; go = 0; wait = 0; }
      } else {
        go++;
        body = s.sway >= 0.99 && go > 3 && go < 8;
        if (s.swayStuck > 0.45 || (s.sway > 0 && go > 12 && s.rockSpeedAlong < 0.05)) let_ = true;
      }
    }
    for (const e of frame(sim, idle({ push, body }))) {
      if (e.type === 'sway') sways++;
      if (e.type === 'escape') escaped = true;
    }
    passed = ph.rock.translation().z > EDGE + 3;
  }
  return { passed, escaped, sways };
}

describe('el vaivén', () => {
  test('con W sola no pasa el escalón, ni la pierde', () => {
    const r = climb('w');
    assert.equal(r.passed, false);
    assert.equal(r.escaped, false);
  });
  test('soltando y empujando a tiempo, y con el hombro, pasa', () => {
    const r = climb('vaivén');
    assert.equal(r.escaped, false);
    assert.ok(r.sways >= 1);
    assert.equal(r.passed, true, `no pasó (${r.sways} a tiempo)`);
  });
  test('empujar mientras todavía se viene no junta envión, ni la pierde', () => {
    const r = climb('a destiempo');
    assert.equal(r.sways, 0);
    assert.equal(r.escaped, false);
  });
});
