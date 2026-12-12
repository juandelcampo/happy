// Empujar, sostener, soltar y perder la piedra.
//
// Todo es física: el jugador no es un cuerpo rígido, pero cada mano es una
// fuerza real aplicada donde toca la piedra. La piedra rueda (o no) por su
// forma, su peso, la pendiente y el suelo. No hay equilibrio inventado ni
// velocidad objetivo: si la fuerza alcanza, pasa la arista; si no, no.
//
// La fuerza de cada mano sigue la curva de un músculo (Hill): máxima con la
// piedra quieta, nula si la piedra se aleja más rápido de lo que el brazo
// acompaña, y algo mayor que la máxima si la piedra viene hacia el jugador
// (aguantar cuesta menos que empujar).

import { difficulty, handForceBase } from '../settings.ts';
import RAPIER from '@dimforge/rapier3d-compat';
import { P } from '../config.ts';
import { advanceSteps } from './body.ts';
import { PHYSICS_DT, type Physics, lockRock } from '../physics.ts';
import { SURFACE_FOOTING, SURFACE_FRICTION, groundSlope, heightAt, pebbleToWedge, slopeAlong, surfaceAt, terrain } from '../world/terrain.ts';
import { ROCK_AXES } from '../world/rockShape.ts';
import { weather } from '../world/weather.ts';
import { type Grip, type Intent, type PlayerState, type EscapeCause, type SimEvent, clamp, lerp, smoothstep, tiredness, wrapAngle } from './state.ts';

const G = 9.81;
const DEG = Math.PI / 180;

