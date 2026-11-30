// Escena del hito 1: todo gris, una luz direccional, niebla.

import * as THREE from 'three';
import { GRID, NX, NZ, OBSTACLES, PEBBLES, heightAt, heights, surfaceAt } from './course.ts';
import { ROCK_LAYER } from '../render/post.ts';
import { buildRockGeometry } from './rockShape.ts';

export interface World3D {
  scene: THREE.Scene;
  rock: THREE.Mesh;
  sun: THREE.DirectionalLight;
  /** Mueve la sombra para que siga al jugador. */
  follow(x: number, y: number, z: number): void;
}

const BG = new THREE.Color(0xb9bfc4);

export function buildWorld(): World3D {
  const scene = new THREE.Scene();
  scene.background = BG;
  scene.fog = new THREE.Fog(BG, 25, 140);

  // Luz
  const hemi = new THREE.HemisphereLight(0xdfe6ec, 0x6b6660, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -14;
  sc.right = 14;
  sc.top = 14;
  sc.bottom = -14;
  sc.near = 1;
  sc.far = 80;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);
  const sunOffset = new THREE.Vector3(-18, 30, 12);

  scene.add(buildTerrain());

  // Piedra
  const rock = new THREE.Mesh(
    buildRockGeometry(4),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }),
  );
  rock.castShadow = true;
  rock.receiveShadow = true;
  rock.layers.enable(ROCK_LAYER);
  scene.add(rock);

  // Frenos
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8e8a84, roughness: 0.95, flatShading: true });
  for (const o of OBSTACLES) {
    const y = heightAt(o.x, o.z);
    let m: THREE.Mesh;
    if (o.kind === 'boulder') {
      m = new THREE.Mesh(new THREE.IcosahedronGeometry(o.size, 1), stoneMat);
      m.position.set(o.x, y + o.size * 0.45, o.z);
      m.rotation.set(o.x, o.z, 0);
    } else {
      m = new THREE.Mesh(new THREE.BoxGeometry(o.size * 2, 0.9, 0.7), stoneMat);
      m.position.set(o.x, y + 0.3, o.z);
    }
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
  }

  scene.add(buildPebbles());

  return {
    scene,
    rock,
    sun,
    follow(x, y, z) {
      sun.target.position.set(x, y, z);
      sun.position.set(x + sunOffset.x, y + sunOffset.y, z + sunOffset.z);
    },
  };
}

function buildTerrain(): THREE.Mesh {
  const cols = NX + 1;
  const rows = NZ + 1;
  const pos = new Float32Array(cols * rows * 3);
  const col = new Float32Array(cols * rows * 3);
  const uv = new Float32Array(cols * rows * 2);
  for (let iz = 0; iz < rows; iz++) {
    const z = GRID.zMin + iz * GRID.cell;
    const surf = surfaceAt(z);
    for (let ix = 0; ix < cols; ix++) {
      const x = GRID.xMin + ix * GRID.cell;
      const i = iz * cols + ix;
      const y = heights[i];
      pos.set([x, y, z], i * 3);
      uv.set([x, z], i * 2);
      // Tonos de gris por superficie, para leer el terreno sin texturas.
      let g = surf === 'landing' ? 0.66 : surf === 'gravel' ? 0.5 : surf === 'rock' ? 0.58 : 0.6;
      const wall = Math.max(0, Math.abs(x) - 9);
      g -= Math.min(0.12, wall * 0.02);
      const n = Math.sin(x * 1.7 + z * 0.9) * Math.sin(z * 1.3 - x * 0.4) * 0.02;
      col.set([g + n, g + n, g * 1.01 + n], i * 3);
    }
  }
  const idx = new Uint32Array(NX * NZ * 6);
  let k = 0;
  for (let iz = 0; iz < NZ; iz++) {
    for (let ix = 0; ix < NX; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    map: gridTexture(),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Grano y una grilla tenue de 1 m: sin esto no se percibe el avance. */
function gridTexture(): THREE.Texture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 225 + Math.random() * 30;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = 'rgba(80,80,80,0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildPebbles(): THREE.InstancedMesh {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, PEBBLES.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  PEBBLES.forEach((p, i) => {
    e.set(p.x * 7.1, p.z * 3.3, p.x * p.z);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.r, p.r * 0.8, p.r * 1.1));
    mesh.setMatrixAt(i, m);
    const g = 0.45 + ((p.x * 13.7 + p.z * 7.3) % 1 + 1) % 1 * 0.2;
    mesh.setColorAt(i, c.setRGB(g, g * 0.98, g * 0.95));
  });
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}
