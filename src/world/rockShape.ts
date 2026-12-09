// La forma de la piedra. La física usa el casco del modelo escaneado
// (rockModel.ts, generado por tools/rock-model.mjs); la malla visible es ese
// mismo modelo, que carga scene.ts. La piedra procedural de abajo queda
// como reemplazo mientras el modelo carga.

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROCK_MODEL_AXES, ROCK_MODEL_HULL } from './rockModel.ts';

export const ROCK_AXES = ROCK_MODEL_AXES; // semiejes (m)

/** Desplaza el centro de masa hacia el "lado más pesado" (local). */
export const ROCK_COM = { x: 0.05, y: -0.14, z: -0.01 };

// Planos de corte que le dan caras: normal (local) y distancia al centro.
const CUTS: [number, number, number, number][] = [
  [0.2, -1, 0.1, 0.58],
  [-0.9, 0.3, 0.3, 0.49],
  [0.8, 0.5, -0.3, 0.5],
  [0.1, 0.4, 1, 0.46],
  [-0.3, -0.2, -1, 0.47],
  [0.5, 1, 0.4, 0.6],
  [-0.6, -0.7, 0.5, 0.52],
];

const CUT_SCALE = 1.62; // cortes suaves: caras chicas sobre una forma redonda

function hash3(x: number, y: number, z: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const tx = x - xi, ty = y - yi, tz = z - zi;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty), sz = tz * tz * (3 - 2 * tz);
  let v = 0;
  for (let dz = 0; dz < 2; dz++)
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const w = (dx ? sx : 1 - sx) * (dy ? sy : 1 - sy) * (dz ? sz : 1 - sz);
        v += w * hash3(xi + dx, yi + dy, zi + dz);
      }
  return v;
}

/** Lleva un punto de la esfera unidad a la superficie de la piedra. */
export function rockSurfacePoint(dx: number, dy: number, dz: number, out: THREE.Vector3): THREE.Vector3 {
  const n = 0.75 * noise3(dx * 1.6 + 3, dy * 1.6, dz * 1.6) + 0.25 * noise3(dx * 4 + 9, dy * 4, dz * 4);
  const r = 1 + (n - 0.5) * 0.16;
  out.set(dx * ROCK_AXES.x * r, dy * ROCK_AXES.y * r, dz * ROCK_AXES.z * r);
  // Cortes planos
  for (const [nx, ny, nz, d] of CUTS) {
    const l = Math.hypot(nx, ny, nz);
    const ux = nx / l, uy = ny / l, uz = nz / l;
    const dist = out.x * ux + out.y * uy + out.z * uz;
    const dd = d * CUT_SCALE;
    if (dist > dd) {
      const k = dist - dd;
      out.x -= ux * k;
      out.y -= uy * k;
      out.z -= uz * k;
    }
  }
  return out;
}

/** Malla visible: suave, con color variable para que se lea la rotación. */
export function buildRockGeometry(detail = 4): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    rockSurfacePoint(x, y, z, v);
    pos.setXYZ(i, v.x, v.y, v.z);
    // Manchas: caliza clara con zonas más grises y algún liquen amarillento.
    const m = noise3(x * 3 + 40, y * 3, z * 3);
    const lichen = Math.max(0, noise3(x * 5 + 70, y * 5, z * 5) - 0.68) * 3;
    const base = 0.78 - m * 0.22;
    colors[i * 3] = base + lichen * 0.12;
    colors[i * 3 + 1] = base * 0.97 + lichen * 0.1;
    colors[i * 3 + 2] = base * 0.9 - lichen * 0.05;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/** Puntos para el casco convexo de la física: los del modelo. */
export function buildRockHullPoints(): Float32Array {
  return ROCK_MODEL_HULL.slice();
}

/** Casco de la piedra procedural (por si se vuelve a ella). */
export function buildProceduralHullPoints(): Float32Array {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, 2).deleteAttribute('normal').deleteAttribute('uv'));
  const pos = g.getAttribute('position');
  const out = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    rockSurfacePoint(pos.getX(i), pos.getY(i), pos.getZ(i), v);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  return out;
}
