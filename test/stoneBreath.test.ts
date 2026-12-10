// La respiración de la piedra (audio/stoneBreath.ts): cuándo toma aire.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { StoneRhythm } from '../src/audio/stoneBreath.ts';
import { P } from '../src/config.ts';

const DT = 1 / 60, DUR = 2.6;

/** Él respira cada `every` s hasta `until`; devuelve cuándo empezó cada una. */
function run(seconds: number, every: number, until = Infinity, held = (_t: number) => true, here = (_t: number) => true) {
  const r = new StoneRhythm(), his: number[] = [], stone: number[] = [], k: number[] = [], holds: number[] = [], lifts: number[] = [];
  let last = 0, lastBreath = NaN;
  for (let t = 1; t < seconds; t += DT) {
    if (t < until && t - last >= every) his.push((last = t));
    const b = r.update(t, DT, held(t), here(t), last);
    if (b) {
      stone.push(t);
      if (b === 'last' && Number.isNaN(lastBreath)) lastBreath = t;
      r.started(t, 1.1, DUR);
    }
    k.push(r.k);
    if (r.holding) {
      holds.push(t);
      lifts.push(r.lift(t));
    }
  }
  return { his, stone, k, holds, lifts, lastBreath };
}
/** Cuánto después de la de él empezó cada una de la piedra. */
const lags = (r: ReturnType<typeof run>) => r.stone.map((s) => s - r.his.filter((h) => h <= s).at(-1)!);
const FULL = P.stoneSeconds + P.stoneStay;

describe('la piedra respira', () => {
  test('al principio va con la de él; después se atrasa', () => {
    const l = lags(run(FULL, 4.2));
    assert.ok(l[0] < 0.1 && l[1] < 0.2, `al principio ${l[0].toFixed(2)} y ${l[1].toFixed(2)} s`);
    assert.ok(l.at(-1)! > 1 && l.at(-1)! < 1.6, `al final ${l.at(-1)!.toFixed(2)} s`);
  });
  test('cuando él aguanta el aire, sigue', () => {
    const r = run(FULL, 4.2, P.stoneSeconds);
    assert.ok(r.stone.filter((t) => t > P.stoneSeconds + 3).length >= 2);
  });
  test('si él jadea, no se apura ni se pisa', () => {
    const { stone } = run(FULL, 1.4);
    assert.ok(stone.length > 6);
    for (let i = 1; i < stone.length; i++) assert.ok(stone[i] - stone[i - 1] >= DUR);
  });
  test('termina sola: aguanta el aire, llena, y vuelve todo', () => {
    const r = run(FULL + 60, 4.2);
    assert.ok(r.lastBreath > FULL && r.lastBreath < FULL + 8, `último aire a los ${r.lastBreath.toFixed(1)} s`);
    assert.ok(Math.abs(r.holds.length * DT - P.stoneHold) < 0.1, `aguanta ${(r.holds.length * DT).toFixed(2)} s`);
    assert.ok(Math.min(...r.lifts) > 0.99);
    assert.equal(r.k.at(-1), 0);
    assert.ok(r.stone.every((t) => t <= r.lastBreath));
  });
  test('no vuelve por un rato; después, sí', () => {
    const { stone, lastBreath } = run(FULL + P.stoneRest + 60, 4.2);
    const again = stone.find((t) => t > lastBreath)!;
    assert.ok(again > lastBreath + P.stoneRest && again < lastBreath + P.stoneRest + 25, `a los ${again}`);
  });
  test('al soltarla se corta en el acto; si se termina el tramo, se va de a poco', () => {
    const drop = run(45, 4.2, Infinity, (t) => t < 35);
    assert.equal(drop.k.at(-1), 0);
    assert.ok(drop.stone.every((t) => t < 35));
    const leave = run(37, 4.2, Infinity, () => true, (t) => t < 35);
    assert.ok(leave.k.at(-1)! > 0.6 && leave.k.at(-1)! < 0.9);
  });
  test('apoyar las manos un momento no gasta el episodio', () => {
    const r = run(40, 4.2, Infinity, (t) => t < 5 || t > 8);
    assert.ok(r.stone.length > 0);
  });
});
