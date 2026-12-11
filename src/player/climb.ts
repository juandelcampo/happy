// Escalar: en lo muy empinado se sube (y se baja) con las manos.
//
// - Clic izquierdo o derecho: esa mano va a donde se está mirando, dentro de
//   lo que alcanza el brazo, y se agarra a la ladera. Mirando arriba agarra
//   arriba; mirando abajo, abajo. No se suelta la única mano agarrada.
// - W tira del cuerpo hacia las manos: a envíones, más lento con una sola
//   mano, con el cansancio y en lo mojado. Hasta que las manos quedan a la
//   altura del pecho: para seguir, hay que agarrarse más arriba.
// - S baja el cuerpo hasta quedar colgado con los brazos estirados: para
//   seguir bajando, hay que agarrarse más abajo.
// - A/D se corre de costado, lo que dejan los brazos.
// - Tirar cansa como empujar fuerte; colgado de las dos manos casi no cansa.
//   Agotado no puede tirar, pero se sostiene.

import { P } from '../config.ts';
import { groundSlope, heightAt, terrain } from '../world/terrain.ts';
import { meshHeightAt } from '../world/terrainMesh.ts';
import { weather } from '../world/weather.ts';
import { advanceSteps } from './body.ts';
import { type ClimbHand, type Intent, type PlayerState, type SimEvent, clamp, smoothstep } from './state.ts';

type V3 = { x: number; y: number; z: number };

/** m: lo que alcanza el brazo desde el hombro hasta la palma, casi estirado. */
const ARM_REACH = 0.68;

/** La ladera bajo el cuerpo: `n` normal, `t` cuesta arriba sobre ella, `r` a la derecha (mirándola). */
export interface SlopeFrame {
  n: V3;
  t: V3;
  r: V3;
  deg: number;
}

/** Normal del terreno promediada en `e` m alrededor. */
export function terrainNormal(x: number, z: number, e = 0.5, out: V3 = { x: 0, y: 1, z: 0 }): V3 {
  const nx = heightAt(x - e, z) - heightAt(x + e, z);
  const nz = heightAt(x, z - e) - heightAt(x, z + e);
  const ny = 2 * e;
  const l = Math.hypot(nx, ny, nz);
  out.x = nx / l;
  out.y = ny / l;
  out.z = nz / l;
  return out;
}

export function slopeFrame(n: V3, yaw: number): SlopeFrame {
  const h = Math.hypot(n.x, n.z);
  // Cuesta abajo, en el plano. Plano del todo: hacia atrás de la mirada.
  let dx = Math.sin(yaw), dz = Math.cos(yaw);
  if (h > 1e-3) {
    dx = n.x / h;
    dz = n.z / h;
  }
  const sin = h, cos = n.y;
  return {
    n: { x: n.x, y: n.y, z: n.z },
    t: { x: -dx * cos, y: sin, z: -dz * cos },
    r: { x: dz, y: 0, z: -dx },
    deg: (Math.atan2(h, n.y) * 180) / Math.PI,
  };
}

/**
 * El marco tiene la derecha de quien mira ladera arriba. Mirando de costado
 * o hacia abajo esa derecha queda a la izquierda de la vista: -1 entonces,
 * para que cada mano vaya igual de su lado (si no, los brazos se cruzan).
 */
export function viewSide(s: PlayerState, f: SlopeFrame): number {
  return Math.cos(s.lookYaw) * f.r.x - Math.sin(s.lookYaw) * f.r.z < 0 ? -1 : 1;
}

/**
 * Un escalón corto en el camino (caminando contra él, se traba): una mano
 * se agarra sola y, con W, el cuerpo sube; si hace falta, la otra va más
 * arriba. Arriba, en lo caminable, se sueltan solas. Clics de más para
 * updateClimb.
 */
