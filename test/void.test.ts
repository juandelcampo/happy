// Lo negro (player/void.ts), en la montaña generada: desde donde sea que se
// haya caído, caminando hacia la piedra se llega, y se aparece bien parado.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RockFeel } from '../src/audio/rockFeel.ts';
import { P } from '../src/config.ts';
import { createPhysics, placeRock } from '../src/physics.ts';
import { armLeash, createLeash, updateLeash } from '../src/player/leash.ts';
import { createPlayerState, wrapAngle } from '../src/player/state.ts';
import { updateVoid } from '../src/player/void.ts';
import { groundSlope, heightAt } from '../src/world/terrain.ts';
import { DT, type Sim, frame, idle, useTerrain } from './harness.ts';

await useTerrain('mountain');
const { routePolyline } = await import('../src/world/mountain.ts');
const route = routePolyline();
const ph = createPhysics();

/** Hacia dónde está la piedra (para caminar derecho a ella). */
function bearing(sim: Sim): number {
  const r = sim.ph.rock.translation();
  return Math.atan2(-(r.x - sim.s.pos.x), -(r.z - sim.s.pos.z));
}

/** La piedra en el camino; el jugador a `away` m hacia `dir`, ya en lo negro. */
function lostAt(i: number, dir: number, away: number): Sim {
  const p = route[i];
  placeRock(ph, p.x, p.z);
  const s = createPlayerState();
  s.phase = 'walking';
  const x = p.x + Math.sin(dir) * away, z = p.z + Math.cos(dir) * away;
  s.pos = { x, y: heightAt(x, z), z };
  const leash = { ...createLeash(), intensity: 1, lost: true };
  const sim: Sim = { ph, s, leash, acc: 0, t: 0, leashReturns: 0, feel: new RockFeel(), hits: [] };
  s.lookYaw = bearing(sim);
  return sim;
}

/** Un cuadro de lo negro, sin física (la piedra, quieta). */
const step = (sim: Sim) => updateVoid(sim.leash!, sim.s, sim.ph, idle({ fwd: 1, run: true }), DT, []);

describe('lo negro', () => {
  test('desde cualquier lado se llega derecho a la piedra, parado donde se puede', () => {
    let n = 0, steep = 0;
    for (let i = 10; i < route.length - 5; i += Math.ceil(route.length / 13)) {
      for (const [dir, away] of [[0, 60], [2, 12], [4, 90]]) {
        const sim = lostAt(i, dir, away);
        const { s } = sim, l = sim.leash!;
        let jump = 0;
        for (let t = 0; t < 60 && l.lost; t += DT) {
          const b = wrapAngle(bearing(sim) - s.lookYaw);
          step(sim);
          // La piedra no se mueve en la pantalla, aunque él dé la vuelta.
          jump = Math.max(jump, Math.abs(wrapAngle(bearing(sim) - s.lookYaw - b)));
        }
        const r = ph.rock.translation(), at = `punto ${i}, hacia ${dir}, ${away} m`;
        assert.ok(!l.lost, `no llegó: ${at}`);
        assert.ok(jump < 0.02, `la piedra saltó ${jump.toFixed(3)} rad: ${at}`);
        assert.ok(Math.hypot(s.pos.x - r.x, s.pos.z - r.z) < P.voidNear + 0.1, at);
        assert.ok(Math.abs(s.pos.y - heightAt(s.pos.x, s.pos.z)) < 1e-6, at);
        n++;
        if (groundSlope(s.pos.x, s.pos.z, 0.6).deg > P.walkMaxDeg) steep++;
      }
    }
    assert.ok(steep <= n * 0.02, `${steep} de ${n} aparecen en algo muy empinado`);
  });

  test('entre en lo negro desde donde entre, girando se la encuentra', () => {
    for (const [dy, pitch] of [[45, 0.9], [-45, -0.9], [30, 0.3], [-30, -0.3]]) {
      const sim = lostAt(60, 1, 60);
      sim.s.pos.y = ph.rock.translation().y + dy;
      sim.s.pitch = pitch;
      for (let t = 0; t < 4; t += DT) updateVoid(sim.leash!, sim.s, ph, idle(), DT, []);
      const r = ph.rock.translation(), p = sim.s.pos;
      const elev = Math.atan2(r.y - (p.y + 1.6), Math.hypot(p.x - r.x, p.z - r.z));
      // (La mitad de lo que se ve de alto: 34°.)
      assert.ok(Math.abs(elev - sim.s.pitch) < 0.4, `${dy} m, mirando a ${pitch}: queda a ${(((elev - sim.s.pitch) * 180) / Math.PI).toFixed(0)}° del centro`);
    }
  });

  test('al empezar (a 147 m y 8 más abajo), yendo a la piedra recién caída nunca se apaga', () => {
    const sim = lostAt(60, 0, 147), { s } = sim, l = createLeash();
    const r0 = { ...ph.rock.translation() };
    s.pos.y = r0.y - 8.8;
    armLeash(l, s, ph);
    updateLeash(l, s, ph, DT);
    // Al caer todavía se acomoda: rueda un poco, alejándose.
    for (let t = 0; t < 1; t += DT) {
      const r = ph.rock.translation();
      ph.rock.setTranslation({ x: r.x, y: r.y, z: r.z - DT }, true);
      s.rockSpeed = 1;
      updateLeash(l, s, ph, DT);
    }
    s.rockSpeed = 0;
    let top = 0;
    for (let d = 147; d > 3; d -= P.runSpeed * DT) {
      s.pos.z = r0.z + d;
      s.pos.y = r0.y - 0.8 - (8 * d) / 147;
      updateLeash(l, s, ph, DT);
      top = Math.max(top, l.intensity);
    }
    assert.ok(top < 0.03, `se apagó ${top.toFixed(3)}`);
  });

  test('alejándose no se pierde: hay un tope', () => {
    const sim = lostAt(60, 1, 90);
    sim.s.lookYaw += Math.PI;
    for (let t = 0; t < 40; t += DT) step(sim);
    const r = ph.rock.translation();
    assert.ok(Math.abs(Math.hypot(sim.s.pos.x - r.x, sim.s.pos.z - r.z) - P.voidFar) < 0.5);
    assert.ok(sim.leash!.lost);
  });

  test('el que se cae entra en lo negro, camina hasta ella y el mundo vuelve', () => {
    // Un lugar llano, para que la piedra se quede quieta con la física andando.
    const i = route.findIndex((p, k) => k > 20 && groundSlope(p.x, p.z, 3).deg < 2);
    const sim = lostAt(i, 1, 25);
    const l = sim.leash!;
    l.lost = false;
    l.intensity = 0;
    sim.s.pos.y -= 40; // el fondo del barranco (parado: no lo toca nadie)
    let t = 0;
    for (; t < 10 && !l.lost; t += DT) frame(sim, idle());
    assert.ok(l.lost && l.intensity > 0.99, `a 25 m y 40 abajo, en ${t.toFixed(1)} s`);
    for (t = 0; t < 60 && l.lost; t += DT) frame(sim, idle({ fwd: 1, run: true }));
    assert.ok(!l.lost, 'llegó');
    for (t = 0; t < 3; t += DT) frame(sim, idle());
    assert.ok(l.intensity < 0.2, `queda apagado ${l.intensity.toFixed(2)}`); // (del todo, al llegar a ella)
  });
});
