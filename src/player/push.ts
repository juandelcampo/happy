// Empujar, desequilibrio, reacomodo, soltar y caída por error.
// El jugador no es un cuerpo físico: se apoya detrás de la piedra y le
// aplica fuerzas. La piedra sí es física y el terreno decide el resto.

import { P } from '../config.ts';
import { PHYSICS_DT, type Physics } from '../physics.ts';
import { SURFACE_FRICTION, SURFACE_SPEED, groundSlope, heightAt, pebbleToWedge, slopeAlong, surfaceAt } from '../world/course.ts';
import { ROCK_AXES, ROCK_COM } from '../world/rockShape.ts';
import {
  type Intent,
  type PlayerState,
  type EscapeCause,
  type SimEvent,
  clamp,
  lerp,
  smoothstep,
  wrapAngle,
} from './state.ts';

const G = 9.81;
const DEG = Math.PI / 180;

/** 0 en pendiente suave, 1 en la más fuerte. */
export function slopeT(deg: number): number {
  return clamp((deg - P.slopeEasyDeg) / (P.slopeSteepDeg - P.slopeEasyDeg), 0, 1);
}

/** Intervalo ideal de reacomodo para una pendiente (s). */
export function idealInterval(deg: number): number {
  return lerp(P.rhythmEasy, P.rhythmSteep, slopeT(deg));
}

function headingVec(yaw: number): [number, number] {
  return [-Math.sin(yaw), -Math.cos(yaw)];
}

/** Rota un vector local por el cuaternión de la piedra. */
function rotate(q: { x: number; y: number; z: number; w: number }, x: number, y: number, z: number): [number, number, number] {
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  return [
    ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  ];
}

/** Cuánto sobresale la piedra hacia atrás (hacia el jugador) en horizontal. */
export function rockBackExtent(ph: Physics, hx: number, hz: number): number {
  const q = ph.rock.rotation();
  const h = ph.hull;
  let best = 0;
  for (let i = 0; i < h.length; i += 3) {
    const [x, , z] = rotate(q, h[i], h[i + 1], h[i + 2]);
    const d = -(x * hx + z * hz);
    if (d > best) best = d;
  }
  return best;
}

/** Datos del entorno de la piedra, para todas las fases. */
export function updateDerived(s: PlayerState, ph: Physics): void {
  const t = ph.rock.translation();
  const v = ph.rock.linvel();
  const [hx, hz] = headingVec(s.pushYaw);
  s.slopeDeg = slopeAlong(t.x, t.z, hx, hz);
  s.onLanding = groundSlope(t.x, t.z).deg < P.landingDeg;
  s.surface = surfaceAt(t.z);
  const th = s.slopeDeg * DEG;
  const dx = hx * Math.cos(th), dy = Math.sin(th), dz = hz * Math.cos(th);
  s.rockSpeedAlong = v.x * dx + v.y * dy + v.z * dz;
  s.rockSpeed = Math.hypot(v.x, v.y, v.z);
}

function contactTarget(s: PlayerState, ph: Physics): { x: number; z: number } {
  const t = ph.rock.translation();
  const [bx, bz] = headingVec(s.bodyYaw);
  const e = rockBackExtent(ph, bx, bz);
  return { x: t.x - bx * (e + P.contactGap), z: t.z - bz * (e + P.contactGap) };
}

/** Puede agarrar la piedra desde donde está caminando. */
export function canEngage(s: PlayerState, ph: Physics): boolean {
  if (s.rockSpeed > 0.3) return false;
  const t = ph.rock.translation();
  const dx = t.x - s.pos.x, dz = t.z - s.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 2.3) return false;
  const toYaw = Math.atan2(-dx, -dz);
  return Math.abs(wrapAngle(toYaw - s.lookYaw)) < 35 * DEG;
}

export function startEngage(s: PlayerState, ph: Physics, events: SimEvent[]): void {
  const t = ph.rock.translation();
  s.bodyYaw = Math.atan2(-(t.x - s.pos.x), -(t.z - s.pos.z));
  s.pushYaw = s.bodyYaw;
  s.phase = 'engaging';
  s.engageT = 0;
  s.imbalance = 0;
  s.holdT = 0;
  s.freeLook = false;
  events.push({ type: 'engage' });
}

/**
 * Atajarla: la piedra baja rodando despacio, el jugador está delante, en su
 * camino, mirándola.
 */
