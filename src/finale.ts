// La cinemática final: la piedra cae desde la cima hasta el comienzo.
//
// No es la física del juego: es una coreografía calculada de antemano, para
// que nunca se trabe y llegue con la música. Se arma como si fuera física
// (saltos balísticos, rodadas pegadas al suelo, golpes contra peñascos y
// lajas que cambian el giro y el rumbo) y después todo el plan se estira en
// el tiempo para durar lo que tiene que durar: cámara lenta, ballet.
//
// Recorrido: rueda de costado por la cima (al costado del jugador, que está
// detrás), cae por el borde, y baja en una diagonal por la ladera hasta el
// punto de partida, donde se frena y queda quieta.

import * as THREE from 'three';
import { ROCK_AXES } from './world/rockShape.ts';
import { heightAt, surfaceAt, terrain } from './world/terrain.ts';

/** Cuánto dura la caída, de la cima a quedar quieta en el comienzo (s). */
export const FALL_SECONDS = 47;

const G = 9.81;
// Cuánto gira sobre su eje: rodando (1 = sin patinar), en el aire, y el
// revoleo al azar de cada golpe. Menos de lo físico: se lee mejor.
const ROLL_SPIN = 0.7;
const AIR_SPIN = 0.35;
const TUMBLE = 0.2;
// La vuelta por el camino: cuántos m lo sigue antes de caerse por el borde
// (arriba → abajo), y hasta qué distancia busca la vuelta de abajo.
const FOLLOW = [3, 45];
const REACH = [120, 50];
// Velocidad por el camino (m/s): nunca despacio, nunca desbocada.
const ROAD_V = [14, 26];
const RADIUS = (ROCK_AXES.x + ROCK_AXES.y + ROCK_AXES.z) / 3; // ~0,81 m
const LIFT = ROCK_AXES.y * 0.96; // centro sobre el suelo

interface V3 { x: number; y: number; z: number }

interface Seg {
  kind: 'roll' | 'hop' | 'stop';
  t0: number; // tiempo del plan (sin estirar)
  t1: number;
  a: V3;
  b: V3;
  vy0: number; // salto: velocidad vertical al despegar
  accel: number; // rodada: aceleración a lo largo (m/s²)
  v0: number; // rodada: velocidad al empezar
  len: number;
  w: THREE.Vector3; // giro (rad/s, tiempo del plan)
  q0: THREE.Quaternion;
  /** Golpe al terminar: fuerza (≈ m/s vertical al llegar), 0 = sin golpe. */
  hit: number;
  air: number; // s en el aire antes del golpe
}

export interface FinaleHit {
  strength: number;
  air: number;
  surface: string;
}

// Lo que sobresale del suelo: peñascos y lajas, en una grilla para buscar rápido.
type Bump = { x: number; z: number; r: number; top: (d: number) => number };
let bumpGrid: Map<number, Bump[]> | null = null;
const BCELL = 8;
const bkey = (i: number, j: number) => (i + 5000) * 10000 + (j + 5000);

function bumps(): Map<number, Bump[]> {
  if (bumpGrid) return bumpGrid;
  bumpGrid = new Map();
  const T = terrain();
  const add = (b: Bump) => {
    const i0 = Math.floor((b.x - b.r) / BCELL), i1 = Math.floor((b.x + b.r) / BCELL);
    const j0 = Math.floor((b.z - b.r) / BCELL), j1 = Math.floor((b.z + b.r) / BCELL);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = bkey(i, j);
        let l = bumpGrid!.get(k);
        if (!l) bumpGrid!.set(k, (l = []));
        l.push(b);
      }
  };
  for (const o of T.obstacles) {
    if (o.kind !== 'boulder') continue;
    // Una bola de radio `size` con el centro a 0,45 × size sobre el suelo.
    const cy = heightAt(o.x, o.z) + o.size * 0.45, s = o.size;
    add({ x: o.x, z: o.z, r: s, top: (d) => cy + Math.sqrt(Math.max(0, s * s - d * d)) });
  }
  for (const o of T.outcrops ?? []) {
    // Lajas chatas: un domo bajo (generoso: mejor rozar arriba que atravesar).
    const r = o.size * 1.1, h = o.size * 0.42;
    add({ x: o.x, z: o.z, r, top: (d) => o.y + h * Math.sqrt(Math.max(0, 1 - (d * d) / (r * r))) });
  }
  return bumpGrid;
}

/** El suelo con lo que sobresale: dónde apoya la piedra. */
function groundAt(x: number, z: number): { y: number; stone: boolean } {
  let y = heightAt(x, z), stone = false;
  const l = bumps().get(bkey(Math.floor(x / BCELL), Math.floor(z / BCELL)));
  if (l)
    for (const b of l) {
      const d = Math.hypot(x - b.x, z - b.z);
      if (d >= b.r) continue;
      const t = b.top(d);
      if (t > y) {
        y = t;
        stone = true;
      }
    }
  return { y, stone };
}

