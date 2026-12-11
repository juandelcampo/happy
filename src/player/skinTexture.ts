// El grano de la piel, para su relieve (ver armRig.ts): un dibujo que se
// repite cada SKIN_TILE_MM, hecho acá (sin archivo). En rojo, las líneas
// finas que la cruzan y la dividen en rombitos (1: piel; 0: el fondo de la
// línea); en verde, los poros; en azul, manchas suaves para el brillo; en el
// alfa, venas (se leen cinco veces más grandes).
//
// Los dibujos tardan (~1,5 s los dos): se hacen en un trabajador aparte
// (skin.worker.ts) mientras carga lo demás. La textura se entrega ya, vacía,
// y se llena cuando están; la carga cuenta con ellos (no se abre el título antes).
import * as THREE from 'three';
import { type SkinJob, hairPixels, skinPixels } from './skinPixels.ts';

export { HAIR_TILE_MM, SKIN_TILE_MM } from './skinPixels.ts';

export function skinTexture(size = 512): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(size * size * 4), size, size, THREE.RGBAFormat);
  draw(t, 'skin', size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}


/**
 * El vello: pelos finos, curvos, que se afinan hacia la punta, sueltos y
 * cruzados, peinados a lo largo de v (hacia −v) y algo de costado. Un solo
 * canal: cuánto tapa el pelo. De lejos los niveles chicos de la textura lo
 * vuelven un tono, sin titilar.
 */
export function hairTexture(size = 1024): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(size * size), size, size, THREE.RedFormat);
  draw(t, 'hair', size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}


/** Llena `t` con su dibujo: en el trabajador, o acá si no hay (las pruebas, un navegador viejo). */
function draw(t: THREE.DataTexture, kind: SkinJob['kind'], size: number): void {
  const fill = (data: Uint8Array) => {
    (t.image as { data: Uint8Array }).data = data;
    t.needsUpdate = true;
  };
  const here = () => fill(kind === 'skin' ? skinPixels(size) : hairPixels(size));
  if (typeof Worker === 'undefined') return here();
  const done = `piel:${kind}`;
  THREE.DefaultLoadingManager.itemStart(done);
  const end = () => THREE.DefaultLoadingManager.itemEnd(done);
  try {
    const w = new Worker(new URL('./skin.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<Uint8Array>) => {
      fill(e.data);
      w.terminate();
      end();
    };
    w.onerror = () => {
      w.terminate();
      here();
      end();
    };
    w.postMessage({ kind, size } satisfies SkinJob);
  } catch {
    here();
    end();
  }
}
