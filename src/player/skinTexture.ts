// El grano de la piel, para su relieve (ver armRig.ts): un dibujo que se
// repite cada SKIN_TILE_MM, hecho acá (sin archivo). En rojo, las líneas
// finas que la cruzan y la dividen en rombitos (1: piel; 0: el fondo de la
// línea); en verde, los poros; en azul, manchas suaves para el brillo; en el
// alfa, venas (se leen cinco veces más grandes).
import * as THREE from 'three';

export const SKIN_TILE_MM = 36;

export function skinTexture(size = 512): THREE.DataTexture {
  let seed = 4711;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Distancia al borde entre celdas (Voronoi que se repite): F2 − F1.
  // (Deja el número de la celda en `cellId`: se llama un millón de veces al
  // cargar, y devolver un par armaba un arreglo cada vez.)
  let cellId = 0;
  const cells = (n: number) => {
    const px = new Float64Array(n * n * 3);
    for (let i = 0; i < px.length; i += 3) {
      px[i] = 0.1 + 0.8 * rnd();
      px[i + 1] = 0.1 + 0.8 * rnd();
      px[i + 2] = rnd();
    }
    return (u: number, v: number): number => {
      const x = u * n, y = v * n, ix = Math.floor(x), iy = Math.floor(y);
      let a = 81, b = 81, id = 0; // distancias al cuadrado
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const c = (((iy + dy + n) % n) * n + ((ix + dx + n) % n)) * 3;
          const ex = ix + dx + px[c] - x, ey = iy + dy + px[c + 1] - y, d = ex * ex + ey * ey;
          if (d < a) ((b = a), (a = d), (id = px[c + 2]));
          else if (d < b) b = d;
        }
      cellId = id;
      return Math.sqrt(b) - Math.sqrt(a);
    };
  };
  const big = cells(29), small = cells(53), pores = cells(34), blots = cells(5);
  const step = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // Ruido suave que se repite, para las venas: crestas finas, torcidas.
  const soft = (n: number) => {
    const g = Array.from({ length: n * n }, rnd);
    return (u: number, v: number) => {
      const x = u * n, y = v * n, ix = Math.floor(x), iy = Math.floor(y), tx = step(0, 1, x - ix), ty = step(0, 1, y - iy);
      const at = (a: number, b: number) => g[(((iy + b) % n) + n) % n * n + (((ix + a) % n) + n) % n];
      return (at(0, 0) * (1 - tx) + at(1, 0) * tx) * (1 - ty) + (at(0, 1) * (1 - tx) + at(1, 1) * tx) * ty;
    };
  };
  const vn = soft(6), warp = soft(11), gap = soft(4);
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const u = i / size, v = j / size;
      // Las líneas no son rectas: se tuercen un poco.
      const wu = (u + 0.012 * Math.sin(Math.PI * 2 * (2 * v + u)) + 1) % 1, wv = (v + 0.012 * Math.sin(Math.PI * 2 * (3 * u - v)) + 1) % 1;
      const b = big(wu, wv), id = cellId, s = small(wu, wv), p = pores(u, v), pid = cellId, e = blots(u, v), bid = cellId;
      const lines = 0.5 * step(0, 0.4, b) + 0.35 * step(0, 0.45, s) + 0.15 * id;
      const pore = pid > 0.45 ? step(0.55, 0.95, p) : 0; // el centro de algunas celdas
      const blot = 0.5 + 0.25 * Math.sin(Math.PI * 2 * (u + 2 * v)) * Math.sin(Math.PI * 2 * (3 * u - v)) + 0.25 * (bid - 0.5) * step(0, 0.5, e);
      const k = (j * size + i) * 4;
      data[k] = 255 * lines;
      data[k + 1] = 255 * pore;
      data[k + 2] = 255 * blot;
      const ridge = 1 - Math.abs(2 * vn(u + 0.07 * (warp(u, v) - 0.5), v + 0.07 * (warp(v, u) - 0.5)) - 1);
      data[k + 3] = 255 * step(0.8, 1, ridge) * step(0.3, 0.6, gap(u, v)); // a tramos
    }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export const HAIR_TILE_MM = 44;

/**
 * El vello: pelos finos, curvos, que se afinan hacia la punta, sueltos y
 * cruzados, peinados a lo largo de v (hacia −v) y algo de costado. Un solo
 * canal: cuánto tapa el pelo. De lejos los niveles chicos de la textura lo
 * vuelven un tono, sin titilar.
 */
export function hairTexture(size = 1024): THREE.DataTexture {
  let seed = 90210;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const px = size / HAIR_TILE_MM; // píxeles por mm
  const cover = new Float32Array(size * size);
  const dot = (x: number, y: number, r: number, a: number) => {
    for (let j = Math.floor(y - r - 1); j <= y + r + 1; j++)
      for (let i = Math.floor(x - r - 1); i <= x + r + 1; i++) {
        const ex = i + 0.5 - x, ey = j + 0.5 - y;
        const c = Math.min(1, Math.max(0, r + 0.5 - Math.sqrt(ex * ex + ey * ey))) * a;
        const k = (((j % size) + size) % size) * size + (((i % size) + size) % size);
        if (c > cover[k]) cover[k] = c;
      }
  };
  for (let n = 0; n < 340; n++) {
    let x = rnd() * size, y = rnd() * size;
    const long = (6 + 9 * rnd() * rnd() + 3 * rnd()) * px;
    let ang = -Math.PI / 2 + 0.32 + (rnd() + rnd() - 1) * 0.6; // para dónde está peinado
    const curl = ((rnd() - 0.35) * 1.1) / long;
    const thick = (0.045 + 0.035 * rnd()) * px, dark = 0.6 + 0.4 * rnd();
    for (let t = 0; t < long; t += 0.5) {
      const u = t / long;
      dot(x, y, thick * (1 - 0.75 * u), dark * Math.min(1, t / (0.4 * px) + 0.3) * (1 - 0.6 * u * u));
      x += Math.cos(ang) * 0.5;
      y += Math.sin(ang) * 0.5;
      ang += curl * 0.5 * (0.5 + u);
    }
  }
  const t = new THREE.DataTexture(Uint8Array.from(cover, (c) => 255 * Math.min(1, c)), size, size, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
