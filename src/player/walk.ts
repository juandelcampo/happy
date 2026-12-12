// Caminar sin la piedra: para bajar a buscarla o rodearla. Y lo empinado:
//
// - Hasta P.walkMaxDeg se camina (subiendo, más lento): hasta donde sube la
//   piedra empujándola, para tantear el camino a pie. Más empinado hacia
//   donde va, no se queda trabado: sigue la ladera de costado.
// - Desde P.slideDeg, sin agarre, se resbala ladera abajo (mojado, más).
// - Resbalando muy rápido, o por algo muy empinado, cae rodando: el cuerpo
//   rueda ladera abajo (la vista gira con él), rebota, se golpea con el
//   terreno y las rocas. Al frenar queda tirado de espaldas y se levanta
//   despacio. Rodando ya más despacio, un clic clava una mano y frena.
// - Escalar: en lo muy empinado se sube y se baja con las manos (climb.ts).
// - Alrededor del comienzo (donde cae la piedra) los bordes de la meseta se
//   suben caminando: ahí todavía no se sabe escalar.

import * as THREE from 'three';
import { P } from '../config.ts';
import type { Physics } from '../physics.ts';
import { outOfRocks } from '../world/rocks.ts';
import { groundSlope, heightAt, surfaceAt, terrain } from '../world/terrain.ts';
import { weather } from '../world/weather.ts';
import { BLOCKERS } from '../world/inscriptions.ts';
import { FALLEN } from '../world/rockfall.ts';
import { PROP_BLOCKERS } from '../world/propPlaces.ts';
import { advanceSteps } from './body.ts';
import { autoScramble, holding as climbHolding, releaseClimb, updateClimb } from './climb.ts';
import { type Intent, type PlayerState, type SimEvent, clamp, smoothstep } from './state.ts';

const DEG = Math.PI / 180;
const G = 9.81;
/**
 * Al soltar corriendo, el cuerpo no se clava: sigue con lo que traía y frena
 * parejo (m/s²): de 3,5 m/s, ~1,7 m y un segundo, dos o tres pasos. Caminando
 * (hasta ~1,2 veces el paso de caminar) se para como siempre.
 */
const RUN_STOP = 3.6;
const COAST_FROM = 1.2;

/** Grados de más que se caminan (y sin resbalar) cerca del comienzo. */
function startEase(x: number, z: number): number {
  const S = terrain().start;
  const d = Math.hypot(x - S.x, z - S.z);
  return 14 * (1 - clamp((d - 40) / 20, 0, 1));
}

