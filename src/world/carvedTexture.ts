// La textura de una inscripción tallada (carving.ts). Se entrega enseguida,
// transparente, y se completa cuando el trabajador termina de tallarla.

import * as THREE from 'three';
import { CARVING_H, CARVING_W, carvePixels } from './carving.ts';

let worker: Worker | null = null;
let broken = false;
let nextId = 0;
interface Job {
  lines: string[];
  wear: number;
  height: number;
  sand: boolean;
  fill: (pixels: Uint8ClampedArray<ArrayBuffer>) => void;
}
const pending = new Map<number, Job>();

/** Sin trabajador: acá mismo, de a una, cuando haya un momento libre. */
function carveHere(job: Job): void {
  setTimeout(() => job.fill(carvePixels(job.lines, job.wear, job.height, job.sand)), 0);
}

function getWorker(): Worker | null {
  if (worker || broken) return worker;
  try {
    worker = new Worker(new URL('./carving.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; pixels: Uint8ClampedArray<ArrayBuffer> }>) => {
      pending.get(e.data.id)?.fill(e.data.pixels);
      pending.delete(e.data.id);
    };
    // Si el trabajador no anda (navegador viejo), lo que faltaba se hace acá.
    worker.onerror = (e) => {
      console.warn('El tallado de las inscripciones sigue sin trabajador.', e.message);
      worker?.terminate();
      worker = null;
      broken = true;
      for (const job of pending.values()) carveHere(job);
      pending.clear();
    };
  } catch {
    worker = null;
    broken = true;
  }
  return worker;
}

/** Lo grabado en `lines`, gastado `wear` (0..1). `tall`: cara cuadrada (el doble de alta). `sand`: arena clara en los surcos. */
export function carvedText(lines: string[], wear: number, tall = false, sand = false): THREE.CanvasTexture {
  const height = tall ? CARVING_H * 2 : CARVING_H;
  const canvas = document.createElement('canvas');
  canvas.width = CARVING_W;
  canvas.height = height;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const fill = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
    canvas.getContext('2d')!.putImageData(new ImageData(pixels, CARVING_W, height), 0, 0);
    tex.needsUpdate = true;
    tex.userData.carved = true;
  };
  const job = { lines, wear, height, sand, fill };
  const w = getWorker();
  if (w) {
    const id = nextId++;
    pending.set(id, job);
    w.postMessage({ id, lines, wear, height, sand });
  } else carveHere(job);
  return tex;
}
