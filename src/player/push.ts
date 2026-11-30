// Empujar, equilibrio, soltar y caída por error.
// El jugador no es un cuerpo físico: se apoya detrás de la piedra y le
// aplica fuerzas. La piedra sí es física y el terreno decide el resto.

import { P } from '../config.ts';
import { PHYSICS_DT, type Physics } from '../physics.ts';
import { SURFACE_FRICTION, SURFACE_SPEED, groundSlope, heightAt, pebbleToWedge, slopeAlong, surfaceAt, terrain } from '../world/terrain.ts';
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

/**
 * Mueve las manos sobre la piedra (−1 izquierda … 1 derecha). Lo llama el
 * mouse mientras se empuja; los bots lo llaman directo. Moverlas de golpe
 * cansa (se cobra en updateFatigue).
 */
export function moveHands(s: PlayerState, delta: number): void {
  const before = s.hands;
  s.hands = clamp(s.hands + delta, -1, 1);
  s.handTravel += Math.abs(s.hands - before);
}

/** Aceleración del vuelco por sí sola: inestable, más en pendiente. */
function leanGrow(s: PlayerState): number {
  return lerp(P.leanGrowEasy, P.leanGrowSteep, slopeT(s.slopeDeg));
}

/** Sesgo hacia el lado pesado. */
function leanBias(s: PlayerState): number {
  return s.heavySide * lerp(P.leanBiasEasy, P.leanBiasSteep, slopeT(s.slopeDeg));
}

/** Cuánto enderezan las manos (1/s² por unidad de manos). */
function handAuthority(s: PlayerState): number {
  return P.handAuthority * (1 - 0.35 * smoothstep(0.4, 1, s.fatigue));
}

/**
 * Un jugador que equilibra por su cuenta (para las herramientas). `delay`
 * en segundos y `slop` como error relativo de la corrección imitan a una
 * persona; con 0 y 0 equilibra perfecto.
 */
export function autoBalance(s: PlayerState, dt: number, slop = 0, seen?: { lean: number; leanVel: number }): void {
  if (!s.pushing) return;
  const target = clamp(balanceWant(s, seen ?? s) * (1 + slop * (Math.random() * 2 - 1)), -1, 1);
  moveHands(s, (target - s.hands) * Math.min(1, dt * 8));
}

/** Dónde quiere tener las manos quien equilibra bien (sin recortar). */
function balanceWant(s: PlayerState, o: { lean: number; leanVel: number }): number {
  return (leanGrow(s) * o.lean + leanBias(s) + 2.2 * o.lean + 1.6 * o.leanVel) / handAuthority(s);
}

/**
 * Equilibrar con clics, para las herramientas. Como una persona: aprieta la
 * mano del lado que cae y, si se pasa, primero afloja antes de apretar la
 * otra. `held` recuerda qué botones tiene apretados entre cuadros.
 */
export function autoGrip(
  s: PlayerState,
  intent: Intent,
  held: { l: boolean; r: boolean },
  slop = 0,
  seen?: { lean: number; leanVel: number },
  firm = false,
): void {
  if (!s.pushing) {
    held.l = held.r = false;
  } else {
    const want = clamp(balanceWant(s, seen ?? s) * (1 + slop * (Math.random() * 2 - 1)), -1, 1);
    const dead = 0.08;
    if (firm) {
      // Firme: las dos apretadas; para corregir afloja la del lado contrario.
      held.l = want < s.hands + dead;
      held.r = want > s.hands - dead;
    } else if (want > s.hands + dead) {
      if (held.l) held.l = false;
      else held.r = true;
    } else if (want < s.hands - dead) {
      if (held.r) held.r = false;
      else held.l = true;
    }
  }
  intent.gripL = held.l;
  intent.gripR = held.r;
}

/**
 * Modo clics: cuánto aprieta cada mano y cuánto se carga cada brazo. Se
 * llama en cada cuadro, en todas las fases (fuera de la piedra, aflojan).
 */
export function updateGrips(s: PlayerState, left: boolean, right: boolean, dt: number): void {
  const on = P.handMode === 'clicks' && s.phase === 'contact';
  const ramp = (g: number, down: boolean) => (down ? Math.min(1, g + dt / P.gripRise) : Math.max(0, g - dt / P.gripFall));
  s.gripL = ramp(s.gripL, on && left);
  s.gripR = ramp(s.gripR, on && right);
  // Apretar en pendiente carga el brazo; aflojar lo descarga.
  const load = lerp(P.gripStrainFlat, P.gripStrainSteep, s.onLanding ? 0 : slopeT(s.slopeDeg));
  const strain = (x: number, g: number) => clamp(x + (g * load - (1 - g) * P.gripRecover) * dt, 0, 1);
  s.strainL = strain(s.strainL, s.gripL);
  s.strainR = strain(s.strainR, s.gripR);
}