/** 0 en pendiente suave, 1 en la más fuerte. */
export function slopeT(deg: number): number {
  return clamp((deg - P.slopeEasyDeg) / (P.slopeSteepDeg - P.slopeEasyDeg), 0, 1);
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

/** Cuánta nieve hay en el suelo en ese punto (0..1). */
function snowUnder(x: number, z: number): number {
  const T = terrain();
  return T.snowAt ? T.snowAt(x, z, groundSlope(x, z).deg) : 0;
}

/** Fuerza máxima de una mano ahora (N): con mal pie, y en las flojeras del cansancio. */
export function handForceMax(s: PlayerState): number {
  const footing = SURFACE_FOOTING[s.surface as keyof typeof SURFACE_FOOTING] ?? 1;
  // Mojado o sobre nieve, los pies resbalan: se empuja con menos fuerza.
  const wet = (1 - P.wetFooting * weather().wet) * (1 - P.snowFooting * snowUnder(s.pos.x, s.pos.z));
  const d = difficulty();
  return handForceBase() * footing * wet * (1 - P.fatigueWeakness * s.weak) * (1 - Math.min(1, P.footSlipLoss * d.slip) * s.footSlip);
}

/**
 * Curva fuerza-velocidad de un músculo, como fracción de la máxima.
 * `v` > 0: la piedra se aleja de la mano; `v` < 0: viene hacia ella.
 */
export function hill(v: number): number {
  const vmax = P.handMaxSpeed;
  // La dificultad da más fuerza solo con la piedra casi quieta (sostenerla,
  // arrancarla, lo empinado): andando, la velocidad es la misma (si no, se
  // aceleraba de más y al soltarla se escapaba).
  const boost = 1 + (difficulty().force - 1) * (1 - smoothstep(0.1, 0.45, v));
  if (v >= 0) return boost * Math.max(0, (1 - v / vmax) / (1 + v / (0.25 * vmax)));
  return Math.min(P.handEccentric, 1 + (P.handEccentric - 1) * (-v / 0.2));
}

function contactTarget(s: PlayerState, ph: Physics): { x: number; z: number } {
  const t = ph.rock.translation();
  const [bx, bz] = headingVec(s.bodyYaw);
  const e = rockBackExtent(ph, bx, bz);
  const gap = contactGap(s.slopeDeg);
  return { x: t.x - bx * (e + gap) - bz * s.side, z: t.z - bz * (e + gap) + bx * s.side };
}

/**
 * Cuánto se separa de la piedra (m). En lo empinado se pega más: las manos
 * apoyan arriba y el cuerpo se mete debajo de ellas, cargando el peso
 * hacia adelante, en vez de empujar desde lejos con los brazos estirados.
 */
export function contactGap(slopeDeg: number): number {
  return lerp(P.contactGap, P.contactGapSteep, smoothstep(P.contactGapFromDeg, P.contactGapFullDeg, slopeDeg));
}

/** Puede agarrar la piedra desde donde está caminando. */
export function canEngage(s: PlayerState, ph: Physics): boolean {
  // Mientras cede (recién soltada en lo empinado) siempre se la puede agarrar.
  if ((s.rockSpeed > 0.3 && s.yieldT <= 0) || s.tumble > 0 || s.lying > 0.3) return false;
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
  s.yieldT = 0;
  s.holdT = 0;
  // ¿Se le viene encima? Lo que traía caminando hacia ella, en subida.
  const dx = t.x - s.pos.x, dz = t.z - s.pos.z;
  const toward = (s.walkVX * dx + s.walkVZ * dz) / Math.max(1e-3, Math.hypot(dx, dz));
  s.charge = toward > P.chargeFrom && !s.exhausted && groundSlope(t.x, t.z).deg >= P.landingDeg ? toward : 0;
  s.freeLook = false;
  events.push({ type: 'engage' });
}

/**
 * Atajarla: la piedra baja rodando despacio, el jugador está delante, en su
 * camino, mirándola.
 */
export function canCatch(s: PlayerState, ph: Physics): boolean {
  if (s.exhausted || s.tumble > 0 || s.lying > 0.3 || s.rockSpeed < 0.3 || s.rockSpeed > P.catchSpeed * (1 - P.tiredGrip * tiredness(s))) return false;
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
  s.charge = 0; // atajarla es frenarla, no embestirla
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

/** ¿Se queda sola acá? En lo tendido, sí (en un escalón del vaivén, no: ahí se mece). */
function canSeat(ph: Physics): boolean {
  const t = ph.rock.translation();
  return t.y - heightAt(t.x, t.z) < 1.2 && groundSlope(t.x, t.z, 1.6).deg <= P.seatMaxDeg && !terrain().swayAt?.(t.x, t.z);
}

/** Pone al jugador con las manos sobre la piedra, mirando cuesta arriba. */
export function placeAtRock(s: PlayerState, ph: Physics, face?: number): void {
  const t = ph.rock.translation();
  let g = groundSlope(t.x, t.z, 3);
  if (g.deg < 1.5) g = groundSlope(t.x, t.z + 6, 3); // en un rellano, mirar hacia la próxima subida
  const yaw = face ?? (g.deg > 0.5 ? Math.atan2(g.downX, g.downZ) : Math.PI); // cuesta arriba = opuesto a "abajo"
  s.bodyYaw = s.pushYaw = s.lookYaw = yaw;
  s.pitch = -0.12;
  s.phase = 'contact';
  s.pushing = s.pushL = s.pushR = false;
  letGo(s);
  s.holdT = 0;
  s.anchored = false;
  s.freeLook = false;
  s.running = 0;
  const target = contactTarget(s, ph);
  s.pos = { x: target.x, y: heightAt(target.x, target.z), z: target.z };
}

/** Llega embistiéndola: el cuerpo entero se mete, como el hombro, según lo rápido que venía. */
function ram(s: PlayerState, events: SimEvent[]): void {
  const f = smoothstep(P.chargeFrom, P.chargeFull, s.charge);
  s.charge = 0;
  s.heaveLoad = 0;
  s.heaveK = lerp(P.chargeWeak, P.chargeStrong, f);
  s.heaveT = s.heaveFor = P.heaveSeconds;
  s.heaveSide = Math.floor(s.stepPhase / Math.PI) % 2 ? 1 : -1;
  s.heaveRest = s.heaveT + P.heaveRest;
  if (P.fatigueEnabled) s.fatigue = Math.min(1, s.fatigue + P.heaveCost * Math.max(0.5, Math.min(1, s.heaveK)));
  events.push({ type: 'heave', strength: Math.min(1, s.heaveK) * (1 - s.weak) });
}

/**
 * El hombro (Espacio): un toque (Juan, 2026-12-10: que no haya que mantenerlo).
 * El cuerpo se echa atrás solo, un instante, y se mete entero contra la
 * piedra: un empujón corto, encima de las manos. Con el envión del vaivén
 * (updateSway) entra enseguida y con todo. (Frenar la piedra que se viene es
 * cosa de las manos, no de esta tecla: Juan, 2026-12-09.)
 */
function updateHeave(s: PlayerState, ph: Physics, intent: Intent, able: boolean, dt: number, events: SimEvent[]): void {
  s.heaveT = Math.max(0, s.heaveT - dt);
  s.heaveRest = Math.max(0, s.heaveRest - dt);
  // El toque se recuerda un momento, por si todavía se está reponiendo.
  s.heaveAsk = intent.body && !s.prevBody ? 0.3 : Math.max(0, s.heaveAsk - dt);
  s.prevBody = !!intent.body;
  // Controles trabados, o no puede más: se deshace sin empujar.
  if (!able || intent.body === undefined) s.heaveLoad = s.heaveAsk = 0;
  else if (s.heaveLoad === 0 && s.heaveAsk > 0 && s.heaveRest <= 0) {
    s.heaveAsk = 0;
    s.heaveLoad = 1e-3;
    if (s.swayGo <= 0) events.push({ type: 'heaveLoad' }); // con el envión entra ya, sin tomar aire
  }
  if (s.heaveLoad > 0) {
    s.heaveLoad = Math.min(1, s.heaveLoad + dt / P.heaveCharge);
    const swing = s.swayGo > 0 ? s.sway : 0;
    if (s.heaveLoad >= 1 || swing > 0) {
      const t = ph.rock.translation();
      const wedged = !!terrain().swayAt?.(t.x, t.z);
      s.heaveK = wedged ? lerp(P.heaveStuck, P.heaveSwing, swing) : P.heaveCold;
      s.heaveT = s.heaveFor = wedged ? lerp(P.heaveSeconds, P.heaveCarry, swing) : P.heaveSeconds;
      if (swing > 0) s.swayGo = Math.max(s.swayGo, s.heaveT + 0.3);
      s.heaveSide = Math.floor(s.stepPhase / Math.PI) % 2 ? 1 : -1;
      s.heaves++;
      s.heaveRest = s.heaveT + P.heaveRest;
      if (P.fatigueEnabled) s.fatigue = Math.min(1, s.fatigue + P.heaveCost * Math.max(0.5, Math.min(1, s.heaveK)));
      events.push({ type: 'heave', strength: Math.min(1, s.heaveK) * (1 - s.weak) });
      s.heaveLoad = 0;
    }
  }
  // Trabada un rato, el cuerpo lo insinúa solo: se echa un poco atrás, como
  // buscando envión, y vuelve (solo se ve; hasta que aprende a usarlo).
  const stalled = s.pushing && s.heaves < 3 && s.strain > 0.5 && Math.abs(s.rockSpeedAlong) < 0.06;
  s.stallT = stalled ? s.stallT + dt : Math.max(0, s.stallT - dt * 3);
  const h = (s.stallT - 2) % 4.5;
  const hint = s.stallT > 2 && h < 1 ? 0.4 * Math.sin(Math.PI * h) : 0;
  // En el vaivén, el cuerpo va y viene con la piedra.
  // Al hombro se lo ve tomar envión: atrás enseguida, adelante de golpe, y
  // afloja mientras la piedra se va (Juan, 2026-12-11). Trabada también entra
  // el cuerpo, aunque ella casi no se mueva.
  const spent = s.heaveT > 0 ? smoothstep(0.35, 1, 1 - s.heaveT / s.heaveFor) : 0;
  const lean =
    s.heaveT > 0 ? lerp(0.5, 1, Math.min(1, s.heaveK)) * (1 - 0.5 * spent) * (1 - 0.6 * s.weak)
    : s.swayGo > 0 ? 0.55 * s.sway
    : -Math.max(Math.sin((s.heaveLoad * Math.PI) / 2), hint, s.swaying ? clamp(s.swayBack * 2.5, 0, 0.8) : 0);
  const quick = s.heaveT > 0 ? 22 : s.heaveLoad > 0 ? 14 : 6;
  s.heaveLean += (lean - s.heaveLean) * (1 - Math.exp(-dt * quick));
}

/**
 * El vaivén: trabada contra un escalón (terrain.swayAt), con W no alcanza.
 * Soltarla la deja venir un poco contra el cuerpo, que la devuelve; empujar
 * cuando ya vuelve a ir para adelante suma envión, y con unos cuantos a
 * tiempo (y el hombro) pasa. Empujar mientras todavía se viene lo corta.
 */
function updateSway(s: PlayerState, ph: Physics, want: boolean, able: boolean, dt: number, events: SimEvent[]): void {
  const t = ph.rock.translation();
  s.swayGo = Math.max(0, s.swayGo - dt);
  if (!able || !terrain().swayAt?.(t.x, t.z)) {
    s.swaying = false;
    s.sway = s.swayStuck = s.swayGo = 0;
    return;
  }
  const v = s.rockSpeedAlong;
  if (s.swaying) {
    const [bx, bz] = headingVec(s.bodyYaw);
    s.swayBack = (s.swayX - t.x) * bx + (s.swayZ - t.z) * bz;
    s.swayPeak = Math.max(s.swayPeak, s.swayBack);
    s.swayT += dt;
    if (want) {
      // A tiempo: ya dio la vuelta (o está por darla) y todavía tiene recorrido.
      const onTime = s.swayPeak > 0.04 && v > -0.06;
      s.sway = onTime ? Math.min(1, s.sway + 1 / P.swayBeats) : s.sway * 0.4;
      s.swayGo = onTime ? 0.9 : 0;
      s.swaying = false;
      if (onTime) events.push({ type: 'sway', strength: s.sway });
    } else if (s.swayT > 3) {
      // Se quedó quieta: otra vez, a sostener.
      s.swaying = false;
      s.sway = s.swayStuck = 0;
    }
    return;
  }
  if (want) {
    s.swayStuck = s.strain > 0.5 && Math.abs(v) < 0.08 ? Math.min(1, s.swayStuck + dt) : Math.max(0, s.swayStuck - dt);
    if (s.swayGo <= 0) s.sway = Math.max(0, s.sway - dt * 0.5);
  } else if (s.swayStuck > 0.35 || s.sway > 0) {
    s.swaying = true;
    s.swayX = t.x;
    s.swayZ = t.z;
    s.swayBack = s.swayPeak = s.swayT = s.swayStuck = 0;
  }
}

/** 0..1: acá la piedra se va de lado (0: como siempre). En el descanso y en lo llano, nada. */
function veerNow(s: PlayerState, ph: Physics): number {
  if (P.veer <= 0) return 0;
  const t = ph.rock.translation();
  const marked = (terrain().veerAt?.(t.x, t.z) ?? 0) * smoothstep(P.landingDeg, 10, s.slopeDeg);
  // Donde manda la ladera: lo dice el suelo, por cuánto cae de costado.
  const hill = P.sideHill * (terrain().sideHillAt?.(t.x, t.z) ?? 0);
  if (hill <= 0) return marked;
  const [bx, bz] = headingVec(s.bodyYaw);
  const cross = Math.abs(slopeAlong(t.x, t.z, -bz, bx, 1.6));
  return Math.max(marked, clamp(hill, 0, 1) * smoothstep(P.sideHillFrom, P.sideHillFull, cross));
}

/**
 * La piedra que se va de lado (P.veer). Empujar algo redondo desde
 * atrás es inestable: si se corre, el cuerpo queda de un lado, la empuja
 * torcida y se corre más. Acá el cuerpo no la sigue solo: hay que ir con ella
 * (A/D). Parado, sosteniendo, se vuelve a acomodar detrás.
 */
function updateSide(s: PlayerState, ph: Physics, strafe: number, on: number, dt: number): void {
  const [bx, bz] = headingVec(s.bodyYaw);
  const v = ph.rock.linvel();
  if (on > 0) s.side += (strafe * P.veerStep - (v.x * -bz + v.z * bx)) * on * dt;
  const settle = lerp(4, s.pushing ? P.veerFollow : P.veerSettle, on);
  s.side = clamp(s.side * Math.exp(-settle * dt), -0.8, 0.8);
  if (Math.abs(s.side) < 1e-4) s.side = 0;
  // Solo empujando se pierde: con W suelta, el cuerpo plantado la tiene.
  s.sideT = s.pushing && Math.abs(s.side) > P.veerLose ? s.sideT + dt : Math.max(0, s.sideT - dt * 2);
}

/** Lógica por cuadro en contacto con la piedra (o acercándose a ella). */
/** s que las manos aguantan sin soltarla por una ráfaga (ver updateContact). */
let gustHold = 0;

export function updateContact(s: PlayerState, ph: Physics, intent: Intent, dt: number, events: SimEvent[]): void {
  updateGrips(s, ph, dt, events);
  if (s.phase === 'engaging') {
    s.engageT += dt;
    const target = contactTarget(s, ph);
    if (s.charge > 0) {
      // Embestida: no frena al llegar, entra con lo que traía.
      const dx = target.x - s.pos.x, dz = target.z - s.pos.z, d = Math.hypot(dx, dz);
      const step = s.charge * dt;
      if (d <= step + 0.02 || s.engageT > 1.5) {
        s.pos.x = target.x;
        s.pos.z = target.z;
        s.phase = 'contact';
        ram(s, events);
      } else {
        s.pos.x += (dx / d) * step;
        s.pos.z += (dz / d) * step;
      }
      s.pos.y = heightAt(s.pos.x, s.pos.z);
      clampLook(s, dt, false);
      s.pushing = s.pushL = s.pushR = false;
      return;
    }
    const k = 1 - Math.exp(-dt * 6);
    s.pos.x += (target.x - s.pos.x) * k;
    s.pos.z += (target.z - s.pos.z) * k;
    s.pos.y = heightAt(s.pos.x, s.pos.z);
    clampLook(s, dt, false);
    if (s.engageT > 0.5) s.phase = 'contact';
    s.pushing = s.pushL = s.pushR = false;
    return;
  }

  // Soltar y alejarse
  if (intent.leave) {
    s.phase = 'walking';
    s.pushing = s.pushL = s.pushR = false;
    letGo(s);
    if (!s.onLanding) s.holdT = 5;
    // En lo tendido queda asentada; en lo empinado cede enseguida, a la vista.
    // También soltada en pleno empuje (para tomar envión).
    if (!s.seated && s.rockSpeed < 0.6) {
      if (canSeat(ph)) {
        s.seated = true;
        events.push({ type: 'seat' });
      } else s.yieldT = P.yieldSeconds;
    }
    events.push({ type: 'release' });
    return;
  }

  // Agotado: no puede empujar hasta recuperarse, pero las manos sostienen.
  if (!s.exhausted && s.fatigue >= 1) {
    s.exhausted = true;
    events.push({ type: 'exhausted' });
  } else if (s.exhausted && s.fatigue < P.exhaustedUntil) {
    s.exhausted = false;
  }

  // A/D giran la mirada; el empuje la sigue.
  // (Donde la piedra se va de lado, A/D son pasos al costado: updateSide.)
  const veer = (s.veer = veerNow(s, ph));
  if (intent.strafe !== 0 && !s.freeLook) s.lookYaw = wrapAngle(s.lookYaw - intent.strafe * P.steerRate * (1 - veer) * dt);

  // W empuja con las dos manos. Los clics la giran sobre su eje (para
  // elegir con qué cara rueda): izquierdo hacia la izquierda, derecho a la
  // derecha. Lo hacen las manos (ver applyRockForces), y los brazos no
  // cargan de golpe: el giro crece (y se afloja) de a poco.
  const left = intent.push;
  const right = intent.push;
  const able = !s.exhausted && !s.collapsed && s.kneel < 0.15;
  const twistWant = able ? (intent.handL ? 1 : 0) - (intent.handR ? 1 : 0) : 0;
  s.twist += (twistWant - s.twist) * (1 - Math.exp(-dt / P.twistRise));
  if (Math.abs(s.twist) < 0.01 && twistWant === 0) s.twist = 0;
  if ((left || right) && s.freeLook) s.freeLook = false;
  updateHeave(s, ph, intent, able, dt, events);
  // De rodillas: tampoco, hasta haberse levantado.
  const wantsPush = (left || right) && !s.exhausted && !s.collapsed && s.kneel < 0.15;

  // Se le aflojan las piernas: agotado en pendiente, si insiste en empujar
  // (o se agota en plena flojera), cae de rodillas contra la piedra. Las
  // manos la siguen sosteniendo. Se levanta solo, despacio, recuperado.
  if (s.exhausted && (left || right) && !s.collapsed) s.insistT += dt;
  else s.insistT = Math.max(0, s.insistT - dt * 2);
  if (!s.collapsed && s.exhausted && !s.onLanding && (s.insistT > P.collapseInsist || s.weak > 0.75)) {
    s.collapsed = true;
    s.insistT = 0;
    s.shake = Math.max(s.shake, 0.6);
    events.push({ type: 'collapse' });
  } else if (s.collapsed && s.fatigue < P.kneelUntil) {
    s.collapsed = false;
  }

  clampLook(s, dt, !wantsPush && s.onLanding);
  const lookOffset = wrapAngle(s.lookYaw - s.bodyYaw);
  const lookSettled = Math.abs(lookOffset) <= P.lookYawLimitDeg * DEG + 0.02;
  s.pushing = wantsPush && lookSettled;
  s.pushL = s.pushing && left;
  s.pushR = s.pushing && right;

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
  updateSide(s, ph, intent.strafe, veer, dt);
  updateSway(s, ph, s.pushing, able, dt, events);
  // Corrido a un costado, la empuja torcida.
  if (s.pushing && veer > 0) {
    const steered = wrapAngle(s.pushYaw - s.bodyYaw) * (1 - veer);
    s.pushYaw = wrapAngle(s.bodyYaw + steered + clamp(s.side * P.veerGain * P.veer * veer, -0.9, 0.9));
  }

  // Cuánto se está haciendo de fuerza (para el cuerpo, la cámara y el sonido).
  const strainNow = (s.forceL + s.forceR) / (2 * Math.max(1, handForceMax(s)));
  s.strain += (Math.min(1.5, strainNow) - s.strain) * (1 - Math.exp(-dt * 6));
  s.power += (s.powerNow - s.power) * (1 - Math.exp(-dt * 3));
  // Qué tan duro se trabaja: la fuerza (contra algo trabado no hay
  // movimiento, pero cansa) o la potencia, la que sea mayor. La potencia se
  // compara con la máxima del músculo (curva de Hill: a ~1/3 de su
  // velocidad máxima da ~0,115 × fuerza × velocidad máximas por mano).
  const maxPower = 2 * 0.115 * handForceMax(s) * P.handMaxSpeed;
  s.effort = clamp(Math.max(s.strain, s.power / Math.max(1, maxPower)), 0, 1);

  // Sin empujar, las manos sostienen. Si queda trabada (una piedrita
  // cuesta abajo, o quieta en una pendiente que lo permite), descansan.
  // Girándola tampoco: las manos están trabajando.
  // Y en lo tendido se asienta: desde ahí se la puede dejar sola.
  const still = !s.pushing && twistWant === 0 && !s.swaying && s.heaveLoad <= 0 && s.heaveT <= 0;
  s.seatT = still && s.rockSpeed < 0.06 ? s.seatT + dt : 0;
  if (!still) s.seated = false;
  else if (!s.seated && s.seatT > P.seatSeconds && canSeat(ph)) {
    s.seated = true;
    if (!s.onLanding) events.push({ type: 'seat' });
  }
  if (!s.pushing && twistWant === 0 && !s.onLanding && !s.swaying) {
    if (s.anchored || s.seated) {
      s.anchored = s.seated || s.rockSpeed < 0.1;
    } else if (s.holdT > 0.3 && s.rockSpeed < 0.04) {
      const t0 = ph.rock.translation();
      const g = groundSlope(t0.x, t0.z);
      const minR = lerp(0.03, 0.07, clamp(g.deg / P.anchorMaxDeg, 0, 1));
      s.anchored = g.deg < P.anchorMaxDeg && pebbleToWedge(t0.x, t0.z, g.downX, g.downZ, minR) !== null;
    }
    s.holdT += dt;
  } else {
    s.anchored = false;
    if (s.pushing) s.holdT = 0;
    else s.holdT = Math.max(0, s.holdT - dt * 2);
  }

  // Perderla: se vino encima más rápido de lo que se puede aguantar, o se
  // fue lejos de las manos.
  const t = ph.rock.translation();
  const [bx, bz] = headingVec(s.bodyYaw);
  const gapNow = (t.x - s.pos.x) * bx + (t.z - s.pos.z) * bz;
  const tooFar = gapNow > rockBackExtent(ph, bx, bz) + P.contactGap + 0.9;
  // O se le va de costado (updateSide) mientras sigue empujando. Para
  // atrás no se pierde: las manos y el cuerpo la aguantan, y a lo sumo no
  // avanza (Juan, 2026-12-10: empujándola todo el tiempo, no tiene sentido que
  // se vaya). Con W suelta, tampoco de costado (applyRockForces: plantarse).
  // El cansancio no lo cambia: se sentía al azar.
  const escapeSpeed = P.escapeSpeed;
  // Una ráfaga puede frenarla o moverla, pero no hace que se suelte: mientras
  // sopla (y un momento después) las manos aguantan.
  gustHold = weather().gust > 0.05 ? 1.2 : Math.max(0, gustHold - dt);
  const aside = s.sideT > P.veerTime;
  // Que se note antes de que pase: el cuerpo tiembla cada vez más.
  s.shake = Math.max(s.shake, (0.5 * s.sideT) / P.veerTime);
  // En bajada, empujándola, se embala y se va sola (Juan, 2026-12-11: ahí sí
  // tiene sentido). Soltar W a tiempo la frena (applyRockForces: plantarse).
  const ranAway = s.pushing && s.slopeDeg < -P.downhillDeg && s.rockSpeedAlong > P.downhillLose;
  if ((s.rockSpeedAlong < -escapeSpeed && gustHold <= 0) || tooFar || aside || ranAway) {
    const cause = ranAway ? 'downhill' : aside ? 'side' : tooFar ? 'tooFar' : s.pushing ? 'jolt' : 'released';
    if (ranAway) {
      // El cuerpo venía con ella: le quedan unos pasos de envión.
      const v = ph.rock.linvel(), k = Math.min(1, 2 / Math.max(0.1, Math.hypot(v.x, v.z)));
      s.slipV = { x: v.x * k, z: v.z * k };
      s.footSlip = 0.7;
    }
    escape(s, events, cause);
    return;
  }

  // El cuerpo sigue a la piedra
  const target = contactTarget(s, ph);
  const k = 1 - Math.exp(-dt * 10);
  const ox = s.pos.x, oz = s.pos.z;
  s.pos.x += (target.x - s.pos.x) * k;
  s.pos.z += (target.z - s.pos.z) * k;
  s.pos.y = heightAt(s.pos.x, s.pos.z);
  if (s.pushing) s.pushedDistance += Math.hypot(s.pos.x - ox, s.pos.z - oz);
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

/** Ingreso de mouse: mira (y, empujando, dirige). */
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

function escape(s: PlayerState, events: SimEvent[], cause: EscapeCause): void {
  s.lastEscape = cause;
  s.seated = false;
  s.phase = 'slipping';
  s.pushing = s.pushL = s.pushR = false;
  s.forceL = s.forceR = 0;
  letGo(s);
  s.slipT = 0;
  // Se va para adelante: sin el golpe de cuando se viene encima.
  s.shake = cause === 'downhill' ? Math.max(s.shake, 0.3) : 1;
  s.holdT = 0;
  s.freeLook = false;
  if (cause !== 'downhill') s.fatigue = Math.min(1, s.fatigue + 0.08);
  events.push({ type: 'escape', cause });
}

/** Recién perdida: el cuerpo sigue unos pasos con el envión que traía (solo en bajada). */
export function updateSlipping(s: PlayerState, ph: Physics, dt: number, events: SimEvent[]): void {
  s.slipT += dt;
  const v = Math.hypot(s.slipV.x, s.slipV.z);
  if (v > 0.15) {
    const x = s.pos.x + s.slipV.x * dt, z = s.pos.z + s.slipV.z * dt;
    const t = ph.rock.translation();
    // Ni contra ella, ni a un barranco.
    const clear = Math.hypot(t.x - x, t.z - z) > ROCK_AXES.x + 0.4;
    if (clear && heightAt(s.pos.x + (s.slipV.x / v) * 0.6, s.pos.z + (s.slipV.z / v) * 0.6) > s.pos.y - 0.6) {
      s.pos = { x, y: heightAt(x, z), z };
      advanceSteps(s, v * dt, events);
    }
    const f = Math.exp(-dt * 2.6);
    s.slipV.x *= f;
    s.slipV.z *= f;
  }
  if (s.slipT > 1.1) {
    s.phase = 'walking';
    s.slipV = { x: 0, z: 0 };
  }
  dodgeRock(s, ph, events);
}

type V3 = { x: number; y: number; z: number };

/** Punto de la piedra (en sus coordenadas) llevado al mundo. */
export function rockToWorld(ph: Physics, l: V3, out: V3): V3 {
  const [x, y, z] = rotate(ph.rock.rotation(), l.x, l.y, l.z);
  const t = ph.rock.translation();
  out.x = x + t.x;
  out.y = y + t.y;
  out.z = z + t.z;
  return out;
}

/** Dirección de la piedra (en sus coordenadas) llevada al mundo. */
export function rockDirToWorld(ph: Physics, l: V3, out: V3): V3 {
  const [x, y, z] = rotate(ph.rock.rotation(), l.x, l.y, l.z);
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

function worldToRock(ph: Physics, w: V3, isDir: boolean, out: V3): V3 {
  const q = ph.rock.rotation();
  const t = ph.rock.translation();
  const v = isDir ? w : { x: w.x - t.x, y: w.y - t.y, z: w.z - t.z };
  const [x, y, z] = rotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v.x, v.y, v.z);
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

/** El hombro de cada lado (mundo). */
function shoulder(s: PlayerState, side: number, hx: number, hz: number): V3 {
  // De rodillas, los hombros bajan.
  const y = s.pos.y + P.handHeight - s.kneel * P.kneelDrop;
  return { x: s.pos.x - hz * side * P.handSpread, y, z: s.pos.z + hx * side * P.handSpread };
}

/**
 * Dónde apoyaría una mano ahora: un rayo desde el hombro, hacia adelante,
 * contra la piedra. Si no la encuentra a esa altura, prueba más abajo.
 */
const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
function findHome(s: PlayerState, ph: Physics, side: number, hx: number, hz: number, g: Grip): void {
  const sh = shoulder(s, side, hx, hz);
  // En pendiente fuerte la piedra queda más alta que los hombros: los brazos
  // se estiran hacia arriba para empujar por encima de su centro (por
  // debajo, empujar la haría girar para atrás).
  const y = Math.max(sh.y, ph.rock.worldCom().y + P.handAboveCenter);
  g.homeOk = false;
  for (const drop of [0, 0.35, 0.7]) {
    ray.origin = { x: sh.x - hx * 0.3, y: y - drop, z: sh.z - hz * 0.3 };
    ray.dir = { x: hx, y: 0, z: hz };
    const hit = ph.rockCollider.castRayAndGetNormal(ray, P.contactGap + 1.2, true);
    if (!hit) continue;
    const toi = hit.timeOfImpact;
    g.home = { x: ray.origin.x + hx * toi, y: ray.origin.y, z: ray.origin.z + hz * toi };
    g.homeNormal = { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z };
    g.homeOk = true;
    return;
  }
}

/**
 * Las manos, por cuadro. Cada una queda agarrada a su punto de la piedra
 * mientras el brazo esté cómodo; si el punto se va (la piedra rodó y lo
 * llevó arriba o lejos, o la cara ya no mira al jugador), se suelta y se
 * apoya de nuevo, pero solo con la otra apoyada: una mano por vez.
 */
export function updateGrips(s: PlayerState, ph: Physics, dt: number, _events: SimEvent[] = []): void {
  const contact = s.phase === 'contact' || s.phase === 'engaging';
  const [hx, hz] = headingVec(s.bodyYaw);
  const a: V3 = { x: 0, y: 0, z: 0 };
  const n: V3 = { x: 0, y: 0, z: 0 };
  // Qué tan mal está cada mano apoyada (0 bien, > 1 hay que soltarla).
  const strain = [0, 0];
  for (let i = 0; i < 2; i++) {
    const g = s.grips[i];
    const side = i === 0 ? -1 : 1;
    if (!contact) {
      g.planted = false;
      g.move = 0;
      continue;
    }
    findHome(s, ph, side, hx, hz, g);
    if (!g.planted) continue;
    rockToWorld(ph, g.local, a);
    rockDirToWorld(ph, g.normal, n);
    if (!g.homeOk) continue;
    // Cuánto se llevó la piedra el punto de apoyo, respecto de donde se
    // apoyaría una mano nueva: hacia adelante o arriba (rodó), o de costado
    // (giró). Si viene hacia el jugador, la mano aguanta: no se suelta.
    const ex = a.x - g.home.x, ey = a.y - g.home.y, ez = a.z - g.home.z;
    const ahead = ex * hx + ez * hz;
    const away = Math.max(0, ahead + Math.max(0, ey)) / P.regripDrift;
    const lateral = Math.abs(ex * -hz + ez * hx) / (P.regripDrift * 1.3);
    // La cara donde apoya tiene que mirar al hombro: si la piedra la giró
    // (hacia arriba o de costado) más de ~60°, la muñeca ya no da.
    const sh = shoulder(s, side, hx, hz);
    const tx = sh.x - a.x, ty = sh.y - a.y, tz = sh.z - a.z;
    const tl = Math.hypot(tx, ty, tz) || 1;
    const faceDot = (n.x * tx + n.y * ty + n.z * tz) / tl;
    const facing = (P.wristFace - faceDot) / 0.25 + 1; // > 1 con más de ~60°; > 2 con más de ~78°
    // Si la piedra retrocedió y se llevó el apoyo muy abajo (más de 15 cm
    // debajo de lo más bajo que se apoya una mano), hay que subirla.
    const low = (ph.rock.worldCom().y + P.handAboveCenter - a.y) / 0.15;
    strain[i] = Math.max(away, lateral, facing, low);
  }
  for (let i = 0; i < 2; i++) {
    const g = s.grips[i];
    if (!contact) continue;
    const other = s.grips[1 - i];
    if (g.planted) {
      // Soltarla si está mal y la otra sostiene (la peor primero). Nunca
      // las dos a la vez: sin manos, la piedra se viene abajo.
      const worse = strain[i] >= strain[1 - i];
      // Y no se levanta una mano mientras la piedra viene hacia atrás.
      const settled = s.rockSpeedAlong > -0.25;
      // Salvo con la muñeca ya torcida del todo: esa mano se reacomoda igual.
      const wristGone = strain[i] > 2;
      // (La piedra mojada: que una mano se resbale es solo un gesto, sin
      // perder fuerza; lo hace hands.ts.)
      if (strain[i] > 1 && other.planted && (settled || wristGone) && (worse || !(strain[1 - i] > 1))) {
        rockToWorld(ph, g.local, g.from);
        g.planted = false;
        g.move = 0;
      }
    } else {
      // Recién llegada a la piedra: la mano viene desde donde se apoyará.
      if (!Number.isFinite(g.from.x) && g.homeOk) g.from = { ...g.home };
      // Si la piedra empieza a venirse, la mano vuelve de golpe (reflejo).
      const hurry = s.rockSpeedAlong < -0.1 ? 3 : 1;
      g.move = Math.min(1, g.move + (dt * hurry) / P.regripTime);
      if (g.move >= 1 && g.homeOk) {
        worldToRock(ph, g.home, false, g.local);
        worldToRock(ph, g.homeNormal, true, g.normal);
        g.planted = true;
        g.move = 0;
      }
    }
  }
}

/** Suelta las dos manos (al soltar la piedra o perderla). */
function letGo(s: PlayerState): void {
  s.heaveLoad = s.heaveT = s.heaveLean = s.stallT = 0;
  s.side = s.sideT = 0;
  s.sway = s.swayGo = s.swayStuck = s.heaveAsk = 0;
  s.swaying = false;
  s.collapsed = false; // sin la piedra, se levanta
  for (const g of s.grips) {
    g.planted = false;
    g.move = 0;
    g.from = { x: NaN, y: NaN, z: NaN };
  }
}

/** Lo de cada mano en un paso de física (applyRockForces; sin basura por paso). */
const hand = [0, 1].map(() => ({
  on: false, p: { x: 0, y: 0, z: 0 } as V3, e: { x: 0, y: 0, z: 0 } as V3,
  F: 0, T: 0, vp: 0, vd: 0, lat: 0, c: 0, cap: 0,
}));

/**
 * Fuerzas sobre la piedra, en cada paso de física. Se usan impulsos
 * (fuerza × dt) para no acumular fuerzas entre pasos.
 */
export function applyRockForces(s: PlayerState, ph: Physics): void {
  const dt = PHYSICS_DT;
  const rock = ph.rock;
  lockRock(ph, s.seated);
  if (s.seated) {
    s.forceL = s.forceR = s.powerNow = s.twistLoad = 0;
    return;
  }
  const t = rock.translation();
  const v = rock.linvel();
  const w = rock.angvel();
  const com = rock.worldCom();
  const m = P.rockMass;
  const [hx, hz] = headingVec(s.pushYaw);
  const th = slopeAlong(t.x, t.z, hx, hz) * DEG;
  // Las manos empujan a lo largo de la pendiente.
  const dx = hx * Math.cos(th), dy = Math.sin(th), dz = hz * Math.cos(th);
  const ground = groundSlope(t.x, t.z, 1.6);
  const near = t.y - heightAt(t.x, t.z) < 1.0; // apoyada en el suelo

  const holding = s.phase === 'contact' || s.phase === 'engaging';
  // Mojado o sobre nieve, la piedra agarra menos el suelo.
  ph.terrain.setFriction(
    SURFACE_FRICTION[surfaceAt(t.x, t.z)] * (1 - P.wetGrip * weather().wet) * (1 - P.snowGrip * snowUnder(t.x, t.z)),
  );
  const unheld = !holding;
  // Solo una piedra que ya rueda cuesta abajo pierde agarre y se acelera:
  // quieta, puede quedar anclada en una piedrita o en una cara plana.
  const vDown = v.x * ground.downX + v.z * ground.downZ;
  const rolling = vDown > P.creepMinSpeed;
  const loose = unheld && rolling && ground.deg >= P.landingDeg;
  ph.rockCollider.setFriction(loose ? P.looseFriction : P.rockFriction);

  // Arriba, las ráfagas empujan la piedra de costado: hay que corregir.
  const gust = weather().gust;
  if (holding && gust > 0.01) {
    const F = P.windRock * difficulty().wind * gust * dt;
    const wd = weather();
    rock.applyImpulse({ x: wd.windX * F, y: 0, z: wd.windZ * F }, true);
  }

  s.forceL = s.forceR = 0;
  s.powerNow = 0;
  let twistLoad = 0;
  if (holding && !s.anchored) {
    const fMax = handForceMax(s);
    // Girarla sobre su eje: las manos hacen un par. La del lado hacia donde
    // tiene que ir la cara cercana empuja más, la otra tira hacia sí (o
    // sostiene menos). No hay torque inventado: la piedra gira porque las
    // manos la empujan de un lado y la tiran del otro, y cada mano da lo que
    // da su brazo a la velocidad que va ese punto (curva de Hill).
    const twisting = s.twist !== 0;
    const rgtX = -hz, rgtZ = hx; // derecha del empuje
    // Primero lo de cada mano (dónde está, cuánto sostiene, cuánto le queda
    // para girar); después el par, igual en las dos (si una da menos, la
    // otra no puede más: si no, la piedra se iría adelante o atrás).
    for (let i = 0; i < 2; i++) {
      const h = hand[i];
      const g = s.grips[i];
      h.on = g.planted; // reacomodándose: esa mano no empuja
      h.F = h.T = h.cap = h.c = 0;
      if (!h.on) continue;
      rockToWorld(ph, g.local, h.p);
      const p = h.p;
      // Hacia dónde empuja la mano: a lo largo de la pendiente; pero apoyada
      // por debajo del centro, hacia arriba y adelante, apuntando apenas por
      // encima de él (empujar paralelo desde abajo la haría girar para atrás).
      let ex = dx, ey = dy, ez = dz;
      const below = com.y + P.pushAimAbove - p.y;
      if (below > 0) {
        const ax = com.x - p.x, ay = below, az = com.z - p.z;
        const al = Math.hypot(ax, ay, az) || 1;
        const k = Math.min(1, below / 0.25);
        ex += (ax / al - ex) * k;
        ey += (ay / al - ey) * k;
        ez += (az / al - ez) * k;
        const el = Math.hypot(ex, ey, ez) || 1;
        ex /= el;
        ey /= el;
        ez /= el;
      }
      h.e.x = ex;
      h.e.y = ey;
      h.e.z = ez;
      // Velocidad de la piedra en ese punto, en la dirección del empuje.
      const rx = p.x - com.x, ry = p.y - com.y, rz = p.z - com.z;
      const vpx = v.x + w.y * rz - w.z * ry;
      const vpy = v.y + w.z * rx - w.x * rz;
      const vpz = v.z + w.x * ry - w.y * rx;
      const vp = vpx * ex + vpy * ey + vpz * ez;
      h.vp = vp;
      const pushes = i === 0 ? s.pushL : s.pushR;
      const pushMax = fMax * hill(vp);
      let F: number;
      if (pushes) {
        F = pushMax;
      } else {
        // Sostener: lo justo para frenarla, hasta lo que dé el brazo. Si la
        // mano empuja inclinada, hace falta más para frenar a lo largo de la
        // pendiente.
        const along = Math.max(0.35, ex * dx + ey * dy + ez * dz);
        const need = (0.5 * m * (G * Math.max(0, Math.sin(th)) + P.holdDamping * Math.max(0, -vp))) / along;
        F = Math.min(need, pushMax);
        // En el vaivén: aflojan para que se venga, y la devuelven como un resorte.
        if (s.swaying) {
          const a = G * Math.max(0, Math.sin(th)) * (1 - P.swayGive) + P.swaySpring * Math.max(0, s.swayBack) - P.swayDamp * vp + 12 * Math.max(0, -vp - P.swayCatch);
          F = clamp((0.5 * m * a) / along, 0, pushMax);
        }
      }
      h.F = Math.max(0, F);
      // El giro va a lo largo de la pendiente (no apuntando al centro, como
      // el sostén por debajo de él: así no tendría brazo de palanca). De qué
      // lado del eje está la mano: empujando ahí, el par sale (visto desde
      // arriba) a favor del giro si c > 0; si c < 0, esa mano tira.
      if (twisting) {
        h.lat = rx * rgtX + rz * rgtZ;
        h.c = Math.sign(s.twist) * Math.sign(h.lat) * smoothstep(0.02, 0.12, Math.abs(h.lat));
        h.vd = vpx * dx + vpy * dy + vpz * dz;
        // Lo que le queda al brazo después de sostener (empujando), o lo
        // que da tirando hacia sí más lo que deja de sostener.
        if (h.c > 0) h.cap = Math.max(0, fMax * hill(h.vd) - h.F);
        else if (h.c < 0) h.cap = P.twistPull * fMax * hill(-h.vd) + h.F;
      }
    }
    if (twisting) {
      // La mano que tira (o afloja) manda: la que empuja no hace más que
      // ella, para que la piedra no se vaya adelante. Pero si la que empuja
      // ya está a fondo (W), la otra afloja igual: gira y avanza menos.
      const want = P.twistShare * Math.abs(s.twist) * fMax;
      const pull = hand.find((h) => h.on && h.c < 0);
      const T = pull ? Math.min(want, pull.cap / -pull.c) : want;
      for (const h of hand) if (h.on && h.c !== 0) h.T = Math.sign(h.c) * Math.min(T * Math.abs(h.c), h.cap);
    }
    for (let i = 0; i < 2; i++) {
      const h = hand[i];
      if (!h.on) continue;
      const { F, T, p, e } = h;
      if (T !== 0) {
        rock.applyImpulseAtPoint({ x: dx * T * dt, y: dy * T * dt, z: dz * T * dt }, p, true);
        s.powerNow += Math.max(0, T * h.vd);
        twistLoad += (T * h.lat) / (fMax * 0.5);
      }
      if (F > 0) {
        rock.applyImpulseAtPoint({ x: e.x * F * dt, y: e.y * F * dt, z: e.z * F * dt }, p, true);
        s.powerNow += F * Math.max(0, h.vp);
      }
      // Lo que hace el brazo: sostener (o empujar) y girar, juntos.
      const load = Math.hypot(e.x * F + dx * T, e.y * F + dy * T, e.z * F + dz * T);
      if (i === 0) s.forceL = load;
      else s.forceR = load;
    }
  }
  // Donde se va de lado: sin empujar, las palmas también la frenan de costado
  // (hasta donde da su agarre). Parar es la manera segura de salvarla.
  if (holding && s.veer > 0 && !s.pushing) {
    const planted = (hand[0].on ? 1 : 0) + (hand[1].on ? 1 : 0);
    const lat = v.x * -hz + v.z * hx;
    const cap = P.veerHold * handForceMax(s) * planted * dt;
    const j = clamp(-lat * m * 0.2, -cap, cap) * s.veer;
    rock.applyImpulseAtPoint({ x: -hz * j, y: 0, z: hx * j }, { x: com.x, y: com.y + 0.2, z: com.z }, true);
  }
  // Plantarse: si la piedra se viene, el cuerpo entero la frena, aunque a los
  // brazos les agarre flojera. Con W suelta, para cualquier lado cuesta abajo;
  // empujando, solo para atrás (de costado hay que seguirla). Cansa: es fuerza.
  // (En un escalón, siempre para atrás: en el hueco del pie, el suelo no dice
  // hacia dónde se viene. En el vaivén se la deja venir, hasta ahí nomás.)
  const onStep = holding && !!terrain().swayAt?.(t.x, t.z);
  const letCome = s.swaying && s.swayBack < P.swayMax && -(v.x * hx + v.z * hz) < P.swayCatch;
  if (holding && !letCome && (onStep || (near && s.heaveT <= 0 && ground.deg >= P.landingDeg))) {
    const flat = s.pushing || onStep;
    const bx = flat ? -hx : ground.downX, bz = flat ? -hz : ground.downZ;
    const back = v.x * bx + v.z * bz;
    if (back > 0.05) {
      const F = Math.min((m * back * 0.5) / dt, P.braceForce * (onStep ? 1.8 : 1));
      rock.applyImpulse({ x: -bx * F * dt, y: 0, z: -bz * F * dt }, true);
      s.forceL += F / 2;
      s.forceR += F / 2;
    }
  }
  // El vaivén: empujada a tiempo, el cuerpo entero va con ella.
  if (holding && s.swayGo > 0 && s.pushing) {
    const along = v.x * dx + v.y * dy + v.z * dz;
    const F =
      P.swayForce * s.sway * Math.min(1, s.swayGo / 0.3) * (handForceMax(s) / handForceBase()) * difficulty().force *
      clamp(1 - along / P.heaveSpeed, 0, 1);
    rock.applyImpulseAtPoint({ x: dx * F * dt, y: dy * F * dt, z: dz * F * dt }, { x: com.x - hx * 0.5, y: com.y + P.heaveUp, z: com.z - hz * 0.5 }, true);
    s.forceL += F / 2;
    s.forceR += F / 2;
  }
  // El hombro: entra rápido y afloja al final; pierde lo mismo que las manos
  // por la flojera, el barro o un pie que resbala.
  if (holding && s.heaveT > 0) {
    const u = 1 - s.heaveT / s.heaveFor;
    const along = v.x * dx + v.y * dy + v.z * dz;
    const F =
      P.heaveForce * s.heaveK * smoothstep(0, 0.12, u) * (1 - smoothstep(0.75, 1, u)) *
      (handForceMax(s) / handForceBase()) * difficulty().force * clamp(1 - along / P.heaveSpeed, 0, 1);
    const at = { x: com.x - hx * 0.5, y: com.y + P.heaveUp, z: com.z - hz * 0.5 };
    rock.applyImpulseAtPoint({ x: dx * F * dt, y: dy * F * dt, z: dz * F * dt }, at, true);
    s.forceL += F / 2;
    s.forceR += F / 2;
  }
  // Cuánto par hacen de verdad las manos (para el cuerpo y la vista).
  s.twistLoad = s.twist !== 0 ? clamp(twistLoad * Math.sign(s.twist), 0, 1) * Math.sign(s.twist) : 0;

  // En pendiente, sin nadie sosteniéndola, la piedra quiere bajar:
  // la "piedra desvergonzada" no se queda trabada en una cara plana.
  if (near && unheld && rolling && ground.deg >= P.landingDeg) {
    const push = m * G * Math.sin(ground.deg * DEG) * P.creep * dt;
    rock.applyImpulse({ x: ground.downX * push, y: 0, z: ground.downZ * push }, true);
    // Volcarse cuesta abajo: eje = arriba × abajo
    const ax = ground.downZ, az = -ground.downX;
    if (w.x * ax + w.z * az < 2.5) {
      const tau = m * G * Math.max(Math.sin(ground.deg * DEG), 0.12) * P.creepRoll * dt;
      rock.applyTorqueImpulse({ x: ax * tau, y: 0, z: az * tau }, true);
    }
  }
  // Recién soltada en lo empinado: cede desde el primer momento (que no
  // parezca que se queda), cada vez más rápido. Hasta que se va de verdad se
  // la puede volver a agarrar, o embestir.
  if (unheld && s.yieldT > 0) {
    s.yieldT -= dt;
    const u = 1 - s.yieldT / P.yieldSeconds;
    const most = P.yieldSpeed * lerp(P.yieldStart, 1, smoothstep(0, 1, u));
    const a = rock.linvel(), b = rock.angvel(), speed = Math.hypot(a.x, a.y, a.z);
    const k = Math.min(1, most / Math.max(1e-4, speed));
    rock.setLinvel({ x: a.x * k, y: a.y * k, z: a.z * k }, true);
    rock.setAngvel({ x: b.x * k, y: b.y * k, z: b.z * k }, true);
  }
  // Pedregal suelto fuera de la ruta: la piedra que cae arrastra piedritas
  // y pierde velocidad de a poco.
  if (near && unheld) {
    const k = terrain().screeAt?.(t.x, t.z) ?? 0;
    if (k > 0) {
      const f = Math.exp(-k * dt);
      rock.setLinvel({ x: v.x * f, y: v.y < 0 ? v.y * f : v.y, z: v.z * f }, true);
      rock.setAngvel({ x: w.x * f, y: w.y * f, z: w.z * f }, true);
    }
  }
}
