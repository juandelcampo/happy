// Empuje, anclaje, atajar y correa en la rampa de prueba (?rampa): tramos de
// pendiente conocida, así los números no dependen de la montaña generada.
// Los umbrales dejan margen respecto de lo medido (tools/sim.ts, anchor-stats,
// catch-leash); si un cambio de diseño los mueve a propósito, se ajustan acá.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createPhysics } from '../src/physics.ts';
import { segmentStarts } from '../src/world/course.ts';
import { groundSlope } from '../src/world/terrain.ts';
import { DT, type Sim, frame, idle, run, simAtRock, simWalking, useTerrain } from './harness.ts';

await useTerrain('ramp');

const SEG = (i: number) => segmentStarts()[i].z;

describe('empujar sin soltar', () => {
  // Medido: 0,40 / 0,28 / 0,26 / 0,20 m/s. Mínimo ≈ 60 % de eso.
  const cases = [
    { name: 'pendiente suave 8°', seg: 1, minV: 0.24 },
    { name: 'pedregal 14°', seg: 3, minV: 0.17 },
    { name: 'resalte 20°', seg: 5, minV: 0.15 },
    { name: 'fuerte 28°', seg: 7, minV: 0.12 },
  ];
  for (const c of cases) {
    test(`${c.name}: sube a más de ${c.minV} m/s sin que se escape`, () => {
      const sim = simAtRock(0, SEG(c.seg) + 4);
      const z0 = sim.ph.rock.translation().z;
      const ev = run(sim, 15, () => idle({ push: true }));
      assert.equal(ev.filter((e) => e.type === 'escape').length, 0, 'se escapó');
      assert.equal(sim.s.phase, 'contact');
      const v = (sim.ph.rock.translation().z - z0) / 15;
      assert.ok(v > c.minV, `velocidad ${v.toFixed(2)} m/s`);
      assert.ok(v < 1.2, `demasiado fácil: ${v.toFixed(2)} m/s`);
      assert.ok(sim.s.fatigue > 0 && sim.s.fatigue < 0.3, `cansancio ${sim.s.fatigue.toFixed(2)}`);
    });
  }

  test('cuanto más empinado, más lento', () => {
    const v = [1, 3, 5, 7].map((seg) => {
      const sim = simAtRock(0, SEG(seg) + 4);
      const z0 = sim.ph.rock.translation().z;
      run(sim, 10, () => idle({ push: true }));
      return sim.ph.rock.translation().z - z0;
    });
    for (let i = 1; i < v.length; i++) assert.ok(v[i] < v[i - 1], `avances ${v.map((x) => x.toFixed(2)).join(' > ')}`);
  });
});

describe('soltar W en pendiente', () => {
  // Empuja 3 s, suelta, y mira 6 s más. Medido con tools/anchor-stats.ts:
  // nunca se escapa; ancla 27/33 en 8°, 8/24 en 14°, 18/30 en 20°, 0/33 en 28°.
  const cases = [
    { name: 'suave 8°', seg: 1, minAnchored: 0.5 },
    { name: 'pedregal 14°', seg: 3, minAnchored: 0 },
    { name: 'resalte 20°', seg: 5, minAnchored: 0.3 },
    { name: 'fuerte 28°', seg: 7, minAnchored: 0 },
  ];
  for (const c of cases) {
    test(`${c.name}: la piedra no se escapa al soltar`, () => {
      const ph = createPhysics();
      let anchored = 0, n = 0;
      for (const dz of [5, 12, 19]) {
        for (const x of [-1.5, 0, 1.5]) {
          const sim = simAtRock(x, SEG(c.seg) + dz, { ph });
          let was = false;
          run(sim, 9, (m) => {
            if (m.s.anchored) was = true;
            return m.s.phase === 'slipping' ? null : idle({ push: m.t < 3 });
          });
          assert.notEqual(sim.s.phase, 'slipping', `se escapó en x=${x}, +${dz} m`);
          n++;
          if (was || sim.s.anchored) anchored++;
        }
      }
      assert.ok(anchored / n >= c.minAnchored, `ancló ${anchored}/${n}`);
    });
  }
});

