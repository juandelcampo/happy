// Lo que el audio lee de la piedra (rockContacts → RockFeel), en la rampa.
// Regresión: Rapier devuelve contactImpulse 0 contra el heightfield, así que
// sin piedritas debajo la piedra parecía estar en el aire y el crujido de
// rodar se apagaba al rato de empujar. La carga sale de los eventos de fuerza.
// Medido: carga quieta 1,00; contacto 0,999 empujando; 1,1–1,8 golpes/s
// (con el umbral de golpe viejo, 0,35 pesos, daba 3–3,4: sonaba a martillazos).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PHYSICS_DT, rockContacts, stepPhysics, useBareTerrain } from '../src/physics.ts';
import { segmentStarts } from '../src/world/course.ts';
import { idle, run, simAtRock, useTerrain } from './harness.ts';

await useTerrain('ramp');

const SEG = (i: number) => segmentStarts()[i].z;

describe('la piedra siente el suelo', () => {
  test('quieta sobre el terreno pelado (sin piedritas) carga su propio peso', () => {
    const { ph } = simAtRock(0, SEG(1) + 4);
    useBareTerrain(ph, true);
    assert.equal(ph.pebbles.length, 0);
    for (let i = 0; i < 60; i++) stepPhysics(ph);
    let sum = 0, touched = 0;
    for (let i = 0; i < 60; i++) {
      stepPhysics(ph);
      const c = rockContacts(ph);
      sum += c.impulse / PHYSICS_DT / (ph.rock.mass() * 9.81);
      if (c.touching.has(ph.terrain.handle)) touched++;
    }
    const load = sum / 60;
    assert.ok(load > 0.8 && load < 1.2, `carga media ${load.toFixed(2)} pesos`);
    assert.equal(touched, 60, 'el terreno no aparece entre los contactos');
  });

  const cases = [
    { name: 'suave 8°, sin piedritas', seg: 1, bare: true },
    { name: 'pedregal 14°, con piedritas', seg: 3, bare: false },
    { name: 'fuerte 28°, sin piedritas', seg: 7, bare: true },
  ];
  for (const c of cases) {
    test(`${c.name}: empujando un minuto sigue apoyada, sin golpes de más`, () => {
      const sim = simAtRock(0, SEG(c.seg) + 4);
      if (c.bare) useBareTerrain(sim.ph, true);
      let cont = 0, n = 0, worst = 1;
      let first = true;
      run(sim, 60, () => {
        // Antes del primer cuadro RockFeel todavía no leyó nada.
        if (!first) {
          cont += sim.feel.contact;
          worst = Math.min(worst, sim.feel.contact);
          n++;
        }
        first = false;
        return idle({ push: true });
      });
      assert.equal(sim.s.phase, 'contact');
      assert.ok(cont / n > 0.95, `apoyada solo ${(100 * cont / n).toFixed(0)} % del tiempo`);
      // Antes del arreglo se quedaba en 0 (en el aire) por decenas de segundos.
      assert.ok(worst > 0, 'en algún momento la dio por en el aire');
      const perSecond = sim.hits.length / 60;
      assert.ok(perSecond < 2.5, `${perSecond.toFixed(1)} golpes/s: suena a martillazos`);
    });
  }
});
