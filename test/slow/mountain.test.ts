// ¿Se puede subir cada tramo de la montaña? El mismo jugador simulado de
// tools/legs-bot.ts arranca en cada rellano y empuja hasta el siguiente:
// mira la ruta, descansa en los rellanos y rodea la piedra si hace falta.
// Cada tramo, en menos de 7 min (las bajadas hechas a propósito,
// como la hondonada, no cuentan como caída).
// Tarda ~5 min. Uso: npm run test:slow
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhysics, placeRock } from '../../src/physics.ts';
import { placeAtRock, updateDerived } from '../../src/player/push.ts';
import { createPlayerState, wrapAngle } from '../../src/player/state.ts';
import { RockFeel } from '../../src/audio/rockFeel.ts';
import { DT, type Sim, frame, idle, useTerrain } from '../harness.ts';

const T = await useTerrain('mountain');
const { nearBridge, nearStair } = await import('../../src/world/massif.ts');
const { routePolyline } = await import('../../src/world/mountain.ts');
const route = routePolyline();
// Lo más alto del camino hasta cada punto: las bajadas que tiene (la hondonada) no cuentan como caída.
const routePeak: number[] = [];
route.forEach((p, i) => routePeak.push(Math.max(p.h, routePeak[i - 1] ?? -Infinity)));
const ph = createPhysics();
const goals = [T.start, ...T.landings, T.summit!];
const name = (i: number) => (i === 0 ? 'base' : i === goals.length - 1 ? 'cima' : `rellano ${i}`);

function nearest(x: number, z: number): number {
  let b = 0, bd = Infinity;
  route.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = i; } });
  return b;
}

function climbLeg(g: number) {
  const a = goals[g], b = goals[g + 1];
  placeRock(ph, a.x, a.z);
  for (let i = 0; i < 20; i++) ph.world.step();
  const s = createPlayerState();
  updateDerived(s, ph);
  placeAtRock(s, ph);
  const sim: Sim = { ph, s, leash: null, acc: 0, t: 0, leashReturns: 0, feel: new RockFeel(), hits: [] };
  const goalIdx = nearest(b.x, b.z);
  let ri = nearest(a.x, a.z);
  let escapes = 0, resting = false, aroundCd = 0, peak = -Infinity, maxFall = 0;
  let walkTarget: { x: number; z: number } | null = null;
  while (sim.t < 8 * 60) {
    aroundCd -= DT;
    updateDerived(s, ph);
    const r = ph.rock.translation();
    peak = Math.max(peak, r.y);
    const nr = nearest(r.x, r.z);
    maxFall = Math.max(maxFall, peak - r.y - (routePeak[nr] - route[nr].h));
    ri = Math.abs(nr - ri) < 25 ? Math.max(ri - 2, nr) : nr;
    if ((r.x - b.x) ** 2 + (r.z - b.z) ** 2 < 64 || ri >= goalIdx) {
      return { ok: true, minutes: sim.t / 60, escapes, maxFall };
    }
    const intent = idle();
    const aim = { ...route[Math.min(route.length - 1, ri + 5)] };
    // En el puente (sin baranda) y en la escalera: mira más cerca y corrige hacia el medio
    // (lo que hace alguien que mira el borde).
    if (nearBridge(r.x, r.z, 0) || nearStair(r.x, r.z, 0)) {
      const p = route[nr], q = route[Math.min(route.length - 1, nr + 1)];
      const tl = Math.hypot(q.x - p.x, q.z - p.z) || 1, nx = -(q.z - p.z) / tl, nz = (q.x - p.x) / tl;
      const e = (r.x - p.x) * nx + (r.z - p.z) * nz;
      const a2 = route[Math.min(route.length - 1, nr + 2)];
      aim.x = a2.x - nx * e * 1.5;
      aim.z = a2.z - nz * e * 1.5;
    }
    const want = Math.atan2(-(aim.x - r.x), -(aim.z - r.z));
    if (s.phase === 'contact' || s.phase === 'engaging') {
      if (s.onLanding && s.fatigue > 0.45) resting = true;
      if (resting && s.fatigue < 0.08) resting = false;
      intent.push = !resting && !s.exhausted;
      if (aroundCd <= 0 && s.phase === 'contact' && s.onLanding && Math.abs(wrapAngle(want - s.bodyYaw)) > 1.1 && s.rockSpeed < 0.2) {
        aroundCd = 8; intent.leave = true; intent.push = false;
        walkTarget = { x: r.x + Math.sin(want) * 2.1, z: r.z + Math.cos(want) * 2.1 };
      }
      s.lookYaw = s.bodyYaw + Math.max(-0.6, Math.min(0.6, wrapAngle(want - s.bodyYaw)));
    } else if (s.phase === 'walking') {
      const below = walkTarget ?? { x: r.x + Math.sin(want) * 2.1, z: r.z + Math.cos(want) * 2.1 };
      if (walkTarget && Math.hypot(walkTarget.x - s.pos.x, walkTarget.z - s.pos.z) < 0.5) walkTarget = null;
      const far = Math.hypot(below.x - s.pos.x, below.z - s.pos.z) > 0.4;
      const tgt = far ? below : r;
      s.lookYaw = Math.atan2(-(tgt.x - s.pos.x), -(tgt.z - s.pos.z));
      intent.fwd = far ? 1 : 0;
      intent.run = s.fatigue < 0.6;
      intent.push = !far;
    }
    for (const e of frame(sim, intent)) if (e.type === 'escape') escapes++;
  }
  return { ok: false, minutes: sim.t / 60, escapes, maxFall, height: ph.rock.translation().y };
}

for (let g = 0; g < goals.length - 1; g++) {
  test(`${name(g)} → ${name(g + 1)}`, () => {
    const r = climbLeg(g);
    assert.ok(r.ok, `no llegó en 8 min (quedó en h=${r.height?.toFixed(0)})`);
    assert.ok(r.minutes < 7, `tardó ${r.minutes.toFixed(1)} min`);
    assert.ok(r.escapes <= 1, `${r.escapes} escapes`);
    assert.ok(r.maxFall < 5, `cayó ${r.maxFall.toFixed(1)} m`);
  });
}