export function updateWalk(s: PlayerState, ph: Physics, intent: Intent, dt: number, events: SimEvent[]): void {
  s.pitch = clamp(s.pitch, -1.3, 1.3);
  s.walkVX = s.walkVZ = 0;
  const g = groundSlope(s.pos.x, s.pos.z, 0.6);
  const clickL = !!intent.handL && !s.prevHandL;
  const clickR = !!intent.handR && !s.prevHandR;
  s.prevHandL = !!intent.handL;
  s.prevHandR = !!intent.handR;

  // Cayendo y rodando. Ya más despacio y en el suelo, un clic clava esa
  // mano para frenar (si llega a agarrarse, frena; si viene rápido, raspa).
  if (s.tumble > 0) {
    const sv = Math.hypot(s.slide.x, s.slide.z);
    if ((clickL || clickR) && sv < 3.5 && s.hop <= 0.02) arrest(s);
    else {
      tumble(s, ph, g, dt, events);
      return;
    }
  }

  // Tirado en el suelo (después de caer): se acomoda de espaldas y se levanta despacio.
  if (s.lying > 0) {
    settle(s, dt);
    const was = s.lying;
    s.lying = Math.max(0, s.lying - dt / P.getUpSeconds);
    // Ahí empieza a verse que se levanta (body.ts): el ripio bajo las manos y las rodillas.
    if (was > 0.5 && s.lying <= 0.5) events.push({ type: 'getUp', surface: surfaceAt(s.pos.x, s.pos.z) });
    s.running = s.coastX = s.coastZ = 0;
    if (s.lying > 0.3) return;
  }

  const sv0 = Math.hypot(s.slide.x, s.slide.z);
  const hanging = updateClimb(s, intent, orClicks([clickL, clickR], autoScramble(s, intent, g.deg)), g.deg, sv0, dt, events, (nx, nz) => collide(s, ph, nx, nz));

  // Resbalar: sin agarre en lo muy empinado, la gravedad gana al roce.
  const wet = weather().wet;
  const mu = P.slideFriction * (1 - 0.4 * wet);
  const th = g.deg * DEG;
  const ease = startEase(s.pos.x, s.pos.z);
  // En la arena (más llano que el tope), caminando hacia arriba o de costado
  // no resbala: se sube a pie hasta donde empieza la piedra. Quieto o bajando, sí.
  const fx0 = -Math.sin(s.lookYaw) * intent.fwd + Math.cos(s.lookYaw) * intent.strafe;
  const fz0 = -Math.cos(s.lookYaw) * intent.fwd - Math.sin(s.lookYaw) * intent.strafe;
  const l0 = Math.hypot(fx0, fz0);
  const footing = g.deg < P.walkMaxDeg + ease && l0 > 1e-3 && sv0 < 0.6 && (fx0 * g.downX + fz0 * g.downZ) / l0 < 0.3;
  if (!hanging && !footing && g.deg > P.slideDeg + ease) {
    const a = G * (Math.sin(th) - mu * Math.cos(th));
    s.slide.x += g.downX * Math.max(0.6, a) * dt;
    s.slide.z += g.downZ * Math.max(0.6, a) * dt;
  } else {
    // Frena: roce con el suelo (o agarrado).
    const f = Math.exp(-dt * (hanging ? 20 : 4));
    s.slide.x *= f;
    s.slide.z *= f;
  }
  const sv = Math.hypot(s.slide.x, s.slide.z);
  if (sv > 0.05) {
    const [nx, nz] = collide(s, ph, s.pos.x + s.slide.x * dt, s.pos.z + s.slide.z * dt);
    const y0 = s.pos.y;
    s.pos.x = nx;
    s.pos.z = nz;
    s.pos.y = heightAt(nx, nz);
    if (overEdge(s, y0, s.slide.x, s.slide.z, events)) return;
    s.running = s.coastX = s.coastZ = 0;
    // Muy rápido, o cayendo por algo muy empinado: rueda.
    const grabbing = s.climb.some((h) => h.shown && h.move < 1);
    if (!grabbing && (sv > P.tumbleSpeed || (g.deg > P.tumbleDeg && sv > 2))) {
      startTumble(s, events);
      return;
    }
    if (sv > 0.6) return; // resbalando: no se controla
  }
  if (hanging) return; // colgado de las manos: se avanza con ellas

  // Una ráfaga fuerte lo corre, camine o no.
  const w = weather();
  if (w.gust > 0.01) {
    const k = P.windWalk * w.gust * dt;
    const [nx, nz] = collide(s, ph, s.pos.x + w.windX * k, s.pos.z + w.windZ * k);
    s.pos.x = nx;
    s.pos.z = nz;
    s.pos.y = heightAt(nx, nz);
  }

  // Caminar.
  const steep = g.deg > P.walkMaxDeg + ease;
  const fx = -Math.sin(s.lookYaw), fz = -Math.cos(s.lookYaw);
  const rx = Math.cos(s.lookYaw), rz = -Math.sin(s.lookYaw);
  let wx = fx * intent.fwd + rx * intent.strafe;
  let wz = fz * intent.fwd + rz * intent.strafe;
  const len = Math.hypot(wx, wz);
  const wantsRun = intent.run && len > 1e-3 && intent.fwd >= 0 && !s.exhausted && s.fatigue < 0.95 && !steep;
  s.running += ((wantsRun ? 1 : 0) - s.running) * (1 - Math.exp(-dt * (wantsRun ? 3 : 5)));
  if (len < 1e-3 || climbHolding(s)) {
    s.balk *= Math.exp(-dt * 3);
    if (len < 1e-3 && !climbHolding(s)) coast(s, ph, dt, events);
    else s.coastX = s.coastZ = 0;
    return;
  }
  wx /= len;
  wz /= len;

  let speed = (P.walkSpeed + (P.runSpeed - P.walkSpeed) * s.running) * (1 - 0.3 * s.fatigue);
  // Contra la ráfaga, cuesta avanzar.
  speed *= 1 - 0.45 * w.gust * Math.max(0, -(wx * w.windX + wz * w.windZ));
  // La pendiente hacia donde va, promediada en un tramo (medida a medio
  // metro saltaba de celda en celda: avanzaba y frenaba a los tirones).
  const h0 = heightAt(s.pos.x, s.pos.z);
  let grade = 0;
  for (const d of [0.5, 1, 1.5]) grade += (heightAt(s.pos.x + wx * d, s.pos.z + wz * d) - h0) / d;
  grade /= 3;
  const maxGrade = Math.tan((P.walkMaxDeg + ease) * DEG);
  // Cerca del límite el paso se va solo hacia la línea más fácil, de a poco
  // (no hay pared invisible): se le saca lo que sube, más cuanto más empinado.
  // Empieza a desviarse cerca de lo que ya no sube la piedra (~41°).
  const k = smoothstep(maxGrade * 0.9, maxGrade * 1.1, grade);
  let balk = 0;
  if (k > 0) {
    const up = -(wx * g.downX + wz * g.downZ); // cuánto apunta cuesta arriba
    if (up > 0) {
      wx += g.downX * up * k;
      wz += g.downZ * up * k;
      // De frente a la subida: elige un costado y lo sostiene (zigzag), en
      // vez de quedarse clavado.
      const sideX = -g.downZ, sideZ = g.downX;
      const along = wx * sideX + wz * sideZ;
      if (Math.abs(along) > 0.15) s.walkSide = Math.sign(along);
      const l = Math.hypot(wx, wz);
      if (l < 0.5) {
        wx += sideX * s.walkSide * (0.5 - l);
        wz += sideZ * s.walkSide * (0.5 - l);
      }
      balk = k * smoothstep(0.5, 0.9, up);
    }
    const l2 = Math.hypot(wx, wz);
    wx /= l2;
    wz /= l2;
    speed *= 1 - 0.45 * k;
  }
  if (grade > 0) speed *= 1 - clamp(grade / maxGrade, 0, 1) * 0.55;
  // Contra lo que no se sube caminando: el cuerpo se inclina, hace fuerza y
  // se le va un pie (se entiende que es la ladera, no un tope).
  if (balk > 0.6 && s.balk < 0.3) {
    events.push({ type: 'footSlip', surface: s.surface, walking: true });
    s.stumble = 1;
    s.stumbleSide = Math.random() < 0.5 ? -1 : 1;
    s.pos.x += g.downX * 0.06;
    s.pos.z += g.downZ * 0.06;
  }
  s.balk += (balk - s.balk) * (1 - Math.exp(-dt * (balk > s.balk ? 6 : 3)));

  let nx = s.pos.x + wx * speed * dt;
  let nz = s.pos.z + wz * speed * dt;
  [nx, nz] = collide(s, ph, nx, nz);

  const moved = Math.hypot(nx - s.pos.x, nz - s.pos.z);
  const vx = (nx - s.pos.x) / dt, vz = (nz - s.pos.z) / dt, y0 = s.pos.y;
  s.pos.x = nx;
  s.pos.z = nz;
  s.pos.y = heightAt(nx, nz);
  s.walkVX = vx;
  s.walkVZ = vz;
  // Lo que trae, para el envión al soltar (solo si venía corriendo).
  const v = Math.hypot(vx, vz);
  if (v > P.walkSpeed * COAST_FROM) {
    s.coastX = vx;
    s.coastZ = vz;
  } else s.coastX = s.coastZ = 0;
  if (overEdge(s, y0, vx, vz, events)) return;
  s.surface = surfaceAt(nx, nz);
  advanceSteps(s, moved, events);
}

