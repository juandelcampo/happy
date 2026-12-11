// Reparte las rocas por la montaña (src/world/rockPlaces.gen.ts).
//
// En el camino, afloramientos que salen de la pared, cierran parte del paso y dejan un hueco. Las
// demás, por las laderas de alrededor, más al pie de lo empinado (de donde
// cayeron), con sus fragmentos. Lejos de rellanos, columnas, escalones, el
// bebé y la cima. Al final comprueba que se pueda seguir subiendo.
//
// Uso: node --experimental-strip-types tools/scatter-rocks.ts
import fs from 'node:fs';
import { BEACH_ROCKS } from '../src/world/beachRocks.gen.ts';
import { type RockBody, type RockPlace, fromPrint, rockBody } from '../src/world/rocks.ts';
import { groundSlope, heightAt, setTerrain } from '../src/world/terrain.ts';
import { type Mound, addMound, setMounds } from '../src/world/mounds.ts';
import { type P2, climbPath } from './climb-path.ts';
import { realMountain } from './real-mountain.ts';

const { T } = await realMountain(true);
setTerrain(T);
setMounds([]);
const mounds: Mound[] = [];
let seed = 20261210;
const rnd = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;
const between = (a: number, b: number) => a + (b - a) * rnd();

// Donde no va ninguna: [x, z, m].
const keep: [number, number, number][] = [[T.start.x, T.start.z, 19], [T.summit!.x, T.summit!.z, 34]];
for (const l of T.landings) keep.push([l.x, l.z, 13]);
for (const s of T.steps ?? []) keep.push([s.x, s.z, 15]);
for (const p of T.places ?? []) {
  if ('x' in p.at) keep.push([p.at.x, p.at.z, p.key === 'stoneBaby' ? 24 : 6]);
  for (const b of p.blocks ?? []) keep.push([b.x, b.z, b.r + 7]);
}
const allowed = (x: number, z: number, r: number) => keep.every((k) => Math.hypot(k[0] - x, k[1] - z) > k[2] + r);

const bodies: RockBody[] = [];
/** m entre el borde de una roca y un punto. */
const gap = (b: RockBody, x: number, z: number) => Math.min(Infinity, ...b.prints.map((p) => fromPrint(p, x, z).d));
const apart = (a: RockBody, b: RockBody) => Math.min(...a.prints.flat().map(([x, z]) => gap(b, x, z)), ...b.prints.flat().map(([x, z]) => gap(a, x, z)));
const clear = (b: RockBody, m: number) => bodies.every((o) => Math.hypot(o.x - b.x, o.z - b.z) > o.r + b.r + m || apart(o, b) > m);

/** Las bajas y alargadas, que pueden asomar del suelo. Las verticales, solo como cascote: paradas parecen conos. */
const LOW = BEACH_ROCKS.map((_, i) => i).filter((i) => BEACH_ROCKS[i].pack > 1 && BEACH_ROCKS[i].size[1] / Math.max(BEACH_ROCKS[i].size[0], BEACH_ROCKS[i].size[2]) < 0.41);
const ALL = BEACH_ROCKS.map((_, i) => i);
let last = -1;
/** Una al azar de `from`, de `wide` m de largo, agrandada hasta `most` veces. */
function pick(wide: number, from: number[], most: number): [number, number] | null {
  for (let t = 0; t < 30; t++) {
    const id = from[Math.floor(rnd() * from.length)];
    if (id === last) continue;
    const s = BEACH_ROCKS[id].size, k = wide / Math.max(s[0], s[2]);
    if (k > most) continue;
    last = id;
    return [id, +k.toFixed(2)];
  }
  return null;
}
const longOf = (id: number, s: number) => Math.max(BEACH_ROCKS[id].size[0], BEACH_ROCKS[id].size[2]) * s;
/** El giro que la deja a lo largo de (dx, dz), para un lado o para el otro. */
function lying(id: number, dx: number, dz: number, loose: number): number {
  const [sx, , sz] = BEACH_ROCKS[id].size;
  const y = (sx > sz ? Math.atan2(-dz, dx) : Math.atan2(dx, dz)) + (rnd() < 0.5 ? Math.PI : 0) + between(-loose, loose);
  return +y.toFixed(2);
}
/** La tierra que se le junta. */
const moundOf = (b: RockBody): Mound => {
  const w = longOf(b.place[2], b.place[3]);
  return [b.x, b.z, +(w * 1.05).toFixed(1), +(w * 0.085).toFixed(2)];
};

