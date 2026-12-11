// Qué archivos de public/ no van en lo que se publica (npm run build): lo que
// la montaña del juego no pide. Quedan en el proyecto y andan en desarrollo
// (?prueba, ?legacy, ?montana2...).
//
// De los objetos (models/props) va solo lo que usa la montaña del juego: los
// `key: '...'` de montana2.ts. Agregar uno ahí alcanza para que se publique.

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const GAME = new URL('../src/world/montana2.ts', import.meta.url);

/** Los que pide otro archivo, no montana2.ts: las columnas (propPlaces.ts, ringAround) y la cueva (caveView.ts). */
const ALWAYS = ['columns', 'cave'];

const OUT = [
  // Las otras montañas y sus árboles.
  /^prueba\/(snowMountain\.glb|montana[234]\.bin)$/,
  /^models\/trees\//,
  // Música sin usar.
  /^audio\/cullah_the_pouring_rain\.ogg$/,
  // Otra roca (P.doreCliffTex = 6), otra nieve, otro cielo.
  /^textures\/(marble_cliff_06_.*|snow_02_.*|galaxia)\.(jpg|webp)$/,
];

export function publishFilter() {
  let outDir = '';
  return {
    name: 'publicar-solo-lo-que-se-usa',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      if (!existsSync(outDir)) return;
      const keys = new Set([...ALWAYS, ...[...readFileSync(GAME, 'utf8').matchAll(/\bkey: '(\w+)'/g)].map((m) => m[1])]);
      let n = 0, bytes = 0;
      for (const f of readdirSync(outDir, { recursive: true }).map((x) => String(x).replaceAll('\\', '/'))) {
        const prop = /^models\/props\/(\w+)\.glb$/.exec(f);
        if (!(prop ? !keys.has(prop[1]) : OUT.some((r) => r.test(f)))) continue;
        const path = join(outDir, f);
        if (!statSync(path).isFile()) continue;
        n++;
        bytes += statSync(path).size;
        rmSync(path);
      }
      console.log(`Fuera de lo publicado: ${n} archivos, ${(bytes / 1e6).toFixed(1)} MB (tools/publish-filter.mjs)`);
    },
  };
}
