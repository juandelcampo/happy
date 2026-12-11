// Por dónde se sube: el camino más fácil entre dos puntos (largo y pendiente;
// esquiva `blocked`; busca hasta `m` metros afuera del rectángulo entre los dos). Lo usan el reparto de rocas y la subida simulada.
import { heightAt } from '../src/world/terrain.ts';

export type P2 = { x: number; z: number };

export function climbPath(a: P2, b: P2, blocked: (x: number, z: number) => boolean = () => false, C = 2, m = 90): P2[] | null {
  const x0 = Math.min(a.x, b.x) - m, z0 = Math.min(a.z, b.z) - m;
  const W = Math.ceil((Math.max(a.x, b.x) + m - x0) / C), H = Math.ceil((Math.max(a.z, b.z) + m - z0) / C);
  const h = new Float32Array(W * H), cost = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) h[i] = heightAt(x0 + (i % W) * C, z0 + Math.floor(i / W) * C);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, z = Math.floor(i / W);
    const gx = (h[z * W + Math.min(W - 1, x + 1)] - h[z * W + Math.max(0, x - 1)]) / (2 * C);
    const gz = (h[Math.min(H - 1, z + 1) * W + x] - h[Math.max(0, z - 1) * W + x]) / (2 * C);
    const deg = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
    cost[i] = blocked(x0 + x * C, z0 + z * C) ? Infinity : 1 + (deg / 14) ** 3;
  }
  const at = (p: P2) => Math.round((p.z - z0) / C) * W + Math.round((p.x - x0) / C);
  const s = at(a), g = at(b);
  const d = new Float64Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1);
  const q: [number, number][] = [[0, s]];
  d[s] = 0;
  const push = (v: [number, number]) => {
    let i = q.push(v) - 1;
    while (i) {
      const k = (i - 1) >> 1;
      if (q[k][0] <= q[i][0]) break;
      [q[k], q[i]] = [q[i], q[k]];
      i = k;
    }
  };
  const pop = () => {
    const r = q[0], l = q.pop()!;
    if (q.length) {
      q[0] = l;
      for (let i = 0; ; ) {
        let k = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < q.length && q[c][0] < q[k][0]) k = c;
        if (k === i) break;
        [q[k], q[i]] = [q[i], q[k]];
        i = k;
      }
    }
    return r;
  };
  while (q.length) {
    const [c, i] = pop();
    if (i === g) break;
    if (c > d[i]) continue;
    const x = i % W, z = Math.floor(i / W);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Z = z + dz;
        if ((!dx && !dz) || X < 0 || Z < 0 || X >= W || Z >= H) continue;
        const k = Z * W + X, l = Math.hypot(dx, dz) * C;
        const up = (Math.atan(Math.abs(h[k] - h[i]) / l) * 180) / Math.PI;
        const n = c + l * ((cost[i] + cost[k]) / 2 + (up / 12) ** 3);
        if (n < d[k]) {
          d[k] = n;
          from[k] = i;
          push([n, k]);
        }
      }
  }
  if (from[g] < 0) return null;
  let path: P2[] = [];
  for (let i = g; i >= 0; i = from[i]) path.push({ x: x0 + (i % W) * C, z: z0 + Math.floor(i / W) * C });
  path.reverse();
  for (let r = 0; r < 3; r++)
    path = path.map((p, k) => (k && k < path.length - 1 ? { x: (path[k - 1].x + 2 * p.x + path[k + 1].x) / 4, z: (path[k - 1].z + 2 * p.z + path[k + 1].z) / 4 } : p));
  // Un punto por metro.
  const out: P2[] = [path[0]];
  let left = 1;
  for (let k = 0; k + 1 < path.length; k++) {
    const p = path[k], n = path[k + 1], l = Math.hypot(n.x - p.x, n.z - p.z);
    let t = left;
    for (; t <= l; t += 1) out.push({ x: p.x + ((n.x - p.x) * t) / l, z: p.z + ((n.z - p.z) * t) / l });
    left = t - l;
  }
  return out;
}
