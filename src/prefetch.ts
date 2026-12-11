// Lo que la montaña del juego va a pedir, pedido apenas arranca: antes se
// empezaba a bajar recién después de armar la montaña (~5 s de cálculo con
// la red quieta). Los cargadores de three lo toman de THREE.Cache, prendido
// solo durante la carga: si todavía está bajando, esperan esa misma descarga
// (no la piden de nuevo).
//
// Si una dirección de acá cambia o ya no se usa, no se rompe nada: solo se
// baja de más. En desarrollo, al terminar la carga avisa cuál no se usó.

import * as THREE from 'three';
import { prefetchImage } from './render/bitmapTexture.ts';

const B = import.meta.env.BASE_URL;

/** Modelos (los pide GLTFLoader, como archivo). Primero la piedra: el título la muestra. */
const MODELS = ['models/rock.glb', 'models/arms.glb', 'models/character.glb', 'models/body.glb', 'models/props/columns.glb', 'models/props/skeleton.glb'];

/** Imágenes (render/bitmapTexture.ts; las del cielo son caras de un cubo). */
const IMAGES = [
  'textures/rocky_trail_02_diff.jpg', 'textures/rocky_trail_02_nor.jpg',
  'textures/marble_cliff_03_diff_1k.jpg', 'textures/marble_cliff_03_nor_gl_1k.jpg', 'textures/marble_cliff_03_arm_1k.jpg',
  'textures/snow_material_diff.jpg', 'textures/snow_material_nor.jpg',
  'textures/luna.webp', 'textures/luna_relieve.webp',
  ...['px', 'nx', 'py', 'ny', 'pz', 'nz'].map((f) => `textures/cielo/${f}.webp`),
];

let on = false;

export function prefetch(): void {
  on = THREE.Cache.enabled = true;
  const files = new THREE.FileLoader().setResponseType('arraybuffer');
  for (const m of MODELS) files.load(B + m, undefined, undefined, () => {});
  for (const i of IMAGES) prefetchImage(B + i, i.startsWith('textures/cielo/'));
}

/** Terminó la carga: se apaga el caché y se suelta lo guardado. */
export function endPrefetch(): void {
  if (!on) return;
  on = false;
  if (import.meta.env.DEV) {
    const used = performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname);
    const unused = [...MODELS, ...IMAGES].filter((u) => used.filter((p) => p.endsWith('/' + u)).length < 1);
    if (unused.length) console.warn('prefetch.ts: pedidos y no usados (todavía):', unused);
  }
  THREE.Cache.clear();
  THREE.Cache.enabled = false;
}
