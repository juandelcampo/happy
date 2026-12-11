// Brazos con esqueleto ("Rigged Arms" de mrgyarmati, CC BY 4.0).
// No hay animaciones: cada cuadro se parte de la pose de reposo y se
// resuelve todo a mano: el codo con cinemática inversa de dos huesos para
// que la muñeca llegue a donde apoya la palma, la mano orientada contra la
// piedra y los dedos flexionados según el momento.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HAIR_TILE_MM, SKIN_TILE_MM, hairTexture, skinTexture } from './skinTexture.ts';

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
  /** 0..1: cuánto se la cuida de meterse en la piedra aunque no esté apoyada (cambiando de apoyo). */
  guard?: number;
  /** 0..1: cuánta fuerza hace esa mano (nudillos arriba, puntas dobladas). */
  press: number;
  /** Curvatura de la piedra bajo la mano (1/m; > 0 convexa). */
  bend: number;
  /**
   * 0..1: cómo empuja. 0, con las yemas (dedos algo doblados, nudillos
   * arriba); 1, con la palma abierta (dedos estirados, separados y planos).
   */
  flat: number;
  /** 0..1 por dedo (índice, medio, anular, meñique): cuánto se despega de la piedra. */
  lift: number[];
  /** 0..1: el puño cerrado (los cuatro dedos enteros y el pulgar encima). */
  fist?: number;
}

/** El puño: cuánto se dobla cada falange (rad, de la base a la punta). */
const FIST = [1.45, 1.65, 1.05];

/** Lo que mide la piel: cuánto se despega la palma de la superficie (m). */
export const SKIN = 0.012;
/**
 * Radio de cada falange de los dedos, de la base a la punta: el hueso va por
 * el centro, esto queda por encima de la piedra (m). Medido sobre el modelo
 * (test/handsOnRock.test.ts lo controla): la base es bastante más gruesa
 * que la punta.
 */
const FINGER_R = [0.022, 0.018, 0.011];
/** El pulgar es más grueso: lo que tiene que quedar por encima de la piedra (m). */
const THUMB_R = 0.016;
/** Lo más que se aparta cada falange del pulgar de su pose natural (rad). */
const THUMB_MAX = (35 * Math.PI) / 180;
/** Cuánto se achica el pulgar desde la segunda falange (ver el constructor). */
const THUMB_SHORT = 0.82;

/**
 * Un pedazo de la piedra alrededor de una mano: los triángulos a menos de
 * `PATCH_R` de la palma, en coordenadas de la piedra. La piedra tiene miles
 * de triángulos y la mano se mide contra ella cientos de veces por cuadro;
 * contra este pedazo, alcanza con unos pocos por rayo. Se rearma solo cuando
 * la mano se corre sobre la piedra (apoyada, queda quieta en ella).
 *
 * Todos los rayos de una mano van en la misma dirección (hacia adentro de la
 * piedra, contra la palma): `aim` reparte los triángulos en una grilla de
 * celdas de `CELL` sobre el plano perpendicular a ella, y cada rayo prueba
 * solo los de su celda.
 */
const PATCH_R = 0.3;
const CELL = 0.01;
const PAD = 0.004;
/** Los triángulos de una malla, sueltos: 9 números cada uno (se arma una vez). */
const TRIANGLES = new WeakMap<THREE.BufferGeometry, Float32Array | Float64Array>();
function triangles(g: THREE.BufferGeometry): Float32Array | Float64Array {
  let out = TRIANGLES.get(g);
  if (out) return out;
  const pos = g.getAttribute('position'), index = g.getIndex();
  const n = index ? index.count : pos.count;
  out = pos.array instanceof Float32Array ? new Float32Array(n * 3) : new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = index ? index.getX(i) : i;
    out[i * 3] = pos.getX(v);
    out[i * 3 + 1] = pos.getY(v);
    out[i * 3 + 2] = pos.getZ(v);
  }
  TRIANGLES.set(g, out);
  return out;
}

class StonePatch {
  /** Vértices de los triángulos del pedazo, de a 9 (coordenadas de la piedra). */
  private tri = new Float32Array(0);
  private count = 0;
  private center = new THREE.Vector3(Infinity, 0, 0);
  private geometry: THREE.BufferGeometry | null = null;
  private inv = new THREE.Matrix4();
  private ray = new THREE.Ray();
  private va = new THREE.Vector3();
  private vb = new THREE.Vector3();
  private vc = new THREE.Vector3();
  private hit = new THREE.Vector3();
  private best = new THREE.Vector3();
  private mesh: THREE.Mesh | null = null;
  /** La grilla: dirección de los rayos y base del plano (coordenadas de la piedra). */
  private dir = new THREE.Vector3();
  private e1 = new THREE.Vector3();
  private e2 = new THREE.Vector3();
  /** Los triángulos de la celda (a, b) están en `items`, de start[c] a start[c + 1], con c = (a − a0) × nb + b − b0. */
  private start = new Int32Array(0);
  private items = new Int32Array(0);
  private spans = new Int32Array(0);
  private a0 = 0;
  private b0 = 0;
  private na = 0;
  private nb = 0;
  private gridOk = false;
  private tmpDir = new THREE.Vector3();

  /** Prepara el pedazo alrededor de `palm` (mundo). */
  update(stone: THREE.Object3D | null, palm: THREE.Vector3): void {
    const mesh = stone && (stone as THREE.Mesh).isMesh ? (stone as THREE.Mesh) : null;
    this.mesh = mesh;
    if (!mesh) {
      this.gridOk = false;
      return;
    }
    this.inv.copy(mesh.matrixWorld).invert();
    const c = this.va.copy(palm).applyMatrix4(this.inv);
    if (mesh.geometry === this.geometry && c.distanceToSquared(this.center) < 0.05 * 0.05) return;
    this.gridOk = false;
    this.geometry = mesh.geometry;
    this.center.copy(c);
    const all = triangles(mesh.geometry);
    const r2 = (PATCH_R + 0.05) ** 2;
    const out: number[] = [];
    const { x, y, z } = c;
    for (let i = 0; i < all.length; i += 9) {
      for (let k = i; k < i + 9; k += 3) {
        const dx = all[k] - x, dy = all[k + 1] - y, dz = all[k + 2] - z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
        for (let q = i; q < i + 9; q++) out.push(all[q]);
        break;
      }
    }
    this.tri = Float32Array.from(out);
    this.count = out.length / 9;
  }

