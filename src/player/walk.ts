// Caminar sin la piedra: para bajar a buscarla o rodearla. Y lo empinado:
//
// - Hasta P.walkMaxDeg se camina (subiendo, más lento). Más empinado hacia
//   donde va, no se queda trabado: sigue la ladera de costado.
// - Desde P.slideDeg, sin agarre, se resbala ladera abajo (mojado, más).
// - Resbalando muy rápido, o por algo muy empinado, cae rodando: la vista
//   gira y se golpea con el terreno y las rocas. Al frenar queda tirado y se
//   levanta despacio.
// - Escalar: en lo muy empinado los clics son las manos. Cada clic clava una
//   mano más arriba (alternando); con la otra ya agarrada, se levanta un
//   tramo. Con una mano agarrada no resbala. Cansa; agotado no puede subir,
//   pero se sostiene.

import { P } from '../config.ts';
import type { Physics } from '../physics.ts';
import { groundSlope, heightAt, surfaceAt, terrain } from '../world/terrain.ts';
import { weather } from '../world/weather.ts';
import { BLOCKERS } from '../world/inscriptions.ts';
import { advanceSteps } from './body.ts';
import { type Intent, type PlayerState, type SimEvent, clamp } from './state.ts';

const DEG = Math.PI / 180;
const G = 9.81;

