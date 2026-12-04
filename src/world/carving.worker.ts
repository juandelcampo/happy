// Trabajador aparte que talla las inscripciones (carving.ts), para no trabar el juego.

import { carvePixels } from './carving.ts';

self.onmessage = (e: MessageEvent<{ id: number; lines: string[]; wear: number }>) => {
  const { id, lines, wear } = e.data;
  const pixels = carvePixels(lines, wear);
  (self as unknown as Worker).postMessage({ id, pixels }, [pixels.buffer]);
};