export function canCatch(s: PlayerState, ph: Physics): boolean {
  if (s.exhausted || s.rockSpeed < 0.3 || s.rockSpeed > P.catchSpeed) return false;
  const t = ph.rock.translation();
  const v = ph.rock.linvel();
  const hv = Math.hypot(v.x, v.z);
  if (hv < 0.2) return false;
  const ux = v.x / hv, uz = v.z / hv;
  const rx = s.pos.x - t.x, rz = s.pos.z - t.z;
  const ahead = rx * ux + rz * uz; // > 0: el jugador está en su camino
  const lateral = Math.abs(-rx * uz + rz * ux);
  if (ahead < 0.3 || ahead > ROCK_AXES.x + 2.0 || lateral > 1.0) return false;
  const toYaw = Math.atan2(-(t.x - s.pos.x), -(t.z - s.pos.z));
  return Math.abs(wrapAngle(toYaw - s.lookYaw)) < 50 * DEG;
}

export function catchRock(s: PlayerState, ph: Physics, events: SimEvent[]): void {
  const speed = s.rockSpeed;
  startEngage(s, ph, events);
  s.fatigue = Math.min(1, s.fatigue + 0.04 + 0.1 * (speed / P.catchSpeed));
  s.shake = Math.max(s.shake, 0.25 + 0.3 * (speed / P.catchSpeed));
  events.push({ type: 'catch', strength: speed / P.catchSpeed });
}

/**
 * Si viene demasiado rápido para atajarla, no atraviesa al jugador: lo
 * aparta de un golpe.
 */
export function dodgeRock(s: PlayerState, ph: Physics, events: SimEvent[]): void {
  if (s.rockSpeed < 0.6) return;
  const t = ph.rock.translation();
  const v = ph.rock.linvel();
  const hv = Math.hypot(v.x, v.z);
  const rx = s.pos.x - t.x, rz = s.pos.z - t.z;
  const d = Math.hypot(rx, rz);
  const reach = ROCK_AXES.x + 0.35;
  if (d >= reach || hv < 0.1) return;
  // Hacia el costado de su trayectoria donde ya está el jugador.
  const ux = v.x / hv, uz = v.z / hv;
  const side = Math.sign(-rx * uz + rz * ux) || 1;
  const px = -uz * side, pz = ux * side;
  const push = reach - d + 0.4;
  s.pos.x += px * push;
  s.pos.z += pz * push;
  s.pos.y = heightAt(s.pos.x, s.pos.z);
  if (s.shake < 0.6) events.push({ type: 'knocked' });
  s.shake = Math.max(s.shake, 0.8);
}

/** Pone al jugador con las manos sobre la piedra, mirando cuesta arriba. */
export function placeAtRock(s: PlayerState, ph: Physics): void {
  const t = ph.rock.translation();
  let g = groundSlope(t.x, t.z, 3);
  if (g.deg < 1.5) g = groundSlope(t.x, t.z + 6, 3); // en un rellano, mirar hacia la próxima subida
  const yaw = g.deg > 0.5 ? Math.atan2(g.downX, g.downZ) : Math.PI; // cuesta arriba = opuesto a "abajo"
  s.bodyYaw = s.pushYaw = s.lookYaw = yaw;
  s.pitch = -0.12;
  s.phase = 'contact';
  s.pushing = false;
  s.imbalance = 0;
  s.holdT = 0;
  s.anchored = false;
  s.freeLook = false;
  s.running = 0;
  const target = contactTarget(s, ph);
  s.pos = { x: target.x, y: heightAt(target.x, target.z), z: target.z };
}

