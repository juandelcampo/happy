// Los objetos del camino: de los modelos bajados (fuera del repo) a
// public/models/props/, optimizados (geometría simplificada, texturas webp
// chicas, meshopt), y los créditos que trae cada uno adentro, en
// src/world/propCredits.gen.ts.
//
// Uso: node tools/props.mjs [carpeta de los modelos] [clave...]
//   sin claves, procesa todos.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = process.argv[2] ?? '/home/juan/Escritorio/ASSETS PARA HAPPY';
const only = new Set(process.argv.slice(3));
const OUT = 'public/models/props';
const C = 'compressed/';

// clave → archivo (relativo a SRC), textura máxima, tolerancia al simplificar
// (fracción del tamaño; 0 = no simplificar). Se prefiere el original al
// comprimido: las texturas se recomprimen una sola vez. `true` al final:
// conservar las normales (en los modelos "sin luz" se tiran por no usadas, y
// el juego, que sí los ilumina, los mostraba en facetas).
const LIST = {
  // Ahora: lo que tiramos.
  chair: ['plastic_chair (1).glb', 512, 0], // sin simplificar: se ve de cerca y la esterilla del respaldo se rompía
  flask: ['wine_bottle.glb', 256, 0.003],
  bottle: ['bottle_of_water.glb', 256, 0.003],
  bottlePlastic: [C + 'plastic_water_bottle.glb', 256, 0.003],
  car: ['abandoned__junk_car.glb', 1024, 0.002],
  carWreck: ['rusted_carwreck.glb', 1024, 0.002],
  fridge: ['old_fridge.glb', 512, 0.002],
  trashBag: ['trash_bag.glb', 512, 0.003],
  trashCan: [C + 'trash_can (1).glb', 512, 0.003],
  container: ['rusted_waste_container_low_poly.glb', 512, 0.002],
  electricBox: ['electric_box.glb', 512, 0.002],
  // El que carga la caja del cartel, en el pico de la luz (Juan, 2026-12-12). Ya es liviano;
  // la cara (el vidrio y las celdas) la pinta props.ts: en la textura es una mancha de 200 px.
  solarPanel: [C + 'big_solar_pannel.glb', 512, 0],
  billboard: ['lowpoly_abandoned_soviet_billboard.glb', 512, 0.002],
  couch: ['abandoned_couch.glb', 512, 0.003],
  radio: ['radio_cassette_corder.glb', 512, 0.003],
  teapot: ['soviet_teapot.glb', 256, 0.003],
  glove: [C + 'dirty_glove.glb', 512, 0.004],
  // Las metamorfosis (y el niño: la plaza).
  camelToy: [C + 'camel_photogrammetry-compressed.glb', 512, 0.003],
  lionToy: [C + 'plastic_toy_lion_.rawscan.-compressed.glb', 512, 0.004],
  dino: [C + 'stuffed_dino_toy-compressed.glb', 512, 0.003],
  slide: ['abandoned_childrens_slide.glb', 512, 0.002],
  playground: ['abandoned_playground.glb', 1024, 0.002],
  // Casas.
  houseViking: ['viking_house.glb', 1024, 0.002],
  houseOld: [C + 'old_house.glb', 1024, 0.002],
  houseSyros: ['house_syros_greece_ruins.glb', 1024, 0.002],
  // Lo antiguo.
  lionStone: ['tomb_of_king_seongdeok_stone_lion_003.glb', 1024, 0.002],
  columns: ['broken_medieval_column_set.glb', 1024, 0], // sin simplificar: ya es liviana y se ve de cerca
  arc: ['ancient_ruins_arc_-_low_poly.glb', 1024, 0.002],
  egypt: ['egyptian_ruins.glb', 1024, 0.002],
  aeschylus: ['head_of_aeschylus.glb', 1024, 0.003],
  assyrian: [C + 'panel_from_tiglath-pileser_iiis_palace-compressed.glb', 1024, 0.002],
  monks: [C + 'monk_statue-compressed.glb', 512, 0.003],
  buddha: ['headless_buddha_from_the_sf_asian_museum-compressed.glb', 1024, 0.003],
  tutChair: ['kingtutchair.glb', 512, 0.003],
  key: ['rusted_medieval_key.glb', 256, 0.003],
  // La caverna.
  cave: [C + 'grotto_cavern_cave-compressed.glb', 2048, 0],
  throne: ['throne.glb', 1024, 0.003],
  throneFrozen: ['frozen_throne.glb', 1024, 0.003],
  skeleton: ['skeletons.glb', 512, 0.003],
  coins: ['roman_coins.glb', 512, 0.003],
  // El pueblo y el camino (2026-12-06): masas de adobe para el pueblo (algunas
  // metidas en la pared), la casita, el puente, la escalera redonda, la roca.
  massing11: [C + 'organic_massing_11-compressed.glb', 1024, 0.002],
  massing16: [C + 'organic_massing_16-compressed.glb', 1024, 0.002],
  massing22: [C + 'organic_massing_22-compressed.glb', 1024, 0.002],
  massing26: [C + 'organic_massing_26-compressed.glb', 1024, 0.002],
  adobeHouse: [C + 'adobe_small_house-compressed.glb', 1024, 0.002],
  bridge: [C + 'stone_bridge-compressed.glb', 1024, 0.002],
  stairsRound: [C + 'stone_circular_stairs-compressed.glb', 1024, 0],
  // Gigante (45 m): entero. Simplificado quedaba en 3.800 triángulos, todo facetas.
  stoneBaby: ['reachy-stone_baby_series.glb', 1024, 0, true],
  rockBig: [C + 'rock-compressed.glb', 1024, 0],
  rocksPack: [C + 'free_pack_-_rocks_stylized-compressed.glb', 1024, 0],
  // Vivos.
  bird: ['hummingbird__rigged_6_animations_open_bill.glb', 512, 0],
  tree: ['tree (3)-compressed.glb', 512, 0.003],
};

