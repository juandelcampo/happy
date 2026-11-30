// Las manos se gastan: primero tierra, después heridas, y queda la cicatriz.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { P } from '../src/config.ts';
import { createPlayerState } from '../src/player/state.ts';
import { updateWear } from '../src/player/wear.ts';

function pushing(force: number) {
  const s = createPlayerState();
  s.phase = 'contact';
  s.grips[0].planted = s.grips[1].planted = true;
  s.forceL = s.forceR = force * P.handForce;
  return s;
}

function tick(s: ReturnType<typeof createPlayerState>, seconds: number) {
  for (let t = 0; t < seconds; t += 0.1) updateWear(s, [], 0.1);
}

test('apoyar ensucia las dos manos, al ritmo de dirtSeconds', () => {
  const s = pushing(0.1);
  tick(s, P.dirtSeconds / 2);
  for (const d of s.dirt) assert.ok(Math.abs(d - 0.5) < 0.01, `tierra ${d}`);
  tick(s, P.dirtSeconds);
  assert.deepEqual(s.dirt, [1, 1]);
});

test('con poca fuerza ensucia pero no lastima', () => {
  const s = pushing(P.woundFrom * 0.9);
  tick(s, P.dirtSeconds * 2);
  assert.deepEqual(s.wound, [0, 0]);
});

test('con las manos limpias, empujar a fondo todavía no lastima', () => {
  const s = pushing(1);
  tick(s, P.dirtSeconds * P.woundAfterDirt * 0.9);
  assert.deepEqual(s.wound, [0, 0]);
});

test('sucias y a fondo, se lastiman y queda cicatriz', () => {
  const s = pushing(1);
  s.dirt = [1, 1];
  tick(s, P.woundSeconds / 2);
  for (const w of s.wound) assert.ok(w > 0.3 && w <= 1, `herida ${w}`);
  for (let i = 0; i < 2; i++) assert.ok(Math.abs(s.scar[i] - s.wound[i] * P.woundScar) < 1e-9);
});

test('lejos de la piedra la herida cierra, pero nunca por debajo de la cicatriz', () => {
  const s = createPlayerState();
  s.phase = 'walking';
  s.wound = [0.8, 0.4];
  s.scar = [0.5, 0.1];
  tick(s, P.healSeconds * 2);
  assert.deepEqual(s.wound, [0.5, 0.1]);
});

test('reacomodar una mano raspa solo esa mano', () => {
  const s = pushing(0);
  s.dirt = [1, 1];
  updateWear(s, [], 0.01);
  s.grips[0].planted = false;
  updateWear(s, [], 0.01);
  assert.ok(Math.abs(s.wound[0] - P.regripScrape) < 1e-9, `izq ${s.wound[0]}`);
  assert.equal(s.wound[1], 0);
});

test('atajar la piedra lastima más cuanto más rápido venía', () => {
  const hit = (strength: number) => {
    const s = createPlayerState();
    s.dirt = [1, 1];
    updateWear(s, [{ type: 'catch', strength }], 0.01);
    return s.wound[0];
  };
  assert.ok(hit(1) > hit(0.3));
  assert.ok(Math.abs(hit(1) - P.catchScrape) < 1e-9);
  assert.equal(hit(5), hit(1.5), 'se satura en 1,5');
});