/** Un peñasco o una laja a menos de `r` m de (x, z), más abajo que `from`. */
function bumpNear(x: number, z: number, r: number, from: V3): { x: number; z: number; y: number } | null {
  let best: Bump | null = null, bd = r;
  for (let i = Math.floor((x - r) / BCELL); i <= Math.floor((x + r) / BCELL); i++)
    for (let j = Math.floor((z - r) / BCELL); j <= Math.floor((z + r) / BCELL); j++)
      for (const b of bumps().get(bkey(i, j)) ?? []) {
        const d = Math.hypot(b.x - x, b.z - z);
        if (d < bd && b.r > 0.7 && b.top(0) < from.y - 1) {
          bd = d;
          best = b;
        }
      }
  if (!best) return null;
  // Del lado de donde viene, un poco antes de la cima: lo golpea de costado.
  const dx = from.x - best.x, dz = from.z - best.z, dl = Math.hypot(dx, dz) || 1;
  const k = best.r * 0.35;
  return { x: best.x + (dx / dl) * k, z: best.z + (dz / dl) * k, y: best.top(k) + LIFT };
}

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

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** El plan de la caída: tramos en tiempo del plan, y cuánto se estira. */
export interface FinalePlan {
  from: V3;
  segs: Seg[];
  stretch: number; // en promedio, tiempo real = tiempo del plan × stretch
  /** Tiempo real acumulado cada `step` s del plan. */
  warp: { step: number; real: Float32Array };
  duration: number; // s reales
  hops: number;
  hits: number;
}

/** Arma la caída desde `p0` (centro de la piedra quieta en la cima). */
export function planFinale(p0: V3, q0: THREE.Quaternion, seed = (Math.random() * 1e9) | 0): FinalePlan {
  const g = planSteps(p0, q0, seed);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}

/** Lo mismo, de a pedazos: cada `yield` es un salto o una rodada (para
 *  calcularla de a poco, sin trabar ningún cuadro). */
