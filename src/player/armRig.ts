// Brazos con esqueleto ("Rigged Arms" de mrgyarmati, CC BY 4.0).
// No hay animaciones: cada cuadro se parte de la pose de reposo y se
// resuelve todo a mano: el codo con cinemática inversa de dos huesos para
// que la muñeca llegue a donde apoya la palma, la mano orientada contra la
// piedra y los dedos flexionados según el momento.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Hacia dónde tiene que ir cada mano, en coordenadas del mundo. */
export interface HandTarget {
  /** Centro de la palma, sobre la superficie donde apoya. */
  palm: THREE.Vector3;
  /** Hacia dónde apuntan los dedos. */
  fingers: THREE.Vector3;
  /** Hacia dónde mira la palma (hacia la piedra). */
  facing: THREE.Vector3;
  /** Hacia dónde tiende a ir el codo. */
  pole: THREE.Vector3;
  /** Flexión de los dedos respecto del reposo (rad por falange; negativo estira). */
  curl: number;
  /** 0..1: cuánto está apoyada la mano sobre la piedra (los dedos se acuestan en ella). */
  contact: number;
  /** 0..1: cuánta fuerza hace esa mano (nudillos arriba, puntas dobladas). */
  press: number;
  /** Curvatura de la piedra bajo la mano (1/m; > 0 convexa). */
  bend: number;
}

/** Lo que mide la piel: cuánto se despega la palma de la superficie (m). */
export const SKIN = 0.012;
/** Radio de un dedo: el hueso va por el centro, esto por encima de la piedra (m). */
const FINGER_R = 0.009;

interface Arm {
  side: number; // -1 izquierda, 1 derecha (anatómico)
  upper: THREE.Bone;
  lower: THREE.Bone;
  hand: THREE.Bone;
  index1: THREE.Bone;
  middle1: THREE.Bone;
  pinky1: THREE.Bone;
  fingers: THREE.Bone[][]; // [índice, medio, anular, meñique] × [01, 02, 03, punta]
  thumb: THREE.Bone[]; // [01, 02, 03, punta]
}

/** Metros por unidad del modelo: el brazo mide 257 unidades ≈ 29 cm. */
const MODEL_SCALE = 0.00113 * 1.12; // un poco más grandes: en primera persona se ven chicos
/** De la muñeca al centro de la palma, y de la superficie al hueso (m). */
const WRIST_TO_PALM = 0.065;
const PALM_THICKNESS = 0.018;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _t = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _e = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qw = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _f = new THREE.Vector3();
const _x = new THREE.Vector3();
const _n = new THREE.Vector3();
const _fd = new THREE.Vector3();
const _nd = new THREE.Vector3();
const _out = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _end = new THREE.Vector3();
const _d = new THREE.Vector3();

function pos(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  return o.getWorldPosition(out);
}

/** Gira un hueso en espacio del mundo (premultiplica su orientación). */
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

export class ArmRig {
  readonly root = new THREE.Group();
  readonly materials: THREE.MeshStandardMaterial[] = [];
  private arms: Arm[] = [];
  private rest = new Map<THREE.Bone, THREE.Quaternion>();

  static async load(url: string): Promise<ArmRig> {
    const gltf = await new GLTFLoader().loadAsync(url);
    return new ArmRig(gltf.scene);
  }

