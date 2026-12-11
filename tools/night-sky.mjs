// La galaxia de la noche de ?montana4limpia (public/textures/galaxia.webp).
//
// Sale de «Night Sky Visible Spectrum Monochromatic» de commonfactory
// (Sketchfab, CC BY 4.0): su primera imagen, sin las estrellas (a esa
// resolución serían manchones; las nítidas las dibuja sky.ts) y aclarada para
// no perder grises.
//
//   node tools/night-sky.mjs imagen.png public/textures/galaxia.webp
import sharp from 'sharp';

const [src, out] = process.argv.slice(2);
const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const at = (x, y, c) => data[(Math.min(H - 1, Math.max(0, y)) * W + ((x + W) % W)) * 3 + c];
const G = [0.06, 0.24, 0.4, 0.24, 0.06];
let m = new Float32Array(W * H * 3);
// La mediana de 7×7 saca las estrellas y deja las nubes; después, un desenfoque chico.
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++)
    for (let c = 0; c < 3; c++) {
      const v = [];
      for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) v.push(at(x + i, y + j, c));
      m[(y * W + x) * 3 + c] = v.sort((a, b) => a - b)[24];
    }
for (const [dx, dy] of [[1, 0], [0, 1]]) {
  const o = new Float32Array(m.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let k = -2; k <= 2; k++) s += G[k + 2] * m[(Math.min(H - 1, Math.max(0, y + dy * k)) * W + ((x + dx * k + W) % W)) * 3 + c];
        o[(y * W + x) * 3 + c] = s;
      }
  m = o;
}
// El cielo vacío, en cero (su color lo pone la hora); los polos traen basura de la proyección.
const floor = [0, 1, 2].map((c) => Float32Array.from({ length: W * H }, (_, i) => m[i * 3 + c]).sort()[Math.floor(W * H * 0.25)]);
let top = 0;
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++)
    for (let c = 0; c < 3; c++) {
      const i = (y * W + x) * 3 + c;
      m[i] = Math.max(0, m[i] - floor[c]) * Math.min(1, y / 24, (H - 1 - y) / 24);
      top = Math.max(top, m[i]);
    }
const px = Buffer.alloc(m.length);
for (let i = 0; i < m.length; i++) px[i] = Math.min(255, Math.max(0, Math.round((m[i] * 240) / top + Math.random() - 0.5)));
await sharp(px, { raw: { width: W, height: H, channels: 3 } }).webp({ quality: 92 }).toFile(out);