export function* planSteps(p0: V3, q0: THREE.Quaternion, seed: number): Generator<void, FinalePlan> {
  const T = terrain();
  const sm = T.summit!;
  const S = T.start;
  const rnd = rng(seed);
  const segs: Seg[] = [];
  let t = 0;
  const q = q0.clone();
  const up = new THREE.Vector3(0, 1, 0);
  const tmpQ = new THREE.Quaternion();

  const push = (s: Omit<Seg, 'q0' | 't0' | 't1'> & { dur: number }) => {
    const seg: Seg = { ...s, t0: t, t1: t + s.dur, q0: q.clone() };
    segs.push(seg);
    t += s.dur;
    // Girar la orientación por todo el tramo.
    const wl = seg.w.length();
    if (wl > 1e-6) {
      tmpQ.setFromAxisAngle(seg.w.clone().divideScalar(wl), wl * s.dur);
      q.premultiply(tmpQ).normalize();
    }
  };
  const rollSpin = (dx: number, dz: number, v: number, k = 1) => {
    const d = new THREE.Vector3(dx, 0, dz).normalize();
    return new THREE.Vector3().crossVectors(up, d).multiplyScalar((v / RADIUS) * k);
  };

  // 1. Se desequilibra: un temblor casi quieto y rueda de costado hasta el borde,
  //    hacia el lado que queda más cerca del comienzo (el jugador está detrás).
  const rx = p0.x - sm.x, rz = p0.z - sm.z;
  const rl = Math.hypot(rx, rz) || 1;
  const ux = rx / rl, uz = rz / rl;
  const thE0 = Math.atan2(uz, ux), thS = Math.atan2(S.z - sm.z, S.x - sm.x);
  let dth = thS - thE0;
  while (dth > Math.PI) dth -= 2 * Math.PI;
  while (dth < -Math.PI) dth += 2 * Math.PI;
  const side = dth >= 0 ? 1 : -1;
  const dx = -uz * side, dz = ux * side; // perpendicular a la llegada
  // Hasta el borde: |p0 + d·k - centro| = r
  const b = rx * dx + rz * dz, c = rl * rl - sm.r * sm.r;
  const k = -b + Math.sqrt(Math.max(0, b * b - c)) + 0.6;
  const edge = { x: p0.x + dx * k, z: p0.z + dz * k };

  push({ kind: 'roll', a: { ...p0 }, b: { ...p0 }, vy0: 0, accel: 0, v0: 0, len: 0, dur: 0.9, hit: 0, air: 0,
    w: rollSpin(dx, dz, 0.25, 1) });
  const accel = 2.2;
  const rollT = Math.sqrt((2 * k) / accel);
  push({ kind: 'roll', a: { ...p0 }, b: { x: edge.x, y: p0.y, z: edge.z }, vy0: 0, accel, v0: 0, len: k, dur: rollT, hit: 0, air: 0,
    w: rollSpin(dx, dz, (accel * rollT) / 2, 1) });

  // 2. La ladera. Si el terreno tiene ruta, vuelve por el camino que se subió:
  //    lo sigue un trecho y se cae por el borde de una vuelta del zigzag a la
  //    de abajo; arriba se corta más seguido, abajo sigue más el camino. Si
  //    no, una diagonal alrededor de la cima.
  const track: { x: number; z: number; s: number; road: boolean }[] = [];
  const addPt = (x: number, z: number, road: boolean) => {
    const l = track[track.length - 1];
    const d = l ? Math.hypot(x - l.x, z - l.z) : 0;
    if (l && d < 0.05) return;
    // Densos, para que la búsqueda del punto más cercano ande bien.
    const n = l ? Math.ceil(d / 2) : 1;
    for (let i = 1; i <= n; i++) {
      const f = l ? i / n : 1;
      const px = l ? lerp(l.x, x, f) : x, pz = l ? lerp(l.z, z, f) : z;
      const q = track[track.length - 1];
      track.push({ x: px, z: pz, s: q ? q.s + Math.hypot(px - q.x, pz - q.z) : 0, road: road && f > 0.5 });
    }
  };
  type P2 = { x: number; z: number };
  let pieces: ({ leap: P2 } | { road: P2[] })[] | null = null;
  const route = T.route ? [...T.route].reverse() : null; // de la cima a la base
  if (route && route.length > 10) {
    pieces = [];
    const rh = route.map((p) => heightAt(p.x, p.z));
    const cum = [0];
    for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z));
    // Desde (x, z, y), el punto de la ruta más avanzado que quede cerca y abajo.
    const hop = (x: number, z: number, y: number, from: number, reach: number, drop: number) => {
      let best = -1;
      for (let j = from; j < route.length; j++)
        if (Math.hypot(route[j].x - x, route[j].z - z) < reach && y - rh[j] > drop && Math.hypot(route[j].x - S.x, route[j].z - S.z) > 40) {
          // Sin nada más alto en el medio (una loma que la tape).
          let clear = true;
          for (let i = 1; i < 12 && clear; i++)
            if (heightAt(lerp(x, route[j].x, i / 12), lerp(z, route[j].z, i / 12)) > y + 0.5) clear = false;
          if (clear) best = j;
        }
      return best;
    };
    let i = Math.max(0, hop(edge.x, edge.z, sm.y, 0, 45, 6));
    pieces.push({ leap: route[i] });
    while (i < route.length - 1) {
      const prog = cum[i] / cum[cum.length - 1];
      // Cuánto camino sigue antes de volver a caerse por el borde.
      const follow = lerp(FOLLOW[0], FOLLOW[1], prog ** 2) * (0.6 + rnd() * 0.8);
      const road: P2[] = [];
      let k = i;
      while (k < route.length - 1 && cum[k] - cum[i] < follow) road.push(route[++k]);
      if (road.length) pieces.push({ road });
      i = k;
      const j = prog < 0.9 ? hop(route[i].x, route[i].z, rh[i], i + 5, lerp(REACH[0], REACH[1], prog), lerp(14, 8, prog)) : -1;
      if (j > 0) {
        pieces.push({ leap: route[j] });
        i = j;
      }
    }
    pieces.push({ road: [{ x: S.x, z: S.z }] });
  } else {
    addPt(edge.x, edge.z, false);
    const thE = Math.atan2(edge.z - sm.z, edge.x - sm.x);
    let dthE = thS - thE;
    while (dthE > Math.PI) dthE -= 2 * Math.PI;
    while (dthE < -Math.PI) dthE += 2 * Math.PI;
    const rE = Math.hypot(edge.x - sm.x, edge.z - sm.z), rS = Math.hypot(S.x - sm.x, S.z - sm.z);
    for (let i = 1; i <= 300; i++) {
      const u = i / 300;
      const th = thE + dthE * (1 - (1 - u) ** 1.6);
      const r = lerp(rE, rS, u);
      addPt(sm.x + Math.cos(th) * r, sm.z + Math.sin(th) * r, false);
    }
    addPt(S.x, S.z, false);
  }
  yield;
  bumps(); // la primera vez arma la grilla
  yield;

  let endCur: V3 = { x: edge.x, y: p0.y, z: edge.z };
  let endV = 0;
  let hops = 0, hits = 0;
  const center = (x: number, z: number) => groundAt(x, z).y + LIFT;
  const STOP_LEN = 16; // los últimos metros: se frena rodando
  if (pieces) {
    // Por el camino: rueda siguiendo su curva, con algún bote; en los atajos,
    // salta con el arco justo para caer en la vuelta de abajo (a veces con un
    // rebote en la ladera, en el medio).
    let cur: V3 = { x: edge.x, y: p0.y, z: edge.z };
    let v = accel * rollT;
    let w = rollSpin(dx, dz, v, ROLL_SPIN);
    // El arco más bajo (más rápido) hasta `to` que no atraviese nada; `grew`:
    // cuánto hubo que alargarlo por algo en el medio.
    const arc = (to: P2, tauK = 1) => {
      const end: V3 = { x: to.x, y: center(to.x, to.z), z: to.z };
      const hl = Math.hypot(end.x - cur.x, end.z - cur.z) || 1e-3;
      const hs = clamp(v, ROAD_V[0], ROAD_V[1]);
      const tau0 = Math.max(0.25, (hl / hs) * tauK);
      let tau = tau0;
      let vy = 0;
      let ok = false;
      for (let tries = 0; tries < 30; tries++) {
        vy = (end.y - cur.y + 0.5 * G * tau * tau) / tau;
        ok = true;
        for (let i = 1; i < 20 && ok; i++) {
          const f = i / 20, tt = tau * f;
          if (cur.y + vy * tt - 0.5 * G * tt * tt < center(lerp(cur.x, end.x, f), lerp(cur.z, end.z, f)) - 0.05) ok = false;
        }
        if (ok) break;
        tau *= 1.08;
      }
      return { end, hl, hs, tau, vy, grew: ok ? tau / tau0 : Infinity };
    };
    const leap = (to: P2, tauK = 1, canRoll = true) => {
      const a = arc(to, tauK);
      // Sin arco limpio (una pared justo delante): mejor rodar pegada al suelo.
      if (!Number.isFinite(a.grew) && canRoll) {
        roll(to, false);
        return;
      }
      const { end, hl, hs } = a;
      let { tau, vy } = a;
      const hx = end.x - cur.x, hz = end.z - cur.z;
      // Sale a lo largo de la ladera, pero por un escalón (más empinado que
      // 45°) no sale arrojada hacia abajo: cae, más tiempo en el aire.
      const vyMin = -3 - hs * Math.min(1, Math.max(0, (cur.y - end.y) / hl)) * 0.9;
      if (vy < vyMin) {
        vy = vyMin;
        tau = (vy + Math.sqrt(vy * vy + 2 * G * Math.max(0, cur.y - end.y))) / G;
      }
      const vyEnd = vy - G * tau;
      w = w.clone().multiplyScalar(0.4).add(rollSpin(hx, hz, hl / tau, AIR_SPIN * (0.7 + rnd() * 0.6))).add(
        new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar((hl / tau / RADIUS) * TUMBLE),
      );
      push({ kind: 'hop', a: cur, b: end, vy0: vy, accel: 0, v0: 0, len: hl, dur: tau, hit: Math.abs(vyEnd), air: tau, w: w.clone() });
      hops++;
      if (groundAt(end.x, end.z).stone) hits++;
      // Al caer pierde algo, y gana con lo que bajó.
      v = clamp(Math.hypot(hl / tau, Math.abs(vyEnd) * 0.35) * 0.85, ROAD_V[0], ROAD_V[1]);
      cur = end;
    };
    const roll = (to: P2, canHop = true) => {
      const end: V3 = { x: to.x, y: center(to.x, to.z), z: to.z };
      const hx = end.x - cur.x, hz = end.z - cur.z, d = Math.hypot(hx, hz);
      if (d < 0.05) return;
      // Un escalón para arriba no se trepa: se salta.
      if (end.y - cur.y > 1.2) {
        // (y si tampoco se puede saltar, ese punto se saltea)
        if (canHop) leap(to, 1, false);
        return;
      }
      const v1 = clamp(Math.sqrt(Math.max(0, v * v + 2 * G * ((cur.y - end.y) * 0.8 - d * 0.02))), ROAD_V[0], ROAD_V[1]);
      const dur = (2 * d) / (v + v1);
      push({ kind: 'roll', a: cur, b: end, vy0: 0, accel: (v1 - v) / dur, v0: v, len: d, dur, hit: 0, air: 0, w: rollSpin(hx, hz, (v + v1) / 2, ROLL_SPIN) });
      w = rollSpin(hx, hz, v1, ROLL_SPIN);
      v = v1;
      cur = end;
    };
    for (let pi = 0; pi < pieces.length; pi++) {
      const pc = pieces[pi];
      if ('leap' in pc) {
        // Ladera abajo hasta la vuelta de abajo: botando cada pocos metros,
        // de costado a costado.
        // Ladera abajo hacia la vuelta de abajo: sale con la velocidad que
        // lleva (y un bote), vuela, y cae donde cae; de ahí, otra vez. Si en
        // un vuelo llega, va justo a la vuelta de abajo.
        const to = pc.leap;
        for (let guard = 0; guard < 40; guard++) {
          const d = Math.hypot(to.x - cur.x, to.z - cur.z);
          if (d < 1) break;
          const ux = (to.x - cur.x) / d, uz = (to.z - cur.z) / d;
          const hs = clamp(v, ROAD_V[0], ROAD_V[1]);
          const vy0 = 0.5 + rnd() * 2.5;
          let pick: P2 = to;
          for (let tt = 0.05; tt < 6; tt += 1 / 120) {
            const along = hs * tt;
            if (along >= d - 1) break;
            const x = cur.x + ux * along, z = cur.z + uz * along;
            if (cur.y + vy0 * tt - 0.5 * G * tt * tt <= center(x, z)) {
              pick = { x, z };
              break;
            }
          }
          leap(pick);
          yield;
        }
        continue;
      }
      const pts = pc.road;
      let n = 0;
      for (let k = 0; k < pts.length; k++) {
        const p = pts[k];
        // El final: los últimos metros se frena (abajo, aparte).
        if (Math.hypot(p.x - S.x, p.z - S.z) < STOP_LEN) break;
        if (Math.hypot(p.x - cur.x, p.z - cur.z) < 2.5) continue;
        if (rnd() < 0.1) {
          // Un bote sobre el camino: unos metros por el aire.
          let j = k;
          while (j < pts.length - 1 && Math.hypot(pts[j].x - cur.x, pts[j].z - cur.z) < 5 + rnd() * 4) j++;
          leap(pts[j], 1.7);
          k = j;
        } else roll(p);
        if (++n % 4 === 0) yield;
      }
    }
    endCur = cur;
    endV = v;
  } else {
  const N = track.length - 1;
  const total = track[N].s;
  const at = (s: number) => {
    s = clamp(s, 0, total);
    let lo = 0, hi = N;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (track[m].s < s) lo = m;
      else hi = m;
    }
    const A = track[lo], B = track[hi];
    const f = (s - A.s) / Math.max(1e-6, B.s - A.s);
    return { x: lerp(A.x, B.x, f), z: lerp(A.z, B.z, f) };
  };
  const lateral = (s: number, off: number) => {
    const p = at(s), p2 = at(s + 1);
    const tx = p2.x - p.x, tz = p2.z - p.z, tl = Math.hypot(tx, tz) || 1;
    return { x: p.x - (tz / tl) * off, z: p.z + (tx / tl) * off };
  };

  // Desde el borde: cae al vacío con la velocidad que traía. De ahí en más,
  // balística de verdad: vuela hasta tocar el suelo (o un peñasco, o una
  // laja), rebota según la normal de lo que tocó y pierde lo que pierde.
  let cur: V3 = { x: edge.x, y: p0.y, z: edge.z };
  const vel = new THREE.Vector3(dx, 0, dz).multiplyScalar(accel * rollT);
  let s = 0;
  let w = rollSpin(dx, dz, vel.length());
  const V_CAP = 26; // m/s: ni una piedra de dos toneladas va más rápido rebotando
  const V_MIN = 10; // m/s: bajando la montaña nunca va despacio
  const n = new THREE.Vector3();
  const normalAt = (x: number, z: number) => {
    const e = 0.6;
    const hx = groundAt(x + e, z).y - groundAt(x - e, z).y, hz = groundAt(x, z + e).y - groundAt(x, z - e).y;
    return n.set(-hx / (2 * e), 1, -hz / (2 * e)).normalize();
  };
  // El punto de la ruta más cercano, buscando hacia adelante.
  const nearestS = (x: number, z: number, from: number) => {
    let best = from, bd = Infinity;
    for (let q = Math.max(0, from - 10); q < Math.min(total, from + 160); q += 1) {
      const p = at(q), d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    return best;
  };
  // Hacia dónde ir: un punto de la ruta más adelante (o un peñasco cerca de ahí).
  let target: { x: number; z: number; y: number } | null = null; // un peñasco al que va a dar
  const onRoad = (q: number) => track[Math.min(N, Math.max(0, Math.round((q / total) * N)))].road;
  const aimFrom = (speed: number, bump = false) => {
    // Un punto más adelante al que se llegue sin subir (no a través de un
    // talud): si el lejano queda tapado, uno más cerca.
    let ahead = s + Math.max(8, speed * 1.4);
    for (const k of [1, 0.6, 0.35, 0.2]) {
      const q = s + Math.max(3, (ahead - s) * k);
      const p = at(q);
      let rise = 0;
      for (let i = 1; i <= 6; i++) rise = Math.max(rise, center(lerp(cur.x, p.x, i / 6), lerp(cur.z, p.z, i / 6)) - cur.y);
      ahead = q;
      if (rise < 1) break;
    }
    // Por el camino, por el medio; fuera de él, cualquier lado y contra lo que haya.
    const road = onRoad(ahead);
    let aim: { x: number; z: number } = lateral(ahead, (rnd() - 0.5) * (road ? 1.5 : 8));
    target = null;
    if (bump && !road && rnd() < 0.6) {
      const near = bumpNear(aim.x, aim.z, 10, cur);
      if (near && Math.hypot(near.x - cur.x, near.z - cur.z) > 3) aim = target = near;
    }
    return new THREE.Vector3(aim.x - cur.x, 0, aim.z - cur.z).normalize();
  };
  const steer = (v: THREE.Vector3, dir: THREE.Vector3, maxAng: number) => {
    const h = new THREE.Vector3(v.x, 0, v.z);
    const hl = h.length();
    if (hl < 1e-3) {
      v.x = dir.x * 1.5;
      v.z = dir.z * 1.5;
      return;
    }
    h.divideScalar(hl);
    let ang = Math.atan2(h.x * dir.z - h.z * dir.x, h.x * dir.x + h.z * dir.z);
    ang = clamp(ang, -maxAng, maxAng);
    h.applyAxisAngle(up, -ang);
    v.x = h.x * hl;
    v.z = h.z * hl;
  };

  let guard = 0;
  let tiny = false; // el último salto fue un saltito: mejor rodar
  let aimed = false; // el próximo vuelo va contra un peñasco
  while (s < total - STOP_LEN - 0.5 && guard++ < 400) {
    const here = at(s), ahead = at(s + 6);
    const slope = (center(here.x, here.z) - center(ahead.x, ahead.z)) / 6;
    const hspeed = Math.hypot(vel.x, vel.z);
    // Rodar: en lo suave y si el último golpe casi no la levantó.
    // Rodar solo donde el suelo, en esa dirección, es suave de verdad.
    let roll: { dir: THREE.Vector3; len: number; end: V3 } | null = null;
    if (!aimed && ((slope < 0.3 && vel.y < 1.2) || tiny)) {
      const dir = aimFrom(hspeed);
      const len = Math.min(4 + rnd() * 6, total - STOP_LEN - s);
      let gentle = true, rise = 0;
      for (let i = 1; i <= 8; i++) {
        const a0 = ((i - 1) / 8) * len, a1 = (i / 8) * len;
        const y0 = center(cur.x + dir.x * a0, cur.z + dir.z * a0), y1 = center(cur.x + dir.x * a1, cur.z + dir.z * a1);
        if (Math.abs(y1 - y0) > (len / 8) * 0.45) gentle = false;
        rise = Math.max(rise, y1 - cur.y);
      }
      if (gentle) roll = { dir, len, end: { x: cur.x + dir.x * len, y: center(cur.x + dir.x * len, cur.z + dir.z * len), z: cur.z + dir.z * len } };
      else {
        // Un escalón: si sube, un bote que pasa por encima del labio; si
        // baja, se va por el borde.
        const hsp = Math.max(V_MIN, Math.hypot(vel.x, vel.z));
        vel.set(dir.x * hsp, rise > 0.2 ? Math.sqrt(2 * G * (rise + 0.6)) : 0.6, dir.z * hsp);
      }
    }
    tiny = false;
    if (roll) {
      const { dir, len, end } = roll;
      const drop = cur.y - end.y;
      // Energía: gana lo que baja, pierde rodando.
      const v0 = Math.max(V_MIN, hspeed);
      const v1 = clamp(Math.sqrt(Math.max(V_MIN * V_MIN, v0 * v0 + 2 * G * (drop * 0.85 - len * 0.015))), V_MIN, V_CAP);
      const dur = (2 * len) / (v0 + v1);
      push({ kind: 'roll', a: cur, b: end, vy0: 0, accel: (v1 - v0) / dur, v0, len, dur, hit: 0, air: 0, w: rollSpin(dir.x, dir.z, (v0 + v1) / 2, ROLL_SPIN) });
      w = rollSpin(dir.x, dir.z, v1, ROLL_SPIN);
      cur = end;
      s = Math.max(s + 0.5, nearestS(cur.x, cur.z, s));
      // Sale rodando por el suelo; si se empina, un bulto la hace saltar.
      const nn = normalAt(cur.x, cur.z);
      vel.set(dir.x, 0, dir.z).multiplyScalar(v1);
      vel.y = -(nn.x * vel.x + nn.z * vel.z) / nn.y; // tangente al suelo
      const slopeNext = (center(cur.x, cur.z) - center(cur.x + dir.x * 5, cur.z + dir.z * 5)) / 5;
      if (slopeNext >= 0.3) vel.addScaledVector(nn, 1 + rnd() * 2.5);
      yield;
      continue;
    }

    // Vuelo: paso a paso hasta tocar algo. Si lo que toca es una pared (el
    // suelo queda bastante más arriba que la piedra: un talud, un escalón),
    // no se la pega contra ella: sale con el bote justo para pasarla.
    const dt = 1 / 120;
    let tt = 0;
    let x = cur.x, y = cur.y, z = cur.z;
    let vy0 = vel.y;
    let landed = false;
    for (let tries = 0; tries < 5; tries++) {
      tt = 0;
      landed = false;
      while (tt < 8) {
        tt += dt;
        x = cur.x + vel.x * tt;
        z = cur.z + vel.z * tt;
        y = cur.y + vy0 * tt - 0.5 * G * tt * tt;
        if (y <= center(x, z) && tt > 0.04) {
          landed = true;
          break;
        }
      }
      const wall = landed ? center(x, z) - y : 0;
      if (!landed || wall < 0.35) break;
      if (vy0 >= 9 || tries === 3) {
        // Muy alta: rebota contra ella, de vuelta hacia afuera.
        const wn = normalAt(x, z);
        const hx = wn.x, hz = wn.z, hl = Math.hypot(hx, hz) || 1;
        const vd = vel.x * (hx / hl) + vel.z * (hz / hl);
        if (vd < 0) {
          vel.x -= 1.6 * vd * (hx / hl);
          vel.z -= 1.6 * vd * (hz / hl);
        }
        vy0 = Math.max(vel.y, 2);
        continue;
      }
      vy0 = Math.min(9, (center(x, z) + 0.5 - cur.y + 0.5 * G * tt * tt) / tt + 0.5);
    }
    if (!landed) break;
    const gb = groundAt(x, z);
    const end: V3 = { x, y: gb.y + LIFT, z };
    // El giro: el que traía, revuelto por el golpe anterior.
    const hl = Math.hypot(x - cur.x, z - cur.z);
    const spin = rollSpin(vel.x, vel.z, hl / tt, AIR_SPIN * (0.7 + rnd() * 0.6));
    w = w.clone().multiplyScalar(0.35).add(spin).add(
      new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar((hl / tt / RADIUS) * TUMBLE),
    );
    // Velocidad al llegar y rebote contra la normal de lo que tocó.
    const vIn = new THREE.Vector3(vel.x, vy0 - G * tt, vel.z);
    const nn = normalAt(x, z);
    const vn = vIn.dot(nn);
    push({ kind: 'hop', a: cur, b: end, vy0, accel: 0, v0: 0, len: hl, dur: tt, hit: Math.abs(Math.min(0, vn)), air: tt, w: w.clone() });
    hops++;
    if (gb.stone) hits++;
    const vt = vIn.clone().addScaledVector(nn, -vn);
    const e = (gb.stone ? 0.5 : 0.3) * (0.6 + rnd() * 0.8);
    vel.copy(vt).multiplyScalar(gb.stone ? 0.8 : 0.9).addScaledVector(nn, -vn * e);
    // Desvío al golpear, y de vuelta hacia el comienzo.
    vel.applyAxisAngle(nn, (rnd() - 0.5) * 0.5);
    cur = end;
    s = Math.max(s + 0.5, nearestS(cur.x, cur.z, s));
    steer(vel, aimFrom(Math.hypot(vel.x, vel.z), true), 0.6);
    // Nunca se queda: siempre algo de envión hacia adelante.
    const hs = Math.hypot(vel.x, vel.z);
    if (hs < V_MIN) {
      vel.x *= V_MIN / Math.max(hs, 1e-3);
      vel.z *= V_MIN / Math.max(hs, 1e-3);
    }
    if (vel.length() > V_CAP) vel.setLength(V_CAP);
    // Va a dar contra un peñasco: con la velocidad que lleva, el rebote justo
    // para caerle encima.
    aimed = false;
    if (target) {
      const tg: { x: number; z: number; y: number } = target;
      const dist = Math.hypot(tg.x - cur.x, tg.z - cur.z);
      const hsp = clamp(Math.hypot(vel.x, vel.z), V_MIN, V_CAP);
      const tFly = dist / hsp;
      const vy = (tg.y - cur.y + 0.5 * G * tFly * tFly) / tFly;
      if (tFly > 0.3 && vy > -3 && vy < 9) {
        vel.set(((tg.x - cur.x) / dist) * hsp, vy, ((tg.z - cur.z) / dist) * hsp);
        aimed = true;
      }
    }
    tiny = tt < 0.18;
    yield;
  }
  endCur = cur;
  endV = Math.hypot(vel.x, vel.z);
  }
  const cur = endCur, v = endV;

  // 3. El final: rueda hasta el comienzo y se frena.
  const fin: V3 = { x: S.x, y: center(S.x, S.z), z: S.z };
  {
    const fx = fin.x - cur.x, fz = fin.z - cur.z;
    const fl = Math.hypot(fx, fz) || 1e-3;
    const v0 = clamp(v, 3, 9);
    const dur = (2 * fl) / v0;
    push({ kind: 'stop', a: cur, b: fin, vy0: 0, accel: -v0 / dur, v0, len: fl, dur, hit: 0, air: 0, w: rollSpin(fx, fz, v0 / 2, ROLL_SPIN) });
  }

  // El tiempo: los vuelos largos, en cámara lenta (el ballet); lo demás,
  // apurado. Un ritmo por tramo, suavizado, y todo junto dura FALL_SECONDS.
  const STEP = 0.05;
  const nw = Math.ceil(t / STEP) + 1;
  const slow = new Float32Array(nw);
  for (const sg of segs) {
    const d = sg.t1 - sg.t0;
    const k = sg.kind === 'hop' ? 1 + clamp((d - 0.9) / 1.6, 0, 1) * 1.3 : sg.kind === 'stop' ? 1.2 : 0.85;
    for (let i = Math.floor(sg.t0 / STEP); i < Math.min(nw, Math.ceil(sg.t1 / STEP)); i++) slow[i] = k;
  }
  // Suavizado (1,2 s): que la cámara lenta entre y salga, sin saltos.
  const W = Math.round(0.6 / STEP);
  const real = new Float32Array(nw);
  for (let i = 1; i < nw; i++) {
    let acc = 0, c = 0;
    for (let j = Math.max(0, i - W); j <= Math.min(nw - 1, i + W); j++) {
      acc += slow[j];
      c++;
    }
    real[i] = real[i - 1] + (acc / c) * STEP;
  }
  const scale = FALL_SECONDS / real[nw - 1];
  for (let i = 0; i < nw; i++) real[i] *= scale;
  return { from: { ...p0 }, segs, stretch: FALL_SECONDS / t, duration: FALL_SECONDS, hops, hits, warp: { step: STEP, real } };
}

