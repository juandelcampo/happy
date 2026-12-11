// La montaña anterior (la del juego del 2026-12-07 al 2026-12-11; hoy, ?prueba): la
// de un asset (snow_mountain, de AbsoluteWitchCreations, CC BY 4.0). La forma
// se pasa a una grilla de alturas cada 2 m; encima va lo del juego (el
// cuerpo, la arena y la roca del suelo, la niebla, el cielo, la hora). El
// camino ya viene en el asset: acá van la caída, los rellanos, la cima, el
// clima por altura y las columnas. (Internamente se sigue llamando 'prueba':
// con ese nombre están guardados los valores del panel y las partidas.)
// Las de antes, legacy: ?legacy (mountain.ts) y ?rampa (course.ts).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { type Landing, type TerrainDef, fbm, smoothstep } from './terrain.ts';
import { type Place, ringAround } from './propPlaces.ts';
import { craterHeight, craterTint, setCraterSite } from './crater.ts';
import { moundHeight, setMounds } from './mounds.ts';
import { ROCK_MOUNDS, ROCK_PLACES } from './rockPlaces.gen.ts';
import { desertNodes, dunesAt, plainAt } from './desert.ts';

/** Alto (m): el de la nuestra; con ?alto=1.3, estirada para arriba (×1,3: las laderas, más empinadas). */
const TALL = Math.min(2.5, Math.max(0.5, Number(new URLSearchParams(location.search).get('alto')) || 1));
/** Con ?grande=1.3, toda más grande (alto y ancho por igual): misma pendiente, el camino más largo. */
const BIG = Math.min(2, Math.max(0.5, Number(new URLSearchParams(location.search).get('grande')) || 1));
const HEIGHT = 320 * BIG;
const CELL = 2;
const EXT = Math.ceil(640 * BIG);
const N = Math.round((2 * EXT) / CELL) + 1;

/** La arena del llano y la roca de lo empinado (sRGB → lineal). */
const lin = (c: number[]) => c.map((v) => v ** 2.2) as [number, number, number];
export const SAND = lin([0.8, 0.63, 0.44]);
export const SAND_DARK = lin([0.66, 0.49, 0.33]);
export const ROCK = lin([0.6, 0.44, 0.32]);
/** El cráter: los rayos de polvo claro y la tierra quemada (los de la montaña, a lineal como el resto). */
export const CRATER_DUST = lin([0.86, 0.77, 0.6]);
export const CRATER_BURN = lin([0.2, 0.16, 0.13]);

/** La onda de la prueba (Juan, 2026-12-07): el aire, el sol y la luz. */
export const PRUEBA_LOOK = {
  renderScale: 0.75,
  fpsCap: 60,
  engrave: 0, engraveLines: 0, engravePitch: 1.5, engraveDark: 0.6,
  // Anaranjado, con las sombras del mismo tono (no azules).
  gradeHue: 32, gradeAmount: 0.83, gradeCold: 0,
  dore: 0, doreContrast: 1, doreLift: 0.8, doreCool: 0, doreMid: 1, doreFill: 0.75,
  doreCliff: 0.85, doreCliffTex: 3, doreCliffScale: 30, doreCliffBump: 2.5,
  // Que no se note la trama del suelo.
  groundGrain: 0.55, groundMix: 1,
  terrainRound: 2,
  hazeK: 1.5, hazeLow: 0.06, hazeLowH: 80, hazeSun: 1.5, hazeMass: 0.4, hazeMassDark: 0.05, hazeSand: 1, sandDiffuse: 1,
  airNight: 1, airDawn: 0.72, sunSize: 4.2, sunGlare: 3, glareDim: 0,
  skyWhite: 0, skyClouds: 0, skyVeil: 0.44,
  windRock: 4600, heatAerobic: 0.41,
  // El empuje y el cuerpo (Juan, 2026-12-07).
  handForce: 15200, handForceHard: 10300, handMaxSpeed: 0.9, handEccentric: 1.25,
  creep: 0.8, creepRoll: 2.05, escapeSpeed: 1.45,
  aerobic: 0.48, exhaustedUntil: 0.32, fatigueWeakness: 0.57, fatigueTremor: 1.5, heartMax: 184,
  footSlipLoss: 0.93, runFatigue: 1 / 120,
};