/** Un ancho entre `a` y `b` m, como rompe la roca: muchas chicas, pocas grandes. */
const broken = (a: number, b: number, few = 1.7) => a * (b / a) ** (rnd() ** few);

/** m libres (con pendiente que se puede) desde el eje hacia un costado. */
function room(p: P2, nx: number, nz: number, side: number): number {
  for (let t = 1; t < 24; t++) if (groundSlope(p.x + nx * side * t, p.z + nz * side * t, 1.5).deg > 24) return t;
  return 24;
}

// Los afloramientos: espinazos de roca baja que salen de la pared, cruzan el
// paso más fácil y se hunden en el suelo; hay que ir a buscar la punta (Juan,
// 2026-12-10: que impidan pasar por ciertos lugares, pero que sean parte del
// paisaje). Donde no hay pared cerca, no van: quedaban puestos.
const stops: P2[] = [{ x: T.start.x, z: T.start.z }, ...T.landings, T.summit!];
const legs: P2[][] = [];
/** m que necesita la piedra entre su centro y una roca, con algo de aire. */
const BODY = 1.7;
const shut = (list: RockBody[], m: number) => (x: number, z: number) => list.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + m && gap(b, x, z) < m);
let gates = 0;
for (let i = 0; i + 1 < stops.length; i++) {
  const path = climbPath(stops[i], stops[i + 1])!;
  legs.push(path);
  // El último tramo a la cima, en calma.
  const end = i === stops.length - 2 ? path.length - 75 : path.length - 24;
  let made = 0;
  for (let d = between(26, 44); d < end; ) {
    const k = Math.floor(d), p = path[k], n = path[Math.min(path.length - 1, k + 4)], l = Math.hypot(n.x - p.x, n.z - p.z) || 1;
    const nx = -(n.z - p.z) / l, nz = (n.x - p.x) / l;
    // Baja del lado de la ladera; a veces sale del de abajo, y se pasa por arriba.
    const high = heightAt(p.x + nx * 7, p.z + nz * 7) > heightAt(p.x - nx * 7, p.z - nz * 7) ? 1 : -1;
    let done = false;
    for (let t = 0; t < 26 && !done; t++) {
      const side = rnd() < 0.75 ? high : -high;
      const wall = room(p, nx, nz, side);
      if (wall > 21) continue;
      const reach = wall + 3, past = between(0.5, 4);
      // La veta: en diagonal y apenas curva; todas las rocas la siguen.
      const slant = between(-0.7, 0.7), bend = between(-0.025, 0.025);
      const where = (at: number): [number, number] => {
        const along = slant * at + bend * at * at;
        return [p.x + nx * side * at + nz * along, p.z + nz * side * at - nx * along];
      };
      const group: RockPlace[] = [];
      let ok = true;
      for (let at = reach; at > -past; ) {
        const u = (at + past) / (reach + past); // 1 en la pared, 0 en la punta
        const got = pick((4 + 5 * u) * between(0.8, 1.25), LOW, 1.45);
        if (!got) continue;
        const wide = longOf(got[0], got[1]), [x0, z0] = where(at), [x1, z1] = where(at - 1);
        const l1 = Math.hypot(x1 - x0, z1 - z0), ox = between(-0.5, 0.5);
        const x = x0 - ((z1 - z0) / l1) * ox, z = z0 + ((x1 - x0) / l1) * ox;
        if (!allowed(x, z, wide * 0.4)) {
          ok = false;
          break;
        }
        // Cada vez más hundidas hacia la punta.
        const sink = between(0.26, 0.36) + 0.16 * (1 - u) ** 2;
        group.push([+x.toFixed(1), +z.toFixed(1), got[0], got[1], lying(got[0], x1 - x0, z1 - z0, 0.28), +sink.toFixed(2)]);
        // Encimadas: un solo cuerpo, sin aire en el medio.
        at -= (wide * between(0.4, 0.55)) / Math.hypot(1, slant);
      }
      if (!ok || group.length < 3) continue;
      const list = group.map(rockBody);
      if (list.some((b, j) => j > 0 && apart(b, list[j - 1]) > 0.1)) continue;
      if (list.some((b) => !clear(b, 9))) continue;
      const block = shut(list.filter((b) => b.top > 1), BODY);
      if (!path.slice(Math.max(0, k - 12), k + 12).some((q) => block(q.x, q.z))) continue;
      // El rodeo: que exista, que no sea a pique ni larguísimo, y que se note.
      const a = path[Math.max(0, k - 22)], b = path[Math.min(path.length - 1, k + 22)], all = [...bodies, ...list];
      const round = climbPath(a, b, shut(all, BODY), 1);
      if (!round || round.length > 44 + 26) continue;
      if (round.some((q) => groundSlope(q.x, q.z, 1.5).deg > 27)) continue;
      const aside = Math.max(...round.map((q) => Math.min(...path.slice(Math.max(0, k - 22), k + 23).map((o) => Math.hypot(o.x - q.x, o.z - q.z)))));
      if (aside < 2.5) continue;
      bodies.push(...list);
      for (const b of list) {
        mounds.push(moundOf(b));
        addMound(moundOf(b));
      }
      gates++;
      made++;
      done = true;
    }
    // Despareja: a veces dos seguidos, a veces un buen rato sin nada.
    d += done ? between(42, 95) : 6;
  }
  console.log(`tramo ${i} → ${i + 1}: ${made} afloramientos en ${path.length} m`);
}
const onWay = bodies.length;

