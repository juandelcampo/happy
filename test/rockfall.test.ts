// Desprendimientos: avisan, nunca caen cerca del cuerpo ni de la piedra, y
// lo que queda en el camino deja lugar para pasar.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useTerrain } from './harness.ts';
import { createPhysics, placeRock } from '../src/physics.ts';
import { FALLEN, Rockfall } from '../src/world/rockfall.ts';

await useTerrain('mountain');
const ph = createPhysics();
const rf = new Rockfall(1);
const DT = 1 / 30;
const far = { x: 1e4, z: 1e4 };

function runFor(seconds: number, player = far, rock = far, landing = -1) {
  const sounds: string[] = [];
  for (let t = 0; t < seconds; t += DT) {
    rf.update(DT, ph, player, rock, landing);
    sounds.push(...rf.sounds.map((s) => s.type));
    ph.world.step();
  }
  return sounds;
}

test('5 o 6 desprendimientos a lo largo del camino, al pie de una pared, separados', () => {
  assert.ok(rf.sites.length >= 5 && rf.sites.length <= 6, `${rf.sites.length} lugares`);
  for (const s of rf.sites) assert.ok(s.src > s.foot && s.foot > 4, `pie ${s.foot}, fuente ${s.src}`);
  for (let i = 1; i < rf.sites.length; i++) assert.ok(rf.sites[i].plan.s - rf.sites[i - 1].plan.s >= 110, 'separados');
  assert.ok(rf.sites.some((s) => s.plan.trigger === 'approach'), 'alguno al acercarse');
  // Cada subida, otros lugares.
  const other = new Rockfall(2);
  assert.notDeepEqual(other.sites.map((s) => Math.round(s.plan.s)), rf.sites.map((s) => Math.round(s.plan.s)));
});

test('avisa antes de caer, y lo que queda deja la mitad de afuera libre', () => {
  for (const site of rf.sites) {
    placeRock(ph, site.x + site.tx * 40, site.z + site.tz * 40);
    rf.fireNearest(site.x, site.z);
    const first = runFor(1);
    assert.equal(first[0], 'crack', 'primero el crujido');
    assert.ok(!first.includes('hit'), 'en el primer segundo todavía no pega nada grande');
    runFor(30);
    for (const r of rf.rocks.filter((r) => r.site === site && (r.role === 'big' || r.role === 'move'))) {
      assert.ok(r.settled && r.body, `${r.role} quieta y con cuerpo`);
      const inward = (r.x - site.x) * site.ix + (r.z - site.z) * site.iz;
      // El centro de la cornisa es 0; la pared, site.foot. Del borde de la piedra
      // hacia afuera queda lugar para la piedra del jugador.
      assert.ok(inward - r.r > 0, `${r.role}: adentro ${inward.toFixed(1)} (r ${r.r.toFixed(2)})`);
      assert.ok(inward + r.r < site.foot + 0.5, `${r.role}: contra la pared`);
    }
  }
  const stay = rf.sites.reduce((n, s) => n + s.plan.rocks.filter((r) => r === 'big' || r === 'move').length, 0);
  assert.equal(FALLEN.length, stay, `quedaron ${FALLEN.length} en el camino (de ${stay})`);
});

test('no cae con el cuerpo o la piedra cerca, a lo largo de la cornisa', () => {
  rf.reset(ph, 1);
  const site = rf.sites.find((s) => s.plan.trigger === 'approach')!;
  // El jugador justo ahí: no se dispara aunque esté "acercándose".
  const here = { x: site.x - site.tx * 2, z: site.z - site.tz * 2 };
  runFor(5, here, here);
  assert.equal(site.fired, false);
});

test('se guarda y se recupera dónde quedaron', () => {
  const saved = rf.save();
  rf.restore(saved, ph);
  assert.equal(rf.save().rocks.length, saved.rocks.length);
  rf.restore(undefined, ph);
  assert.equal(FALLEN.length, 0);
});
