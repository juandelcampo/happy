// Otra montaña, de prueba (Juan, 2026-12-10): ?montana2. «A Mountain» de
// hirnlaich (CC BY 4.0), pasada a una grilla de alturas
// (tools/montana2-grid.mjs), de 1400 m de lado y estirada a 320 m de alto. Más
// abierta que la del juego: desde donde cae la piedra hay varias subidas. Va
// pelada, para probar cómo se empuja: la ladera tira en todos lados (según
// cuánto cae el suelo de costado), hay cuatro descansos con su columna, y el
// clima y la hora van por altura. Las partidas se guardan aparte.
//
// Y una tercera: ?montana3, «Red sand desert Canyon» de tbr27 (CC BY 4.0), con
// paredones y dos subidas suavizadas hasta la meseta alta
// (tools/montana3-grid.mjs). Lo demás, igual.
//
// Y una cuarta: ?montana4, «Rugged_terrain» de Kubocarte (CC BY 4.0), con una
// sola cima ancha que se ve de lejos, la pared de frente y subidas por los dos
// lados (tools/montana4-grid.mjs). La misma como viene el modelo, sin estirar ni
// alisar (montana4limpia), es la montaña del juego desde el 2026-12-11 (Juan).

import { CRATER_BURN, CRATER_DUST, ROCK, SAND, SAND_DARK } from './assetMountain.ts';
import { craterHeight, craterTint, setCraterSite } from './crater.ts';
import { desertNodes, dunesAt, plainAt } from './desert.ts';
import { type Place, ringAround } from './propPlaces.ts';
import { type Landing, type TerrainDef, fbm, smoothstep } from './terrain.ts';

const CELL = 2;

interface Spec {
  name: 'montana2' | 'montana3' | 'montana4' | 'montana4limpia';
  /** Nodos de la grilla del modelo, por lado. */
  nodes: number;
  /** Metros que son 65535 en la grilla. */
  height: number;
  /** El modelo tal cual, en este medio lado (m): sin desierto encima, ni lugares aplanados, ni columnas. */
  bare?: number;
  /** En cuántos metros baja el borde del modelo al desierto. */
  edge: number;
  /** Cuánto relieve suave se le suma (1 = ±1,1 m). */
  relief: number;
  start: { x: number; z: number };
  /** Cuánto aire hay en la salida (1 = el de siempre): menos, se ve la cima. */
  startAir?: number;
  /** Hasta dónde dura ese aire, y dónde ya es el de siempre (m desde la salida). */
  startOpen?: [number, number];
  /** La bruma baja de la salida (terrain.ts: lowMistAt). */
  startMist?: { density: number; height: number };
  /** Para dónde se mira al arrancar (si no, al primer rellano). */
  startYaw?: number;
  /** Dónde cae el jugador en la llegada. */
  arrivalSpawn?: { x: number; z: number };
  signMist?: [number, number];
  /** Un lugar bajo donde se junta la bruma: adentro de r[0] m, entera; a r[1], nada. `start`: a cuántos m empieza a tapar. */
  mistBank?: { x: number; z: number; r: [number, number]; density: number; height: number; start: number };
  /** Sin rellanos (terrain.ts). */
  saveAnywhere?: boolean;
  summitLight?: boolean;
  summitLightAt?: { x: number; z: number; y: number };
  viewFar?: number;
  /** El círculo de columnas donde cae la piedra: hacia dónde va su hueco (yaw). */
  ring?: number;
  arrivalYaw?: number;
  dawnByStone?: boolean;
  /** Desde qué parte del alto llueve y nieva. */
  weather?: { rain: number; snow: number };
  timeKeys?: [number, number][];
  /** De dónde cantan las chicharras (terrain.ts). */
  cicadas?: { x: number; z: number }[];
  /** Pasos abiertos en el terreno: por dónde van y a qué altura (m) queda el piso. Solo bajan. */
  cuts?: { half: number; bank: number; path: { x: number; z: number; y: number }[] }[];
  /** Cosas puestas en lugares elegidos (x, z del mundo). */
  things?: Place[];
  summit: { x: number; z: number };
  /** Los descansos, en la subida más fácil; por las otras no se pasa por todos. */
  stops: { name: string; x: number; z: number }[];
}

