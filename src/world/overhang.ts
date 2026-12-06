// La roca que cuelga sobre la cornisa (massif.ts: OVERHANG). El terreno es
// un mapa de alturas y no puede tener nada encima del camino: esto es una
// malla aparte. Un bloque largo que sale de la pared a unos 5 m sobre el
// camino y llega hasta pasado el borde de afuera, con la cara de abajo casi
// plana (una capa que se desprendió de abajo), los bordes gastados y la misma
// piedra que las paredes. Solo se ve: queda por encima de la piedra y de la
// cabeza, y del lado de la pared se mete en la roca.

import * as THREE from 'three';
import { OVERHANG } from './massif.ts';
import { PRECIP_ROOFS } from './precip.ts';
import { carvedMaterial } from './props.ts';
import { fbm, heightAt, terrain } from './terrain.ts';

/** cos/sin con exponente (superelipse): e < 1, más cuadrado. */
const sc = (t: number, e: number) => Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** e;
const ss = (t: number, e: number) => Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** e;

export function buildOverhang(): THREE.Object3D | null {
  if (terrain().name !== 'montaña') return null;
  const O = OVERHANG;
  const L = Math.hypot(O.x1 - O.x0, O.z1 - O.z0);
  // Hacia la pared: hacia el eje de la montaña.
  let nx = -O.tz, nz = O.tx;
  const mx = (O.x0 + O.x1) / 2, mz = (O.z0 + O.z1) / 2;
  if (nx * -mx + nz * -mz < 0) { nx = -nx; nz = -nz; }
  // El bloque, en su marco: u a lo largo, v hacia la pared, y hacia arriba.
  const clear = 4.8; // m del camino a la cara de abajo, en el borde de afuera
  const vOut = -5, vIn = 15; // del vacío (pasado el borde) a adentro de la pared
  const thick = 7;
  const NU = 140, NW = 56;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NU; i++) {
    const eta = -Math.PI / 2 + (Math.PI * i) / NU;
    for (let j = 0; j <= NW; j++) {
      const om = -Math.PI + (2 * Math.PI * j) / NW;
      // Superelipsoide: puntas redondeadas, el corte casi un rectángulo.
      const cu = ss(eta, 0.35), ce = sc(eta, 0.35);
      let v = sc(om, 0.45) * ce, y = ss(om, 0.45) * ce;
      const u = (cu * 0.5 + 0.5) * L;
      v = (vOut + vIn) / 2 + v * (vIn - vOut) / 2;
      y = thick / 2 + y * thick / 2;
      // El suelo del camino debajo de este punto (sobre el eje del camino).
      const px = O.x0 + O.tx * u, pz = O.z0 + O.tz * u;
      const ground = heightAt(px, pz);
      // Más bajo hacia el medio (pesa); la cara de abajo sube un poco hacia afuera.
      const sag = Math.sin(Math.PI * (u / L)) * 0.9;
      let wy = ground + clear - sag + y + Math.max(0, -v) * 0.12;
      let wx = px + nx * v, wz = pz + nz * v;
      // Roca: bultos grandes, capas horizontales (como las cornisas de la pared) y grano fino.
      const big = (fbm(wx / 9 + 3.1, wz / 9 + wy / 13, 3) - 0.5) * 2.4;
      const fine = (fbm(wx / 2.1 - wy / 3, wz / 2.1 + 7, 2) - 0.5) * 0.7;
      const layer = -0.45 * Math.abs(Math.sin(wy / 1.35 + fbm(wx / 20, wz / 20, 2) * 3));
      const d = big + fine + layer;
      // Hacia afuera desde el centro del corte (en v, y), sin tocar la cara de adentro de la pared.
      const cv = v - (vOut + vIn) / 2, cy = y - thick / 2;
      const cl = Math.hypot(cv, cy * 2) || 1;
      wx += (nx * cv / cl) * d;
      wz += (nz * cv / cl) * d;
      wy += ((cy * 2) / cl) * d * 0.6;
      pos.push(wx, wy, wz);
    }
  }
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NW; j++) {
      const a = i * (NW + 1) + j, b = a + NW + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // El color de la pared de al lado (como los vértices del terreno).
  const rgb: [number, number, number] = [0, 0, 0], sum = [0, 0, 0];
  for (let k = 0; k < 6; k++) {
    const u = (k + 0.5) / 6 * L;
    const x = O.x0 + O.tx * u + nx * 9, z = O.z0 + O.tz * u + nz * 9;
    terrain().colorAt(x, z, 70, rgb, heightAt(x, z));
    for (let c = 0; c < 3; c++) sum[c] += rgb[c] / 6;
  }
  // La lluvia y la nieve no pasan por debajo.
  PRECIP_ROOFS.push((x, z) => {
    const dx = x - O.x0, dz = z - O.z0;
    const u = dx * O.tx + dz * O.tz, v = dx * nx + dz * nz;
    if (u < 1 || u > L - 1 || v < vOut + 1 || v > vIn) return null;
    return heightAt(O.x0 + O.tx * u, O.z0 + O.tz * u) + clear + thick - 1;
  });
  const mesh = new THREE.Mesh(g, carvedMaterial(new THREE.Color().setRGB(sum[0], sum[1], sum[2])));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'voladizo';
  return mesh;
}
