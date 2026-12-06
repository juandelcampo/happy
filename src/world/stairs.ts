// Los escalones de la entrada (base.ts: stairAt): de un poco después del
// cráter al primer rellano. El terreno ya los tiene (la física los siente),
// pero su malla, de un vértice por metro, los redondea en rampa: acá van las
// losas de piedra, una por escalón, con las aristas gastadas, cada una un
// poco distinta, medio enterradas en la arena de los costados.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STAIR_HALF, STAIR_RISE, baseStairLine } from './base.ts';
import { carvedMaterial } from './props.ts';
import { heightAt, terrain, valueNoise } from './terrain.ts';

export function buildStairs(): THREE.Object3D | null {
  const line = baseStairLine();
  if (line.length < 2) return null;
  // El eje, cada 10 cm, con su altura (los escalones son saltos en ella).
  const pts: { x: number; z: number; tx: number; tz: number; h: number }[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    for (let s = 0; s < L; s += 0.1) {
      const x = a.x + tx * s, z = a.z + tz * s;
      pts.push({ x, z, tx, tz, h: heightAt(x, z) });
    }
  }
  // Las contrahuellas: donde se pasa de un escalón al siguiente (las huellas
  // están justo en múltiplos de su alto; la subida, a mitad de camino).
  const risers: number[] = [];
  const step = (h: number) => Math.floor(h / STAIR_RISE + 0.5);
  for (let i = 1; i < pts.length; i++) if (step(pts[i].h) > step(pts[i - 1].h)) risers.push(i);
  if (risers.length < 2) return null;
  const geos: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  for (let k = 0; k < risers.length; k++) {
    const i0 = risers[k];
    const i1 = k + 1 < risers.length ? risers[k + 1] : Math.min(pts.length - 1, i0 + 22);
    const p0 = pts[i0], p1 = pts[Math.max(i0, i1 - 1)];
    const top = step(p0.h) * STAIR_RISE;
    const depth = Math.hypot(p1.x - p0.x, p1.z - p0.z) + 0.25;
    const n = (u: number) => valueNoise(k * 3.7 + u, 11.3);
    const half = STAIR_HALF * (0.92 + 0.12 * n(0));
    const thick = 0.75;
    const g = new RoundedBoxGeometry(half * 2, thick, depth, 2, 0.14 + 0.08 * n(1));
    // Gastadas: el medio, por donde se pisa, más hundido; los bordes irregulares.
    const pos = g.getAttribute('position');
    for (let j = 0; j < pos.count; j++) {
      const x = pos.getX(j), y = pos.getY(j), z = pos.getZ(j);
      if (y > 0) {
        const worn = 0.06 * Math.exp(-((x / (half * 0.55)) ** 2)) * (0.6 + 0.8 * valueNoise(x * 0.7 + k, z * 0.7));
        pos.setY(j, y - worn - 0.03 * valueNoise(x * 2.1 + k * 5, z * 2.3));
      }
      pos.setZ(j, z + (z > 0 ? 0.08 : -0.06) * (valueNoise(x * 0.9 + k * 2, y + 7) - 0.5));
    }
    g.computeVertexNormals();
    // De la contrahuella hacia arriba de la huella, girada según el camino y apenas torcida.
    const cx = (p0.x + p1.x) / 2, cz = (p0.z + p1.z) / 2;
    const yaw = Math.atan2(p0.tx, p0.tz) + (n(2) - 0.5) * 0.06;
    e.set((n(3) - 0.5) * 0.02, yaw, (n(4) - 0.5) * 0.025);
    q.setFromEuler(e);
    m.compose(v.set(cx, top + 0.04 - thick / 2, cz), q, s.set(1, 1, 1));
    g.applyMatrix4(m);
    geos.push(g);
  }
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  // El color de la arenisca de las rocas.
  const rgb: [number, number, number] = [0, 0, 0];
  const mid = pts[Math.floor(pts.length / 2)];
  terrain().colorAt(mid.x + 30, mid.z, 70, rgb, mid.h + 4);
  const mesh = new THREE.Mesh(merged, carvedMaterial(new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2])));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'escalones';
  return mesh;
}