/** Lo que aprieta de verdad una mano: menos, y temblando, con el brazo cargado. */
function handPress(grip: number, strain: number, wobble: number): number {
  const tired = smoothstep(0.5, 1, strain);
  return grip * (1 - P.gripStrainLoss * tired) * (1 + P.gripStrainTremor * tired * wobble);
}

/** Agarre de las dos manos sobre la piedra, 0..1. Con el mouse, siempre firme. */
export function gripHold(s: PlayerState): number {
  if (P.handMode !== 'clicks') return 1;
  return (handPress(s.gripL, s.strainL, 0) + handPress(s.gripR, s.strainR, 0)) / 2;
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
  s.onLanding = groundSlope(t.x, t.z, 1.6).deg < P.landingDeg;
  s.surface = surfaceAt(t.x, t.z);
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
  s.lean = 0;
  s.leanVel = 0;
  s.hands = 0;
  s.holdT = 0;
  s.giveT = 0;
  s.freeLook = false;
  s.edgeT = 0;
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
  s.lean = 0;
  s.leanVel = 0;
  s.hands = 0;
  s.holdT = 0;
  s.giveT = 0;
  s.anchored = false;
  s.freeLook = false;
  s.edgeT = 0;
  s.running = 0;
  const target = contactTarget(s, ph);
  s.pos = { x: target.x, y: heightAt(target.x, target.z), z: target.z };
}

