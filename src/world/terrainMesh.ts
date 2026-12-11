// Malla del terreno por bloques, con detalle según la distancia. Cerca, un
// vértice por metro; lejos, uno cada 8 m. Cada bloque tiene un faldón que
// baja por debajo del borde para tapar grietas entre niveles de detalle.

import * as THREE from 'three';
import { loadTexture } from '../render/bitmapTexture.ts';
import { P } from '../config.ts';
import { PERF_FLAGS } from '../debug/perfFlags.ts';
import { runoffMeanderAt, runoffReady, runoffStep } from './runoff.ts';
import { smoothstep, terrain } from './terrain.ts';
import { STRATA_AVG, STRATA_PAL } from './base.ts';
import { DesertMesh } from './desert.ts';

const CHUNK = 64;
const LODS = [
  // Solo con T.fineMesh: las curvas entre las alturas, sin que se vean tramos rectos.
  { until: 14, step: 0.5 },
  { until: 110, step: 1 },
  { until: 240, step: 2 },
  { until: 480, step: 4 },
  { until: Infinity, step: 8 },
];

/**
 * Lejos (detalle 4 u 8: sin sombras), los bloques de cada cuadrado de
 * SUPER×SUPER se dibujan juntos, en una sola malla con las mismas
 * geometrías pegadas: se ve igual y son muchas menos llamadas a la GPU.
 */
const SUPER = 4;
const MERGE_FROM_STEP = 4;

/**
 * El suelo, después de todo lo opaco (la piedra tapa media pantalla, y lo que
 * queda atrás no se calcula), y el desierto, que está más lejos, después de
 * la montaña. Sin esto three ordena por material antes que por distancia, y
 * el del suelo, el más caro, iba primero. La imagen es la misma.
 */
/** Cuadros de ancho de cada franja de triángulos (dos filas entran en la memoria de vértices de la GPU). */
const STRIP = 14;
const GROUND_ORDER = 1;
const DESERT_ORDER = 2;

/** ms por cuadro para armar los bloques que cambian de detalle (uno fino entero son 35 a 75 ms: un tirón). */
const BUILD_MS = 4;

interface Chunk {
  x0: number;
  z0: number;
  step: number;
  mesh: THREE.Mesh | null;
  sup: Super;
}

interface Super {
  chunks: Chunk[];
  mesh: THREE.Mesh | null;
  dirty: boolean;
}

export class TerrainMesh {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private material: THREE.MeshStandardMaterial;
  private queue: Chunk[] = [];
  /** El bloque que se está armando, de a filas (se muestra recién entero). */
  private job: { c: Chunk; step: number; rows: Generator<void, THREE.BufferGeometry> } | null = null;
  private runoffDone = false;
  /** Los bloques (por cuadrado) a los que falta ponerles el agua. */
  private toWet: Chunk[][] | null = null;
  private supers = new Map<string, Super>();
  private merging = PERF_FLAGS.terrainMerge;
  /** Lo que sigue afuera de los bordes, si el terreno no termina ahí. */
  private desert: DesertMesh | null = null;
  private last = PERF_FLAGS.groundLast;

  constructor() {
    this.material = groundMaterial();
    if (terrain().endless) {
      this.desert = new DesertMesh(this.material, UV_METERS);
      this.desert.mesh.renderOrder = this.last ? DESERT_ORDER : 0;
      this.group.add(this.desert.mesh);
    }
    const b = terrain().bounds;
    for (let z0 = Math.floor(b.zMin / CHUNK) * CHUNK; z0 < b.zMax; z0 += CHUNK)
      for (let x0 = Math.floor(b.xMin / CHUNK) * CHUNK; x0 < b.xMax; x0 += CHUNK) {
        const key = `${Math.floor(x0 / (CHUNK * SUPER))},${Math.floor(z0 / (CHUNK * SUPER))}`;
        let sup = this.supers.get(key);
        if (!sup) this.supers.set(key, (sup = { chunks: [], mesh: null, dirty: true }));
        const c: Chunk = { x0, z0, step: 0, mesh: null, sup };
        sup.chunks.push(c);
        this.chunks.push(c);
      }
  }

  /**
   * Junta (o separa) los bloques lejanos de cada cuadrado que cambió: si
   * todos están armados y lejos, una malla sola; si no, cada uno la suya.
   */
  private regroup(all = false): void {
    let merged = 0;
    if (this.merging !== PERF_FLAGS.terrainMerge) {
      this.merging = PERF_FLAGS.terrainMerge;
      for (const sup of this.supers.values()) sup.dirty = true;
    }
    for (const sup of this.supers.values()) {
      if (!sup.dirty) continue;
      const far = this.merging && sup.chunks.every((c) => c.mesh && c.step >= MERGE_FROM_STEP);
      // Pegar es lo que tarda: de a un cuadrado por vez (mientras, queda como estaba).
      if (far && !all && merged++ > 0) continue;
      sup.dirty = false;
      if (sup.mesh) {
        sup.mesh.geometry.dispose();
        this.group.remove(sup.mesh);
        sup.mesh = null;
      }
      if (far) {
        sup.mesh = new THREE.Mesh(mergeGeometries(sup.chunks.map((c) => c.mesh!.geometry)), this.material);
        sup.mesh.matrixAutoUpdate = false;
        sup.mesh.receiveShadow = false;
        sup.mesh.castShadow = false;
        sup.mesh.renderOrder = this.last ? GROUND_ORDER : 0;
        this.group.add(sup.mesh);
      }
      // Los que ya están en la malla junta, afuera de la escena: escondidos,
      // three los recorría igual (más de mil) varias veces por cuadro.
      for (const c of sup.chunks) {
        if (!c.mesh) continue;
        if (far) c.mesh.removeFromParent();
        else if (!c.mesh.parent) this.group.add(c.mesh);
      }
    }
  }

  /** Para medir (PERF_FLAGS.groundLast): el suelo al final, o en el orden de three. */
  setLast(on: boolean): void {
    if (on === this.last) return;
    this.last = on;
    if (this.desert) this.desert.mesh.renderOrder = on ? DESERT_ORDER : 0;
    for (const c of this.chunks) if (c.mesh) c.mesh.renderOrder = on ? GROUND_ORDER : 0;
    for (const s of this.supers.values()) if (s.mesh) s.mesh.renderOrder = on ? GROUND_ORDER : 0;
  }

  /** Decide el detalle de cada bloque según la cámara (los arma `tick`, de a uno). */
  update(cx: number, cz: number): void {
    terrain().warm?.(cx, cz, 2);
    (this.material.userData.setCliff as (on: number, id: number, scale: number, bump: number) => void)(
      P.doreCliff, P.doreCliffTex, P.doreCliffScale, P.doreCliffBump);
    const gr = this.material.userData.ground as { groundGrain: { value: number }; groundMix: { value: number } };
    gr.groundGrain.value = P.groundGrain;
    gr.groundMix.value = P.groundMix;
    for (const c of this.chunks) {
      const dx = Math.max(0, Math.abs(cx - (c.x0 + CHUNK / 2)) - CHUNK / 2);
      const dz = Math.max(0, Math.abs(cz - (c.z0 + CHUNK / 2)) - CHUNK / 2);
      const d = Math.hypot(dx, dz);
      const step = LODS.find((l) => d < l.until && (l.step >= 1 || terrain().fineMesh))!.step;
      if (step !== c.step && !this.queue.includes(c)) {
        c.step = step;
        this.queue.push(c);
      }
    }
    // Primero los más cercanos.
    this.queue.sort((a, b) => a.step - b.step);
    this.regroup();
  }

