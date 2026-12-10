// El desierto sin fin alrededor de la montaña (assetMountain.ts): una sola
// forma para todo el llano (adentro y afuera de la grilla de alturas, así no
// hay costura) y, afuera, una malla que sigue a la cámara: fina cerca, gruesa
// lejos, hasta donde la niebla ya cerró.

import * as THREE from 'three';
import { fbm, smoothstep, terrain } from './terrain.ts';

/** El llano, casi plano (m). */
export function plainAt(x: number, z: number): number {
  return (fbm(x / 90, z / 90, 3) - 0.5) * 3;
}

/** Las dunas, encima del llano (m): lomos largos, de través al viento (alargados en x), con el borde torcido. */
export function dunesAt(x: number, z: number): number {
  const wx = x + 40 * (fbm(x / 260 + 3.1, z / 260 - 1.7, 2) - 0.5);
  const wz = z + 40 * (fbm(x / 260 - 4.3, z / 260 + 2.2, 2) - 0.5);
  const big = smoothstep(0.32, 0.78, fbm(wx / 150, wz / 95, 3));
  const small = smoothstep(0.3, 0.8, fbm(wx / 55 + 7, wz / 40 - 3, 2));
  return 7 * big + 2 * small;
}

/**
 * La altura del desierto en los puntos de una grilla sin bordes (el punto
 * (ix, iz) está en (x0 + ix·cell, z0 + iz·cell)). Las últimas medidas quedan
 * guardadas en una tabla de tamaño fijo (1,5 MB): por más que se camine, no crece.
 */
export function desertNodes(x0: number, z0: number, cell: number): (ix: number, iz: number) => number {
  const SIZE = 1 << 17;
  const kx = new Int32Array(SIZE).fill(0x7fffffff), kz = new Int32Array(SIZE), val = new Float32Array(SIZE);
  return (ix, iz) => {
    const k = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) & (SIZE - 1);
    if (kx[k] !== ix || kz[k] !== iz) {
      const x = x0 + ix * cell, z = z0 + iz * cell;
      val[k] = plainAt(x, z) + dunesAt(x, z);
      kx[k] = ix;
      kz[k] = iz;
    }
    return val[k];
  };
}

/** Anillos cuadrados alrededor de la cámara, de CELLS × CELLS cuadros; cada uno con el cuadro el doble de grande. */
const CELLS = 48;
const LEVELS = 6;
/** Lado del cuadro del anillo de adentro (m): 2 m hasta 48 m; el último, 64 m hasta 1536 m. */
const BASE = 2;
/** Cuánto se mueve la cámara antes de rehacerla (m), y desde cuánto se rehace en el momento (un salto). */
const MOVE = 16;
const JUMP = 48;
/** El faldón contra el borde de la montaña (m): tapa las diferencias de detalle. */
const SKIRT = 6;

const SIDE = CELLS + 1;
const MAX_VERTS = LEVELS * (SIDE * SIDE + 8 * CELLS);
const MAX_IDX = LEVELS * (CELLS * CELLS * 6 + 4 * CELLS * 12);

export class DesertMesh {
  readonly mesh: THREE.Mesh;
  /** Se arma acá de a poco; al terminar pasa entero a la malla. */
  private pos = new Float32Array(MAX_VERTS * 3);
  private nor = new Float32Array(MAX_VERTS * 3);
  private col = new Float32Array(MAX_VERTS * 3);
  private uv = new Float32Array(MAX_VERTS * 2);
  private idx = new Uint16Array(MAX_IDX);
  private verts = 0;
  private count = 0;
  private at: { x: number; z: number } | null = null;
  private job: Generator<void> | null = null;
  private uvMeters: number;

