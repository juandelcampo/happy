// Caminar sin la piedra: para bajar a buscarla o rodearla.

import { P } from '../config.ts';
import type { Physics } from '../physics.ts';
import { heightAt, surfaceAt, terrain } from '../world/terrain.ts';
import { advanceSteps } from './body.ts';
import { type Intent, type PlayerState, type SimEvent, clamp } from './state.ts';

const MAX_WALK_SLOPE = Math.tan((38 * Math.PI) / 180);

export function updateWalk(s: PlayerState, ph: Physics, intent: Intent, dt: number, events: SimEvent[]): void {
  s.pitch = clamp(s.pitch, -1.3, 1.3);
  const fx = -Math.sin(s.lookYaw), fz = -Math.cos(s.lookYaw);
  const rx = Math.cos(s.lookYaw), rz = -Math.sin(s.lookYaw);
  let wx = fx * intent.fwd + rx * intent.strafe;
  let wz = fz * intent.fwd + rz * intent.strafe;
  const len = Math.hypot(wx, wz);
  const wantsRun = intent.run && len > 1e-3 && intent.fwd >= 0 && !s.exhausted && s.fatigue < 0.95 && s.leash < 0.3;
  s.running += ((wantsRun ? 1 : 0) - s.running) * (1 - Math.exp(-dt * (wantsRun ? 3 : 5)));
  if (len < 1e-3) return;
  wx /= len;
  wz /= len;

  let speed = (P.walkSpeed + (P.runSpeed - P.walkSpeed) * s.running) * (1 - 0.3 * s.fatigue) * (1 - 0.8 * s.leash);
  const probe = 0.4;
  const h0 = heightAt(s.pos.x, s.pos.z);
  const grade = (heightAt(s.pos.x + wx * probe, s.pos.z + wz * probe) - h0) / probe;
  if (grade > MAX_WALK_SLOPE) return; // demasiado empinado para subir caminando
  if (grade > 0) speed *= 1 - clamp(grade, 0, 0.6) * 0.8;

  let nx = s.pos.x + wx * speed * dt;
  let nz = s.pos.z + wz * speed * dt;

  // No atravesar la piedra ni los frenos.
  const t = ph.rock.translation();
  [nx, nz] = pushOut(nx, nz, t.x, t.z, 1.15);
  for (const o of terrain().obstacles) {
    if (Math.abs(o.x - nx) > 6 || Math.abs(o.z - nz) > 6) continue;
    if (o.kind === 'boulder') [nx, nz] = pushOut(nx, nz, o.x, o.z, o.size + 0.35);
    else if (o.kind === 'olive' || o.kind === 'cypress') [nx, nz] = pushOut(nx, nz, o.x, o.z, o.size + 0.3);
    else if (o.kind === 'wall' && Math.abs(nx - o.x) < o.size + 0.3 && Math.abs(nz - o.z) < 0.65) {
      nz = o.z + Math.sign(s.pos.z - o.z || 1) * 0.65;
    }
  }

  const moved = Math.hypot(nx - s.pos.x, nz - s.pos.z);
  s.pos.x = nx;
  s.pos.z = nz;
  s.pos.y = heightAt(nx, nz);
  s.surface = surfaceAt(nx, nz);
  advanceSteps(s, moved, events);
}

function pushOut(x: number, z: number, cx: number, cz: number, r: number): [number, number] {
  const dx = x - cx, dz = z - cz;
  const d = Math.hypot(dx, dz);
  if (d >= r || d < 1e-6) return [x, z];
  return [cx + (dx / d) * r, cz + (dz / d) * r];
}