/** Va juntando caídas posibles (una por llamada, ~50 ms) y elige la que
 *  menos hay que estirar o apurar para durar lo que dura. */
export class FinalePlanner {
  private plans: FinalePlan[] = [];
  private seed = (Math.random() * 1e9) | 0;
  private gen: Generator<void, FinalePlan> | null = null;
  private genFrom: V3 | null = null;

  /** Avanza el cálculo unos `budgetMs` ms desde donde está la piedra; junta
   *  hasta `max` caídas. */
  step(p0: V3, q0: THREE.Quaternion, budgetMs = 4, max = 6): void {
    const moved = (a: V3 | null) => !a || Math.hypot(p0.x - a.x, p0.y - a.y, p0.z - a.z) > 0.15;
    if (this.plans.length && moved(this.plans[0].from)) this.plans = []; // la piedra se movió: de nuevo
    if (this.gen && moved(this.genFrom)) this.gen = null;
    const t0 = performance.now();
    while (performance.now() - t0 < budgetMs) {
      if (!this.gen) {
        if (this.plans.length >= max) return;
        this.gen = planSteps(p0, q0, this.seed++);
        this.genFrom = { ...p0 };
      }
      const r = this.gen.next();
      if (r.done) {
        this.plans.push(r.value);
        this.gen = null;
      }
    }
  }

