// Prueba (2026-12-07): la montaña de un asset (snow_mountain, de
// AbsoluteWitchCreations, CC BY 4.0) como terreno del juego (?prueba). La
// forma se pasa a una grilla de alturas cada 2 m; encima va lo del juego (el
// cuerpo, la arena y la roca del suelo, la niebla, el cielo, la hora). Sin
// camino tallado ni objetos: la montaña sola, para ver si la forma vale la pena.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { type Landing, type TerrainDef, fbm, smoothstep } from './terrain.ts';

/** Alto (m): el de la nuestra. */
const HEIGHT = 320;
const CELL = 2;
const EXT = 640;
const N = Math.round((2 * EXT) / CELL) + 1;

/** La arena del llano y la roca de lo empinado (sRGB → lineal). */
const lin = (c: number[]) => c.map((v) => v ** 2.2) as [number, number, number];
const SAND = lin([0.8, 0.63, 0.44]);
const SAND_DARK = lin([0.66, 0.49, 0.33]);
const ROCK = lin([0.6, 0.44, 0.32]);

/** La onda de la prueba (Juan, 2026-12-07): el aire, el sol y la luz. */
export const PRUEBA_LOOK = {
  renderScale: 0.4,
  fpsCap: 60,
  engrave: 0, engraveLines: 0, engravePitch: 1.5, engraveDark: 0.6,
  // Anaranjado, con las sombras del mismo tono (no azules).
  gradeHue: 32, gradeAmount: 0.83, gradeCold: 0,
  dore: 0, doreContrast: 1, doreLift: 0.8, doreCool: 0, doreMid: 1, doreFill: 0.75,
  doreCliff: 0.85, doreCliffTex: 3, doreCliffScale: 30, doreCliffBump: 2.5,
  // Que no se note la trama del suelo.
  groundGrain: 0.55, groundMix: 1,
  terrainRound: 2,
  hazeK: 1.5, hazeLow: 0, hazeLowH: 80, hazeSun: 0, hazeSand: 1, sandDiffuse: 1,
  airNight: 1, airDawn: 0.72, sunSize: 4.2, sunGlare: 2.3, glareDim: 0.26,
  skyWhite: 0, skyClouds: 0, skyVeil: 0.44,
  windRock: 3050, heatAerobic: 0.41,
};

