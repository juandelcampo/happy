// Texturas desde imágenes, descomprimidas fuera del hilo del juego
// (createImageBitmap). Con TextureLoader, el JPG se descomprimía en el
// momento de subirlo a la placa, en el hilo del juego: ~2 s de la carga
// trabados, y un tirón al pedir una textura grande en medio del juego.
//
// Da lo mismo que TextureLoader: la imagen se da vuelta al descomprimirla
// (en vez de al subirla) y sin convertir colores ni premultiplicar, como three.
// Sin createImageBitmap (navegadores viejos), TextureLoader.

import * as THREE from 'three';

const OK = typeof createImageBitmap !== 'undefined';

/** Para texturas comunes: dada vuelta (flipY), como las sube three. */
const flipped = OK ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' }) : null;
/** Para las caras de un cubo: three no las da vuelta. */
const upright = OK ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'from-image', premultiplyAlpha: 'none' }) : null;

const warn = (url: string) => (e: unknown) => console.warn(`No se pudo cargar ${url}.`, e);

/** Como `new THREE.TextureLoader().load(url, onLoad)`. */
export function loadTexture(url: string, onLoad?: (t: THREE.Texture) => void): THREE.Texture {
  if (!flipped) return new THREE.TextureLoader().load(url, onLoad);
  const t = new THREE.Texture();
  t.flipY = false;
  flipped.load(url, (bmp) => {
    t.image = bmp;
    t.needsUpdate = true;
    onLoad?.(t);
  }, undefined, warn(url));
  return t;
}

/** Como `new THREE.CubeTextureLoader().load(urls, onLoad)` (px, nx, py, ny, pz, nz). */
export function loadCubeTexture(urls: string[], onLoad?: (t: THREE.CubeTexture) => void): THREE.CubeTexture {
  if (!upright) return new THREE.CubeTextureLoader().load(urls, onLoad);
  const t = new THREE.CubeTexture();
  t.flipY = false;
  let left = urls.length;
  urls.forEach((url, i) => upright.load(url, (bmp) => {
    t.images[i] = bmp;
    if (--left) return;
    t.needsUpdate = true;
    onLoad?.(t);
  }, undefined, warn(url)));
  return t;
}

/** Pedirla antes (prefetch.ts), con las mismas opciones con que se va a usar. */
export function prefetchImage(url: string, cube = false): void {
  (cube ? upright : flipped)?.load(url, () => {}, undefined, () => {});
}
