// El cielo de noche (public/textures/cielo/{px,nx,py,ny,pz,nz}.webp), con sus estrellas.
//
// Sale de «The Milky Way panorama» (ESO/S. Brunier, CC BY 4.0), 6000×3000,
// pasada a las seis caras de un cubo: envuelta como venía, en los polos las
// estrellas se juntaban en un punto, como un ombligo. A 1024 por cara ya hay
// un píxel de imagen por píxel de pantalla (68° de campo, 1080p al 70 %).
//
//   node tools/night-sky-eso.mjs ESO_-_Milky_Way.jpg public/textures/cielo
import sharp from 'sharp';

const [src, out] = process.argv.slice(2);
const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const N = 1024, SUB = 4;
const toLin = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const toSrgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
// Las últimas filas de la foto son un borde negro: se toma la de al lado.
const EDGE = 8;

// Las caras, como las lee WebGL (s a la derecha, t hacia abajo).
const faces = {
  px: (s, t) => [1, -t, -s], nx: (s, t) => [-1, -t, s],
  py: (s, t) => [s, 1, t], ny: (s, t) => [s, -1, -t],
  pz: (s, t) => [s, -t, 1], nz: (s, t) => [-s, -t, -1],
};
let total = 0;
for (const [name, dir] of Object.entries(faces)) {
  const px = Buffer.alloc(N * N * 3);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const acc = [0, 0, 0];
      for (let b = 0; b < SUB; b++)
        for (let a = 0; a < SUB; a++) {
          const [x, y, z] = dir(((i + (a + 0.5) / SUB) / N) * 2 - 1, ((j + (b + 0.5) / SUB) / N) * 2 - 1);
          const u = (Math.atan2(z, x) / (2 * Math.PI) + 1) % 1, v = 0.5 - Math.atan2(y, Math.hypot(x, z)) / Math.PI;
          const fx = u * W - 0.5, fy = Math.min(H - 2 - EDGE, Math.max(EDGE, v * H - 0.5));
          const x0 = Math.floor(fx), y0 = Math.floor(fy), kx = fx - x0, ky = fy - y0;
          const xa = (x0 + W) % W, xb = (x0 + 1) % W;
          for (let c = 0; c < 3; c++) {
            const at = (X, Y) => toLin[data[(Y * W + X) * 3 + c]];
            acc[c] += (at(xa, y0) * (1 - kx) + at(xb, y0) * kx) * (1 - ky) + (at(xa, y0 + 1) * (1 - kx) + at(xb, y0 + 1) * kx) * ky;
          }
        }
      for (let c = 0; c < 3; c++) px[(j * N + i) * 3 + c] = Math.round(toSrgb(acc[c] / (SUB * SUB)));
    }
  const r = await sharp(px, { raw: { width: N, height: N, channels: 3 } }).webp({ quality: 82, effort: 6, smartSubsample: true }).toFile(`${out}/${name}.webp`);
  total += r.size;
}
console.log(`6 × ${N}², ${(total / 1e6).toFixed(2)} MB`);
