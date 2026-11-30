// La sombra del personaje. El cuerpo no se ve (solo los brazos, en primera
// persona), pero proyecta sombra: un cuerpo articulado de proporciones
// humanas, invisible, que sigue la pose.
//
// - Rodillas y codos por cinemática inversa de dos huesos.
// - Nada va directo a su lugar: manos, cadera y torso siguen a su objetivo
//   con resortes amortiguados, así el movimiento tiene peso y arrastre.
// - Caminando: un pie apoyado queda fijo en el suelo (sigue el terreno) y el
//   otro se levanta y avanza; la cadera se balancea; los brazos van al revés
//   que las piernas.
// - Empujando: el cuerpo inclinado contra la piedra, los pies atrás
//   clavándose paso a paso, los brazos a donde las manos están agarradas.
// - La cabeza mira a donde mira el jugador; cansado, se encorva.

import * as THREE from 'three';
import { heightAt } from '../world/terrain.ts';
import type { PlayerState } from './state.ts';

// No escribe color ni profundidad: invisible en la imagen, pero el pase de
// sombras lo dibuja igual.
const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

function part(geo: THREE.BufferGeometry): THREE.Mesh {
  const m = new THREE.Mesh(geo, ghost);
  m.castShadow = true;
  m.receiveShadow = false;
  m.frustumCulled = false; // invisible igual; que siempre llegue al pase de sombras
  return m;
}

/** Une geometrías en una sola, solo con posiciones. */
function mergeAll(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of flat) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3);
  let o = 0;
  for (const g of flat) {
    pos.set(g.getAttribute('position').array as Float32Array, o);
    o += g.getAttribute('position').count * 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return out;
}

/** Un hueso de `len` m (punta a punta) de su origen hacia +Y: radio r0 abajo, r1 arriba. */
function bone(r0: number, r1: number, len: number): THREE.Mesh {
  const mid = Math.max(0.001, len - r0 - r1);
  const body = new THREE.CylinderGeometry(r1, r0, mid, 10, 1);
  body.translate(0, r0 + mid / 2, 0);
  const a = new THREE.SphereGeometry(r0, 10, 6);
  a.translate(0, r0, 0);
  const b = new THREE.SphereGeometry(r1, 10, 6);
  b.translate(0, len - r1, 0);
  return part(mergeAll([body, a, b]));
}

/** Un volumen: elipsoide de semiejes (x, y, z). */
function blob(x: number, y: number, z: number): THREE.Mesh {
  const g = new THREE.SphereGeometry(1, 14, 10);
  g.scale(x, y, z);
  return part(g);
}

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const _d = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();

/** Orienta un hueso (de su origen hacia +Y) para que vaya de `a` a `b`. */
function lay(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  m.position.copy(a);
  _d.subVectors(b, a);
  if (_d.lengthSq() < 1e-8) return;
  m.quaternion.setFromUnitVectors(UP, _d.normalize());
}

/**
 * Dos huesos de largo l1 y l2 desde `a` hacia `target`, con la articulación
 * del medio hacia `pole`. Deja la articulación en `mid` y la punta en `end`.
 */
