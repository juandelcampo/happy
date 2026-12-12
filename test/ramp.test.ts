// Empuje, anclaje, atajar y alejarse de la piedra en la rampa de prueba (?rampa): tramos de
// pendiente conocida, así los números no dependen de la montaña generada.
// Los umbrales dejan margen respecto de lo medido (tools/sim.ts, anchor-stats,
// catch-leash); si un cambio de diseño los mueve a propósito, se ajustan acá.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { P } from '../src/config.ts';
import { createPhysics } from '../src/physics.ts';
import { armLeash, canReturn, returnToRock, updateLeash } from '../src/player/leash.ts';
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
  // Algo la lleva cuesta abajo, derecho hacia él. El cuerpo se planta y la
  // tiene, con W o sin W: solo se pierde de costado (Juan, 2026-12-10).
  function shoved(push: boolean) {
    const ph = createPhysics();
    const gone: number[] = [];
    for (const x of [-1.5, 0, 1.5]) {
      const sim = simAtRock(x, SEG(1) + 12, { ph });
      run(sim, 7, (m) => {
        if (m.s.phase === 'slipping') return null;
        if (m.t > 1) {
          const r = m.ph.rock.translation(), g = groundSlope(r.x, r.z, 1.6), k = m.ph.rock.mass() * 6;
          m.ph.rock.resetForces(true);
          m.ph.rock.addForce({ x: g.downX * k, y: 0, z: g.downZ * k }, true);
        }
        return idle({ push });
      });
      ph.rock.resetForces(true);
      if (sim.s.lastEscape) gone.push(sim.t);
    }
    return gone;
  }
  test('con W suelta, la tiene', () => assert.deepEqual(shoved(false), []));
  test('empujando, también', () => assert.deepEqual(shoved(true), []));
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

describe('lejos de la piedra', () => {
  test('alejarse apaga el mundo de a poco, sin frenar ni devolverlo', () => {
    const sim = simWalking(0, 6, 0, 8, Math.PI, { leash: true, settle: 60 });
    const l = sim.leash!;
    let near = 0, far = 0;
    for (let f = 0; f < 120 / DT; f++) {
      const z = sim.s.pos.z;
      frame(sim, idle({ fwd: 1 }));
      const v = Math.abs(sim.s.pos.z - z) / DT;
      if (l.distance > 0 && l.distance < P.leashFree) {
        assert.equal(l.intensity, 0, `a ${l.distance.toFixed(0)} m`);
        near = Math.max(near, v);
      } else if (l.distance > P.leashFull) far = Math.max(far, v);
    }
    assert.ok(l.distance > P.leashFull + 20, `llegó a ${l.distance.toFixed(0)} m`);
    assert.equal(l.intensity, 1);
    assert.equal(sim.leashReturns, 0);
    assert.ok(far > near * 0.9, `de ${near.toFixed(2)} a ${far.toFixed(2)} m/s`);
  });

  test('acercarse nunca lo apaga más, y al llegar volvió todo', () => {
    const sim = simWalking(0, 6, 0, 80, 0, { leash: true });
    sim.leash!.intensity = 1;
    let prev = 1;
    for (let f = 0; f < 50 / DT; f++) {
      frame(sim, idle({ fwd: 1 }));
      assert.ok(sim.leash!.intensity <= prev + 1e-9, `subió de ${prev.toFixed(3)} a ${sim.leash!.intensity.toFixed(3)}`);
      prev = sim.leash!.intensity;
    }
    assert.equal(sim.leash!.intensity, 0);
  });

  test('al empezar lejos, no pasa nada yendo hacia ella; alejándose más, sí', () => {
    const go = (yaw: number) => {
      const sim = simWalking(0, 6, 0, 100, yaw, { leash: true });
      armLeash(sim.leash!, sim.s, sim.ph);
      let top = 0;
      for (let f = 0; f < 30 / DT; f++) {
        frame(sim, idle({ fwd: 1 }));
        top = Math.max(top, sim.leash!.intensity);
      }
      return top;
    };
    assert.equal(go(0), 0);
    assert.ok(go(Math.PI) > 0.3);
  });

  test('si la que se escapó es ella, se baja a buscarla con el mundo prendido', () => {
    const sim = simWalking(0, 110, 0, 112, 0, { leash: true });
    const { s, ph } = sim, l = sim.leash!;
    const roll = (speed: number) => {
      s.rockSpeed = speed;
      const r = ph.rock.translation();
      ph.rock.setTranslation({ x: r.x, y: r.y, z: r.z - speed * DT }, true);
      updateLeash(l, s, ph, DT);
      return l.intensity;
    };
    for (let t = 0; t < 20; t += DT) assert.ok(roll(5) < 0.03);
    for (let t = 0; t < 5; t += DT) assert.ok(roll(0) < 0.03); // quieta, a 100 m
    const { z, y } = { ...s.pos };
    // Dando un rodeo: un poco para atrás no apaga nada; yéndose de verdad, sí.
    s.pos.z = z - 40;
    roll(0);
    s.pos.z = z - 10;
    for (let t = 0; t < 5; t += DT) assert.ok(roll(0) < 0.03);
    s.pos.z = z + 85;
    for (let t = 0; t < 5; t += DT) roll(0);
    assert.ok(l.lost);
    // Caído más abajo que ella: lo negro, para poder volver.
    Object.assign(l, { lost: false, intensity: 0 });
    s.pos.z = z - 40;
    s.pos.y = ph.rock.translation().y - 30;
    for (let t = 0; t < 5; t += DT) roll(0);
    assert.ok(l.lost);
    // Al alcanzarla, la holgura se termina.
    l.lost = false;
    s.pos = { x: 0, y, z: ph.rock.translation().z + 5 };
    s.pos.y = ph.rock.translation().y;
    for (let t = 0; t < 5; t += DT) roll(0);
    assert.equal(l.slack + l.ran, 0);
    assert.ok(l.intensity < 0.03);
  });

  test('late desde que cae y al alejarse unos metros; sigue al volver y se calma al tocarla', () => {
    const sim = simWalking(0, 6, 0, 8, 0, { leash: true });
    const { s, ph } = sim, l = sim.leash!, z = ph.rock.translation().z;
    s.rockSpeed = 0;
    const at = (d: number, phase: 'walking' | 'contact' = 'walking') => {
      s.phase = phase;
      s.pos.z = z + d;
      for (let t = 0; t < 3; t += DT) updateLeash(l, s, ph, DT);
      return l.lit;
    };
    assert.ok(at(15) > 0.95); // recién caída
    at(1, 'contact');
    assert.equal(at(2), 0);
    assert.ok(at(15) > 0.95);
    assert.ok(at(2) > 0.95); // volvió, sin tocarla
    assert.equal(l.intensity, 0); // y el mundo, prendido
    assert.equal(at(1, 'contact'), 0);
  });

  test('volver a la piedra (pausa): a negro y aparece con ella', () => {
    const sim = simWalking(0, 6, 0, 60, 0, { leash: true, settle: 60 });
    const l = sim.leash!;
    frame(sim, idle());
    assert.ok(canReturn(l, sim.s));
    returnToRock(l);
    let black = 0;
    for (let f = 0; f < 4 / DT; f++) {
      frame(sim, idle());
      black = Math.max(black, l.black);
    }
    assert.equal(sim.leashReturns, 1);
    assert.equal(black, 1);
    assert.equal(l.black, 0);
    assert.equal(l.phase, 'none');
    assert.equal(sim.s.phase, 'contact');
    assert.equal(canReturn(l, sim.s), false);
  });
});