  /** `uvMeters`: cuántos metros abarca una repetición de la textura del suelo. */
  constructor(material: THREE.Material, uvMeters: number) {
    this.uvMeters = uvMeters;
    const geo = new THREE.BufferGeometry();
    const attr = (size: number) => new THREE.BufferAttribute(new Float32Array(MAX_VERTS * size), size).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', attr(3));
    geo.setAttribute('normal', attr(3));
    geo.setAttribute('color', attr(3));
    geo.setAttribute('uv', attr(2));
    // Lo que el suelo de la montaña usa y acá no hay (nieve, agua, capas...): todo en 0.
    const none = new THREE.BufferAttribute(new Float32Array(MAX_VERTS), 1);
    for (const name of ['snow', 'flow', 'strata', 'carve', 'shelter', 'glow', 'cliffw']) geo.setAttribute(name, none);
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(MAX_IDX), 1).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.name = 'desierto';
    this.mesh.frustumCulled = false; // rodea a la cámara: siempre hay algo en cuadro
    this.mesh.matrixAutoUpdate = false;
    this.mesh.receiveShadow = true;
  }

  /** Por cuadro: si la cámara se alejó, rehace la malla de a poco (hasta `ms` por cuadro). */
  update(cx: number, cz: number, ms = 1.5): void {
    const b = terrain().bounds;
    // Las dunas dan sombra solo si se está cerca (el mapa de sombras cubre 80 m).
    this.mesh.castShadow = cx < b.xMin + 90 || cx > b.xMax - 90 || cz < b.zMin + 90 || cz > b.zMax - 90;
    const moved = this.at ? Math.max(Math.abs(cx - this.at.x), Math.abs(cz - this.at.z)) : Infinity;
    if (moved > JUMP) ms = Infinity;
    if (moved > JUMP || (!this.job && moved > MOVE)) {
      this.at = { x: cx, z: cz };
      this.job = this.build(cx, cz);
    }
    if (!this.job) return;
    const t0 = performance.now();
    do {
      if (this.job.next().done) {
        this.job = null;
        this.show();
        return;
      }
    } while (performance.now() - t0 < ms);
  }

  private show(): void {
    const g = this.mesh.geometry;
    const put = (a: THREE.BufferAttribute, from: Float32Array | Uint16Array, n: number) => {
      a.array.set(from.subarray(0, n));
      a.clearUpdateRanges();
      a.addUpdateRange(0, n);
      a.needsUpdate = true;
    };
    put(g.attributes.position as THREE.BufferAttribute, this.pos, this.verts * 3);
    put(g.attributes.normal as THREE.BufferAttribute, this.nor, this.verts * 3);
    put(g.attributes.color as THREE.BufferAttribute, this.col, this.verts * 3);
    put(g.attributes.uv as THREE.BufferAttribute, this.uv, this.verts * 2);
    put(g.index!, this.idx, this.count);
    g.setDrawRange(0, this.count);
  }

  private *build(cx: number, cz: number): Generator<void> {
    const T = terrain(), b = T.bounds, H = T.heightAt;
    const { pos, nor, col, uv, idx } = this;
    const rgb: [number, number, number] = [0, 0, 0];
    const at = new Int32Array(SIDE * SIDE);
    let n = 0, q = 0;
    /** El cuadrado que ya cubre el anillo de adentro. */
    let hx0 = 0, hx1 = 0, hz0 = 0, hz1 = 0;
    for (let level = 0; level < LEVELS; level++) {
      const s = BASE << level;
      // Los puntos están fijos en el mundo (la malla no "nada" al caminar) y
      // el centro cae en la grilla del anillo de afuera, que así encaja.
      const x0 = Math.round(cx / (2 * s)) * 2 * s - (CELLS / 2) * s;
      const z0 = Math.round(cz / (2 * s)) * 2 * s - (CELLS / 2) * s;
      const last = level === LEVELS - 1;
      at.fill(-1);
      const vertex = (i: number, j: number): number => {
        const k = j * SIDE + i;
        if (at[k] >= 0) return at[k];
        const x = x0 + i * s, z = z0 + j * s;
        let y: number;
        // En el borde de afuera, los puntos que el anillo siguiente no tiene
        // van en la mitad de los dos de al lado: sin grietas entre anillos.
        if (!last && (i === 0 || i === CELLS) && j % 2) y = (H(x, z - s) + H(x, z + s)) / 2;
        else if (!last && (j === 0 || j === CELLS) && i % 2) y = (H(x - s, z) + H(x + s, z)) / 2;
        else y = H(x, z);
        // Un cuadro a caballo del borde (solo con ?grande): por debajo de la montaña.
        if (x > b.xMin && x < b.xMax && z > b.zMin && z < b.zMax) y -= SKIRT;
        const gx = (H(x + s, z) - H(x - s, z)) / (2 * s), gz = (H(x, z + s) - H(x, z - s)) / (2 * s);
        const g = Math.hypot(gx, gz), inv = 1 / Math.hypot(1, g);
        T.colorAt(x, z, (Math.atan(g) * 180) / Math.PI, rgb, y);
        pos[n * 3] = x; pos[n * 3 + 1] = y; pos[n * 3 + 2] = z;
        nor[n * 3] = -gx * inv; nor[n * 3 + 1] = inv; nor[n * 3 + 2] = -gz * inv;
        col[n * 3] = rgb[0]; col[n * 3 + 1] = rgb[1]; col[n * 3 + 2] = rgb[2];
        uv[n * 2] = x / this.uvMeters; uv[n * 2 + 1] = z / this.uvMeters;
        return (at[k] = n++);
      };
      const below = (v: number): number => {
        for (let k = 0; k < 3; k++) {
          pos[n * 3 + k] = pos[v * 3 + k] - (k === 1 ? SKIRT : 0);
          nor[n * 3 + k] = nor[v * 3 + k];
          col[n * 3 + k] = col[v * 3 + k];
        }
        uv[n * 2] = uv[v * 2]; uv[n * 2 + 1] = uv[v * 2 + 1];
        return n++;
      };
      /** El cuadro es de la montaña (lo dibuja terrainMesh.ts). */
      const inside = (i: number, j: number) =>
        x0 + i * s >= b.xMin && x0 + (i + 1) * s <= b.xMax && z0 + j * s >= b.zMin && z0 + (j + 1) * s <= b.zMax;
      const skirt = (v: number, w: number) => {
        const a = below(v), c = below(w);
        for (const k of [v, a, w, w, a, c, v, w, a, w, c, a]) idx[q++] = k; // las dos caras
      };
      for (let j = 0; j < CELLS; j++) {
        const z = z0 + j * s;
        for (let i = 0; i < CELLS; i++) {
          const x = x0 + i * s;
          if (level > 0 && x >= hx0 && x < hx1 && z >= hz0 && z < hz1) continue;
          if (inside(i, j)) continue;
          const v00 = vertex(i, j), v10 = vertex(i + 1, j), v01 = vertex(i, j + 1), v11 = vertex(i + 1, j + 1);
          idx[q++] = v00; idx[q++] = v01; idx[q++] = v10;
          idx[q++] = v10; idx[q++] = v01; idx[q++] = v11;
          if (inside(i - 1, j)) skirt(v00, v01);
          if (inside(i + 1, j)) skirt(v10, v11);
          if (inside(i, j - 1)) skirt(v00, v10);
          if (inside(i, j + 1)) skirt(v01, v11);
        }
        yield;
      }
      hx0 = x0; hx1 = x0 + CELLS * s;
      hz0 = z0; hz1 = z0 + CELLS * s;
    }
    this.verts = n;
    this.count = q;
  }
}