function twoBone(a: THREE.Vector3, target: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3): void {
  _u.subVectors(target, a);
  const d = THREE.MathUtils.clamp(_u.length(), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
  _u.normalize();
  _v.copy(pole).addScaledVector(_u, -pole.dot(_u));
  if (_v.lengthSq() < 1e-8) _v.set(0, 1, 0).addScaledVector(_u, -_u.y);
  _v.normalize();
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  mid.copy(a).addScaledVector(_u, l1 * cosA).addScaledVector(_v, l1 * sinA);
  end.copy(a).addScaledVector(_u, d);
}

// Medidas (m), de una persona de ~1,78.
const THIGH = 0.44;
const SHIN = 0.43;
const UPPER = 0.29;
const FORE = 0.27;
const SPINE = 0.5; // de la cadera a la base del cuello
const HIP_W = 0.1; // media distancia entre caderas
const SHOULDER_W = 0.19;

interface Foot {
  at: THREE.Vector3; // dónde está (apoyado, queda quieto)
  from: THREE.Vector3; // de dónde salió el paso
  to: THREE.Vector3; // a dónde va
  lift: number; // 0..1 durante el paso
  planted: boolean;
}

/** Un resorte amortiguado en 3D: sigue a su objetivo con inercia. */
class Spring {
  readonly x = new THREE.Vector3();
  private v = new THREE.Vector3();
  private ready = false;
  /** `hz`: qué tan rápido responde; `zeta` < 1 rebota un poco. */
  step(target: THREE.Vector3, dt: number, hz: number, zeta: number): THREE.Vector3 {
    if (!this.ready || dt <= 0) {
      if (!this.ready) this.x.copy(target);
      this.ready = true;
      return this.x;
    }
    const w = 2 * Math.PI * hz;
    const h = Math.min(dt, 1 / 30);
    for (let t = 0; t < dt - 1e-6; t += h) {
      const st = Math.min(h, dt - t);
      // a = w² (objetivo − x) − 2 ζ w v
      _a.subVectors(target, this.x).multiplyScalar(w * w).addScaledVector(this.v, -2 * zeta * w);
      this.v.addScaledVector(_a, st);
      this.x.addScaledVector(this.v, st);
    }
    return this.x;
  }
}
const _a = new THREE.Vector3();

/** Gira `v` alrededor de `axis` (unitario) `ang` rad. */
function turn(v: THREE.Vector3, axis: THREE.Vector3, ang: number): THREE.Vector3 {
  return v.applyAxisAngle(axis, ang);
}

export class ShadowBody {
  readonly group = new THREE.Group();
  private pelvis = blob(0.17, 0.11, 0.11);
  private belly = blob(0.15, 0.14, 0.11);
  private chest = blob(0.19, 0.16, 0.12);
  private neck = bone(0.055, 0.05, 0.12);
  private head = blob(0.085, 0.115, 0.1);
  private thighs = [bone(0.065, 0.085, THIGH), bone(0.065, 0.085, THIGH)];
  private shins = [bone(0.045, 0.06, SHIN), bone(0.045, 0.06, SHIN)];
  private feet = [blob(0.05, 0.04, 0.13), blob(0.05, 0.04, 0.13)];
  private uppers = [bone(0.045, 0.055, UPPER), bone(0.045, 0.055, UPPER)];
  private fores = [bone(0.035, 0.042, FORE), bone(0.035, 0.042, FORE)];
  private palms = [blob(0.045, 0.02, 0.09), blob(0.045, 0.02, 0.09)];

  private lean = 0;
  private hunch = 0;
  private clock = 0;
  private hipSpring = new Spring();
  private handSprings = [new Spring(), new Spring()];
  private elbowSprings = [new Spring(), new Spring()];
  private chestTwist = 0;
  private speed = 0; // m/s del cuerpo, suavizada
  private lastPos: { x: number; y: number; z: number } | null = null;
  private stepped = 0; // último medio paso dado (stepPhase / π)
  private foot: Foot[] = [0, 1].map(() => ({
    at: new THREE.Vector3(),
    from: new THREE.Vector3(),
    to: new THREE.Vector3(),
    lift: 1,
    planted: true,
  }));
  private placed = false;

  constructor() {
    for (const m of [
      this.pelvis, this.belly, this.chest, this.neck, this.head,
      ...this.thighs, ...this.shins, ...this.feet, ...this.uppers, ...this.fores, ...this.palms,
    ])
      this.group.add(m);
  }

  /**
   * `cam`: la cámara (los ojos). `rock`: la piedra visible, para llevar los
   * brazos a donde las manos están agarradas.
   */
  update(s: PlayerState, cam: THREE.Camera, rock: THREE.Object3D, dt: number): void {
    this.clock += dt;
    const t = this.clock;
    const contact = s.phase === 'contact' || s.phase === 'engaging';
    const walking = s.phase === 'walking';
    const yaw = contact ? s.bodyYaw : s.lookYaw;
    const F = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)); // adelante
    const R = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)); // derecha
    const k = 1 - Math.exp(-dt * 4);
    const ph = s.stepPhase; // avanza π por paso
    // ¿Se está moviendo? (caminando con velocidad, o empujando y avanzando)
    if (this.lastPos && dt > 0) {
      const v = Math.hypot(s.pos.x - this.lastPos.x, s.pos.z - this.lastPos.z) / dt;
      this.speed += (Math.min(v, 6) - this.speed) * (1 - Math.exp(-dt * 6));
    }
    this.lastPos = { ...s.pos };
    const gait = walking ? THREE.MathUtils.clamp(this.speed / 0.8, 0, 1) : s.pushing ? THREE.MathUtils.clamp(this.speed / 0.1, 0, 1) : 0;
    const run = s.running;

    // Postura: inclinado contra la piedra (más con la fuerza), erguido
    // caminando, un poco más al correr; cansado, encorvado.
    const wantLean = contact ? 0.5 + 0.25 * Math.min(1, s.strain) : 0.05 + 0.2 * run;
    this.lean += (wantLean - this.lean) * k;
    this.hunch += (Math.min(1, s.fatigue * 1.2) * 0.35 + (contact ? 0.1 : 0) - this.hunch) * k;

    // Ojos: la cabeza va ahí. La base del cuello, abajo y atrás; la cabeza un
    // poco adelantada (postura natural, más cansado).
    const eye = cam.position;
    const neckBase = new THREE.Vector3().copy(eye).addScaledVector(UP, -0.19).addScaledVector(F, -0.11 - 0.05 * this.hunch);
    const spineDir = new THREE.Vector3().copy(UP).multiplyScalar(Math.cos(this.lean)).addScaledVector(F, Math.sin(this.lean));

    // Cadera: debajo de la columna. Caminando sube y baja (más baja con los
    // dos pies apoyados), va hacia el pie de apoyo y se adelanta al empujar en
    // cada paso; quieto, el peso pasa de un pie al otro despacio.
    const hipTarget = new THREE.Vector3().copy(neckBase).addScaledVector(spineDir, -SPINE);
    const bob = gait * (0.02 + 0.03 * run) * (Math.abs(Math.sin(ph)) - 0.6);
    const shift = gait ? Math.sin(ph) * 0.035 : Math.sin(t * 0.35) * 0.025;
    const drive = contact && s.pushing ? Math.max(0, Math.sin(ph)) * 0.04 : 0;
    hipTarget.addScaledVector(UP, bob - 0.02).addScaledVector(R, shift).addScaledVector(F, drive);
    const hipC = this.hipSpring.step(hipTarget, dt, 2.2, 0.55).clone();

    // Giros: la pelvis gira con la pierna que avanza; el pecho, al revés
    // (caminando) o hacia la mano que empuja (empujando).
    const pelvisYaw = gait * Math.sin(ph) * (0.09 + 0.08 * run);
    let chestYaw = -pelvisYaw * 0.8;
    if (contact) chestYaw = ((s.forceR - s.forceL) / Math.max(1, s.forceL + s.forceR + 2000)) * 0.25;
    this.chestTwist += (chestYaw - this.chestTwist) * (1 - Math.exp(-dt * 6));
    const pelvisRoll = gait * Math.sin(ph) * 0.05; // cae del lado que no apoya
    const Rp = turn(R.clone(), UP, pelvisYaw);
    const Rc = turn(R.clone(), UP, this.chestTwist);

    // Tronco: pelvis, vientre y pecho, con la columna curvada. El pecho respira.
    const chestC = new THREE.Vector3().copy(neckBase).addScaledVector(spineDir, -0.14).addScaledVector(F, 0.03 * this.hunch);
    const bellyC = new THREE.Vector3().lerpVectors(hipC, chestC, 0.55).addScaledVector(F, -0.015);
    const breathe = 1 + 0.03 * Math.sin(t * Math.PI * 2 * (0.25 + s.fatigue * 0.5));
    const qLean = new THREE.Quaternion().setFromAxisAngle(X, -this.lean);
    const pose = (yawOff: number, roll: number) =>
      new THREE.Quaternion().setFromAxisAngle(UP, yaw + yawOff).multiply(qLean).multiply(new THREE.Quaternion().setFromAxisAngle(Z, roll));
    this.pelvis.position.copy(hipC);
    this.pelvis.quaternion.copy(pose(pelvisYaw, pelvisRoll));
    this.belly.position.copy(bellyC);
    this.belly.quaternion.copy(pose((pelvisYaw + this.chestTwist) / 2, pelvisRoll / 2));
    this.chest.position.copy(chestC);
    this.chest.quaternion.copy(pose(this.chestTwist, -pelvisRoll * 0.5));
    this.chest.scale.set(breathe, 1, breathe);

    // Cuello y cabeza: la cabeza mira a donde mira el jugador; cansada, cae.
    const look = new THREE.Vector3(
      -Math.sin(s.lookYaw) * Math.cos(s.pitch),
      Math.sin(s.pitch) - 0.25 * this.hunch,
      -Math.cos(s.lookYaw) * Math.cos(s.pitch),
    ).normalize();
    const headC = new THREE.Vector3().copy(eye).addScaledVector(look, -0.07).addScaledVector(UP, 0.02);
    lay(this.neck, neckBase, headC);
    this.head.position.copy(headC);
    this.head.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), look.clone().negate(), UP));

    // Pies: empujando, atrás de la cadera (el cuerpo inclinado los clava).
    const back = contact ? 0.4 + 0.3 * this.lean : 0.03;
    const stride = contact ? 0.32 : 0.6 + 0.45 * run;
    if (!this.placed) {
      for (let i = 0; i < 2; i++) this.home(this.foot[i].at, hipC, F, R, i, back, 0);
      this.stepped = Math.floor(ph / Math.PI);
      this.placed = true;
    }
    const half = Math.floor(ph / Math.PI);
    if (half !== this.stepped) {
      const i = ((half % 2) + 2) % 2;
      const f = this.foot[i];
      f.from.copy(f.at);
      this.home(f.to, hipC, F, R, i, back, stride * 0.5);
      f.lift = 0;
      f.planted = false;
      this.stepped = half;
    }
    const want = new THREE.Vector3();
    for (let i = 0; i < 2; i++) {
      const f = this.foot[i];
      this.home(want, hipC, F, R, i, back, 0);
      if (f.planted && f.at.distanceTo(want) > stride + 0.25 && this.foot[1 - i].planted) {
        f.from.copy(f.at);
        f.to.copy(want);
        f.lift = 0;
        f.planted = false;
      }
      if (!f.planted) {
        f.lift = Math.min(1, f.lift + dt * (3 + 2.5 * run));
        const e = f.lift * f.lift * (3 - 2 * f.lift);
        f.at.lerpVectors(f.from, f.to, e);
        f.at.y = heightAt(f.at.x, f.at.z) + Math.sin(Math.PI * f.lift) * (0.09 + 0.08 * run);
        if (f.lift >= 1) f.planted = true;
      } else {
        f.at.y = heightAt(f.at.x, f.at.z);
      }
    }

    // Piernas: rodilla hacia adelante (y un poco afuera); nunca trabada.
    const mid = new THREE.Vector3(), end = new THREE.Vector3();
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const hip = new THREE.Vector3().copy(hipC).addScaledVector(Rp, side * HIP_W).addScaledVector(UP, side * pelvisRoll * HIP_W);
      const ankle = new THREE.Vector3().copy(this.foot[i].at).addScaledVector(UP, 0.075);
      // Que llegue con la rodilla apenas doblada aunque el pie esté justo debajo.
      const reach = Math.min(hip.distanceTo(ankle), (THIGH + SHIN) * 0.993);
      const legDir = new THREE.Vector3().subVectors(ankle, hip).normalize();
      ankle.copy(hip).addScaledVector(legDir, reach);
      twoBone(hip, ankle, THIGH, SHIN, new THREE.Vector3().copy(F).addScaledVector(R, side * 0.2), mid, end);
      lay(this.thighs[i], hip, mid);
      lay(this.shins[i], mid, end);
      // Pie: apoyado, plano; despegando, talón arriba; en el aire, punta baja.
      const ft = this.feet[i];
      const lift = this.foot[i].planted ? 0 : this.foot[i].lift;
      const toe = lift < 0.3 ? 0.5 * (lift / 0.3) : -0.35 * Math.sin(Math.PI * lift);
      ft.position.copy(this.foot[i].at).addScaledVector(F, 0.06).addScaledVector(UP, 0.035);
      ft.quaternion.setFromAxisAngle(UP, yaw + side * 0.12).multiply(new THREE.Quaternion().setFromAxisAngle(X, toe));
    }

    // Brazos.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      // Hombros: con el pecho; caídos y relajados, hacia adelante si cansado.
      const shoulder = new THREE.Vector3()
        .copy(neckBase)
        .addScaledVector(Rc, side * SHOULDER_W)
        .addScaledVector(spineDir, -0.05)
        .addScaledVector(F, 0.02 * this.hunch);
      const g = s.grips[i];
      const target = new THREE.Vector3();
      let hz = 4, zeta = 0.6;
      const elbowPole = new THREE.Vector3();
      if (contact && (g.planted || Number.isFinite(g.from.x))) {
        // Empujando: la mano donde está agarrada (o viajando a su nuevo apoyo).
        if (g.planted) target.set(g.local.x, g.local.y, g.local.z).applyMatrix4(rock.matrixWorld);
        else target.set(g.from.x, g.from.y, g.from.z).lerp(_v.set(g.home.x, g.home.y, g.home.z), g.move);
        hz = g.planted ? 12 : 6;
        zeta = 0.8;
        // El hombro se adelanta hacia la mano que se estira.
        const pull = Math.max(0, shoulder.distanceTo(target) - (UPPER + FORE) * 0.8);
        shoulder.addScaledVector(_d.subVectors(target, shoulder).normalize(), Math.min(0.07, pull));
        elbowPole.copy(R).multiplyScalar(side * 0.75).addScaledVector(UP, -0.6).addScaledVector(F, -0.15);
      } else {
        // Caminando: péndulo desde el hombro, al revés que la pierna del mismo
        // lado; el codo algo doblado y el antebrazo llega un poco después.
        // Corriendo, codos a 90°.
        const swingAmp = gait * (0.28 + 0.35 * run);
        const swing = -Math.sin(ph) * side * swingAmp;
        const upper = new THREE.Vector3(0, -1, 0);
        turn(upper, Rc, -swing); // adelante/atrás
        turn(upper, F, -side * 0.1); // un poco separado del cuerpo
        const elbowAt = new THREE.Vector3().copy(shoulder).addScaledVector(upper, UPPER);
        const bend = 0.25 + 0.25 * Math.max(0, -swing) + 1.2 * run + 0.15 * this.hunch;
        const fore = turn(upper.clone(), Rc, -bend);
        target.copy(elbowAt).addScaledVector(fore, FORE);
        hz = 2.4;
        zeta = 0.45;
        elbowPole.copy(F).multiplyScalar(-1).addScaledVector(R, side * 0.25);
      }
      const hand = this.handSprings[i].step(target, dt, hz, zeta);
      const pole = this.elbowSprings[i].step(elbowPole, dt, 3, 0.8);
      twoBone(shoulder, hand, UPPER, FORE, pole, mid, end);
      lay(this.uppers[i], shoulder, mid);
      lay(this.fores[i], mid, end);
      // Mano: sigue al antebrazo, la palma hacia el cuerpo (o hacia la piedra).
      const palm = this.palms[i];
      _d.subVectors(end, mid).normalize();
      palm.position.copy(end).addScaledVector(_d, 0.06);
      palm.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), _d, contact ? F : R.clone().multiplyScalar(-side)));
    }
  }

  /** Dónde va el pie `i`: atrás de la cadera `back` m y adelante `ahead` m. */
  private home(out: THREE.Vector3, hipC: THREE.Vector3, F: THREE.Vector3, R: THREE.Vector3, i: number, back: number, ahead: number): THREE.Vector3 {
    const side = i === 0 ? -1 : 1;
    out.copy(hipC).addScaledVector(R, side * (HIP_W + 0.02)).addScaledVector(F, ahead - back);
    out.y = heightAt(out.x, out.z);
    return out;
  }
}