/** Lógica por cuadro en contacto con la piedra (o acercándose a ella). */
export function updateContact(s: PlayerState, ph: Physics, intent: Intent, dt: number, events: SimEvent[]): void {
  s.resettleCooldown = Math.max(0, s.resettleCooldown - dt);

  if (s.phase === 'engaging') {
    s.engageT += dt;
    const target = contactTarget(s, ph);
    const k = 1 - Math.exp(-dt * 6);
    s.pos.x += (target.x - s.pos.x) * k;
    s.pos.z += (target.z - s.pos.z) * k;
    s.pos.y = heightAt(s.pos.x, s.pos.z);
    clampLook(s, dt, false);
    if (s.engageT > 0.5) s.phase = 'contact';
    s.pushing = false;
    return;
  }

  // Soltar y alejarse
  if (intent.leave) {
    s.phase = 'walking';
    s.pushing = false;
    if (!s.onLanding) s.holdT = P.holdSeconds;
    events.push({ type: 'release' });
    return;
  }

  // Cansancio máximo: las manos ceden
  if (!s.exhausted && s.fatigue >= 1) {
    s.exhausted = true;
    events.push({ type: 'exhausted' });
  } else if (s.exhausted && s.fatigue < P.exhaustedUntil) {
    s.exhausted = false;
  }

  // Mirada libre hacia atrás (solo en rellano, sin empujar)
  if (intent.push && s.freeLook) s.freeLook = false;
  const wantsPush = intent.push && !s.exhausted;
  clampLook(s, dt, !wantsPush && s.onLanding);
  const lookOffset = wrapAngle(s.lookYaw - s.bodyYaw);
  const lookSettled = Math.abs(lookOffset) <= P.lookYawLimitDeg * DEG + 0.02;
  s.pushing = wantsPush && lookSettled;

  // Dirección: el empuje sigue la mirada, hasta ±30° del cuerpo, y el
  // cuerpo rodea la piedra de a poco para acompañarlo.
  const steer = clamp(lookOffset, -P.steerMaxDeg * DEG, P.steerMaxDeg * DEG);
  if (s.pushing) {
    s.pushYaw = s.bodyYaw + steer;
    const moving = clamp(Math.abs(s.rockSpeedAlong) / 0.3, 0.25, 1);
    const turn = wrapAngle(s.pushYaw - s.bodyYaw);
    s.bodyYaw = wrapAngle(s.bodyYaw + clamp(turn, -P.turnRate * moving * dt, P.turnRate * moving * dt));
  } else {
    s.pushYaw = s.bodyYaw;
  }

  // Velocidad deseada y fuerza disponible
  const sT = slopeT(s.slopeDeg);
  const fatigueMul = 1 - 0.4 * smoothstep(0.35, 1, s.fatigue);
  s.targetSpeed = lerp(P.speedEasy, P.speedSteep, sT) * (SURFACE_SPEED[s.surface as keyof typeof SURFACE_SPEED] ?? 1) * fatigueMul;

  // Esfuerzo: si la piedra no avanza, se empuja cada vez más fuerte.
  if (s.pushing && s.rockSpeedAlong < Math.min(0.05, s.targetSpeed * 0.3)) s.effort = Math.min(1, s.effort + dt / P.effortRise);
  else s.effort = Math.max(0, s.effort - dt / (s.rockSpeedAlong > s.targetSpeed ? 0.15 : 0.4));

  // Desequilibrio
  if (s.pushing) {
    let rate = P.idealImbalance / idealInterval(s.slopeDeg);
    if (s.fatigue > 0.7) rate *= 1 + 0.6 * ((s.fatigue - 0.7) / 0.3);
    if (s.surface === 'gravel') {
      rate *= P.gravelImbalanceMul;
      if (Math.abs(s.rockSpeedAlong) > 0.05 && Math.random() < P.gravelKickPerSec * dt) s.imbalance += P.gravelKick;
    }
    s.imbalance += rate * dt;
  } else if (s.onLanding) {
    s.imbalance = Math.max(0, s.imbalance - 0.15 * dt);
  } else {
    s.imbalance += (0.3 * P.idealImbalance / idealInterval(s.slopeDeg)) * dt;
  }

  // De qué lado tiende a volcarse: hacia donde está su centro de masa.
  {
    const q = ph.rock.rotation();
    const [cx, , cz] = rotate(q, ROCK_COM.x, ROCK_COM.y, ROCK_COM.z);
    const [hx, hz] = headingVec(s.pushYaw);
    const side = cx * -hz + cz * hx; // proyección sobre la derecha
    if (Math.abs(side) > 0.015) s.heavySide = Math.sign(side);
  }

  // Reacomodar
  if (intent.resettle && s.resettleCooldown <= 0) resettle(s, ph, events);
  s.resettleAnim = Math.max(0, s.resettleAnim - dt / 0.35);

  // Ritmo bueno sostenido
  s.goodRhythmTime = s.rhythmQuality > 0.7 && s.pushing ? s.goodRhythmTime + dt : s.rhythmQuality > 0.7 ? s.goodRhythmTime : 0;

  // Soltar en pendiente: las manos sostienen cada vez menos
  // Si al soltar hay una piedrita justo detrás (cuesta abajo) y la pendiente
  // lo permite, la piedra se calza en ella: queda anclada y las manos se
  // apoyan en vez de ir cediendo.
  if (!s.pushing && !s.onLanding) {
    if (s.anchored) {
      s.anchored = s.rockSpeed < 1.0;
    } else if (s.holdT > 0.1 && s.holdT < P.holdSeconds && s.rockSpeed < 0.8) {
      const t0 = ph.rock.translation();
      const g = groundSlope(t0.x, t0.z);
      // Cuanto más empinado, más grande tiene que ser la piedrita.
      const minR = lerp(0.03, 0.07, clamp(g.deg / P.anchorMaxDeg, 0, 1));
      s.anchored =
        g.deg < P.anchorMaxDeg &&
        (s.rockSpeed < 0.04 || pebbleToWedge(t0.x, t0.z, g.downX, g.downZ, minR) !== null);
    }
    if (!s.anchored) s.holdT += dt;
  } else {
    s.anchored = false;
    if (s.pushing) s.holdT = 0;
    else s.holdT = Math.max(0, s.holdT - dt * 2);
  }

  // Caída por error
  const t = ph.rock.translation();
  const [bx, bz] = headingVec(s.bodyYaw);
  const gapNow = (t.x - s.pos.x) * bx + (t.z - s.pos.z) * bz;
  const tooFar = gapNow > rockBackExtent(ph, bx, bz) + P.contactGap + 0.9;
  if (s.imbalance >= 1) {
    escape(s, ph, events, 'imbalance');
    return;
  }
  if (s.rockSpeedAlong < -P.escapeSpeed || tooFar) {
    const cause = tooFar ? 'tooFar' : s.exhausted ? 'exhausted' : s.pushing ? 'jolt' : 'released';
    escape(s, ph, events, cause);
    return;
  }

  // El cuerpo sigue a la piedra
  const target = contactTarget(s, ph);
  const k = 1 - Math.exp(-dt * 10);
  const ox = s.pos.x, oz = s.pos.z;
  s.pos.x += (target.x - s.pos.x) * k;
  s.pos.z += (target.z - s.pos.z) * k;
  s.pos.y = heightAt(s.pos.x, s.pos.z);
  const moved = Math.hypot(s.pos.x - ox, s.pos.z - oz);
  if (s.pushing) s.pushedDistance += moved;
}

