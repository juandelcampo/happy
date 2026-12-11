// La montaña del juego (assetMountain.ts) sin navegador, para herramientas y
// simulaciones: el mismo código, con el modelo leído del disco.
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { TerrainDef } from '../src/world/terrain.ts';

const ROOT = new URL('..', import.meta.url);

/** `bare`: sin las rocas (para repartirlas). */
export async function realMountain(bare = false): Promise<{ T: TerrainDef; LOOK: Record<string, number> }> {
  const g = globalThis as unknown as { location?: unknown; self?: unknown };
  g.location ??= { search: '' };
  g.self ??= globalThis;
  registerHooks({
    load(url, ctx, next) {
      const r = next(url, ctx);
      if (!url.includes('/src/') || !r.source) return r;
      const s = typeof r.source === 'string' ? r.source : Buffer.from(r.source as Uint8Array).toString('utf8');
      return { ...r, source: s.replaceAll('import.meta.env.BASE_URL', '"/"') };
    },
  });
  // Las texturas no hacen falta (y en Node no hay con qué leerlas).
  const b = fs.readFileSync(new URL('public/prueba/snowMountain.glb', ROOT));
  const n = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + n).toString());
  for (const k of ['images', 'textures', 'samplers']) delete j[k];
  j.materials = (j.materials ?? []).map(() => ({}));
  let js = Buffer.from(JSON.stringify(j));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const rest = b.subarray(20 + n), h = Buffer.alloc(20);
  h.writeUInt32LE(0x46546c67, 0);
  h.writeUInt32LE(2, 4);
  h.writeUInt32LE(20 + js.length + rest.length, 8);
  h.writeUInt32LE(js.length, 12);
  h.writeUInt32LE(0x4e4f534a, 16);
  const glb = Buffer.concat([h, js, rest]);
  const ab = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
  GLTFLoader.prototype.loadAsync = function (this: GLTFLoader) {
    return this.parseAsync(ab, '');
  };
  const m = await import('../src/world/assetMountain.ts');
  const T = await m.assetTerrain();
  if (bare) T.rocks = [];
  return { T, LOOK: m.PRUEBA_LOOK };
}
