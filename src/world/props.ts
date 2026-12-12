// Las cosas del camino (dónde: propPlaces.ts). Carga los modelos de
// public/models/props/ (tools/props.mjs), los lleva a su tamaño, los apoya en
// el suelo y los deja estorbar donde hace falta. Lejos, no se dibujan.

import * as THREE from 'three';
import { loadTexture } from '../render/bitmapTexture.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Physics } from '../physics.ts';
import type { PropKey } from './propCredits.gen.ts';
import { type Resolved, computeBlockers, groundUnder, resolvePlaces } from './propPlaces.ts';
import { POOL, poolSite, poolWobble } from './pool.ts';
import { heightAt, terrain } from './terrain.ts';
import { brDeck } from './massif.ts';
import { P as CFG } from '../config.ts';
import { slabModel } from './scene.ts';

/** m: más lejos que esto no se dibujan (la niebla ya los tapó). */
const FAR = 220;
/** s: lo que tarda en salir de la bruma lo que tiene `reveal`. */
const REVEAL_SECONDS = 5;

/** Partes que sobran de algunos modelos (el piso blanco de la foto de Sketchfab). */
const HIDE: Partial<Record<PropKey, RegExp>> = {
  houseViking: /plane|ground|floor/i,
  bird: /flower|stem|flor/i,
  solarPanel: /floor/i,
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
    if (key === 'solarPanel' && !Array.isArray(m.material)) solarSkin(m.material as THREE.MeshStandardMaterial);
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
    // Con los vértices de verdad: la caja de la geometría, girada, es más
    // grande que el modelo (y lo dejaba flotando o más chico).
    box.union(new THREE.Box3().setFromObject(m, true));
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
 * El panel solar del pico (la luz de lejos: main.ts). En la textura, la cara
 * es una mancha de 200 px, borrosa y azul de catálogo: se pinta acá, nítida a
 * cualquier distancia. Vidrio oscuro y liso (el sol le saca un brillo de
 * verdad), 4 × 3 módulos de 6 × 8 celdas, polvo y arena juntada abajo, una
 * celda lechosa. El resto (marco, caños, patas) queda aluminio gastado y sucio.
 */
function solarSkin(mat: THREE.MeshStandardMaterial): void {
  mat.metalness = 0;
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        float spH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float spN(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(spH(i), spH(i + vec2(1, 0)), f.x), mix(spH(i + vec2(0, 1)), spH(i + vec2(1, 1)), f.x), f.y);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // La cara, en la textura: u 46..237 px, v 279..462 px (de 512).
        vec2 fq = (vMapUv - vec2(0.0898, 0.5449)) / vec2(0.3731, 0.3574);
        float face = step(0.0, fq.x) * step(fq.x, 1.0) * step(0.0, fq.y) * step(fq.y, 1.0);
        float dust = spN(vMapUv * 90.0) * 0.6 + spN(vMapUv * 23.0) * 0.4;
        float glassRough = 0.55;
        if (face > 0.5) {
          vec2 mq = fq * vec2(4.0, 3.0), mf = fract(mq), mi = floor(mq);
          vec2 cq = mf * vec2(6.0, 8.0), cf = fract(cq), ci = floor(cq);
          // Celdas casi negras con un azul hondo, cada una apenas distinta.
          vec3 col = vec3(0.022, 0.03, 0.055) * (0.85 + 0.3 * spH(mi * 7.0 + ci));
          // La que se puso lechosa.
          if (mi == vec2(2.0, 1.0) && ci == vec2(3.0, 5.0)) col = vec3(0.16, 0.17, 0.19);
          // Los hilos de plata sobre cada celda, y el blanco de atrás entre celdas.
          float bus = step(abs(cf.x - 0.33), 0.018) + step(abs(cf.x - 0.67), 0.018);
          col = mix(col, vec3(0.32, 0.33, 0.35), 0.5 * min(bus, 1.0));
          float gap = 1.0 - step(0.04, cf.x) * step(cf.x, 0.96) * step(0.03, cf.y) * step(cf.y, 0.97);
          col = mix(col, vec3(0.42, 0.42, 0.4), gap * 0.8);
          // El marco de cada módulo.
          float rim = 1.0 - step(0.02, mf.x) * step(mf.x, 0.98) * step(0.015, mf.y) * step(mf.y, 0.985);
          col = mix(col, vec3(0.34, 0.33, 0.31), rim);
          // Polvo parejo, más en manchas, y la arena que se junta contra el borde de abajo.
          float sand = smoothstep(0.8, 1.0, fq.y) * (0.6 + 0.4 * spN(vMapUv * 160.0));
          float d = clamp(0.18 + 0.35 * smoothstep(0.45, 0.85, dust) + sand, 0.0, 1.0);
          col = mix(col, vec3(0.36, 0.3, 0.23), d * 0.75);
          diffuseColor.rgb = col;
          glassRough = mix(0.1, 0.7, d) + rim * 0.3;
        } else {
          // Aluminio gastado: sin el blanco de catálogo, opaco y con mugre.
          float l = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
          diffuseColor.rgb = mix(vec3(l), diffuseColor.rgb, 0.3) * vec3(0.5, 0.48, 0.44) * (0.75 + 0.35 * dust);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = glassRough;');
  };
  mat.customProgramCacheKey = () => 'solarPanel';
}

/**
 * El puente sin baranda: los vértices del pretil (a los costados, por
 * encima del tablero) bajan al tablero. En el espacio del modelo original
 * (x a lo largo, z de costado); `brDeck` es la altura del tablero ahí.
 */
function flattenParapet(model: THREE.Group): void {
  model.userData.flat = true;
  model.updateMatrixWorld(true);
  const scene = model.children[0];
  const toScene = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  const v = new THREE.Vector3();
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const M = new THREE.Matrix4().multiplyMatrices(toScene, m.matrixWorld), Mi = M.clone().invert();
    const pos = m.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(M);
      const top = brDeck(v.x);
      if (Math.abs(v.z) < 1.5 || v.y <= top + 0.02) continue;
      v.y = top;
      v.applyMatrix4(Mi);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    m.geometry.computeBoundingBox();
    m.geometry.computeBoundingSphere();
  });
}