export function updateWalk(s: PlayerState, ph: Physics, intent: Intent, dt: number, events: SimEvent[]): void {
  s.pitch = clamp(s.pitch, -1.3, 1.3);
  const g = groundSlope(s.pos.x, s.pos.z, 0.6);
  const clickL = !!intent.handL && !s.prevHandL;
  const clickR = !!intent.handR && !s.prevHandR;
  s.prevHandL = !!intent.handL;
  s.prevHandR = !!intent.handR;

  // Tirado en el suelo (después de caer): se levanta despacio.
  if (s.lying > 0 && s.tumble <= 0) {
    s.lying = Math.max(0, s.lying - dt / P.getUpSeconds);
    s.running = 0;
    if (s.lying > 0.3) return;
  }

  // Cayendo y rodando.
  if (s.tumble > 0) {
    tumble(s, ph, g, dt, events);
    return;
  }

  const holding = s.climb[0].planted || s.climb[1].planted;
  const steep = g.deg > P.walkMaxDeg;

  // Escalar: en lo empinado, cada clic clava una mano más arriba.
  if (steep && !s.exhausted) {
    for (const [i, click] of [[0, clickL], [1, clickR]] as const) {
      if (!click || s.climbLast === i) continue; // hay que alternar
      const side = i === 0 ? -1 : 1;
      const rx = g.downZ, rz = -g.downX; // de costado
      const ax = s.pos.x - g.downX * P.climbReach + rx * side * 0.25;
      const az = s.pos.z - g.downZ * P.climbReach + rz * side * 0.25;
      const h = s.climb[i];
      h.from = { ...h.at };
      if (!h.planted) h.from = { x: s.pos.x + rx * side * 0.25, y: s.pos.y + 0.9, z: s.pos.z + rz * side * 0.25 };
      h.at = { x: ax, y: heightAt(ax, az), z: az };
      h.planted = true;
      h.move = 0;
      s.climbLast = i;
      events.push({ type: 'climbGrip' });
      // Con la otra ya agarrada: se levanta un tramo, y esa otra queda atrás.
      const other = s.climb[1 - i];
      if (other.planted) {
        const tx = s.pos.x - g.downX * P.climbStep, tz = s.pos.z - g.downZ * P.climbStep;
        s.pull = { x: tx, y: heightAt(tx, tz), z: tz, t: 0 };
        s.fatigue = Math.min(1, s.fatigue + P.climbFatigue * (P.fatigueEnabled ? 1 : 0));
      }
    }
  }
  for (const h of s.climb) h.move = Math.min(1, h.move + dt / 0.25);
  // Ya en terreno caminable, las manos se sueltan. Agotado no: no puede
  // clavar otra mano, pero las que tiene lo sostienen hasta recuperarse.
  if (g.deg < P.walkMaxDeg - 4) {
    for (const h of s.climb) h.planted = false;
    s.climbLast = -1;
  }

  // Levantándose escalando: el cuerpo sube hacia el nuevo agarre.
  if (s.pull.t < 1) {
    const k = Math.min(1, s.pull.t + dt / 0.45);
    const e = 1 - Math.exp(-dt * 8);
    s.pos.x += (s.pull.x - s.pos.x) * e;
    s.pos.z += (s.pull.z - s.pos.z) * e;
    s.pos.y = heightAt(s.pos.x, s.pos.z);
    s.pull.t = k;
    advanceSteps(s, 0.1 * dt, events);
  }

  // Resbalar: sin agarre en lo muy empinado, la gravedad gana al roce.
  const wet = weather().wet;
  const mu = P.slideFriction * (1 - 0.4 * wet);
  const th = g.deg * DEG;
  if (!holding && g.deg > P.slideDeg) {
    const a = G * (Math.sin(th) - mu * Math.cos(th));
    s.slide.x += g.downX * Math.max(0.6, a) * dt;
    s.slide.z += g.downZ * Math.max(0.6, a) * dt;
  } else {
    // Frena: roce con el suelo (o agarrado).
    const f = Math.exp(-dt * (holding ? 20 : 4));
    s.slide.x *= f;
    s.slide.z *= f;
  }
  const sv = Math.hypot(s.slide.x, s.slide.z);
  if (sv > 0.05) {
    const nx = s.pos.x + s.slide.x * dt, nz = s.pos.z + s.slide.z * dt;
    s.pos.x = nx;
    s.pos.z = nz;
    s.pos.y = heightAt(nx, nz);
    s.running = 0;
    // Muy rápido, o cayendo por algo muy empinado: rueda.
    if (sv > P.tumbleSpeed || (g.deg > P.tumbleDeg && sv > 2)) {
      s.tumble = 1;
      s.lying = 1;
      s.shake = Math.max(s.shake, 0.8);
      for (const h of s.climb) h.planted = false;
      events.push({ type: 'hit', strength: 0.6 });
      return;
    }
    if (sv > 0.6) return; // resbalando: no se controla
  }

  // Caminar.
  const fx = -Math.sin(s.lookYaw), fz = -Math.cos(s.lookYaw);
  const rx = Math.cos(s.lookYaw), rz = -Math.sin(s.lookYaw);
  let wx = fx * intent.fwd + rx * intent.strafe;
  let wz = fz * intent.fwd + rz * intent.strafe;
  const len = Math.hypot(wx, wz);
  const wantsRun = intent.run && len > 1e-3 && intent.fwd >= 0 && !s.exhausted && s.fatigue < 0.95 && s.leash < 0.3 && !steep;
  s.running += ((wantsRun ? 1 : 0) - s.running) * (1 - Math.exp(-dt * (wantsRun ? 3 : 5)));
  if (len < 1e-3 || holding) return; // escalando, se avanza con las manos
  wx /= len;
  wz /= len;

  let speed = (P.walkSpeed + (P.runSpeed - P.walkSpeed) * s.running) * (1 - 0.3 * s.fatigue) * (1 - 0.8 * s.leash);
  const probe = 0.4;
  const h0 = heightAt(s.pos.x, s.pos.z);
  const grade = (heightAt(s.pos.x + wx * probe, s.pos.z + wz * probe) - h0) / probe;
  const maxGrade = Math.tan(P.walkMaxDeg * DEG);
  if (grade > maxGrade) {
    // Demasiado empinado hacia donde va: no se traba, sigue la ladera de
    // costado (se le saca lo que sube).
    const up = -(wx * g.downX + wz * g.downZ); // cuánto apunta cuesta arriba
    wx += g.downX * up;
    wz += g.downZ * up;
    const l2 = Math.hypot(wx, wz);
    if (l2 < 0.2) return;
    wx /= l2;
    wz /= l2;
    speed *= 0.5 * l2;
  } else if (grade > 0) speed *= 1 - clamp(grade / maxGrade, 0, 1) * 0.7;

  let nx = s.pos.x + wx * speed * dt;
  let nz = s.pos.z + wz * speed * dt;
  [nx, nz] = collide(s, ph, nx, nz);

  const moved = Math.hypot(nx - s.pos.x, nz - s.pos.z);
  s.pos.x = nx;
  s.pos.z = nz;
  s.pos.y = heightAt(nx, nz);
  s.surface = surfaceAt(nx, nz);
  advanceSteps(s, moved, events);
}