function clampLook(s: PlayerState, dt: number, allowFree: boolean): void {
  const lim = P.lookYawLimitDeg * DEG;
  let off = wrapAngle(s.lookYaw - s.bodyYaw);
  if (s.freeLook) {
    s.pitch = clamp(s.pitch, -1.3, 1.3);
    return;
  }
  if (Math.abs(off) > lim) {
    const excess = Math.abs(off) - lim;
    // Volver suave al rango (si viene de mirar libre) o tope duro.
    if (excess > 0.05) {
      off = Math.sign(off) * (lim + excess * Math.exp(-dt * 6));
    } else {
      off = Math.sign(off) * lim;
    }
    s.lookYaw = wrapAngle(s.bodyYaw + off);
  }
  s.pitch = clamp(s.pitch, -P.lookDownDeg * DEG, P.lookUpDeg * DEG);
  if (!allowFree) s.lookOverflow = 0;
  if (s.lookOverflow > 0.35 && allowFree) s.freeLook = true;
}

/** Ingreso de mouse. Devuelve cuánto se intentó pasar del tope (para mirar atrás). */
export function applyMouseLook(s: PlayerState, dx: number, dy: number): void {
  const sens = P.mouseSens;
  const inContact = s.phase === 'contact' || s.phase === 'engaging';
  const before = wrapAngle(s.lookYaw - s.bodyYaw);
  s.lookYaw = wrapAngle(s.lookYaw - dx * sens);
  s.pitch -= dy * sens;
  if (inContact && !s.freeLook) {
    const lim = P.lookYawLimitDeg * DEG;
    const after = wrapAngle(s.lookYaw - s.bodyYaw);
    if (Math.abs(after) > lim && Math.abs(before) >= lim - 0.01 && Math.sign(after) === Math.sign(before)) {
      s.lookOverflow += Math.abs(dx * sens);
    } else if (Math.abs(after) < lim - 0.05) {
      s.lookOverflow = 0;
    }
  }
  if (!inContact || s.freeLook) s.pitch = clamp(s.pitch, -1.3, 1.3);
}

