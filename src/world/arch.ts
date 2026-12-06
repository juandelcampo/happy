// El arco (massif.ts: ARCH): un puente de roca de borde a borde de la ranura
// que sube al rellano del arco, como los arcos que deja el viento en la
// arenisca. Se pasa por debajo. Grueso en los pies, que se meten en las
// paredes, más fino arriba; las capas de la piedra lo cruzan de costado.
// Una malla aparte (el terreno no puede tener nada encima del camino).

import * as THREE from 'three';
import { ARCH, TUNNEL, WINDOW } from './massif.ts';
import { PRECIP_ROOFS } from './precip.ts';
import { carvedMaterial } from './props.ts';
import { fbm, heightAt, terrain } from './terrain.ts';

const sc = (t: number, e: number) => Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** e;
const ss = (t: number, e: number) => Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** e;

interface RockArch {
  /** El medio, sobre el piso; (tx, tz): hacia donde se pasa por debajo. */
  x: number;
  z: number;
  tx: number;
  tz: number;
  /** m de costado hasta donde se meten los pies. */
  half: number;
  /** La altura del piso; el eje del arco en lo alto y en los pies (m sobre el piso). */
  base: number;
  crown: number;
  end: number;
  /** Grosor y ancho: en lo alto y cuánto más en los pies. */
  thick: [number, number];
  wide: [number, number];
  /** Cuánto relieve (1: el del arco grande). */
  rough: number;
  /** El color: dónde mirar la pared (m de costado). */
  wallAt: number;
  name: string;
  /** Bajo techo (el túnel): cuánto brillo le queda a la cara de abajo (la luz del cielo no llega). */
  under?: number;
}

export function buildArch(): THREE.Object3D | null {
  if (terrain().name !== 'montaña') return null;
  const g = new THREE.Group();
  g.add(rockArch({ x: ARCH.x, z: ARCH.z, tx: ARCH.tx, tz: ARCH.tz, half: ARCH.half, base: heightAt(ARCH.x, ARCH.z), crown: 17.5, end: 8, thick: [6.2, 4], wide: [8.5, 5], rough: 1, wallAt: 11, name: 'arco' }));
  // El dintel de la ventana de la salida: sobre la parte de adentro de la ranura.
  const W = WINDOW;
  g.add(rockArch({ x: W.x + W.dx * W.lintel, z: W.z + W.dz * W.lintel, tx: W.dx, tz: W.dz, half: 6.5, base: W.sill, crown: 11, end: 5, thick: [7, 3], wide: [7, 2], rough: 0.6, wallAt: 6, name: 'ventana' }));
  // El techo del túnel: losas de pared a pared; entre una y otra, el cielo.
  TUNNEL.slabs.forEach(([a, b], i) => {
    const m = TUNNEL.at((a + b) / 2);
    g.add(rockArch({ x: m.x, z: m.z, tx: TUNNEL.tx, tz: TUNNEL.tz, half: TUNNEL.half, base: m.h, crown: TUNNEL.crown, end: 6, thick: [4.8, 3], wide: [b - a + 1, 1.5], rough: 0.7, wallAt: 9, name: `túnel ${i + 1}`, under: 0.3 }));
  });
  return g;
}

