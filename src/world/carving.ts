// Letras talladas a mano en la piedra, y gastadas. Sirve para cualquier
// inscripción: se le pasa el texto y cuánto está gastada, y sale distinta
// para cada texto pero siempre igual para el mismo (el azar sale del texto).
// Cambiar una frase, o agregar una roca, no pide nada más.
//
// Cómo se hace (sobre una máscara de las letras, en píxeles):
// 1. Cada letra a mano: un poco girada, más grande o más chica, fuera de
//    renglón y con espacios desparejos.
// 2. El trazo ondula (el cincel no va derecho) y el borde sale mordido.
// 3. Desconchados en el borde de los surcos, y picaduras sueltas en la cara.
// 4. Grietas que cruzan la cara.
// 5. El tiempo: zonas enteras más gastadas, hasta perder partes de letras;
//    más en los bordes de la cara.
// 6. Se pinta el surco oscuro, más hondo en el medio, con el filo de abajo
//    iluminado.
//
// Para cambiar el estilo de todas a la vez: CARVING. Se calcula en un
// trabajador aparte (carving.worker.ts, desde carvedTexture.ts): no traba
// el juego.

export const CARVING = {
  /** Letras: giro (rad), tamaño (±), salto de renglón y espacio entre letras (× el tamaño). */
  tilt: 0.1,
  scale: 0.14,
  baseline: 0.07,
  spacing: 0.12,
  /** Grosor desparejo del trazo (× el tamaño). */
  weight: 0.035,
  /** Cuánto ondula el trazo (píxeles) y cuán mordido queda el borde (0..1). */
  warp: 7,
  rough: 0.8,
  /** Desconchados por renglón, picaduras por cara y grietas por cara. */
  chips: 14,
  pits: 60,
  cracks: 2,
  /** Cuánto de lo gastado viene del tiempo en zonas grandes (vs. el grano fino). */
  patchiness: 0.75,
  /** La letra: de palo seco y parejo, como las inscripciones griegas antiguas. */
  font: '"DejaVu Sans", "Noto Sans", Arial, "Helvetica Neue", sans-serif',
};

export const CARVING_W = 1024;
export const CARVING_H = 512;
const W = CARVING_W;
/** El alto de la que se está tallando (carvePixels lo fija al empezar: CARVING_H, o el doble). */
let H = CARVING_H;

/** Arena asentada en los surcos: letras claras, para la piedra oscura. */
const SAND = [226, 196, 148];

/** Azar fijo a partir de un número (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Ruido de valores suave (0..1) con su propia semilla. */
function valueNoise(seed: number): (x: number, y: number) => number {
  const hash = (x: number, y: number) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** Un campo suave calculado cada STEP px y estirado a toda la imagen (bilineal). */
const STEP = 8;
function coarseField(f: (x: number, y: number) => number): Float32Array {
  const gw = W / STEP + 2, gh = H / STEP + 2;
  const g = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) g[j * gw + i] = f(i * STEP, j * STEP);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const j = (y / STEP) | 0, v = y / STEP - j;
    for (let x = 0; x < W; x++) {
      const i = (x / STEP) | 0, u = x / STEP - i, k = j * gw + i;
      out[y * W + x] = (g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + gw] * (1 - u) + g[k + gw + 1] * u) * v;
    }
  }
  return out;
}

/** Grano ya calculado (se repite cada 256 px): leerlo es barato. Dos
 *  escalas mezcladas, de 0 a 1. Cada texto lo lee corrido a otro lugar. */