describe('el hombro (Espacio)', () => {
  /** Sostiene 1 s, toca Espacio `hold` s y sigue 2 s sin W: cuánto avanza y lo más rápido que va. */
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
    test(`tramo ${seg}: un toque la mueve cuesta arriba sin dispararla ni perderla`, () => {
      const { ev, sim, top, d } = heave(seg, 0.07);
      assert.equal(ev.filter((e) => e.type === 'heave').length, 1);
      assert.ok(!ev.some((e) => e.type === 'escape'), 'se escapó');
      assert.equal(sim.s.phase, 'contact');
      assert.ok(d > 0.05, `avanzó ${d.toFixed(2)} m`);
      assert.ok(top < 1.8, `llegó a ${top.toFixed(2)} m/s`);
    });
  }

  test('mantenerlo apretado es lo mismo que un toque: entra una sola vez', () => {
    assert.equal(heave(5, 4).ev.filter((e) => e.type === 'heave').length, 1);
  });

  test('si los controles se traban mientras se echa atrás, no empuja', () => {
    const sim = simAtRock(0, SEG(5) + 4);
    run(sim, 1, () => idle({ body: false }));
    run(sim, 0.14, () => idle({ body: true }));
    assert.ok(sim.s.heaveLoad > 0);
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

test('al soltar corriendo sigue unos pasos, frenando; caminando se para', () => {
  for (const running of [true, false]) {
    const sim = simWalking(0, 6, 0, 80, 0);
    for (let t = 0; t < 3; t += DT) frame(sim, idle({ fwd: 1, run: running }));
    const z0 = sim.s.pos.z;
    let steps = 0;
    for (let t = 0; t < 2; t += DT) steps += frame(sim, idle()).filter((e) => e.type === 'step').length;
    const d = z0 - sim.s.pos.z;
    if (running) {
      assert.ok(d > 1 && d < 2.5, `corriendo, al soltar sigue ${d.toFixed(2)} m`);
      assert.ok(steps >= 1 && steps <= 4, `${steps} pasos frenando`);
    } else assert.ok(d < 0.05, `caminando, al soltar sigue ${d.toFixed(2)} m`);
  }
});