export async function assetTerrain(): Promise<TerrainDef> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}prueba/snowMountain.glb`);
  const root = gltf.scene;
  // A la escala de la nuestra, centrada, con el pie en 0.
  const box = new THREE.Box3().setFromObject(root);
  const k = HEIGHT / (box.max.y - box.min.y);
  root.scale.set(k, k * TALL, k);
  root.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(root);
  root.position.set(-(b2.min.x + b2.max.x) / 2, -b2.min.y, -(b2.min.z + b2.max.z) / 2);
  root.updateMatrixWorld(true);

  // La grilla: lo más alto de la malla en cada punto (cada triángulo, rasterizado en x/z).
  const H = new Float32Array(N * N).fill(-Infinity);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.attributes.position;
    const idx = mesh.geometry.index;
    const tris = idx ? idx.count / 3 : pos.count / 3;
    const v = (i: number, out: THREE.Vector3) => out.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    for (let t = 0; t < tris; t++) {
      v(t * 3, a);
      v(t * 3 + 1, b);
      v(t * 3 + 2, c);
      const x0 = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) + EXT) / CELL)), x1 = Math.min(N - 1, Math.floor((Math.max(a.x, b.x, c.x) + EXT) / CELL));
      const z0 = Math.max(0, Math.ceil((Math.min(a.z, b.z, c.z) + EXT) / CELL)), z1 = Math.min(N - 1, Math.floor((Math.max(a.z, b.z, c.z) + EXT) / CELL));
      const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (Math.abs(det) < 1e-9) continue;
      for (let iz = z0; iz <= z1; iz++)
        for (let ix = x0; ix <= x1; ix++) {
          const px = ix * CELL - EXT, pz = iz * CELL - EXT;
          const l1 = ((b.z - c.z) * (px - c.x) + (c.x - b.x) * (pz - c.z)) / det;
          const l2 = ((c.z - a.z) * (px - c.x) + (a.x - c.x) * (pz - c.z)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * a.y + l2 * b.y + l3 * c.y;
          const i = iz * N + ix;
          if (y > H[i]) H[i] = y;
        }
    }
  });
  // Afuera de la malla, el llano con dunas bajas; la malla se funde en él.
  for (let iz = 0; iz < N; iz++)
    for (let ix = 0; ix < N; ix++) {
      const i = iz * N + ix;
      const x = ix * CELL - EXT, z = iz * CELL - EXT;
      const plain = plainAt(x, z);
      H[i] = H[i] === -Infinity ? plain : Math.max(H[i], plain);
    }
  // Lo que no es la montaña (el piso del asset, a 1-3 m): dunas redondeadas.
  // Se apagan al subir por el pie (de 3 a 14 m), así la montaña queda igual.
  for (let iz = 0; iz < N; iz++)
    for (let ix = 0; ix < N; ix++) {
      const i = iz * N + ix;
      const x = ix * CELL - EXT, z = iz * CELL - EXT;
      const w = 1 - smoothstep(3, 14, H[i]);
      if (w <= 0) continue;
      H[i] += w * dunesAt(x, z);
    }
  // Afuera de la grilla, el mismo desierto, sin fin: en los puntos de la
  // misma grilla seguida para afuera (empalma justo en el borde).
  const desert = desertNodes(-EXT, -EXT, CELL);
  const node = (ix: number, iz: number) => (ix >= 0 && iz >= 0 && ix < N && iz < N ? H[iz * N + ix] : desert(ix, iz));

  const gridAt = (x: number, z: number): number => {
    const fx = (x + EXT) / CELL, fz = (z + EXT) / CELL;
    const ix = Math.floor(fx), iz = Math.floor(fz), ax = fx - ix, az = fz - iz, i = iz * N + ix;
    if (!(ix >= 0 && iz >= 0 && ix < N - 1 && iz < N - 1)) {
      if (!Number.isFinite(x + z)) return NaN;
      if (ax === 0 && az === 0) return node(ix, iz);
      return (node(ix, iz) * (1 - ax) + node(ix + 1, iz) * ax) * (1 - az) + (node(ix, iz + 1) * (1 - ax) + node(ix + 1, iz + 1) * ax) * az;
    }
    return (H[i] * (1 - ax) + H[i + 1] * ax) * (1 - az) + (H[i + N] * (1 - ax) + H[i + N + 1] * ax) * az;
  };
  // Escalones de roca en la subida al rellano 3 (Juan, 2026-12-10), donde la
  // piedra se traba y hay que sacarla con vaivén (push.ts, updateSway). En lo
  // parejo, donde no se va de lado. `yaw`: hacia dónde se sube; `h`: el alto.
  const STEPS = [
    { x: -249.9, z: 196.8, yaw: -6, h: 0.8, dip: 0.2 },
    { x: -249.2, z: 99.8, yaw: -27, h: 0.88, dip: 0.22 },
    { x: -237.9, z: 78.6, yaw: -26, h: 0.9, dip: 0.24 },
  ].map((o) => ({ ...o, x: o.x * BIG, z: o.z * BIG, ux: -Math.sin((o.yaw * Math.PI) / 180), uz: -Math.cos((o.yaw * Math.PI) / 180) }));
  /** Adelante (+) o atrás del borde, y de costado, en m; el borde no es recto. */
  const stepAt = (o: (typeof STEPS)[number], x: number, z: number): [number, number] => {
    const dx = x - o.x, dz = z - o.z, lat = dz * o.ux - dx * o.uz;
    return [dx * o.ux + dz * o.uz + 0.35 * Math.sin(lat * 0.55 + o.x) - 0.02 * lat * lat, lat];
  };
  const stepHeight = (x: number, z: number): number => {
    let y = 0;
    for (const o of STEPS) {
      if (Math.abs(x - o.x) > 16 || Math.abs(z - o.z) > 16) continue;
      const [d, lat] = stepAt(o, x, z);
      const wide = 1 - smoothstep(5, 9, Math.abs(lat));
      if (wide <= 0) continue;
      // El hueco al pie, el borde y, atrás, la ladera que lo alcanza.
      const hollow = -o.dip * smoothstep(-2.6, -1.2, d) * (1 - smoothstep(-0.7, 0.1, d));
      y += wide * (hollow + o.h * smoothstep(-0.6, 0.6, d) * (1 - smoothstep(1.2, 8, d)));
    }
    return y;
  };
  // Una duna baja y larga, en S, entre la llegada y el rellano 1 (Juan,
  // 2026-12-10: el terreno, protagonista): yendo derecho se va por su flanco, y
  // el suelo cae para un lado, después para el otro y otra vez para el
  // primero, cada vez más. Por la cresta o por el pie es más largo y más llano.
  const DUNE = { x: -423.2 * BIG, z: -201.8 * BIG, tx: -422.4 * BIG, tz: -58.6 * BIG, from: 18, to: 104, h: 1.7, w: 7, swing: 8 };
  /** A lo largo del tramo (m desde la llegada) y de costado. */
  const duneAt = (x: number, z: number): [number, number] => {
    const l = Math.hypot(DUNE.tx - DUNE.x, DUNE.tz - DUNE.z), ux = (DUNE.tx - DUNE.x) / l, uz = (DUNE.tz - DUNE.z) / l;
    const dx = x - DUNE.x, dz = z - DUNE.z;
    return [(dx * ux + dz * uz) / BIG, (dz * ux - dx * uz) / BIG];
  };
  const duneHeight = (x: number, z: number): number => {
    const [d, lat] = duneAt(x, z);
    if (d <= DUNE.from || d >= DUNE.to || Math.abs(lat) > 45) return 0;
    const u = (d - DUNE.from) / (DUNE.to - DUNE.from);
    const crest = DUNE.swing * Math.cos(u * 2.6 * Math.PI) + 1.2 * Math.sin(d * 0.21);
    const grow = smoothstep(0, 0.2, u) * (1 - smoothstep(0.62, 1, u)) * (0.75 + 0.25 * smoothstep(0.2, 0.7, u));
    return BIG * DUNE.h * grow * Math.exp(-((lat - crest) ** 2) / (2 * DUNE.w ** 2));
  };
  let heightAt = gridAt;
  const slopeAt = (x: number, z: number): number => {
    const gx = (heightAt(x + 1, z) - heightAt(x - 1, z)) / 2, gz = (heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
    return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
  };

  // El recorrido (Juan, 2026-12-07): donde cae la piedra, los rellanos y la cima.
  const START = { x: -423.2 * BIG, z: -201.8 * BIG };
  const STOPS = [
    { name: 'Rellano 1', x: -422.4, z: -58.6 },
    { name: 'Rellano 2', x: -339.7, z: 219.4 },
    { name: 'Rellano 3', x: -221.7, z: 36.3 },
    { name: 'Rellano 4', x: -157.1, z: -203.7 },
    { name: 'Rellano 5', x: 11.4, z: 163.1 },
  ];
  const SUMMIT = { x: 63.9 * BIG, z: -122.2 * BIG };
  // La silla (con el vino y el equipo de la música), pasando la cuarta
  // columna, cerca del rellano 4: el lugar es de Juan (2026-12-09). `look`:
  // hacia dónde mira, en grados, como en F8 (0 = −Z, 90 = −X).
  const SEAT = { x: -131.6 * BIG, z: -230.6 * BIG, look: 356 };
  for (const l of STOPS) {
    l.x *= BIG;
    l.z *= BIG;
  }
  // Donde se deja la piedra, un piso apenas aplanado (r: plano; más allá, se funde).
  const pad = (px: number, pz: number, r: number, blend: number) => {
    const y = heightAt(px, pz);
    const c = Math.ceil((r + blend) / CELL);
    const cx = Math.round((px + EXT) / CELL), cz = Math.round((pz + EXT) / CELL);
    for (let iz = cz - c; iz <= cz + c; iz++)
      for (let ix = cx - c; ix <= cx + c; ix++) {
        if (ix < 0 || iz < 0 || ix >= N || iz >= N) continue;
        const d = Math.hypot(ix * CELL - EXT - px, iz * CELL - EXT - pz);
        const k = 1 - smoothstep(r, r + blend, d);
        if (k > 0) H[iz * N + ix] += (y - H[iz * N + ix]) * k;
      }
  };
  // Un descanso en la subida al rellano 3 (Juan, 2026-12-09): un escalón de
  // unos metros, apenas hundido, donde la piedra se queda sola. Lo que se
  // aplana ahí se reparte en el resto de la subida, sin un paredón arriba.
  // Desde (x, z) mirando a `yawDeg` (como en F8): rehace la subida entre `from` y
  // `to` m, con el escalón en `at`, de `len` m de largo.
  const ledge = (x: number, z: number, yawDeg: number, from: number, to: number, at: number, len: number) => {
    const yaw = (yawDeg * Math.PI) / 180, ux = -Math.sin(yaw), uz = -Math.cos(yaw);
    const base: number[] = [];
    for (let d = from; d <= to; d++) base.push(heightAt(x + ux * d, z + uz * d));
    const orig = (d: number) => { const f = Math.min(to - from - 0.001, Math.max(0, d - from)), i = Math.floor(f); return base[i] + (base[i + 1] - base[i]) * (f - i); };
    const y0 = orig(from), y1 = orig(to), g = (y1 - y0) / (to - from - len);
    const line = (d: number) => y0 + g * (d < at - len / 2 ? d - from : d > at + len / 2 ? d - from - len : at - len / 2 - from);
    const next = new Map<number, number>();
    const R = 16, mx = x + ux * (from + to) / 2, mz = z + uz * (from + to) / 2, c = Math.ceil(((to - from) / 2 + R) / CELL);
    const cx = Math.round((mx + EXT) / CELL), cz = Math.round((mz + EXT) / CELL);
    for (let iz = cz - c; iz <= cz + c; iz++)
      for (let ix = cx - c; ix <= cx + c; ix++) {
        const dx = ix * CELL - EXT - x, dz = iz * CELL - EXT - z;
        const d = dx * ux + dz * uz, lat = Math.abs(dx * uz - dz * ux);
        if (d < from || d > to || lat > R) continue;
        const i = iz * N + ix;
        const near = 1 - smoothstep(len / 2, len / 2 + 5, Math.abs(d - at));
        // En el escalón, parejo también de costado y con el medio apenas hundido.
        const flat = near * (1 - smoothstep(2.5, 9, lat));
        const ends = smoothstep(from, from + 4, d) * (1 - smoothstep(to - 4, to, d));
        const h1 = H[i] + (line(d) - orig(d)) * ends * (1 - smoothstep(4, R, lat));
        const dip = 0.25 * (1 - smoothstep(0, 3, Math.hypot(d - at, lat)));
        next.set(i, h1 + (line(d) - h1) * flat - dip);
      }
    for (const [i, h] of next) H[i] = h;
  };
  ledge(-268.2 * BIG, 166.9 * BIG, -24, 2, 52, 24, 6);
  pad(START.x, START.z, 5, 6);
  for (const l of STOPS) pad(l.x, l.z, 5, 6);
  pad(SEAT.x, SEAT.z, 2, 4);
  pad(SUMMIT.x, SUMMIT.z, 9, 8);
  const towards = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.atan2(-(b.x - a.x), -(b.z - a.z));
  const path = [START, ...STOPS, SUMMIT];
  const landings: Landing[] = STOPS.map((l, i) => ({ name: l.name, x: l.x, z: l.z, yaw: towards(l, path[i + 2]) }));
  const summitY = heightAt(SUMMIT.x, SUMMIT.z);
  // El cráter donde cae la piedra (crater.ts): la piedra venía del lado de la
  // montaña (del rellano 1) hacia el llano. Se arma después de los pisos
  // aplanados; desde acá la altura lo incluye.
  {
    const ux = START.x - STOPS[0].x, uz = START.z - STOPS[0].z, ul = Math.hypot(ux, uz) || 1;
    setCraterSite({ x: START.x, z: START.z, ux: ux / ul, uz: uz / ul });
    heightAt = (x, z) => gridAt(x, z) + craterHeight(x, z) + stepHeight(x, z) + duneHeight(x, z) + moundHeight(x, z);
    setMounds(ROCK_MOUNDS.map(([x, z, r, h]) => [x * BIG, z * BIG, r, h]));
  }
  // El clima (weather.ts va por la altura de las nubes): la lluvia entra
  // despacio desde el rellano 2 (bottom × 0,55); la tormenta de nieve, desde
  // el 4 (top + 12). Más arriba queda nevando y el cielo se abre.
  const toFirst = Math.hypot(STOPS[0].x - START.x, STOPS[0].z - START.z);
  const rainFrom = heightAt(STOPS[1].x, STOPS[1].z), snowFrom = heightAt(STOPS[3].x, STOPS[3].z);
  const clouds = { bottom: rainFrom / 0.55, top: Math.max(rainFrom / 0.55 + 20, snowFrom - 12) };
  // La hora va por lo subido desde el pie (ascent.ts), no por la altura del mapa.
  const startY = heightAt(START.x, START.z);
  const hourAt = (y: number) => (y - startY) / summitY;
  const lastY = heightAt(STOPS[STOPS.length - 1].x, STOPS[STOPS.length - 1].z);
  // Para ubicarse (con la niebla no se sabe dónde está el rellano): columnas
  // en pie, donde las puso Juan (2026-12-07; las dos últimas, 2026-12-09:
  // ya pasado el rellano 5, camino a la cima).
  const COLS: { x: number; z: number; size?: number }[] = [
    { x: -447.3 * BIG, z: -72.2 * BIG, size: 20 },
    { x: -403.7 * BIG, z: 108.7 * BIG },
    { x: -271.6 * BIG, z: 112.8 * BIG },
    { x: -241.3 * BIG, z: -149.5 * BIG, size: 25 },
    { x: -49.7 * BIG, z: -18.4 * BIG, size: 15 },
    { x: 28.6 * BIG, z: -43.8 * BIG, size: 20 },
  ];
  // Frases talladas en las columnas de los rellanos (Juan, 2026-12-07), del
  // lado del rellano. El 4 no: no se llega.
  const CARVE: Record<number, string> = { 0: 'alone', 1: 'notYours', 2: 'doing', 4: 'space' };
  const marks: Place[] = COLS.map((c, i) => {
    const size = c.size ?? 10;
    return {
      carve: CARVE[i] ? { phrase: CARVE[i], from: { x: STOPS[i].x, z: STOPS[i].z } } : undefined,
      key: 'columns',
      at: { x: c.x, z: c.z },
      size,
      byHeight: true,
      part: 0,
      sink: 0.04 * size,
      worldYaw: i * 1.7,
      scale3: [0.8, 1, 0.8],
      color: 0xe2d4bc,
      bright: 5.5,
      dirt: 0.35,
      block: 0.1 * size,
    };
  });
  // Donde cae la piedra, el anillo de columnas del cráter (el del juego),
  // con el hueco de la montaña hacia el rellano 1 y el del llano hacia donde
  // se llega.
  const ring = ringAround(START.x, START.z, towards(START, STOPS[0]));
  // El muñón bajo (3 m) se veía como un palito: del alto de las otras.
  for (const p of ring) if (p.size < 4 && !p.tilt && p.block === 0.9) p.size = 9.4;
  // La invocación (Juan, 2026-12-10): un verso por columna, del lado de
  // adentro. Se lee en ronda desde el hueco de la montaña (los índices, en el
  // orden de RING); el último, en el muñón de la que rompe la piedra (0). Lo
  // que se le partió (1) no lleva nada.
  [2, 3, 4, 5, 6, 7, 8, 0].forEach((k, i) => {
    ring[k].carve = { phrase: `call${i + 1}`, from: { x: START.x, z: START.z } };
  });
  // La silla de plástico mirando afuera, el vino a un costado y el equipo al
  // otro, apenas girado: de ahí sale la canción (main.ts: placeMusic).
  const look = (SEAT.look * Math.PI) / 180;
  /** A `f` m hacia adelante de la silla y `r` a su derecha. */
  const bySeat = (f: number, r: number) => ({
    x: SEAT.x - Math.sin(look) * f + Math.cos(look) * r,
    z: SEAT.z - Math.cos(look) * f - Math.sin(look) * r,
  });
  const seat: Place[] = [
    { key: 'chair', at: bySeat(0, 0), size: 1.02, byHeight: true, worldYaw: look, block: 0.5, color: 0xe8e4da, dirt: 0.5 },
    { key: 'flask', at: bySeat(0.08, 0.55), size: 0.32, byHeight: true, worldYaw: look, bright: 2.5 },
    { key: 'radio', at: bySeat(-0.2, -0.95), size: 0.5, worldYaw: look - 0.4 },
  ];
  // El bebé de piedra, gigante, sentado en el hueco de la subida al rellano 4:
  // el lugar es de Juan (2026-12-10). Mira a la tercera columna, con los
  // brazos estirados; se pasa por al lado o por debajo. La cadera, metida en
  // la ladera. (El frente del modelo es −X: +π/2.)
  const BABY = { x: -168.9 * BIG, z: -86.8 * BIG };
  const gaze = towards(BABY, COLS[2]);
  /** A `f` m hacia adelante del bebé y `r` a su derecha. */
  const byBaby = (f: number, r: number, rad: number) => ({
    x: BABY.x - Math.sin(gaze) * f + Math.cos(gaze) * r,
    z: BABY.z - Math.cos(gaze) * f - Math.sin(gaze) * r,
    r: rad,
  });
  const baby: Place = {
    key: 'stoneBaby',
    at: BABY,
    size: 45,
    byHeight: true,
    worldYaw: gaze + Math.PI / 2,
    y: heightAt(BABY.x, BABY.z) - 4.7,
    carved: true,
    relief: 0.5,
    // Recién se lo ve al llegar acá, entrando al rellano 3 (Juan, 2026-12-10).
    reveal: Math.hypot(BABY.x + 236.6 * BIG, BABY.z - 48 * BIG) + 1,
    // El cuerpo, las rodillas y los pies cruzados.
    blocks: [byBaby(-6, 1, 13), byBaby(-1, -11.5, 5), byBaby(2, 12, 4.5), byBaby(6, 5, 4), byBaby(6, -1, 5), byBaby(11, -1.5, 3.5)],
  };
  const places: Place[] = [...ring, ...marks, ...seat, baby];

  // Cuánto se va de lado la piedra, [altura en m, cuánto]: despareja, para que
  // haya de qué descansar. Medido con un jugador simulado: a 0,5 no se nota;
  // a 0,75 se mueve, y descuidada casi nunca se pierde; a 1 hay que seguirla.
  const VEER: [number, number][] = [
    [27, 0], [31, 0.7], [47, 0.7], [52, 0], // al rellano 2: se aprende (al 3: veerAt)
    [120, 0], [123, 0.75], [140, 0.75], [143, 1], [149, 1], [152, 0], // al 4: al final, el suelo de costado
    [173, 0], [176, 0.75], [184, 0.75], [187, 1], [192, 1], [195, 0], // al 5 (la tormenta de nieve, sin esto)
    [200, 0], [204, 0.75], [224, 0.75], [228, 1], [237, 1], [241, 0], // a la cima: la cara más empinada
    [250, 0], [254, 0.75], [280, 0.75], [286, 0], // el último tramo, en calma
  ].map(([h, k]) => [h * BIG, k]);
  const byHeight = (keys: [number, number][], h: number) => {
    const i = keys.findIndex((k) => k[0] > h);
    if (i <= 0) return 0;
    const [h0, k0] = keys[i - 1], [h1, k1] = keys[i];
    return k0 + (k1 - k0) * smoothstep(h0, h1, h);
  };

  return {
    name: 'prueba',
    bounds: { xMin: -EXT, xMax: EXT, zMin: -EXT, zMax: EXT },
    endless: true,
    heightAt,
    surfaceAt: (x, z) => (slopeAt(x, z) > 38 ? 'rock' : 'dirt'),
    colorAt(x, z, slopeDeg, out) {
      const n = fbm(x / 23 + 5, z / 23 - 2, 3);
      const steep = smoothstep(26, 44, slopeDeg);
      for (let j = 0; j < 3; j++) {
        const sand = SAND[j] + (SAND_DARK[j] - SAND[j]) * smoothstep(0.35, 0.7, n);
        out[j] = sand + (ROCK[j] - sand) * steep;
      }
      // El cráter: tierra quemada y rayos de polvo.
      const ct = craterTint(x, z);
      for (let j = 0; j < 3; j++) {
        if (ct.dust > 0) out[j] += (CRATER_DUST[j] - out[j]) * ct.dust * 0.55;
        if (ct.burn > 0) out[j] += (CRATER_BURN[j] - out[j]) * ct.burn * 0.8;
      }
    },
    // La piedra que se va de lado (P.veer): por altura (VEER) y, en la subida
    // al rellano 3, en lo empinado (la del descanso, `ledge`; a Juan le gustó
    // así). En lo llano no se va en ningún lado (push.ts, veerNow).
    veerAt(x, z) {
      const yaw = (-24 * Math.PI) / 180, ux = -Math.sin(yaw), uz = -Math.cos(yaw);
      const dx = x + 268.2 * BIG, dz = z - 166.9 * BIG;
      const d = dx * ux + dz * uz, lat = Math.abs(dx * uz - dz * ux);
      const third = smoothstep(-10, -4, d) * (1 - smoothstep(50, 56, d)) * (1 - smoothstep(22, 30, lat));
      return Math.max(third, byHeight(VEER, heightAt(x, z)));
    },
    // De la llegada al rellano 1, manda la ladera (push.ts, veerNow).
    sideHillAt(x, z) {
      const [d, lat] = duneAt(x, z);
      return smoothstep(8, 18, d) * (1 - smoothstep(124, 134, d)) * (1 - smoothstep(30, 45, Math.abs(lat)));
    },
    // Los escalones donde se traba: ahí, soltar W la deja venir (vaivén).
    steps: STEPS.map((o) => ({ x: o.x - o.ux * 6, z: o.z - o.uz * 6 })),
    swayAt: (x, z) => STEPS.some((o) => {
      if (Math.abs(x - o.x) > 16 || Math.abs(z - o.z) > 16) return false;
      const [d, lat] = stepAt(o, x, z);
      return d > -5 && d < 2.5 && Math.abs(lat) < 9;
    }),
    // Arriba, la nieve gris (la cima), donde no es a pique.
    snowAt: (x, z, slopeDeg) => smoothstep(summitY * 0.85, summitY * 0.97, heightAt(x, z)) * (1 - smoothstep(35, 50, slopeDeg)),
    clouds,
    places,
    // Sin el mar de nubes.
    cloudSea: false,
    // Todo el principio, hasta el rellano 2: viento con arena (sin que llegue
    // a empujar: las ráfagas empujan desde 0,55).
    // La salida, tranquila: viento con arena. De camino al rellano 1 empieza
    // la tormenta de arena (Juan, 2026-12-07): ráfagas que empujan, polvo en
    // cortinas que viajan con el viento, el aire cerrado. Se va con la
    // altura, antes de la lluvia.
    weatherTune(h, w, x, z) {
      const low = 1 - smoothstep(rainFrom * 0.75, rainFrom * 1.05, h);
      const d = Number.isFinite(x) ? Math.hypot(x - START.x, z - START.z) : 0;
      const storm = low * smoothstep(0.3 * toFirst, 0.7 * toFirst, d);
      w.wind = Math.max(w.wind, 0.52 * low, 0.85 * storm);
      w.dust = Math.max(w.dust, 0.9 * low) + 0.5 * storm;
      w.sand = Math.max(w.sand, 1 - smoothstep(rainFrom * 0.6, rainFrom, h));
      w.sandstorm = storm;
      // La lluvia se vuelve nieve: sigue hasta cerca del rellano 4 y ahí,
      // de a poco, pasa a nieve, que ya no para hasta la cima (antes, entre
      // el 3 y el 4 no caía nada, y pasada la tormenta casi no nevaba).
      const toSnow = smoothstep(snowFrom - 25, snowFrom, h);
      w.rain = Math.max(w.rain * (1 - toSnow), 0.6 * smoothstep(rainFrom, rainFrom + 30, h) * (1 - toSnow));
      w.snow = Math.max(w.snow, 0.5 * toSnow);
    },
    // Las pendientes son suaves (casi todo por debajo de 10°): cansa desde
    // algo menos de fuerza que en el juego (×0,6; con el de Juan, 0,29), y
    // descansando se recupera un poco más lento (×1,5). Con más (×0,35, 1,6
    // veces más rápido, ×3 de descanso) se cansaba demasiado rápido.
    aerobicScale: 0.6,
    restSlow: 1.5,
    // La piedra respira: un brillo cálido, sutil.
    rockGlow: 1,
    rockGlowInner: true,
    // Acá no se escala.
    noClimb: true,
    // Con la lluvia, el naranja se apaga hacia el gris, en todo (el suelo del
    // color de la niebla); no del todo, para que no quede en blanco y negro.
    rainGrey: 0.65,
    // La tormenta de nieve: no blanco cerrado, sino aire gris azulado con las
    // paredes en silueta; el camino y lo cercano, siempre legibles (Juan, 2026-12-08).
    stormDark: 1,
    obstacles: [],
    // Las rocas que hay que rodear, y las de alrededor (Juan, 2026-12-10).
    rocks: ROCK_PLACES.map(([x, z, ...how]) => [x * BIG, z * BIG, ...how]),
    pebblesIn: () => [],
    start: { x: START.x, z: START.z, yaw: towards(START, STOPS[0]) },
    // El personaje arranca lejos, en el llano (Juan, 2026-12-07).
    arrivalSpawn: { x: -481.9 * BIG, z: -336.1 * BIG },
    // Las chicharras, en el llano alrededor de la llegada: al irse a la
    // montaña se quedan atrás.
    cicadas: [{ x: -545, z: -330 }, { x: -455, z: -470 }, { x: -575, z: -175 }].map((p) => ({ x: p.x * BIG, z: p.z * BIG })),
    landings,
    route: path.map((p) => ({ x: p.x, z: p.z })),
    progressAt: (h) => Math.min(1, Math.max(0, h / summitY)),
    // El sol ya alto al pie (media mañana): de abajo las sombras eran largas y
    // negras. Tarde en el rellano 3; con la lluvia atardece y al llegar al 4
    // ya es de noche (Juan, 2026-12-08): la tormenta de nieve y la cima, con
    // luna (0,8: atardecer; 0,9: noche; 1: noche cerrada).
    timeKeys: [
      [0, 0.3],
      [rainFrom / summitY, 0.42],
      [hourAt(heightAt(STOPS[2].x, STOPS[2].z)), 0.5],
      [hourAt(snowFrom - 6), 0.9],
      [hourAt(lastY), 0.94],
      [0.93, 1],
    ],
    fixedTime: null,
    // La cima: llegar con la piedra dispara el final.
    summit: { x: SUMMIT.x, z: SUMMIT.z, y: summitY, r: 10, entry: STOPS[STOPS.length - 1] },
    reachable: () => true,
  };
}
