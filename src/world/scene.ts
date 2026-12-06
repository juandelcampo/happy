// La escena: terreno por bloques, cielo y hora, frenos y árboles, piedritas
// cerca del jugador, el banco de nubes y el cartel. Geometría básica: la
// apariencia final es el hito 3.

import { accelerateRaycast } from './fastRaycast.ts';
import * as THREE from 'three';
import { buildArch, buildBeams } from './arch.ts';
import { buildOverhang } from './overhang.ts';
import { buildStairs } from './stairs.ts';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROCK_LAYER } from '../render/post.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { ROCK_MODEL } from './rockModel.ts';
import { buildRockGeometry } from './rockShape.ts';
import { buildRuins } from './ruins.ts';
import { CloudSea } from './cloudSea.ts';
import { Sign } from './sign.ts';
import { Sky } from './sky.ts';
import { boulderCenterY, heightAt, smoothstep, terrain } from './terrain.ts';
import { meshHeightAt, TerrainMesh } from './terrainMesh.ts';

export interface World3D {
  scene: THREE.Scene;
  rock: THREE.Mesh;
  sun: THREE.DirectionalLight;
  /** La luz del cielo (la del mundo: el meteorito trae otra). */
  hemi: THREE.HemisphereLight;
  sky: Sky;
  sign: Sign | null;
  /** El mar de nubes (si este tramo lo tiene); se dibuja en el posprocesado. */
  cloudSea: CloudSea | null;
  /** Por cuadro: hora, niebla, sombras, detalle del terreno, piedritas. */
  update(cam: THREE.Camera, timeOfDay: number, dt: number): void;
  /** 0..1: cuánto está la cámara dentro del banco de nubes. */
  inCloud: number;
  exposure: number;
  /** La malla del terreno (para rearmar el cráter). */
  ground: TerrainMesh;
  /** Vuelve a apoyar las piedritas (el suelo cambió). */
  refreshPebbles(): void;
}

/** Cuánto se corre el amanecer (grados de azimut) del frente hacia el llano. */
const DAWN_SIDE = 35;