const TILE = 256;
let grainTile: Float32Array | null = null;
function grain(): Float32Array {
  if (grainTile) return grainTile;
  const a = valueNoise(12345), b = valueNoise(678);
  // Que empalme en los bordes: mezcla de cuatro copias corridas.
  const wrap = (f: (x: number, y: number) => number, period: number) => (x: number, y: number) => {
    const u = x / TILE, v = y / TILE;
    return (
      f(u * period, v * period) * (1 - u) * (1 - v) +
      f((u - 1) * period + 1000, v * period) * u * (1 - v) +
      f(u * period, (v - 1) * period + 1000) * (1 - u) * v +
      f((u - 1) * period + 1000, (v - 1) * period + 1000) * u * v
    );
  };
  const coarse = wrap(a, TILE / 5), fine = wrap(b, TILE / 1.6);
  grainTile = new Float32Array(TILE * TILE);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) grainTile[y * TILE + x] = coarse(x, y) * 0.6 + fine(x, y) * 0.4;
  return grainTile;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
};

type Ctx2D = OffscreenCanvasRenderingContext2D;

/** Un lienzo de dibujo: fuera de pantalla si se puede (también en el trabajador). */
function canvas2d(): Ctx2D {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  return c.getContext('2d', { willReadFrequently: true }) as Ctx2D;
}

/** 1. Las letras, una por una, a mano: la máscara (0..1). */
function letters(lines: string[], rand: () => number): Float32Array {
  const ctx = canvas2d();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineJoin = 'round';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  // Cada letra con su desvío (fijo), para medir y dibujar igual.
  const glyphs = lines.map((l) =>
    [...l].map((ch) => ({
      ch,
      gap: 1 + (rand() * 2 - 1) * CARVING.spacing,
      scale: 1 + (rand() * 2 - 1) * CARVING.scale,
      stretch: 1 + (rand() - 0.5) * 0.1,
      tilt: (rand() * 2 - 1) * CARVING.tilt,
      lift: (rand() * 2 - 1) * CARVING.baseline,
      weight: rand() * CARVING.weight,
    })),
  );
  const widthOf = (line: (typeof glyphs)[number], size: number) =>
    line.reduce((w, g) => w + ctx.measureText(g.ch).width * g.gap * g.scale + size * 0.06, 0);
  // La letra se achica hasta que entra (con margen: los bordes se gastan).
  let size = 84;
  for (; size > 36; size -= 2) {
    ctx.font = `500 ${size}px ${CARVING.font}`;
    if (Math.max(...glyphs.map((l) => widthOf(l, size))) <= 900 && lines.length * size * 1.6 <= H * 0.88) break;
  }
  const lh = size * 1.6, top = H / 2 - ((lines.length - 1) * lh) / 2;
  glyphs.forEach((line, i) => {
    // Cada renglón un poco torcido entero, y corrido de su lugar.
    const slope = (rand() * 2 - 1) * 0.015;
    let x = W / 2 - widthOf(line, size) / 2 + (rand() * 2 - 1) * size * 0.2;
    for (const g of line) {
      const w = ctx.measureText(g.ch).width * g.gap * g.scale;
      ctx.save();
      ctx.translate(x + w / 2, top + i * lh + g.lift * size + (x - W / 2) * slope);
      ctx.rotate(g.tilt);
      ctx.scale(g.scale, g.scale * g.stretch);
      ctx.fillText(g.ch, 0, 0);
      if (g.weight > 0.004) {
        ctx.lineWidth = g.weight * size;
        ctx.strokeText(g.ch, 0, 0);
      }
      ctx.restore();
      x += w + size * 0.06;
    }
  });
  const d = ctx.getImageData(0, 0, W, H).data;
  const m = new Float32Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4] / 255;
  return m;
}