// Las de alrededor: lo mismo, sueltas o de a dos o tres, donde la ladera se
// empina; las enormes lejos del paso.
const way = legs.flat();
const toWay = (x: number, z: number) => way.reduce((m, p) => Math.min(m, Math.hypot(p.x - x, p.z - z)), Infinity);
const HUGE = 14, AROUND = 70;
for (let t = 0, n = 0; t < 60000 && n < AROUND; t++) {
  const huge = n < HUGE;
  const c = way[Math.floor(rnd() * way.length)], a = rnd() * 6.28, d0 = huge ? between(24, 75) : 10 + 70 * rnd() ** 1.4;
  const x = c.x + Math.cos(a) * d0, z = c.z + Math.sin(a) * d0;
  const near = toWay(x, z);
  if (near < (huge ? 22 : 9) || !allowed(x, z, huge ? 8 : 3)) continue;
  const g = groundSlope(x, z, 3);
  // En lo parejo, no: al pie de lo empinado o donde la ladera ya se quiebra.
  const above = (Math.atan((heightAt(x - g.downX * 14, z - g.downZ * 14) - heightAt(x, z)) / 14) * 180) / Math.PI;
  if (g.deg > 36 || Math.max(above, g.deg) < 17) continue;
  // La veta, a lo largo de la ladera.
  const dx = -g.downZ, dz = g.downX, list: RockPlace[] = [];
  const main = huge ? between(11, 16) : broken(2.6, near > 16 ? 10 : 7, 1.1);
  for (let k = 0, at = 0; k < (huge ? 2 : 1 + Math.floor(rnd() * 3)); k++) {
    const wide = main * (k ? between(0.35, 0.7) : 1), got = pick(wide, LOW, huge || near > 25 ? 2.4 : 1.45);
    if (!got) break;
    if (k) at += (k % 2 ? 1 : -1) * (main * 0.45 + wide * 0.2) * (k > 1 ? 1.9 : 1);
    const X = x + dx * at + g.downX * between(-0.12, 0.12) * main, Z = z + dz * at + g.downZ * between(-0.12, 0.12) * main;
    list.push([+X.toFixed(1), +Z.toFixed(1), got[0], got[1], lying(got[0], dx, dz, 0.3), +between(0.3, 0.46).toFixed(2)]);
  }
  const made = list.map(rockBody);
  if (!made.length || made.some((b) => b.top < 0.4 || toWay(b.x, b.z) < b.r + 5 || !clear(b, near > 18 ? 3 : 6))) continue;
  bodies.push(...made);
  for (const b of made) {
    mounds.push(moundOf(b));
    addMound(moundOf(b));
  }
  n++;
}
const whole = bodies.length;