const SECOND: Spec = {
  name: 'montana2',
  nodes: 701,
  height: 320,
  edge: 150,
  relief: 1,
  start: { x: -540, z: 316 },
  summit: { x: 24, z: -12 },
  stops: [
    { name: 'Rellano 1', x: -505.2, z: 43.1 },
    { name: 'Rellano 2', x: -498.6, z: -77.1 },
    { name: 'Rellano 3', x: -249.2, z: -33.6 },
    { name: 'Rellano 4', x: -157.6, z: -1.5 },
  ],
};

const THIRD: Spec = {
  name: 'montana3',
  nodes: 701,
  height: 280,
  edge: 40,
  relief: 0.5,
  start: { x: -85, z: -662 },
  summit: { x: -272, z: -151 },
  // Por el cañón; el filo, que es más corto y más empinado, no tiene.
  stops: [
    { name: 'Rellano 1', x: -30.3, z: -394.8 },
    { name: 'Rellano 2', x: -83.8, z: -186.4 },
    { name: 'Rellano 3', x: -135.6, z: -101.9 },
  ],
};

const FOURTH: Spec = {
  name: 'montana4',
  nodes: 1001,
  height: 330,
  edge: 40,
  // Ya trae su detalle.
  relief: 0,
  // Desde acá se ve la cima, a 680 m; la tormenta de arena la tapa enseguida.
  start: { x: -580, z: 386 },
  startAir: 0.15,
  summit: { x: -18, z: 8 },
  // Por la derecha, la más tendida; por la izquierda y de frente no hay.
  stops: [
    { name: 'Rellano 1', x: -297.8, z: 429.9 },
    { name: 'Rellano 2', x: 76.7, z: 520.4 },
    { name: 'Rellano 3', x: 214, z: 184.3 },
    { name: 'Rellano 4', x: 154, z: -76.8 },
  ],
};

/** La cuarta, como viene el modelo, con las puntas gastadas. Los lugares, donde la piedra se queda quieta sola. */
const FOURTH_BARE: Spec = {
  ...FOURTH,
  name: 'montana4limpia',
  height: 274.1,
  bare: 700,
  // La salida que eligió Juan (2026-12-11, la tercera), mirando a −82°: un llano
  // entre lomas, al pie de la montaña, con la cima a 750 m y el sol saliendo
  // detrás (scene.ts: dawnAz).
  start: { x: -709.2, z: 303.8 },
  startYaw: (-82 * Math.PI) / 180,
  // La llegada: a unos 45 m de las ruinas, en una loma de 10 m, de noche, sin saber qué
  // hacer y mirando al desierto desde arriba, con las ruinas y la montaña a la
  // espalda; la piedra cae en el medio, viniendo de la montaña, y recién
  // entonces amanece.
  arrivalSpawn: { x: -756.2, z: 303.8 },
  arrivalYaw: (98 * Math.PI) / 180,
  ring: (-82 * Math.PI) / 180,
  dawnByStone: true,
  // Alrededor de la salida: una cerca, dos más lejos.
  // Yendo a la montaña se quedan atrás.
  cicadas: [{ x: -748, z: 362 }, { x: -800, z: 220 }, { x: -690, z: 440 }],
  // La entrada al callejón sin salida (Juan, 2026-12-11): era un lomo de 5 m que
  // adentro caía a pique; queda uno de 1,5 m, para entrar y salir con la piedra.
  cuts: [{ half: 3, bank: 6, path: [{ x: -524, z: 399, y: 0.2 }, { x: -526.5, z: 407, y: 1 }, { x: -528, z: 413, y: 1.5 }, { x: -528, z: 421, y: 0.5 }, { x: -527, z: 427, y: 0 }] }],
  // Al fondo del callejón (Juan): alguien que llegó hasta ahí, sentado contra la
  // pared, hacia la entrada, la cara en las rodillas.
  things: [
    { key: 'skeleton', at: { x: -466.75, z: 447.25 }, size: 1.05, worldYaw: (123 * Math.PI) / 180, sink: 0.02, dirt: 0.5, block: 0.5 },
  ],
  viewFar: 1800,
  startAir: 0.1,
  startOpen: [120, 330],
  startMist: { density: 0.005, height: 30 },
  signMist: [130, 35],
  // En el callejón: al que está sentado al fondo no se lo ve hasta estar cerca (Juan).
  mistBank: { x: -488, z: 441, r: [27, 44], density: 0.16, height: 9, start: 5 },
  saveAnywhere: true,
  summitLight: true,
  // En el pico que eligió Juan (2026-12-11), no sobre el cartel.
  summitLightAt: { x: -101.4, z: 170.1, y: 250.5 },
  summit: { x: -11, z: 15 },
  // Por el hombro de la montaña, que sube casi sin bajadas. No son rellanos del
  // juego (saveAnywhere): para la ruta, el clima y saltar en desarrollo.
  stops: [
    { name: 'Rellano 1', x: -299.2, z: 584.9 },
    { name: 'Rellano 2', x: 156.4, z: 444.1 },
    { name: 'Rellano 3', x: 151.9, z: 314.8 },
    { name: 'Rellano 4', x: 157.2, z: 30.1 },
  ],
  // El hombro va largo a unos 90 m: con las de siempre, llovía a los 300 m.
  weather: { rain: 0.38, snow: 0.68 },
  // Al principio manda la piedra (ascent.ts: dawnByStone); después, la altura.
  timeKeys: [[0, 0], [0.12, 0.11], [0.31, 0.2], [0.38, 0.42], [0.55, 0.5], [0.69, 0.9], [0.87, 0.94], [0.99, 1]],
};

