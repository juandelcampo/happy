// Las rocas de la montaña (beach rock collection 1 a 4, de That's Cool Jack):
// cada archivo trae varias rocas pegadas en una sola malla. Acá se separan
// (una malla por roca, centrada y con el pie en 0) y se saca de cada una su
// cuerpo para chocar (los puntos de afuera), que va a
// src/world/beachRocks.gen.ts: así la física no espera a los modelos.
//
// Uso: node tools/rocks.mjs [carpeta de los modelos]

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

const SRC = process.argv[2] ?? '/home/juan/Escritorio/ASSETS PARA HAPPY';
const OUT = 'public/models/props';
mkdirSync(OUT, { recursive: true });

/** Direcciones parejas en la esfera: en cada una, el punto más saliente. */
const DIRS = Array.from({ length: 72 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 72, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), y, r * Math.sin(a)];
});

const info = [];
for (let pack = 1; pack <= 4; pack++) {
  const doc = await new NodeIO().read(join(SRC, `compressed/beach_rock_collection_${pack}.glb`));
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const att = { POSITION: 3, NORMAL: 3, TEXCOORD_0: 2 };
  const get = (k) => prim.getAttribute(k).getArray();
  const pos = get('POSITION'), idx = prim.getIndices().getArray();
  // Lo que comparte un vértice (en el mismo lugar) es la misma roca.
  const up = Int32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const root = (i) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  const seen = new Map();
  for (let i = 0; i < up.length; i++) {
    const k = [0, 1, 2].map((a) => Math.round(pos[i * 3 + a] * 1e4)).join();
    if (seen.has(k)) up[root(i)] = root(seen.get(k));
    else seen.set(k, i);
  }
  for (let t = 0; t < idx.length; t += 3) for (const q of [1, 2]) up[root(idx[t])] = root(idx[t + q]);
  const rocks = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const c = root(idx[t]);
    if (!rocks.has(c)) rocks.set(c, []);
    rocks.get(c).push(idx[t], idx[t + 1], idx[t + 2]);
  }
  // (Sin una laja suelta de 76 triángulos.)
  const list = [...rocks.values()].filter((t) => t.length > 600).sort((a, b) => b.length - a.length);

  // Un archivo nuevo con las mismas texturas y una malla por roca.
  const mat0 = prim.getMaterial();
  const out = new Document();
  const buf = out.createBuffer(), scene = out.createScene();
  const tex = (t) => out.createTexture().setImage(t.getImage()).setMimeType(t.getMimeType());
  const mat = out.createMaterial('roca').setMetallicFactor(0).setRoughnessFactor(0.9)
    .setBaseColorTexture(tex(mat0.getBaseColorTexture())).setNormalTexture(tex(mat0.getNormalTexture()));
  // Para el color medio de cada roca (lineal): el juego las lleva al tono de la montaña.
  const img = await sharp(Buffer.from(mat0.getBaseColorTexture().getImage())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const uv = get('TEXCOORD_0');
  list.forEach((tris, r) => {
    const map = new Map();
    for (const i of tris) if (!map.has(i)) map.set(i, map.size);
    const a = {};
    for (const [k, n] of Object.entries(att)) {
      const from = get(k), to = new Float32Array(map.size * n);
      for (const [i, j] of map) {
        const v = Array.from(from.subarray(i * n, i * n + n));
        // El modelo tiene Z para arriba.
        to.set(n === 3 ? [v[0], v[2], -v[1]] : v, j * n);
      }
      a[k] = to;
    }
    const P = a.POSITION, lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9];
    for (let i = 0; i < P.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], P[i]);
      hi[i % 3] = Math.max(hi[i % 3], P[i]);
    }
    const c = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
    for (let i = 0; i < P.length; i++) P[i] -= c[i % 3];
    // El cuerpo: en tres tajadas a lo largo (una sola forma convexa frenaba en
    // el aire junto a las alargadas), sin el faldón de arena del pie, que va enterrado.
    const size = hi.map((v, i) => v - lo[i]), ax = size[0] > size[2] ? 0 : 2, SL = 3;
    const body = [];
    for (let i = 0; i < P.length; i += 3) if (P[i + 1] > size[1] * 0.24) body.push(i);
    const b0 = Math.min(...body.map((i) => P[i + ax])), b1 = Math.max(...body.map((i) => P[i + ax])), w = (b1 - b0) / SL;
    const hulls = [];
    for (let k = 0; k < SL; k++) {
      const part = body.filter((i) => P[i + ax] >= b0 + (k - 0.12) * w && P[i + ax] <= b0 + (k + 1.12) * w);
      const pts = new Set();
      for (const d of DIRS) {
        let best = -1, bd = -9e9;
        for (const i of part) {
          const v = P[i] * d[0] + P[i + 1] * d[1] + P[i + 2] * d[2];
          if (v > bd) {
            bd = v;
            best = i;
          }
        }
        if (best >= 0) pts.add(best);
      }
      if (pts.size > 3) hulls.push([...pts].flatMap((i) => [P[i], P[i + 1], P[i + 2]].map((v) => +v.toFixed(2))));
    }
    const avg = [0, 0, 0];
    for (const i of map.keys()) {
      const px = Math.min(img.info.width - 1, Math.floor(uv[i * 2] * img.info.width)), py = Math.min(img.info.height - 1, Math.floor(uv[i * 2 + 1] * img.info.height));
      for (let q = 0; q < 3; q++) avg[q] += (img.data[(py * img.info.width + px) * 3 + q] / 255) ** 2.2 / map.size;
    }
    info.push({
      pack, part: r, size: size.map((v) => +v.toFixed(2)), avg: avg.map((v) => +v.toFixed(3)), hulls,
    });
    const np = out.createPrimitive().setMaterial(mat)
      .setIndices(out.createAccessor().setType('SCALAR').setArray(Uint32Array.from(tris, (i) => map.get(i))).setBuffer(buf));
    for (const [k, n] of Object.entries(att)) np.setAttribute(k, out.createAccessor().setType(n === 3 ? 'VEC3' : 'VEC2').setArray(a[k]).setBuffer(buf));
    scene.addChild(out.createNode(`roca${r}`).setMesh(out.createMesh(`roca${r}`).addPrimitive(np)));
  });
  const tmp = join(OUT, '_tmp.glb'), file = join(OUT, `beachRocks${pack}.glb`);
  await new NodeIO().write(tmp, out);
  execFileSync('npx', ['gltf-transform', 'optimize', tmp, file, '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', '1024', '--simplify', 'false', '--join', 'false', '--palette', 'false', '--instance', 'false'], { stdio: ['ignore', 'pipe', 'pipe'] });
  rmSync(tmp);
  console.log(`✓ ${file}: ${list.length} rocas, ${(statSync(file).size / 1e3).toFixed(0)} KB`);
}
const row = (r) => `  { pack: ${r.pack}, part: ${r.part}, size: [${r.size.join(', ')}], avg: [${r.avg.join(', ')}], hulls: [${r.hulls.map((h) => `[${h.join(', ')}]`).join(', ')}] },`;
writeFileSync(
  'src/world/beachRocks.gen.ts',
  `// Generado por tools/rocks.mjs a partir de los modelos. No editar a mano.\n\n/** Cada roca: de qué archivo (beachRocks1..4.glb) y cuál, su tamaño (m: x, alto, z), su color medio (lineal) y su cuerpo en tajadas (puntos de afuera x, y, z), con el pie en 0. */\nexport const BEACH_ROCKS: { pack: number; part: number; size: number[]; avg: number[]; hulls: number[][] }[] = [\n${info.map(row).join('\n')}\n];\n`,
);
console.log(`rocas: ${info.length}`);
