// Genera la montaña y guarda una vista cenital en PNG (sombreado + ruta).
// Uso: node tools/map.ts <salida.png> [tamaño]
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { setTerrain } from '../src/world/terrain.ts';

const t0 = performance.now();
const M = await import('../src/world/mountain.ts');
const t1 = performance.now();
const T = M.mountainTerrain();
setTerrain(T);
console.log(`generada en ${(t1 - t0).toFixed(0)} ms · tramos ${M.MOUNTAIN_INFO.legs} · rellanos ${M.MOUNTAIN_INFO.landings} · sin salida ${M.MOUNTAIN_INFO.branches} · altura ${M.MOUNTAIN_INFO.height.toFixed(0)} m`);
console.log('zonas terminan a', M.MOUNTAIN_INFO.zoneTops.map((h: number) => h.toFixed(0) + ' m').join(', '));
const route = M.routePolyline();
let len = 0;
for (let i = 1; i < route.length; i++) len += Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z);
console.log(`ruta viable: ${len.toFixed(0)} m horizontales, de ${route[0].h.toFixed(0)} a ${route[route.length - 1].h.toFixed(0)} m`);

const out = process.argv[2] ?? 'mapa.png';
const size = Number(process.argv[3] ?? 900);
const view = Number(process.argv[4] ?? 760);
const cx0 = Number(process.argv[5] ?? 0), cz0 = Number(process.argv[6] ?? 0);
const img = Buffer.alloc(size * (size * 3 + 1));
for (let py = 0; py < size; py++) {
  img[py * (size * 3 + 1)] = 0;
  for (let px = 0; px < size; px++) {
    const x = cx0 - view + (px / size) * 2 * view;
    const z = cz0 - view + (py / size) * 2 * view;
    const h = T.heightAt(x, z);
    const hx = T.heightAt(x + 2, z) - h, hz = T.heightAt(x, z + 2) - h;
    const shade = Math.max(0.15, Math.min(1, 0.6 + (-hx * 0.5 - hz * 0.3) * 0.25));
    const slope = (Math.atan(Math.hypot(hx, hz) / 2) * 180) / Math.PI;
    const c: [number, number, number] = [0, 0, 0];
    T.colorAt(x, z, slope, c);
    const surf = T.surfaceAt(x, z);
    let r = c[0] * shade, g = c[1] * shade, b = c[2] * shade;
    if (surf === 'landing') { r = 0.9; g = 0.2; b = 0.2; }
    // curvas de nivel cada 20 m
    if (Math.abs((h % (view < 300 ? 5 : 20)) - (view < 300 ? 2.5 : 10)) > (view < 300 ? 2.35 : 9.4)) { r *= 0.6; g *= 0.6; b *= 0.6; }
    const o = py * (size * 3 + 1) + 1 + px * 3;
    img[o] = Math.min(255, r * 255); img[o + 1] = Math.min(255, g * 255); img[o + 2] = Math.min(255, b * 255);
  }
}
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
};
function crc32(buf: Buffer) { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c; }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(img)), chunk('IEND', Buffer.alloc(0))]));
console.log('mapa:', out);