/** Soltó corriendo: unos pasos más, frenando parejo (ver RUN_STOP). */
function coast(s: PlayerState, ph: Physics, dt: number, events: SimEvent[]): void {
  const v = Math.hypot(s.coastX, s.coastZ);
  const nv = v - RUN_STOP * dt;
  if (nv < 0.3) {
    s.coastX = s.coastZ = 0;
    return;
  }
  s.coastX *= nv / v;
  s.coastZ *= nv / v;
  const [nx, nz] = collide(s, ph, s.pos.x + s.coastX * dt, s.pos.z + s.coastZ * dt);
  const moved = Math.hypot(nx - s.pos.x, nz - s.pos.z);
  const vx = (nx - s.pos.x) / dt, vz = (nz - s.pos.z) / dt, y0 = s.pos.y;
  // Si algo lo frenó, se queda con lo que de verdad avanzó.
  if (moved < nv * dt * 0.98) {
    s.coastX = vx;
    s.coastZ = vz;
  }
  s.pos.x = nx;
  s.pos.z = nz;
  s.pos.y = heightAt(nx, nz);
  s.walkVX = vx;
  s.walkVZ = vz;
  if (overEdge(s, y0, vx, vz, events)) return;
  s.surface = surfaceAt(nx, nz);
  advanceSteps(s, moved, events);
}