/**
 * La roca de las paredes (terrainMesh.ts: marble_cliff_03) sobre un modelo:
 * proyectada desde los tres ejes en coordenadas del mundo, a la misma
 * escala que en la pared, así la casa parece tallada en la misma piedra.
 * `color`: el de la pared de al lado (como los vértices del terreno).
 * `own`: la textura del modelo, sólo su claro y oscuro (una estatua escaneada
 * trae ahí las grietas y los huecos), también como relieve de `relief` m.
 */
let cliffTex: { map: THREE.Texture; arm: THREE.Texture } | null = null;
export function cliffTextures(): { map: THREE.Texture; arm: THREE.Texture } {
  if (!cliffTex) {
    const tex = (name: string, srgb: boolean) => {
      const t = loadTexture(`${import.meta.env.BASE_URL}textures/${name}`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    cliffTex = { map: tex('marble_cliff_03_diff_1k.jpg', true), arm: tex('marble_cliff_03_arm_1k.jpg', false) };
  }
  return cliffTex;
}
export function carvedMaterial(color: THREE.Color, own: THREE.Texture | null = null, relief = 0): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
  if (own) {
    own.anisotropy = 8;
    mat.map = mat.bumpMap = own;
    mat.bumpScale = relief;
  }
  const { map, arm } = cliffTextures();
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.cliffMap = { value: map };
    sh.uniforms.cliffArm = { value: arm };
    // El color medio de la textura (lineal): aporta el detalle, el color lo pone `color`.
    sh.uniforms.cliffGain = { value: new THREE.Vector3(1 / 0.34, 1 / 0.216, 1 / 0.113) };
    sh.uniforms.cliffScale = { value: CFG.doreCliffScale };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCW;\nvarying vec3 vCN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvCN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCW;\nvarying vec3 vCN;\nuniform sampler2D cliffMap;\nuniform sampler2D cliffArm;\nuniform vec3 cliffGain;\nuniform float cliffScale;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec3 cw = pow(abs(normalize(vCN)) + 1e-3, vec3(4.0));
        cw /= cw.x + cw.y + cw.z;
        vec2 ux = vCW.zy / cliffScale, uy = vCW.xz / cliffScale, uz = vCW.xy / cliffScale;
        vec3 side = texture2D(cliffMap, ux).rgb * cw.x + texture2D(cliffMap, uy).rgb * cw.y + texture2D(cliffMap, uz).rgb * cw.z;
        float ao = texture2D(cliffArm, ux).r * cw.x + texture2D(cliffArm, uy).r * cw.y + texture2D(cliffArm, uz).r * cw.z;
        vec3 tRock = side * cliffGain * mix(1.0, ao, 0.8);
        vec3 over = max(tRock - 1.0, 0.0);
        tRock = min(tRock, vec3(1.0)) + over / (1.0 + over * 1.4);
        diffuseColor.rgb *= tRock;
        #ifdef USE_MAP
          // Su color no (trae la luz de la foto: un lado azul, el otro marrón).
          float own = sqrt(dot(texture2D(map, vMapUv).rgb, vec3(0.2126, 0.7152, 0.0722)));
          diffuseColor.rgb *= clamp(own / 0.33, 0.15, 1.9);
        #endif`,
      );
  };
  return mat;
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

