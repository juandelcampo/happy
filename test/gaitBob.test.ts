// El bamboleo al andar: abajo al pisar, cargado sobre la pierna apoyada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaitBob } from '../src/player/body.ts';

test('baja al pisar, sube entre pisadas, y corriendo más', () => {
  for (const run of [0, 1]) {
    for (const foot of [0, Math.PI, 2 * Math.PI, 3 * Math.PI]) {
      assert.ok(gaitBob(foot + 0.3, run).y < gaitBob(foot + 1.9, run).y - 0.02);
    }
  }
  assert.ok(gaitBob(0.4, 1).y < gaitBob(0.4, 0).y * 1.5);
});

test('se carga sobre la pierna apoyada (0: izquierda; π: derecha) y se ladea con ella', () => {
  const l = gaitBob(Math.PI / 2, 0), r = gaitBob(1.5 * Math.PI, 0);
  assert.ok(l.side < 0 && l.roll > 0);
  assert.ok(r.side > 0 && r.roll < 0);
});