export async function assetTerrain(): Promise<TerrainDef> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}prueba/snowMountain.glb`);
  const root = gltf.scene;
  // A la escala de la nuestra, centrada, con el pie en 0.
  const box = new THREE.Box3().setFromObject(root);
  const k = HEIGHT / (box.max.y - box.min.y);
  root.scale.setScalar(k);
  root.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(root);
  root.position.set(-(b2.min.x + b2.max.x) / 2, -b2.min.y, -(b2.min.z + b2.max.z) / 2);
  root.updateMatrixWorld(true);

  // La grilla: lo más alto de la malla en cada punto (cada triángulo, rasterizado en x/z).
  const H = new Float32Array(N * N).fill(-Infinity);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.attributes.position;
    const idx = mesh.geometry.index;
    const tris = idx ? idx.count / 3 : pos.count / 3;
    const v = (i: number, out: THREE.Vector3) => out.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    for (let t = 0; t < tris; t++) {
      v(t * 3, a);
      v(t * 3 + 1, b);
      v(t * 3 + 2, c);
      const x0 = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) + EXT) / CELL)), x1 = Math.min(N - 1, Math.floor((Math.max(a.x, b.x, c.x) + EXT) / CELL));
      const z0 = Math.max(0, Math.ceil((Math.min(a.z, b.z, c.z) + EXT) / CELL)), z1 = Math.min(N - 1, Math.floor((Math.max(a.z, b.z, c.z) + EXT) / CELL));
      const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (Math.abs(det) < 1e-9) continue;
      for (let iz = z0; iz <= z1; iz++)
        for (let ix = x0; ix <= x1; ix++) {
          const px = ix * CELL - EXT, pz = iz * CELL - EXT;
          const l1 = ((b.z - c.z) * (px - c.x) + (c.x - b.x) * (pz - c.z)) / det;
          const l2 = ((c.z - a.z) * (px - c.x) + (a.x - c.x) * (pz - c.z)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * a.y + l2 * b.y + l3 * c.y;
          const i = iz * N + ix;
          if (y > H[i]) H[i] = y;
        }
    }
  });
  // Afuera de la malla, el llano con dunas bajas; la malla se funde en él.
  let top = 0, topX = 0, topZ = 0;
  for (let iz = 0; iz < N; iz++)
    for (let ix = 0; ix < N; ix++) {
      const i = iz * N + ix;
      const x = ix * CELL - EXT, z = iz * CELL - EXT;
      const plain = (fbm(x / 90, z / 90, 3) - 0.5) * 3;
      H[i] = H[i] === -Infinity ? plain : Math.max(H[i], plain);
      if (H[i] > top) { top = H[i]; topX = x; topZ = z; }
    }

  const heightAt = (x: number, z: number): number => {
    const fx = Math.min(N - 1.001, Math.max(0, (x + EXT) / CELL)), fz = Math.min(N - 1.001, Math.max(0, (z + EXT) / CELL));
    const ix = Math.floor(fx), iz = Math.floor(fz), ax = fx - ix, az = fz - iz, i = iz * N + ix;
    return (H[i] * (1 - ax) + H[i + 1] * ax) * (1 - az) + (H[i + N] * (1 - ax) + H[i + N + 1] * ax) * az;
  };
  const slopeAt = (x: number, z: number): number => {
    const gx = (heightAt(x + 1, z) - heightAt(x - 1, z)) / 2, gz = (heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
    return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
  };

  // Para ir rápido (panel F2): el pie, la ladera y la cima.
  // Donde arranca la piedra (Juan, 2026-12-07), mirando a la montaña.
  const foot = { x: -424.5, z: -28.7 };
  const footYaw = Math.atan2(foot.x, foot.z);
  const landings: Landing[] = [
    { name: 'El pie', x: foot.x, z: foot.z, yaw: footYaw },
    { name: 'La ladera', x: topX * 0.5, z: (topZ + foot.z) * 0.5, yaw: Math.atan2(-(topX - foot.x), -(topZ - foot.z)) },
    { name: 'La cima', x: topX, z: topZ, yaw: 0 },
  ];

  return {
    name: 'prueba',
    bounds: { xMin: -EXT, xMax: EXT, zMin: -EXT, zMax: EXT },
    heightAt,
    surfaceAt: (x, z) => (slopeAt(x, z) > 38 ? 'rock' : 'dirt'),
    colorAt(x, z, slopeDeg, out) {
      const n = fbm(x / 23 + 5, z / 23 - 2, 3);
      const steep = smoothstep(26, 44, slopeDeg);
      for (let j = 0; j < 3; j++) {
        const sand = SAND[j] + (SAND_DARK[j] - SAND[j]) * smoothstep(0.35, 0.7, n);
        out[j] = sand + (ROCK[j] - sand) * steep;
      }
    },
    // Arriba, la nieve gris (la cima), donde no es a pique.
    snowAt: (x, z, slopeDeg) => smoothstep(HEIGHT * 0.78, HEIGHT * 0.9, heightAt(x, z)) * (1 - smoothstep(35, 50, slopeDeg)),
    obstacles: [],
    pebblesIn: () => [],
    start: { x: foot.x, z: foot.z, yaw: footYaw },
    landings,
    progressAt: (h) => Math.min(1, Math.max(0, h / HEIGHT)),
    // El sol ya alto al pie (media mañana): de abajo las sombras eran largas y negras.
    timeKeys: [[0, 0.3], [0.5, 0.45], [1, 0.65]],
    fixedTime: null,
    summit: null,
    reachable: () => true,
  };
}
