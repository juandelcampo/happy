// La ladera tira (P.sideHill): donde manda el terreno, la piedra se va para
// donde cae el suelo de costado, según cuánto cae; en lo parejo, no.
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { P } from '../src/config.ts';
import { segmentStarts } from '../src/world/course.ts';
import { setTerrain } from '../src/world/terrain.ts';
import { frame, idle, simAtRock, useTerrain } from './harness.ts';

const ramp = await useTerrain('ramp');
// (En el juego está apagada: acá se prueba prendida, con los valores con que se midió.)
Object.assign(P, { veer: 1, veerLose: 0.6, veerTime: 1.6 });
afterEach(() => { P.sideHill = 1; });

/** Empuja 5 s con el suelo cayendo `deg` grados hacia +x. */
function across(deg: number, follow = false) {
  const k = Math.tan((deg * Math.PI) / 180);
  setTerrain({ ...ramp, heightAt: (x, z) => ramp.heightAt(0, z) - k * x, sideHillAt: () => 1 });
  const sim = simAtRock(0, segmentStarts()[5].z + 3);
  let side = 0, worst = 0, veer = 0, escaped = false;
  for (let f = 0; f < 150 && !escaped; f++) {
    const s = sim.s;
    const strafe = follow && Math.abs(s.side) > 0.08 ? -Math.sign(s.side) : 0;
    escaped = frame(sim, idle({ push: true, strafe })).some((e) => e.type === 'escape');
    if (Math.abs(s.side) > worst) { worst = Math.abs(s.side); side = s.side; }
    veer = Math.max(veer, s.veer);
  }
  return { side, worst, veer, escaped, yaw: sim.s.bodyYaw };
}

describe('la ladera tira', () => {
  test('en lo parejo, como siempre', () => {
    const r = across(0);
    assert.equal(r.veer, 0);
    assert.ok(r.worst < 1e-3, `corrido ${r.worst}`);
  });
  test('se va cuesta abajo y el cuerpo queda del lado de arriba, sea cual sea', () => {
    // Empuja hacia +z: su derecha es −x. El suelo cae a +x, así que él queda a la derecha (+).
    assert.ok(across(9).side > 0.2, 'cae a +x');
    assert.ok(across(-9).side < -0.2, 'cae a −x');
  });
  test('siguiéndola con A/D, se la tiene', () => {
    const r = across(9, true);
    assert.equal(r.escaped, false);
    assert.ok(r.worst < 0.5, `corrido ${r.worst.toFixed(2)}`);
  });
  test('en 0, el cuerpo la sigue solo', () => {
    P.sideHill = 0;
    assert.ok(across(9).worst < 1e-3);
  });
});
