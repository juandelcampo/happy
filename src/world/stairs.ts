// Los escalones de la entrada (base.ts: stairAt): de un poco después del
// cráter al primer rellano. El terreno ya los tiene (la física los siente),
// pero su malla, de un vértice por metro, los redondea en rampa: acá van las
// losas de piedra, una por escalón, con las aristas gastadas, cada una un
// poco distinta, medio enterradas en la arena de los costados.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STAIR_HALF, STAIR_RISE, basePaveLine, baseStairLine } from './base.ts';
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
  let endZ = Infinity;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  for (let k = 0; k < risers.length; k++) {
    const i0 = risers[k];
    const i1 = k + 1 < risers.length ? risers[k + 1] : Math.min(pts.length - 1, i0 + 22);
    const p0 = pts[i0], p1 = pts[Math.max(i0, i1 - 1)];
    const top = step(p0.h) * STAIR_RISE;
    const depth = Math.hypot(p1.x - p0.x, p1.z - p0.z) + 0.25;
    endZ = Math.min(endZ, p1.z);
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
  paving(geos, endZ);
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

/**
 * Después de los escalones, el piso sigue empedrado por la curva del rellano
 * hasta la sala: losas chatas, dos o tres por hilera, gastadas y medio
 * enterradas, que siguen el suelo. Falta alguna, y hacia la sala se ralean.
 */
function paving(geos: THREE.BufferGeometry[], fromZ: number): void {
  const line = basePaveLine();
  if (line.length < 2) return;
  const pts: { x: number; z: number; tx: number; tz: number }[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 1e-3) continue;
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    for (let s = 0; s < L; s += 0.1) {
      const z = a.z + tz * s;
      // Desde donde termina la última losa de los escalones.
      if (z < fromZ - 0.05) pts.push({ x: a.x + tx * s, z, tx, tz });
    }
  }
  // La tangente, suavizada (el camino dobla en tramos de 2 m).
  const tan = (i: number) => {
    let x = 0, z = 0;
    for (let j = Math.max(0, i - 15); j <= Math.min(pts.length - 1, i + 15); j++) {
      x += pts[j].tx;
      z += pts[j].tz;
    }
    const l = Math.hypot(x, z) || 1;
    return { x: x / l, z: z / l };
  };
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), m = new THREE.Matrix4();
  let row = 0;
  for (let i = 0; i < pts.length; row++) {
    const n = (u: number) => valueNoise(row * 2.9 + u, 41.7);
    const len = 1.1 + 0.6 * n(0);
    const steps = Math.round(len / 0.1);
    const mid = pts[Math.min(pts.length - 1, i + (steps >> 1))];
    const t = tan(Math.min(pts.length - 1, i + (steps >> 1)));
    const prog = i / pts.length;
    i += steps;
    // Las piedras de la hilera: de un borde al otro, cada una de su ancho.
    const half = STAIR_HALF * (0.9 + 0.1 * n(1)) * (1 - 0.15 * smooth(prog, 0.75, 1));
    const cuts = n(2) < 0.45 ? 2 : 3;
    let at = -half;
    for (let c = 0; c < cuts; c++) {
      const w = c === cuts - 1 ? half - at : ((2 * half) / cuts) * (0.8 + 0.4 * n(3 + c));
      let sx = at + w / 2;
      at += w;
      // El borde, desparejo: las de afuera, unas más cortas que otras.
      let wo = w;
      if (c === 0 || c === cuts - 1) {
        const cut = 0.55 * valueNoise(row * 3.1 + c * 7, 5.5) ** 1.5;
        wo -= cut;
        sx += c === 0 ? cut / 2 : -cut / 2;
      }
      // Falta alguna; hacia la sala, cada vez más.
      const gone = (c === 0 || c === cuts - 1 ? 0.12 : 0.05) + 0.45 * smooth(prog, 0.7, 1);
      if (valueNoise(row * 5.3 + c * 1.7, 9.1) < gone) continue;
      const cx = mid.x - t.z * sx, cz = mid.z + t.x * sx;
      const wi = wo - 0.09, de = len - 0.09 - 0.12 * valueNoise(row * 4.1 + c, 3.3), th = 0.34;
      const g = new RoundedBoxGeometry(wi, th, de, 2, 0.07 + 0.05 * n(6 + c));
      const pos = g.getAttribute('position');
      for (let j = 0; j < pos.count; j++) {
        const x = pos.getX(j), y = pos.getY(j), z = pos.getZ(j);
        if (y > 0) pos.setY(j, y - 0.04 * valueNoise(x * 2.3 + row * 3 + c, z * 2.1) - 0.03 * Math.exp(-((x / (wi * 0.4)) ** 2)));
      }
      g.computeVertexNormals();
      // Acostada en el suelo: la pendiente a lo largo y a lo ancho.
      const hF = heightAt(cx + t.x * de * 0.5, cz + t.z * de * 0.5), hB = heightAt(cx - t.x * de * 0.5, cz - t.z * de * 0.5);
      const hR = heightAt(cx - t.z * wi * 0.5, cz + t.x * wi * 0.5), hL = heightAt(cx + t.z * wi * 0.5, cz - t.x * wi * 0.5);
      const yaw = (n(9 + c) - 0.5) * 0.05;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const zx = t.x * cy - t.z * sy, zz = t.z * cy + t.x * sy;
      Z.set(zx, (hF - hB) / de, zz).normalize();
      X.set(zz, (hL - hR) / wi, -zx).normalize();
      Y.crossVectors(Z, X).normalize();
      X.crossVectors(Y, Z).normalize();
      const sink = 0.07 * valueNoise(row * 1.3 + c, 77);
      const gy = (hF + hB + hR + hL) / 4 + 0.14 - sink;
      m.makeBasis(X, Y, Z).setPosition(cx, gy - (th / 2) * Y.y, cz);
      g.applyMatrix4(m);
      geos.push(g);
    }
  }
}

function smooth(x: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