export function autoScramble(s: PlayerState, intent: Intent, deg: number): [boolean, boolean] {
  if (intent.fwd <= 0 || s.tumble > 0 || s.lying > 0.3) {
    s.scramble = false;
    return [false, false];
  }
  if (!holding(s)) {
    if (s.balk < 0.6 || deg <= P.walkMaxDeg - 3 || !shortStep(s)) {
      s.scramble = false;
      return [false, false];
    }
    s.scramble = true;
    return s.walkSide > 0 ? [false, true] : [true, false];
  }
  if (!s.scramble) return [false, false];
  // Ya llegó a la mano agarrada: la otra, más arriba.
  const f = slopeFrame(s.climbN, s.lookYaw);
  for (let i = 0; i < 2; i++) {
    const h = s.climb[i], o = s.climb[1 - i];
    if (h.planted && !o.planted && o.move >= 1 && relOf(s, f, h.at).along < P.climbEye + 0.1) return i === 0 ? [false, true] : [true, false];
  }
  return [false, false];
}

/** Adelante, a pocos metros, se vuelve a caminar. */
function shortStep(s: PlayerState): boolean {
  const fx = -Math.sin(s.lookYaw), fz = -Math.cos(s.lookYaw);
  for (let d = 1.5; d <= 4.5; d += 1) {
    if (groundSlope(s.pos.x + fx * d, s.pos.z + fz * d, 0.6).deg < P.walkMaxDeg - 4) return true;
  }
  return false;
}

/** Dónde están los ojos escalando (pegados a la ladera, inclinado contra ella). */
export function climbEye(s: PlayerState, out: V3, lean = 0): V3 {
  const f = slopeFrame(s.climbN, s.lookYaw);
  const y = heightAt(s.pos.x, s.pos.z);
  const along = P.climbEye + lean;
  // En lo menos empinado el cuerpo va más erguido: los ojos, más lejos del suelo.
  const off = P.climbEyeOff + 0.18 * (1 - smoothstep(35, 60, f.deg));
  out.x = s.pos.x + f.t.x * along + f.n.x * off;
  out.y = y + f.t.y * along + f.n.y * off;
  out.z = s.pos.z + f.t.z * along + f.n.z * off;
  // Nunca dentro del terreno (en lo cóncavo la ladera se viene encima).
  const g = heightAt(out.x, out.z) + 0.3;
  if (out.y < g) out.y = g;
  return out;
}

/** Hacia dónde mira la cámara (yaw 0 mira hacia −Z). */
function lookDir(s: PlayerState): V3 {
  const c = Math.cos(s.pitch);
  return { x: -Math.sin(s.lookYaw) * c, y: Math.sin(s.pitch), z: -Math.cos(s.lookYaw) * c };
}

/** Primer punto del terreno en esa dirección (hasta `far` m), o null. */
function hitGround(o: V3, d: V3, far: number): V3 | null {
  let a = 0;
  for (let t = 0.1; t <= far; t += 0.05) {
    if (o.y + d.y * t <= heightAt(o.x + d.x * t, o.z + d.z * t)) {
      let b = t;
      for (let k = 0; k < 8; k++) {
        const m = (a + b) / 2;
        if (o.y + d.y * m <= heightAt(o.x + d.x * m, o.z + d.z * m)) b = m;
        else a = m;
      }
      return { x: o.x + d.x * b, y: o.y + d.y * b, z: o.z + d.z * b };
    }
    a = t;
  }
  return null;
}

/** Dónde queda una mano respecto de los pies: a lo largo de la ladera y de costado. */
function relOf(s: PlayerState, f: SlopeFrame, p: V3): { along: number; side: number } {
  const y = heightAt(s.pos.x, s.pos.z);
  const dx = p.x - s.pos.x, dy = p.y - y, dz = p.z - s.pos.z;
  return { along: dx * f.t.x + dy * f.t.y + dz * f.t.z, side: dx * f.r.x + dz * f.r.z };
}

/** Dónde está la mano ahora (yendo o agarrada). */
function handNow(h: ClimbHand): V3 {
  const e = smoothstep(0, 1, h.move);
  return { x: h.from.x + (h.at.x - h.from.x) * e, y: h.from.y + (h.at.y - h.from.y) * e, z: h.from.z + (h.at.z - h.from.z) * e };
}

