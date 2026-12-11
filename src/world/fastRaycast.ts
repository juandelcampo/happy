// Rayos rápidos contra una malla quieta respecto de sí misma (la piedra):
// los triángulos se reparten una vez en una grilla, en coordenadas de la
// malla, y cada rayo prueba solo los de las celdas que cruza. Da lo mismo
// que el raycast de three (los mismos triángulos, la misma prueba, el más
// cercano primero), pero sin recorrer las decenas de miles de triángulos
// de la piedra para cada mano, cada cuadro.
//
// Si el rayo cruza demasiadas celdas (largo, atraviesa toda la malla), usa
// el raycast de siempre.

import * as THREE from 'three';
import { PERF_FLAGS } from '../debug/perfFlags.ts';

/** Lado de cada celda, en unidades de la malla (si no se pide otro). */
const CELL = 0.08;
/** Más celdas que esto por rayo: mejor el raycast de siempre. */
const MAX_CELLS = 4000;

interface Grid {
  geometry: THREE.BufferGeometry;
  version: number;
  min: THREE.Vector3;
  nx: number;
  ny: number;
  nz: number;
  /** Por celda, los triángulos (índice de cara). */
  cells: Map<number, number[]>;
}

const _inv = new THREE.Matrix4();
const _ray = new THREE.Ray();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _p = new THREE.Vector3();
const _w = new THREE.Vector3();
const _end = new THREE.Vector3();
const _box = new THREE.Box3();

function vertex(geo: THREE.BufferGeometry, face: number, k: number, out: THREE.Vector3): number {
  const idx = geo.index ? geo.index.getX(face * 3 + k) : face * 3 + k;
  out.fromBufferAttribute(geo.getAttribute('position') as THREE.BufferAttribute, idx);
  return idx;
}

function build(geo: THREE.BufferGeometry, CELL: number): Grid {
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const min = bb.min.clone().subScalar(CELL);
  const size = bb.max.clone().addScalar(CELL).sub(min);
  const nx = Math.max(1, Math.ceil(size.x / CELL)), ny = Math.max(1, Math.ceil(size.y / CELL)), nz = Math.max(1, Math.ceil(size.z / CELL));
  const cells = new Map<number, number[]>();
  const faces = (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
  for (let f = 0; f < faces; f++) {
    vertex(geo, f, 0, _a);
    vertex(geo, f, 1, _b);
    vertex(geo, f, 2, _c);
    const x0 = Math.floor((Math.min(_a.x, _b.x, _c.x) - min.x) / CELL), x1 = Math.floor((Math.max(_a.x, _b.x, _c.x) - min.x) / CELL);
    const y0 = Math.floor((Math.min(_a.y, _b.y, _c.y) - min.y) / CELL), y1 = Math.floor((Math.max(_a.y, _b.y, _c.y) - min.y) / CELL);
    const z0 = Math.floor((Math.min(_a.z, _b.z, _c.z) - min.z) / CELL), z1 = Math.floor((Math.max(_a.z, _b.z, _c.z) - min.z) / CELL);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) {
          const key = (x * ny + y) * nz + z;
          const list = cells.get(key);
          if (list) list.push(f);
          else cells.set(key, [f]);
        }
  }
  return { geometry: geo, version: (geo.getAttribute('position') as THREE.BufferAttribute).version, min, nx, ny, nz, cells };
}

/**
 * Hace que los rayos contra `mesh` usen la grilla (se rearma sola si cambia la geometría).
 * `cell`: el lado de las celdas, en unidades de la malla.
 */
