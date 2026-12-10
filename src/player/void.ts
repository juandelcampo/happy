// Lo negro (Juan, 2026-12-10): cuando el mundo terminó de apagarse (leash.ts),
// la montaña deja de existir. Se camina por la nada, lisa: sin laderas ni
// golpes ni resbalones, y yendo hacia la piedra siempre se llega, aunque uno
// se haya caído a un barranco y ella esté arriba. El mundo vuelve con ella.
//
// El truco: al acercarse, el jugador va cambiando de altura y dando la vuelta
// alrededor de la piedra, de a poco, para llegar del lado del que se la empuja.
// La vista gira lo mismo que él, así que a la piedra se la ve siempre quieta
// en el mismo lugar, y no hay nada más contra qué notarlo.

import { P } from '../config.ts';
import type { Physics } from '../physics.ts';
import { groundSlope, heightAt, surfaceAt } from '../world/terrain.ts';
import { advanceSteps } from './body.ts';
import { releaseClimb } from './climb.ts';
import { type LeashState, STONE_BASE } from './leash.ts';
import { type Intent, type PlayerState, type SimEvent, clamp, wrapAngle } from './state.ts';
import { collide } from './walk.ts';

/** Si a P.voidNear m no hay dónde pararse, más cerca (× esa distancia). */
const CLOSER = [1, 0.7, 0.45, 0.25];
/**
 * En lo negro no hay horizonte: si la piedra queda muy arriba o muy abajo, y se
 * venía mirando para el otro lado, por más que uno gire no la encuentra (le
 * pasó a Juan). Así que ella va hacia el horizonte, y la mirada no se aleja
 * mucho de él.
 */
const MAX_ELEV = (3 * Math.PI) / 180;
const MAX_PITCH = 0.25;
const DIRS = 32;

/** Dónde aparece el jugador: a `r` metros de la piedra, hacia `angle` (x = sin, z = cos). */
export interface Spot {
  r: number;
  angle: number;
  y: number;
  /** Dónde estaba la piedra al buscarlo. */
  rock: { x: number; y: number; z: number };
}

/**
 * Un lugar de pie cerca de la piedra: caminable hasta ella, sin nada en el
 * medio, y lo más cuesta abajo posible (de donde se la empuja).
 */
export function arrivalSpot(s: PlayerState, ph: Physics): Spot {
  const t = ph.rock.translation();
  const rock = { x: t.x, y: t.y, z: t.z };
  let g = groundSlope(t.x, t.z, 3);
  if (g.deg < 1.5) g = groundSlope(t.x, t.z + 6, 3); // en un rellano, mirar hacia la próxima subida (placeAtRock)
  const down = Math.atan2(g.downX, g.downZ);
  const walkable = Math.tan(((P.walkMaxDeg - 4) * Math.PI) / 180);
  let best: Spot | null = null;
  let least: Spot | null = null;
  let leastGrade = Infinity;
  let score = Infinity;
  for (const c of CLOSER) {
    const r = Math.max(2.4, P.voidNear * c);
    for (let i = 0; i < DIRS; i++) {
      const off = (i / DIRS) * 2 * Math.PI;
      const angle = down + off;
      const sx = Math.sin(angle), sz = Math.cos(angle);
      let grade = 0, free = true;
      for (let d = 1.5; d <= r + 0.01 && free; d += 0.5) {
        const x = t.x + sx * d, z = t.z + sz * d;
        grade = Math.max(grade, Math.abs(heightAt(x, z) - heightAt(x - sx * 0.5, z - sz * 0.5)) / 0.5);
        const [cx, cz] = collide(s, ph, x, z);
        free = Math.hypot(cx - x, cz - z) < 0.01;
      }
      const x = t.x + sx * r, z = t.z + sz * r;
      grade = Math.max(grade, Math.tan((groundSlope(x, z, 0.6).deg * Math.PI) / 180));
      const spot = { r, angle, y: heightAt(x, z), rock };
      if (free && grade < leastGrade) { least = spot; leastGrade = grade; }
      if (!free || grade > walkable) continue;
      const k = 1 - Math.cos(off) + 0.4 * (grade / walkable) + 0.6 * (1 - c);
      if (k < score) { best = spot; score = k; }
    }
    // (De costado o de abajo alcanza; de arriba, antes probar más cerca.)
    if (score < 1.2) break;
  }
  if (best) return best;
  // Encajada entre paredes: lo menos empinado que haya.
  return least ?? { r: 2.4, angle: down, y: heightAt(t.x + Math.sin(down) * 2.4, t.z + Math.cos(down) * 2.4), rock };
}