export function holding(s: PlayerState): boolean {
  return s.climb[0].planted || s.climb[1].planted;
}

export function releaseClimb(s: PlayerState): void {
  for (const h of s.climb) {
    h.planted = false;
    h.shown = false;
    h.queued = false;
    h.touch = false;
    h.move = 1;
  }
  s.climbPull = false;
  s.climbMove = 0;
}

/**
 * Escalar este cuadro. Devuelve true si el cuerpo está colgado de las manos
 * (no camina ni resbala por su cuenta). `slideSpeed`: lo que viene
 * resbalando (agarrarse muy rápido no frena: la mano raspa y se suelta).
 */
export function updateClimb(
  s: PlayerState,
  intent: Intent,
  clicks: [boolean, boolean],
  deg: number,
  slideSpeed: number,
  dt: number,
  events: SimEvent[],
  collide: (nx: number, nz: number) => [number, number],
): boolean {
  // La ladera bajo el cuerpo (un poco más arriba de los pies: ahí está el pecho).
  const raw = slopeFrame(s.climbN, s.lookYaw);
  const nNow = terrainNormal(s.pos.x + raw.t.x * 0.5, s.pos.z + raw.t.z * 0.5, 0.5);
  // Sin manos en la ladera, la normal es la de ahora (sin arrastrar la de antes).
  const kN = s.climb[0].shown || s.climb[1].shown ? 1 - Math.exp(-dt * 5) : 1;
  s.climbN.x += (nNow.x - s.climbN.x) * kN;
  s.climbN.y += (nNow.y - s.climbN.y) * kN;
  s.climbN.z += (nNow.z - s.climbN.z) * kN;
  const nl = Math.hypot(s.climbN.x, s.climbN.y, s.climbN.z);
  s.climbN.x /= nl;
  s.climbN.y /= nl;
  s.climbN.z /= nl;
  const f = slopeFrame(s.climbN, s.lookYaw);

  const canClimb = !terrain().noClimb && (deg > P.walkMaxDeg - 3 || holding(s)) && s.tumble <= 0 && s.lying <= 0.3;

  // Clics: esa mano va a donde se mira.
  for (let i = 0; i < 2; i++) {
    const h = s.climb[i];
    const o = s.climb[1 - i];
    if (!canClimb) h.queued = false;
    if (!(clicks[i] || h.queued) || !canClimb) continue;
    // No se suelta la única mano que sostiene (salvo donde se puede estar
    // parado): el clic queda esperando a que la otra se agarre.
    if (h.planted && !o.planted && deg > P.slideDeg) {
      h.queued = o.shown && o.move < 1;
      continue;
    }
    h.queued = false;
    const side = (i === 0 ? -1 : 1) * viewSide(s, f);
    const eye = climbEye(s, { x: 0, y: 0, z: 0 });
    const hit = hitGround(eye, lookDir(s), 2.6);
    let along: number, lat: number;
    if (hit) {
      const r = relOf(s, f, hit);
      along = r.along;
      lat = r.side;
    } else {
      along = s.pitch > 0.15 ? P.climbReachHigh : s.pitch < -0.35 ? P.climbReachLow : 1.2;
      lat = side * 0.25;
    }
    // Debajo de los ojos la ladera casi no se ve (el cuerpo la tapa): mirando
    // abajo, la mano va más abajo de lo que se ve.
    const d = lookDir(s);
    const down = d.x * f.t.x + d.y * f.t.y + d.z * f.t.z; // < 0: mira ladera abajo
    if (down < 0.1) along = Math.min(along, P.climbEye + (down - 0.1) * 2);
    along = clamp(along, P.climbReachLow, P.climbReachHigh);
    // Cada mano de su lado y abierta, a los costados de la vista (al medio,
    // el brazo entero queda delante de la cara).
    lat = side < 0 ? clamp(lat, -0.5, -0.24) : clamp(lat, 0.24, 0.5);
    // Que el brazo llegue: desde el hombro (debajo y detrás de los ojos), a
    // lo más ARM_REACH. Si no, la mano se acerca al hombro sobre la ladera.
    {
      const sAlong = P.climbEye - 0.25, sLat = side * 0.18;
      const sOff = P.climbEyeOff - 0.1;
      for (let k = 0; k < 8; k++) {
        const da = along - sAlong, dlat = lat - sLat;
        if (Math.hypot(da, dlat, sOff) <= ARM_REACH) break;
        along = sAlong + da * 0.88;
        lat = sLat + dlat * 0.88;
      }
    }
    // Que no caiga justo sobre la otra.
    const oa = relOf(s, f, o.at);
    if ((o.planted || o.move < 1) && Math.abs(oa.along - along) < 0.12 && Math.abs(oa.side - lat) < 0.18) lat = oa.side + side * 0.18;
    const tx = s.pos.x + f.t.x * along + f.r.x * lat;
    const tz = s.pos.z + f.t.z * along + f.r.z * lat;
    // De dónde sale: de donde está, o (si no estaba en la ladera) de al lado del hombro.
    h.from = h.shown
      ? handNow(h)
      : (() => {
          const ex = climbEye(s, { x: 0, y: 0, z: 0 });
          return { x: ex.x - f.n.x * 0.15 + f.r.x * side * 0.2 - f.t.x * 0.3, y: ex.y - f.n.y * 0.15 - 0.3, z: ex.z - f.n.z * 0.15 + f.r.z * side * 0.2 - f.t.z * 0.3 };
        })();
    h.at = { x: tx, y: meshHeightAt(tx, tz), z: tz };
    const dist = Math.hypot(h.at.x - h.from.x, h.at.y - h.from.y, h.at.z - h.from.z);
    // Cansado, la mano va más lenta.
    h.dur = clamp(dist / P.climbHandSpeed, 0.22, 0.7) * (1 + 0.6 * s.fatigue + 0.5 * s.weak);
    h.planted = false;
    h.touch = false;
    h.move = 0;
    h.shown = true;
  }

  // Manos en el aire: llegan y se agarran.
  for (let i = 0; i < 2; i++) {
    const h = s.climb[i];
    if (!h.shown || h.touch || h.move >= 1) continue;
    h.move = Math.min(1, h.move + dt / h.dur);
    if (h.move >= 1) {
      if (slideSpeed > 3) {
        // Viene demasiado rápido: la mano raspa y no agarra.
        h.shown = false;
        s.wound[i] = Math.min(1, s.wound[i] + 0.02);
        events.push({ type: 'hit', strength: 0.3 });
      } else {
        h.planted = true;
        events.push({ type: 'climbGrip', side: i });
      }
    }
  }

  // Ya en terreno caminable, las manos se sueltan.
  if (deg < P.walkMaxDeg - 4 && !s.climb.some((h) => h.shown && !h.touch && h.move < 1)) {
    if (s.climb.some((h) => h.shown && !h.touch)) releaseClimb(s);
  }
  assistHands(s, intent, deg, dt, f);

  // Una mano que quedó lejos (resbaló el cuerpo, o quedó muy abajo) se suelta.
  for (const h of s.climb) {
    if (!h.planted) continue;
    const r = relOf(s, f, h.at);
    if (r.along > P.climbReachHigh + 0.25 || r.along < P.climbReachLow - 0.45 || Math.abs(r.side) > 1) {
      h.planted = false;
      h.shown = false;
    }
  }

  const any = s.climb[0].shown || s.climb[1].shown;
  // Solo apoyando, la vista se va apenas hacia la ladera (sigue caminando).
  const grip = s.climb.some((h) => h.shown && !h.touch);
  const ctTo = grip ? 1 : any ? ASSIST_LEAN : 0;
  s.climbT += (ctTo - s.climbT) * (1 - Math.exp(-dt * (ctTo > s.climbT ? 4 : 2.5)));
  if (!holding(s)) {
    s.climbPull = false;
    s.climbMove = 0;
    if (!any) s.strain *= Math.exp(-dt * 3);
    return false;
  }

  // Colgado: W tira, S baja, A/D de costado.
  const planted = s.climb.filter((h) => h.planted);
  const both = planted.length === 2;
  const lo = P.climbReachLow + (both ? 0 : 0.3); // con una sola mano no se sube tanto
  let upRoom = Infinity, downRoom = Infinity, leftRoom = Infinity, rightRoom = Infinity;
  for (const h of planted) {
    const r = relOf(s, f, h.at);
    upRoom = Math.min(upRoom, r.along - lo);
    downRoom = Math.min(downRoom, P.climbReachHigh - r.along);
    // Correrse a la derecha deja las manos más a la izquierda (side baja).
    rightRoom = Math.min(rightRoom, r.side + 0.75);
    leftRoom = Math.min(leftRoom, 0.75 - r.side);
  }
  const steepK = smoothstep(P.walkMaxDeg, 75, deg);
  const wet = weather().wet;
  const strength = (1 - 0.45 * s.fatigue) * (1 - 0.7 * s.weak) * (1 - 0.25 * wet);
  const want = intent.fwd;
  let v = 0;
  let effort = (both ? 0.2 : 0.45) + 0.35 * steepK; // colgado: sostenerse (de una mano cansa)
  s.climbPull = false;
  if (want > 0) {
    if (s.exhausted) {
      // Agotado: hace fuerza y no sube.
      effort = 1;
      s.climbPull = true;
    } else if (upRoom > 0.01) {
      // Cada tirón es un envión: arranca, empuja y afloja.
      s.climbHeave += dt * (0.8 - 0.25 * s.fatigue);
      const surge = 0.4 + 1.2 * (0.5 - 0.5 * Math.cos(2 * Math.PI * s.climbHeave));
      v = P.climbSpeed * surge * strength * (both ? 1 : 0.45) * (1.25 - 0.45 * steepK);
      effort = clamp((both ? 0.68 : 0.88) + 0.3 * steepK, 0, 1) * (0.85 + 0.15 * surge);
      s.climbPull = true;
    }
  } else if (want < 0 && downRoom > 0.01) {
    s.climbHeave += dt * 0.6;
    const surge = 0.6 + 0.8 * (0.5 - 0.5 * Math.cos(2 * Math.PI * s.climbHeave));
    v = -P.climbDownSpeed * surge * (0.6 + 0.4 * strength);
    effort = 0.28 + 0.25 * steepK;
  }
  if (want <= 0 && v === 0) s.climbHeave = 0;
  const ds = clamp(v * dt, -Math.max(0, downRoom), Math.max(0, upRoom));
  const dl = clamp(intent.strafe * 0.3 * strength * dt, -Math.max(0, leftRoom), Math.max(0, rightRoom));
  if (dl !== 0) effort = Math.max(effort, 0.35 + 0.2 * steepK);
  let nx = s.pos.x + f.t.x * ds + f.r.x * dl;
  let nz = s.pos.z + f.t.z * ds + f.r.z * dl;
  [nx, nz] = collide(nx, nz);
  const moved = Math.hypot(nx - s.pos.x, nz - s.pos.z);
  s.pos.x = nx;
  s.pos.z = nz;
  s.pos.y = heightAt(nx, nz);
  s.climbMove += (ds / Math.max(dt, 1e-4) - s.climbMove) * (1 - Math.exp(-dt * 10));
  // Los pies buscan apoyo: pasos cortos, arrastrando.
  advanceSteps(s, moved * 0.8, events);

  s.effort = effort;
  s.strain += (effort - s.strain) * (1 - Math.exp(-dt * 5));
  if (s.fatigue >= 0.999 && P.fatigueEnabled && !s.exhausted) {
    s.exhausted = true;
    events.push({ type: 'exhausted' });
  }
  return true;
}