export function buildWorld(): World3D {
  const T = terrain();
  const scene = new THREE.Scene();
  const fog = new THREE.Fog(0xc8d6e0, 30, 300);
  scene.fog = fog;

  // Luz
  const hemi = new THREE.HemisphereLight(0xdfe6ec, 0x6b6660, 1.0);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.2);
  sun.castShadow = true;
  // Las sombras cubren 80 × 80 m alrededor del jugador, corridas hacia donde
  // mira: lo que tiene adelante ya tiene sombra antes de llegar (con una zona
  // chica, las de la ladera aparecían recién al acercarse).
  sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  const sc = sun.shadow.camera;
  sc.left = -SHADOW_HALF;
  sc.right = SHADOW_HALF;
  sc.top = SHADOW_HALF;
  sc.bottom = -SHADOW_HALF;
  sc.near = 1;
  sc.far = 2 * SHADOW_LIGHT_DIST;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  scene.add(sun.target);

  const sky = new Sky();
  // El sol sale delante del jugador al arrancar (yaw 0 = -Z), corrido hacia
  // el llano: justo de frente lo tapa la ladera hasta ~12°; 35° a un costado
  // el horizonte está casi abierto (0–4°) y sigue en cuadro mientras se
  // empuja el primer tramo (que dobla hacia ese lado).
  // El sol sale detrás de la cima, vista desde la salida (sky.ts: primero el
  // resplandor detrás del pico, el disco asoma al empezar a caminar).
  if (T.summit) {
    const dx = T.summit.x - T.start.x, dz = T.summit.z - T.start.z;
    sky.dawnAz = (Math.atan2(dz, dx) * 180) / Math.PI;
    sky.dawnElev = (Math.atan2(T.summit.y - heightAt(T.start.x, T.start.z) - 1.7, Math.hypot(dx, dz)) * 180) / Math.PI;
  } else sky.dawnAz = (Math.atan2(-Math.cos(T.start.yaw), -Math.sin(T.start.yaw)) * 180) / Math.PI - DAWN_SIDE;
  sky.group.name = 'cielo';
  scene.add(sky.group);

  const ground = new TerrainMesh();
  ground.buildAll(T.start.x, T.start.z);
  ground.group.name = 'terreno';
  scene.add(ground.group);

  // Piedra
  const rock = new THREE.Mesh(
    buildRockGeometry(4),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }),
  );
  rock.castShadow = true;
  rock.receiveShadow = true;
  rock.layers.enable(ROCK_LAYER);
  // Las manos y la sombra le tiran rayos varias veces por cuadro.
  accelerateRaycast(rock);
  scene.add(rock);
  loadRockModel(rock);

  scene.add(Object.assign(buildObstacles(), { name: 'obstaculos' }));
  scene.add(buildOutcrops());
  scene.add(buildRuins(T.ruins ?? []));
  const overhang = buildOverhang();
  if (overhang) scene.add(overhang);
  const arch = buildArch();
  if (arch) scene.add(arch);
  const stairs = buildStairs();
  if (stairs) scene.add(stairs);
  const beams = buildBeams(sun);
  if (beams) scene.add(beams);

  // Piedritas visibles cerca del jugador. Cerca, tres formas de canto rodado
  // con detalle y sombreado liso; más lejos, una simple (no se distingue).
  const pebbleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
  const NEAR_PEBBLE = 10; // m
  const pebbleNear = [0, 1, 2].map((v) => new THREE.InstancedMesh(pebbleGeometry(2, v + 1), pebbleMat, 4000));
  const pebbleFar = new THREE.InstancedMesh(pebbleGeometry(0, 7), pebbleMat, 12000);
  for (const mesh of [...pebbleNear, pebbleFar]) {
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.name = 'piedritas';
    scene.add(mesh);
  }
  let pebbleCenter = { x: 1e9, z: 1e9 };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color();
  const v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  const updatePebbles = (x: number, z: number) => {
    const R = 32;
    const list = T.pebblesIn(x - R, z - R, x + R, z + R);
    if (T.stonesIn) list.push(...T.stonesIn(x - R, z - R, x + R, z + R));
    const counts = [0, 0, 0];
    let far = 0;
    for (const p of list) {
      const d2 = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d2 > R * R) continue;
      e.set(p.x * 7.1, p.z * 3.3, p.x * p.z);
      q.setFromEuler(e);
      // Sobre la malla que se ve (no sobre el terreno fino: en las crestas flotaba).
      const y = meshHeightAt(p.x, p.z) + (p.y - heightAt(p.x, p.z));
      m4.compose(v3.set(p.x, y, p.z), q, s3.set(p.r, p.r * 0.8, p.r * 1.1));
      const g = 0.45 + ((((p.x * 13.7 + p.z * 7.3) % 1) + 1) % 1) * 0.25;
      col.setRGB(g, g * 0.88, g * 0.74);
      // Cerca: una de las tres formas detalladas (según dónde está).
      const v = Math.abs(Math.floor(p.x * 3.7 + p.z * 5.3)) % 3;
      if (d2 < NEAR_PEBBLE * NEAR_PEBBLE && counts[v] < 4000) {
        pebbleNear[v].setMatrixAt(counts[v], m4);
        pebbleNear[v].setColorAt(counts[v]++, col);
      } else if (far < 12000) {
        pebbleFar.setMatrixAt(far, m4);
        pebbleFar.setColorAt(far++, col);
      }
    }
    pebbleNear.forEach((mesh, i) => (mesh.count = counts[i]));
    pebbleFar.count = far;
    for (const mesh of [...pebbleNear, pebbleFar]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    pebbleCenter = { x, z };
  };

  // Mar de nubes: un volumen que se ve desde arriba (lo dibuja el posprocesado).
  const cloudSea = T.clouds ? new CloudSea(T.clouds.top) : null;

  // El cartel
  let sign: Sign | null = null;
  if (T.summit) {
    // Del lado opuesto a por donde entra el camino, mirándolo de frente.
    const from = T.summit.entry ?? T.landings[T.landings.length - 1];
    const ax = from.x - T.summit.x, az = from.z - T.summit.z;
    const al = Math.hypot(ax, az) || 1;
    const sx = T.summit.x - (ax / al) * (T.summit.r - 3), sz = T.summit.z - (az / al) * (T.summit.r - 3);
    sign = new Sign(sx, heightAt(sx, sz) - 0.3, sz, Math.atan2(ax, az), heightAt);
    sign.group.name = 'cartel';
    scene.add(sign.group);
  }

  const fogCol = new THREE.Color();
  const cloudTint = new THREE.Color();
  let lodTimer = 0;

  const world: World3D = {
    scene,
    rock,
    sun,
    hemi,
    sky,
    sign,
    cloudSea,
    inCloud: 0,
    exposure: 0.85,
    ground,
    refreshPebbles() {
      pebbleCenter = { x: 1e9, z: 1e9 };
    },
    update(cam, timeOfDay, dt) {
      sky.apply(timeOfDay, sun, hemi, fog, cam);
      const st = sky.state;
      // Sol (o luna) y sombra alrededor del jugador
      cam.getWorldDirection(v3);
      const lh = Math.hypot(v3.x, v3.z) || 1;
      sun.target.position.set(
        cam.position.x + (v3.x / lh) * SHADOW_HALF * 0.4,
        cam.position.y - 1.5,
        cam.position.z + (v3.z / lh) * SHADOW_HALF * 0.4,
      );
      // La luz nunca baja de ~20°: con el sol rasante las sombras miden 20
      // veces el objeto, cruzan el valle por el aire y caen sueltas en la
      // pared de enfrente (un árbol que parece flotar). Además se apagan a
      // medida que el sol se acuesta.
      const h = Math.hypot(st.sunDir.x, st.sunDir.z) || 1;
      const elev = Math.max(st.sunDir.y, SHADOW_MIN_ELEV);
      const flat = Math.sqrt(1 - elev * elev);
      const L = v3.set((st.sunDir.x / h) * flat, elev, (st.sunDir.z / h) * flat);
      // La zona se mueve en pasos del tamaño de un punto del mapa de sombras:
      // si no, los bordes de las sombras tiemblan al caminar.
      shadowAx.crossVectors(WORLD_UP, L).normalize();
      shadowAy.crossVectors(L, shadowAx);
      const texel = (2 * SHADOW_HALF) / sun.shadow.mapSize.x;
      const tp = sun.target.position;
      const px = tp.dot(shadowAx), py = tp.dot(shadowAy);
      tp.addScaledVector(shadowAx, Math.round(px / texel) * texel - px).addScaledVector(shadowAy, Math.round(py / texel) * texel - py);
      sun.position.copy(tp).addScaledVector(L, SHADOW_LIGHT_DIST);
      sun.castShadow = st.sunDir.y > 0.02;
      sun.shadow.intensity = smoothstep(0.02, 0.2, st.sunDir.y);

      // Dentro del banco de nubes: niebla cerrada, color que va del naranja al gris.
      let near = st.fogNear, far = st.fogFar;
      fogCol.copy(fog.color);
      if (T.clouds) {
        const y = cam.position.y;
        // Al salir por arriba se abre de a poco (en ~18 m de subida), no de golpe.
        const k = smoothstep(T.clouds.bottom - 8, T.clouds.bottom + 6, y) * (1 - smoothstep(T.clouds.top - 10, T.clouds.top + 8, y));
        world.inCloud = k;
        // Adentro de la nube se ve el color del cielo (al atardecer, rojo).
        cloudTint.setRGB(0.5, 0.48, 0.46).lerp(fog.color, 0.7);
        fogCol.lerp(cloudTint, k * 0.85);
        // Interpolación exponencial: la vista crece pareja (de 32 a 64, a 128...)
        // en vez de abrirse casi entera en el último tramo.
        near = 2 * Math.pow(near / 2, 1 - k);
        far = 32 * Math.pow(far / 32, 1 - k);
        if (cloudSea) {
          cloudTint.copy(sky.horizonColor()).multiplyScalar(0.55).addScalar(0.18 * (1 - st.night) + 0.05);
          cloudSea.update(cloudTint, fogCol, dt);
        }
      }
      fog.color.copy(fogCol);
      sky.setFog(fogCol, world.inCloud);
      fog.near = near;
      fog.far = far;
      scene.background = fogCol;
      world.exposure = st.exposure;

      ground.tick();
      lodTimer -= dt;
      if (lodTimer <= 0) {
        lodTimer = 0.25;
        ground.update(cam.position.x, cam.position.z, 2);
      }
      if (Math.hypot(cam.position.x - pebbleCenter.x, cam.position.z - pebbleCenter.z) > 4) updatePebbles(cam.position.x, cam.position.z);
      sign?.update(dt);
    },
  };
  return world;
}