  /**
   * Por cuadro: el desierto sigue a la cámara; avanza el mapa de
   * escurrimiento (unos ms) y, cuando está listo, les pone el agua a los
   * bloques que ya estaban armados.
   */
  tick(cx: number, cz: number): void {
    this.desert?.update(cx, cz);
    this.work(BUILD_MS);
    if (this.runoffDone) return;
    if (!this.toWet) {
      if (!runoffStep(1.5)) return;
      this.toWet = [...this.supers.values()].map((s) => s.chunks);
    }
    // De a un cuadrado por cuadro: todos juntos congelaban el juego un momento.
    const chunks = this.toWet.pop();
    if (!chunks) {
      this.runoffDone = true;
      this.toWet = null;
      return;
    }
    for (const c of chunks) {
      const g = c.mesh?.geometry;
      if (!g) continue;
      const pos = g.attributes.position, flow = g.attributes.flow as THREE.BufferAttribute;
      for (let i = 0; i < flow.count; i++) flow.setX(i, runoffMeanderAt(pos.getX(i), pos.getZ(i)));
      flow.needsUpdate = true;
      c.sup.dirty = true;
    }
    this.regroup();
  }

  /** Arma los bloques de la cola, hasta `ms`. (Los que van juntos en una malla se pegan después, en `update`.) */
  private work(ms: number): void {
    const t0 = performance.now();
    do {
      if (!this.job) {
        const c = this.queue.shift();
        if (!c) return;
        this.job = { c, step: c.step, rows: this.rows(c) };
      }
      const { c, step, rows } = this.job;
      if (c.step !== step) {
        this.job = null; // ya pide otro detalle: está otra vez en la cola
        continue;
      }
      const r = rows.next();
      if (r.done) {
        this.job = null;
        this.build(c, r.value);
      }
    } while (performance.now() - t0 < ms);
  }

  /** El terreno cambió: lo que se estaba armando no vale. */
  private restart(): void {
    if (this.job && !this.queue.includes(this.job.c)) this.queue.unshift(this.job.c);
    this.job = null;
    forgetHeights();
  }

  /** Arma todo de una vez (al cargar). */
  buildAll(cx: number, cz: number): void {
    this.desert?.update(cx, cz);
    this.update(cx, cz);
    while (this.queue.length) this.build(this.queue.shift()!);
    this.regroup(true);
  }

  /** Los bloques que tocan el cuadrado de lado 2r alrededor de (x, z). */
  private near(x: number, z: number, r: number): Chunk[] {
    return this.chunks.filter((c) => c.mesh && c.x0 < x + r && c.x0 + CHUNK > x - r && c.z0 < z + r && c.z0 + CHUNK > z - r);
  }

  /** Rearma ya los bloques de alrededor (el terreno cambió ahí). */
  rebuildNear(x: number, z: number, r: number): void {
    this.restart();
    for (const c of this.near(x, z, r)) this.build(c);
    this.regroup(true);
  }

  /**
   * Arma ahora los bloques de alrededor con el terreno como está, sin
   * mostrarlos: devuelve con qué ponerlos en un instante (para cambiar el
   * suelo en un cuadro sin trabar el juego). Si mientras tanto un bloque
   * cambió de detalle, se rearma.
   */
  bakeNear(x: number, z: number, r: number): () => void {
    this.restart();
    const baked = this.near(x, z, r).map((c) => ({ c, step: c.step, geo: this.geometry(c) }));
    return () => {
      for (const { c, step, geo } of baked) {
        if (c.step === step && c.mesh) {
          c.mesh.geometry.dispose();
          c.mesh.geometry = geo;
        } else {
          geo.dispose();
          this.build(c);
        }
        c.sup.dirty = true;
      }
      // (Lo que se estaba armando era con el terreno de antes.)
      this.restart();
      this.regroup(true);
    };
  }

  private build(c: Chunk, geo = this.geometry(c)): void {
    c.sup.dirty = true;
    const step = c.step;
    if (c.mesh) {
      c.mesh.geometry.dispose();
      c.mesh.geometry = geo;
    } else {
      c.mesh = new THREE.Mesh(geo, this.material);
      c.mesh.receiveShadow = true;
      c.mesh.matrixAutoUpdate = false;
      c.mesh.renderOrder = this.last ? GROUND_ORDER : 0;
    }
    // Solo los bloques cercanos reciben sombra (más barato). Los más cercanos
    // también la proyectan: si no, la sombra de una roca sobre la ladera
    // atraviesa la ladera y cae suelta en la pared de enfrente.
    c.mesh.receiveShadow = step <= 2;
    c.mesh.castShadow = step <= 1;
  }

  private geometry(c: Chunk): THREE.BufferGeometry {
    const rows = this.rows(c);
    for (;;) {
      const r = rows.next();
      if (r.done) return r.value;
    }
  }