/** Un cuadro caminando en lo negro (en lugar de updateWalk). */
export function updateVoid(l: LeashState, s: PlayerState, ph: Physics, intent: Intent, dt: number, events: SimEvent[]): void {
  s.pitch = clamp(s.pitch, -1.3, 1.3);
  const level = clamp(s.pitch, -MAX_PITCH, MAX_PITCH);
  s.pitch += (level - s.pitch) * (1 - Math.exp(-dt * 2));
  s.prevHandL = !!intent.handL;
  s.prevHandR = !!intent.handR;
  // Nada de la ladera: ni colgado, ni resbalando, ni trabado.
  releaseClimb(s);
  s.climbT = s.climbT < 0.002 ? 0 : s.climbT * Math.exp(-dt * 4);
  s.slide.x = s.slide.z = 0;
  s.hop = s.hopV = 0;
  s.balk *= Math.exp(-dt * 3);

  const t = ph.rock.translation();
  // (Se busca de nuevo solo si la piedra se movió.)
  const was = l.spot?.rock;
  if (!l.spot || !was || Math.hypot(t.x - was.x, t.y - was.y, t.z - was.z) > 0.3) l.spot = arrivalSpot(s, ph);
  const to = l.spot;
  const turnBy = (turn: number) => {
    s.lookYaw += turn;
    s.bodyYaw += turn;
    s.pushYaw += turn;
  };

  // El jugador, visto desde la piedra: distancia y ángulo.
  let h = Math.hypot(s.pos.x - t.x, s.pos.z - t.z);
  let a = h > 0.01 ? Math.atan2(s.pos.x - t.x, s.pos.z - t.z) : s.lookYaw;

  // Arriba o abajo (al pie de un barranco, en una ladera): va hacia el
  // horizonte, a la misma distancia.
  const base = t.y - STONE_BASE;
  const dy = s.pos.y - base;
  const elev = Math.atan2(Math.abs(dy), h);
  const above = elev > MAX_ELEV && Math.abs(dy) > Math.abs(to.y - base) + 0.5;
  if (above) {
    const D = Math.hypot(h, dy), e = Math.max(MAX_ELEV, elev - Math.max(0.15, 1.2 * elev) * dt);
    h = D * Math.cos(e);
    s.pos.y = base + Math.sign(dy) * D * Math.sin(e);
  }

  // Caminar, como siempre pero en lo plano.
  const fx = -Math.sin(s.lookYaw), fz = -Math.cos(s.lookYaw);
  let wx = fx * intent.fwd - fz * intent.strafe;
  let wz = fz * intent.fwd + fx * intent.strafe;
  const len = Math.hypot(wx, wz);
  const wantsRun = intent.run && len > 1e-3 && intent.fwd >= 0 && !s.exhausted && s.fatigue < 0.95;
  s.running += ((wantsRun ? 1 : 0) - s.running) * (1 - Math.exp(-dt * (wantsRun ? 3 : 5)));
  const moved = len < 1e-3 ? 0 : (P.walkSpeed + (P.runSpeed - P.walkSpeed) * s.running) * (1 - 0.3 * s.fatigue) * dt;
  if (moved > 0) {
    wx /= len;
    wz /= len;
    const ox = Math.sin(a) * h + wx * moved, oz = Math.cos(a) * h + wz * moved;
    const h0 = h;
    // Más lejos que esto no se aleja: se sigue caminando y ella queda igual.
    h = Math.min(Math.hypot(ox, oz), Math.max(P.voidFar, h0));
    const a1 = Math.atan2(ox, oz);
    // Acercándose: la altura y el lado, hacia donde va a aparecer.
    const k = h < h0 ? clamp((h0 - h) / Math.max(1e-6, h0 - to.r), 0, 1) : 0;
    s.pos.y += (to.y - s.pos.y) * k;
    const turn = wrapAngle(to.angle - a1) * k;
    a = a1 + turn;
    turnBy(turn);
  }
  s.pos.x = t.x + Math.sin(a) * h;
  s.pos.z = t.z + Math.cos(a) * h;
  if (moved > 0) advanceSteps(s, moved, events);

  // Llegó: el mundo vuelve alrededor de los dos.
  if (!above && h <= to.r + 1e-6) {
    turnBy(wrapAngle(to.angle - a));
    s.pos.x = t.x + Math.sin(to.angle) * to.r;
    s.pos.z = t.z + Math.cos(to.angle) * to.r;
    s.pos.y = to.y;
    s.surface = surfaceAt(s.pos.x, s.pos.z);
    l.lost = false;
    l.spot = null;
  }
}
