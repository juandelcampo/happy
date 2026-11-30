// Malla del terreno por bloques, con detalle según la distancia. Cerca, un
// vértice por metro; lejos, uno cada 8 m. Cada bloque tiene un faldón que
// baja por debajo del borde para tapar grietas entre niveles de detalle.

import * as THREE from 'three';
import { terrain } from './terrain.ts';

const CHUNK = 64;
const LODS = [
  { until: 110, step: 1 },
  { until: 240, step: 2 },
  { until: 480, step: 4 },
  { until: Infinity, step: 8 },
];

interface Chunk {
  x0: number;
  z0: number;
  step: number;
  mesh: THREE.Mesh | null;
}

export class TerrainMesh {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private material: THREE.MeshStandardMaterial;
  private queue: Chunk[] = [];

  constructor() {
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      map: grainTexture(),
    });
    const b = terrain().bounds;
    for (let z0 = Math.floor(b.zMin / CHUNK) * CHUNK; z0 < b.zMax; z0 += CHUNK)
      for (let x0 = Math.floor(b.xMin / CHUNK) * CHUNK; x0 < b.xMax; x0 += CHUNK) this.chunks.push({ x0, z0, step: 0, mesh: null });
  }

  /** Decide el detalle de cada bloque según la cámara; arma unos pocos por cuadro. */
  update(cx: number, cz: number, budget = 3): void {
    for (const c of this.chunks) {
      const dx = Math.max(0, Math.abs(cx - (c.x0 + CHUNK / 2)) - CHUNK / 2);
      const dz = Math.max(0, Math.abs(cz - (c.z0 + CHUNK / 2)) - CHUNK / 2);
      const d = Math.hypot(dx, dz);
      const step = LODS.find((l) => d < l.until)!.step;
      if (step !== c.step && !this.queue.includes(c)) {
        c.step = step;
        this.queue.push(c);
      }
    }
    // Primero los más cercanos.
    this.queue.sort((a, b) => a.step - b.step);
    for (let i = 0; i < budget && this.queue.length; i++) this.build(this.queue.shift()!);
  }

  /** Arma todo de una vez (al cargar). */
  buildAll(cx: number, cz: number): void {
    this.update(cx, cz, 0);
    while (this.queue.length) this.build(this.queue.shift()!);
  }

  private build(c: Chunk): void {
    const T = terrain();
    const b = T.bounds;
    const step = c.step;
    const x1 = Math.min(c.x0 + CHUNK, b.xMax), z1 = Math.min(c.z0 + CHUNK, b.zMax);
    const x0 = Math.max(c.x0, b.xMin), z0 = Math.max(c.z0, b.zMin);
    const nx = Math.max(1, Math.round((x1 - x0) / step));
    const nz = Math.max(1, Math.round((z1 - z0) / step));
    const cols = nx + 1, rows = nz + 1;
    const gridCount = cols * rows;
    const skirtCount = 2 * (cols + rows);
    const pos = new Float32Array((gridCount + skirtCount) * 3);
    const nor = new Float32Array((gridCount + skirtCount) * 3);
    const col = new Float32Array((gridCount + skirtCount) * 3);
    const uv = new Float32Array((gridCount + skirtCount) * 2);
    const rgb: [number, number, number] = [0, 0, 0];
    const e = Math.max(0.5, step * 0.5);
    for (let iz = 0; iz < rows; iz++) {
      const z = z0 + ((z1 - z0) * iz) / nz;
      for (let ix = 0; ix < cols; ix++) {
        const x = x0 + ((x1 - x0) * ix) / nx;
        const i = iz * cols + ix;
        const y = T.heightAt(x, z);
        const gx = (T.heightAt(x + e, z) - T.heightAt(x - e, z)) / (2 * e);
        const gz = (T.heightAt(x, z + e) - T.heightAt(x, z - e)) / (2 * e);
        const inv = 1 / Math.hypot(gx, 1, gz);
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        nor[i * 3] = -gx * inv; nor[i * 3 + 1] = inv; nor[i * 3 + 2] = -gz * inv;
        T.colorAt(x, z, (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI, rgb);
        col[i * 3] = rgb[0]; col[i * 3 + 1] = rgb[1]; col[i * 3 + 2] = rgb[2];
        uv[i * 2] = x / 6; uv[i * 2 + 1] = z / 6;
      }
    }
    const idx: number[] = [];
    for (let iz = 0; iz < nz; iz++)
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * cols + ix, bb = a + 1, cc = a + cols, d = cc + 1;
        idx.push(a, cc, bb, bb, cc, d);
      }
    // Faldón: copia del borde, más abajo.
    const border: number[] = [];
    for (let ix = 0; ix < cols; ix++) border.push(ix); // borde z0
    for (let iz = 1; iz < rows; iz++) border.push(iz * cols + nx); // borde x1
    for (let ix = nx - 1; ix >= 0; ix--) border.push(nz * cols + ix); // borde z1
    for (let iz = nz - 1; iz >= 1; iz--) border.push(iz * cols); // borde x0
    const drop = step * 2 + 1;
    border.forEach((bi, k) => {
      const si = gridCount + k;
      pos[si * 3] = pos[bi * 3]; pos[si * 3 + 1] = pos[bi * 3 + 1] - drop; pos[si * 3 + 2] = pos[bi * 3 + 2];
      for (let q = 0; q < 3; q++) { nor[si * 3 + q] = nor[bi * 3 + q]; col[si * 3 + q] = col[bi * 3 + q] * 0.8; }
      uv[si * 2] = uv[bi * 2]; uv[si * 2 + 1] = uv[bi * 2 + 1];
    });
    for (let k = 0; k < border.length; k++) {
      const a = border[k], bnext = border[(k + 1) % border.length];
      const sa = gridCount + k, sb = gridCount + ((k + 1) % border.length);
      idx.push(a, sa, bnext, bnext, sa, sb, a, bnext, sa, bnext, sb, sa); // las dos caras
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(gridCount + skirtCount > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    if (c.mesh) {
      c.mesh.geometry.dispose();
      c.mesh.geometry = geo;
    } else {
      c.mesh = new THREE.Mesh(geo, this.material);
      c.mesh.receiveShadow = true;
      c.mesh.matrixAutoUpdate = false;
      this.group.add(c.mesh);
    }
    // Solo los bloques cercanos reciben sombra (más barato).
    c.mesh.receiveShadow = step <= 2;
  }
}

/** Grano suave para que el suelo no sea plano de color. */
function grainTexture(): THREE.Texture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 215 + Math.random() * 40;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