describe('dejarse arrastrar', () => {
  // Algo la lleva cuesta abajo 2 s (más de lo que las manos frenan) sin
  // empujar: se le va de a poco. Al soltar W, en cambio, se acomoda para
  // atrás frenando y no cuenta (arriba: "soltar W en pendiente").
  test('si la piedra baja sin que la frene, se le va', () => {
    const ph = createPhysics();
    let gone = 0;
    for (const x of [-1.5, 0, 1.5]) {
      const sim = simAtRock(x, SEG(1) + 12, { ph });
      run(sim, 6, (m) => {
        if (m.s.phase === 'slipping') return null;
        const shove = m.t > 1 && m.t < 3;
        if (shove) {
          const r = m.ph.rock.translation(), g = groundSlope(r.x, r.z, 1.6), k = m.ph.rock.mass() * 6;
          m.ph.rock.resetForces(true);
          m.ph.rock.addForce({ x: g.downX * k, y: 0, z: g.downZ * k }, true);
        } else m.ph.rock.resetForces(true);
        return idle();
      });
      // De a poco (dragged) o, si la cara en que arranca apoyada la deja
      // rodar más rápido, de una (released): de las dos maneras se le va.
      if (sim.s.lastEscape === 'dragged' || sim.s.lastEscape === 'released') gone++;
    }
    assert.equal(gone, 3, `se le fue ${gone}/3`);
  });
});

describe('atajar la piedra que baja', () => {
  // Piedra bajando la pendiente suave a v0; el jugador 2,7 m abajo, mirándola.
  function rolling(v0: number): Sim {
    const sim = simWalking(0, 35, 0, 32.3, Math.PI);
    sim.ph.rock.setLinvel({ x: 0, y: -v0 * Math.sin(0.14), z: -v0 }, true);
    return sim;
  }

  for (const v0 of [0.8, 1.5]) {
    test(`a ${v0} m/s se ataja y queda en contacto`, () => {
      const sim = rolling(v0);
      const ev = run(sim, 3, () => idle({ push: true }));
      assert.ok(ev.some((e) => e.type === 'catch'), `eventos: ${ev.map((e) => e.type).join(', ')}`);
      assert.equal(sim.s.phase, 'contact');
      // (Según la cara en que arranca, a los 3 s queda entre ~0,2 y ~0,8 m/s.)
      assert.ok(sim.s.rockSpeed < 0.85, `sigue a ${sim.s.rockSpeed.toFixed(2)} m/s`);
    });
  }

  test('a 3,5 m/s te tira y sigue de largo', () => {
    const sim = rolling(3.5);
    const ev = run(sim, 3, () => idle({ push: true }));
    assert.ok(ev.some((e) => e.type === 'knocked'), `eventos: ${ev.map((e) => e.type).join(', ')}`);
    assert.ok(!ev.some((e) => e.type === 'catch'));
    assert.equal(sim.s.phase, 'walking');
  });
});