  private constructor(model: THREE.Object3D) {
    // El modelo mira hacia +Z; la cámara, hacia −Z.
    model.rotation.y = Math.PI;
    model.scale.setScalar(MODEL_SCALE);
    this.root.add(model);

    const bones = new Map<string, THREE.Bone>();
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const b = o as THREE.Bone;
        bones.set(b.name.replace(/_\d+$/, ''), b);
        this.rest.set(b, b.quaternion.clone());
      }
      const mesh = o as THREE.SkinnedMesh;
      if (mesh.isSkinnedMesh) {
        mesh.frustumCulled = false; // los huesos se mueven lejos de la caja original
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        mat.roughness = 0.8;
        mat.metalness = 0;
        this.materials.push(mat);
      }
      // El modelo trae lámpara y cámara de la escena original.
      if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera) o.visible = false;
    });
    const get = (n: string) => {
      const b = bones.get(n);
      if (!b) throw new Error(`ArmRig: falta el hueso ${n}`);
      return b;
    };
    for (const [side, s] of [[-1, 'l'], [1, 'r']] as const) {
      this.arms.push({
        side,
        upper: get(`upperarm_${s}`),
        lower: get(`lowerarm_${s}`),
        hand: get(`hand_${s}`),
        index1: get(`index_01_${s}`),
        middle1: get(`middle_01_${s}`),
        pinky1: get(`pinky_01_${s}`),
        fingers: ['index', 'middle', 'ring', 'pinky'].map((f) => [
          ...[1, 2, 3].map((k) => get(`${f}_0${k}_${s}`)),
          get(`${f}_03_${s}_end`), // solo para saber hacia dónde apunta la última falange
        ]),
        thumb: [...[1, 2, 3].map((k) => get(`thumb_0${k}_${s}`)), get(`thumb_03_${s}_end`)],
      });
    }
  }

  /** Ubica los hombros: el punto medio entre ambos, en coordenadas del padre. */
  placeShoulders(mid: THREE.Vector3): void {
    this.root.position.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    // Punto medio de los hombros en reposo, en el espacio del root.
    const a = this.arms[0].upper.getWorldPosition(new THREE.Vector3());
    const b = this.arms[1].upper.getWorldPosition(new THREE.Vector3());
    const m = a.add(b).multiplyScalar(0.5);
    this.root.worldToLocal(m);
    this.root.position.copy(mid).sub(m);
  }

  /**
   * Cuánto habría que adelantar el cuerpo (y con él los hombros) para que
   * cada brazo quede a `ext` de su largo (1 = estirado del todo) llegando a
   * su mano. Se mueve el cuerpo, no los hombros solos: así el corte del
   * modelo en el hombro queda siempre detrás de la vista.
   */
  leanFor(targets: HandTarget[], ext: number): number {
    this.root.updateMatrixWorld(true);
    const fwd = new THREE.Vector3(0, 0, -1).transformDirection(this.root.parent!.matrixWorld);
    let sum = 0;
    for (let i = 0; i < 2; i++) {
      const arm = this.arms[i];
      const t = targets[i];
      pos(arm.upper, _a);
      pos(arm.lower, _b);
      pos(arm.hand, _c);
      const length = _a.distanceTo(_b) + _b.distanceTo(_c);
      this.wrist(t, _t);
      const d = _a.distanceTo(_t);
      const along = Math.max(0.3, _u.subVectors(_t, _a).dot(fwd) / Math.max(1e-4, d));
      sum += (d - length * ext) / along;
    }
    return sum / 2;
  }

  /** Dónde queda la muñeca para que la palma apoye en el objetivo. */
  private wrist(t: HandTarget, out: THREE.Vector3): THREE.Vector3 {
    _fd.copy(t.fingers).normalize();
    _nd.copy(t.facing).normalize();
    _nd.addScaledVector(_fd, -_nd.dot(_fd)).normalize();
    return out.copy(t.palm).addScaledVector(_fd, -WRIST_TO_PALM).addScaledVector(_nd, -PALM_THICKNESS);
  }

  setTint(r: number, g: number, b: number): void {
    for (const m of this.materials) m.color.setRGB(r, g, b);
  }

  /** Ángulo de cada codo (°, 180 = estirado), para depurar. */
  elbowDeg(): number[] {
    return this.arms.map((arm) => {
      pos(arm.upper, _a);
      pos(arm.lower, _b);
      pos(arm.hand, _c);
      return THREE.MathUtils.radToDeg(_a.sub(_b).angleTo(_c.sub(_b)));
    });
  }

  /** `targets[0]` es la mano izquierda, `targets[1]` la derecha. */
  solve(targets: HandTarget[]): void {
    for (const [b, q] of this.rest) b.quaternion.copy(q);
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) this.solveArm(this.arms[i], targets[i]);
  }

  private solveArm(arm: Arm, t: HandTarget): void {
    // Muñeca: detrás del centro de la palma (deja _fd y _nd ortogonales:
    // la palma mira perpendicular a los dedos).
    this.wrist(t, _t);

    // Codo: cinemática inversa de dos huesos.
    pos(arm.upper, _a);
    pos(arm.lower, _b);
    pos(arm.hand, _c);
    const l1 = _a.distanceTo(_b);
    const l2 = _b.distanceTo(_c);
    _u.subVectors(_t, _a);
    const dist = THREE.MathUtils.clamp(_u.length(), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
    _u.normalize();
    _v.copy(t.pole).addScaledVector(_u, -t.pole.dot(_u));
    if (_v.lengthSq() < 1e-8) _v.set(0, -1, 0).addScaledVector(_u, -_u.y);
    _v.normalize();
    const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    _e.copy(_a).addScaledVector(_u, l1 * cosA).addScaledVector(_v, l1 * sinA);
    aim(arm.upper, _b.clone().sub(_a), _e.clone().sub(_a));
    pos(arm.hand, _c);
    const reach = _a.clone().addScaledVector(_u, dist);
    aim(arm.lower, _c.clone().sub(_e), reach.sub(_e));

    // Mano: base actual (dedos, a través de los nudillos, palma) → deseada.
    pos(arm.hand, _c);
    _f.subVectors(pos(arm.middle1, _a), _c).normalize();
    _x.subVectors(pos(arm.index1, _a), pos(arm.pinky1, _b));
    _x.addScaledVector(_f, -_x.dot(_f)).normalize();
    // Palma anatómica: derecha = través × dedos; la izquierda, al revés.
    _n.crossVectors(_x, _f).multiplyScalar(arm.side).normalize();
    _m1.makeBasis(_f, _n, _u.crossVectors(_f, _n));
    _m2.makeBasis(_fd, _nd, _v.crossVectors(_fd, _nd));
    const delta = new THREE.Quaternion().setFromRotationMatrix(_m2.multiply(_m1.transpose()));
    rotateWorld(arm.hand, delta);

    // Dedos: cada falange apunta a una dirección absoluta (dedos derechos
    // más la flexión pedida, hacia la palma), conservando la apertura
    // lateral del reposo. Así no importa cuán flexionado venía cada dedo.
    // Apoyada, además, cada falange se acuesta sobre la piedra: la superficie
    // se aproxima con el plano de la palma curvado según `bend`.
    _x.crossVectors(_fd, _nd).normalize(); // a través de la mano
    _out.copy(_nd).negate(); // hacia afuera de la piedra
    _p0.copy(t.palm).addScaledVector(_nd, SKIN); // la superficie bajo la palma
    const contact = t.contact;
    // Haciendo fuerza: nudillos arriba y puntas dobladas contra la piedra.
    const knuckle = contact * -0.3 * t.press;
    const tips = contact * (0.12 + 0.3 * t.press);
    for (const chain of arm.fingers) {
      let bend = 0;
      for (let k = 0; k < chain.length - 1; k++) {
        const cur = pos(chain[k + 1], new THREE.Vector3()).sub(pos(chain[k], _a));
        if (cur.lengthSq() < 1e-12) continue;
        const len = cur.length();
        cur.normalize();
        const lat = THREE.MathUtils.clamp(cur.dot(_x), -0.5, 0.5);
        const free = t.curl * (k === 0 ? 0.6 : 1);
        bend += THREE.MathUtils.lerp(free, k === 0 ? knuckle : tips, contact);
        const want = _fd.clone().multiplyScalar(Math.cos(bend)).addScaledVector(_nd, Math.sin(bend));
        want.multiplyScalar(Math.sqrt(1 - lat * lat)).addScaledVector(_x, lat);
        // La primera falange solo se corrige si se mete; las otras, además,
        // bajan hasta tocar (los dedos se apoyan, no quedan al aire).
        this.onStone(_a, want, len, contact, k > 0, t.bend);
        aim(chain[k], cur, want);
      }
    }
    // Pulgar: su dirección de reposo, corregida para no meterse en la piedra.
    for (let k = 0; k < arm.thumb.length - 1; k++) {
      const cur = pos(arm.thumb[k + 1], new THREE.Vector3()).sub(pos(arm.thumb[k], _a));
      if (cur.lengthSq() < 1e-12) continue;
      const len = cur.length();
      cur.normalize();
      const want = cur.clone();
      this.onStone(_a, want, len, contact, k > 0, t.bend);
      aim(arm.thumb[k], cur, want);
    }
  }

  /**
   * Corrige la dirección de una falange que sale de `joint` y mide `len`
   * para que su punta quede a la altura de un dedo sobre la piedra: nunca
   * adentro y, si `drape`, tampoco en el aire.
   */
  private onStone(joint: THREE.Vector3, dir: THREE.Vector3, len: number, contact: number, drape: boolean, bend: number): void {
    if (contact <= 0) return;
    const end = _end.copy(joint).addScaledVector(dir, len);
    const d = _d.subVectors(end, _p0);
    const u = d.dot(_fd), w = d.dot(_x);
    const height = d.dot(_out) + 0.5 * bend * (u * u + w * w);
    const gap = FINGER_R - height;
    if (gap <= 0 && !drape) return;
    end.addScaledVector(_out, gap * contact);
    dir.subVectors(end, joint).normalize();
  }
}
