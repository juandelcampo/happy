// Llegar al límite deja secuelas: se recupera más lento que si se paró
// antes, y mientras dura, las manos agarran peor y se lastiman más.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { P } from '../src/config.ts';
import { updateFatigue } from '../src/player/body.ts';
import { createPlayerState, tiredness } from '../src/player/state.ts';
import { updateWear } from '../src/player/wear.ts';

function walkFor(s: ReturnType<typeof createPlayerState>, seconds: number) {
  s.phase = 'walking';
  for (let t = 0; t < seconds; t += 0.1) updateFatigue(s, 0.1);
}

test('agotarse marca el límite, y se pasa con el tiempo', () => {
  const s = createPlayerState();
  s.fatigue = 1;
  s.exhausted = true;
  updateFatigue(s, 0.1);
  assert.equal(s.spent, 1);
  s.exhausted = false;
  walkFor(s, P.spentSeconds * 1.2);
  assert.equal(s.spent, 0);
});

test('llegado al límite, se recupera más lento que si paró antes', () => {
  const stopped = createPlayerState();
  stopped.fatigue = 0.9;
  const spent = createPlayerState();
  spent.fatigue = 0.9;
  spent.spent = 1;
  walkFor(stopped, 10);
  walkFor(spent, 10);
  assert.ok(spent.fatigue > stopped.fatigue + 0.1, `${spent.fatigue} vs ${stopped.fatigue}`);
});

test('descansado y sin haber llegado al límite, nada', () => {
  const s = createPlayerState();
  s.fatigue = 0.5;
  assert.equal(tiredness(s), 0);
});

test('al límite, las manos se lastiman más', () => {
  const hurt = (spent: number) => {
    const s = createPlayerState();
    s.phase = 'contact';
    s.grips[0].planted = s.grips[1].planted = true;
    s.forceL = s.forceR = P.handForce;
    s.dirt = [1, 1];
    s.fatigue = 0.6;
    s.spent = spent;
    for (let t = 0; t < 60; t += 0.1) updateWear(s, [], 0.1);
    return s.wound[0];
  };
  assert.ok(hurt(1) > hurt(0) * 1.5, `${hurt(1)} vs ${hurt(0)}`);
});
