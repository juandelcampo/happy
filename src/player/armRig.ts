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
/** El pulgar es más grueso: lo que tiene que quedar por encima de la piedra (m). */
const THUMB_R = 0.013;
/** Lo más que se aparta cada falange del pulgar de su pose natural (rad). */
const THUMB_MAX = (35 * Math.PI) / 180;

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
const _qh = new THREE.Quaternion();
const _qhi = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _out = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _end = new THREE.Vector3();
const _d = new THREE.Vector3();
const _in = new THREE.Vector3();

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
  private meshes: THREE.SkinnedMesh[] = [];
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
  private wear = { uDirt: { value: new THREE.Vector2() }, uWound: { value: new THREE.Vector2() }, uPale: { value: 0 }, uDirtFloor: { value: 0 } };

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
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.wear, { uBoneRegion: { value: region } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
uniform vec3 uBoneRegion[${region.length}];
attribute float aPalm;
attribute vec2 aNail;
varying vec3 vRegion;
varying vec3 vRest;
varying float vPalm;
varying vec2 vNail;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vRest = position;
vPalm = aPalm;
vNail = aNail;
vRegion = uBoneRegion[int(skinIndex.x)] * skinWeight.x + uBoneRegion[int(skinIndex.y)] * skinWeight.y
        + uBoneRegion[int(skinIndex.z)] * skinWeight.z + uBoneRegion[int(skinIndex.w)] * skinWeight.w;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform vec2 uDirt;
uniform vec2 uWound;
uniform float uPale;
uniform float uDirtFloor;
varying float vPalm;
varying vec2 vNail;
varying vec3 vRegion;
varying vec3 vRest;
float wHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float wNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wHash(i), wHash(i + vec3(1,0,0)), f.x), mix(wHash(i + vec3(0,1,0)), wHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(wHash(i + vec3(0,0,1)), wHash(i + vec3(1,0,1)), f.x), mix(wHash(i + vec3(0,1,1)), wHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
// Piel: más pálida (menos saturada y un poco más clara, apenas fría).
float wLum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
diffuseColor.rgb = mix(diffuseColor.rgb, wLum * vec3(1.1, 1.04, 1.02), uPale);
// La malla viene ×100: q queda en unidades de ~1,3 mm. Manchas de tierra de
// 2-3 cm, heridas más finas.
vec3 q = vRest * 100.0;
float wHand = vRegion.x;
float wSide = clamp(vRegion.z, 0.0, 1.0);
float wDirt = mix(uDirt.x, uDirt.y, wSide);
float wWound = mix(uWound.x, uWound.y, wSide);
float dn = wNoise(q * 0.05) * 0.55 + wNoise(q * 0.2) * 0.3 + wNoise(q * 0.8) * 0.15;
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
float wWet = smoothstep(1.0 - bReach, 1.0 - bReach + 0.06, bn);
float wDried = smoothstep(1.0 - bReach * 1.5, 1.0 - bReach * 1.5 + 0.12, bn) * (1.0 - wWet);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.018, 0.014), wDried * 0.7);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.006, 0.006), wWet);
// Muy destrozadas: la piel se levanta y se pela (borde pálido), abajo la
// carne viva y, en lo peor (yemas, nudillos, palma), asoma el hueso.
float gDeep = smoothstep(0.55, 1.0, wWound) * wHand;
float gn2 = wNoise(q * 0.09 + 21.7) * 0.65 + wNoise(q * 0.35 + 4.2) * 0.35;
float rawReach = gDeep * mix(0.25, 0.7, bWhere);
float gRaw = smoothstep(1.0 - rawReach, 1.0 - rawReach + 0.05, gn2);
float gPeel = smoothstep(1.0 - rawReach - 0.08, 1.0 - rawReach - 0.02, gn2) * (1.0 - gRaw);
float boneReach = smoothstep(0.8, 1.0, wWound) * wHand * mix(0.06, 0.4, max(clamp(vRegion.y, 0.0, 1.0), vPalm * 0.5));
float gBone = smoothstep(1.0 - boneReach, 1.0 - boneReach + 0.04, wNoise(q * 0.2 + 13.0)) * gRaw;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.66, 0.55), gPeel * 0.8);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.035, 0.045), gRaw);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.82, 0.7), gBone);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.3, wWet);
roughnessFactor = mix(roughnessFactor, 0.22, gRaw * (1.0 - gBone));
roughnessFactor = mix(roughnessFactor, 0.5, gBone);`);
    };
    mat.customProgramCacheKey = () => 'arm-wear';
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

  /** Ángulo de cada codo (°, 180 = estirado), para depurar. */
  elbowDeg(): number[] {
    return this.arms.map((arm) => {
      pos(arm.upper, _a);
      pos(arm.lower, _b);
      pos(arm.hand, _c);
      return THREE.MathUtils.radToDeg(_a.sub(_b).angleTo(_c.sub(_b)));
    });
  }

  private stone: THREE.Object3D | null = null;
  private stoneRay = new THREE.Raycaster();

  /**
   * `targets[0]` es la mano izquierda, `targets[1]` la derecha. `stone`, la
   * malla de la piedra: el pulgar se mide contra ella de verdad.
   */
  solve(targets: HandTarget[], stone: THREE.Object3D | null = null): void {
    this.stone = stone;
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
    // Sale al costado de la palma, donde la aproximación del plano curvado ya
    // no sirve: no se lo "acuesta" sobre ese plano (lo doblaba de más), solo
    // se lo levanta si se mete en la piedra real. Cada falange se aparta como
    // mucho THUMB_MAX de su pose natural (no hay ganchos ni pulgares doblados
    // para atrás) y la corrección se suaviza entre cuadros (no salta).
    arm.hand.getWorldQuaternion(_qh);
    _qhi.copy(_qh).invert();
    for (let k = 0; k < arm.thumb.length - 1; k++) {
      const cur = pos(arm.thumb[k + 1], new THREE.Vector3()).sub(pos(arm.thumb[k], _a));
      if (cur.lengthSq() < 1e-12) continue;
      const len = cur.length();
      cur.normalize();
      const want = cur.clone();
      this.onStone(_a, want, len, contact, false, t.bend);
      this.outOfStone(_a, want, len, contact, THUMB_R);
      const turn = cur.angleTo(want);
      if (turn > THUMB_MAX) {
        _q.setFromUnitVectors(cur, want);
        want.copy(cur).applyQuaternion(_qId.identity().slerp(_q, THUMB_MAX / turn));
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
   * Si la falange (su punta o su mitad) queda a menos de `r` de la superficie
   * real de la piedra, la levanta lo justo. Rayos desde afuera, a lo largo de
   * la normal de la palma.
   */
  private outOfStone(joint: THREE.Vector3, dir: THREE.Vector3, len: number, contact: number, r: number): void {
    if (contact <= 0 || !this.stone) return;
    for (const f of [1, 0.5]) {
      const pt = _end.copy(joint).addScaledVector(dir, len * f);
      this.stoneRay.set(_d.copy(pt).addScaledVector(_out, 0.15), _in.copy(_out).negate());
      this.stoneRay.far = 0.3;
      const hit = this.stoneRay.intersectObject(this.stone, false)[0];
      if (!hit) continue;
      const h = _d.subVectors(pt, hit.point).dot(_out);
      if (h >= r) continue;
      // Subir ese punto hasta `r` equivale a subir la punta (r - h) / f.
      const end = pt.copy(joint).addScaledVector(dir, len).addScaledVector(_out, ((r - h) / f) * contact);
      dir.subVectors(end, joint).normalize();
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
