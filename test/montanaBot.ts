// El jugador simulado de la montaña del juego (montana4limpia): arranca en un
// punto de la ruta y empuja hasta el siguiente, como alguien que mira adónde
// va. Lo usan test/slow/montana.test.ts y tools/montana-bot.ts.
import { createPhysics, initRapier, placeRock } from '../src/physics.ts';
import { placeAtRock, updateDerived } from '../src/player/push.ts';
import { createPlayerState, wrapAngle } from '../src/player/state.ts';
import { RockFeel } from '../src/audio/rockFeel.ts';
import { settings } from '../src/settings.ts';
import { P } from '../src/config.ts';
import { groundSlope, heightAt, setTerrain, terrain } from '../src/world/terrain.ts';
import { DT, type Sim, frame, idle } from './harness.ts';
import { climbPath } from '../tools/climb-path.ts';

/** La montaña del juego, con los valores del juego (PRUEBA_LOOK) y la dificultad de por defecto. */
export async function useGameMountain(grid: Uint16Array): Promise<void> {
  // assetMountain.ts lee la dirección del navegador al cargarse (?alto).
  (globalThis as { location?: unknown }).location ??= { search: '' };
  const { PRUEBA_LOOK } = await import('../src/world/assetMountain.ts');
  Object.assign(P, PRUEBA_LOOK);
  settings.difficulty = 'normal';
  const { montana4BareTerrain } = await import('../src/world/montana2.ts');
  setTerrain(await montana4BareTerrain(grid));
  await initRapier();
}

/** Salida, los puntos de la ruta y la cima, con nombre. */
export function legGoals(): { name: string; x: number; z: number }[] {
  const T = terrain();
  return [
    { name: 'salida', x: T.start.x, z: T.start.z },
    ...T.landings.map((l) => ({ name: l.name, x: l.x, z: l.z })),
    { name: 'cima', x: T.summit!.x, z: T.summit!.z },
  ];
}

/**
 * La ruta: entre cada par de puntos, el camino más fácil (largo y pendiente,
 * tools/climb-path.ts), con la altura del suelo. La montaña no tiene una
 * dibujada: en línea recta, de la salida al primer punto se entra al callejón.
 */
let routeCache: { x: number; z: number; h: number }[] | null = null;
export function routeLine(): { x: number; z: number; h: number }[] {
  if (routeCache) return routeCache;
  const g = legGoals(), out: { x: number; z: number; h: number }[] = [];
  for (let i = 1; i < g.length; i++) {
    const path = climbPath(g[i - 1], g[i]);
    if (!path) throw new Error(`sin camino de ${g[i - 1].name} a ${g[i].name}`);
    for (const p of i === 1 ? path : path.slice(1)) out.push({ x: p.x, z: p.z, h: heightAt(p.x, p.z) });
  }
  return (routeCache = out);
}

export interface Split {
  name: string;
  /** Minutos desde la salida en que la piedra llegó a ese punto. */
  at: number;
}

export interface ClimbResult {
  /** ¿Llegó a la cima? */
  ok: boolean;
  minutes: number;
  /** Los puntos a los que llegó, con la hora. */
  splits: Split[];
  escapes: { at: number; cause: string }[];
  /**
   * La peor caída: lo más que bajó la piedra desde lo más alto a lo que había
   * llegado (m), sin contar las bajadas de la propia ruta.
   */
  maxFall: number;
  fallAt: string;
  height: number;
}

/**
 * La subida entera, de la salida a la cima, como alguien que juega: empuja
 * mirando adónde va, descansa donde la piedra se queda sola, suelta W en las
 * bajadas (así se la frena) y la rodea si quedó del lado equivocado.
 */