function buildObstacles(): THREE.Group {
  const T = terrain();
  const group = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xa08c70, roughness: 0.95, flatShading: true });
  const deadMat = new THREE.MeshStandardMaterial({ color: 0x7a6a58, roughness: 1, flatShading: true });
  const treeSlots: TreeSlot[] = [];
  const boulders: THREE.Mesh[] = [];
  // Mismo volumen que su colisión (una bola): solo facetada y clara.
  const boulderGeo = craggyGeometry(1, 11, false);
  for (const o of T.obstacles) {
    const y = heightAt(o.x, o.z);
    if (o.kind === 'relic') continue; // las dibuja relics.ts
    if (o.kind === 'boulder') {
      const m = new THREE.Mesh(boulderGeo, stoneMat);
      m.scale.setScalar(o.size);
      m.position.set(o.x, boulderCenterY(o), o.z);
      m.rotation.set(o.x, o.z, 0);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
      boulders.push(m);
    } else if (o.kind === 'wall') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(o.size * 2, 0.9, 0.7), stoneMat);
      m.position.set(o.x, y + 0.3, o.z);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    } else if (o.kind === 'ledge') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(o.size * 2, 0.6, 1.2), stoneMat);
      m.position.set(o.x, y - 0.12, o.z);
      m.rotation.y = o.yaw ?? 0;
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    } else {
      const tall = o.kind === 'cypress';
      const placeholder = deadTree(o.x, y, o.z, o.size, tall, deadMat);
      group.add(placeholder);
      treeSlots.push({ x: o.x, y, z: o.z, h: tall ? 6.5 : 4.2 + ((o.x * 7.3) % 1.5 + 1.5) % 1.5, placeholder });
    }
  }
  if (treeSlots.length) loadTrees(treeSlots);
  // Las rocas de la ruta pasan a ser bloques de laja o una de las rocas de
  // los packs (variedad), del tamaño de su colisión (una bola): una caja de
  // lado ~1,6 r se mete casi entera en ella.
  if (boulders.length)
    Promise.all([slabModel(), rockVariants().catch(() => [])])
      .then(([slab, variants]) => {
        const shapes = [slab, slab, ...variants];
        boulders.forEach((m, i) => {
          const h = (k: number) => (((Math.sin((i + 1) * k) * 43758.5453) % 1) + 1) % 1;
          const { geometry, material } = shapes[Math.floor(h(41.3) * shapes.length)];
          m.geometry = geometry;
          m.material = material;
          // Dentro de la bola de la colisión: ningún eje pasa de 0,85 r.
          m.scale.set(m.scale.x * (0.6 + h(12.9) * 0.25), m.scale.y * (0.5 + h(78.2) * 0.35), m.scale.z * (0.6 + h(37.7) * 0.25));
          m.rotation.set(h(5.1) < 0.5 ? Math.PI : 0, h(9.7) * Math.PI * 2, (h(3.3) - 0.5) * 0.3, 'YXZ');
        });
      })
      .catch(() => {});
  return group;
}