  /**
   * Reparte los triángulos para rayos en la dirección `down` (mundo). Con la
   * mano apoyada, esa dirección casi no cambia respecto de la piedra (rueda
   * con ella): la grilla se rearma solo si se aparta más de medio grado. Cada
   * triángulo ocupa además `PAD` de más, lo que se corre su sombra con esa
   * diferencia a lo largo de un rayo.
   */
  aim(down: THREE.Vector3): void {
    if (!this.mesh || this.count === 0) {
      this.gridOk = false;
      return;
    }
    this.tmpDir.copy(down).transformDirection(this.inv);
    if (this.gridOk && this.tmpDir.dot(this.dir) > 0.99995) return;
    this.dir.copy(this.tmpDir);
    this.e1.set(1, 0, 0);
    if (Math.abs(this.dir.x) > 0.9) this.e1.set(0, 1, 0);
    this.e1.addScaledVector(this.dir, -this.e1.dot(this.dir)).normalize();
    this.e2.crossVectors(this.dir, this.e1);
    // Qué celdas ocupa cada triángulo; después cuántos caen en cada una, y
    // recién ahí se reparten (sin armar una lista por celda: son miles).
    const t = this.tri, n = this.count;
    const { x: ux, y: uy, z: uz } = this.e1, { x: wx, y: wy, z: wz } = this.e2;
    if (this.spans.length < n * 4) this.spans = new Int32Array(n * 4);
    const sp = this.spans;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let i = 0; i < n; i++) {
      let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
      for (let o = i * 9; o < i * 9 + 9; o += 3) {
        const u = t[o] * ux + t[o + 1] * uy + t[o + 2] * uz;
        const w = t[o] * wx + t[o + 1] * wy + t[o + 2] * wz;
        if (u < u0) u0 = u;
        if (u > u1) u1 = u;
        if (w < w0) w0 = w;
        if (w > w1) w1 = w;
      }
      const p = i * 4;
      sp[p] = Math.floor((u0 - PAD) / CELL); sp[p + 1] = Math.floor((u1 + PAD) / CELL);
      sp[p + 2] = Math.floor((w0 - PAD) / CELL); sp[p + 3] = Math.floor((w1 + PAD) / CELL);
      if (sp[p] < a0) a0 = sp[p];
      if (sp[p + 1] > a1) a1 = sp[p + 1];
      if (sp[p + 2] < b0) b0 = sp[p + 2];
      if (sp[p + 3] > b1) b1 = sp[p + 3];
    }
    const na = a1 - a0 + 1, nb = b1 - b0 + 1, size = na * nb;
    this.a0 = a0; this.b0 = b0; this.na = na; this.nb = nb;
    if (this.start.length < size + 2) this.start = new Int32Array(size + 2);
    // (Corrido un lugar: al repartir, cada comienzo avanza hasta quedar en el suyo.)
    const st = this.start.fill(0, 0, size + 2);
    for (let p = 0; p < n * 4; p += 4)
      for (let a = sp[p]; a <= sp[p + 1]; a++) {
        const row = (a - a0) * nb - b0 + 2;
        for (let b = sp[p + 2]; b <= sp[p + 3]; b++) st[row + b]++;
      }
    for (let c = 2; c < size + 2; c++) st[c] += st[c - 1];
    if (this.items.length < st[size + 1]) this.items = new Int32Array(st[size + 1]);
    const items = this.items;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      for (let a = sp[p]; a <= sp[p + 1]; a++) {
        const row = (a - a0) * nb - b0 + 1;
        for (let b = sp[p + 2]; b <= sp[p + 3]; b++) items[st[row + b]++] = i;
      }
    }
    this.gridOk = true;
  }

  /** Primer punto de la piedra sobre el rayo (mundo), o null. */
  cast(origin: THREE.Vector3, dir: THREE.Vector3, far: number, out: THREE.Vector3): THREE.Vector3 | null {
    const mesh = this.mesh;
    if (!mesh || this.count === 0) return null;
    this.ray.origin.copy(origin).applyMatrix4(this.inv);
    this.ray.direction.copy(dir).transformDirection(this.inv);
    const grid = this.gridOk && this.ray.direction.dot(this.dir) > 0.99995;
    let from = 0, to = this.count;
    if (grid) {
      const o = this.ray.origin;
      const a = Math.floor(o.dot(this.e1) / CELL) - this.a0, b = Math.floor(o.dot(this.e2) / CELL) - this.b0;
      if (a < 0 || b < 0 || a >= this.na || b >= this.nb) return null;
      from = this.start[a * this.nb + b];
      to = this.start[a * this.nb + b + 1];
    }
    const t = this.tri;
    let bestD = Infinity;
    for (let j = from; j < to; j++) {
      const o = (grid ? this.items[j] : j) * 9;
      this.va.set(t[o], t[o + 1], t[o + 2]);
      this.vb.set(t[o + 3], t[o + 4], t[o + 5]);
      this.vc.set(t[o + 6], t[o + 7], t[o + 8]);
      if (!this.ray.intersectTriangle(this.va, this.vb, this.vc, false, this.hit)) continue;
      const d = this.hit.distanceToSquared(this.ray.origin);
      if (d < bestD) {
        bestD = d;
        this.best.copy(this.hit);
      }
    }
    if (bestD === Infinity) return null;
    out.copy(this.best).applyMatrix4(mesh.matrixWorld);
    return out.distanceTo(origin) <= far ? out : null;
  }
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
  thumb: THREE.Bone[]; // [01, 02, 03, punta]
  /** Dirección de cada falange del pulgar el cuadro anterior, en coordenadas de la mano (suavizado). */
  thumbPrev: (THREE.Vector3 | null)[];
  /** La piedra alrededor de esta mano. */
  patch: StonePatch;
  /** Cuánto se levanta la mano para que la palma no se meta (m, suavizado al bajar). */
  lift: number;
  /** Cuánto gira el codo para no meterse en el terreno (rad, suavizado). */
  elbowTurn: number;
  /** Cuánto le faltó al brazo para llegar a la muñeca pedida (m; para depurar). */
  miss: number;
  /**
   * La piel de la palma no es perpendicular a la normal que sale de los
   * nudillos: está algo inclinada. Esta es su normal real, en la base de la
   * mano (dedos, normal de los nudillos, dedos × normal).
   */
  palmN: THREE.Vector3;
  /** Puntos de la piel de la palma, desde el hueso de la mano, en la base ya corregida por `palmN`. */
  palmPts: THREE.Vector3[];
}

/** Lo mínimo que queda la piel de la palma sobre la piedra (m): apenas la toca. */
const PALM_GAP = 0;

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
const _qh = new THREE.Quaternion();
const _qhi = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _out = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _end = new THREE.Vector3();
const _d = new THREE.Vector3();
const _in = new THREE.Vector3();
const _hp = new THREE.Vector3();
const _g = new THREE.Vector3();

// Todo lo que gira un hueso acá deja al día las matrices de lo que cuelga de
// él: se leen tal cual (getWorldPosition y getWorldQuaternion vuelven a
// calcular la cadena entera, del hueso a la escena, cada vez).
const _s = new THREE.Vector3();
const _pp = new THREE.Vector3();

function pos(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  return out.setFromMatrixPosition(o.matrixWorld);
}