  best(p0: V3, q0: THREE.Quaternion): FinalePlan {
    // Al menos una (si no hubo tiempo de calcular ninguna, ahora).
    while (!this.plans.length || this.plans.some((p) => Math.hypot(p0.x - p.from.x, p0.y - p.from.y, p0.z - p.from.z) > 0.15))
      this.step(p0, q0, 1000, Math.max(1, this.plans.length));
    // Lo ideal: cerca del tiempo real, apenas en cámara lenta.
    const score = (p: FinalePlan) => Math.abs(Math.log(p.stretch / 1.1));
    return this.plans.reduce((a, b) => (score(b) < score(a) ? b : a));
  }
}

/** Lo que la cámara y el sonido necesitan saber de la piedra en este cuadro. */
export class Finale {
  readonly plan: FinalePlan;
  /** Tiempo real desde que empezó. */
  t = 0;
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  readonly vel = new THREE.Vector3();
  grounded = true;
  private segI = 0;
  private hitsOut: FinaleHit[] = [];

  // Cámara
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camFrom = new THREE.Vector3();
  private camFromQ = new THREE.Quaternion();
  private travel = new THREE.Vector3(1, 0, 0);
  private camStarted = false;
  private orbit = 0;
  private offset = new THREE.Vector3();
  private offsetInit = false;