export function climb(verbose = false, limit = 180): ClimbResult {
  const goals = legGoals(), route = routeLine();
  const routePeak: number[] = [];
  route.forEach((p, i) => routePeak.push(Math.max(p.h, routePeak[i - 1] ?? -Infinity)));
  const nearest = (x: number, z: number) => {
    let b = 0, bd = Infinity;
    route.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = i; } });
    return b;
  };
  const goalIdx = goals.map((p) => nearest(p.x, p.z));
  const ph = createPhysics();
  placeRock(ph, goals[0].x, goals[0].z);
  for (let i = 0; i < 20; i++) ph.world.step();
  const s = createPlayerState();
  updateDerived(s, ph);
  placeAtRock(s, ph);
  const sim: Sim = { ph, s, leash: null, acc: 0, t: 0, leashReturns: 0, feel: new RockFeel(), hits: [] };
  const splits: Split[] = [];
  const escapes: ClimbResult['escapes'] = [];
  let next = 1, ri = 0, resting = false, aroundCd = 0, peak = -Infinity, maxFall = 0, fallAt = '', nextLog = 0;
  let walkTarget: { x: number; z: number } | null = null;
  const done = (ok: boolean): ClimbResult =>
    ({ ok, minutes: sim.t / 60, splits, escapes, maxFall, fallAt, height: ph.rock.translation().y });
  while (sim.t < limit * 60) {
    aroundCd -= DT;
    updateDerived(s, ph);
    const r = ph.rock.translation();
    const nr = nearest(r.x, r.z);
    peak = Math.max(peak, r.y);
    const fall = peak - r.y - (routePeak[nr] - route[nr].h);
    if (fall > maxFall) [maxFall, fallAt] = [fall, `${(sim.t / 60).toFixed(1)} min, en ${r.x.toFixed(0)} / ${r.z.toFixed(0)}`];
    ri = Math.abs(nr - ri) < 25 ? Math.max(ri - 2, nr) : nr;
    const b = goals[next];
    if ((r.x - b.x) ** 2 + (r.z - b.z) ** 2 < 64 || ri >= goalIdx[next]) {
      splits.push({ name: b.name, at: sim.t / 60 });
      if (verbose) console.log(`  ${b.name}: ${(sim.t / 60).toFixed(1)} min`);
      if (++next === goals.length) return done(true);
    }
    if (verbose && sim.t >= nextLog) {
      nextLog += Number(process.env.EVERY ?? 30);
      console.log(`  t=${sim.t.toFixed(0)} ${s.phase} ri=${ri}/${route.length - 1} rock=(${r.x.toFixed(1)}, ${r.y.toFixed(1)}, ${r.z.toFixed(1)}) v=${s.rockSpeed.toFixed(2)} fat=${s.fatigue.toFixed(2)}${resting ? ' descansa' : ''}${s.seated ? ' asentada' : ''} off=${Math.hypot(r.x - route[nr].x, r.z - route[nr].z).toFixed(1)}`);
    }
    const intent = idle();
    const aim = route[Math.min(route.length - 1, ri + 5)];
    const want = Math.atan2(-(aim.x - r.x), -(aim.z - r.z));
    if (s.phase === 'contact' || s.phase === 'engaging') {
      // Descansa donde la piedra se queda sola (en lo tendido se asienta),
      // no solo en lo llano: no hay rellanos.
      const seatable = groundSlope(r.x, r.z, 1.6).deg <= P.seatMaxDeg - 2;
      if ((s.onLanding && s.fatigue > 0.45) || (seatable && s.fatigue > 0.6)) resting = true;
      if (resting && s.fatigue < 0.08) resting = false;
      // Cuesta abajo, o si se embala, suelta W: así se la frena (con W se escapa).
      const ahead = route[Math.min(route.length - 1, ri + 8)].h - route[ri].h;
      const brake = s.rockSpeed > 1.1 || (ahead < -0.4 && s.rockSpeed > 0.3);
      intent.push = !resting && !s.exhausted && !brake;
      // Del lado equivocado: la suelta donde se queda y la rodea.
      if (aroundCd <= 0 && s.phase === 'contact' && (s.onLanding || seatable) && Math.abs(wrapAngle(want - s.bodyYaw)) > 1.1 && s.rockSpeed < 0.2) {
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
    for (const e of frame(sim, intent)) {
      if (e.type !== 'escape') continue;
      escapes.push({ at: sim.t / 60, cause: e.cause });
      if (verbose) console.log(`  t=${sim.t.toFixed(0)} escape: ${e.cause}`);
    }
  }
  return done(false);
}