/** Altura mínima de la luz que proyecta sombras (seno; 0,34 ≈ 20°). */
const SHADOW_MIN_ELEV = 0.34;
/** Media zona de sombras (m), resolución del mapa y distancia de la luz. */
const SHADOW_HALF = 40;
const SHADOW_MAP = 2048;
const SHADOW_LIGHT_DIST = 110;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const shadowAx = new THREE.Vector3();
const shadowAy = new THREE.Vector3();

interface TreeSlot {
  x: number;
  y: number;
  z: number;
  h: number;
  placeholder: THREE.Object3D;
}

const TREE_FILES = ['dead-tree-004', 'dead-tree-005', 'dead-tree-009', 'dead-tree-010'];

/** Cambia los árboles provisorios por los modelos (waffen2009, CC BY). */
function loadTrees(slots: TreeSlot[]): void {
  const loader = new GLTFLoader();
  Promise.all(TREE_FILES.map((n) => loader.loadAsync(`${import.meta.env.BASE_URL}models/trees/${n}.glb`)))
    .then((gltfs) => {
      const protos = gltfs.map((g) => normalizeModel(g.scene, false));
      slots.forEach((s, i) => {
        const m = protos[i % protos.length].clone();
        m.scale.setScalar(s.h);
        m.position.set(s.x, s.y - 0.15, s.z);
        m.rotation.y = s.x * 1.7 + s.z;
        m.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = true;
        });
        s.placeholder.parent?.add(m);
        s.placeholder.removeFromParent();
      });
    })
    .catch((e) => console.warn('No se pudieron cargar los árboles; quedan los provisorios.', e));
}

