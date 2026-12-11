// Trabajador aparte que dibuja la piel y el vello (skinTexture.ts), para no trabar la carga.

import { type SkinJob, hairPixels, skinPixels } from './skinPixels.ts';

self.onmessage = (e: MessageEvent<SkinJob>) => {
  const { kind, size } = e.data;
  const data = kind === 'skin' ? skinPixels(size) : hairPixels(size);
  (self as unknown as Worker).postMessage(data, [data.buffer]);
};
