// Las cosas del camino (dónde: propPlaces.ts). Carga los modelos de
// public/models/props/ (tools/props.mjs), los lleva a su tamaño, los apoya en
// el suelo y los deja estorbar donde hace falta. Lejos, no se dibujan.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Physics } from '../physics.ts';
import type { PropKey } from './propCredits.gen.ts';
import { type Resolved, computeBlockers, groundUnder, resolvePlaces } from './propPlaces.ts';
import { heightAt } from './terrain.ts';

/** m: más lejos que esto no se dibujan (la niebla ya los tapó). */
const FAR = 220;

/** Partes que sobran de algunos modelos (el piso blanco de la foto de Sketchfab). */
const HIDE: Partial<Record<PropKey, RegExp>> = {
  houseViking: /plane|ground|floor/i,
  bird: /flower|stem|flor/i,
};

let loader: GLTFLoader | null = null;
const cache = new Map<PropKey, Promise<THREE.Group>>();

export function loadProp(key: PropKey): Promise<THREE.Group> {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  let p = cache.get(key);
  if (!p) {
    p = loader.loadAsync(`${import.meta.env.BASE_URL}models/props/${key}.glb`).then((g) => prepare(key, g.scene));
    cache.set(key, p);
  }
  return p;
}

/**
 * Un modelo listo para copiar: centrado en x/z, apoyado en y = 0, con
 * materiales que reciben la luz del juego (algunos vienen "sin luz", y de
 * noche brillarían) y sin vidrios caros.
 */
function prepare(key: PropKey, scene: THREE.Group): THREE.Group {
  const hide = HIDE[key];
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (hide && hide.test(o.name)) o.visible = false;
    if (!m.isMesh) return;
    if ((m as unknown as THREE.LineSegments).isLine || (m as unknown as THREE.Points).isPoints) {
      o.visible = false;
      return;
    }
    m.castShadow = m.receiveShadow = true;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const fixed = mats.map((mat) => {
      const b = mat as THREE.MeshBasicMaterial & THREE.MeshPhysicalMaterial;
      if (b.type === 'MeshBasicMaterial') {
        return new THREE.MeshStandardMaterial({ map: b.map, color: b.color, roughness: 0.9, metalness: 0, transparent: b.transparent, opacity: b.opacity, alphaTest: b.alphaTest, side: b.side });
      }
      if (b.type === 'MeshPhysicalMaterial' && b.transmission > 0) {
        return new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.35, depthWrite: false });
      }
      // Sin mapa de entorno, el metal no tiene qué reflejar y se ve negro
      // (glTF pone metal = 1 cuando el modelo no dice nada): casi nada es metal pulido acá.
      const s = mat as THREE.MeshStandardMaterial;
      if (s.isMeshStandardMaterial) s.metalness = Math.min(s.metalness, 0.2);
      return mat;
    });
    m.material = Array.isArray(m.material) ? fixed : fixed[0];
  });
  scene.updateMatrixWorld(true);
  // Sin lo escondido, para medir.
  const box = new THREE.Box3();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !visibleUp(m)) return;
    // Con esqueleto (las ruinas egipcias): la forma la dan los huesos, no la geometría sola.
    const sk = m as unknown as THREE.SkinnedMesh;
    if (sk.isSkinnedMesh) {
      sk.computeBoundingBox();
      box.union(sk.boundingBox!.clone().applyMatrix4(m.matrixWorld));
      return;
    }
    m.geometry.computeBoundingBox();
    box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
  });
  const c = box.getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  scene.position.set(-c.x, -box.min.y, -c.z);
  holder.add(scene);
  holder.userData.size = box.getSize(new THREE.Vector3());
  let skinned = false;
  scene.traverse((o) => (skinned ||= (o as THREE.SkinnedMesh).isSkinnedMesh === true));
  holder.userData.skinned = skinned;
  return holder;
}

/**
 * Un laguito: agua quieta en una forma despareja (de lado más largo 1), y
 * alrededor la tierra mojada, más oscura. Apoyado en y = 0, como los modelos.
 */
/**
 * Mugre: manchas (ruido en el espacio del modelo) y tierra que sube desde
 * las patas. `h`: alto (m); `base`: altura del piso del objeto en el mundo.
 */