export function accelerateRaycast(mesh: THREE.Mesh, cell = CELL): void {
  let grid: Grid | null = null;
  const original = THREE.Mesh.prototype.raycast;
  const seen = new Set<number>();
  const found: THREE.Intersection[] = [];
  mesh.raycast = function (raycaster: THREE.Raycaster, intersects: THREE.Intersection[]): void {
    const geo = this.geometry;
    const material = this.material;
    // Lo que la grilla no cubre: varios materiales, grupos, malla sin triángulos.
    if (!PERF_FLAGS.fastRaycast || Array.isArray(material) || geo.groups.length > 1 || !geo.getAttribute('position') || geo.morphAttributes.position) {
      original.call(this, raycaster, intersects);
      return;
    }
    const version = (geo.getAttribute('position') as THREE.BufferAttribute).version;
    if (!grid || grid.geometry !== geo || grid.version !== version) grid = build(geo, cell);
    // Como three: primero la esfera que la envuelve.
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    _inv.copy(this.matrixWorld).invert();
    _ray.copy(raycaster.ray).applyMatrix4(_inv);
    // El tramo del rayo dentro de la caja de la malla (en coordenadas de la malla).
    _box.copy(geo.boundingBox!);
    const t0 = _ray.intersectBox(_box, _p) ? Math.max(0, _p.distanceTo(_ray.origin) * (_box.containsPoint(_ray.origin) ? 0 : 1)) : -1;
    if (t0 < 0) return;
    // Hasta dónde llega: `far` (mundo) llevado a la malla; si no hay, hasta salir de la caja.
    let t1: number;
    _w.copy(raycaster.ray.direction).multiplyScalar(Number.isFinite(raycaster.far) ? raycaster.far : 0).add(raycaster.ray.origin).applyMatrix4(_inv);
    if (Number.isFinite(raycaster.far)) t1 = _w.distanceTo(_ray.origin);
    else {
      // Salir de la caja: lo lejos que está la esquina más lejana basta.
      t1 = _ray.origin.distanceTo(_box.getCenter(_w)) + _box.getSize(_end).length();
    }
    if (t1 <= t0) return;
    const g = grid;
    _ray.at(t0, _a);
    _ray.at(t1, _end);
    const lo = (v: number, m: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor((v - m) / cell)));
    const x0 = lo(Math.min(_a.x, _end.x), g.min.x, g.nx), x1 = lo(Math.max(_a.x, _end.x), g.min.x, g.nx);
    const y0 = lo(Math.min(_a.y, _end.y), g.min.y, g.ny), y1 = lo(Math.max(_a.y, _end.y), g.min.y, g.ny);
    const z0 = lo(Math.min(_a.z, _end.z), g.min.z, g.nz), z1 = lo(Math.max(_a.z, _end.z), g.min.z, g.nz);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > MAX_CELLS) {
      original.call(this, raycaster, intersects);
      return;
    }
    // Los triángulos de las celdas de la caja del tramo (sin repetir).
    seen.clear();
    found.length = 0;
    const side = (material as THREE.Material).side;
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) {
          const list = g.cells.get((x * g.ny + y) * g.nz + z);
          if (!list) continue;
          for (const f of list) {
            if (seen.has(f)) continue;
            seen.add(f);
            const ia = vertex(geo, f, 0, _a), ib = vertex(geo, f, 1, _b), ic = vertex(geo, f, 2, _c);
            // La misma prueba que three (Mesh.raycast).
            const hit = side === THREE.BackSide ? _ray.intersectTriangle(_c, _b, _a, true, _p) : _ray.intersectTriangle(_a, _b, _c, side === THREE.FrontSide, _p);
            if (!hit) continue;
            _w.copy(_p).applyMatrix4(this.matrixWorld);
            const distance = raycaster.ray.origin.distanceTo(_w);
            if (distance < raycaster.near || distance > raycaster.far) continue;
            const normal = new THREE.Vector3();
            THREE.Triangle.getNormal(_a, _b, _c, normal);
            found.push({
              distance,
              point: _w.clone(),
              object: this,
              face: { a: ia, b: ib, c: ic, normal, materialIndex: 0 },
              faceIndex: f,
            });
          }
        }
    for (const h of found) intersects.push(h);
  };
}
