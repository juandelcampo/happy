// La escena: terreno por bloques, cielo y hora, frenos y árboles, piedritas
// cerca del jugador, el banco de nubes y el cartel. Geometría básica: la
// apariencia final es el hito 3.

import * as THREE from 'three';
import { ROCK_LAYER } from '../render/post.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ROCK_MODEL } from './rockModel.ts';
import { buildRockGeometry } from './rockShape.ts';
import { Sign } from './sign.ts';
import { Sky } from './sky.ts';
import { heightAt, smoothstep, terrain } from './terrain.ts';
import { TerrainMesh } from './terrainMesh.ts';

export interface World3D {
  scene: THREE.Scene;
  rock: THREE.Mesh;
  sun: THREE.DirectionalLight;
  sky: Sky;
  sign: Sign | null;
  /** Por cuadro: hora, niebla, sombras, detalle del terreno, piedritas. */
  update(cam: THREE.Camera, timeOfDay: number, dt: number): void;
  /** 0..1: cuánto está la cámara dentro del banco de nubes. */
  inCloud: number;
  exposure: number;
}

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
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -16;
  sc.right = 16;
  sc.top = 16;
  sc.bottom = -16;
  sc.near = 1;
  sc.far = 120;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  const sky = new Sky();
  scene.add(sky.group);

  const ground = new TerrainMesh();
  ground.buildAll(T.start.x, T.start.z);
  scene.add(ground.group);

  // Piedra
  const rock = new THREE.Mesh(
    buildRockGeometry(4),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }),
  );
  rock.castShadow = true;
  rock.receiveShadow = true;
  rock.layers.enable(ROCK_LAYER);
  scene.add(rock);
  loadRockModel(rock);

  scene.add(buildObstacles());

  // Piedritas visibles cerca del jugador
  const pebbleMesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }),
    7000,
  );
  pebbleMesh.receiveShadow = true;
  pebbleMesh.count = 0;
  pebbleMesh.frustumCulled = false;
  scene.add(pebbleMesh);
  let pebbleCenter = { x: 1e9, z: 1e9 };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color();
  const v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  const updatePebbles = (x: number, z: number) => {
    const R = 32;
    const list = T.pebblesIn(x - R, z - R, x + R, z + R);
    let n = 0;
    for (const p of list) {
      if (n >= 7000) break;
      if ((p.x - x) ** 2 + (p.z - z) ** 2 > R * R) continue;
      e.set(p.x * 7.1, p.z * 3.3, p.x * p.z);
      q.setFromEuler(e);
      m4.compose(v3.set(p.x, p.y, p.z), q, s3.set(p.r, p.r * 0.8, p.r * 1.1));
      pebbleMesh.setMatrixAt(n, m4);
      const g = 0.42 + ((((p.x * 13.7 + p.z * 7.3) % 1) + 1) % 1) * 0.22;
      pebbleMesh.setColorAt(n, col.setRGB(g, g * 0.97, g * 0.92));
      n++;
    }
    pebbleMesh.count = n;
    pebbleMesh.instanceMatrix.needsUpdate = true;
    if (pebbleMesh.instanceColor) pebbleMesh.instanceColor.needsUpdate = true;
    pebbleCenter = { x, z };
  };

  // Mar de nubes: un plano blanco que se ve desde arriba.
  let cloudSea: THREE.Mesh | null = null;
  let cloudMat: THREE.MeshBasicMaterial | null = null;
  if (T.clouds) {
    cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: cloudTexture(), transparent: true, opacity: 0.97, fog: false, depthWrite: false });
    cloudSea = new THREE.Mesh(new THREE.CircleGeometry(2600, 64), cloudMat);
    cloudSea.rotation.x = -Math.PI / 2;
    cloudSea.position.y = T.clouds.top - 6;
    cloudSea.renderOrder = -5;
    scene.add(cloudSea);
  }

  // El cartel
  let sign: Sign | null = null;
  if (T.summit) {
    // Del lado opuesto a la llegada, mirando hacia ella.
    const land = T.landings[T.landings.length - 1];
    const ax = land.x - T.summit.x, az = land.z - T.summit.z;
    const al = Math.hypot(ax, az) || 1;
    const sx = T.summit.x - (ax / al) * (T.summit.r - 3), sz = T.summit.z - (az / al) * (T.summit.r - 3);
    sign = new Sign(sx, heightAt(sx, sz) - 0.3, sz, Math.atan2(ax, az));
    scene.add(sign.group);
  }

  const fogCol = new THREE.Color();
  const cloudTint = new THREE.Color();
  let lodTimer = 0;

  const world: World3D = {
    scene,
    rock,
    sun,
    sky,
    sign,
    inCloud: 0,
    exposure: 0.85,
    update(cam, timeOfDay, dt) {
      sky.apply(timeOfDay, sun, hemi, fog, cam);
      const st = sky.state;
      // Sol (o luna) y sombra alrededor del jugador
      sun.target.position.set(cam.position.x, cam.position.y - 1.5, cam.position.z);
      sun.position.copy(sun.target.position).addScaledVector(st.sunDir.y > 0.05 ? st.sunDir : v3.set(st.sunDir.x, 0.05, st.sunDir.z).normalize(), 60);
      sun.castShadow = st.sunDir.y > 0.02;

      // Dentro del banco de nubes: niebla cerrada, color que va del naranja al gris.
      let near = st.fogNear, far = st.fogFar;
      fogCol.copy(fog.color);
      if (T.clouds) {
        const y = cam.position.y;
        const k = smoothstep(T.clouds.bottom - 8, T.clouds.bottom + 6, y) * (1 - smoothstep(T.clouds.top - 6, T.clouds.top + 2, y));
        world.inCloud = k;
        cloudTint.setRGB(0.62, 0.6, 0.6).lerp(fog.color, 0.45);
        fogCol.lerp(cloudTint, k * 0.85);
        near = near + (2 - near) * k;
        far = far + (32 - far) * k;
        if (cloudSea && cloudMat) {
          cloudSea.visible = y > T.clouds.top - 3;
          cloudMat.color.copy(sky.horizonColor()).multiplyScalar(0.55).addScalar(0.18 * (1 - st.night) + 0.05);
        }
      }
      fog.color.copy(fogCol);
      sky.setFog(fogCol, world.inCloud);
      fog.near = near;
      fog.far = far;
      scene.background = fogCol;
      world.exposure = st.exposure;

      lodTimer -= dt;
      if (lodTimer <= 0) {
        lodTimer = 0.25;
        ground.update(cam.position.x, cam.position.z, 2);
      }
      if (Math.hypot(cam.position.x - pebbleCenter.x, cam.position.z - pebbleCenter.z) > 10) updatePebbles(cam.position.x, cam.position.z);
      sign?.update(dt);
    },
  };
  return world;
}

