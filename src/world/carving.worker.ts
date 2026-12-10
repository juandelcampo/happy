// Trabajador aparte que talla las inscripciones (carving.ts), para no trabar el juego.

import { carvePixels } from './carving.ts';

self.onmessage = (e: MessageEvent<{ id: number; lines: string[]; wear: number; height: number; sand: boolean }>) => {
  const { id, lines, wear, height, sand } = e.data;
  const pixels = carvePixels(lines, wear, height, sand);
  (self as unknown as Worker).postMessage({ id, pixels }, [pixels.buffer]);
};