/** Un paso más bajo que esto (m) es el borde de un barranco: se cae. */
const EDGE_DROP = 1.5;

/**
 * Si el paso lo dejó sobre el vacío (el suelo, de golpe, mucho más abajo:
 * el borde del puente, de una cornisa), cae: sigue con la velocidad que
 * traía, la gravedad lo baja y al llegar abajo rueda (tumble).
 */
function overEdge(s: PlayerState, y0: number, vx: number, vz: number, events: SimEvent[]): boolean {
  const drop = y0 - s.pos.y;
  if (drop < EDGE_DROP) return false;
  startTumble(s, events, true);
  s.hop = drop;
  s.hopV = 0.3;
  s.slide.x = vx;
  s.slide.z = vz;
  return true;
}

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _v = new THREE.Vector3();

/** Un golpe de la caída, con hacia dónde iba el cuerpo. */
function hit(s: PlayerState, events: SimEvent[], strength: number, rock = false): void {
  const v = Math.hypot(s.slide.x, s.slide.z);
  events.push({ type: 'hit', strength, x: v > 0.1 ? s.slide.x / v : 0, z: v > 0.1 ? s.slide.z / v : 0, rock });
}

/** Pierde pie: arranca a rodar desde donde estaba mirando (la vista no salta). `air`: al vacío, sin golpe todavía. */
export function startTumble(s: PlayerState, events: SimEvent[], air = false): void {
  s.tumble = 1;
  s.lying = 1;
  s.coastX = s.coastZ = 0;
  s.shake = Math.max(s.shake, air ? 0.3 : 0.7);
  releaseClimb(s);
  s.climbT = 0; // la vista ya es la del cuerpo que rueda
  _q.setFromEuler(_e.set(s.pitch, s.lookYaw, 0, 'YXZ'));
  s.tq = { x: _q.x, y: _q.y, z: _q.z, w: _q.w };
  s.tw = { x: 0, y: 0, z: 0 };
  s.tumbleFlat = 0; // arranca parado: de canto
  s.hop = 0;
  s.hopV = 1.2; // pierde pie: se despega y el golpe es al llegar al suelo
  s.hitDue = air ? 0 : 0.6;
  events.push({ type: air ? 'fall' : 'trip' });
}

