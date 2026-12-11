// Trabajador aparte que dibuja la piedra de la carga (bootMeteor.ts): con su
// propio lienzo, sigue girando aunque el juego esté trabado cargando.

import { MeteorPainter } from './bootMeteor.ts';

let painter: MeteorPainter | null = null;

const raf: (cb: (t: number) => void) => void =
  typeof self.requestAnimationFrame === 'function'
    ? (cb) => self.requestAnimationFrame(cb)
    : (cb) => setTimeout(() => cb(performance.now()), 16);

const tick = (t: number) => {
  painter?.draw(t);
  raf(tick);
};

self.onmessage = (e: MessageEvent<{ canvas?: OffscreenCanvas; rockUrl?: string; width?: number; dpr?: number; target?: number }>) => {
  const m = e.data;
  if (m.canvas) {
    painter = new MeteorPainter(m.canvas, null);
    if (m.rockUrl)
      fetch(m.rockUrl)
        .then((r) => r.blob())
        .then((b) => createImageBitmap(b))
        .then((img) => painter && (painter.rock = img))
        .catch(() => {});
    raf(tick);
  }
  if (!painter) return;
  if (m.width !== undefined) painter.width = m.width;
  if (m.dpr !== undefined) painter.dpr = m.dpr;
  if (m.target !== undefined) painter.target = m.target;
};