  /** La malla de un bloque, fila por fila. */
  private *rows(c: Chunk): Generator<void, THREE.BufferGeometry> {
    const T = terrain();
    const b = T.bounds;
    const step = c.step;
    const x1 = Math.min(c.x0 + CHUNK, b.xMax), z1 = Math.min(c.z0 + CHUNK, b.zMax);
    const x0 = Math.max(c.x0, b.xMin), z0 = Math.max(c.z0, b.zMin);
    const nx = Math.max(1, Math.round((x1 - x0) / step));
    const nz = Math.max(1, Math.round((z1 - z0) / step));
    const cols = nx + 1, rows = nz + 1;
    const gridCount = cols * rows;
    // Justo los del borde: cuatro de más quedaban en (0, 0, 0), la esfera del
    // bloque llegaba hasta ahí (550 m en vez de ~50) y nunca se descartaba:
    // se dibujaban también los de atrás, y todos en el mapa de sombras.
    const skirtCount = 2 * (nx + nz);
    const pos = new Float32Array((gridCount + skirtCount) * 3);
    const nor = new Float32Array((gridCount + skirtCount) * 3);
    const col = new Float32Array((gridCount + skirtCount) * 3);
    const uv = new Float32Array((gridCount + skirtCount) * 2);
    const snow = new Float32Array(gridCount + skirtCount);
    const flow = new Float32Array(gridCount + skirtCount);
    const strata = new Float32Array(gridCount + skirtCount);
    const carve = new Float32Array(gridCount + skirtCount);
    const shelter = new Float32Array(gridCount + skirtCount);
    const glow = new Float32Array(gridCount + skirtCount);
    const cliffW = new Float32Array(gridCount + skirtCount);
    const water = runoffReady();
    const rgb: [number, number, number] = [0, 0, 0];
    // La que se ve (la cueva no se cava en el dibujo), guardada por metro:
    // los bloques vecinos y los otros detalles comparten los puntos.
    const H = cachedHeight(T);
    // Los cantos, pulidos (de cerca): la grilla de este bloque y un margen.
    const pol = polish(T, H, x0, z0, (x1 - x0) / nx, (z1 - z0) / nz, cols, rows, step);
    // Las alturas de la grilla y un borde (de ahí salen las pendientes: no
    // se vuelve a medir el terreno). Con el pulido, ya están (sin pulir).
    const gm = pol ? pol.m : 1, gW = cols + 2 * gm;
    let G: Float32Array;
    if (pol) G = pol.base;
    else {
      G = new Float32Array(gW * (rows + 2 * gm));
      for (let j = 0; j < rows + 2 * gm; j++) {
        if (j % 4 === 3) yield;
        for (let i = 0; i < gW; i++) G[j * gW + i] = H(x0 + ((x1 - x0) * (i - gm)) / nx, z0 + ((z1 - z0) * (j - gm)) / nz);
      }
    }
    const gdx = (x1 - x0) / nx, gdz = (z1 - z0) / nz;
    for (let iz = 0; iz < rows; iz++) {
      const z = z0 + ((z1 - z0) * iz) / nz;
      for (let ix = 0; ix < cols; ix++) {
        const x = x0 + ((x1 - x0) * ix) / nx;
        const i = iz * cols + ix;
        // De lejos (celdas de 4 y 8 m), el promedio de la celda: con la altura
        // de un solo punto, una pared que corre en diagonal a la grilla cae
        // arriba o abajo de vértice en vértice, y el borde contra el cielo
        // sale en escalones.
        const gk = (iz + gm) * gW + ix + gm;
        let y = pol ? pol.h[gk] : G[gk];
        if (step >= 4 && !pol) {
          const q = step * 0.3;
          y = (2 * y + H(x - q, z - q) + H(x + q, z - q) + H(x - q, z + q) + H(x + q, z + q)) / 6;
        }
        let gx: number, gz: number;
        if (pol) {
          // La pendiente de la forma pulida: el sombreado también redondea el canto.
          const k = (iz + pol.m) * pol.w + ix + pol.m;
          gx = (pol.h[k + 1] - pol.h[k - 1]) / (2 * pol.dx);
          gz = (pol.h[k + pol.w] - pol.h[k - pol.w]) / (2 * pol.dz);
        } else {
          gx = (G[gk + 1] - G[gk - 1]) / (2 * gdx);
          gz = (G[gk + gW] - G[gk - gW]) / (2 * gdz);
        }
        // Al pie o en el borde de una pared, la pendiente de cerca es la del
        // suelo, pero la malla une este punto con el de al lado, ya en la
        // pared: con esa normal la pared se iluminaba como si fuera llana
        // (manchas claras). Si la de la malla es más empinada, vale esa.
        const gx2 = (G[gk + 1] - G[gk - 1]) / (2 * gdx);
        const gz2 = (G[gk + gW] - G[gk - gW]) / (2 * gdz);
        if (!pol && gx2 * gx2 + gz2 * gz2 > (gx * gx + gz * gz) * 1.5 + 0.5) { gx = gx2; gz = gz2; }
        // Pared (0..1) a la escala de la malla: la cara de cada triángulo
        // sola, en una pared en diagonal, alterna empinado y llano (dientes).
        const gw = Math.max(Math.hypot(gx, gz), Math.hypot(gx2, gz2));
        cliffW[i] = 1 - smoothstep(0.5, 0.8, 1 / Math.hypot(1, gw));
        const inv = 1 / Math.hypot(gx, 1, gz);
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        nor[i * 3] = -gx * inv; nor[i * 3 + 1] = inv; nor[i * 3 + 2] = -gz * inv;
        const slope = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
        T.colorAt(x, z, slope, rgb, y);
        const sn = T.snowAt ? T.snowAt(x, z, slope) : 0;
        snow[i] = sn;
        strata[i] = T.strataAt ? T.strataAt(x, z) : 0;
        carve[i] = T.carveAt ? T.carveAt(x, z) : 0;
        shelter[i] = T.shelterAt ? T.shelterAt(x, z, y) : 0;
        glow[i] = T.glowAt ? T.glowAt(x, z, y) : 0;
        if (water) flow[i] = runoffMeanderAt(x, z);
        col[i * 3] = rgb[0] + (SNOW_TINT[0] - rgb[0]) * sn;
        col[i * 3 + 1] = rgb[1] + (SNOW_TINT[1] - rgb[1]) * sn;
        col[i * 3 + 2] = rgb[2] + (SNOW_TINT[2] - rgb[2]) * sn;
        uv[i * 2] = x / UV_METERS; uv[i * 2 + 1] = z / UV_METERS;
      }
      yield;
    }
    // En franjas angostas, no por filas enteras: la GPU se acuerda de los
    // últimos vértices que calculó, y con filas largas, al volver por la fila
    // siguiente ya se los había olvidado (los calculaba todos dos veces).
    const idx = new Uint32Array(nx * nz * 6 + 2 * (nx + nz) * 12);
    let q = 0;
    const put = (a: number, b: number, c: number, d: number, e: number, f: number) => {
      idx[q++] = a; idx[q++] = b; idx[q++] = c; idx[q++] = d; idx[q++] = e; idx[q++] = f;
    };
    for (let s0 = 0; s0 < nx; s0 += STRIP)
    for (let iz = 0; iz < nz; iz++)
      for (let ix = s0; ix < Math.min(nx, s0 + STRIP); ix++) {
        const a = iz * cols + ix, bb = a + 1, cc = a + cols, d = cc + 1;
        // La diagonal que va a lo largo de la pared (une las dos esquinas
        // más parejas): con la otra, una pared en diagonal queda en dientes.
        const ya = pos[a * 3 + 1], yb = pos[bb * 3 + 1], yc = pos[cc * 3 + 1], yd = pos[d * 3 + 1];
        if (Math.abs(ya - yd) < Math.abs(yb - yc)) put(a, cc, d, a, d, bb);
        else put(a, cc, bb, bb, cc, d);
      }
    // De cerca, lo que se dibuja (pulido) queda a mano para lo que se apoya (meshHeightAt).
    const key = `${c.x0},${c.z0}`;
    if (step <= 1) {
      const ys = new Float32Array(gridCount);
      for (let i = 0; i < gridCount; i++) ys[i] = pos[i * 3 + 1];
      DRAWN.set(key, { x0, z0, cols, rows, dx: (x1 - x0) / nx, dz: (z1 - z0) / nz, ys });
    } else DRAWN.delete(key);
    // Faldón: copia del borde, más abajo.
    const border: number[] = [];
    for (let ix = 0; ix < cols; ix++) border.push(ix); // borde z0
    for (let iz = 1; iz < rows; iz++) border.push(iz * cols + nx); // borde x1
    for (let ix = nx - 1; ix >= 0; ix--) border.push(nz * cols + ix); // borde z1
    for (let iz = nz - 1; iz >= 1; iz--) border.push(iz * cols); // borde x0
    const drop = step * 2 + 1;
    border.forEach((bi, k) => {
      const si = gridCount + k;
      // Hasta abajo del vecino de afuera: donde una pared cae justo en el
      // borde entre dos bloques de distinto detalle, el faldón la tapa entera.
      // (El vecino puede tener menos detalle: su borde une puntos cada 8 m,
      // y entre dos de esos puntos la pared no está; se mira a lo largo del
      // borde hasta esa distancia.)
      const bx = pos[bi * 3], bz = pos[bi * 3 + 2];
      const onZ = bz <= z0 || bz >= z1, onX = bx <= x0 || bx >= x1;
      let low = pos[bi * 3 + 1];
      // (Siempre: queda bajo tierra, a lo largo del borde, y una pared que
      // corre pegada al borde no avisa con un escalón al lado.)
      for (const d of [-8, -4, -2, 2, 4, 8]) low = Math.min(low, onZ ? H(bx + d, bz) : low, onX ? H(bx, bz + d) : low);
      pos[si * 3] = bx; pos[si * 3 + 1] = low - drop; pos[si * 3 + 2] = bz;
      for (let q = 0; q < 3; q++) { nor[si * 3 + q] = nor[bi * 3 + q]; col[si * 3 + q] = col[bi * 3 + q] * 0.8; }
      uv[si * 2] = uv[bi * 2]; uv[si * 2 + 1] = uv[bi * 2 + 1];
      snow[si] = snow[bi];
      strata[si] = strata[bi];
      carve[si] = carve[bi];
      shelter[si] = shelter[bi];
      glow[si] = glow[bi];
      cliffW[si] = cliffW[bi];
      flow[si] = flow[bi];
    });
    for (let k = 0; k < border.length; k++) {
      const a = border[k], bnext = border[(k + 1) % border.length];
      const sa = gridCount + k, sb = gridCount + ((k + 1) % border.length);
      put(a, sa, bnext, bnext, sa, sb); // las dos caras
      put(a, bnext, sa, bnext, sb, sa);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('snow', new THREE.BufferAttribute(snow, 1));
    geo.setAttribute('flow', new THREE.BufferAttribute(flow, 1));
    geo.setAttribute('strata', new THREE.BufferAttribute(strata, 1));
    geo.setAttribute('carve', new THREE.BufferAttribute(carve, 1));
    geo.setAttribute('shelter', new THREE.BufferAttribute(shelter, 1));
    geo.setAttribute('glow', new THREE.BufferAttribute(glow, 1));
    geo.setAttribute('cliffw', new THREE.BufferAttribute(cliffW, 1));
    geo.setIndex(new THREE.BufferAttribute(gridCount + skirtCount > 65535 ? idx : Uint16Array.from(idx), 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

/** Las geometrías de los bloques, pegadas en una (los mismos vértices y triángulos). */
function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const names = Object.keys(geos[0].attributes);
  let verts = 0, idxCount = 0;
  for (const g of geos) {
    verts += g.attributes.position.count;
    idxCount += g.index!.count;
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const size = geos[0].attributes[name].itemSize;
    const arr = new Float32Array(verts * size);
    let off = 0;
    for (const g of geos) {
      const a = (g.attributes[name] as THREE.BufferAttribute).array as Float32Array;
      arr.set(a, off);
      off += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const idx = verts > 65535 ? new Uint32Array(idxCount) : new Uint16Array(idxCount);
  let base = 0, at = 0;
  for (const g of geos) {
    const src = g.index!.array;
    for (let i = 0; i < src.length; i++) idx[at++] = src[i] + base;
    base += g.attributes.position.count;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/**
 * Altura de la malla dibujada de cerca (un vértice por metro, la diagonal de
 * cada cuadro de (x+1, z) a (x, z+1)). En las crestas el terreno tiene más
 * detalle que la malla y queda por encima: lo que se apoya en el suelo se
 * apoya acá, si no flota.
 */
/**
 * Alturas del dibujo ya medidas, una por metro (NaN: todavía no). Se
 * borran cuando el terreno cambia (rebuildNear, bakeNear).
 */
let HCACHE: Float32Array | null = null;
let hcX0 = 0, hcZ0 = 0, hcW = 0, hcH = 0;
function cachedHeight(T: ReturnType<typeof terrain>): (x: number, z: number) => number {
  const H = T.renderHeightAt ?? T.heightAt;
  if (!HCACHE) {
    const b = T.bounds;
    hcX0 = Math.floor(b.xMin) - 16; hcZ0 = Math.floor(b.zMin) - 16;
    hcW = Math.ceil(b.xMax) + 16 - hcX0 + 1; hcH = Math.ceil(b.zMax) + 16 - hcZ0 + 1;
    HCACHE = new Float32Array(hcW * hcH).fill(NaN);
  }
  const C = HCACHE;
  return (x, z) => {
    const i = x - hcX0, j = z - hcZ0;
    if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= hcW || j >= hcH) return H(x, z);
    const k = j * hcW + i;
    let v = C[k];
    if (v !== v) C[k] = v = H(x, z);
    return v;
  };
}
/** El terreno cambió: las alturas guardadas no valen. */
function forgetHeights(): void {
  HCACHE?.fill(NaN);
}

/** Las alturas de los bloques de cerca tal como se dibujan (con el pulido), por bloque. */
const DRAWN = new Map<string, { x0: number; z0: number; cols: number; rows: number; dx: number; dz: number; ys: Float32Array }>();

export function meshHeightAt(x: number, z: number): number {
  const d = DRAWN.get(`${Math.floor(x / CHUNK) * CHUNK},${Math.floor(z / CHUNK) * CHUNK}`);
  if (d) {
    const u = (x - d.x0) / d.dx, v = (z - d.z0) / d.dz;
    const ix = Math.min(d.cols - 2, Math.max(0, Math.floor(u))), iz = Math.min(d.rows - 2, Math.max(0, Math.floor(v)));
    const fx = u - ix, fz = v - iz;
    const a = iz * d.cols + ix;
    const ya = d.ys[a], yb = d.ys[a + 1], yc = d.ys[a + d.cols], yd = d.ys[a + d.cols + 1];
    // La misma diagonal que la malla.
    if (Math.abs(ya - yd) < Math.abs(yb - yc)) return fx > fz ? ya + (yb - ya) * fx + (yd - yb) * fz : ya + (yc - ya) * fz + (yd - yc) * fx;
    return fx + fz <= 1 ? ya + (yb - ya) * fx + (yc - ya) * fz : yd + (yc - yd) * (1 - fx) + (yb - yd) * (1 - fz);
  }
  const T = terrain();
  // La que se dibuja (con las crestas redondeadas), no la que se pisa.
  const H = T.renderHeightAt ?? T.heightAt;
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const hb = H(ix + 1, iz), hc = H(ix, iz + 1);
  if (fx + fz <= 1) {
    const ha = H(ix, iz);
    return ha + (hb - ha) * fx + (hc - ha) * fz;
  }
  const hd = H(ix + 1, iz + 1);
  return hd + (hc - hd) * (1 - fx) + (hb - hd) * (1 - fz);
}

/** Metros que abarca una repetición de la textura del suelo. */
const UV_METERS = 3.5;
/** Color (lineal) de la nieve antes de la textura. */
const SNOW_TINT = [0.78, 0.79, 0.84];

// Color medio (lineal) de cada textura: se divide por él para que la textura
// aporte solo el detalle y el color lo pongan los vértices (la paleta).
const ROCK_AVG = [0.251, 0.148, 0.082];
const SNOW_AVG = [0.365, 0.428, 0.478];



/**
 * Paredes de roca (Poly Haven, CC0): marble_cliff_03 (cornisas y bloques,
 * como las paredes de Doré) y marble_cliff_06 (más agrietada). Cada una con
 * su color medio (lineal), por el que se divide igual que en el suelo.
 */
const CLIFFS = {
  3: { name: 'marble_cliff_03', avg: [0.34, 0.216, 0.113] },
  6: { name: 'marble_cliff_06', avg: [0.313, 0.213, 0.131] },
} as const;
type CliffId = keyof typeof CLIFFS;

/**
 * La nieve sin que se note que se repite: el suelo se parte en celdas (una
 * grilla de triángulos) y cada una lee la textura con otro giro y otro
 * corrimiento; cada punto mezcla las tres de alrededor. Las mismas tres
 * lecturas valen para el color y para el relieve (girado de vuelta).
 */
const SNOW_GLSL = /* glsl */ `
vec3 snW = vec3(1.0, 0.0, 0.0);
vec2 snU[3];
mat2 snR[3];
vec2 snDx, snDy;
vec3 snHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
void snowCells(vec2 uv) {
  vec2 sk = mat2(1.0, 0.0, -0.57735027, 1.15470054) * (uv * 1.6);
  vec2 b = floor(sk);
  vec3 t = vec3(fract(sk), 0.0);
  t.z = 1.0 - t.x - t.y;
  float st = step(0.0, -t.z), s2 = 2.0 * st - 1.0;
  snW = pow(max(vec3(-t.z * s2, st - t.y * s2, st - t.x * s2), 0.0), vec3(3.0));
  snW /= snW.x + snW.y + snW.z;
  vec2 c[3];
  c[0] = b + st; c[1] = b + vec2(st, 1.0 - st); c[2] = b + vec2(1.0 - st, st);
  for (int i = 0; i < 3; i++) {
    vec3 h = snHash(c[i]);
    float a = h.z * 6.2831853, ca = cos(a), sa = sin(a);
    snR[i] = mat2(ca, sa, -sa, ca);
    snU[i] = snR[i] * uv + h.xy;
  }
}
vec3 snowRead(sampler2D m, int i) { return textureGrad(m, snU[i], snR[i] * snDx, snR[i] * snDy).rgb; }
`;

/**
 * Suelo: textura de sendero pedregoso (Poly Haven, CC0) teñida por los
 * colores de los vértices, mezclada con una segunda lectura más grande para
 * que no se note la repetición; nieve encima donde el atributo lo pide.
 */
/**
 * La piedra le tapa el cielo al suelo que tiene debajo: con nubes o de noche,
 * sin sombra de sol, si no, parecía flotar. Dónde está (xyz), su radio (w; 0:
 * no hay), y cuánto de la luz directa también tapa (donde el sol no la sombrea).
 * Lo pone scene.ts.
 */
export const stoneOver = { at: { value: new THREE.Vector4() }, soft: { value: 1 } };

function groundMaterial(): THREE.MeshStandardMaterial {
  const tex = (name: string, srgb: boolean) => {
    const t = loadTexture(`${import.meta.env.BASE_URL}textures/${name}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    map: tex('rocky_trail_02_diff.jpg', true),
    normalMap: tex('rocky_trail_02_nor.jpg', false),
    normalScale: new THREE.Vector2(0.9, 0.9),
  });
  // Mojado (0..1), lo pone WeatherFx: el suelo se oscurece como la arena.
  const wet = { value: 0 };
  mat.userData.wet = wet;
  // Agua que corre por las canaletas (0..1, según la lluvia) y el reloj.
  const runoff = { value: 0 };
  const time = { value: 0 };
  mat.userData.runoff = runoff;
  mat.userData.time = time;
  // Paredes de roca (P.doreCliff...): la textura se carga recién cuando se usa.
  const cliff = {
    cliffOn: { value: 1 },
    cliffMap: { value: null as THREE.Texture | null },
    cliffNor: { value: null as THREE.Texture | null },
    cliffArm: { value: null as THREE.Texture | null },
    cliffGain: { value: new THREE.Vector3(1, 1, 1) },
    cliffScale: { value: 10 },
    cliffBump: { value: 1 },
  };
  const cliffSets = new Map<CliffId, { map: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture }>();
  let cliffId: CliffId | null = null;
  const setCliff = (on: number, id: number, scale: number, bump: number) => {
    cliff.cliffOn.value = on;
    cliff.cliffScale.value = scale;
    cliff.cliffBump.value = bump;
    const want: CliffId = id === 6 ? 6 : 3;
    if (want === cliffId) return;
    cliffId = want;
    const c = CLIFFS[want];
    let set = cliffSets.get(want);
    if (!set) {
      set = { map: tex(`${c.name}_diff_1k.jpg`, true), nor: tex(`${c.name}_nor_gl_1k.jpg`, false), arm: tex(`${c.name}_arm_1k.jpg`, false) };
      cliffSets.set(want, set);
    }
    cliff.cliffMap.value = set.map;
    cliff.cliffNor.value = set.nor;
    cliff.cliffArm.value = set.arm;
    cliff.cliffGain.value.set(1 / c.avg[0], 1 / c.avg[1], 1 / c.avg[2]);
  };
  setCliff(P.doreCliff, P.doreCliffTex, P.doreCliffScale, P.doreCliffBump);
  mat.userData.setCliff = setCliff;
  // La trama del suelo (P.groundGrain, P.groundMix): cuánto se ve el grano
  // de la textura, y cuánto se mezcla con otra copia girada (que no se note
  // que se repite).
  const ground = { groundGrain: { value: 1 }, groundMix: { value: 0 } };
  mat.userData.ground = ground;
  const snowMap = tex('snow_material_diff.jpg', true);
  const snowNormal = tex('snow_material_nor.jpg', false);
  // Lo que este terreno no tiene (capas, cortes, techos, luz rebotada) vale 0
  // en todos lados: no viaja de los vértices a los píxeles ni se calcula.
  const T = terrain();
  if (!T.strataAt && !T.carveAt && !T.shelterAt && !T.glowAt) mat.defines = { ...mat.defines, GROUND_PLAIN: '' };
  mat.onBeforeCompile = (sh) => {
    // El hueco de la cueva: lo de la montaña que cae adentro no se dibuja.
    const cv = terrain().cave;
    sh.uniforms.caveO = { value: new THREE.Vector3(cv?.x ?? 0, cv?.y ?? 0, cv?.z ?? 0) };
    sh.uniforms.caveTN = { value: new THREE.Vector4(cv?.tx ?? 1, cv?.tz ?? 0, cv?.nx ?? 0, cv?.nz ?? 1) };
    sh.uniforms.caveDim = { value: new THREE.Vector3(cv && cv.len ? cv.halfW + 0.35 : 0, (cv?.height ?? 0) + 0.3, (cv?.len ?? 0) + 0.5) };
    // (Solo si hay cueva: con un discard, la GPU no puede descartar antes de
    // pintarlo el suelo que queda tapado.)
    if (cv?.len) sh.fragmentShader = sh.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      if (caveDim.x > 0.0) {
        vec2 d = vCaveW.xz - caveO.xz;
        float cu = dot(d, caveTN.xy), cv = dot(d, caveTN.zw), cy = vCaveW.y - caveO.y;
        if (cv > -0.6 && cv < caveDim.z && cy > 0.12) {
          // Un poco más chico que el hueco de la gruta (caveView.ts), que en
          // la boca es más angosto y bajo: el borde lo hace la montaña.
          vec2 ab = cv < 0.4 ? vec2(1.6, 3.85)
            : cv < 1.9 ? mix(vec2(1.65, 3.95), vec2(2.75, 4.28), (cv - 0.4) / 1.5)
            : cv < 3.4 ? mix(vec2(2.75, 4.28), vec2(3.3, 4.46), (cv - 1.9) / 1.5)
            : vec2(3.3, 4.46);
          vec2 q = vec2(cu / ab.x, max(cy, 0.0) / ab.y);
          if (dot(q, q) < 1.0) discard;
        }
      }`,
    );
    sh.uniforms.snowMap = { value: snowMap };
    sh.uniforms.snowNormal = { value: snowNormal };
    sh.uniforms.wet = wet;
    sh.uniforms.runoff = runoff;
    sh.uniforms.waterTime = time;
    Object.assign(sh.uniforms, cliff, ground);
    sh.uniforms.stoneAt = stoneOver.at;
    sh.uniforms.stoneSoft = stoneOver.soft;
    sh.uniforms.strataPal = { value: STRATA_PAL.map((c) => new THREE.Vector3(c[0] ** 2.2, c[1] ** 2.2, c[2] ** 2.2)) };
    sh.uniforms.strataAvg = { value: new THREE.Vector3(...STRATA_AVG) };
    sh.uniforms.rockGain = { value: new THREE.Vector3(1 / ROCK_AVG[0], 1 / ROCK_AVG[1], 1 / ROCK_AVG[2]) };
    sh.uniforms.snowGain = { value: new THREE.Vector3(1 / SNOW_AVG[0], 1 / SNOW_AVG[1], 1 / SNOW_AVG[2]) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float snow;\nattribute float flow;\nattribute float strata;\nattribute float carve;\n#ifdef GROUND_PLAIN\n#define vCarve 0.0\n#else\nvarying float vCarve;\n#endif\nattribute float shelter;\n#ifdef GROUND_PLAIN\n#define vShelter 0.0\n#else\nvarying float vShelter;\n#endif\nattribute float glow;\nattribute float cliffw;\nvarying float vCliffW;\n#ifdef GROUND_PLAIN\n#define vGlow 0.0\n#else\nvarying float vGlow;\n#endif\n#ifdef GROUND_PLAIN\n#define vStrata 0.0\n#else\nvarying float vStrata;\n#endif\nvarying vec3 vCaveW;\nvarying float vSnow;\nvarying float vUp;\nvarying float vFlow;\nvarying vec2 vDown;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifndef GROUND_PLAIN\nvStrata = strata;\nvCarve = carve;\nvShelter = shelter;\nvGlow = glow;\n#endif\nvCliffW = cliffw;\nvSnow = snow;\nvUp = normal.y;\nvFlow = flow;\nvDown = normal.xz;\nvCaveW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vCaveW;\nuniform vec3 caveO;\nuniform vec4 caveTN;\nuniform vec3 caveDim;\nuniform sampler2D snowMap;\nuniform sampler2D snowNormal;\nuniform vec3 rockGain;\nuniform vec3 snowGain;\nuniform float wet;\nuniform float runoff;\nuniform float waterTime;\nuniform float cliffOn;\nuniform sampler2D cliffMap;\nuniform sampler2D cliffNor;\nuniform sampler2D cliffArm;\nuniform vec3 cliffGain;\nuniform float cliffScale;\nuniform float cliffBump;\nuniform float groundGrain;\nuniform float groundMix;\nuniform vec4 stoneAt;\nuniform float stoneSoft;\nfloat gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453), c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }\nuniform vec3 strataPal[7];\nuniform vec3 strataAvg;\n#ifdef GROUND_PLAIN\n#define vStrata 0.0\n#else\nvarying float vStrata;\n#endif\n#ifdef GROUND_PLAIN\n#define vCarve 0.0\n#else\nvarying float vCarve;\n#endif\n#ifdef GROUND_PLAIN\n#define vShelter 0.0\n#else\nvarying float vShelter;\n#endif\nfloat steepK = 0.0;\nfloat sideUp = 1.0;\nvec2 sideN = vec2(0.0);\nvec2 cbw = vec2(0.5);\n#ifdef GROUND_PLAIN\n#define vGlow 0.0\n#else\nvarying float vGlow;\n#endif\nvarying float vCliffW;\nvarying float vSnow;\nvarying float vUp;\nvarying float vFlow;\nvarying vec2 vDown;\nfloat wetK = 0.0;\nfloat puddle = 0.0;\nfloat water = 0.0;\nfloat ripple = 0.0;' + SNOW_GLSL,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec3 tNear = texture2D(map, vMapUv).rgb;
        if (groundMix > 0.0) {
          vec3 tB = texture2D(map, mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 1.37 + vec2(0.31, 0.57)).rgb;
          tNear = mix(tNear, tB, groundMix * smoothstep(0.3, 0.7, gNoise(vCaveW.xz / 7.0)));
        }
        if (groundGrain < 1.0) tNear = mix(texture2D(map, vMapUv, 12.0).rgb, tNear, groundGrain);
        vec3 tFar = texture2D(map, vMapUv * 0.213 + vec2(0.37, 0.71)).rgb;
        vec3 tRock = tNear * mix(0.7, 1.3, clamp(dot(tFar, vec3(0.3, 0.6, 0.1)) / 0.34, 0.0, 1.0)) * rockGain;
        // Paredes (Doré): en lo empinado, roca de pared proyectada de costado
        // (la del suelo, proyectada desde arriba, se estiraba en una mancha).
        // Las grietas y bajo las cornisas, más oscuro (la oclusión).
        // Lo empinado, según la cara del triángulo además de la normal del
        // vértice: en una pared alta los triángulos van de abajo a arriba y
        // sus vértices (en el borde de arriba y el de abajo) tienen la normal
        // a medias; la cara no miente.
        vec3 fN = normalize(cross(dFdx(vCaveW), dFdy(vCaveW)));
        if (fN.y < 0.0) fN = -fN;
        sideUp = min(vUp, fN.y);
        sideN = fN.y < vUp ? fN.xz : vDown;
        steepK = max(1.0 - smoothstep(0.5, 0.8, sideUp), vCliffW) * cliffOn;
        if (steepK > 0.001) {
          cbw = pow(abs(sideN) + 1e-3, vec2(4.0));
          cbw /= cbw.x + cbw.y;
          vec2 ux = vCaveW.zy / cliffScale, uz = vCaveW.xy / cliffScale;
          vec3 side = texture2D(cliffMap, ux).rgb * cbw.x + texture2D(cliffMap, uz).rgb * cbw.y;
          float ao = texture2D(cliffArm, ux).r * cbw.x + texture2D(cliffArm, uz).r * cbw.y;
          tRock = mix(tRock, side * cliffGain * mix(1.0, ao, 0.8), steepK);
          // Cortado (los cortes de massif.ts): un plano liso, la piedra pareja
          // y apenas más clara; se lee contra la roca rota de alrededor.
          if (vCarve > 0.001) tRock = mix(tRock, mix(vec3(1.08), side * cliffGain, 0.22), steepK * vCarve);
          // En la cara de una pared, el color del vértice no vale: un vértice
          // en el borde de una cornisa trae la arena de arriba y la chorrea
          // por la pared en vetas pálidas. La pared, del color de la roca.
          #ifdef USE_COLOR
          if (vStrata > 0.001) tRock *= mix(vec3(1.0), strataAvg / max(vColor.rgb, vec3(0.02)), steepK * vStrata);
          #endif
          // Arenisca en capas: el color, según la altura de este punto (las
          // capas se ondulan un poco y tienen vetas finas).
          if (vStrata > 0.001) {
            float lum = dot(side, vec3(0.3, 0.6, 0.1)) / 0.22;
            float y = vCaveW.y + sin(vCaveW.x / 37.0) * 2.4 + sin(vCaveW.z / 53.0 + 1.3) * 3.1 + (lum - 1.0) * 0.6;
            float t = y / 5.5;
            float k = floor(t);
            float f = smoothstep(0.6, 1.0, t - k);
            vec3 ca = strataPal[int(floor(fract(sin(k * 127.1) * 43758.5453) * 6.999))];
            vec3 cb = strataPal[int(floor(fract(sin((k + 1.0) * 127.1) * 43758.5453) * 6.999))];
            vec3 band = mix(strataAvg, mix(ca, cb, f), 0.62) / strataAvg;
            band *= 0.9 + 0.2 * fract(sin(floor(y / 0.7) * 91.7) * 4375.85);
            tRock *= mix(vec3(1.0), band, steepK * vStrata);
          }
          // Hombro: lo claro del mármol (x3 por la ganancia, y la capa encima)
          // se quemaba en manchas blancas; arriba de 1 se aplana suave (~1,7).
          vec3 over = max(tRock - 1.0, 0.0);
          tRock = min(tRock, vec3(1.0)) + over / (1.0 + over * 1.4);
        }
        vec3 tSnow = vec3(1.0);
        // (Las derivadas, siempre: adentro de un if no valen. Lo demás, solo donde hay nieve.)
        snDx = dFdx(vMapUv * 0.7);
        snDy = dFdy(vMapUv * 0.7);
        if (vSnow > 0.001) {
          snowCells(vMapUv * 0.7);
          tSnow = (snowRead(snowMap, 0) * snW.x + snowRead(snowMap, 1) * snW.y + snowRead(snowMap, 2) * snW.z) * snowGain;
          // Las manchas grises de la textura, más suaves.
          tSnow = mix(tSnow, vec3(1.0), 0.4 * smoothstep(0.95, 0.6, tSnow.g));
          // Y manchas anchas, sin repetir: nieve más y menos apretada por el viento.
          tSnow *= 0.9 + 0.2 * (0.65 * gNoise(vCaveW.xz / 11.0) + 0.35 * gNoise(vCaveW.xz / 3.1 + 17.0));
        }
        diffuseColor.rgb *= mix(tRock, tSnow, vSnow);
        // Mojado: primero se oscurecen las manchas (la lectura grande de la
        // textura) y lo plano; empapado, todo. En lo más plano y hundido
        // quedan charcos que brillan. La nieve no cambia.
        float patchW = dot(tFar, vec3(0.3, 0.6, 0.1)) / 0.34;
        float flatW = smoothstep(0.75, 0.97, vUp);
        wetK = clamp(wet * 1.6 - (1.0 - patchW) * 0.5 - (1.0 - flatW) * 0.25, 0.0, 1.0) * (1.0 - vSnow);
        wetK = max(wetK, wet * 0.55 * (1.0 - vSnow));
        float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 sat = mix(vec3(lum), diffuseColor.rgb, 1.25);
        diffuseColor.rgb = mix(diffuseColor.rgb, sat * 0.5, wetK);
        puddle = smoothstep(0.55, 0.85, wet) * smoothstep(0.985, 0.998, vUp) * smoothstep(0.85, 0.6, dot(tNear, vec3(0.3, 0.6, 0.1)) / 0.34 * patchW) * (1.0 - vSnow);
        diffuseColor.rgb *= 1.0 - 0.35 * puddle;
        // Arroyitos: con lluvia fuerte se llenan primero las canaletas que
        // juntan más agua y después las chicas. El cauce serpentea (vFlow
        // viene corrido de costado, runoffMeanderAt) y el borde se deshilacha
        // con el ruido de la textura. Es agua barrosa sobre la piedra: el
        // color del suelo mojado, más oscuro, y una trama que baja con la
        // corriente (vDown: la normal acostada).
        if (runoff > 0.001 && vFlow > 0.05) {
          vec2 wp = vMapUv * ${UV_METERS.toFixed(2)};
          vec2 dn = vDown / max(length(vDown), 0.06);
          float edge = (texture2D(map, wp * 0.09 + vec2(0.5, 0.2)).g / 0.17 - 1.0) * 0.12;
          float level = 1.0 - runoff * 0.7;
          float f = vFlow + edge;
          float zone = smoothstep(level, level + 0.08, f);
          float core = smoothstep(level + 0.2, level + 0.35, f);
          water = zone * mix(0.75, 1.0, core) * (1.0 - vSnow);
          // La trama corre cuesta abajo. Dos fases que se turnan (cada una
          // vuelve atrás cuando la otra está a pleno) para que, donde la
          // bajada cambia de dirección, la textura no se estire sin fin.
          float sp = 0.6 + 1.4 * clamp(length(vDown), 0.0, 1.0);
          float ph = waterTime * 0.5;
          float p0 = fract(ph), p1 = fract(ph + 0.5);
          vec2 fl = dn * sp * 1.6;
          float r0 = texture2D(map, wp * 0.16 - fl * p0 + vec2(0.13, 0.41)).g;
          float r1 = texture2D(map, wp * 0.16 - fl * p1 + vec2(0.62, 0.08)).g;
          ripple = mix(r0, r1, abs(1.0 - 2.0 * p0)) / 0.17;
          float wl = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 mud = mix(vec3(wl), diffuseColor.rgb, 1.3) * mix(0.5, 0.75, clamp(ripple - 0.4, 0.0, 1.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, mud, water);
        }`,
      )
      // Bajo techo (los túneles): la luz del cielo no entra; el sol, sólo por los huecos (las sombras).
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= 1.0 - 0.85 * vShelter;
        reflectedLight.indirectSpecular *= 1.0 - 0.85 * vShelter;
        {
          // Cuánto cielo tapa una bola, vista desde acá (la piedra, apoyada).
          vec3 sd = stoneAt.xyz - vCaveW;
          float s2 = max(dot(sd, sd), 1e-4), s1 = sqrt(s2);
          float occ = clamp(dot(fN, sd) / s1 * 0.75 + 0.25, 0.0, 1.0) * min(1.0, stoneAt.w * stoneAt.w / s2);
          occ *= 1.0 - smoothstep(3.0, 5.0, s1 / max(stoneAt.w, 0.01));
          reflectedLight.indirectDiffuse *= 1.0 - 0.9 * occ;
          reflectedLight.indirectSpecular *= 1.0 - 0.9 * occ;
          reflectedLight.directDiffuse *= 1.0 - 0.75 * stoneSoft * occ;
          // Con el sol tapado no hay sol que reflejar: lo mojado brillaba como a pleno día.
          reflectedLight.directSpecular *= (1.0 - 0.75 * stoneSoft * occ) * (1.0 - 0.9 * smoothstep(0.5, 0.95, stoneSoft));
        }`,
      )
      // Relieve de la pared: el mapa de normales de cada proyección, mezclado
      // sobre la normal del terreno (whiteout), y pasado a la vista.
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `${THREE.ShaderChunk.normal_fragment_maps.replace(
          'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
          // La nieve, con su propio relieve (las mismas lecturas que el color).
          `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          if (vSnow > 0.001) {
            vec3 sN = vec3(0.0);
            for (int i = 0; i < 3; i++) {
              vec3 q = snowRead(snowNormal, i) * 2.0 - 1.0;
              sN += vec3(q.xy * snR[i] * 0.55, q.z) * snW[i];
            }
            mapN = mix(mapN, sN, vSnow);
          }`,
        )}
        if (steepK > 0.001) {
          // La luz, con la normal suave (la de la cara deja facetas); la
          // cara solo elige la proyección y un poco la inclinación.
          vec3 wn = normalize(mix(vec3(vDown.x, vUp, vDown.y), vec3(sideN.x, sideUp, sideN.y), 0.25));
          vec3 tx = texture2D(cliffNor, vCaveW.zy / cliffScale).xyz * 2.0 - 1.0;
          vec3 tz = texture2D(cliffNor, vCaveW.xy / cliffScale).xyz * 2.0 - 1.0;
          tx.xy *= cliffBump * (1.0 - 0.85 * vCarve);
          tz.xy *= cliffBump * (1.0 - 0.85 * vCarve);
          vec3 nx = vec3(tx.xy + wn.zy, abs(tx.z) * wn.x);
          vec3 nz = vec3(tz.xy + wn.xy, abs(tz.z) * wn.z);
          vec3 wN = normalize(nx.zyx * cbw.x + nz * cbw.y);
          // El relieve no da vuelta la pared: una grieta de una pared en
          // sombra no mira al cielo (se prendía al sol en motas claras).
          wN.y = min(wN.y, wn.y + 0.22);
          wN = normalize(wN);
          vec3 vN = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
          #if NUM_DIR_LIGHTS > 0
          // Donde la pared le da la espalda al sol, el relieve no lo agarra
          // (se prendían grietas sueltas en una pared a la sombra).
          vec3 gN = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          float gl = dot(gN, directionalLights[0].direction);
          vN = normalize(mix(gN, vN, smoothstep(-0.05, 0.25, gl)));
          #endif
          normal = normalize(mix(normal, vN, steepK));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.55, wetK);\nroughnessFactor = mix(roughnessFactor, 0.12, puddle);\nroughnessFactor = mix(roughnessFactor, 0.1, water);',
      )
      .replace(
        '#include <emissivemap_fragment>',
        // Apenas un destello del cielo en las crestas de la trama que corre.
        // Y la luz que rebota adentro de la grieta: las paredes de arriba, al
        // sol, iluminan el fondo (de color de la piedra, según el cielo).
        '#include <emissivemap_fragment>\n#ifdef USE_FOG\ntotalEmissiveRadiance += fogColor * water * 0.05 * smoothstep(1.1, 1.6, ripple);\ntotalEmissiveRadiance += diffuseColor.rgb * fogColor * vGlow * 0.55;\n#endif',
      );
  };
  return mat;
}

/**
 * Pulir los cantos: sobre la grilla del bloque (y un margen, para que los
 * bordes de dos bloques coincidan), lo que es más filoso que un canto de
 * radio R baja (aristas, puntas) o se llena (rincones) lo justo para quedar
 * con esa curva; las caras, planas o apenas curvas, no cambian. Con el
 * promedio de 3×3, lo que una curva de radio R sobresale de él es c²/(4R)
 * (c: el paso). Cuánto, en cada lugar, lo dice el terreno (polishAt: donde
 * se pisa, nada). R = 3,5 m × P.terrainRound.
 */
const POLISH_DROP = 4; // m: lo más que baja un canto
const POLISH_FILL = 3; // m: lo más que se llena un rincón
const POLISH_REACH = 12; // m de margen alrededor del bloque
function polish(
  T: ReturnType<typeof terrain>, H: (x: number, z: number) => number,
  x0: number, z0: number, dx: number, dz: number, cols: number, rows: number, step: number,
): { h: Float32Array; base: Float32Array; w: number; m: number; dx: number; dz: number } | null {
  if (!(P.terrainRound > 0) || !T.polishAt || step > 4) return null;
  const R = 3.5 * P.terrainRound;
  const m = Math.ceil(POLISH_REACH / step) + 1;
  const w = cols + 2 * m, hgt = rows + 2 * m, n = w * hgt;
  const base = new Float32Array(n), h = new Float32Array(n), tmp = new Float32Array(n);
  const wDrop = new Float32Array(n), wFill = new Float32Array(n);
  const o: [number, number] = [0, 0];
  for (let j = 0; j < hgt; j++)
    for (let i = 0; i < w; i++) {
      const x = x0 + (i - m) * dx, z = z0 + (j - m) * dz, k = j * w + i;
      base[k] = h[k] = H(x, z);
      T.polishAt(x, z, o);
      wDrop[k] = o[0];
      wFill[k] = o[1];
    }
  const c2 = dx * dz;
  const eMax = c2 / (4 * R);
  const passes = Math.min(160, Math.ceil(2.5 * (R / step) ** 2));
  let active = 0;
  for (let it = 0; it < passes; it++) {
    tmp.set(h);
    active = 0;
    for (let j = 1; j < hgt - 1; j++)
      for (let i = 1; i < w - 1; i++) {
        const k = j * w + i;
        const avg = (4 * tmp[k] + 2 * (tmp[k - 1] + tmp[k + 1] + tmp[k - w] + tmp[k + w]) + tmp[k - w - 1] + tmp[k - w + 1] + tmp[k + w - 1] + tmp[k + w + 1]) / 16;
        const e = tmp[k] - avg;
        if (e > eMax && wDrop[k] > 0) {
          const v = Math.max(base[k] - POLISH_DROP, tmp[k] - 0.5 * (e - eMax) * wDrop[k]);
          if (v < h[k] - 1e-3) { h[k] = v; active++; }
        } else if (e < -eMax && wFill[k] > 0) {
          const v = Math.min(base[k] + POLISH_FILL, tmp[k] - 0.5 * (e + eMax) * wFill[k]);
          if (v > h[k] + 1e-3) { h[k] = v; active++; }
        }
      }
    if (!active) break;
  }
  return { h, base, w, m, dx, dz };
}
