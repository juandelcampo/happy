// La sombra del personaje. El cuerpo no se ve (solo los brazos, en primera
// persona), pero proyecta sombra: un maniquí con esqueleto y animaciones
// capturadas (Universal Animation Library de Quaternius, CC0), invisible.
//
// La animación pone el movimiento; el juego corrige encima lo que ella no
// sabe:
// - Qué animación y a qué velocidad: quieto, caminar, trotar, correr o
//   empujar, mezcladas según el estado y la velocidad real.
// - Empujando, los brazos van a donde la física tiene agarradas las manos
//   (cinemática inversa, conservando el codo de la animación).
// - Los pies pisan el terreno real: en pendiente la pierna se dobla en vez
//   de flotar o meterse en el suelo.
//
// El modelo lo prepara tools/character-model.mjs.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { heightAt } from '../world/terrain.ts';
import type { PlayerState } from './state.ts';

// No escribe color ni profundidad: invisible en la imagen, pero el pase de
// sombras lo dibuja igual.
const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/** Altura del personaje (m); el modelo mide 1,83. */
const HEIGHT = 1.78;
const SCALE = HEIGHT / 1.83;
/** Velocidad (m/s) a la que cada animación avanza "de verdad" a escala 1. */
const ANIM_SPEED = { walk: 1.1, jog: 2.6, sprint: 4.2, push: 0.28 };
/** Altura del tobillo sobre el suelo en las animaciones (m, ya escalada). */
const ANKLE = 0.1 * SCALE;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _e = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _o = new THREE.Vector3();
const _dn = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qw = new THREE.Quaternion();
const _qp = new THREE.Quaternion();

/** Gira un hueso en espacio del mundo. */
function rotateWorld(bone: THREE.Object3D, delta: THREE.Quaternion): void {
  bone.getWorldQuaternion(_qw);
  bone.parent!.getWorldQuaternion(_qp).invert();
  bone.quaternion.copy(_qp.multiply(_q.copy(delta).multiply(_qw)));
  bone.updateMatrixWorld(true);
}

/** Gira el hueso para que la dirección `from` pase a ser `to` (mundo). */
function aim(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
  if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
  rotateWorld(bone, new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize()));
}

/**
 * Cinemática inversa de dos huesos (brazo o pierna): lleva la punta `end`
 * hacia `target` conservando hacia dónde se dobla la articulación en la pose
 * actual (la de la animación). `w` mezcla con la pose original.
 */
function reach(root: THREE.Object3D, joint: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, w: number): void {
  if (w <= 0.001) return;
  root.getWorldPosition(_a);
  joint.getWorldPosition(_b);
  end.getWorldPosition(_c);
  const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c);
  // Hacia dónde se dobla ahora: la articulación respecto de la línea raíz–punta.
  _u.subVectors(_c, _a).normalize();
  const pole = new THREE.Vector3().subVectors(_b, _a);
  pole.addScaledVector(_u, -pole.dot(_u));
  if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1);
  // Objetivo, mezclado con la pose de la animación.
  _t.lerpVectors(_c, target, w);
  _u.subVectors(_t, _a);
  const d = THREE.MathUtils.clamp(_u.length(), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
  _u.normalize();
  pole.addScaledVector(_u, -pole.dot(_u)).normalize();
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  _e.copy(_a).addScaledVector(_u, l1 * cosA).addScaledVector(pole, l1 * Math.sqrt(1 - cosA * cosA));
  aim(root, _b.clone().sub(_a), _e.clone().sub(_a));
  joint.getWorldPosition(_b);
  end.getWorldPosition(_c);
  aim(joint, _c.clone().sub(_b), _v.copy(_a).addScaledVector(_u, d).sub(_b));
}

type Clip = 'idle' | 'walk' | 'jog' | 'sprint' | 'push' | 'kneel';
const CLIPS: Record<Clip, string> = {
  idle: 'Idle_Loop',
  walk: 'Walk_Loop',
  jog: 'Jog_Fwd_Loop',
  sprint: 'Sprint_Loop',
  push: 'Push_Loop',
  kneel: 'Crouch_Idle_Loop', // de rodillas contra la piedra, agotado
};

interface Rig {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<Clip, THREE.AnimationAction>;
  bones: Record<string, THREE.Bone>;
}

