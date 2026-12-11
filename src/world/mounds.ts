// La tierra que se junta contra las rocas (rocks.ts): lomas bajas y anchas,
// para que asomen del suelo y no parezcan apoyadas. Es parte de la altura del
// terreno: se pisa y se ve.

/** [x, z, radio (m), alto (m)] */
export type Mound = [number, number, number, number];

const ZONE = 32;
const zone = (i: number, j: number) => i * 4096 + j;
let zones = new Map<number, Mound[]>();

export function addMound(m: Mound): void {
  const [x, z, r] = m;
  for (let i = Math.floor((x - r) / ZONE); i <= Math.floor((x + r) / ZONE); i++)
    for (let j = Math.floor((z - r) / ZONE); j <= Math.floor((z + r) / ZONE); j++) {
      const list = zones.get(zone(i, j));
      if (list) list.push(m);
      else zones.set(zone(i, j), [m]);
    }
}

export function setMounds(list: Mound[]): void {
  zones = new Map();
  list.forEach(addMound);
}

/** m que sube el suelo en (x, z). */
export function moundHeight(x: number, z: number): number {
  const list = zones.get(zone(Math.floor(x / ZONE), Math.floor(z / ZONE)));
  if (!list) return 0;
  // Las que se tocan se funden en una sola, sin sumar de más ni dejar pliegues.
  let sum = 0;
  for (const [mx, mz, r, h] of list) {
    const d2 = ((x - mx) ** 2 + (z - mz) ** 2) / (r * r);
    if (d2 < 1) sum += (h * (1 - d2) ** 2) ** 3;
  }
  return Math.cbrt(sum);
}