/**
 * Lleva un modelo a altura 1 con la base en y = 0. Si `center`, también lo
 * centra en X y Z; si no, respeta el origen del modelo (el pie del tronco).
 */
function normalizeModel(root: THREE.Object3D, center: boolean): THREE.Group {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const inner = new THREE.Group();
  inner.add(root);
  root.position.set(center ? -(box.min.x + box.max.x) / 2 : 0, -box.min.y, center ? -(box.min.z + box.max.z) / 2 : 0);
  inner.scale.setScalar(1 / size.y);
  const wrap = new THREE.Group();
  wrap.add(inner);
  return wrap;
}

/** Árbol muerto: tronco torcido y ramas peladas (el ciprés, un palo partido). */
function deadTree(x: number, y: number, z: number, r: number, snag: boolean, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = x * 1.7 + z;
  let seed = Math.floor(Math.abs(x * 131 + z * 71)) + 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const limb = (len: number, r0: number, r1: number, parent: THREE.Object3D, py: number, tiltX: number, tiltZ: number): THREE.Object3D => {
    const pivot = new THREE.Group();
    pivot.position.y = py;
    pivot.rotation.set(tiltX, rnd() * 6.28, tiltZ, 'YXZ');
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 5), mat);
    m.position.y = len / 2;
    m.castShadow = true;
    pivot.add(m);
    parent.add(pivot);
    return pivot;
  };
  if (snag) {
    const h = 4 + rnd() * 2;
    const t = limb(h, r, r * 0.35, g, -0.2, 0.06, 0);
    limb(1.4, r * 0.3, 0.03, t, h * 0.6, 1.1, 0);
    limb(0.9, r * 0.25, 0.03, t, h * 0.8, -1.2, 0);
    return g;
  }
  const trunk = limb(2.2, r * 1.2, r * 0.7, g, -0.2, 0.25, 0.1);
  const top = limb(1.2, r * 0.7, r * 0.45, trunk, 2.1, -0.4, 0.2);
  for (let i = 0; i < 4; i++) {
    const b = limb(1.2 + rnd() * 1.4, r * 0.4, 0.04, i < 2 ? trunk : top, i < 2 ? 1.6 + rnd() * 0.5 : 1.1, 0.6 + rnd() * 0.6, 0);
    if (rnd() < 0.7) limb(0.5 + rnd() * 0.7, 0.06, 0.015, b, 0.8, 0.7 + rnd() * 0.5, 0);
  }
  return g;
}

