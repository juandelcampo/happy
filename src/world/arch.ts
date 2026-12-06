// El arco (massif.ts: ARCH): un puente de roca de borde a borde de la ranura
// que sube al rellano del arco, como los arcos que deja el viento en la
// arenisca. Se pasa por debajo. Grueso en los pies, que se meten en las
// paredes, más fino arriba; las capas de la piedra lo cruzan de costado.
// Una malla aparte (el terreno no puede tener nada encima del camino).

import * as THREE from 'three';
import { ARCH } from './massif.ts';
import { PRECIP_ROOFS } from './precip.ts';
import { carvedMaterial } from './props.ts';
import { fbm, heightAt, terrain } from './terrain.ts';

const sc = (t: number, e: number) => Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** e;
const ss = (t: number, e: number) => Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** e;

/** m sobre el camino: el eje del arco en lo alto, y en los extremos (adentro de la roca). */
const CROWN = 17.5, END = 8;

export function buildArch(): THREE.Object3D | null {
  if (terrain().name !== 'montaña') return null;
  const A = ARCH;
  // Al costado del camino (de pared a pared).
  const nx = -A.tz, nz = A.tx;
  const h0 = heightAt(A.x, A.z);
  // El eje: un arco de círculo que pasa por (0, CROWN) y (±half, END).
  const R = (A.half * A.half + (CROWN - END) ** 2) / (2 * (CROWN - END));
  const cy = CROWN - R;
  const thMax = Math.asin(Math.min(1, A.half / R)) * 1.12;
  const NU = 150, NW = 60;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NU; i++) {
    const eta = -Math.PI / 2 + (Math.PI * i) / NU;
    const cu = ss(eta, 0.3), ce = sc(eta, 0.3);
    const th = cu * thMax;
    // Más grueso y más ancho hacia los pies.
    const f = Math.abs(cu);
    const thick = 6.2 + 4 * f * f, wide = 8.5 + 5 * f * f;
    // Centro del corte y sus ejes: radial (hacia afuera del círculo) y a lo largo del camino.
    const co = R * Math.sin(th), cyy = cy + R * Math.cos(th);
    const rx = Math.sin(th), ry = Math.cos(th);
    for (let j = 0; j <= NW; j++) {
      const om = -Math.PI + (2 * Math.PI * j) / NW;
      const a = sc(om, 0.6) * ce * thick / 2; // radial
      const b = ss(om, 0.6) * ce * wide / 2; // a lo largo del camino
      let o = co + rx * a, y = cyy + ry * a;
      let wx = A.x + nx * o + A.tx * b, wz = A.z + nz * o + A.tz * b, wy = h0 + y;
      // Bultos grandes, capas horizontales que se comen de costado, y grano fino.
      const big = (fbm(wx / 11 + 11.3, wz / 11 + wy / 13, 3) - 0.5) * 4.2;
      const mid = (fbm(wx / 4 + 2.7, wz / 4 - wy / 5, 2) - 0.5) * 1.5;
      const fine = (fbm(wx / 1.9 - wy / 3, wz / 1.9 + 4.2, 2) - 0.5) * 0.7;
      const layer = -0.55 * Math.abs(Math.sin(wy / 1.2 + fbm(wx / 18, wz / 18, 2) * 3));
      const d = big + mid + fine + layer;
      // Hacia afuera desde el eje (las capas comen más los costados que la panza).
      const la = a / (thick / 2), lb = b / (wide / 2);
      const l = Math.hypot(la, lb) || 1;
      const ka = (la / l) * (1 - 0.4 * Math.max(0, -la)), kb = lb / l;
      o += ka * d * rx;
      y += ka * d * ry;
      wx = A.x + nx * o + A.tx * (b + kb * d);
      wz = A.z + nz * o + A.tz * (b + kb * d);
      wy = h0 + y;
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
  // El color de las paredes de la ranura, a la altura del arco.
  const rgb: [number, number, number] = [0, 0, 0], sum = [0, 0, 0];
  for (const s of [-1, 1])
    for (const u of [-6, 0, 6]) {
      const x = A.x + nx * s * 11 + A.tx * u, z = A.z + nz * s * 11 + A.tz * u;
      terrain().colorAt(x, z, 70, rgb, h0 + CROWN);
      for (let c = 0; c < 3; c++) sum[c] += rgb[c] / 6;
    }
  // Debajo del arco no llueve.
  PRECIP_ROOFS.push((x, z) => {
    const dx = x - A.x, dz = z - A.z;
    const u = dx * A.tx + dz * A.tz, v = dx * nx + dz * nz;
    if (Math.abs(u) > 2.6 || Math.abs(v) > A.half - 2) return null;
    return h0 + CROWN;
  });
  const mesh = new THREE.Mesh(g, carvedMaterial(new THREE.Color().setRGB(sum[0], sum[1], sum[2])));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'arco';
  return mesh;
}