/** Cayendo y rodando por la ladera: golpes, giros, y al final queda tirado. */
function tumble(s: PlayerState, ph: Physics, g: { deg: number; downX: number; downZ: number }, dt: number, events: SimEvent[]): void {
  const th = g.deg * DEG;
  const mu = P.slideFriction * 0.8 * (1 - 0.3 * weather().wet);
  const a = G * (Math.sin(th) - mu * Math.cos(th));
  s.slide.x += g.downX * a * dt;
  s.slide.z += g.downZ * a * dt;
  const sv = Math.hypot(s.slide.x, s.slide.z);
  // Golpes contra el terreno: más seguidos cuanto más rápido.
  if (Math.random() < dt * sv * 0.7) {
    const strength = clamp(sv / 8, 0.2, 1);
    s.shake = Math.max(s.shake, 0.4 + 0.5 * strength);
    s.fatigue = Math.min(1, s.fatigue + 0.01 * strength * (P.fatigueEnabled ? 1 : 0));
    events.push({ type: 'hit', strength });
    // Cada golpe le saca velocidad y lo desvía un poco.
    const k = 0.8;
    const turn = (Math.random() - 0.5) * 0.8;
    const c = Math.cos(turn), sn = Math.sin(turn);
    const vx = s.slide.x * c - s.slide.z * sn, vz = s.slide.x * sn + s.slide.z * c;
    s.slide.x = vx * k;
    s.slide.z = vz * k;
  }
  s.tumbleSpin += sv * dt * 1.6;
  let nx = s.pos.x + s.slide.x * dt;
  let nz = s.pos.z + s.slide.z * dt;
  const [cx, cz] = collide(s, ph, nx, nz);
  if (Math.hypot(cx - nx, cz - nz) > 1e-3) {
    // Se dio contra una roca o un árbol: rebota y frena.
    s.slide.x *= -0.3;
    s.slide.z *= -0.3;
    s.shake = 1;
    events.push({ type: 'hit', strength: 1 });
  }
  nx = cx;
  nz = cz;
  s.pos.x = nx;
  s.pos.z = nz;
  s.pos.y = heightAt(nx, nz);
  // Frenó en algo más plano: queda tirado.
  if (sv < 1 && g.deg < P.slideDeg) {
    s.tumble = 0;
    s.slide.x = s.slide.z = 0;
    s.lying = 1;
  }
}

/** No atravesar la piedra ni los frenos. */
function collide(s: PlayerState, ph: Physics, nx: number, nz: number): [number, number] {
  const t = ph.rock.translation();
  [nx, nz] = pushOut(nx, nz, t.x, t.z, 1.15);
  for (const b of BLOCKERS) [nx, nz] = pushOut(nx, nz, b.x, b.z, b.r);
  for (const o of terrain().obstacles) {
    if (Math.abs(o.x - nx) > 6 || Math.abs(o.z - nz) > 6) continue;
    if (o.kind === 'boulder') [nx, nz] = pushOut(nx, nz, o.x, o.z, o.size + 0.35);
    else if (o.kind === 'olive' || o.kind === 'cypress') [nx, nz] = pushOut(nx, nz, o.x, o.z, o.size + 0.3);
    else if (o.kind === 'wall' && Math.abs(nx - o.x) < o.size + 0.3 && Math.abs(nz - o.z) < 0.65) {
      nz = o.z + Math.sign(s.pos.z - o.z || 1) * 0.65;
    }
  }
  return [nx, nz];
}

function pushOut(x: number, z: number, cx: number, cz: number, r: number): [number, number] {
  const dx = x - cx, dz = z - cz;
  const d = Math.hypot(dx, dz);
  if (d >= r || d < 1e-6) return [x, z];
  return [cx + (dx / d) * r, cz + (dz / d) * r];
}