export class ShadowBody {
  readonly group = new THREE.Group();
  private rig: Rig | null = null;
  private weights: Record<Clip, number> = { idle: 1, walk: 0, jog: 0, sprint: 0, push: 0, kneel: 0 };
  private speed = 0; // m/s del cuerpo, suavizada
  private lastPos: { x: number; z: number } | null = null;
  private hands = [new THREE.Vector3(), new THREE.Vector3()];
  private handsReady = [false, false];
  private grip = 0; // 0..1: cuánto mandan los puntos de agarre sobre los brazos
  private ray = new THREE.Raycaster(undefined, undefined, 0, 0.4);

  /** `load`: cargar el modelo (las pruebas sin navegador se lo pasan con useModel). */
  constructor(load = true) {
    if (!load) return;
    new GLTFLoader()
      .loadAsync(`${import.meta.env.BASE_URL}models/character.glb`)
      .then((gltf) => this.useModel(gltf))
      .catch((e) => console.warn('No se pudo cargar el cuerpo de la sombra.', e));
  }

  /** Arma el cuerpo con el modelo ya cargado. */
  useModel(gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }): void {
    const root = gltf.scene;
    root.scale.setScalar(SCALE);
    const bones: Record<string, THREE.Bone> = {};
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones[o.name] = o as THREE.Bone;
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.material = ghost;
        m.castShadow = true;
        m.receiveShadow = false;
        m.frustumCulled = false; // invisible igual; que siempre llegue al pase de sombras
      }
    });
    const mixer = new THREE.AnimationMixer(root);
    const actions = {} as Record<Clip, THREE.AnimationAction>;
    for (const key of Object.keys(CLIPS) as Clip[]) {
      const clip = gltf.animations.find((c) => c.name === CLIPS[key]);
      if (!clip) throw new Error(`character.glb: falta ${CLIPS[key]}`);
      const a = mixer.clipAction(clip);
      a.play();
      a.setEffectiveWeight(key === 'idle' ? 1 : 0);
      actions[key] = a;
    }
    this.group.add(root);
    this.rig = { root, mixer, actions, bones };
  }

  /**
   * `rock`: la piedra visible, para llevar los brazos a donde las manos
   * están agarradas.
   */
  update(s: PlayerState, _cam: THREE.Camera, rock: THREE.Object3D, dt: number, armsShown = false): void {
    const rig = this.rig;
    if (!rig) return;
    for (const side of ['l', 'r']) rig.bones[`upperarm_${side}`].scale.setScalar(1);
    const contact = s.phase === 'contact' || s.phase === 'engaging';
    const yaw = contact ? s.bodyYaw : s.lookYaw;

    // Velocidad real del cuerpo.
    if (this.lastPos && dt > 0) {
      const v = Math.hypot(s.pos.x - this.lastPos.x, s.pos.z - this.lastPos.z) / dt;
      this.speed += (Math.min(v, 6) - this.speed) * (1 - Math.exp(-dt * 5));
    }
    this.lastPos = { x: s.pos.x, z: s.pos.z };

    // Qué animación: con la piedra, la de empujar (también sosteniendo);
    // caminando, según la velocidad; si no, quieto.
    const want: Record<Clip, number> = { idle: 0, walk: 0, jog: 0, sprint: 0, push: 0, kneel: 0 };
    if (contact) {
      want.push = 1 - s.kneel;
      want.kneel = s.kneel;
    }
    else if (s.phase === 'walking' && this.speed > 0.15) {
      if (this.speed < ANIM_SPEED.walk * 1.6) want.walk = 1;
      else if (this.speed < (ANIM_SPEED.jog + ANIM_SPEED.sprint) / 2) want.jog = 1;
      else want.sprint = 1;
    } else want.idle = 1;
    const k = 1 - Math.exp(-dt * 6);
    for (const key of Object.keys(want) as Clip[]) {
      this.weights[key] += (want[key] - this.weights[key]) * k;
      rig.actions[key].setEffectiveWeight(this.weights[key]);
    }
    // A qué velocidad: la del cuerpo. Empujando, la de la piedra; sosteniendo
    // sin empujar, casi quieta (la pose de hacer fuerza).
    const sp = Math.max(this.speed, 0.05);
    rig.actions.walk.timeScale = THREE.MathUtils.clamp(sp / ANIM_SPEED.walk, 0.5, 1.8);
    rig.actions.jog.timeScale = THREE.MathUtils.clamp(sp / ANIM_SPEED.jog, 0.6, 1.6);
    rig.actions.sprint.timeScale = THREE.MathUtils.clamp(sp / ANIM_SPEED.sprint, 0.7, 1.5);
    rig.actions.push.timeScale = s.pushing
      ? THREE.MathUtils.clamp(Math.max(0, s.rockSpeedAlong) / ANIM_SPEED.push, 0.25, 1.6)
      : 0.05;
    rig.mixer.update(dt);

    // Lugar y orientación: los pies del jugador (el modelo mira hacia +Z).
    rig.root.position.set(s.pos.x, heightAt(s.pos.x, s.pos.z), s.pos.z);
    rig.root.rotation.set(0, yaw + Math.PI, 0);
    rig.root.updateMatrixWorld(true);
    const B = rig.bones;

    // Pies sobre el terreno real: el cuerpo baja hasta donde pisa el pie más
    // bajo y cada pierna se acomoda a su suelo, conservando lo que el pie
    // está levantado en la animación.
    const animLift = [B.foot_l, B.foot_r].map((f) => f.getWorldPosition(_c).y - rig.root.position.y - ANKLE);
    const ground = [B.foot_l, B.foot_r].map((f) => {
      f.getWorldPosition(_c);
      return heightAt(_c.x, _c.z);
    });
    const drop = Math.min(0, Math.min(ground[0], ground[1]) - rig.root.position.y);
    if (drop < 0) {
      rig.root.position.y += drop;
      rig.root.updateMatrixWorld(true);
    }
    const legs = [
      [B.thigh_l, B.calf_l, B.foot_l],
      [B.thigh_r, B.calf_r, B.foot_r],
    ] as const;
    legs.forEach(([thigh, calf, foot], i) => {
      foot.getWorldPosition(_c);
      const target = new THREE.Vector3(_c.x, ground[i] + ANKLE + Math.max(0, animLift[i]), _c.z);
      reach(thigh, calf, foot, target, 1);
    });

    // Brazos: con la piedra, a donde la física tiene agarradas las manos (o
    // viajando a su nuevo apoyo, un poco separadas).
    this.grip += ((contact ? 1 : 0) - this.grip) * (1 - Math.exp(-dt * 8));
    for (let i = 0; i < 2; i++) {
      const g = s.grips[i];
      const side = i === 0 ? 'l' : 'r';
      let have = false;
      const target = new THREE.Vector3();
      if (contact && g.planted) {
        target.set(g.local.x, g.local.y, g.local.z).applyMatrix4(rock.matrixWorld);
        // El apoyo está sobre el casco de la física, que envuelve a la piedra:
        // llevarlo a la superficie que se ve, más lo que mide la mano.
        const n = _n.set(g.normal.x, g.normal.y, g.normal.z).transformDirection(rock.matrixWorld);
        this.ray.set(_o.copy(target).addScaledVector(n, 0.15), _dn.copy(n).negate());
        const hit = this.ray.intersectObject(rock, false)[0];
        if (hit) target.copy(hit.point);
        target.addScaledVector(n, 0.03);
        have = true;
      } else if (contact && Number.isFinite(g.from.x)) {
        target.set(g.from.x, g.from.y, g.from.z).lerp(new THREE.Vector3(g.home.x, g.home.y, g.home.z), g.move);
        target.y += Math.sin(Math.PI * g.move) * 0.06;
        have = true;
      }
      if (!have) {
        this.handsReady[i] = false;
        continue;
      }
      if (!this.handsReady[i]) B[`hand_${side}`].getWorldPosition(this.hands[i]);
      this.handsReady[i] = true;
      this.hands[i].lerp(target, 1 - Math.exp(-dt * 25));
      reach(B[`upperarm_${side}`], B[`lowerarm_${side}`], B[`hand_${side}`], this.hands[i], this.grip);
    }

    // Con las manos apoyadas, la sombra de los brazos es la de los de primera
    // persona (cae justo donde están las manos): los del cuerpo se encogen
    // hasta el hombro para no hacer una segunda sombra corrida.
    if (armsShown) {
      for (const side of ['l', 'r']) B[`upperarm_${side}`].scale.setScalar(1e-3);
      rig.root.updateMatrixWorld(true);
    }
  }
}