// Los que no traen sus datos adentro (sacados de Sketchfab).
const KNOWN = {
  glove: { title: 'RealityScan - Old Gloves', author: 'orbis', source: 'https://sketchfab.com/3d-models/realityscan-old-gloves-cc1f0e8cc1b2465895bdd38e5cdb1742', license: 'CC BY 4.0' },
  aeschylus: { title: 'Head of Aeschylus', author: 'debmayers24', source: 'https://sketchfab.com/3d-models/head-of-aeschylus-3155363770184641827d4c5424e5ad82', license: 'CC BY 4.0' },
};

/** El JSON de un .glb (solo leerlo: título, autor y licencia vienen en asset.extras). */
function glbJson(path) {
  const b = readFileSync(path);
  const len = b.readUInt32LE(12);
  return JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
}

const cli = (args) => execFileSync('npx', ['gltf-transform', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });

mkdirSync(OUT, { recursive: true });
const credits = {};
const tmp = join(OUT, '_tmp.glb');
for (const [key, [file, tex, err, normals]] of Object.entries(LIST)) {
  const src = join(SRC, file);
  if (!existsSync(src)) {
    console.log(`✗ ${key}: no está ${file}`);
    continue;
  }
  const j = glbJson(src);
  const ex = j.asset?.extras ?? {};
  const strip = (s) => (s ?? '').replace(/\s*\(https?:[^)]*\)\s*$/, '').trim();
  credits[key] = KNOWN[key] ?? {
    title: strip(ex.title) || file,
    author: strip(ex.author),
    source: ex.source ?? '',
    license: /by\/4\.0/.test(ex.license ?? '') ? 'CC BY 4.0' : strip(ex.license),
  };
  if (only.size && !only.has(key)) continue;
  const out = join(OUT, `${key}.glb`);
  let input = src;
  // Materiales viejos (especular-brillo): three ya no los lee y quedan blancos.
  if ((j.extensionsUsed ?? []).includes('KHR_materials_pbrSpecularGlossiness')) {
    cli(['metalrough', src, tmp]);
    input = tmp;
  }
  const args = ['optimize', input, out, '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', String(tex)];
  if (err > 0) args.push('--simplify-error', String(err), '--simplify-ratio', '0.02');
  else args.push('--simplify', 'false');
  if (normals) args.push('--prune-attributes', 'false');
  cli(args);
  console.log(`✓ ${key}: ${(statSync(src).size / 1e6).toFixed(1)} MB → ${(statSync(out).size / 1e3).toFixed(0)} KB`);
}
if (existsSync(tmp)) execFileSync('rm', [tmp]);

// Créditos.
const lines = Object.entries(credits).map(
  ([k, c]) => `  ${k}: { title: ${JSON.stringify(c.title)}, author: ${JSON.stringify(c.author)}, license: ${JSON.stringify(c.license)}, source: ${JSON.stringify(c.source)} },`,
);
writeFileSync(
  'src/world/propCredits.gen.ts',
  `// Generado por tools/props.mjs a partir de los datos que trae cada modelo. No editar a mano.\n\nexport const PROP_CREDITS = {\n${lines.join('\n')}\n} as const;\n\nexport type PropKey = keyof typeof PROP_CREDITS;\n`,
);
console.log(`créditos: ${Object.keys(credits).length}`);