/**
 * El agua del laguito: refleja de verdad lo que tiene alrededor (la pared,
 * el árbol, el cielo), movido por ondas chicas; de costado refleja casi
 * todo, mirando de arriba se ve lo hondo, y en la orilla se aclara hasta
 * desaparecer. El reflejo es chico (256²) y solo se calcula de cerca.
 */
const WATER_SHADER = {
  name: 'LakeWater',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color(0x0b1512) },
    uShallow: { value: new THREE.Color(0, 0, 0) },
    uPool: { value: 0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    uniform float uPool;
    varying vec4 vUv;
    varying vec2 vLake;
    varying vec3 vW;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      // La poza trae su distancia al borde en el uv; el laguito, en la forma.
      vLake = uPool > 0.5 ? (uv - 0.5) * 2.0 : position.xy / vec2(0.5, 0.33);
      vW = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec3 uDeep;
    uniform vec3 uShallow;
    uniform float uPool;
    varying vec4 vUv;
    varying vec2 vLake;
    varying vec3 vW;
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      // Ondas: unas olas chiquitas que no se repiten.
      vec2 wp = vW.xz * 3.0;
      float t = uTime;
      vec2 gr = vec2(cos(wp.x * 1.3 + t * 1.1) + 0.6 * cos(wp.x * 2.7 - wp.y * 1.1 + t * 1.7),
                     cos(wp.y * 1.7 - t * 0.9) + 0.6 * cos(wp.y * 2.3 + wp.x * 0.9 - t * 1.4));
      vec4 uv = vUv;
      uv.xy += gr * 0.012 * uv.w;
      vec3 refl = texture2DProj(tDiffuse, uv).rgb;
      vec3 n = normalize(vec3(-gr.x * 0.05, 1.0, -gr.y * 0.05));
      vec3 v = normalize(cameraPosition - vW);
      float fres = mix(0.35, 1.0, pow(1.0 - max(dot(n, v), 0.0), 3.0));
      vec3 col = mix(uDeep, refl * 0.92, fres);
      // La orilla: baja, se ve el fondo, y el agua se termina sin borde duro.
      float lr = length(vLake);
      float alpha = mix(1.0 - smoothstep(0.78, 1.0, lr), 1.0 - smoothstep(0.95, 1.0, lr), uPool);
      // La poza: transparente; se ve el fondo, más en lo bajo y mirando de arriba.
      // Lo hondo (el medio) tiñe más; de costado, refleja.
      float thick = mix(0.22, 0.72, 1.0 - lr * lr);
      float poolA = clamp(thick + (fres - 0.35) * 0.9, 0.0, 0.95);
      col = mix(col, col * 0.75 + uDeep * 0.6, smoothstep(0.6, 0.95, lr) * (1.0 - uPool));
      // La poza: turquesa lechoso; en la orilla, poco fondo: se ve la arena.
      col = mix(col, uShallow, smoothstep(0.6, 0.97, lr) * 0.25 * uPool);
      gl_FragColor = vec4(col, alpha * mix(0.96, poolA, uPool));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
/** Los laguitos que hay (para las ondas y el color de lo hondo por cuadro). */
const LAKES: Reflector[] = [];

/**
 * La sombra de contacto: la oscuridad suave justo donde algo toca el piso
 * (la que el sol no da, porque la tapa el mismo objeto). Sin ella, lo que
 * apoya parece suspendido.
 */
const CONTACT = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5, depthWrite: false });
CONTACT.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vC;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvC = position.xz * 2.0;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vC;')
    .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\nfloat cr = length(vC);\ndiffuseColor.a *= (1.0 - smoothstep(0.25, 1.0, cr)) * (1.0 - smoothstep(0.25, 1.0, cr));');
};
const CONTACT_GEO = new THREE.CircleGeometry(0.5, 28).rotateX(-Math.PI / 2);