function buildObstacles(): THREE.Group {
  const T = terrain();
  const group = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xa59d90, roughness: 0.95, flatShading: true });
  const barkMat = new THREE.MeshStandardMaterial({ color: 0x4a3d30, roughness: 1 });
  const oliveMat = new THREE.MeshStandardMaterial({ color: 0x7d8463, roughness: 1, flatShading: true });
  const cypressMat = new THREE.MeshStandardMaterial({ color: 0x3f4a32, roughness: 1, flatShading: true });
  const boulderGeo = new THREE.IcosahedronGeometry(1, 1);
  for (const o of T.obstacles) {
    const y = heightAt(o.x, o.z);
    if (o.kind === 'boulder') {
      const m = new THREE.Mesh(boulderGeo, stoneMat);
      m.scale.setScalar(o.size);
      m.position.set(o.x, y + o.size * 0.45, o.z);
      m.rotation.set(o.x, o.z, 0);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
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
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(o.size * 0.8, o.size * 1.2, tall ? 3 : 2.4, 7), barkMat);
      trunk.position.set(o.x, y + (tall ? 1.5 : 1.2), o.z);
      trunk.rotation.z = tall ? 0 : 0.18;
      trunk.castShadow = true;
      const crown = tall
        ? new THREE.Mesh(new THREE.ConeGeometry(1.1, 9, 8), cypressMat)
        : new THREE.Mesh(new THREE.IcosahedronGeometry(2.4, 1), oliveMat);
      crown.position.set(o.x, y + (tall ? 7 : 3.4), o.z);
      if (!tall) crown.scale.set(1.2, 0.7, 1.1);
      crown.castShadow = true;
      group.add(trunk, crown);
    }
  }
  return group;
}

/** Textura de nubes vistas desde arriba: manchas suaves. */
function cloudTexture(): THREE.Texture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e9ecec';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 220; i++) {
    const x = Math.random() * size, y = Math.random() * size, r = 10 + Math.random() * 40;
    const v = Math.random() < 0.5 ? 255 : 200;
    for (const ox of [-size, 0, size])
      for (const oy of [-size, 0, size]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, `rgba(${v},${v},${v},0.35)`);
        g.addColorStop(1, `rgba(${v},${v},${v},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(30, 30);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Cambia la malla de la piedra por el modelo escaneado, con la misma
 * transformación con la que tools/rock-model.mjs armó el casco de la física.
 * Mientras carga (o si falla) queda la piedra procedural.
 */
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
    })
    .catch((e) => console.warn('No se pudo cargar la piedra; queda la procedural.', e));
}

