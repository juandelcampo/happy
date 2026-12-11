// Caer rodando: los golpes avisan hacia dónde iba el cuerpo, no son todos
// iguales, y la caída termina.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimEvent } from '../src/player/state.ts';
import { startTumble } from '../src/player/walk.ts';
import { groundSlope } from '../src/world/terrain.ts';
import { frame, idle, simWalking, useTerrain } from './harness.ts';

test('cayendo rodando: golpes distintos, con dirección, y al final queda quieto', async () => {
  const T = await useTerrain('ramp');
  const { x, z } = T.start;
  const hits: Extract<SimEvent, { type: 'hit' }>[] = [];
  // Los golpes son al azar: varias caídas.
  for (let n = 0; n < 8; n++) {
    const sim = simWalking(x, z + 40, x, z + 30, 0);
    const g = groundSlope(sim.s.pos.x, sim.s.pos.z, 0.6);
    startTumble(sim.s, []);
    sim.s.slide = { x: g.downX * 9, z: g.downZ * 9 };
    let t = 0;
    for (; t < 30 && sim.s.tumble > 0; t += 1 / 30) for (const e of frame(sim, idle())) if (e.type === 'hit') hits.push(e);
    assert.ok(t < 30, 'nunca dejó de rodar');
  }
  assert.ok(hits.length >= 8, `solo ${hits.length} golpes`);
  for (const h of hits) {
    assert.ok(h.strength > 0 && h.strength <= 1);
    assert.ok(Math.abs(Math.hypot(h.x ?? 0, h.z ?? 0) - 1) < 0.01, 'el golpe no dice hacia dónde iba');
  }
  assert.ok(new Set(hits.map((h) => h.strength.toFixed(2))).size > 1, 'todos los golpes iguales');
});

test('sin suelo no hay golpe hasta llegar abajo', async () => {
  const T = await useTerrain('ramp');
  const sim = simWalking(T.start.x, T.start.z + 40, T.start.x, T.start.z + 30, 0);
  const first: SimEvent[] = [];
  startTumble(sim.s, first, true);
  assert.deepEqual(first.map((e) => e.type), ['fall']);
  sim.s.hop = 8;
  sim.s.slide = { x: 1.5, z: 0 };
  let t = 0, hit: SimEvent | undefined;
  for (; t < 5 && !hit; t += 1 / 30) hit = frame(sim, idle()).find((e) => e.type === 'hit');
  assert.ok(hit?.type === 'hit');
  assert.ok(t > 1, `pegó a los ${t.toFixed(2)} s, cayendo de 8 m`);
  assert.ok(hit.strength > 0.9, 'de 8 m, a fondo');
});