export function resettle(s: PlayerState, ph: Physics, events: SimEvent[]): void {
  if (s.phase !== 'contact') return;
  const q = s.imbalance;
  let quality: number;
  let early = false;
  if (q < P.earlyBelow) {
    early = true;
    s.fatigue = Math.min(1, s.fatigue + P.earlyFatigue);
    quality = 0.3 * (q / P.earlyBelow);
  } else {
    quality = clamp(1 - Math.abs(q - P.idealImbalance) / 0.3, 0.2, 1);
  }
  s.imbalance = 0;
  s.rhythmQuality = s.rhythmQuality * 0.8 + quality * 0.2;
  s.resettleCooldown = 0.3;
  s.resettleAnim = 1;
  s.resettleEarly = early;
  // El gesto asienta la piedra: frena el vuelco lateral.
  const w = ph.rock.angvel();
  const [hx, hz] = headingVec(s.pushYaw);
  const along = w.x * hx + w.z * hz;
  ph.rock.setAngvel({ x: w.x - hx * along * 0.7, y: w.y * 0.6, z: w.z - hz * along * 0.7 }, true);
  events.push({ type: 'resettle', quality, early });
}

function escape(s: PlayerState, ph: Physics, events: SimEvent[], cause: EscapeCause): void {
  const fromImbalance = cause === 'imbalance';
  s.lastEscape = cause;
  s.phase = 'slipping';
  s.pushing = false;
  s.slipT = 0;
  s.shake = 1;
  s.imbalance = 0;
  s.holdT = 0;
  s.freeLook = false;
  s.fatigue = Math.min(1, s.fatigue + 0.08);
  s.rhythmQuality *= 0.6;
  if (fromImbalance) {
    // La piedra se vuelca hacia su lado pesado y cae hacia atrás.
    const m = P.rockMass;
    const [hx, hz] = headingVec(s.pushYaw);
    const slope = Math.max(0, Math.sin(s.slopeDeg * DEG));
    const back = m * (0.5 + slope * 4);
    const side = m * 0.5 * s.heavySide;
    ph.rock.applyImpulse({ x: -hx * back + -hz * side, y: m * 0.4, z: -hz * back + hx * side }, true);
    ph.rock.applyTorqueImpulse({ x: hx * s.heavySide * m * 0.6, y: (Math.random() - 0.5) * m * 0.3, z: hz * s.heavySide * m * 0.6 }, true);
  }
  events.push({ type: 'escape', cause });
}

/**
 * Fuerzas sobre la piedra, en cada paso de física. Se usan impulsos
 * (fuerza × dt) para no acumular fuerzas entre pasos.
 */
