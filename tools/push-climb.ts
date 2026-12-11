// Sube la montaña del juego empujando, tramo por tramo, con un jugador
// simulado que sigue el camino más fácil: cuánto tarda, dónde la pierde y
// dónde se queda. Uso: node --experimental-strip-types tools/push-climb.ts [sin] [tramo...]
import { P } from '../src/config.ts';
import { placeAtRock } from '../src/player/push.ts';
import { settings } from '../src/settings.ts';
import { fromPrint, rockBodies } from '../src/world/rocks.ts';
import { setTerrain } from '../src/world/terrain.ts';
import { climbPath } from './climb-path.ts';
import { frame, idle, simAtRock, useTerrain } from '../test/harness.ts';
import { realMountain } from './real-mountain.ts';

const args = process.argv.slice(2), bare = args.includes('sin'), only = args.filter((a) => /^\d$/.test(a)).map(Number);
const { T, LOOK } = await realMountain(bare);
await useTerrain('ramp');
setTerrain(T);
settings.difficulty = 'normal';
for (const k in LOOK) if (k in P) (P as unknown as Record<string, number>)[k] = LOOK[k];
const stops = [T.start, ...T.landings, T.summit!];
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
for (let i = 0; i + 1 < stops.length; i++) {
  if (only.length && !only.includes(i)) continue;
  const near = (m: number) => (x: number, z: number) => rockBodies().some((b) => Math.hypot(b.x - x, b.z - z) < b.r + m && b.prints.some((p) => fromPrint(p, x, z).d < m));
  const path = climbPath(stops[i], stops[i + 1], near(2.3), 1) ?? climbPath(stops[i], stops[i + 1], near(1.5), 1)!;
  const sim = simAtRock(stops[i].x, stops[i].z), { s, ph } = sim;
  const face = (at: number) => { const r = ph.rock.translation(), p = path[Math.min(path.length - 1, at + 5)]; return Math.atan2(-(p.x - r.x), -(p.z - r.z)); };
  const closest = (from: number, to: number) => {
    const r = ph.rock.translation();
    let best = from, bd = Infinity;
    for (let k = Math.max(0, from); k < Math.min(path.length, to); k++) { const d = Math.hypot(path[k].x - r.x, path[k].z - r.z); if (d < bd) { bd = d; best = k; } }
    return best;
  };
  const grab = (at: number) => { placeAtRock(s, ph); s.bodyYaw = s.pushYaw = s.lookYaw = face(at); };
  let at = 0, t = 0, mark = 0, markT = 0, lost: string[] = [], stuck: string[] = [], touch = 0, wait = 0;
  grab(0);
  for (; t < 1500 && at < path.length - 5; t += 1 / 30) {
    const r = ph.rock.translation();
    at = closest(at - 15, at + 12);
    if (at > mark + 1) { mark = at; markT = t; }
    if (t - markT > 25) {
      // Trabada: la suelta y la toma de otro lado, como haría cualquiera.
      stuck.push(`${at} m (${r.x.toFixed(0)}, ${r.z.toFixed(0)})`);
      if (stuck.length > 12) break;
      grab(at);
      s.bodyYaw = s.pushYaw = s.lookYaw = face(at) + (stuck.length % 2 ? 0.9 : -0.9);
      wait = 60;
      markT = t;
    }
    if (wait-- <= 0) s.lookYaw = wrap(s.lookYaw + Math.max(-0.03, Math.min(0.03, wrap(face(at) - s.lookYaw) * 0.15)));
    if (s.exhausted) s.fatigue = 0.2; // sin esperar los descansos: se mide el terreno
    if (T.swayAt?.(r.x, r.z) && Math.abs(s.rockSpeedAlong) < 0.1 && s.strain > 0.5) s.swayGo = s.sway = 1; // los escalones tienen su prueba
    const k = s.veer > 0.2 && Math.abs(s.side) > 0.12 ? -Math.sign(s.side) : 0;
    const ev = frame(sim, idle({ push: true, strafe: k, body: !!T.swayAt?.(r.x, r.z) && Math.floor(t * 2) % 2 === 0 }));
    if (near(1.05)(r.x, r.z)) touch += 1 / 30;
    if (ev.some((e) => e.type === 'escape')) {
      lost.push(`${at} m ${s.lastEscape}`);
      if (lost.length > 12) break;
      for (let q = 0; q < 900; q++) { s.phase = 'walking'; frame(sim, idle()); if (q > 30 && s.rockSpeed < 0.02) break; }
      at = mark = closest(0, path.length);
      markT = t;
      grab(at);
    }
  }
  console.log(`tramo ${i} → ${i + 1}: ${at >= path.length - 5 ? 'llega' : `NO (${at} de ${path.length} m)`} en ${(t / 60).toFixed(1)} min; perdida ${lost.length}${lost.length ? ` [${lost.join('; ')}]` : ''}; trabada ${stuck.length}${stuck.length ? ` [${stuck.join('; ')}]` : ''}; rozando rocas ${touch.toFixed(0)} s`);
}