/**
 * Cayendo y rodando por la ladera. El cuerpo es como un tronco: rueda
 * alrededor del eje de costado a la caída (la vista da vueltas cabeza abajo
 * y vuelve), sin rodar del todo (resbala algo, gira menos de lo que avanza).
 * Cada golpe lo desvía, lo tuerce y lo despega del suelo: pega saltitos.
 * Al frenar queda tirado.
 */
function tumble(s: PlayerState, ph: Physics, g: { deg: number; downX: number; downZ: number }, dt: number, events: SimEvent[]): void {
  const th = g.deg * DEG;
  const air = s.hop > 0.02;
  const mu = P.slideFriction * 0.8 * (1 - 0.3 * weather().wet);
  const a = air ? 0 : G * (Math.sin(th) - mu * Math.cos(th));
  s.slide.x += g.downX * a * dt;
  s.slide.z += g.downZ * a * dt;
  // Roce extra en el suelo: sin esto en lo plano nunca frena.
  if (!air) {
    // El cuerpo no es una rueda: cada vuelta raspa y frena bastante.
    // Plano se arrastra y frena; de canto, volcándose, avanza.
    const drag = 0.5 + s.tumbleFlat;
    const f = Math.exp(-dt * (g.deg < P.slideDeg ? 1.5 : 0.45) * drag);
    s.slide.x *= f;
    s.slide.z *= f;
  }
  const sv = Math.hypot(s.slide.x, s.slide.z);

  // Golpes contra el terreno: más seguidos cuanto más rápido. Despacio ya no
  // pega tumbos: se arrastra (suena el roce, fallRun).
  if (!air && sv > 2.5 && Math.random() < dt * sv * 0.6) {
    // Ninguno igual a otro: unos rozan y otros dan de lleno.
    const strength = clamp((sv / 7.5) * (0.5 + Math.random()), 0.15, 1);
    s.fatigue = Math.min(1, s.fatigue + 0.01 * strength * (P.fatigueEnabled ? 1 : 0));
    // Un tumbo: lo despega, y el golpe (que se oye y sacude) es al caer de vuelta.
    s.hitDue = Math.max(s.hitDue, strength);
    // Cada golpe le saca velocidad, lo desvía, lo tuerce y lo hace saltar.
    const turn = (Math.random() - 0.5) * 0.7;
    const c = Math.cos(turn), sn = Math.sin(turn);
    const vx = s.slide.x * c - s.slide.z * sn, vz = s.slide.x * sn + s.slide.z * c;
    s.slide.x = vx * (0.93 - 0.15 * strength);
    s.slide.z = vz * (0.93 - 0.15 * strength);
    const kick = 4 * strength;
    s.tw.x += (Math.random() - 0.5) * kick;
    s.tw.y += (Math.random() - 0.5) * kick * 1.4;
    s.tw.z += (Math.random() - 0.5) * kick;
    // A veces se traba en un hombro: el giro casi se corta (o rebota para
    // atrás) y después la ladera lo vuelve a voltear.
    if (strength > 0.45 && Math.random() < 0.35) {
      const back = Math.random() < 0.3 ? -0.35 : 0.1;
      s.tw.x *= back;
      s.tw.z *= back;
    }
    s.hopV = Math.max(s.hopV, 0.6 + 1.6 * strength * Math.random());
  }

  // Giro: en el suelo tiende a rodar como un tronco (eje: de costado a la
  // caída); en el aire conserva el que traía. Pero el cuerpo no es redondo:
  // tirado de espaldas o boca abajo se arrastra casi sin girar, y de canto
  // se vuelca de golpe. Y nunca gira parejo sobre un solo eje: la cabeza
  // cabecea de costado todo el tiempo.
  const R = P.tumbleRadius;
  let wx = s.slide.z / R, wz = -s.slide.x / R;
  const wl = Math.hypot(wx, wz);
  const wMax = 6.5;
  if (wl > wMax) {
    wx *= wMax / wl;
    wz *= wMax / wl;
  }
  if (!air) {
    if (wl > 1e-3) {
      // La cara del cuerpo que va pasando por el suelo (lo que mira, visto
      // de frente al eje de giro): vertical, está plano; horizontal, de canto.
      _q.set(s.tq.x, s.tq.y, s.tq.z, s.tq.w);
      _v.set(0, 0, -1).applyQuaternion(_q);
      const ax = wx / wl, az = wz / wl;
      const along = _v.x * ax + _v.z * az;
      const bx = _v.x - ax * along, bz = _v.z - az * along, by = _v.y;
      const flat = Math.abs(by) / Math.max(1e-3, Math.hypot(bx, by, bz));
      // Se volcó de canto a plano: cae de lleno contra el suelo.
      if (s.tumbleFlat < 0.55 && flat > 0.85 && sv > 1.5) {
        const strength = clamp(0.2 + sv / 12, 0.2, 0.7);
        s.shake = Math.max(s.shake, 0.3 + 0.4 * strength);
        hit(s, events, strength);
      }
      s.tumbleFlat = flat;
      const roll = 0.25 + 1.75 * (1 - flat) ** 1.5;
      wx *= roll;
      wz *= roll;
    }
    const k = 1 - Math.exp(-dt * 1.8);
    s.tw.x += (wx - s.tw.x) * k;
    s.tw.y += (0 - s.tw.y) * k;
    s.tw.z += (wz - s.tw.z) * k;
    // Cabeceo: empujones chicos y al azar, más fuertes cuanto más rápido.
    const jolt = Math.min(1, sv / 5) * 9 * Math.sqrt(dt);
    s.tw.x += (Math.random() - 0.5) * jolt;
    s.tw.y += (Math.random() - 0.5) * jolt * 1.6;
    s.tw.z += (Math.random() - 0.5) * jolt;
  }
  const w = Math.hypot(s.tw.x, s.tw.y, s.tw.z);
  if (w > 1e-5) {
    _v.set(s.tw.x / w, s.tw.y / w, s.tw.z / w);
    _q2.setFromAxisAngle(_v, w * dt);
    _q.set(s.tq.x, s.tq.y, s.tq.z, s.tq.w).premultiply(_q2).normalize();
    s.tq = { x: _q.x, y: _q.y, z: _q.z, w: _q.w };
  }

  // Saltitos.
  s.hopV -= G * dt;
  s.hop += s.hopV * dt;
  if (s.hop <= 0) {
    if (s.hopV < -2.2 || s.hitDue > 0) {
      // A fondo desde unos 5 m.
      const strength = Math.max(s.hitDue, s.hopV < -2.2 ? clamp(-s.hopV / 10, 0.2, 1) : 0);
      s.shake = Math.max(s.shake, 0.4 + 0.5 * strength);
      hit(s, events, strength);
      s.hitDue = 0;
    }
    s.hop = 0;
    // De muy alto no rebota como una pelota: el golpe se lo come.
    s.hopV = s.hopV < -1.5 ? Math.min(-s.hopV * 0.25, 2.4) : 0;
  }

  let nx = s.pos.x + s.slide.x * dt;
  let nz = s.pos.z + s.slide.z * dt;
  const [cx, cz] = collide(s, ph, nx, nz);
  if (Math.hypot(cx - nx, cz - nz) > 1e-3) {
    // Se dio contra una roca o un árbol: rebota, frena y se tuerce.
    hit(s, events, clamp(0.35 + sv / 7, 0, 1), true);
    s.slide.x *= -0.3;
    s.slide.z *= -0.3;
    s.tw.y += (Math.random() - 0.5) * 4;
    s.shake = 1;
  }
  // Rodando por el borde de un barranco: el suelo se va y el cuerpo sigue en el aire.
  const y1 = heightAt(cx, cz);
  if (s.pos.y - y1 > EDGE_DROP) s.hop += s.pos.y - y1;
  s.pos.x = cx;
  s.pos.z = cz;
  s.pos.y = y1;
  // Frenó en algo más plano y está en el suelo: queda tirado. La vista
  // queda donde estaba y de ahí se acomoda (settle).
  // Trabado contra algo (casi quieto un rato aunque sea empinado): también.
  s.tumbleStill = sv < 0.5 && !air ? s.tumbleStill + dt : 0;
  if (!air && s.hopV <= 0 && ((sv < 0.8 && g.deg < P.slideDeg) || s.tumbleStill > 1.2)) {
    s.tumbleStill = 0;
    s.tumble = 0;
    s.slide.x = s.slide.z = 0;
    s.tw = { x: 0, y: 0, z: 0 };
    s.lying = 1;
    // Al levantarse mira hacia donde quedó mirando (de costado al suelo, la caída).
    _q.set(s.tq.x, s.tq.y, s.tq.z, s.tq.w);
    _v.set(0, 0, -1).applyQuaternion(_q);
    if (Math.hypot(_v.x, _v.z) > 0.2) s.lookYaw = Math.atan2(-_v.x, -_v.z);
    else s.lookYaw = Math.atan2(g.downX, g.downZ) + Math.PI;
    s.pitch = 0.15;
  }
}