export function applyRockForces(s: PlayerState, ph: Physics): void {
  const dt = PHYSICS_DT;
  const rock = ph.rock;
  const t = rock.translation();
  const v = rock.linvel();
  const m = P.rockMass;
  const [hx, hz] = headingVec(s.pushYaw);
  const slopeDeg = slopeAlong(t.x, t.z, hx, hz);
  const th = slopeDeg * DEG;
  const dx = hx * Math.cos(th), dy = Math.sin(th), dz = hz * Math.cos(th);
  const vAlong = v.x * dx + v.y * dy + v.z * dz;
  const ground = groundSlope(t.x, t.z);
  const onLanding = ground.deg < P.landingDeg;
  const near = t.y - heightAt(t.x, t.z) < 1.0; // apoyada en el suelo

  // Agarre del suelo: el del terreno, salvo mientras se empuja.
  const pushingNow = s.phase === 'contact' && s.pushing;
  const holding = s.phase === 'contact' || s.phase === 'engaging';
  ph.terrain.setFriction(SURFACE_FRICTION[surfaceAt(t.z)]);
  const unheld = !holding || (!s.pushing && !s.anchored && s.holdT >= P.holdSeconds);
  // Solo una piedra que ya rueda cuesta abajo pierde agarre y se acelera:
  // quieta, puede quedar anclada en una piedrita o en una cara plana.
  const vDown = v.x * ground.downX + v.z * ground.downZ;
  const rolling = vDown > P.creepMinSpeed;
  const loose = unheld && rolling && ground.deg >= P.landingDeg;
  ph.rockCollider.setFriction(pushingNow ? P.pushFriction : loose ? P.looseFriction : P.rockFriction);

  if (holding) {
    let F = 0;
    if (s.pushing) {
      const maxF = m * G * Math.sin(30 * DEG) * P.strength * (1 - 0.25 * s.fatigue);
      const mu = Math.min(P.pushFriction, SURFACE_FRICTION[surfaceAt(t.z)]);
      F = m * (G * Math.max(0, Math.sin(th)) + P.pushGain * (s.targetSpeed - vAlong));
      // La ayuda contra el roce se apaga al acercarse a la velocidad deseada.
      const fade = clamp(1.5 - vAlong / Math.max(0.05, s.targetSpeed), 0, 1);
      if (near) F += m * G * Math.cos(th) * mu * P.frictionAssist * fade;
      F = clamp(F, 0, maxF);
      F += (maxF - F) * s.effort * s.effort;
    } else if (s.anchored) {
      // Calzada en la piedrita: el suelo la sostiene.
      F = m * G * Math.max(0, Math.sin(th)) + m * 4 * Math.max(0, -vAlong);
    } else if (!onLanding) {
      const k = clamp(1 - s.holdT / P.holdSeconds, 0, 1);
      const hold = P.holdStart * Math.pow(k, 1.5);
      F = m * G * Math.max(0, Math.sin(th)) * hold + m * P.holdDamping * k * Math.max(0, -vAlong);
    } else {
      F = m * 1.5 * Math.max(0, -vAlong);
    }
    // Hacerla rodar: las manos la vuelcan hacia adelante sobre sus aristas.
    if (s.pushing && F > 0) {
      const ax = hz, az = -hx; // eje de rodadura: arriba × adelante
      const w = rock.angvel();
      const wa = w.x * ax + w.z * az;
      const iEff = m * 1.4 * P.rollRadius * P.rollRadius; // inercia respecto del punto de apoyo
      const want = s.targetSpeed / P.rollRadius;
      const maxT = P.rollTorque * (1 - 0.25 * s.fatigue);
      const tau = clamp(iEff * P.rollGain * (want - wa), -maxT * 0.3, maxT);
      rock.applyTorqueImpulse({ x: ax * tau * dt, y: 0, z: az * tau * dt }, true);
    }
    if (F > 0) {
      const px = t.x - hx * 0.2, py = t.y + P.pushHeight, pz = t.z - hz * 0.2;
      rock.applyImpulseAtPoint({ x: dx * F * dt, y: dy * F * dt, z: dz * F * dt }, { x: px, y: py, z: pz }, true);
    }
    // Las manos corrigen la deriva lateral y el giro sobre sí misma.
    if (s.pushing) {
      const rx = -hz, rz = hx;
      const vLat = v.x * rx + v.z * rz;
      const lim = m * G * 0.35;
      const fl = clamp(-m * P.lateralGrip * vLat, -lim, lim) * dt;
      rock.applyImpulse({ x: rx * fl, y: 0, z: rz * fl }, true);
      const w = rock.angvel();
      rock.setAngvel({ x: w.x, y: w.y * Math.max(0, 1 - P.yawDamping * dt), z: w.z }, true);
    }
    // El desequilibrio se siente: la piedra tiende a volcarse hacia su lado pesado.
    const tq = s.heavySide * s.imbalance * s.imbalance * P.imbalanceTorque * dt;
    rock.applyTorqueImpulse({ x: hx * tq, y: 0, z: hz * tq }, true);
  }

  // En pendiente, sin nadie sosteniéndola, la piedra quiere bajar:
  // la "piedra desvergonzada" no se queda trabada en una cara plana.
  if (near && unheld && rolling && !onLanding) {
    const push = m * G * Math.sin(ground.deg * DEG) * P.creep * dt;
    rock.applyImpulse({ x: ground.downX * push, y: 0, z: ground.downZ * push }, true);
    // Volcarse cuesta abajo: eje = arriba × abajo
    const ax = ground.downZ, az = -ground.downX;
    const w = rock.angvel();
    if (w.x * ax + w.z * az < 2.5) {
      const tau = m * G * Math.max(Math.sin(ground.deg * DEG), 0.12) * P.creepRoll * dt;
      rock.applyTorqueImpulse({ x: ax * tau, y: 0, z: az * tau }, true);
    }
  }
  // En un rellano, una piedra lenta termina quieta.
  if (near && onLanding && Math.hypot(v.x, v.z) < 0.5 && !(s.phase === 'contact' && s.pushing)) {
    rock.applyImpulse({ x: -v.x * m * 1.2 * dt, y: 0, z: -v.z * m * 1.2 * dt }, true);
    const w = rock.angvel();
    rock.setAngvel({ x: w.x * (1 - 1.5 * dt), y: w.y * (1 - 1.5 * dt), z: w.z * (1 - 1.5 * dt) }, true);
  }
}