/** Piedra facetada e irregular (radio ~1). */
export function craggyGeometry(detail: number, seed: number, squash = true): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  const sq = squash ? 0.55 + (seed % 5) * 0.08 : 1; // achatada
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Mismo desplazamiento para la misma posición (las caras no se separan).
    const h = Math.sin(v.x * 12.9898 * seed + v.y * 78.233 + v.z * 37.719) * 43758.5453;
    const k = squash ? 0.72 + (h - Math.floor(h)) * 0.5 : 0.9 + (h - Math.floor(h)) * 0.2;
    v.multiplyScalar(k);
    v.y *= sq;
    // Base plana: se apoya (y se entierra) en el suelo.
    if (squash && v.y < -0.25) v.y = -0.25 - (v.y + 0.25) * 0.2;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Una piedrita: canto rodado, redondeado y algo achatado, con relieve suave
 * (ruido de pocas frecuencias) y vértices compartidos para un sombreado liso.
 */
function pebbleGeometry(detail: number, seed: number): THREE.BufferGeometry {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, detail));
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n =
      Math.sin(v.x * 2.3 * seed + v.y * 1.7 + seed) * 0.09 +
      Math.sin(v.y * 4.1 + v.z * 3.3 * seed) * 0.05 +
      Math.sin(v.z * 7.9 + v.x * 6.1 + seed * 2.1) * 0.025;
    v.multiplyScalar(1 + n);
    v.y *= 0.7; // achatada
    if (v.y < -0.35) v.y = -0.35 - (v.y + 0.35) * 0.3; // base que se apoya en el suelo
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Lado de los bloques en que se reparten las lajas (m): así se descartan las que quedan fuera de cuadro. */
const OUTCROP_TILE = 100;

/**
 * Lajas por la ladera, instanciadas. Repartidas en bloques de la montaña:
 * un bloque fuera de cuadro no se dibuja (todas juntas abarcaban el mapa y
 * se dibujaban siempre, también las de atrás). Mientras carga el modelo de la
 * laja, tres formas provisorias.
 */
function buildOutcrops(): THREE.Group {
  const T = terrain();
  const group = new THREE.Group();
  group.name = 'lajas';
  const list = T.outcrops ?? [];
  if (!list.length) return group;
  const mat = new THREE.MeshStandardMaterial({ color: 0xb8a080, roughness: 0.97, flatShading: true });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const col = new THREE.Color();
  const meshes: THREE.InstancedMesh[] = [];
  const tiles = new Map<string, typeof list>();
  for (const o of list) {
    const key = `${Math.floor(o.x / OUTCROP_TILE)},${Math.floor(o.z / OUTCROP_TILE)},${o.variant}`;
    const t = tiles.get(key);
    if (t) t.push(o);
    else tiles.set(key, [o]);
  }
  const placeholder = [0, 1, 2].map((variant) => craggyGeometry(1, 3 + variant * 4));
  for (const [key, mine] of tiles) {
    const variant = Number(key.split(',')[2]);
    const mesh = new THREE.InstancedMesh(placeholder[variant], mat, mine.length);
    mesh.name = `lajas ${key}`;
    mine.forEach((o, i) => {
      // Que la misma laja no se repita igual: a veces dada vuelta, de
      // costado, inclinada, más alta o más larga.
      const r1 = (o.yaw * 97) % 1, r2 = (o.yaw * 53) % 1, r3 = (o.yaw * 13) % 1, r4 = (o.yaw * 29) % 1;
      e.set((r1 < 0.5 ? Math.PI : 0) + (r4 - 0.5) * 0.5, o.yaw, (r2 < 0.3 ? Math.PI / 2 * 0.25 : 0) + (r3 - 0.5) * 0.4, 'YXZ');
      q.setFromEuler(e);
      // Lajas: chatas y estiradas, nunca una bola.
      const st = 0.6 + r3 * 1.0;
      const tall = 0.18 + r2 * 0.3;
      m4.compose(p.set(o.x, o.y, o.z), q, s.set(o.size * st, o.size * tall, o.size / st));
      mesh.setMatrixAt(i, m4);
      const g = 0.85 + ((o.yaw * 31) % 1) * 0.2;
      mesh.setColorAt(i, col.setRGB(g, g * 0.95, g * 0.88));
    });
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    meshes.push(mesh);
  }
  outcropMeshes = meshes;
  loadSlab(meshes);
  return group;
}