/** Desenfoque de caja separable, radio `r`. */
function blur(src: Float32Array, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      tmp[row + x] = acc / n;
      acc += src[row + Math.min(W - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = acc / n;
      acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}

/** Un hoyo de borde irregular en `depth` (desconchado o picadura). */
function dent(depth: Float32Array, cx: number, cy: number, r: number, d: number, rand: () => number): void {
  // El radio según el ángulo: 12 valores al azar, interpolados.
  const radii = Array.from({ length: 12 }, () => r * (0.65 + 0.35 * rand()));
  const x0 = Math.max(0, Math.floor(cx - r - 2)), x1 = Math.min(W, Math.ceil(cx + r + 2));
  const y0 = Math.max(0, Math.floor(cy - r - 2)), y1 = Math.min(H, Math.ceil(cy + r + 2));
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const dx = x - cx, dy = y - cy;
      const a = ((Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1) * 12;
      const k0 = a | 0, f = a - k0;
      const rr = radii[k0] * (1 - f) + radii[(k0 + 1) % 12] * f;
      const k = 1 - smooth(rr - 1.2, rr + 1.2, Math.sqrt(dx * dx + dy * dy));
      const i = y * W + x;
      if (k * d > depth[i]) depth[i] = k * d;
    }
}

/**
 * El texto tallado y gastado: los píxeles (RGBA, CARVING_W × CARVING_H),
 * listos para una textura. `wear`: 0 recién tallado, ~0,4 viejo, 1 casi borrado.
 * `height`: el alto en píxeles. `sand`: con arena clara en los surcos.
 */
export function carvePixels(lines: string[], wear: number, height = CARVING_H, sand = false): Uint8ClampedArray<ArrayBuffer> {
  H = height;
  const seed = hashString(lines.join('\n'));
  const rand = rng(seed);
  const noise = valueNoise(seed);
  const noise2 = valueNoise(seed ^ 0x9e3779b9);
  const g = grain();
  const ox = Math.floor(rand() * TILE), oy = Math.floor(rand() * TILE);
  const M = TILE - 1;

  // 1. Las letras.
  const mask = letters(lines, rand);

  // 2. El trazo ondula y el borde se muerde.
  const wx = coarseField((x, y) => noise(x / 70, y / 70) + 0.5 * noise(x / 23, y / 23));
  const wy = coarseField((x, y) => noise2(x / 70, y / 70) + 0.5 * noise2(x / 23, y / 23));
  const warped = new Float32Array(W * H);
  const A = CARVING.warp / 0.75;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let sx = Math.round(x + (wx[i] - 0.75) * A), sy = Math.round(y + (wy[i] - 0.75) * A);
      sx = sx < 0 ? 0 : sx >= W ? W - 1 : sx;
      sy = sy < 0 ? 0 : sy >= H ? H - 1 : sy;
      warped[i] = mask[sy * W + sx];
    }
  const soft = blur(warped, 2);
  const depth = new Float32Array(W * H);
  const R = CARVING.rough * 0.6;
  for (let y = 0; y < H; y++) {
    const row = ((y + oy) & M) * TILE;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      depth[i] = smooth(0.42, 0.58, soft[i] + (g[row + ((x + ox) & M)] - 0.5) * R);
    }
  }

  // 3. Desconchados: pedazos que saltaron en el borde del surco.
  const chips = Math.round(CARVING.chips * lines.length * (0.6 + wear));
  for (let c = 0; c < chips; c++) {
    for (let k = 0; k < 400; k++) {
      const x = Math.floor(rand() * W), y = Math.floor(rand() * H);
      const v = soft[y * W + x];
      if (v > 0.25 && v < 0.6) {
        dent(depth, x, y, 4 + rand() * 10, 0.22 + rand() * 0.28, rand);
        break;
      }
    }
  }
  // Picaduras: hoyitos sueltos en toda la cara, que ensucian la lectura.
  const pits = Math.round(CARVING.pits * (0.5 + wear));
  for (let c = 0; c < pits; c++) dent(depth, rand() * W, rand() * H, 1.2 + rand() * rand() * 5, 0.15 + rand() * 0.3, rand);

  // 4. Grietas: una línea quebrada que cruza la cara, fina y honda.
  const cctx = canvas2d();
  cctx.strokeStyle = '#fff';
  cctx.lineCap = 'round';
  const cracks = Math.round(CARVING.cracks * (0.4 + wear * 1.5) * rand() + (rand() < wear ? 1 : 0));
  for (let k = 0; k < cracks; k++) {
    let x = rand() < 0.5 ? rand() * W * 0.2 : W * (0.8 + rand() * 0.2);
    let y = rand() * H;
    let ang = (x < W / 2 ? 0 : Math.PI) + (rand() - 0.5) * 1.2;
    let width = 1.5 + rand() * 2.5;
    const steps = 20 + Math.floor(rand() * 40);
    for (let s = 0; s < steps; s++) {
      const nx = x + Math.cos(ang) * (8 + rand() * 10), ny = y + Math.sin(ang) * (8 + rand() * 10);
      cctx.lineWidth = width;
      cctx.beginPath();
      cctx.moveTo(x, y);
      cctx.lineTo(nx, ny);
      cctx.stroke();
      x = nx;
      y = ny;
      ang += (rand() - 0.5) * 0.7;
      width = Math.max(0.6, width * (0.94 + rand() * 0.06));
      // A veces se abre en dos.
      if (rand() < 0.04) {
        cctx.lineWidth = width * 0.6;
        cctx.beginPath();
        cctx.moveTo(x, y);
        const ba = ang + (rand() < 0.5 ? 1 : -1) * (0.5 + rand() * 0.6);
        cctx.lineTo(x + Math.cos(ba) * 40, y + Math.sin(ba) * 40);
        cctx.stroke();
      }
    }
  }
  if (cracks > 0) {
    const cd = cctx.getImageData(0, 0, W, H).data;
    for (let i = 0; i < depth.length; i++) {
      const v = (cd[i * 4] / 255) * 0.8;
      if (v > depth[i]) depth[i] = v;
    }
  }

  // 5. El tiempo: zonas gastadas (manchas grandes), grano fino, y más en los bordes.
  const patches = coarseField((x, y) => noise2(x / 110 + 9, y / 110) * 0.7 + noise(x / 40 + 3, y / 40) * 0.3);
  const P = CARVING.patchiness;
  for (let y = 0; y < H; y++) {
    const row = ((y + ox) & M) * TILE;
    const ey = Math.abs(y / H - 0.5) * 2;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (depth[i] <= 0) continue;
      const edge = Math.max(Math.abs(x / W - 0.5) * 2, ey);
      const age = P * smooth(0.35, 0.75, patches[i] + edge * 0.25) + (1 - P) * g[row + ((x + oy) & M)];
      depth[i] *= Math.max(0, 1 - wear * (0.35 + 1.4 * age));
    }
  }

  // 6. Pintar: surco oscuro (más en lo hondo) y el filo de abajo iluminado.
  const deep = blur(depth, 1);
  const p = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const d = deep[i];
      if (sand) {
        // La arena llena el surco; la pared de arriba a la izquierda le hace sombra.
        if (d <= 0.003) continue;
        const wall = deep[Math.max(0, y - 3) * W + Math.max(0, x - 2)];
        const k = 1 - 0.8 * Math.max(0, d - wall);
        for (let c = 0; c < 3; c++) p[i * 4 + c] = SAND[c] * k;
        p[i * 4 + 3] = d * 0.95 * 255;
        continue;
      }
      // El filo: la pared de abajo a la derecha del surco recibe la luz.
      const up = deep[Math.max(0, y - 3) * W + Math.max(0, x - 2)];
      const lit = up > d ? (up - d) * 0.6 : 0;
      const dark = d * 0.95;
      const a = dark > lit ? dark : lit;
      if (a <= 0.003) continue;
      // Lo hondo, más oscuro.
      const sum = dark + lit;
      const shade = 1 - 0.35 * d;
      p[i * 4] = (28 * shade * dark + 235 * lit) / sum;
      p[i * 4 + 1] = (20 * shade * dark + 225 * lit) / sum;
      p[i * 4 + 2] = (14 * shade * dark + 205 * lit) / sum;
      p[i * 4 + 3] = a * 255;
    }
  return p;
}