/**
 * Deja de rodar para agarrarse: la mirada pasa a ser hacia donde quedó
 * mirando el cuerpo (solo se endereza la cabeza, no salta la vista).
 */
function arrest(s: PlayerState): void {
  _q.set(s.tq.x, s.tq.y, s.tq.z, s.tq.w);
  _v.set(0, 0, -1).applyQuaternion(_q);
  if (Math.hypot(_v.x, _v.z) > 0.05) s.lookYaw = Math.atan2(-_v.x, -_v.z);
  s.pitch = clamp(Math.asin(clamp(_v.y, -1, 1)), -1.3, 1.3);
  s.tumble = 0;
  s.lying = 0;
  s.hop = 0;
  s.hitDue = 0;
  s.tw = { x: 0, y: 0, z: 0 };
  s.tumbleStill = 0;
}

/** Tirado: el cuerpo se acomoda de espaldas, mirando el cielo, algo de costado. */
function settle(s: PlayerState, dt: number): void {
  _q.setFromEuler(_e.set(1.2, s.lookYaw, 0.3, 'YXZ'));
  _q2.set(s.tq.x, s.tq.y, s.tq.z, s.tq.w).slerp(_q, 1 - Math.exp(-dt * 2.2));
  s.tq = { x: _q2.x, y: _q2.y, z: _q2.z, w: _q2.w };
  s.hop = 0;
}
/** No atravesar la piedra ni los frenos. */
export function collide(s: PlayerState, ph: Physics, nx: number, nz: number): [number, number] {
  // (Apagada: todavía no cayó del cielo.)
  if (ph.rock.isEnabled()) {
    const t = ph.rock.translation();
    [nx, nz] = pushOut(nx, nz, t.x, t.z, 1.15);
  }
  for (const b of BLOCKERS) [nx, nz] = pushOut(nx, nz, b.x, b.z, b.r);
  for (const f of FALLEN) [nx, nz] = pushOut(nx, nz, f.x, f.z, f.r + 0.35);
  for (const b of PROP_BLOCKERS) {
    if (Math.abs(b.x - nx) > b.r + 1 || Math.abs(b.z - nz) > b.r + 1) continue;
    [nx, nz] = pushOut(nx, nz, b.x, b.z, b.r + 0.35);
  }
  [nx, nz] = outOfRocks(nx, nz, 0.35);
  for (const o of terrain().obstacles) {
    if (Math.abs(o.x - nx) > 6 || Math.abs(o.z - nz) > 6) continue;
    if (o.kind === 'boulder' || o.kind === 'relic') [nx, nz] = pushOut(nx, nz, o.x, o.z, o.size + 0.35);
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

function orClicks(a: [boolean, boolean], b: [boolean, boolean]): [boolean, boolean] {
  return [a[0] || b[0], a[1] || b[1]];
}