export const montana2Terrain = (grid?: Uint16Array): Promise<TerrainDef> => gridTerrain(SECOND, grid);
export const montana3Terrain = (grid?: Uint16Array): Promise<TerrainDef> => gridTerrain(THIRD, grid);
export const montana4Terrain = (grid?: Uint16Array): Promise<TerrainDef> => gridTerrain(FOURTH, grid);
export const montana4BareTerrain = (grid?: Uint16Array): Promise<TerrainDef> => gridTerrain(FOURTH_BARE, grid);

/** Cuánto pesa cada una de las cuatro alturas (la curva de Catmull-Rom) a `t` de la segunda. */
function curve(j: number, t: number): number {
  if (j === 0) return 0.5 * t * (t * (2 - t) - 1);
  if (j === 1) return 0.5 * (t * t * (3 * t - 5) + 2);
  if (j === 2) return 0.5 * t * (t * (4 - 3 * t) + 1);
  return 0.5 * t * t * (t - 1);
}

/** `grid`: las alturas, si ya se leyeron (las herramientas, sin navegador). */
async function gridTerrain(spec: Spec, grid?: Uint16Array): Promise<TerrainDef> {
  const { start: START, summit: SUMMIT, stops: STOPS, nodes: M } = spec;
  // Medio lado del modelo, y de la nuestra: el modelo y un borde de desierto.
  const HALF = ((M - 1) * CELL) / 2, EXT = HALF + 60, N = (2 * EXT) / CELL + 1;
  if (!grid) {
    const r = await fetch(`${import.meta.env.BASE_URL}prueba/${spec.name}.bin`);
    if (!r.ok) throw new Error(`${spec.name}.bin: ${r.status}`);
    grid = new Uint16Array(await r.arrayBuffer());
  }
  const H = new Float32Array(N * N);
  const off = (EXT - HALF) / CELL;
  for (let iz = 0; iz < N; iz++)
    for (let ix = 0; ix < N; ix++) {
      const x = ix * CELL - EXT, z = iz * CELL - EXT, mx = ix - off, mz = iz - off;
      let h = 0;
      if (mx >= 0 && mz >= 0 && mx < M && mz < M) {
        // El modelo es un cuadrado recortado: en el borde baja al desierto.
        const edge = Math.min(mx, mz, M - 1 - mx, M - 1 - mz) * CELL;
        h = (grid[mz * M + mx] / 65535) * spec.height * (edge - 15 > spec.edge ? 1 : smoothstep(0, spec.edge, edge + 30 * (fbm(x / 90, z / 90, 2) - 0.5)));
      }
      // Trae planos lisos (los triángulos grandes del modelo): un relieve suave.
      const up = smoothstep(8, 30, h);
      // (El ruido, solo donde suma algo: es lo más caro de armar la montaña.)
      if (up * spec.relief > 0) h += up * spec.relief * ((fbm(x / 26 + 9, z / 26 - 4, 3) - 0.5) * 2.2 + (fbm(x / 9 - 2, z / 9 + 6, 2) - 0.5) * 0.5);
      const sand = spec.bare ? smoothstep(0, 60, Math.max(Math.abs(x), Math.abs(z)) - spec.bare) : 1;
      H[iz * N + ix] = sand <= 0 ? h : h + sand * (plainAt(x, z) * (1 - up) + dunesAt(x, z) * (1 - smoothstep(3, 14, h)));
    }
  const desert = desertNodes(-EXT, -EXT, CELL);
  const node = (ix: number, iz: number) => (ix >= 0 && iz >= 0 && ix < N && iz < N ? H[iz * N + ix] : desert(ix, iz));
  const gridAt = (x: number, z: number): number => {
    const fx = (x + EXT) / CELL, fz = (z + EXT) / CELL;
    const ix = Math.floor(fx), iz = Math.floor(fz), ax = fx - ix, az = fz - iz;
    if (!Number.isFinite(x + z)) return NaN;
    if (ax === 0 && az === 0) return node(ix, iz);
    if (spec.bare && ix > 0 && iz > 0 && ix < N - 2 && iz < N - 2) {
      // Curva entre alturas (Catmull-Rom), sin el canto de unirlas con rectas.
      let y = 0;
      for (let j = 0; j < 4; j++) {
        const k = (iz + j - 1) * N + ix, p = H[k - 1], a = H[k], b = H[k + 1], q = H[k + 2];
        y += curve(j, az) * (a + 0.5 * ax * (b - p + ax * (2 * p - 5 * a + 4 * b - q + ax * (3 * (a - b) + q - p))));
      }
      return y;
    }
    return (node(ix, iz) * (1 - ax) + node(ix + 1, iz) * ax) * (1 - az) + (node(ix, iz + 1) * (1 - ax) + node(ix + 1, iz + 1) * ax) * az;
  };
  const pad = (px: number, pz: number, r: number, blend: number, y = gridAt(px, pz)) => {
    const c = Math.ceil((r + blend) / CELL);
    const cx = Math.round((px + EXT) / CELL), cz = Math.round((pz + EXT) / CELL);
    for (let iz = cz - c; iz <= cz + c; iz++)
      for (let ix = cx - c; ix <= cx + c; ix++) {
        const k = 1 - smoothstep(r, r + blend, Math.hypot(ix * CELL - EXT - px, iz * CELL - EXT - pz));
        if (k > 0) H[iz * N + ix] += (y - H[iz * N + ix]) * k;
      }
  };
  if (!spec.bare) {
    pad(START.x, START.z, 5, 6);
    for (const l of STOPS) pad(l.x, l.z, 5, 14);
  }
  for (const c of spec.cuts ?? []) {
    const R = c.half + c.bank, xs = c.path.map((p) => p.x), zs = c.path.map((p) => p.z);
    const i0 = (v: number[]) => Math.floor((Math.min(...v) - R + EXT) / CELL), i1 = (v: number[]) => Math.ceil((Math.max(...v) + R + EXT) / CELL);
    for (let iz = i0(zs); iz <= i1(zs); iz++)
      for (let ix = i0(xs); ix <= i1(xs); ix++) {
        const x = ix * CELL - EXT, z = iz * CELL - EXT;
        // Lo más cerca del paso, y la altura del piso ahí.
        let best = Infinity, y = 0;
        for (let i = 1; i < c.path.length; i++) {
          const a = c.path[i - 1], b = c.path[i], dx = b.x - a.x, dz = b.z - a.z;
          const k = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
          const d = Math.hypot(x - a.x - dx * k, z - a.z - dz * k);
          if (d < best) [best, y] = [d, a.y + (b.y - a.y) * k];
        }
        const n = iz * N + ix;
        if (H[n] > y) H[n] += (y - H[n]) * (1 - smoothstep(c.half, R, best));
      }
  }
  // La cima, a la altura de lo más alto que tiene al lado: nada la tapa de abajo.
  let peak = gridAt(SUMMIT.x, SUMMIT.z);
  for (let a = 0; a < 24; a++) for (const d of [5, 10, 15, 19]) peak = Math.max(peak, gridAt(SUMMIT.x + Math.cos(a / 3.82) * d, SUMMIT.z + Math.sin(a / 3.82) * d));
  if (!spec.bare) pad(SUMMIT.x, SUMMIT.z, 9, 10, peak);
  const towards = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.atan2(-(b.x - a.x), -(b.z - a.z));
  const path = [START, ...STOPS, SUMMIT];
  const landings: Landing[] = STOPS.map((l, i) => ({ ...l, yaw: towards(l, path[i + 2]) }));
  // De dónde viene la piedra: del lado de la subida; con el amanecer, de la cima.
  const sky = spec.dawnByStone ? SUMMIT : STOPS[0];
  const ul = Math.hypot(START.x - sky.x, START.z - sky.z) || 1;
  setCraterSite({ x: START.x, z: START.z, ux: (START.x - sky.x) / ul, uz: (START.z - sky.z) / ul, ...(spec.ring !== undefined && { ground: gridAt }) });
  const heightAt = (x: number, z: number) => gridAt(x, z) + craterHeight(x, z);

  const summitY = heightAt(SUMMIT.x, SUMMIT.z), startY = gridAt(START.x, START.z);
  // El clima, por altura, en las proporciones de la del juego.
  const rainFrom = summitY * (spec.weather?.rain ?? 0.2), snowFrom = summitY * (spec.weather?.snow ?? 0.56);
  // Adentro de la nube, justo antes de la nieve.
  const cloudFrom = spec.weather ? Math.min(rainFrom / 0.55, snowFrom - 32) : rainFrom / 0.55;
  // Una columna por descanso, a un costado: con la niebla, para ubicarse.
  const places: Place[] = (spec.bare ? [] : STOPS).map((l, i) => {
    const yaw = landings[i].yaw, size = 14 + 3 * (i % 2);
    return {
      key: 'columns', at: { x: l.x + Math.cos(yaw) * 11, z: l.z - Math.sin(yaw) * 11 }, size, byHeight: true, part: 0, sink: 0.04 * size,
      worldYaw: i * 1.7, scale3: [0.8, 1, 0.8], color: 0xe2d4bc, bright: 5.5, dirt: 0.35, block: 0.1 * size,
    };
  });
  if (spec.ring !== undefined) {
    // Como en la montaña del juego (assetMountain.ts), con la invocación tallada.
    // Su centro no es el punto de la piedra: está a 2,2 m (visto a −60°). Acá, justo en el medio.
    const c = Math.cos(spec.ring + Math.PI / 3), sn = Math.sin(spec.ring + Math.PI / 3);
    const ring = ringAround(START.x - (0.8 * c - 2.1 * sn), START.z - (-0.8 * sn - 2.1 * c), spec.ring);
    for (const p of ring) if (p.size < 4 && !p.tilt && p.block === 0.9) p.size = 9.4;
    [2, 3, 4, 5, 6, 7, 8, 0].forEach((k, i) => {
      ring[k].carve = { phrase: `call${i + 1}`, from: { x: START.x, z: START.z } };
    });
    // Las acostadas, apoyadas a lo largo de la ladera (si no, una punta en el aire).
    for (const p of ring) {
      if (!p.tilt || p.tilt[0] < 1) continue;
      const at = p.at as { x: number; z: number }, th = (p.worldYaw ?? 0) + Math.PI;
      const a = heightAt(at.x, at.z), b = heightAt(at.x + Math.sin(th) * p.size, at.z + Math.cos(th) * p.size);
      p.tilt = [p.tilt[0] - Math.atan2(b - a, p.size), p.tilt[1]];
      p.sink = (p.sink ?? 0) + Math.max(0, a - b);
      // Sobre lo que más se levanta en el medio: el lomo es curvo, y la más
      // larga quedaba enterrada, con su verso adentro.
      let bump = 0;
      p.blocks = [];
      for (let d = 0; d <= p.size; d += 0.9) {
        const x = at.x + Math.sin(th) * d, z = at.z + Math.cos(th) * d;
        bump = Math.max(bump, heightAt(x, z) - (a + ((b - a) * d) / p.size));
        // Y se choca con toda ella, no solo con la punta.
        p.blocks.push({ x, z, r: 0.65 });
      }
      p.y = a + bump;
      p.block = 0;
    }
    // El pedazo suelto de la columna rota, el único sin inscripción, no va (Juan).
    places.push(...ring.filter((p) => p.carve));
  }
  for (const p of spec.things ?? []) {
    const at = p.at as { x: number; z: number };
    places.push(p.y === undefined ? p : { ...p, y: p.y + heightAt(at.x, at.z) });
  }
  const toFirst = Math.hypot(STOPS[0].x - START.x, STOPS[0].z - START.z);

  return {
    name: spec.name,
    bounds: { xMin: -EXT, xMax: EXT, zMin: -EXT, zMax: EXT },
    endless: true,
    fineMesh: !!spec.bare,
    heightAt,
    surfaceAt(x, z) {
      const gx = (heightAt(x + 1, z) - heightAt(x - 1, z)) / 2, gz = (heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
      return Math.hypot(gx, gz) > Math.tan((38 * Math.PI) / 180) ? 'rock' : 'dirt';
    },
    colorAt(x, z, slopeDeg, out) {
      const n = fbm(x / 23 + 5, z / 23 - 2, 3), steep = smoothstep(24, 40, slopeDeg);
      const ct = craterTint(x, z);
      for (let j = 0; j < 3; j++) {
        const sand = SAND[j] + (SAND_DARK[j] - SAND[j]) * smoothstep(0.35, 0.7, n);
        out[j] = sand + (ROCK[j] - sand) * steep;
        if (ct.dust > 0) out[j] += (CRATER_DUST[j] - out[j]) * ct.dust * 0.55;
        if (ct.burn > 0) out[j] += (CRATER_BURN[j] - out[j]) * ct.burn * 0.8;
      }
    },
    // La ladera tira en toda la montaña; cerca de la cima, un poco menos.
    sideHillAt: (x, z) => 1 - 0.3 * (1 - smoothstep(40, 140, Math.hypot(x - SUMMIT.x, z - SUMMIT.z))),
    snowAt: (x, z, slopeDeg) => smoothstep(summitY * 0.85, summitY * 0.97, heightAt(x, z)) * (1 - smoothstep(35, 50, slopeDeg)),
    clouds: { bottom: cloudFrom, top: Math.max(cloudFrom + 20, snowFrom - 12) },
    cloudSea: false,
    weatherTune(h, w, x, z) {
      const low = 1 - smoothstep(rainFrom * 0.75, rainFrom * 1.05, h);
      const d = Number.isFinite(x) ? Math.hypot(x - START.x, z - START.z) : 0;
      const storm = low * smoothstep(0.3 * toFirst, 0.7 * toFirst, d);
      w.wind = Math.max(w.wind, 0.52 * low, 0.85 * storm);
      w.dust = Math.max(w.dust, 0.9 * low) + 0.5 * storm;
      w.sand = Math.max(w.sand, 1 - smoothstep(rainFrom * 0.6, rainFrom, h));
      w.sandstorm = storm;
      const toSnow = smoothstep(snowFrom - 25, snowFrom, h);
      w.rain = Math.max(w.rain * (1 - toSnow), 0.6 * smoothstep(rainFrom, rainFrom + 30, h) * (1 - toSnow));
      w.snow = Math.max(w.snow, 0.5 * toSnow);
    },
    airAt: (x, z) => 1 - (1 - (spec.startAir ?? 1)) * (1 - smoothstep(spec.startOpen?.[0] ?? 60, spec.startOpen?.[1] ?? 190, Math.hypot(x - START.x, z - START.z))),
    ...(spec.startMist && {
      lowMistAt: (x: number, z: number) => {
        const density = spec.startMist!.density * (1 - smoothstep(200, 520, Math.hypot(x - START.x, z - START.z))), height = spec.startMist!.height;
        const b = spec.mistBank;
        const d = b ? Math.hypot(x - b.x, z - b.z) : Infinity;
        if (!b || !(d < b.r[1])) return { density, height };
        // (Solo en lo bajo: arriba de las paredes, la de siempre.)
        const k = (1 - smoothstep(b.r[0], b.r[1], d)) * (1 - smoothstep(5, 12, heightAt(x, z)));
        return { density: density + (b.density - density) * k, height: height + (b.height - height) * k, bank: { start: b.start, k } };
      },
    }),
    signMist: spec.signMist,
    saveAnywhere: spec.saveAnywhere,
    cicadas: spec.cicadas,
    summitLight: spec.summitLight,
    summitLightAt: spec.summitLightAt,
    viewFar: spec.viewFar,
    arrivalSpawn: spec.arrivalSpawn,
    places,
    aerobicScale: 0.6,
    restSlow: 1.5,
    rockGlow: 1,
    rockGlowInner: true,
    noClimb: true,
    rainGrey: 0.65,
    stormDark: 1,
    obstacles: [],
    pebblesIn: () => [],
    start: { x: START.x, z: START.z, yaw: spec.startYaw ?? towards(START, STOPS[0]) },
    dawnByStone: spec.dawnByStone,
    arrivalYaw: spec.arrivalYaw,
    faceStart: spec.startYaw !== undefined,
    landings,
    route: path.map((p) => ({ x: p.x, z: p.z })),
    // (`h`, desde la salida; en la pelada, la salida ya está alta.)
    progressAt: (h) => Math.min(1, Math.max(0, (h + (spec.bare ? startY : 0)) / summitY)),
    timeKeys: spec.timeKeys ?? [[0, 0.3], [0.2, 0.42], [0.4, 0.5], [0.56, 0.9], [0.8, 0.94], [0.93, 1]],
    fixedTime: null,
    summit: { x: SUMMIT.x, z: SUMMIT.z, y: summitY, r: 10, entry: STOPS[STOPS.length - 1] },
    reachable: () => true,
  };
}
