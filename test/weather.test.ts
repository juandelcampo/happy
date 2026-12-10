// El clima cambia cómo se juega: sol abajo, ráfagas arriba, resbalones con
// la lluvia.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { P } from '../src/config.ts';
import { advanceSteps, updateFatigue } from '../src/player/body.ts';
import { type SimEvent, createPlayerState } from '../src/player/state.ts';
import { mountainTerrain } from '../src/world/mountain.ts';
import { setTerrain, terrain } from '../src/world/terrain.ts';
import { resetWeather, updateWeather, weather } from '../src/world/weather.ts';
import { settings } from '../src/settings.ts';

// Las medidas de las pruebas se tomaron con estos multiplicadores (la normal
// hasta el 2026-12-09, hoy la difícil).
settings.difficulty = 'dificil';

setTerrain(mountainTerrain());
const clouds = terrain().clouds!;

function settle(h: number, seconds = 120) {
  resetWeather();
  for (let t = 0; t < seconds; t += 0.1) updateWeather(h, 0.1);
  return weather();
}

test('el sol pega abajo, en el desierto, y no arriba', () => {
  assert.ok(settle(5).heat > 0.8, `abajo ${weather().heat}`);
  assert.ok(settle(clouds.bottom * 0.6).heat < 0.05, `más arriba ${weather().heat}`);
});

test('las ráfagas empujan solo arriba, y no todo el tiempo', () => {
  let maxLow = 0;
  resetWeather();
  for (let t = 0; t < 300; t += 0.1) { updateWeather(clouds.bottom, 0.1); maxLow = Math.max(maxLow, weather().gust); }
  assert.equal(maxLow, 0, 'en la ladera no empuja');
  let maxHigh = 0, calm = 0, n = 0;
  resetWeather();
  for (let t = 0; t < 300; t += 0.1) {
    updateWeather(clouds.top + 80, 0.1);
    if (t < 60) continue;
    maxHigh = Math.max(maxHigh, weather().gust);
    if (weather().gust < 0.05) calm++;
    n++;
  }
  assert.ok(maxHigh > 0.7, `arriba ${maxHigh}`);
  assert.ok(calm / n > 0.4, `entre ráfagas hay calma (${calm / n})`);
});

test('con el sol se cansa más empujando igual', () => {
  const run = (h: number) => {
    settle(h);
    const s = createPlayerState();
    s.phase = 'contact';
    s.pushing = true;
    s.effort = P.aerobic * 0.9; // a la sombra, esto no cansa
    for (let t = 0; t < 30; t += 0.1) updateFatigue(s, 0.1);
    return s.fatigue;
  };
  assert.equal(run(clouds.bottom * 0.6), 0);
  assert.ok(run(5) > 0.01);
});

test('empujando a fondo en el barro, a veces resbala un pie; en seco, nunca', () => {
  const slips = (wet: number) => {
    resetWeather();
    weather().wet = wet;
    const s = createPlayerState();
    s.phase = 'contact';
    s.pushing = true;
    s.strain = 1;
    s.slopeDeg = 25;
    let n = 0;
    for (let k = 0; k < 400; k++) {
      const ev: SimEvent[] = [];
      advanceSteps(s, P.stepLength, ev);
      if (ev.some((e) => e.type === 'footSlip')) n++;
      s.footSlip = 0;
    }
    return n;
  };
  assert.equal(slips(0), 0);
  const wet = slips(1);
  assert.ok(wet > 5 && wet < 80, `mojado ${wet} de 400 pasos`);
});