// Lo que se les fue partiendo: fragmentos al pie, más del lado de abajo y más
// chicos cuanto más lejos. No todas tienen. Pegados a la roca: que no sean
// otro estorbo en el paso.
for (const b of bodies.slice(0, whole)) {
  if (b.r < 1.2 || rnd() < 0.45) continue;
  const g = groundSlope(b.x, b.z, b.r), down = Math.atan2(g.downZ, g.downX);
  const tight = toWay(b.x, b.z) < b.r + 7;
  const n = Math.round(between(1, 2 + Math.min(4, b.r)));
  for (let i = 0, t = 0; i < n && t < 60; t++) {
    const a = down + (rnd() + rnd() + rnd() - 1.5) * 2.4, far = rnd() ** 1.8 * (tight ? 0.7 : b.r * 0.9 + 1);
    const wide = broken(0.25, Math.min(1.3, b.r * 0.3), 1.5) * (1 - 0.35 * Math.min(1, far / (b.r + 1)));
    // Desde afuera hacia la roca, hasta quedar a `far` m de su borde.
    let d = b.r + 3;
    while (d > 0.3 && gap(b, b.x + Math.cos(a) * d, b.z + Math.sin(a) * d) > far + wide * 0.4) d -= 0.1;
    const x = b.x + Math.cos(a) * d, z = b.z + Math.sin(a) * d;
    if (!allowed(x, z, 0) || (tight && toWay(x, z) < 1.6 + wide)) continue;
    const got = pick(wide, ALL, 1.3);
    if (!got) continue;
    const f = rockBody([+x.toFixed(2), +z.toFixed(2), got[0], got[1], +between(0, 6.28).toFixed(2), +between(0.3, 0.5).toFixed(2)]);
    if (bodies.slice(whole).some((o) => Math.hypot(o.x - f.x, o.z - f.z) < (o.r + f.r) * 0.7)) continue;
    bodies.push(f);
    i++;
  }
}

// Con toda la tierra ya juntada.
bodies.splice(0, bodies.length, ...bodies.map((b) => rockBody(b.place)));

// ¿Se puede seguir subiendo? Con la piedra (0,9 m) y algo de aire.
legs.forEach((was, i) => {
  const now = climbPath(stops[i], stops[i + 1], (x, z) => bodies.some((b) => b.prints.length > 0 && Math.hypot(b.x - x, b.z - z) < b.r + 1.7 && gap(b, x, z) < 1.7), 1);
  if (!now) throw new Error(`tramo ${i}: las rocas lo cierran`);
  console.log(`tramo ${i} → ${i + 1}: de ${was.length} a ${now.length} m, rodeando`);
});
const rows = bodies.map((b, i) => `${i === onWay ? '  // Las de alrededor.\n' : i === whole ? '  // Los fragmentos.\n' : ''}  [${b.place.join(', ')}],`);
fs.writeFileSync(
  new URL('../src/world/rockPlaces.gen.ts', import.meta.url),
  `// Repartidas por tools/scatter-rocks.ts mirando el terreno. Se puede tocar a mano,\n// pero volver a correrlo lo pisa.\n\nimport type { Mound } from './mounds.ts';\nimport type { RockPlace } from './rocks.ts';\n\n/** [x, z, cuál (BEACH_ROCKS), escala, giro (rad), hundida (fracción)] */\nexport const ROCK_PLACES: RockPlace[] = [\n  // Los afloramientos.\n${rows.join('\n')}\n];\n\n/** La tierra que se les junta: [x, z, radio, alto] (m). */\nexport const ROCK_MOUNDS: Mound[] = [\n${mounds.map((m) => `  [${m.join(', ')}],`).join('\n')}\n];\n`,
);
const sizes = bodies.map((b) => Math.max(BEACH_ROCKS[b.place[2]].size[0], BEACH_ROCKS[b.place[2]].size[2]) * b.place[3]);
const count = (a: number, b: number) => sizes.filter((v) => v >= a && v < b).length;
console.log(`${bodies.length} rocas: ${onWay} en ${gates} afloramientos, ${whole - onWay} alrededor, ${bodies.length - whole} fragmentos`);
console.log(`de ancho: ${count(0, 1)} de menos de 1 m, ${count(1, 2.5)} de 1 a 2,5, ${count(2.5, 6)} de 2,5 a 6, ${count(6, 11)} de 6 a 11, ${count(11, 99)} de más`);