function rockArch(A: RockArch): THREE.Mesh {
  const CROWN = A.crown, END = A.end;
  // De costado (de pared a pared).
  const nx = -A.tz, nz = A.tx;
  const h0 = A.base;
  // El eje: un arco de círculo que pasa por (0, CROWN) y (±half, END).
  const R = (A.half * A.half + (CROWN - END) ** 2) / (2 * (CROWN - END));
  const cy = CROWN - R;
  const thMax = Math.asin(Math.min(1, A.half / R)) * 1.12;
  const NU = 150, NW = 60;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NU; i++) {
    const eta = -Math.PI / 2 + (Math.PI * i) / NU;
    const cu = ss(eta, 0.3), ce = sc(eta, 0.3);
    const th = cu * thMax;
    // Más grueso y más ancho hacia los pies.
    const f = Math.abs(cu);
    const thick = A.thick[0] + A.thick[1] * f * f, wide = A.wide[0] + A.wide[1] * f * f;
    // Centro del corte y sus ejes: radial (hacia afuera del círculo) y a lo largo del camino.
    const co = R * Math.sin(th), cyy = cy + R * Math.cos(th);
    const rx = Math.sin(th), ry = Math.cos(th);
    for (let j = 0; j <= NW; j++) {
      const om = -Math.PI + (2 * Math.PI * j) / NW;
      const a = sc(om, 0.6) * ce * thick / 2; // radial
      const b = ss(om, 0.6) * ce * wide / 2; // a lo largo del camino
      let o = co + rx * a, y = cyy + ry * a;
      let wx = A.x + nx * o + A.tx * b, wz = A.z + nz * o + A.tz * b, wy = h0 + y;
      // Bultos grandes, capas horizontales que se comen de costado, y grano fino.
      const big = (fbm(wx / 11 + 11.3, wz / 11 + wy / 13, 3) - 0.5) * 4.2;
      const mid = (fbm(wx / 4 + 2.7, wz / 4 - wy / 5, 2) - 0.5) * 1.5;
      const fine = (fbm(wx / 1.9 - wy / 3, wz / 1.9 + 4.2, 2) - 0.5) * 0.7;
      const layer = -0.55 * Math.abs(Math.sin(wy / 1.2 + fbm(wx / 18, wz / 18, 2) * 3));
      const d = (big + mid) * A.rough + fine + layer;
      // Hacia afuera desde el eje (las capas comen más los costados que la panza).
      const la = a / (thick / 2), lb = b / (wide / 2);
      const l = Math.hypot(la, lb) || 1;
      const ka = (la / l) * (1 - 0.4 * Math.max(0, -la)), kb = lb / l;
      o += ka * d * rx;
      y += ka * d * ry;
      wx = A.x + nx * o + A.tx * (b + kb * d);
      wz = A.z + nz * o + A.tz * (b + kb * d);
      wy = h0 + y;
      pos.push(wx, wy, wz);
    }
  }
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NW; j++) {
      const a = i * (NW + 1) + j, b = a + NW + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (A.under !== undefined) {
    const n = g.getAttribute('normal'), col = new Float32Array(n.count * 3);
    for (let i = 0; i < n.count; i++) {
      const k = 1 - (1 - A.under) * THREE.MathUtils.smoothstep(-n.getY(i), -0.1, 0.6);
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  // El color de las paredes de la ranura, a la altura del arco.
  const rgb: [number, number, number] = [0, 0, 0], sum = [0, 0, 0];
  for (const s of [-1, 1])
    for (const u of [-6, 0, 6]) {
      const x = A.x + nx * s * A.wallAt + A.tx * u, z = A.z + nz * s * A.wallAt + A.tz * u;
      terrain().colorAt(x, z, 70, rgb, h0 + CROWN);
      for (let c = 0; c < 3; c++) sum[c] += rgb[c] / 6;
    }
  // Debajo del arco no llueve.
  PRECIP_ROOFS.push((x, z) => {
    const dx = x - A.x, dz = z - A.z;
    const u = dx * A.tx + dz * A.tz, v = dx * nx + dz * nz;
    if (Math.abs(u) > A.wide[0] / 2 - 1.5 || Math.abs(v) > A.half - 2) return null;
    return h0 + CROWN;
  });
  const mat = carvedMaterial(new THREE.Color().setRGB(sum[0], sum[1], sum[2]));
  if (A.under !== undefined) mat.vertexColors = true;
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = A.name;
  return mesh;
}

/**
 * La luz que entra por los huecos del techo del túnel: haces en el aire
 * (polvo iluminado), inclinados según dónde esté el sol, más fuertes cuanto
 * más fuerte el sol (de noche, la luna; con nubes, casi nada). Láminas
 * verticales cruzadas, sumadas, con los bordes suaves.
 */
export function buildBeams(sun: THREE.DirectionalLight): THREE.Object3D | null {
  if (terrain().name !== 'montaña') return null;
  const T = TUNNEL;
  const nx = -T.tz, nz = T.tx;
  const pos: number[] = [], uv: number[] = [];
  const idx: number[] = [];
  let yTopAll = -Infinity;
  for (let g = 0; g + 1 < T.slabs.length; g++) {
    const s0 = T.slabs[g][1], s1 = T.slabs[g + 1][0];
    const c = T.at((s0 + s1) / 2);
    const a = (s1 - s0) / 2 - 0.3, b = 4.2;
    const yTop = c.h + 12, yBot = c.h - 0.5;
    yTopAll = Math.max(yTopAll, yTop);
    const CARDS = 5;
    for (let k = 0; k < CARDS; k++) {
      const th = (k / CARDS) * Math.PI;
      const ct = Math.cos(th), st = Math.sin(th);
      // Hasta el borde del hueco en esa dirección (una elipse).
      const r = 1 / Math.hypot(ct / a, st / b);
      const dx = T.tx * ct + nx * st, dz = T.tz * ct + nz * st;
      const base = pos.length / 3;
      for (const [u, v] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
        pos.push(c.x + dx * r * u, v ? yTop : yBot, c.z + dz * r * u);
        uv.push(u, v);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const uniforms = {
    shear: { value: new THREE.Vector2() },
    yTop: { value: yTopAll },
    tint: { value: new THREE.Color() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform vec2 shear;
      uniform float yTop;
      varying vec2 vUv;
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        // La luz baja alejándose del sol.
        w.xz += shear * (yTop - w.y);
        vUv = uv;
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      varying vec2 vUv;
      varying vec3 vW;
      void main() {
        float edge = pow(max(0.0, 1.0 - vUv.x * vUv.x), 1.6);
        float vert = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.7, 1.0, vUv.y));
        // Hebras de polvo: más y menos luz a lo largo.
        float streak = 0.65 + 0.35 * sin(vUv.x * 9.0 + vW.y * 0.35 + sin(vUv.x * 23.0) * 0.8);
        gl_FragColor = vec4(tint * edge * vert * streak, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'haces';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  const dir = new THREE.Vector3();
  mesh.onBeforeRender = () => {
    dir.subVectors(sun.position, sun.target.position).normalize();
    // Con el sol bajo, la luz no llega al fondo de la ranura.
    const up = THREE.MathUtils.smoothstep(dir.y, 0.25, 0.5);
    const k = Math.max(0, Math.min(1, sun.intensity / 3)) * up;
    const h = Math.max(dir.y, 0.25);
    uniforms.shear.value.set(-dir.x / h, -dir.z / h);
    if (uniforms.shear.value.length() > 1.2) uniforms.shear.value.setLength(1.2);
    uniforms.tint.value.copy(sun.color).multiplyScalar(0.07 * k);
  };
  return mesh;
}
