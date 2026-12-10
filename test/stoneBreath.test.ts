// La respiración de la piedra cuando uno se aleja (audio/stoneBreath.ts): cuándo toma aire.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { StoneRhythm, stoneReach } from '../src/audio/stoneBreath.ts';

const DT = 1 / 60, DUR = 2.6;

/** Él respira cada `every` s hasta `until`; `away`: lo lejos que está (0..1). */
function run(seconds: number, away: (t: number) => number, every = 4.2, until = Infinity) {
  const r = new StoneRhythm(), his: number[] = [], stone: { t: number }[] = [];
  let last = 0;
  for (let t = 1; t < seconds; t += DT) {
    if (t < until && t - last >= every) his.push((last = t));
    if (r.update(t, away(t) > 0.12, away(t), last)) {
      stone.push({ t });
      r.started(t, 1.1, DUR);
    }
  }
  return { his, stone };
}
/** Cuánto después de la de él empezó cada una de la piedra. */
const lags = (r: ReturnType<typeof run>) => r.stone.map((s) => s.t - r.his.filter((h) => h <= s.t).at(-1)!);

describe('la piedra respira', () => {
  test('cuanto más lejos, más brilla; pero al acercarse crece más rápido de lo que se apaga', () => {
    for (let d = 5; d < 119; d++) {
      assert.ok(stoneReach(d + 1) > stoneReach(d));
      assert.ok(stoneReach(d) / d > stoneReach(d + 1) / (d + 1)); // (en la pantalla, 1/d)
    }
  });
  test('cerca, nada', () => {
    assert.equal(run(60, () => 0.05).stone.length, 0);
  });
  test('apenas lejos va con la de él; más lejos, se atrasa', () => {
    const near = lags(run(30, () => 0.2)), far = lags(run(60, () => 1));
    assert.ok(Math.max(...near) < 0.1, `cerca ${Math.max(...near).toFixed(2)} s`);
    assert.ok(far.at(-1)! > 1 && far.at(-1)! < 1.6, `lejos ${far.at(-1)!.toFixed(2)} s`);
  });
  test('si él no respira, sigue; si jadea, no se apura ni se pisa', () => {
    assert.ok(run(60, () => 1, 4.2, 20).stone.filter((s) => s.t > 25).length >= 5);
    const { stone } = run(60, () => 1, 1.4);
    for (let i = 1; i < stone.length; i++) assert.ok(stone[i].t - stone[i - 1].t >= DUR);
  });
  test('no se corta: respira seguido, sin silencios largos', () => {
    const { stone } = run(180, () => 1);
    for (let i = 1; i < stone.length; i++) assert.ok(stone[i].t - stone[i - 1].t - DUR < 4, `calló ${(stone[i].t - stone[i - 1].t - DUR).toFixed(1)} s`);
  });
  test('al tocarla se calla, y al alejarse vuelve', () => {
    const { stone } = run(120, (t) => (t < 50 || t > 70 ? 1 : 0));
    assert.ok(!stone.some((s) => s.t > 50 && s.t < 70));
    assert.ok(stone.some((s) => s.t > 70 && s.t < 78));
  });
});
