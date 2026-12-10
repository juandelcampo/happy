// El desierto sin fin (world/desert.ts): la malla que sigue a la cámara cubre
// todo lo de afuera de la montaña, sin huecos, superposiciones ni grietas.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { DesertMesh, desertNodes, dunesAt, plainAt } from '../src/world/desert.ts';
import { type TerrainDef, setTerrain } from '../src/world/terrain.ts';

const EXT = 640, REACH = 1536;
const height = (x: number, z: number) => plainAt(x, z) + dunesAt(x, z);

function meshAt(x: number, z: number) {
  setTerrain({
    bounds: { xMin: -EXT, xMax: EXT, zMin: -EXT, zMax: EXT }, heightAt: height,
    colorAt: (_x: number, _z: number, _s: number, out: number[]) => out.fill(0.5),
  } as unknown as TerrainDef);
  const d = new DesertMesh(new THREE.MeshBasicMaterial(), 3.5);
  const t0 = performance.now();
  d.update(x, z);
  const g = d.mesh.geometry;
  return { d, ms: performance.now() - t0, pos: g.attributes.position.array, idx: g.index!.array, count: g.drawRange.count };
}

/** Los triángulos del suelo (sin el faldón, que es vertical): área total y bordes que usa uno solo. */
function check(cx: number, cz: number) {
  const m = meshAt(cx, cz);
  let area = 0, top = 0;
  for (let t = 0; t < m.count; t += 3) {
    const [a, b, c] = [m.idx[t] * 3, m.idx[t + 1] * 3, m.idx[t + 2] * 3];
    // La normal hacia arriba: se ve desde arriba.
    const up = (m.pos[b + 2] - m.pos[a + 2]) * (m.pos[c] - m.pos[a]) - (m.pos[b] - m.pos[a]) * (m.pos[c + 2] - m.pos[a + 2]);
    assert.ok(up >= 0, 'un triángulo del suelo mira para abajo');
    area += up / 2;
    if (up > 0) top = Math.max(top, m.idx[t], m.idx[t + 1], m.idx[t + 2]);
  }
  assert.ok(top < 65536);
  return { ...m, area };
}

/** Lo que tiene que cubrir: el cuadrado del último anillo menos la montaña. */
function expected(cx: number, cz: number): number {
  const x = Math.round(cx / 128) * 128, z = Math.round(cz / 128) * 128;
  const over = (c: number) => Math.max(0, Math.min(EXT, c + REACH) - Math.max(-EXT, c - REACH));
  return (2 * REACH) ** 2 - over(x) * over(z);
}

test('cubre justo lo de afuera, esté donde esté la cámara', () => {
  for (const [x, z] of [[0, 0], [-482, -336], [-637, 12], [701.3, -655.9], [5000, 12345.6], [-90001, 3]]) {
    const m = check(x, z);
    assert.ok(Math.abs(m.area - expected(x, z)) < 1, `(${x}, ${z}): cubre ${m.area}, tenía que cubrir ${expected(x, z)}`);
  }
});

test('sin grietas entre un anillo y el siguiente', () => {
  const m = check(3000, -2000);
  // Lo que queda en el aire: un borde de un solo triángulo adentro de la malla
  // tiene que caer justo sobre uno del anillo de afuera, del doble de largo.
  const seen = new Map<string, number>();
  const key = (i: number) => `${m.pos[i * 3]},${m.pos[i * 3 + 2]}`;
  const ys = new Map<string, number>();
  for (let t = 0; t < m.count; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = m.idx[t + k], b = m.idx[t + ((k + 1) % 3)];
      for (const i of [a, b]) {
        const y = ys.get(key(i));
        if (y !== undefined) assert.ok(Math.abs(y - m.pos[i * 3 + 1]) < 1e-3, `dos alturas en ${key(i)}`);
        ys.set(key(i), m.pos[i * 3 + 1]);
      }
      const e = [key(a), key(b)].sort().join(' ');
      seen.set(e, (seen.get(e) ?? 0) + 1);
    }
  let coarse = 0;
  for (const [e, n] of seen) {
    if (n !== 1) continue;
    const [[ax, az], [bx, bz]] = e.split(' ').map((p) => p.split(',').map(Number));
    const mid = `${(ax + bx) / 2},${(az + bz) / 2}`;
    const y = ys.get(mid);
    if (y === undefined) continue;
    coarse++;
    assert.ok(Math.abs(y - (ys.get(`${ax},${az}`)! + ys.get(`${bx},${bz}`)!) / 2) < 1e-3, `grieta en ${mid}`);
  }
  assert.equal(coarse, 5 * 4 * 24);
});

test('la grilla sin bordes da la misma forma, y volver no la cambia', () => {
  const node = desertNodes(-EXT, -EXT, 2);
  const at = (ix: number, iz: number) => height(-EXT + ix * 2, -EXT + iz * 2);
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < 400; i++)
      for (const [ix, iz] of [[-1 - i, i * 7], [641 + i * 13, -i], [i * 1001, -i * 977]])
        assert.equal(node(ix, iz), Math.fround(at(ix, iz)));
});

test('caminando se rehace de a poco; un salto, en el momento', () => {
  const { d } = meshAt(2000, 0);
  const first = () => d.mesh.geometry.attributes.position.array.slice(0, 3).join();
  const a = first();
  d.update(2010, 0);
  assert.equal(first(), a);
  let frames = 0;
  while (first() === a && frames < 2000) { d.update(2020, 0, 0); frames++; }
  assert.ok(frames > 10 && frames < 2000, `${frames} cuadros`);
  d.update(4000, 0, 0);
  assert.notEqual(d.mesh.geometry.attributes.position.array[0], 0);
  assert.ok(Math.abs(d.mesh.geometry.attributes.position.array[0] - 4000) < 60);
});