  /** `plan`: uno ya calculado (desde este mismo punto), o se calcula ahora. */
  constructor(p0: V3, q0: THREE.Quaternion, plan?: FinalePlan) {
    this.plan = plan ?? planFinale(p0, q0);
    this.pos.set(p0.x, p0.y, p0.z);
    this.quat.copy(q0);
  }

  get done(): boolean {
    return this.t >= this.plan.duration;
  }

  /** Del tiempo real al del plan. */
  private planTime(t: number): number {
    const { step, real } = this.plan.warp;
    if (t <= 0) return 0;
    if (t >= real[real.length - 1]) return (real.length - 1) * step;
    let lo = 0, hi = real.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (real[m] < t) lo = m;
      else hi = m;
    }
    return (lo + (t - real[lo]) / Math.max(1e-6, real[hi] - real[lo])) * step;
  }

  /** Golpes desde la última llamada. */
  takeHits(): FinaleHit[] {
    const h = this.hitsOut;
    this.hitsOut = [];
    return h;
  }

  update(dt: number): void {
    const k = this.plan.stretch;
    const prev = this.pos.clone();
    this.t += dt;
    const tp = Math.min(this.planTime(this.t), this.plan.segs[this.plan.segs.length - 1].t1);
    const segs = this.plan.segs;
    while (this.segI < segs.length - 1 && tp >= segs[this.segI].t1) {
      const done = segs[this.segI];
      if (done.hit > 0) {
        this.hitsOut.push({
          // En tiempo real (estirado) el golpe es más suave; se oye como el del plan.
          strength: clamp(done.hit / 2.2, 0.6, 6),
          air: done.air * k,
          surface: groundAt(done.b.x, done.b.z).stone ? 'rock' : surfaceAt(done.b.x, done.b.z),
        });
      }
      this.segI++;
    }
    const sg = segs[this.segI];
    const lt = clamp(tp - sg.t0, 0, sg.t1 - sg.t0);
    if (sg.kind === 'hop') {
      const f = lt / (sg.t1 - sg.t0);
      this.pos.set(lerp(sg.a.x, sg.b.x, f), sg.a.y + sg.vy0 * lt - 0.5 * G * lt * lt, lerp(sg.a.z, sg.b.z, f));
      this.grounded = false;
    } else {
      const d = sg.v0 * lt + 0.5 * sg.accel * lt * lt;
      const f = sg.len > 1e-4 ? clamp(d / sg.len, 0, 1) : 0;
      const x = lerp(sg.a.x, sg.b.x, f), z = lerp(sg.a.z, sg.b.z, f);
      // En la cima, a la altura de donde estaba; en la ladera, sobre el suelo.
      const y = sg === segs[0] || sg === segs[1] ? sg.a.y : groundAt(x, z).y + LIFT;
      this.pos.set(x, y, z);
      this.grounded = true;
      // El temblor del principio: se mece antes de irse.
      if (sg === segs[0]) this.pos.y += Math.sin(lt * 9) * 0.015 * (lt / (sg.t1 - sg.t0));
    }
    const wl = sg.w.length();
    this.quat.copy(sg.q0);
    if (wl > 1e-6) this.quat.premultiply(new THREE.Quaternion().setFromAxisAngle(sg.w.clone().divideScalar(wl), wl * lt));
    if (dt > 0) this.vel.subVectors(this.pos, prev).divideScalar(dt);
  }

  /** Cámara: una sola toma que sigue a la piedra, suave, girando despacio a
   *  su alrededor. Arranca desde los ojos del jugador. */
  camera(cam: THREE.PerspectiveCamera, dt: number): void {
    if (!this.camStarted) {
      this.camStarted = true;
      this.camFrom.copy(cam.position);
      this.camFromQ.copy(cam.quaternion);
      this.camPos.copy(cam.position);
      this.camLook.copy(this.pos);
    }
    const t = this.t;
    // Rumbo horizontal, muy suavizado (que la cámara no salte con cada golpe).
    const hv = new THREE.Vector3(this.vel.x, 0, this.vel.z);
    if (hv.lengthSq() > 0.25) this.travel.lerp(hv.normalize(), 1 - Math.exp(-dt * 0.7)).normalize();
    const speed = Math.hypot(this.vel.x, this.vel.z);
    // Se va acercando y bajando a medida que la caída se vuelve vertiginosa;
    // al final se aleja y sube, para ver la piedra quieta en el comienzo.
    const endK = clamp((t - (this.plan.duration - 9)) / 9, 0, 1);
    const dist = lerp(lerp(9, 13, clamp(speed / 20, 0, 1)), 16, endK);
    const height = lerp(3.2, 7, endK) + clamp(speed / 20, 0, 1) * 1.5;
    this.orbit += dt * 0.09 * (1 - endK * 0.7);
    const ang = Math.sin(this.orbit) * 0.9 + 0.35; // de atrás y un poco de costado
    const back = this.travel.clone().multiplyScalar(-1).applyAxisAngle(new THREE.Vector3(0, 1, 0), ang);
    // Se suaviza dónde está la cámara respecto de la piedra (no en el mundo):
    // así no se queda atrás cuando la piedra va rápido.
    const want = back.multiplyScalar(dist);
    want.y = height;
    if (!this.offsetInit) {
      this.offset.subVectors(this.camPos, this.pos);
      this.offsetInit = true;
    }
    this.offset.lerp(want, 1 - Math.exp(-dt * 1.6));
    this.camPos.addVectors(this.pos, this.offset);
    const camFloor = heightAt(this.camPos.x, this.camPos.z) + 1.4;
    if (this.camPos.y < camFloor) this.camPos.y = camFloor;
    const look = this.pos.clone().addScaledVector(this.travel, Math.min(4, speed * 0.25));
    this.camLook.lerp(look, 1 - Math.exp(-dt * 6));

    // Del jugador a la toma, en los primeros segundos.
    const blend = THREE.MathUtils.smootherstep(t, 0.6, 4.2);
    cam.position.lerpVectors(this.camFrom, this.camPos, blend);
    const m = new THREE.Matrix4().lookAt(cam.position, this.camLook, new THREE.Vector3(0, 1, 0));
    const qLook = new THREE.Quaternion().setFromRotationMatrix(m);
    cam.quaternion.slerpQuaternions(this.camFromQ, qLook, blend);
    cam.updateMatrixWorld();
  }
}