function dirty(mat: THREE.MeshStandardMaterial, amount: number, h: number, base: { value: number }): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.dirtAmt = { value: amount };
    sh.uniforms.dirtH = { value: h };
    sh.uniforms.dirtBase = base;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDirtP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDirtP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vDirtP;
        uniform float dirtAmt;
        uniform float dirtH;
        uniform float dirtBase;
        float dHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        float dNoise(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(dHash(i), dHash(i + vec3(1, 0, 0)), f.x), mix(dHash(i + vec3(0, 1, 0)), dHash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(dHash(i + vec3(0, 0, 1)), dHash(i + vec3(1, 0, 1)), f.x), mix(dHash(i + vec3(0, 1, 1)), dHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 q = vec3(vDirtP.x, vDirtP.y - dirtBase, vDirtP.z) / dirtH;
          float blot = smoothstep(0.45, 0.8, dNoise(q * 6.0) * 0.65 + dNoise(q * 23.0) * 0.35);
          float low = 1.0 - smoothstep(0.0, 0.35, q.y);
          float d = clamp((blot * 0.55 + low * 0.6) * dirtAmt, 0.0, 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.36, 0.28), d);
        }`,
      );
  };
}

/** El agua: oscura, lisa, y con el color del cielo encima (no hay reflejos de verdad: Props.update). */
const WATER = new THREE.MeshStandardMaterial({ color: 0x0b1416, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.94, side: THREE.DoubleSide });

function lake(): THREE.Group {
  const outline = (grow: number) => {
    const s = new THREE.Shape();
    const n = 28;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = (1 + 0.09 * Math.sin(a * 3 + 0.7) + 0.05 * Math.sin(a * 5 + 2.1)) * 0.5 + grow;
      const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.66;
      if (i === 0) s.moveTo(x, z);
      else s.lineTo(x, z);
    }
    return new THREE.ShapeGeometry(s, 4).rotateX(Math.PI / 2);
  };
  const g = new THREE.Group();
  const wet = new THREE.Mesh(outline(0.09), new THREE.MeshStandardMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
  wet.position.y = 0.01;
  wet.receiveShadow = true;
  const water = new THREE.Mesh(outline(0), WATER);
  water.position.y = 0.02;
  water.receiveShadow = true;
  g.add(wet, water);
  g.userData.size = new THREE.Vector3(1, 0.02, 0.66);
  return g;
}

function visibleUp(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

export class Props {
  readonly group = new THREE.Group();
  private items: { r: Resolved; obj: THREE.Object3D | null }[] = [];
  /** Las que van apoyadas sobre algo (no sobre el suelo): dónde. */
  private perched = new Map<string, { x: number; y: number; z: number }>();

  constructor() {
    const list = resolvePlaces();
    computeBlockers(list);
    for (const r of list) {
      const item = { r, obj: null as THREE.Object3D | null };
      this.items.push(item);
      const key = r.place.key;
      if (key === 'lake') {
        item.obj = this.place(r, lake());
        this.group.add(item.obj);
        continue;
      }
      loadProp(key)
        .then((model) => {
          item.obj = this.place(r, model);
          this.group.add(item.obj);
        })
        .catch((e) => console.warn(`objeto ${r.place.key}:`, e));
    }
  }

  private place(r: Resolved, model: THREE.Group): THREE.Object3D {
    const p = r.place;
    const size = model.userData.size as THREE.Vector3;
    const ref = p.byHeight ? size.y : Math.max(size.x, size.y, size.z);
    const k = p.size / Math.max(1e-6, ref);
    const obj = new THREE.Group();
    const inner = r.place.key === 'lake' ? model : model.userData.skinned ? (cloneSkinned(model) as THREE.Group) : model.clone(true);
    inner.scale.setScalar(k);
    // Dónde está el piso del objeto (en el mundo), para la mugre: se completa al apoyarlo.
    const dirtBase = { value: 0 };
    if (p.color !== undefined || p.dirt) {
      const h = (model.userData.size as THREE.Vector3).y * k;
      inner.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const paint = (mat: THREE.Material) => {
          const c = (mat as THREE.MeshStandardMaterial).clone();
          if (p.color !== undefined) c.color.setHex(p.color);
          if (p.dirt) dirty(c, p.dirt, h, dirtBase);
          return c;
        };
        m.material = Array.isArray(m.material) ? m.material.map(paint) : paint(m.material);
      });
    }
    if (p.plastic !== undefined) {
      inner.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const shine = (mat: THREE.Material) => {
          const c = (mat as THREE.MeshStandardMaterial).clone();
          c.map = c.roughnessMap = c.metalnessMap = null;
          c.color.setHex(p.plastic!);
          c.roughness = 0.45;
          c.metalness = 0;
          return c;
        };
        m.material = Array.isArray(m.material) ? m.material.map(shine) : shine(m.material);
      });
    }
    if (p.bright) {
      inner.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const lift = (mat: THREE.Material) => {
          const c = (mat as THREE.MeshStandardMaterial).clone();
          c.color.multiplyScalar(p.bright!);
          return c;
        };
        m.material = Array.isArray(m.material) ? m.material.map(lift) : lift(m.material);
      });
    }
    // Volcado alrededor de su base.
    const tilt = new THREE.Group();
    tilt.rotation.set(p.tilt?.[0] ?? 0, 0, p.tilt?.[1] ?? 0);
    tilt.add(inner);
    obj.add(tilt);
    const radius = Math.max(size.x, size.z) * k * 0.4;
    // Sobre piso aplanado: la altura media (lo que queda es el relieve fino); si no, lo más bajo de la huella.
    const on = this.perched.get(p.key);
    const ground = on ? on.y : p.pad ? (groundUnder(r.x, r.z, radius) + heightAt(r.x, r.z)) / 2 : groundUnder(r.x, r.z, radius);
    obj.position.set(r.x, ground - (p.sink ?? 0), r.z);
    dirtBase.value = obj.position.y;
    // El modelo mira hacia +Z: girarlo para que mire hacia `yaw` (0 = −Z).
    obj.rotation.y = r.yaw + Math.PI;
    obj.userData.model = model;
    obj.updateMatrixWorld(true);
    obj.matrixAutoUpdate = false;
    obj.traverse((o) => (o.matrixAutoUpdate = false));
    return obj;
  }

  /**
   * Apoya `key` sobre el punto de `tops` más cercano a donde estaba (la
   * cima de una roca grabada): queda encima, no en el suelo.
   */
  perch(key: PropKey, tops: { x: number; y: number; z: number }[]): void {
    const it = this.items.find((i) => i.r.place.key === key);
    if (!it || !tops.length) return;
    const t = tops.reduce((a, b) => (Math.hypot(b.x - it.r.x, b.z - it.r.z) < Math.hypot(a.x - it.r.x, a.z - it.r.z) ? b : a));
    this.perched.set(key, t);
    it.r = { ...it.r, x: t.x, z: t.z };
    if (it.obj) {
      this.group.remove(it.obj);
      const model = it.obj.userData.model as THREE.Group;
      it.obj = this.place(it.r, model);
      this.group.add(it.obj);
    }
  }

  /** Cuerpos fijos para que la piedra no los atraviese. */
  addColliders(ph: Physics): void {
    const R = ph.R;
    for (const { r } of this.items) {
      const b = r.place.block;
      if (!b) continue;
      const y = groundUnder(r.x, r.z, b);
      ph.world.createCollider(R.ColliderDesc.cylinder(1.2, b).setTranslation(r.x, y + 1, r.z).setFriction(0.8));
    }
  }

  /** Desarrollo: dónde quedó cada cosa y si ya cargó. */
  list(): { key: string; x: number; z: number; y: number; size: number; loaded: boolean }[] {
    return this.items.map(({ r, obj }) => ({ key: r.place.key, x: r.x, z: r.z, y: obj ? obj.position.y : 0, size: r.place.size, loaded: !!obj }));
  }

  /** Por cuadro: lejos, no se dibujan. `sky`: el color de la niebla, que el agua refleja. */
  update(cam: THREE.Vector3, sky?: THREE.Color): void {
    if (sky) WATER.emissive.copy(sky).multiplyScalar(0.55);
    for (const it of this.items) {
      if (!it.obj) continue;
      const d = Math.hypot(it.r.x - cam.x, it.r.z - cam.z);
      it.obj.visible = d < FAR;
    }
  }
}