/** Lógica por cuadro en contacto con la piedra (o acercándose a ella). */
export function updateContact(s: PlayerState, ph: Physics, intent: Intent, dt: number, events: SimEvent[]): void {
  s.braceCooldown = Math.max(0, s.braceCooldown - dt);
  updateGrips(s, !!intent.gripL, !!intent.gripR, dt);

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

  // A/D dirigen: giran la mirada, y el empuje la sigue.
  if (intent.strafe !== 0 && !s.freeLook) s.lookYaw = wrapAngle(s.lookYaw - intent.strafe * P.steerRate * dt);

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

  // De qué lado tiende a volcarse: hacia donde está su centro de masa.
  // Cambia a medida que rueda, así que el lado pesado no es siempre el mismo.
  {
    const q = ph.rock.rotation();
    const [cx, , cz] = rotate(q, ROCK_COM.x, ROCK_COM.y, ROCK_COM.z);
    const [hx, hz] = headingVec(s.pushYaw);
    const side = cx * -hz + cz * hx; // proyección sobre la derecha
    s.heavySide += (clamp(side / 0.08, -1, 1) - s.heavySide) * (1 - Math.exp(-dt * 2));
  }

  // Equilibrio: la piedra es un péndulo invertido sobre su base. Se vuelca
  // sola, más rápido en pendiente y hacia su lado pesado; las manos,
  // corridas hacia el lado que cae, la enderezan. Pasarse la tira al otro.
  if (s.pushing && P.handMode === 'clicks') {
    // Con clics, las manos se corren hacia la que más aprieta.
    const wob = (k: number) => Math.sin(s.clock * k + Math.sin(s.clock * 5.3) * 2);
    const target = handPress(s.gripR, s.strainR, wob(19)) - handPress(s.gripL, s.strainL, wob(17.5));
    moveHands(s, clamp(target, -1, 1) - s.hands);
  }
  if (s.pushing) {
    const tremor = smoothstep(0.6, 1, s.fatigue) * P.fatigueTremor * Math.sin(s.clock * 23 + Math.sin(s.clock * 7) * 2);
    s.clock += dt;
    const moving = clamp(Math.abs(s.rockSpeedAlong) / Math.max(0.1, s.targetSpeed), 0.3, 1.2);
    let acc = leanGrow(s) * s.lean + leanBias(s) - handAuthority(s) * (s.hands + tremor) - P.leanDamping * s.leanVel;
    s.leanVel += acc * dt;
    // Irregularidades del suelo al avanzar; en el pedregal, más y con tirones.
    const gravel = s.surface === 'gravel';
    s.leanVel += (Math.random() * 2 - 1) * P.leanNoise * (gravel ? P.gravelNoiseMul : 1) * moving * Math.sqrt(dt);
    if (gravel && Math.abs(s.rockSpeedAlong) > 0.05 && Math.random() < P.gravelKickPerSec * dt) {
      s.leanVel += (Math.random() < 0.5 ? -1 : 1) * P.gravelKick;
    }
    s.lean += s.leanVel * dt;
  } else {
    // Sin empujar, las manos solo sostienen: la piedra se asienta de a poco.
    const settle = s.onLanding || s.anchored ? 1.2 : 0.4;
    s.leanVel *= Math.exp(-dt * 6);
    s.lean += s.leanVel * dt;
    s.lean -= Math.sign(s.lean) * Math.min(Math.abs(s.lean), settle * dt);
    s.hands -= Math.sign(s.hands) * Math.min(Math.abs(s.hands), 1.5 * dt);
  }

  // Afirmarse: un freno caro al vuelco.
  if (intent.brace && s.braceCooldown <= 0) brace(s, events);
  s.braceAnim = Math.max(0, s.braceAnim - dt / 0.35);

  // Firmeza: qué tan derecha viene la piedra (sonido y depuración).
  if (s.pushing) s.steadiness += ((1 - Math.min(1, Math.abs(s.lean) * 2)) - s.steadiness) * (1 - Math.exp(-dt / 3));
  s.steadyTime = s.steadiness > 0.75 && s.pushing ? s.steadyTime + dt : s.steadiness > 0.75 ? s.steadyTime : 0;

  // Sin empujar en pendiente las manos sostienen la piedra mientras haya
  // fuerzas; solo ceden agotadas. Si hay una piedrita justo detrás (cuesta
  // abajo), o queda quieta en una pendiente que lo permite, se calza: las
  // manos se apoyan y descansan.
  if (!s.pushing && !s.onLanding) {
    if (s.anchored) {
      s.anchored = s.rockSpeed < 1.0;
    } else if (s.holdT > 0.1 && s.rockSpeed < 0.8) {
      const t0 = ph.rock.translation();
      const g = groundSlope(t0.x, t0.z);
      // Cuanto más empinado, más grande tiene que ser la piedrita.
      const minR = lerp(0.03, 0.07, clamp(g.deg / P.anchorMaxDeg, 0, 1));
      s.anchored =
        g.deg < P.anchorMaxDeg &&
        (s.rockSpeed < 0.04 || pebbleToWedge(t0.x, t0.z, g.downX, g.downZ, minR) !== null);
    }
    s.holdT += dt;
    s.giveT = s.exhausted && !s.anchored ? s.giveT + dt : Math.max(0, s.giveT - dt * 2);
  } else {
    s.anchored = false;
    if (s.pushing) s.holdT = 0;
    else s.holdT = Math.max(0, s.holdT - dt * 2);
    s.giveT = Math.max(0, s.giveT - dt * 2);
  }

  // Caída por error
  const t = ph.rock.translation();
  const [bx, bz] = headingVec(s.bodyYaw);
  const gapNow = (t.x - s.pos.x) * bx + (t.z - s.pos.z) * bz;
  const tooFar = gapNow > rockBackExtent(ph, bx, bz) + P.contactGap + 0.9;
  // Al borde: la piedra queda colgando un instante. Las manos bien
  // corridas o afirmarse la salvan; si no, se vuelca.
  // Para salvarla hay que traerla de vuelta de verdad, no un pelo.
  if (Math.abs(s.lean) >= 1 || (s.edgeT > 0 && Math.abs(s.lean) > 0.85)) {
    const side = Math.sign(s.lean);
    if (Math.abs(s.lean) >= 1) {
      s.lean = side;
      if (s.leanVel * side > 0) s.leanVel = 0;
    }
    if (s.edgeT === 0) events.push({ type: 'edge' });
    s.edgeT += dt;
    s.shake = Math.max(s.shake, 0.35);
    if (s.edgeT >= P.edgeGrace) {
      escape(s, ph, events, 'imbalance');
      return;
    }
  } else if (s.edgeT > 0) {
    s.edgeT = 0;
    events.push({ type: 'saved' });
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
  if (P.handMode === 'mouse' && s.phase === 'contact' && s.pushing && !s.freeLook) {
    // Empujando, el mouse no mira: corre las manos sobre la piedra.
    moveHands(s, dx * P.handSens);
    dx = 0;
  }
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

/** Afirmar los pies: frena el vuelco de golpe, pero cuesta mucho. */
export function brace(s: PlayerState, events: SimEvent[]): void {
  if (s.phase !== 'contact') return;
  s.leanVel *= 1 - P.braceDamp;
  s.lean *= 0.8;
  s.fatigue = Math.min(1, s.fatigue + P.braceFatigue);
  s.braceCooldown = P.braceCooldown;
  s.braceAnim = 1;
  events.push({ type: 'brace' });
}

function escape(s: PlayerState, ph: Physics, events: SimEvent[], cause: EscapeCause): void {
  const fromImbalance = cause === 'imbalance';
  const side = Math.sign(s.lean) || Math.sign(s.heavySide) || 1;
  s.lastEscape = cause;
  s.phase = 'slipping';
  s.pushing = false;
  s.slipT = 0;
  s.edgeT = 0;
  s.shake = 1;
  s.lean = 0;
  s.leanVel = 0;
  s.hands = 0;
  s.holdT = 0;
  s.giveT = 0;
  s.freeLook = false;
  s.fatigue = Math.min(1, s.fatigue + 0.08);
  s.steadiness *= 0.6;
  if (fromImbalance) {
    // La piedra se vuelca hacia su lado pesado y cae hacia atrás.
    const m = P.rockMass;
    const [hx, hz] = headingVec(s.pushYaw);
    const slope = Math.max(0, Math.sin(s.slopeDeg * DEG));
    const back = m * (0.5 + slope * 4);
    const lat = m * 0.5 * side;
    ph.rock.applyImpulse({ x: -hx * back + -hz * lat, y: m * 0.4, z: -hz * back + hx * lat }, true);
    ph.rock.applyTorqueImpulse({ x: hx * side * m * 0.6, y: (Math.random() - 0.5) * m * 0.3, z: hz * side * m * 0.6 }, true);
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
  const ground = groundSlope(t.x, t.z, 1.6);
  const onLanding = ground.deg < P.landingDeg;
  const near = t.y - heightAt(t.x, t.z) < 1.0; // apoyada en el suelo

  // Agarre del suelo: el del terreno, salvo mientras se empuja.
  const pushingNow = s.phase === 'contact' && s.pushing;
  const holding = s.phase === 'contact' || s.phase === 'engaging';
  ph.terrain.setFriction(SURFACE_FRICTION[surfaceAt(t.x, t.z)]);
  const unheld = !holding || (!s.pushing && !s.anchored && s.giveT >= P.holdSeconds);
  // Solo una piedra que ya rueda cuesta abajo pierde agarre y se acelera:
  // quieta, puede quedar anclada en una piedrita o en una cara plana.
  const vDown = v.x * ground.downX + v.z * ground.downZ;
  const rolling = vDown > P.creepMinSpeed;
  const loose = unheld && rolling && ground.deg >= P.landingDeg;
  ph.rockCollider.setFriction(pushingNow ? P.pushFriction : loose ? P.looseFriction : P.rockFriction);

  if (holding) {
    let F = 0;
    const grip = gripHold(s);
    if (s.pushing) {
      const maxF = m * G * Math.sin(30 * DEG) * P.strength * (1 - 0.25 * s.fatigue) * lerp(P.gripLooseForce, 1, grip);
      const mu = Math.min(P.pushFriction, SURFACE_FRICTION[surfaceAt(t.x, t.z)]);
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
      // Las manos sostienen del todo; agotadas, ceden de a poco.
      const k = s.exhausted ? clamp(1 - s.giveT / P.holdSeconds, 0, 1) : 1;
      // Con clics, apretar las dos manos la sostiene del todo (y carga los brazos).
      const base = P.handMode === 'clicks' ? lerp(P.holdStart, 1, grip) : P.holdStart;
      const hold = base * Math.pow(k, 1.5);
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
      const fl = clamp(-m * P.lateralGrip * lerp(P.gripLooseLateral, 1, grip) * vLat, -lim, lim) * dt;
      rock.applyImpulse({ x: rx * fl, y: 0, z: rz * fl }, true);
      const w = rock.angvel();
      rock.setAngvel({ x: w.x, y: w.y * Math.max(0, 1 - P.yawDamping * dt), z: w.z }, true);
    }
    // La inclinación se siente en la física: la piedra tira hacia ese lado.
    const tq = s.lean * Math.abs(s.lean) * P.leanTorque * dt;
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
  // Pedregal suelto fuera de la ruta: la piedra que cae arrastra piedritas
  // y pierde velocidad de a poco.
  if (near && unheld) {
    const k = terrain().screeAt?.(t.x, t.z) ?? 0;
    if (k > 0) {
      const f = Math.exp(-k * dt);
      rock.setLinvel({ x: v.x * f, y: v.y < 0 ? v.y * f : v.y, z: v.z * f }, true);
      const w = rock.angvel();
      rock.setAngvel({ x: w.x * f, y: w.y * f, z: w.z * f }, true);
    }
  }
  // En un rellano, una piedra lenta termina quieta.
  if (near && onLanding && Math.hypot(v.x, v.z) < 0.5 && !(s.phase === 'contact' && s.pushing)) {
    rock.applyImpulse({ x: -v.x * m * 1.2 * dt, y: 0, z: -v.z * m * 1.2 * dt }, true);
    const w = rock.angvel();
    rock.setAngvel({ x: w.x * (1 - 1.5 * dt), y: w.y * (1 - 1.5 * dt), z: w.z * (1 - 1.5 * dt) }, true);
  }
}