/** La arena mojada de la orilla: se oscurece hacia el agua. */
const WET = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false });
WET.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vLake;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLake = position.xz / vec2(0.5, 0.33);');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vLake;')
    .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(0.9, 1.35, length(vLake));');
};

function lake(): THREE.Group {
  const outline = (grow: number, flat = true) => {
    const s = new THREE.Shape();
    const n = 48;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      // Una orilla despareja: bahías y una punta, no un óvalo.
      const r = (1 + 0.11 * Math.sin(a * 3 + 0.7) + 0.06 * Math.sin(a * 5 + 2.1) + 0.03 * Math.sin(a * 9 + 1.3)) * (0.5 + grow);
      const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.66;
      if (i === 0) s.moveTo(x, z);
      else s.lineTo(x, z);
    }
    // Acostada mirando arriba (la forma (x, y) queda en (x, −z)).
    const geo = new THREE.ShapeGeometry(s, 6);
    return flat ? geo.rotateX(-Math.PI / 2) : geo;
  };
  const g = new THREE.Group();
  const wet = new THREE.Mesh(outline(0.2), WET);
  wet.position.y = 0.012;
  wet.renderOrder = 1;
  // El espejo va en su plano (x, y) mirando +Z: acostado, mira arriba.
  const water = new Reflector(outline(0, false), { textureWidth: 256, textureHeight: 256, clipBias: 0.003, shader: WATER_SHADER });
  const wm = water.material as THREE.ShaderMaterial;
  wm.transparent = true;
  wm.depthWrite = false;
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.025;
  water.renderOrder = 2;
  water.userData.deep = [0.035, 0.06, 0.05];
  LAKES.push(water);
  g.add(wet, water);
  // Piedras en la orilla (roca partida, la de las lajas), algunas medio en el agua.
  void slabModel().then(({ geometry, material }) => {
    // Agrupadas en unos lugares de la orilla, con huecos (no un anillo).
    const spots: [number, number][] = [[0.35, 4], [2.3, 3], [4.4, 2]];
    const n = spots.reduce((k, [, c]) => k + c, 0);
    const stones = new THREE.InstancedMesh(geometry, material, n);
    let i = 0;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const [at, count] of spots)
    for (let j = 0; j < count; j++, i++) {
      const h = (k: number) => {
        const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
        return x - Math.floor(x);
      };
      const a = at + (j - (count - 1) / 2) * 0.22 + (h(1) - 0.5) * 0.12;
      const rr = (1 + 0.11 * Math.sin(a * 3 + 0.7) + 0.06 * Math.sin(a * 5 + 2.1)) * (0.5 + (h(2) - 0.3) * 0.08);
      const big = h(3) < 0.25 ? 0.07 : 0.03;
      const sx = big + h(4) * 0.03;
      sc.set(sx, sx * (0.45 + 0.2 * h(5)), sx * (0.7 + 0.3 * h(6)));
      v.set(Math.cos(a) * rr, sc.y * 0.6, -Math.sin(a) * rr * 0.66);
      q.setFromEuler(e.set(0, h(7) * Math.PI * 2, 0));
      stones.setMatrixAt(i, m.compose(v, q, sc));
    }
    stones.castShadow = stones.receiveShadow = true;
    g.add(stones);
  });
  g.userData.size = new THREE.Vector3(1, 0.02, 0.66);
  return g;
}

/**
 * La poza del oasis (pool.ts): el agua, turquesa lechoso y más clara donde
 * hay poco fondo, con su borde liso y despareja como la orilla; piedras de
 * caliza clara en la orilla y en lo bajo, y dos rocas grandes medio adentro
 * contra la pared.
 */
