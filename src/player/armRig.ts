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
}

interface Arm {
  side: number; // -1 izquierda, 1 derecha (anatómico)
  upper: THREE.Bone;
  lower: THREE.Bone;
  hand: THREE.Bone;
  index1: THREE.Bone;
  middle1: THREE.Bone;
  pinky1: THREE.Bone;
  fingers: THREE.Bone[][]; // [índice, medio, anular, meñique] × [01, 02, 03, punta]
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

  setTint(r: number, g: number, b: number): void {
    for (const m of this.materials) m.color.setRGB(r, g, b);
  }

  /** `targets[0]` es la mano izquierda, `targets[1]` la derecha. */
  solve(targets: HandTarget[]): void {
    for (const [b, q] of this.rest) b.quaternion.copy(q);
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) this.solveArm(this.arms[i], targets[i]);
  }

  private solveArm(arm: Arm, t: HandTarget): void {
    _fd.copy(t.fingers).normalize();
    _nd.copy(t.facing).normalize();
    // Ortogonalizar: la palma mira perpendicular a los dedos.
    _nd.addScaledVector(_fd, -_nd.dot(_fd)).normalize();

    // Muñeca: detrás del centro de la palma.
    _t.copy(t.palm).addScaledVector(_fd, -WRIST_TO_PALM).addScaledVector(_nd, -PALM_THICKNESS);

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
    _x.crossVectors(_fd, _nd).normalize(); // a través de la mano
    for (const chain of arm.fingers) {
      let bend = 0;
      for (let k = 0; k < chain.length - 1; k++) {
        const cur = pos(chain[k + 1], new THREE.Vector3()).sub(pos(chain[k], _a));
        if (cur.lengthSq() < 1e-12) continue;
        cur.normalize();
        const lat = THREE.MathUtils.clamp(cur.dot(_x), -0.5, 0.5);
        bend += t.curl * (k === 0 ? 0.6 : 1);
        const want = _fd.clone().multiplyScalar(Math.cos(bend)).addScaledVector(_nd, Math.sin(bend));
        want.multiplyScalar(Math.sqrt(1 - lat * lat)).addScaledVector(_x, lat);
        aim(chain[k], cur, want);
      }
    }
  }
}