/** Cuánto se va la vista hacia la ladera mientras las manos solo apoyan (escalando, 1). */
const ASSIST_LEAN = 0.3;

/**
 * En lo más empinado de lo que se camina, las manos ayudan: subiendo, una
 * y después la otra se apoyan en la ladera, más arriba, y el cuerpo las
 * pasa. Solo se ve (y suena al apoyar): no sostienen, no frenan, no tiran;
 * el paso es el de caminar (Juan, 2026-12-11). Agarrarse de verdad sigue
 * siendo con clic, o solas en un escalón (autoScramble).
 */
function assistHands(s: PlayerState, intent: Intent, deg: number, dt: number, f: SlopeFrame): void {
  const [a, b] = s.climb;
  if (holding(s) || s.climb.some((h) => h.shown && !h.touch)) {
    // Agarrado de verdad: la que solo apoyaba se va.
    for (const h of s.climb) if (h.touch) Object.assign(h, { touch: false, shown: false, move: 1 });
    return;
  }
  // De lo que se camina, lo más empinado: de 6° antes del tope hasta donde se resbala.
  // (También donde no se escala, terrain().noClimb: estas no sostienen.)
  const steep = deg > P.walkMaxDeg - 6 && s.tumble <= 0 && s.lying <= 0.3;
  if (!steep && deg < P.walkMaxDeg - 9) {
    for (const h of s.climb) if (h.touch) Object.assign(h, { touch: false, shown: false, move: 1 });
    return;
  }
  // Las que van, llegan; al llegar, apoyan (el sonido del apoyo, en hands.ts).
  for (const h of s.climb) if (h.touch && h.move < 1) h.move = Math.min(1, h.move + dt / h.dur);
  // Las que quedaron atrás (el cuerpo ya las pasó), se levantan.
  for (const h of s.climb) {
    if (!h.touch || h.move < 1) continue;
    const r = relOf(s, f, h.at);
    if (r.along < P.climbReachLow - 0.2 || Math.abs(r.side) > 0.9) Object.assign(h, { touch: false, shown: false });
  }
  // Subiendo: cuando la de adelante quedó a la altura del pecho, la otra va más arriba.
  const up = intent.fwd > 0 && steep;
  if (!up || a.move < 1 || b.move < 1) return;
  let lead = -1, leadAlong = -Infinity;
  for (let i = 0; i < 2; i++) {
    const h = s.climb[i];
    if (!h.touch) continue;
    const al = relOf(s, f, h.at).along;
    if (al > leadAlong) [lead, leadAlong] = [i, al];
  }
  if (lead >= 0 && leadAlong > P.climbEye - 0.4) return; // más o menos una por paso
  const i = lead >= 0 ? 1 - lead : s.walkSide > 0 ? 1 : 0;
  const h = s.climb[i];
  const side = (i === 0 ? -1 : 1) * viewSide(s, f);
  const along = P.climbEye + 0.1 + Math.random() * 0.15;
  const lat = side * (0.28 + Math.random() * 0.1);
  const tx = s.pos.x + f.t.x * along + f.r.x * lat;
  const tz = s.pos.z + f.t.z * along + f.r.z * lat;
  h.from = h.shown
    ? handNow(h)
    : (() => {
        const ex = climbEye(s, { x: 0, y: 0, z: 0 });
        return { x: ex.x - f.n.x * 0.15 + f.r.x * side * 0.2 - f.t.x * 0.3, y: ex.y - f.n.y * 0.15 - 0.3, z: ex.z - f.n.z * 0.15 + f.r.z * side * 0.2 - f.t.z * 0.3 };
      })();
  h.at = { x: tx, y: meshHeightAt(tx, tz), z: tz };
  h.dur = clamp(Math.hypot(h.at.x - h.from.x, h.at.y - h.from.y, h.at.z - h.from.z) / P.climbHandSpeed, 0.25, 0.6) * (1 + 0.5 * s.fatigue);
  h.planted = false;
  h.touch = true;
  h.shown = true;
  h.move = 0;
}