/** Las mallas de las lajas (para el interruptor de medición). */
let outcropMeshes: THREE.InstancedMesh[] = [];
export function setOutcropCulling(on: boolean): void {
  for (const m of outcropMeshes) m.frustumCulled = on;
}

/** Laja de piedra (bilgehan.korkmaz, CC BY): geometría con radio ~1 por eje y
 * su material. Se carga una vez y la usan las lajas y las rocas de la ruta. */
let slabPromise: Promise<{ geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }> | null = null;
export function slabModel() {
  slabPromise ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/slab.glb`).then((gltf) => {
    gltf.scene.updateMatrixWorld(true);
    let src: THREE.Mesh | null = null;
    gltf.scene.traverse((o) => {
      if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh;
    });
    if (!src) throw new Error('slab.glb sin malla');
    const mesh = src as THREE.Mesh;
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    const c = b.getCenter(new THREE.Vector3());
    const half = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    g.translate(-c.x, -c.y, -c.z);
    g.applyMatrix4(new THREE.Matrix4().makeScale(1 / half.x, 1 / half.y, 1 / half.z));
    g.computeBoundingSphere();
    // Mate: el mapa de rugosidad del modelo la hacía brillar.
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.roughnessMap = null;
    material.metalnessMap = null;
    material.roughness = 1;
    material.metalness = 0;
    material.envMapIntensity = 0;
    material.side = THREE.FrontSide;
    material.needsUpdate = true;
    return { geometry: g, material };
  });
  return slabPromise;
}

/**
 * Las rocas de los packs (propPlaces: rocksPack, rockBig), cada una suelta,
 * con radio ~1 por eje como la laja. Su color, llevado al de la roca del
 * lugar (vienen grises, de otro juego).
 */
let variantsPromise: Promise<{ geometry: THREE.BufferGeometry; material: THREE.Material }[]> | null = null;
/**
 * Copia con los atributos en float: los comprimidos (enteros normalizados)
 * se recortan a ±1 si se les aplica una escala mayor.
 */
function floatGeometry(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) {
    const a = attr as THREE.BufferAttribute;
    const arr = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.getComponent(i, c);
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  if (g.index) out.setIndex(Array.from(g.index.array));
  return out;
}

/**
 * Las piezas sueltas de una malla (las que no comparten vértices, soldando
 * los que están en el mismo lugar). Las muy chicas (astillas) no van.
 */
function splitParts(g: THREE.BufferGeometry, minTris = 80): THREE.BufferGeometry[] {
  const pos = g.attributes.position;
  const n = pos.count;
  const idx = g.index ? Array.from(g.index.array) : Array.from({ length: n }, (_, i) => i);
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const at = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const k = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    const j = at.get(k);
    if (j === undefined) at.set(k, i);
    else join(i, j);
  }
  for (let t = 0; t < idx.length; t += 3) { join(idx[t], idx[t + 1]); join(idx[t], idx[t + 2]); }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < idx.length; t += 3) {
    const r = find(idx[t]);
    let a = groups.get(r);
    if (!a) groups.set(r, (a = []));
    a.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  const out: THREE.BufferGeometry[] = [];
  for (const tris of groups.values()) {
    if (tris.length / 3 < minTris) continue;
    // Solo los vértices que usa, renumerados.
    const remap = new Map<number, number>();
    for (const v of tris) if (!remap.has(v)) remap.set(v, remap.size);
    const part = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) {
      const a = attr as THREE.BufferAttribute;
      const arr = new Float32Array(remap.size * a.itemSize);
      for (const [o, nw] of remap) for (let c = 0; c < a.itemSize; c++) arr[nw * a.itemSize + c] = a.getComponent(o, c);
      part.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
    }
    part.setIndex(tris.map((v) => remap.get(v)!));
    out.push(part);
  }
  return out;
}

function rockVariants() {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const tint = new THREE.Color(0xd9c2a0);
  variantsPromise ??= Promise.all(['rocksPack'].map((k) => loader.loadAsync(`${import.meta.env.BASE_URL}models/props/${k}.glb`))).then((gs) => {
    const out: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
    const mats = new Map<THREE.Material, THREE.Material>();
    for (const gltf of gs) {
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as THREE.MeshStandardMaterial;
        // El pack trae varias rocas en una sola malla: cada una por separado.
        for (const g of splitParts(floatGeometry(mesh.geometry).applyMatrix4(mesh.matrixWorld))) {
        g.computeBoundingBox();
        const b = g.boundingBox!;
        const c = b.getCenter(new THREE.Vector3());
        const half = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
        if (Math.min(half.x, half.y, half.z) <= 0) continue;
        g.translate(-c.x, -c.y, -c.z);
        g.applyMatrix4(new THREE.Matrix4().makeScale(1 / half.x, 1 / half.y, 1 / half.z));
        g.computeBoundingSphere();
        let mat = mats.get(src);
        if (!mat) {
          const m = src.clone();
          m.color.multiply(tint);
          m.roughness = 1;
          m.metalness = 0;
          m.envMapIntensity = 0;
          mats.set(src, (mat = m));
        }
        out.push({ geometry: g, material: mat });
        }
      });
    }
    return out;
  });
  return variantsPromise;
}

/** Cambia la forma provisoria de las lajas por el modelo. */
function loadSlab(meshes: THREE.InstancedMesh[]): void {
  slabModel()
    .then(({ geometry, material }) => {
      for (const m of meshes) {
        m.geometry.dispose();
        m.geometry = geometry;
        m.material = material;
        m.computeBoundingSphere();
      }
    })
    .catch((e) => console.warn('No se pudo cargar la laja; queda la provisoria.', e));
}

/**
 * Cambia la malla de la piedra por el modelo escaneado, con la misma
 * transformación con la que tools/rock-model.mjs armó el casco de la física.
 * Mientras carga (o si falla) queda la piedra procedural.
 */
let rockModel: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } | null = null;
const rockModelWaiting: ((m: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }) => void)[] = [];

/** Cuando carga el modelo de la piedra (o ya, si cargó): para sus variantes. */
export function onRockModel(cb: (m: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }) => void): void {
  if (rockModel) cb(rockModel);
  else rockModelWaiting.push(cb);
}

function loadRockModel(rock: THREE.Mesh): void {
  new GLTFLoader()
    .loadAsync(`${import.meta.env.BASE_URL}models/rock.glb`)
    .then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      let src: THREE.Mesh | null = null;
      gltf.scene.traverse((o) => {
        if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh;
      });
      if (!src) throw new Error('rock.glb sin malla');
      const mesh = src as THREE.Mesh;
      const [cx, cy, cz] = ROCK_MODEL.center;
      const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      g.translate(-cx, -cy, -cz);
      // applyMatrix4 (no scale) para que normales y tangentes sigan bien
      // con una escala distinta por eje.
      g.applyMatrix4(new THREE.Matrix4().makeScale(...ROCK_MODEL.scale));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.roughness = 0.92;
      mat.metalness = 0;
      const old = rock.geometry;
      const oldMat = rock.material as THREE.Material;
      rock.geometry = g;
      rock.material = mat;
      old.dispose();
      oldMat.dispose();
      rockModel = { geometry: g, material: mat };
      for (const cb of rockModelWaiting) cb(rockModel);
      rockModelWaiting.length = 0;
    })
    .catch((e) => console.warn('No se pudo cargar la piedra; queda la procedural.', e));
}