function poolWater(): THREE.Object3D {
  const g = new THREE.Group();
  const P = poolSite();
  if (!P) return g;
  // En el marco de la poza: x a lo largo de la pared, z hacia afuera (como poolLocal).
  const at = (u: number, v: number) => [P.x + P.nx * u - P.nz * v, P.z + P.nz * u + P.nx * v] as const;
  const edgeAt = (t: number) => {
    const u = Math.cos(t) * POOL.along, v = Math.sin(t) * POOL.across;
    const w = poolWobble(Math.atan2(v, u));
    return [u * w, v * w] as const;
  };

  // El agua: anillos desde el centro hasta el borde; el uv lleva la distancia al borde.
  const RINGS = [0, 0.35, 0.6, 0.78, 0.9, 0.96, 1];
  const SEG = 96;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const r of RINGS)
    for (let k = 0; k < SEG; k++) {
      const t = (k / SEG) * Math.PI * 2;
      const [u, v] = edgeAt(t);
      // Plano (x, y) mirando +Z; acostado, y → −z: v va en −y.
      pos.push(u * r, -v * r, 0);
      uv.push(0.5 + Math.cos(t) * r * 0.5, 0.5 + Math.sin(t) * r * 0.5);
    }
  for (let ri = 0; ri < RINGS.length - 1; ri++)
    for (let k = 0; k < SEG; k++) {
      const a = ri * SEG + k, b = ri * SEG + ((k + 1) % SEG), c = a + SEG, d = b + SEG;
      // Mirando +Z (la forma va con v invertido: los anillos giran al revés).
      idx.push(a, b, c, b, d, c);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const water = new Reflector(geo, { textureWidth: 256, textureHeight: 256, clipBias: 0.003, shader: WATER_SHADER });
  const wm = water.material as THREE.ShaderMaterial;
  wm.transparent = true;
  wm.depthWrite = false;
  wm.uniforms.uPool.value = 1;
  wm.side = THREE.DoubleSide;
  water.userData.deep = [0.08, 0.3, 0.27];
  water.rotation.x = -Math.PI / 2;
  water.renderOrder = 2;
  LAKES.push(water);
  const wg = new THREE.Group();
  wg.add(water);
  wg.rotation.y = Math.atan2(-P.nz, P.nx);
  wg.position.set(P.x, P.y + POOL.water, P.z);
  g.add(wg);

  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  // Del lado de la pared la orilla se mete en la roca: desde `r0` (en bordes)
  // hacia el agua, el primer lugar que está a la altura del piso; null si no hay.
  const settle = (t: number, r0: number, rMin: number, du = 0, dv = 0) => {
    const [eu, ev] = edgeAt(t);
    for (let r = r0; r >= rMin; r -= 0.02) {
      const u = eu * r + du, v = ev * r + dv;
      const [x, z] = at(u, v);
      if (heightAt(x, z) < P.y + 0.12) return { u, v, x, z };
    }
    return null;
  };

  // Piedras: caliza clara, redondeada por el agua; en la orilla y en lo bajo, de a grupos.
  void slabModel().then(({ geometry, material }) => {
    const pale = (material as THREE.MeshStandardMaterial).clone();
    pale.color.setRGB(1.35, 1.28, 1.12);
    type S = { x: number; z: number; sx: number; sy: number; sz: number; yaw: number; sink: number };
    const list: S[] = [];
    for (let grp = 0; grp < 9; grp++) {
      const t = rnd() * Math.PI * 2;
      const n = 3 + Math.floor(rnd() * 5);
      for (let j = 0; j < n; j++) {
        const spot = settle(t + (rnd() - 0.5) * 0.15, 0.9 + rnd() * 0.3, 0.8, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6);
        if (!spot) continue;
        const { x, z } = spot;
        const big = rnd() < 0.2;
        const s0 = (big ? 0.22 : 0.08) + rnd() * (big ? 0.18 : 0.1);
        list.push({ x, z, sx: s0, sy: s0 * (0.4 + rnd() * 0.25), sz: s0 * (0.7 + rnd() * 0.3), yaw: rnd() * 6.28, sink: s0 * 0.25 });
      }
    }
    // Dos rocas grandes, medio en el agua, contra la pared, a los costados del medio.
    const wu = P.wx * P.nx + P.wz * P.nz, wv = -P.wx * P.nz + P.wz * P.nx;
    const tWall = Math.atan2(wv / POOL.across, wu / POOL.along);
    for (const dt of [-0.65, 0.85]) {
      const spot = settle(tWall + dt, 1.0, 0.75);
      if (!spot) continue;
      const { x, z } = spot;
      const s0 = 0.7 + rnd() * 0.3;
      list.push({ x, z, sx: s0, sy: s0 * 0.6, sz: s0 * 0.8, yaw: rnd() * 6.28, sink: s0 * 0.3 });
    }
    const stones = new THREE.InstancedMesh(geometry, pale, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    list.forEach((st, i) => {
      // Apoyadas en el piso (o en el fondo), un poco hundidas.
      p.set(st.x, heightAt(st.x, st.z) + st.sy * 0.75 - st.sink, st.z);
      q.setFromEuler(e.set((rnd() - 0.5) * 0.25, st.yaw, (rnd() - 0.5) * 0.25));
      stones.setMatrixAt(i, m.compose(p, q, sc.set(st.sx, st.sy, st.sz)));
    });
    stones.castShadow = stones.receiveShadow = true;
    g.add(stones);
  });

  return g;
}

/** Una sola pieza del modelo (la i-ésima malla), centrada y apoyada como si fuera el modelo entero. */
function onlyPart(model: THREE.Group, i: number): THREE.Group {
  const g = model.clone(true);
  const meshes: THREE.Mesh[] = [];
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const keep = meshes[i % meshes.length];
  for (const m of meshes) if (m !== keep) m.removeFromParent();
  g.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(keep, true);
  const c = box.getCenter(new THREE.Vector3());
  const scene = g.children[0];
  scene.position.set(scene.position.x - c.x, scene.position.y - box.min.y, scene.position.z - c.z);
  g.userData = { ...model.userData, size: box.getSize(new THREE.Vector3()) };
  return g;
}

function visibleUp(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

export class Props {
  readonly group = new THREE.Group();
  private items: { r: Resolved; obj: THREE.Object3D | null; shown?: number }[] = [];
  private lastT = 0;
  /** Las que van apoyadas sobre algo (no sobre el suelo): dónde. */
  private perched = new Map<string, { x: number; y: number; z: number }>();
  /** Los que llevan una frase tallada, cuando ya están puestos (inscriptions.ts). */
  private carvedOnes: Promise<{ r: Resolved; obj: THREE.Object3D }>[] = [];

  constructor() {
    const list = resolvePlaces();
    computeBlockers(list);
    for (const r of list) {
      const item = { r, obj: null as THREE.Object3D | null };
      this.items.push(item);
      const key = r.place.key;
      if (key === 'lake') {
        item.obj = r.place.pool ? poolWater() : this.place(r, lake());
        this.group.add(item.obj);
        continue;
      }
      const ready = loadProp(key).then((model) => {
        item.obj = this.place(r, model);
        this.group.add(item.obj);
        return { r, obj: item.obj };
      });
      ready.catch((e) => console.warn(`objeto ${r.place.key}:`, e));
      if (r.place.carve) this.carvedOnes.push(ready);
    }
  }

  private place(r: Resolved, whole: THREE.Group): THREE.Object3D {
    const p = r.place;
    const model = p.part !== undefined ? onlyPart(whole, p.part) : whole;
    const size = model.userData.size as THREE.Vector3;
    const ref = p.byHeight ? size.y : Math.max(size.x, size.y, size.z);
    const k = p.size / Math.max(1e-6, ref);
    const obj = new THREE.Group();
    const inner = r.place.key === 'lake' ? model : model.userData.skinned ? (cloneSkinned(model) as THREE.Group) : model.clone(true);
    if (p.scale3) inner.scale.set(k * p.scale3[0], k * p.scale3[1], k * p.scale3[2]);
    else inner.scale.setScalar(k);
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
    if (p.noParapet && !model.userData.flat) flattenParapet(model);
    if (p.carved) {
      // El color de la pared alrededor (a media altura, empinada).
      const T = terrain(), rgb: [number, number, number] = [0, 0, 0], sum = [0, 0, 0];
      const R = p.size * 0.7, y = heightAt(r.x, r.z) + p.size * 0.5;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        T.colorAt(r.x + Math.cos(a) * R, r.z + Math.sin(a) * R, 70, rgb, y);
        for (let j = 0; j < 3; j++) sum[j] += rgb[j] / 8;
      }
      const tone = new THREE.Color().setRGB(sum[0], sum[1], sum[2]);
      const mat = p.relief ? null : carvedMaterial(tone);
      inner.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.material = mat ?? carvedMaterial(tone, (m.material as THREE.MeshStandardMaterial).map, p.relief);
        if (p.reveal) m.material.transparent = true; // aparece de a poco (update)
      });
    }
    // Volcado alrededor de su base.
    const tilt = new THREE.Group();
    tilt.rotation.set(p.tilt?.[0] ?? 0, 0, p.tilt?.[1] ?? 0);
    tilt.add(inner);
    // Volcado, que apoye lo más bajo (si no, gira sobre la base y queda medio enterrado).
    if (p.tilt) {
      tilt.updateMatrixWorld(true);
      tilt.position.y = -new THREE.Box3().setFromObject(tilt, true).min.y;
    }
    obj.add(tilt);
    const radius = p.foot ?? Math.max(size.x, size.z) * k * 0.4;
    // Sobre piso aplanado: la altura media (lo que queda es el relieve fino); si no, lo más bajo de la huella.
    const on = this.perched.get(p.key);
    const ground = on ? on.y : p.y !== undefined ? p.y : p.pad ? (groundUnder(r.x, r.z, radius) + heightAt(r.x, r.z)) / 2 : groundUnder(r.x, r.z, radius);
    obj.position.set(r.x, ground - (p.sink ?? 0), r.z);
    // La sombra de contacto, en el piso (no en lo hundido) y un poco más ancha que la huella.
    if (p.key !== 'lake' && !on && p.y === undefined) {
      const shade = new THREE.Mesh(CONTACT_GEO, CONTACT);
      shade.scale.set(size.x * k * 1.25, 1, size.z * k * 1.25);
      shade.position.y = (p.sink ?? 0) + 0.02;
      shade.renderOrder = 1;
      obj.add(shade);
    }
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

  /** Cada objeto con una frase tallada, a medida que queda puesto. */
  onCarved(cb: (r: Resolved, obj: THREE.Object3D) => void): void {
    for (const p of this.carvedOnes) p.then(({ r, obj }) => cb(r, obj)).catch(() => {});
  }

  /** Cuerpos fijos para que la piedra no los atraviese. */
  addColliders(ph: Physics): void {
    const R = ph.R;
    for (const { r } of this.items) {
      // Lo grande, en la ladera: de lo más bajo a bien arriba de lo más alto
      // de su pie (con un cilindro bajo, la piedra le pasaba por encima).
      for (const c of r.place.blocks ?? []) {
        const low = groundUnder(c.x, c.z, c.r) - 1;
        let high = heightAt(c.x, c.z);
        for (let i = 0; i < 12; i++) high = Math.max(high, heightAt(c.x + Math.cos((i / 6) * Math.PI) * c.r, c.z + Math.sin((i / 6) * Math.PI) * c.r));
        const half = (high + 5 - low) / 2;
        ph.world.createCollider(R.ColliderDesc.cylinder(half, c.r).setTranslation(c.x, low + half, c.z).setFriction(0.8));
      }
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
    // El agua: lo hondo, oscuro y del color del cielo (de noche, negro); las ondas.
    const t = performance.now() / 1000;
    const dt = Math.min(0.1, t - this.lastT);
    this.lastT = t;
    for (const w of LAKES) {
      // Lejos no se ve el reflejo: no se calcula (es dibujar todo otra vez).
      const e = w.matrixWorld.elements;
      w.visible = Math.hypot(e[12] - cam.x, e[14] - cam.z) < 60;
      const u = (w.material as THREE.ShaderMaterial).uniforms;
      u.uTime.value = t;
      if (sky) {
        const lum = Math.min(1, Math.max(0.08, (0.2126 * sky.r + 0.7152 * sky.g + 0.0722 * sky.b) * 1.6));
        const dc = w.userData.deep as number[];
        (u.uDeep.value as THREE.Color).setRGB(dc[0] * lum, dc[1] * lum, dc[2] * lum);
        if (u.uPool.value) (u.uShallow.value as THREE.Color).setRGB(0.26 * lum, 0.3 * lum, 0.24 * lum);
      }
    }
    for (const it of this.items) {
      if (!it.obj) continue;
      const d = Math.hypot(it.r.x - cam.x, it.r.z - cam.z);
      const near = it.r.place.reveal;
      if (near === undefined) {
        it.obj.visible = d < FAR;
        continue;
      }
      // Ya visto, aguanta un poco más lejos (que no titile en el borde).
      const on = d < (it.shown ? near * 1.2 : near);
      const was = it.shown;
      it.shown = was === undefined ? Number(on) : Math.min(1, Math.max(0, was + (on ? dt : -dt) / REVEAL_SECONDS));
      it.obj.visible = it.shown > 0;
      if (it.shown === was) continue;
      const k = it.shown * it.shown * (3 - 2 * it.shown);
      it.obj.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.Material).opacity = k;
      });
    }
  }
}