/** Gira un hueso en espacio del mundo (premultiplica su orientación). */
function rotateWorld(bone: THREE.Object3D, delta: THREE.Quaternion): void {
  bone.matrixWorld.decompose(_pp, _qw, _s);
  bone.parent!.matrixWorld.decompose(_pp, _qp, _s);
  _qp.invert();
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
  private meshes: THREE.SkinnedMesh[] = [];
  private arms: Arm[] = [];
  private rest = new Map<THREE.Bone, THREE.Quaternion>();

  static async load(url: string): Promise<ArmRig> {
    const gltf = await new GLTFLoader().loadAsync(url);
    return new ArmRig(gltf.scene);
  }

  /** Con el modelo ya cargado (las pruebas, en Node, lo leen del archivo). */
  static fromModel(model: THREE.Object3D): ArmRig {
    return new ArmRig(model);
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
        // Apoyados, la sombra de las manos sale de estos mismos brazos (ver
        // Hands.ownShadow), y también se oscurecen cuando quedan en sombra.
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.meshes.push(mesh);
        const mat = mesh.material as THREE.MeshStandardMaterial;
        mat.roughness = 0.8;
        mat.metalness = 0;
        this.materials.push(mat);
        this.addWear(mat, mesh);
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
        thumbPrev: [null, null, null],
        patch: new StonePatch(),
        lift: 0,
        elbowTurn: 0,
        miss: 0,
        palmN: new THREE.Vector3(0, 1, 0),
        palmPts: [],
      });
    }
    // El pulgar del modelo asoma largo: sus dos falanges de afuera miden el
    // 85 % del índice (en una mano, ~62 %; el largo lo lleva el hueso de la
    // palma). Se acortan, sin afinarlas.
    for (const arm of this.arms) this.shortenThumb(arm, THUMB_SHORT);
    this.measurePalms();
  }

  /**
   * Acorta el pulgar desde la segunda falange, solo a lo largo: la piel que
   * mueven sus huesos se acerca a la articulación (el grosor queda igual) y
   * la tercera falange y la punta se corren con ella, en la pose de origen
   * (posición de los huesos y su matriz inversa). Escalar el hueso lo
   * achicaba también de ancho.
   */
  private shortenThumb(arm: Arm, k: number): void {
    const [, b2, b3, end] = arm.thumb;
    for (const mesh of this.meshes) {
      const sk = mesh.skeleton;
      const i2 = sk.bones.indexOf(b2), i3 = sk.bones.indexOf(b3), ie = sk.bones.indexOf(end);
      if (i2 < 0 || i3 < 0) continue;
      // Dónde está cada hueso en la pose de origen (el espacio de bindMatrix).
      const at = (i: number) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(sk.boneInverses[i]).invert());
      // (La punta no mueve piel y su inversa viene vacía: se la ubica desde
      // la tercera falange.)
      const m3 = new THREE.Matrix4().copy(sk.boneInverses[i3]).invert();
      const j2 = at(i2), j3 = at(i3), je = end.position.clone().applyMatrix4(m3);
      const dir = je.clone().sub(j2).normalize();
      const g = mesh.geometry;
      const P = g.attributes.position, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
      const v = new THREE.Vector3();
      // (La inversa, calculada: la que trae la malla no siempre corresponde.)
      const unbind = new THREE.Matrix4().copy(mesh.bindMatrix).invert();
      for (let n = 0; n < P.count; n++) {
        let w = 0;
        for (let c = 0; c < 4; c++) {
          const bi = SI.getComponent(n, c);
          if (bi === i2 || bi === i3 || bi === ie) w += SW.getComponent(n, c);
        }
        if (w <= 0) continue;
        v.fromBufferAttribute(P, n).applyMatrix4(mesh.bindMatrix);
        const t = v.clone().sub(j2).dot(dir);
        if (t <= 0) continue;
        v.addScaledVector(dir, -t * (1 - k) * w).applyMatrix4(unbind);
        P.setXYZ(n, v.x, v.y, v.z);
      }
      P.needsUpdate = true;
      g.computeBoundingSphere();
      // Los huesos de más afuera, más cerca: se mueve su pose de origen.
      const move = (i: number, from: THREE.Vector3) => {
        if (i < 0) return;
        const to = j2.clone().addScaledVector(from.clone().sub(j2), k);
        sk.boneInverses[i].multiply(new THREE.Matrix4().makeTranslation(from.x - to.x, from.y - to.y, from.z - to.z));
      };
      move(i3, j3);
    }
    // Y en el esqueleto que se anima (relativo al padre).
    b3.position.multiplyScalar(k);
    // (La punta cuelga de la tercera: su distancia a ella también se acorta.)
    end.position.multiplyScalar(k);
  }

  /**
   * La base de la mano como la ve solveArm (dedos, palma, dedos × palma),
   * ya con la palma corregida por `palmN`, en coordenadas del mundo.
   */
  private handBasis(arm: Arm, f: THREE.Vector3, n: THREE.Vector3, z: THREE.Vector3): void {
    pos(arm.hand, _c);
    f.subVectors(pos(arm.middle1, _a), _c).normalize();
    z.subVectors(pos(arm.index1, _a), pos(arm.pinky1, _b));
    z.addScaledVector(f, -z.dot(f)).normalize();
    // Palma anatómica: derecha = través × dedos; la izquierda, al revés.
    n.crossVectors(z, f).multiplyScalar(arm.side).normalize();
    z.crossVectors(f, n);
    // La normal real de la piel de la palma, y los dedos perpendiculares a ella.
    const pn = arm.palmN;
    _g.copy(f).multiplyScalar(pn.x).addScaledVector(n, pn.y).addScaledVector(z, pn.z).normalize();
    n.copy(_g);
    f.addScaledVector(n, -f.dot(n)).normalize();
    z.crossVectors(f, n);
  }

  /**
   * Mide, en reposo, la piel de la palma de cada mano: los vértices que
   * mueve el hueso de la mano (y la base del pulgar), del lado de la palma.
   * Con ellos se corrige la inclinación de la palma (`palmN`) y se guardan
   * los puntos que después se miden contra la piedra (`palmPts`).
   */
  private measurePalms(): void {
    this.root.updateMatrixWorld(true);
    const f = new THREE.Vector3(), n = new THREE.Vector3(), z = new THREE.Vector3(), v = new THREE.Vector3();
    for (const arm of this.arms) {
      const s = arm.side > 0 ? 'r' : 'l';
      const own = new Set([`hand_${s}`, `thumb_01_${s}`]);
      const pts: THREE.Vector3[] = [];
      const palmOnly: boolean[] = [];
      const world: THREE.Vector3[] = [];
      this.handBasis(arm, f, n, z);
      const origin = pos(arm.hand, new THREE.Vector3());
      for (const mesh of this.meshes) {
        const bones = mesh.skeleton.bones;
        const si = mesh.geometry.getAttribute('skinIndex');
        const sw = mesh.geometry.getAttribute('skinWeight');
        for (let i = 0; i < si.count; i++) {
          let w = 0;
          let hand = 0;
          for (let k = 0; k < 4; k++) {
            const name = bones[si.getComponent(i, k)].name.replace(/_\d+$/, '');
            if (!own.has(name)) continue;
            w += sw.getComponent(i, k);
            if (name.startsWith('hand_')) hand += sw.getComponent(i, k);
          }
          // También la base de los dedos (el colchón bajo los nudillos): se
          // mueve casi con la mano.
          if (w < 0.9 && hand < 0.4) continue;
          mesh.getVertexPosition(i, v);
          mesh.localToWorld(v).sub(origin);
          world.push(v.clone());
          pts.push(new THREE.Vector3(v.dot(f), v.dot(n), v.dot(z)));
          palmOnly.push(hand > 0.9);
        }
      }
      // Del lado de la palma: en cada celda de 1 cm, el punto más hacia ella.
      const cell = new Map<string, number>();
      pts.forEach((p, i) => {
        const key = `${Math.round(p.x * 100)},${Math.round(p.z * 100)}`;
        const j = cell.get(key);
        if (j === undefined || p.y > pts[j].y) cell.set(key, i);
      });
      // Solo la cara de la palma: donde no hay palma debajo (muñeca, costados)
      // la celda se queda con el dorso o el canto.
      const face = [...cell.values()];
      const top = Math.max(...face.filter((i) => palmOnly[i]).map((i) => pts[i].y));
      const skin = face.filter((i) => pts[i].y > top - 0.015);
      // Plano de la palma (solo la mano, sin el pulgar): y = a + b·x + c·z.
      // La base del pulgar (el músculo junto a la palma) se mide contra la
      // piedra, pero no cuenta para la inclinación: se mueve con el pulgar.
      const fit = skin.filter((i) => palmOnly[i]);
      if (fit.length >= 6) {
        const A = new THREE.Matrix3();
        const r = new THREE.Vector3();
        const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (const i of fit) {
          const p = pts[i];
          const row = [1, p.x, p.z];
          for (let a = 0; a < 3; a++) {
            for (let b = 0; b < 3; b++) m[a * 3 + b] += row[a] * row[b];
          }
          r.x += p.y;
          r.y += p.x * p.y;
          r.z += p.z * p.y;
        }
        A.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]).invert();
        const c = r.applyMatrix3(A);
        arm.palmN.set(-c.y, 1, -c.z).normalize();
      }
      // Los puntos, en la base ya corregida.
      this.handBasis(arm, f, n, z);
      // Contra la piedra se mide toda la mitad de la mano del lado de la palma,
      // cantos incluidos (en un hueco de la piedra, lo que toca es el canto),
      // de a un punto cada 6 mm.
      const near = new Map<string, number>();
      pts.forEach((p, i) => {
        if (p.y < top - 0.03) return;
        near.set(`${Math.round(p.x / 0.006)},${Math.round(p.y / 0.006)},${Math.round(p.z / 0.006)}`, i);
      });
      arm.palmPts = [...near.values()].map((i) => new THREE.Vector3(world[i].dot(f), world[i].dot(n), world[i].dot(z)));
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
   * modelo en el hombro queda siempre detrás de la vista. `dir` (mundo,
   * unitario): hacia dónde se mueve el cuerpo (si no, hacia donde mira).
   * Es el promedio de los dos brazos, salvo que así uno no llegue: entonces,
   * lo que le haga falta a ese (el otro se dobla más).
   */
  leanFor(targets: HandTarget[], ext: number, use: readonly boolean[] = [true, true], dir: THREE.Vector3 | null = null): number {
    this.root.updateMatrixWorld(true);
    const fwd = dir ?? new THREE.Vector3(0, 0, -1).transformDirection(this.root.parent!.matrixWorld);
    let sum = 0;
    let n = 0;
    let least = -Infinity;
    for (let i = 0; i < 2; i++) {
      if (!use[i]) continue;
      n++;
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
      least = Math.max(least, (d - length * 0.985) / along);
    }
    return n ? Math.max(sum / n, least) : 0;
  }

  /** El hombro de un brazo (mundo). */
  shoulder(i: number, out: THREE.Vector3): THREE.Vector3 {
    return pos(this.arms[i].upper, out);
  }

  /** Lo que mide un brazo estirado, del hombro a la muñeca (m). */
  armLength(i: number): number {
    const a = this.arms[i];
    return pos(a.upper, _a).distanceTo(pos(a.lower, _b)) + _b.distanceTo(pos(a.hand, _c));
  }

  /** Dónde queda la muñeca para que la palma apoye en el objetivo. */
  private wrist(t: HandTarget, out: THREE.Vector3): THREE.Vector3 {
    _fd.copy(t.fingers).normalize();
    _nd.copy(t.facing).normalize();
    _nd.addScaledVector(_fd, -_nd.dot(_fd)).normalize();
    return out.copy(t.palm).addScaledVector(_fd, -WRIST_TO_PALM).addScaledVector(_nd, -PALM_THICKNESS);
  }

  /** Tierra y heridas de cada mano (0..1; [izquierda, derecha]). */
  setWear(dirt: readonly number[], wound: readonly number[], pale: number, floor = 0): void {
    this.wear.uPale.value = pale;
    this.wear.uDirtFloor.value = floor;
    this.wear.uDirt.value.set(dirt[0], dirt[1]);
    this.wear.uWound.value.set(wound[0], wound[1]);
  }

  /**
   * La piel se ensucia y se lastima sin texturas nuevas: cada hueso dice de
   * qué zona es (mano, punta de los dedos, lado) y el shader mezcla, con
   * ruido fijo sobre la piel en reposo, tierra y sangre a medida que suben.
   * La tierra empieza en las manos y sube por el antebrazo; las heridas,
   * en nudillos y yemas, y solo en las manos.
   */
  private wear = { uDirt: { value: new THREE.Vector2() }, uWound: { value: new THREE.Vector2() }, uPale: { value: 0 }, uDirtFloor: { value: 0 }, uPress: { value: new THREE.Vector2() }, uHair: { value: 1 }, uWristBend: { value: new THREE.Vector2() }, uWet: { value: 0 }, uTime: { value: 0 }, uRelief: { value: 1 }, uSkin: { value: null as THREE.Texture | null }, uHairTex: { value: null as THREE.Texture | null } };

  private addWear(mat: THREE.MeshStandardMaterial, mesh: THREE.SkinnedMesh): void {
    const bones = mesh.skeleton.bones;
    this.addPalm(mesh);
    const region = bones.map((b) => {
      const n = b.name.replace(/_\d+$/, '');
      const side = /_r(_end)?$/.test(n) ? 1 : 0;
      const finger = /^(thumb|index|middle|ring|pinky)_/.test(n);
      const knuckle = finger && /_01_/.test(n);
      const hand = n.startsWith('hand_') || finger ? 1 : 0;
      const tip = finger ? (knuckle ? 0.55 : 1) : 0;
      return new THREE.Vector3(hand, tip, side);
    });
    // Para hinchar el pliegue de la muñeca: el largo del antebrazo en la
    // malla, con la inversa que trae. No son milímetros de verdad (ver
    // uSkinMm), pero así quedó ajustada la muñeca.
    const bindPos = (name: string) => {
      const i = bones.findIndex((b) => b.name === name || b.name.startsWith(name + '_'));
      if (i < 0) return null;
      const m = new THREE.Matrix4().copy(mesh.skeleton.boneInverses[i]).invert().premultiply(mesh.bindMatrixInverse);
      return new THREE.Vector3().setFromMatrixPosition(m);
    };
    let mmUnits = 0;
    for (const s of ['l', 'r']) {
      const a = bindPos(`lowerarm_${s}`), b = bindPos(`hand_${s}`);
      if (a && b) mmUnits = Math.max(mmUnits, b.distanceTo(a) / 260);
    }
    const perMm = mmUnits > 0 ? 1 / mmUnits : 1;
    // Para los tendones del dorso: la muñeca y los cuatro nudillos de cada
    // mano, y hacia dónde mira la palma (en la malla en reposo).
    // (Con la inversa de bindMatrix calculada: la que trae la malla no
    // corresponde.)
    const unbind = new THREE.Matrix4().copy(mesh.bindMatrix).invert();
    const restPos = (name: string) => {
      const i = bones.findIndex((b) => b.name.replace(/_\d+$/, '') === name);
      return new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(mesh.skeleton.boneInverses[i]).invert().premultiply(unbind));
    };
    const wrists = (['l', 'r'] as const).map((s) => restPos(`hand_${s}`));
    const knuckles = (['l', 'r'] as const).flatMap((s) => ['index', 'middle', 'ring', 'pinky'].map((f) => restPos(`${f}_01_${s}`)));
    const skinAxis = (['l', 'r'] as const).map((s, k) => wrists[k].clone().sub(restPos(`lowerarm_${s}`)).normalize());
    const skinMm = 260 / restPos('lowerarm_l').distanceTo(wrists[0]);
    const palmN = [0, 1].map((k) => {
      const f = knuckles[k * 4 + 1].clone().sub(wrists[k]).normalize();
      const x = knuckles[k * 4].clone().sub(knuckles[k * 4 + 3]);
      x.addScaledVector(f, -x.dot(f)).normalize();
      return new THREE.Vector3().crossVectors(x, f).normalize();
    });
    this.wear.uSkin.value ??= skinTexture();
    this.wear.uHairTex.value ??= hairTexture();
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.wear, { uBoneRegion: { value: region }, uPerMm: { value: perMm }, uWrist: { value: wrists }, uKnuckle: { value: knuckles }, uPalmN: { value: palmN }, uSkinMm: { value: skinMm }, uSkinAxis: { value: skinAxis } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
uniform vec3 uBoneRegion[${region.length}];
uniform vec2 uWristBend;
uniform float uPerMm;
attribute float aPalm;
attribute vec2 aNail;
varying vec3 vRegion;
varying vec3 vRest;
varying vec3 vRestN;
varying float vPalm;
varying vec2 vNail;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vRest = position;
vRestN = normal;
vPalm = aPalm;
vNail = aNail;
vRegion = uBoneRegion[int(skinIndex.x)] * skinWeight.x + uBoneRegion[int(skinIndex.y)] * skinWeight.y
        + uBoneRegion[int(skinIndex.z)] * skinWeight.z + uBoneRegion[int(skinIndex.w)] * skinWeight.w;
// La muñeca doblada no se afina: los vértices que reparten peso entre el
// antebrazo y la mano (el pliegue) se hinchan hacia afuera, hasta ~9 mm.
{
  float wz = clamp(vRegion.x, 0.0, 1.0);
  float zone = 4.0 * wz * (1.0 - wz) * (1.0 - clamp(vRegion.y, 0.0, 1.0));
  float bendW = mix(uWristBend.x, uWristBend.y, clamp(vRegion.z, 0.0, 1.0));
  transformed += objectNormal * (9.0 / max(uPerMm, 1e-6)) * sqrt(zone) * bendW;
}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform vec2 uDirt;
uniform vec2 uWound;
uniform float uPale;
uniform float uDirtFloor;
uniform vec2 uPress;
uniform float uHair;
uniform float uWet;
uniform float uTime;
uniform sampler2D uHairTex;
varying float vPalm;
varying vec2 vNail;
varying vec3 vRegion;
varying vec3 vRest;
varying vec3 vRestN;
uniform float uRelief;
uniform float uSkinMm;
uniform vec3 uSkinAxis[2];
uniform sampler2D uSkin;
uniform vec3 uWrist[2];
uniform vec3 uKnuckle[8];
uniform vec3 uPalmN[2];
float wHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float wNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wHash(i), wHash(i + vec3(1,0,0)), f.x), mix(wHash(i + vec3(0,1,0)), wHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(wHash(i + vec3(0,0,1)), wHash(i + vec3(1,0,1)), f.x), mix(wHash(i + vec3(0,1,1)), wHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
        .replace('#include <normalmap_pars_fragment>', `#include <normalmap_pars_fragment>
// El grano de la piel (skinTexture.ts), proyectado por los tres lados.
vec3 skinGrain(vec3 mm) {
  vec3 w = pow(abs(normalize(vRestN)), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec3 m = mm / ${SKIN_TILE_MM.toFixed(1)};
  return texture2D(uSkin, m.yz).rgb * w.x + texture2D(uSkin, m.zx + 0.37).rgb * w.y + texture2D(uSkin, m.xy + 0.71).rgb * w.z;
}
// Venas: otro dibujo de la misma textura (en el alfa), cinco veces más grande.
float skinVein(vec3 mm) {
  vec3 w = pow(abs(normalize(vRestN)), vec3(4.0));
  w /= w.x + w.y + w.z;
  // (Estiradas a lo largo del brazo.)
  vec3 ax = uSkinAxis[vRegion.z > 0.5 ? 1 : 0];
  vec3 m = (mm - 0.72 * ax * dot(mm, ax)) / ${(SKIN_TILE_MM * 5).toFixed(1)};
  return texture2D(uSkin, m.yz + 0.2).a * w.x + texture2D(uSkin, m.zx + 0.57).a * w.y + texture2D(uSkin, m.xy + 0.11).a * w.z;
}
// Tendones: del medio de la muñeca a cada nudillo, por el dorso.
float skinTendon(vec3 rest) {
  int s = vRegion.z > 0.5 ? 1 : 0;
  vec3 n = uPalmN[s], o = uWrist[s], h = vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec3 d = uKnuckle[s * 4 + i] - o;
    vec3 a = rest - o;
    d -= n * dot(d, n);
    a -= n * dot(a, n);
    float t = dot(a, d) / dot(d, d);
    float far = length(a - d * t) * uSkinMm;
    sum += exp(-far * far / 8.0) * smoothstep(0.25, 0.55, t) * (1.0 - smoothstep(0.92, 1.08, t));
  }
  return sum;
}
// La altura de la piel (mm) en un punto: grano, pliegues (los pintados en
// la textura: lo más oscuro que lo de alrededor, hundido), tendones y venas.
float skinHeight(vec3 rest, vec2 uv, float back, float hand, float finger) {
  vec3 mm = rest * uSkinMm;
  vec3 g = skinGrain(mm);
  float fine = 0.1 * g.r - 0.05 * g.g;
  const vec3 L = vec3(0.3, 0.59, 0.11);
  float fold = dot(texture2D(map, uv, 1.0).rgb, L) - dot(texture2D(map, uv, 4.5).rgb, L);
  float h = fine * mix(0.4, 1.0, back) + clamp(fold, -0.2, 0.12) * mix(1.5, 4.5, hand);
  if (back > 0.01) h += back * (1.0 - finger) * (0.6 * skinVein(mm) * mix(0.7, 1.0, hand) + 0.85 * hand * skinTendon(rest));
  return h;
}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
// Piel: más pálida (menos saturada y un poco más clara, apenas fría).
float wLum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
diffuseColor.rgb = mix(diffuseColor.rgb, wLum * vec3(1.1, 1.04, 1.02), uPale);
// Haciendo toda la fuerza, las yemas blancas (y un poco los nudillos).
float wBlanch = smoothstep(0.7, 1.0, mix(uPress.x, uPress.y, clamp(vRegion.z, 0.0, 1.0))) * smoothstep(0.5, 1.0, clamp(vRegion.y, 0.0, 1.0));
diffuseColor.rgb = mix(diffuseColor.rgb, wLum * vec3(1.32, 1.22, 1.1) + 0.03, wBlanch * 0.6);
// La malla viene ×100: q queda en unidades de ~1,3 mm. Manchas de tierra de
// 2-3 cm, heridas más finas.
vec3 q = vRest * 100.0;
float wHand = vRegion.x;
float wSide = clamp(vRegion.z, 0.0, 1.0);
float wDirt = mix(uDirt.x, uDirt.y, wSide);
float wWound = mix(uWound.x, uWound.y, wSide);
float dn = wNoise(q * 0.05) * 0.55 + wNoise(q * 0.2) * 0.3 + wNoise(q * 0.8) * 0.15;
// Vello (hairTexture), a lo largo del brazo: en el antebrazo y el dorso de
// la mano (menos); nunca en la palma ni en los dedos. Proyectado de frente
// al dorso y de costado.
{
  int hs = wSide > 0.5 ? 1 : 0;
  vec3 ax = uSkinAxis[hs];
  vec3 up = normalize(uPalmN[hs] - ax * dot(uPalmN[hs], ax));
  vec3 side = cross(ax, up);
  vec3 mm = vRest * uSkinMm / ${HAIR_TILE_MM.toFixed(1)};
  vec3 rn = normalize(vRestN);
  float a1 = pow(abs(dot(rn, up)), 3.0), a2 = pow(abs(dot(rn, side)), 3.0);
  float along = -dot(mm, ax);
  float strand = (texture2D(uHairTex, vec2(dot(mm, side), along)).r * a1
                + texture2D(uHairTex, vec2(dot(mm, up) + 0.43, along + 0.29)).r * a2) / max(a1 + a2, 1e-3);
  float hMask = (1.0 - clamp(vRegion.y * 2.0, 0.0, 1.0)) * (1.0 - vPalm) * mix(1.0, 0.45, wHand) * (0.6 + 0.4 * wNoise(q * 0.03 + 5.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.2, 0.15, 0.12), clamp(strand * hMask * uHair, 0.0, 0.95));
}
// Mojada: la piel apenas más oscura y, encima, gotas de lluvia (perlas de
// 1 a 2,5 mm) que caen, brillan y se secan; cada una a su tiempo. Pocas en
// la palma (la que apoya en la piedra).
float wDrop = 0.0;
diffuseColor.rgb *= 1.0 - 0.12 * uWet;
if (uWet > 0.01) {
  vec3 dm = q / 3.8; // celdas de ~5 mm (q: unidades de ~1,3 mm)
  vec3 dc = floor(dm);
  vec3 df = fract(dm) - 0.5;
  float life = fract(uTime * 0.12 + wHash(dc + 3.0) * 7.0); // ~8 s cada una
  float on = step(1.0 - 0.32 * uWet, wHash(dc + 11.0)) * smoothstep(0.0, 0.03, life) * (1.0 - smoothstep(0.6, 1.0, life));
  vec3 off = (vec3(wHash(dc + 1.0), wHash(dc + 2.0), wHash(dc + 5.0)) - 0.5) * 0.35;
  float rad = (0.2 + 0.2 * wHash(dc + 9.0)) * (1.0 - 0.4 * life); // se achica al secarse
  float dd = length(df - off) / rad;
  // Lejos (gotas de menos de un píxel) se apagan en vez de titilar.
  float far = smoothstep(0.6, 1.4, fwidth(dm.x) + fwidth(dm.y) + fwidth(dm.z));
  wDrop = on * (1.0 - smoothstep(0.75, 1.0, dd)) * (1.0 - 0.75 * vPalm);
  // El borde de la gota, un poco más oscuro; adentro, la piel se ve a través.
  diffuseColor.rgb *= 1.0 - wDrop * 0.4 * smoothstep(0.2, 0.9, dd);
  // Un punto de luz en cada gota (lo que, a esta distancia, dice "agua").
  float glint = wDrop * (1.0 - smoothstep(0.0, 0.35, length((df - off) / rad - vec3(0.25, 0.3, 0.2))));
  glint = max(glint, wDrop * far * 0.5); // lejos, solo el brillo
  diffuseColor.rgb += glint * 0.9 * (0.5 + 0.5 * wLum);
}
// La palma es la que toca la piedra; el reverso se ensucia como el brazo.
float dReach = max(wDirt * mix(0.5, 1.2, wHand * vPalm), uDirtFloor);
float dMask = smoothstep(1.0 - dReach - 0.1, 1.0 - dReach + 0.4, dn);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.42, 0.34), dMask * 0.85);
// Mugre bajo las uñas: una medialuna oscura en el borde libre, despareja.
float gn = wNoise(q * vec3(0.9, 0.9, 0.9) + 3.1);
// vNail.x: de la articulación (0) a la punta (1); vNail.y: del lado de la uña.
float band = smoothstep(0.80, 0.84, vNail.x) * (1.0 - smoothstep(0.93, 0.96, vNail.x)) * clamp(vNail.y, 0.0, 1.0);
float grime = band * smoothstep(0.6 - 0.55 * wDirt, 0.75 - 0.45 * wDirt, gn) * (0.55 + 0.45 * wDirt);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.032, 0.022), clamp(grime, 0.0, 0.9));
float bn = wNoise(q * 0.12 + 7.3) * 0.6 + wNoise(q * 0.45) * 0.4;
// Las heridas: en las palmas (que apoyan) y en las yemas; poco en el reverso.
// Entran despacio: con heridas bajas, apenas unos puntos.
float bWhere = max(clamp(vRegion.y, 0.0, 1.0) * 0.85, vPalm);
float bReach = pow(wWound, 1.6) * wHand * mix(0.12, 0.6, bWhere);
float wWet = smoothstep(1.0 - bReach, 1.0 - bReach + 0.1, bn);
float wDried = smoothstep(1.0 - bReach * 1.5, 1.0 - bReach * 1.5 + 0.16, bn) * (1.0 - wWet);
// Alrededor, la piel magullada: un halo apenas más oscuro y morado.
float wBruise = smoothstep(1.0 - bReach * 2.2, 1.0 - bReach * 1.5, bn) * (1.0 - wWet) * (1.0 - wDried);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.6, 0.64), wBruise * 0.6);
// Costra: oscura y despareja (granos más claros y más negros).
float crust = wNoise(q * 1.4 + 2.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.018, 0.014) * (0.6 + 0.8 * crust), wDried * 0.75);
// Sangre: roja oscura, con coágulos casi negros.
float clot = smoothstep(0.45, 0.8, wNoise(q * 0.6 + 9.0));
diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.13, 0.01, 0.008), vec3(0.035, 0.004, 0.004), clot), wWet);
// Muy destrozadas: la piel se levanta y se pela (borde pálido), abajo la
// carne viva. Nunca hasta el hueso (Juan).
float gDeep = smoothstep(0.55, 1.0, wWound) * wHand;
float gn2 = wNoise(q * 0.09 + 21.7) * 0.65 + wNoise(q * 0.35 + 4.2) * 0.35;
float rawReach = gDeep * mix(0.25, 0.7, bWhere);
float gRaw = smoothstep(1.0 - rawReach, 1.0 - rawReach + 0.05, gn2);
float gPeel = smoothstep(1.0 - rawReach - 0.08, 1.0 - rawReach - 0.02, gn2) * (1.0 - gRaw);
// La piel levantada, solo en partes del borde (si no, dibujaba contornos
// por toda la mano) y apenas más clara que la piel.
float peelOn = smoothstep(0.55, 0.75, wNoise(q * 0.3 + 51.0));
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.25 + vec3(0.04, 0.03, 0.02), gPeel * peelOn * 0.35);
// Carne viva: no un rojo parejo. Más rosada en partes, más oscura y
// sangrante en otras, con grano fino.
float rawN = wNoise(q * 0.5 + 31.0) * 0.6 + wNoise(q * 2.2 + 3.0) * 0.4;
vec3 rawCol = mix(vec3(0.22, 0.02, 0.025), vec3(0.5, 0.1, 0.09), rawN);
rawCol = mix(rawCol, vec3(0.06, 0.006, 0.006), smoothstep(0.62, 0.85, wNoise(q * 0.8 + 17.0)) * 0.8);
diffuseColor.rgb = mix(diffuseColor.rgb, rawCol, gRaw);
// Las líneas de la piel guardan tierra y sombra; las venas, apenas azuladas.
float sBack = 1.0 - vPalm;
float sFinger = clamp(vRegion.y * 1.6, 0.0, 1.0);
vec3 sGrain = skinGrain(vRest * uSkinMm);
float sClean = (1.0 - wWet) * (1.0 - wDried) * (1.0 - gRaw);
// Lo hundido, más oscuro, y lo que sobresale, más claro: con la luz pareja
// (arena, nubes) el relieve solo no se ve.
float sH = uRelief > 0.0 ? skinHeight(vRest, vMapUv, sBack, wHand, sFinger) : 0.0;
diffuseColor.rgb *= 1.0 + uRelief * sClean * clamp((sH - mix(0.06, 0.26, sBack * wHand * (1.0 - sFinger))) * 0.6, -0.3, 0.22);
diffuseColor.rgb *= 1.0 - uRelief * sClean * (0.16 + 0.2 * dMask) * mix(0.5, 1.0, sBack) * (1.0 - sGrain.r);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.8, 0.9, 0.98), min(uRelief, 1.0) * 0.5 * sClean * sBack * (1.0 - sFinger) * skinVein(vRest * uSkinMm));
// Donde la piel se tensa sobre el hueso y en las uñas brilla más; en las
// líneas, la tierra y las manchas secas, menos.
float sNail = smoothstep(0.42, 0.5, vNail.x) * clamp(vNail.y, 0.0, 1.0);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor *= mix(1.0, 0.66 + 0.3 * sGrain.b + 0.22 * (1.0 - sGrain.r) + 0.2 * dMask - 0.1 * sFinger - 0.22 * sNail, min(uRelief, 1.0));
// Húmedo pero mate (no laca): la sangre fresca brilla un poco, la costra
// nada; la carne viva, a manchas.
roughnessFactor = mix(roughnessFactor, 0.5, wWet * (1.0 - clot));
roughnessFactor = mix(roughnessFactor, 0.9, wDried);
roughnessFactor = mix(roughnessFactor, mix(0.45, 0.75, rawN), gRaw);
roughnessFactor = mix(roughnessFactor, 0.12, wDrop);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
// El relieve: cuánto cambia la altura hacia los píxeles de al lado.
if (uRelief > 0.0) {
  vec3 rx = dFdx(vRest), ry = dFdy(vRest);
  vec2 ux = dFdx(vMapUv), uy = dFdy(vMapUv);
  vec2 dh = vec2(skinHeight(vRest + rx, vMapUv + ux, sBack, wHand, sFinger), skinHeight(vRest + ry, vMapUv + uy, sBack, wHand, sFinger)) - sH;
  dh *= 1.0 - 0.85 * sNail;
  // La costra sobresale; la carne viva queda hundida.
  float hw = 0.35 * wDried * (0.5 + crust) + 0.12 * wWet - 0.5 * gRaw + 0.3 * gPeel * peelOn + 0.15 * gRaw * rawN;
  dh += vec2(dFdx(hw), dFdy(hw));
  dh *= 0.001 * uRelief;
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1) * faceDirection;
  vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
  normal = normalize(abs(det) * normal - grad);
}`);
    };
    mat.customProgramCacheKey = () => 'arm-skin';
    mat.needsUpdate = true;
  }

  /**
   * Cuánto mira cada vértice hacia el lado de la palma (0..1), en la pose de
   * reposo: la normal contra la dirección de la palma de su mano, que sale de
   * los mismos huesos con que solveArm la orienta.
   */
  private addPalm(mesh: THREE.SkinnedMesh): void {
    const g = mesh.geometry;
    const { bones, boneInverses } = mesh.skeleton;
    const at = (name: string) => {
      const i = bones.findIndex((b) => b.name.replace(/_\d+$/, '') === name);
      return new THREE.Vector3().setFromMatrixPosition(boneInverses[i].clone().invert());
    };
    const palmDir = ['l', 'r'].map((s, k) => {
      const hand = at(`hand_${s}`);
      const f = at(`middle_01_${s}`).sub(hand).normalize();
      const x = at(`index_01_${s}`).sub(at(`pinky_01_${s}`));
      x.addScaledVector(f, -x.dot(f)).normalize();
      return new THREE.Vector3().crossVectors(x, f).multiplyScalar(k === 0 ? -1 : 1).normalize();
    });
    const sideOf = bones.map((b) => (/_r(_end)?$/.test(b.name.replace(/_\d+$/, '')) ? 1 : 0));
    const nrm = g.getAttribute('normal');
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    const nm = new THREE.Matrix3().getNormalMatrix(mesh.bindMatrix);
    const palm = new Float32Array(nrm.count);
    const n = new THREE.Vector3();

    // Uñas: la falange distal de cada dedo, de la articulación a la punta, y
    // hacia qué lado queda la uña (el dorso del dedo; en el pulgar, el lado
    // opuesto al índice, que es hacia donde mira su yema). Los huesos "_end"
    // no traen pose de reposo: la dirección sale de la falange anterior y el
    // largo, del vértice más lejano.
    const boneId = (nm: string) => bones.findIndex((b) => b.name.replace(/_\d+$/, '') === nm);
    const nails = ['l', 'r'].flatMap((s) =>
      ['index', 'middle', 'ring', 'pinky', 'thumb'].map((f) => {
        const joint = at(`${f}_03_${s}`);
        const dir = joint.clone().sub(at(`${f}_02_${s}`)).normalize();
        const ids = [boneId(`${f}_03_${s}`), boneId(`${f}_03_${s}_end`)];
        return { f, s, joint, dir, len: 0, back: new THREE.Vector3(), ids };
      }),
    );
    const pos = g.getAttribute('position');
    const p = new THREE.Vector3();
    const owner = new Int8Array(nrm.count).fill(-1);
    for (let v = 0; v < nrm.count; v++) {
      let best = -1;
      let bw = 0;
      for (let k = 0; k < nails.length; k++) {
        let w = 0;
        for (let c = 0; c < 4; c++) if (nails[k].ids.includes(si.getComponent(v, c))) w += sw.getComponent(v, c);
        if (w > bw) { bw = w; best = k; }
      }
      if (bw < 0.5) continue;
      owner[v] = best;
      const nl = nails[best];
      nl.len = Math.max(nl.len, p.fromBufferAttribute(pos, v).applyMatrix4(mesh.bindMatrix).sub(nl.joint).dot(nl.dir));
    }
    for (const nl of nails) {
      const k = nl.s === 'l' ? 0 : 1;
      const tipOf = (f: string) => { const o = nails.find((x) => x.f === f && x.s === nl.s)!; return o.joint.clone().addScaledVector(o.dir, o.len); };
      const pad = nl.f === 'thumb' ? tipOf('index').sub(tipOf('thumb')) : palmDir[k].clone();
      nl.back.copy(pad).addScaledVector(nl.dir, -pad.dot(nl.dir)).normalize().negate();
    }
    const nail = new Float32Array(nrm.count * 2).fill(-1); // (t a lo largo de la falange, lado de la uña)
    const r = new THREE.Vector3();

    for (let v = 0; v < nrm.count; v++) {
      let side = 0;
      for (let c = 0; c < 4; c++) side += sideOf[si.getComponent(v, c)] * sw.getComponent(v, c);
      n.fromBufferAttribute(nrm, v).applyMatrix3(nm).normalize();
      const d = n.dot(side > 0.5 ? palmDir[1] : palmDir[0]);
      palm[v] = THREE.MathUtils.smoothstep(d, -0.15, 0.45);

      const best = owner[v];
      if (best < 0) continue;
      const nl = nails[best];
      p.fromBufferAttribute(pos, v).applyMatrix4(mesh.bindMatrix).sub(nl.joint);
      const t = p.dot(nl.dir) / nl.len; // 0 en la articulación, 1 en la punta
      r.copy(p).addScaledVector(nl.dir, -p.dot(nl.dir)).normalize();
      // Del lado de la uña, por posición y por normal. La franja la recorta
      // el shader, que así queda nítida aunque la malla sea gruesa.
      nail[v * 2] = t;
      nail[v * 2 + 1] = THREE.MathUtils.smoothstep(r.dot(nl.back), 0.3, 0.7) * THREE.MathUtils.smoothstep(n.dot(nl.back), -0.1, 0.4);
    }
    g.setAttribute('aPalm', new THREE.BufferAttribute(palm, 1));
    g.setAttribute('aNail', new THREE.BufferAttribute(nail, 2));
  }

  /** Si estos brazos hacen sombra (si no, la hacen los del cuerpo). */
  setCastShadow(on: boolean): void {
    for (const m of this.meshes) m.castShadow = on;
  }

  setTint(r: number, g: number, b: number): void {
    for (const m of this.materials) m.color.setRGB(r, g, b);
  }

  /** Hombro, codo y muñeca de cada brazo en el mundo: out[0..2] uno, out[3..5] el otro. */
  armPoints(out: THREE.Vector3[]): void {
    this.root.updateMatrixWorld(true);
    this.arms.forEach((a, i) => {
      pos(a.upper, out[i * 3]);
      pos(a.lower, out[i * 3 + 1]);
      pos(a.hand, out[i * 3 + 2]);
    });
  }

  /** Cuánto se dobla cada muñeca hacia atrás (0..1): se rellena el pliegue. */
  setWristBend(l: number, r: number): void {
    this.wear.uWristBend.value.set(l, r);
  }

  /** Cuánto vello se ve en los brazos (0..1). */
  setHair(k: number): void {
    this.wear.uHair.value = k;
  }

  /** Cuánto relieve tiene la piel (0: lisa, 1: lo medido). */
  setRelief(k: number): void {
    this.wear.uRelief.value = k;
  }

  /** Cuánta fuerza hace cada mano (0..1): al límite, las yemas se ponen blancas. */
  setPress(l: number, r: number): void {
    this.wear.uPress.value.set(l, r);
  }

  /** Mojada por la lluvia (0..1): la piel brilla un poco. */
  setWet(k: number): void {
    for (const m of this.materials) m.roughness = 0.8 - 0.3 * k;
    this.wear.uWet.value = k;
    this.wear.uTime.value = performance.now() / 1000;
  }

  /** Ángulo de cada codo (°, 180 = estirado), para depurar. */
  /** El punto medio entre los hombros (mundo). */
  shoulderMid(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    pos(this.arms[0].upper, out);
    return out.add(pos(this.arms[1].upper, _a)).multiplyScalar(0.5);
  }

  /** Para depurar: cuánto le faltó a cada brazo para llegar y cuánto se levantó cada palma (m). */
  reachInfo(): { miss: number; lift: number }[] {
    return this.arms.map((a) => ({ miss: a.miss, lift: a.lift }));
  }

  elbowDeg(): number[] {
    return this.arms.map((arm) => {
      pos(arm.upper, _a);
      pos(arm.lower, _b);
      pos(arm.hand, _c);
      return THREE.MathUtils.radToDeg(_a.sub(_b).angleTo(_c.sub(_b)));
    });
  }

  private stone: THREE.Object3D | null = null;
  private ground: ((x: number, z: number) => number) | null = null;
  /** El pedazo de piedra de la mano que se está resolviendo. */
  private patch: StonePatch | null = null;

  /**
   * `targets[0]` es la mano izquierda, `targets[1]` la derecha. `stone`, la
   * malla de la piedra: el pulgar se mide contra ella de verdad.
   */
  /**
   * `ground`: la altura del terreno en (x, z). Si se pasa, ningún tramo del
   * brazo se mete en él: el codo gira alrededor de la línea hombro–muñeca
   * hasta quedar afuera (escalando, la ladera está ahí nomás).
   */
  solve(targets: HandTarget[], stone: THREE.Object3D | null = null, ground: ((x: number, z: number) => number) | null = null): void {
    this.stone = stone;
    this.ground = ground;
    for (const [b, q] of this.rest) b.quaternion.copy(q);
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) this.solveArm(this.arms[i], targets[i]);
  }

  private solveArm(arm: Arm, t: HandTarget): void {
    // La piedra alrededor de esta mano (para medir dedos y palma contra ella).
    const guard = Math.max(t.contact, t.guard ?? 0);
    arm.patch.update(guard > 0 ? this.stone : null, t.palm);
    this.patch = guard > 0 && this.stone ? arm.patch : null;
    // Muñeca: detrás del centro de la palma (deja _fd y _nd ortogonales:
    // la palma mira perpendicular a los dedos).
    this.wrist(t, _t);
    // Todos los rayos de esta mano van contra la palma.
    arm.patch.aim(_nd);
    // La palma es plana y la piedra no: apoyada junto a un bulto, el borde
    // de la palma o los nudillos quedarían adentro (y con ellos la base de
    // los dedos). Se levanta la mano lo justo para que no.
    // Sube enseguida; baja despacio, así no tiembla al pasar junto a un bulto.
    const lift = (arm.lift = Math.max(this.palmLift(arm) * guard, arm.lift * 0.85));
    if (lift > 1e-4) {
      t.palm.addScaledVector(_nd, -lift);
      this.wrist(t, _t);
    }

    // Codo: cinemática inversa de dos huesos.
    pos(arm.upper, _a);
    pos(arm.lower, _b);
    pos(arm.hand, _c);
    const l1 = _a.distanceTo(_b);
    const l2 = _b.distanceTo(_c);
    _u.subVectors(_t, _a);
    const dist = THREE.MathUtils.clamp(_u.length(), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
    arm.miss = _u.length() - dist;
    _u.normalize();
    _v.copy(t.pole).addScaledVector(_u, -t.pole.dot(_u));
    if (_v.lengthSq() < 1e-8) _v.set(0, -1, 0).addScaledVector(_u, -_u.y);
    _v.normalize();
    const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    _e.copy(_a).addScaledVector(_u, l1 * cosA).addScaledVector(_v, l1 * sinA);
    if (this.ground) this.clearGround(arm, _a, _u, _v, l1 * cosA, l1 * sinA, _a.clone().addScaledVector(_u, dist));
    aim(arm.upper, _b.clone().sub(_a), _e.clone().sub(_a));
    pos(arm.hand, _c);
    const reach = _a.clone().addScaledVector(_u, dist);
    aim(arm.lower, _c.clone().sub(_e), reach.sub(_e));

    // Mano: base actual (dedos, a través de los nudillos, palma) → deseada.
    this.handBasis(arm, _f, _n, _u);
    _m1.makeBasis(_f, _n, _u);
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
    const flat = t.flat;
    const lerp = THREE.MathUtils.lerp;
    // Con las yemas: nudillos un poco arriba y puntas dobladas contra la
    // piedra, más con la fuerza. Con la palma abierta: los dedos se estiran
    // planos (apenas para atrás al apretar) y se separan como un abanico.
    // (Con las yemas y fuerza, arqueados: se ve que empuja; sin fuerza,
    // apenas doblados, que no quede una garra.)
    const knuckle = lerp(-0.03 - 0.2 * t.press, -0.04 - 0.08 * t.press, flat);
    const tips = lerp(0.07 + 0.25 * t.press, 0.03, flat);
    const spread = contact * flat * (0.08 + 0.07 * t.press);
    // De qué lado de `_x` está el índice (cambia con la mano).
    const idxSide = Math.sign(_a.subVectors(pos(arm.index1, _a), pos(arm.pinky1, _b)).dot(_x)) || 1;
    for (let j = 0; j < arm.fingers.length; j++) {
      const chain = arm.fingers[j];
      const lift = t.lift[j] ?? 0;
      const c = contact * (1 - lift);
      // Cada dedo distinto: el meñique se dobla más que el índice.
      const tipsJ = tips * (0.85 + 0.1 * j);
      const fan = idxSide * ((1.5 - j) / 1.5) * spread;
      // La piedra bajo este dedo: un rayo donde va a quedar su punta da la
      // curvatura que le toca (cada dedo cae en un lugar distinto, más con
      // la palma abierta, y la piedra no es pareja).
      const bendJ = this.fingerBend(chain, fan, t.bend);
      let bend = 0;
      for (let k = 0; k < chain.length - 1; k++) {
        const cur = pos(chain[k + 1], new THREE.Vector3()).sub(pos(chain[k], _a));
        if (cur.lengthSq() < 1e-12) continue;
        const len = cur.length();
        cur.normalize();
        const lat = THREE.MathUtils.clamp(cur.dot(_x) + fan, -0.5, 0.5);
        const free = lerp(t.curl * (k === 0 ? 0.6 : 1), FIST[Math.min(k, FIST.length - 1)], t.fist ?? 0);
        bend += lerp(free, k === 0 ? knuckle : tipsJ, c);
        if (k === 0) bend -= lift * 0.35 * contact; // se despega un poco
        const want = _fd.clone().multiplyScalar(Math.cos(bend)).addScaledVector(_nd, Math.sin(bend));
        want.multiplyScalar(Math.sqrt(1 - lat * lat)).addScaledVector(_x, lat);
        // Ninguna falange se mete en la piedra. Las del medio y la punta,
        // además, bajan hasta tocarla (los dedos se apoyan, no quedan al
        // aire); la primera también, con la palma abierta.
        // Que se despegue un dedo no lo deja meterse: lo que no entra en la
        // piedra se corrige con toda la mano apoyada.
        const r = FINGER_R[Math.min(k, FINGER_R.length - 1)];
        this.onStone(_a, want, len, contact, k > 0 ? 1 - lift : flat * (1 - lift), bendJ, r);
        // Y cada falange, además, contra la piedra real.
        this.outOfStone(_a, want, len, guard, r);
        aim(chain[k], cur, want);
      }
    }
    // Pulgar: su dirección de reposo, corregida para no meterse en la piedra.
    // Sale al costado de la palma, donde la aproximación del plano curvado ya
    // no sirve: no se lo "acuesta" sobre ese plano (lo doblaba de más), solo
    // se lo levanta si se mete en la piedra real. Cada falange se aparta como
    // mucho THUMB_MAX de su pose natural (no hay ganchos ni pulgares doblados
    // para atrás) y la corrección se suaviza entre cuadros (no salta).
    arm.hand.getWorldQuaternion(_qh);
    _qhi.copy(_qh).invert();
    // En el puño, el pulgar se cruza sobre el índice y el medio, del lado de la palma.
    const fist = t.fist ?? 0;
    // Por delante de los dedos doblados (sobre la segunda falange del índice
    // y el medio, del lado de afuera), no adentro del puño.
    let over: THREE.Vector3 | null = null;
    if (fist > 0.01) {
      const m = arm.fingers[1], ix = arm.fingers[0];
      over = pos(m[1], new THREE.Vector3()).add(pos(m[Math.min(2, m.length - 1)], _b)).add(pos(ix[1], _b)).add(pos(ix[Math.min(2, ix.length - 1)], _b)).multiplyScalar(0.25);
      over.addScaledVector(_nd, 0.035);
    }
    for (let k = 0; k < arm.thumb.length - 1; k++) {
      const cur = pos(arm.thumb[k + 1], new THREE.Vector3()).sub(pos(arm.thumb[k], _a));
      if (cur.lengthSq() < 1e-12) continue;
      const len = cur.length();
      cur.normalize();
      const want = cur.clone();
      if (over) want.lerp(_b.copy(over).sub(_a).normalize(), fist * (k === 0 ? 0.55 : 0.85)).normalize();
      // Apoyada, el pulgar también empuja: se acerca a la piedra (a lo largo
      // de ella, apenas hacia adentro) y lo que no entra lo corrige
      // outOfStone. Siempre igual mientras la mano apoya: si dependía de la
      // fuerza, al aflojar volvía a su pose de reposo y se despegaba a ratos.
      const use = contact * (1 - fist);
      if (use > 0.01) {
        _b.copy(want).addScaledVector(_nd, -want.dot(_nd)).addScaledVector(_nd, 0.3);
        if (_b.lengthSq() > 1e-6) want.lerp(_b.normalize(), use * (k === 0 ? 0.5 : 0.8)).normalize();
        // Empuja con la yema: la punta, algo doblada hacia la piedra (más con fuerza).
        if (k === 2) want.lerp(_nd, (0.2 + 0.2 * t.press) * use).normalize();
      }
      this.onStone(_a, want, len, contact, 0, t.bend, THUMB_R);
      this.outOfStone(_a, want, len, guard, THUMB_R);
      const turn = cur.angleTo(want);
      // (Apoyado, algo más de margen: con el tope de reposo a veces no
      // llegaba a la piedra y quedaba en el aire.)
      const max = THUMB_MAX + fist * 1.4 + use * 0.3;
      if (turn > max) {
        _q.setFromUnitVectors(cur, want);
        want.copy(cur).applyQuaternion(_qId.identity().slerp(_q, max / turn));
      }
      // Suavizado, en coordenadas de la mano (la mano sí sigue a la piedra al instante).
      const local = want.clone().applyQuaternion(_qhi);
      const prev = arm.thumbPrev[k];
      if (prev) local.copy(prev.lerp(local, 0.35).normalize());
      arm.thumbPrev[k] = local.clone();
      want.copy(local).applyQuaternion(_qh);
      aim(arm.thumb[k], cur, want);
    }
  }

  /**
   * El codo (`_e`) gira alrededor de la línea hombro–muñeca (`_u`) lo menos
   * posible para que el brazo y el antebrazo queden fuera del terreno. Lo
   * que gira se suaviza entre cuadros (no salta de un lado al otro).
   */
  private clearGround(arm: Arm, a: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, along: number, out: number, w: THREE.Vector3): void {
    const ground = this.ground!;
    const MARGIN = 0.045; // radio del brazo y algo más
    const p = new THREE.Vector3();
    const clear = (e: THREE.Vector3): number => {
      let c = Infinity;
      for (const k of [0.5, 1]) {
        p.lerpVectors(a, e, k);
        c = Math.min(c, p.y - ground(p.x, p.z));
      }
      // El antebrazo, menos cerca de la muñeca (la mano sí apoya en el suelo).
      for (const k of [0.3, 0.6]) {
        p.lerpVectors(e, w, k);
        c = Math.min(c, p.y - ground(p.x, p.z) + MARGIN * k * 0.8);
      }
      return c;
    };
    const side = new THREE.Vector3().crossVectors(u, v);
    const e = new THREE.Vector3();
    const at = (ang: number) => e.copy(a).addScaledVector(u, along).addScaledVector(v, out * Math.cos(ang)).addScaledVector(side, out * Math.sin(ang));
    let bestAng = 0;
    let bestC = clear(at(0));
    if (bestC < MARGIN) {
      for (let k = 1; k <= 12; k++) {
        let found = false;
        for (const sg of [1, -1]) {
          const ang = sg * k * 0.2;
          const c = clear(at(ang));
          if (c > bestC + 1e-4) {
            bestC = c;
            bestAng = ang;
          }
          if (c >= MARGIN) found = true;
        }
        if (found) break;
      }
    }
    arm.elbowTurn += (bestAng - arm.elbowTurn) * 0.35;
    if (Math.abs(arm.elbowTurn) < 1e-4) return;
    at(arm.elbowTurn);
    _e.copy(e);
  }

  /**
   * Cuánto hay que levantar la mano (m, a lo largo de la normal de la palma)
   * para que ningún punto de la piel de la palma (medida en `measurePalms`)
   * quede metido en la piedra real. Usa `_t`, `_fd` y `_nd` (los deja `wrist`).
   */
  private palmLift(arm: Arm): number {
    if (!this.patch) return 0;
    _x.crossVectors(_fd, _nd).normalize();
    _out.copy(_nd).negate();
    let lift = 0;
    for (const p of arm.palmPts) {
      // Donde va a quedar ese punto de la piel con la mano en su lugar.
      const pt = _g.copy(_t).addScaledVector(_fd, p.x).addScaledVector(_nd, p.y).addScaledVector(_x, p.z);
      const hit = this.patch.cast(_d.copy(pt).addScaledVector(_out, 0.15), _in.copy(_out).negate(), 0.3, _hp);
      if (!hit) continue;
      const h = _d.subVectors(pt, hit).dot(_out);
      lift = Math.max(lift, PALM_GAP - h);
    }
    return Math.min(lift, 0.1);
  }

  /**
   * Curvatura de la piedra bajo un dedo (1/m): la superficie se aproxima,
   * como en `onStone`, con el plano de la palma curvado; acá se mide justo
   * donde va a quedar la punta de ese dedo. Sin piedra, `fallback`.
   */
  private fingerBend(chain: THREE.Bone[], fan: number, fallback: number): number {
    if (!this.patch) return fallback;
    let len = 0;
    for (let k = 0; k < chain.length - 1; k++) len += pos(chain[k + 1], _g).distanceTo(pos(chain[k], _hp));
    pos(chain[1], _g).sub(pos(chain[0], _hp)).normalize();
    const lat = THREE.MathUtils.clamp(_g.dot(_x) + fan, -0.5, 0.5);
    // Donde cae la punta, sobre el plano de la palma.
    _g.copy(_fd).multiplyScalar(Math.sqrt(1 - lat * lat)).addScaledVector(_x, lat);
    pos(chain[0], _hp).addScaledVector(_g, len * 0.9);
    _hp.addScaledVector(_out, -_hp.clone().sub(_p0).dot(_out));
    const u = _hp.clone().sub(_p0);
    const r2 = u.dot(_fd) ** 2 + u.dot(_x) ** 2;
    if (r2 < 1e-4) return fallback;
    const hit = this.patch.cast(_g.copy(_hp).addScaledVector(_out, 0.15), _in.copy(_out).negate(), 0.4, _e);
    if (!hit) return fallback;
    // Altura de la piedra ahí, sobre el plano: h = -bend·r²/2.
    const h = _d.subVectors(hit, _p0).dot(_out);
    return THREE.MathUtils.clamp((-2 * h) / r2, -10, 40);
  }

  /**
   * Si la falange (su punta o su mitad) queda a menos de `r` de la superficie
   * real de la piedra, la levanta lo justo. Rayos desde afuera, a lo largo de
   * la normal de la palma.
   */
  private outOfStone(joint: THREE.Vector3, dir: THREE.Vector3, len: number, contact: number, r: number): void {
    if (contact <= 0 || !this.patch) return;
    for (const f of [1, 0.5]) {
      const pt = _end.copy(joint).addScaledVector(dir, len * f);
      const hit = this.patch.cast(_d.copy(pt).addScaledVector(_out, 0.15), _in.copy(_out).negate(), 0.3, _hp);
      if (!hit) continue;
      const h = _d.subVectors(pt, hit).dot(_out);
      if (h >= r) continue;
      // Subir ese punto hasta `r` equivale a subir la punta (r - h) / f.
      const end = pt.copy(joint).addScaledVector(dir, len).addScaledVector(_out, ((r - h) / f) * contact);
      dir.subVectors(end, joint).normalize();
    }
  }

  /**
   * Corrige la dirección de una falange que sale de `joint` y mide `len`
   * para que su punta quede a `r` (el radio del dedo) sobre la piedra: nunca
   * adentro y, según `drape` (0..1), tampoco en el aire.
   */
  private onStone(joint: THREE.Vector3, dir: THREE.Vector3, len: number, contact: number, drape: number, bend: number, r: number): void {
    if (contact <= 0) return;
    const end = _end.copy(joint).addScaledVector(dir, len);
    const d = _d.subVectors(end, _p0);
    const u = d.dot(_fd), w = d.dot(_x);
    const height = d.dot(_out) + 0.5 * bend * (u * u + w * w);
    const gap = r - height;
    const k = gap > 0 ? 1 : drape;
    if (k <= 0) return;
    end.addScaledVector(_out, gap * contact * k);
    dir.subVectors(end, joint).normalize();
  }
}