describe('la correa', () => {
  test('alejarse sin parar frena, termina en blanco y te devuelve a la piedra', () => {
    const sim = simWalking(0, 6, 0, 8, Math.PI, { leash: true, settle: 60 });
    const l = sim.leash!;
    let maxWhite = 0, slowest = Infinity, lastZ = sim.s.pos.z;
    for (let f = 0; f < 120 / DT && sim.leashReturns === 0; f++) {
      frame(sim, idle({ fwd: l.phase === 'out' || l.phase === 'hold' ? 0 : 1 }));
      maxWhite = Math.max(maxWhite, l.white);
      if (l.phase === 'none' && f > 30) slowest = Math.min(slowest, (sim.s.pos.z - lastZ) / DT);
      lastZ = sim.s.pos.z;
    }
    // Medido: vuelve a los 47 s, a 45 m, caminando a 0,28 m/s al final.
    assert.equal(sim.leashReturns, 1, 'nunca volvió');
    assert.ok(sim.t > 25 && sim.t < 80, `volvió a los ${sim.t.toFixed(1)} s`);
    assert.equal(maxWhite, 1, 'no llegó al blanco');
    assert.ok(slowest < 0.6, `nunca frenó: ${slowest.toFixed(2)} m/s`);
    assert.equal(sim.s.phase, 'contact');
  });

  test('acercarse a la piedra nunca sube la intensidad', () => {
    const sim = simWalking(0, 6, 0, 50, 0, { leash: true });
    sim.leash!.intensity = 0.8;
    sim.leash!.distance = 60;
    let prev = 0.8;
    for (let f = 0; f < 20 / DT; f++) {
      frame(sim, idle({ fwd: 1 }));
      assert.ok(sim.leash!.intensity <= prev + 1e-9, `subió de ${prev.toFixed(3)} a ${sim.leash!.intensity.toFixed(3)} a los ${sim.t.toFixed(1)} s`);
      prev = sim.leash!.intensity;
    }
    assert.equal(sim.leash!.intensity, 0);
    assert.equal(sim.leash!.phase, 'none');
  });
});

describe('el hombro (Espacio)', () => {
  /** Sostiene 1 s, carga `hold` s, suelta y sigue 2 s sin W: cuánto avanza y lo más rápido que va. */
  const heave = (seg: number, hold: number) => {
    const sim = simAtRock(0, SEG(seg) + 4);
    run(sim, 1, () => idle({ body: false }));
    const z0 = sim.ph.rock.translation().z;
    let top = 0;
    const watch = (body: boolean) => (x: Sim) => {
      top = Math.max(top, x.s.rockSpeed);
      return idle({ body });
    };
    const ev = [...run(sim, hold, watch(true)), ...run(sim, 2, watch(false))];
    return { ev, sim, top, d: sim.ph.rock.translation().z - z0 };
  };

  for (const seg of [1, 3, 5, 7]) {
    test(`tramo ${seg}: cargado, la mueve cuesta arriba sin dispararla ni perderla`, () => {
      const { ev, sim, top, d } = heave(seg, 1);
      assert.ok(ev.some((e) => e.type === 'heave'));
      assert.ok(!ev.some((e) => e.type === 'escape'), 'se escapó');
      assert.equal(sim.s.phase, 'contact');
      assert.ok(d > 0.1, `avanzó ${d.toFixed(2)} m`);
      assert.ok(top < 1.8, `llegó a ${top.toFixed(2)} m/s`);
    });
  }

  test('un toque casi no la mueve', () => {
    assert.ok(heave(5, 0.1).d < heave(5, 1).d * 0.5);
  });

  test('si los controles se traban cargando, no empuja', () => {
    const sim = simAtRock(0, SEG(5) + 4);
    run(sim, 1, () => idle({ body: false }));
    run(sim, 1, () => idle({ body: true }));
    assert.ok(sim.s.heaveLoad > 0.5);
    const ev = run(sim, 1, () => idle());
    assert.ok(!ev.some((e) => e.type === 'heave'));
    assert.equal(sim.s.heaveLoad, 0);
  });

  test('trabada un rato, el cuerpo lo insinúa solo (y deja de hacerlo cuando ya lo usó)', () => {
    const back = (heaves: number) => {
      const sim = simAtRock(0, SEG(5) + 4);
      sim.s.heaves = heaves;
      sim.ph.rock.setLinearDamping(200); // trabada de verdad
      sim.ph.rock.setAngularDamping(200);
      let min = 0;
      run(sim, 8, (x) => {
        min = Math.min(min, x.s.heaveLean);
        return idle({ push: true, body: false });
      });
      return min;
    };
    assert.ok(back(0) < -0.15, `se echó atrás ${back(0).toFixed(2)}`);
    assert.ok(back(3) > -0.01);
  });
});
