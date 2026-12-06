// Sombras de nubes (la ladera): nubes altas sueltas que tapan el sol a ratos.
// No se ven las nubes; se ven sus sombras, manchas grandes que corren con el
// viento por la montaña y el desierto de abajo.
//
// La misma cuenta acá y en el shader del terreno. Donde está el jugador, el
// sol entero baja (WeatherFx): así la piedra, los brazos y lo que tiene cerca
// quedan en la sombra con él. El terreno dibuja la diferencia con ese lugar:
// lejos, la mancha que se acerca o el sol que vuelve.

import * as THREE from 'three';

/** Altura a la que andan las nubes (m): de ahí se corre la sombra según el sol. */
const CLOUD_Y = 420;
/** Cuánta luz tapa una nube (0..1). */
const DARK = 0.72;

/** Lo que comparte el shader del terreno: cuánta sombra hay, el corrimiento y el sol. */
export const cloudShadowUniforms = {
  csAmount: { value: 0 },
  csDrift: { value: new THREE.Vector2() },
  csSun: { value: new THREE.Vector3(0, 1, 0) },
  csHere: { value: 1 },
  csNoise: { value: null as THREE.Texture | null },
};

// El ruido de las nubes: una textura chica al azar, leída a tres escalas y
// giros distintos (no se repite a la vista). La misma lectura acá y en los
// shaders, para que la sombra caiga justo debajo de su nube.
const NT = 128;
const NOISE = new Uint8Array(NT * NT);
{
  let a = 0x9e3779b9;
  for (let i = 0; i < NOISE.length; i++) {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    NOISE[i] = ((t ^ (t >>> 14)) >>> 0) % 256;
  }
}
const noiseTex = new THREE.DataTexture(NOISE, NT, NT, THREE.RedFormat, THREE.UnsignedByteType);
noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
noiseTex.magFilter = noiseTex.minFilter = THREE.LinearFilter;
noiseTex.needsUpdate = true;
cloudShadowUniforms.csNoise.value = noiseTex;

/** Las tres lecturas: escala (m por celda), giro, corrimiento, peso. */
const OCT = [
  { cell: 26, c: 1, s: 0, ox: 0, oz: 0, w: 0.55 },
  { cell: 11, c: 0.8, s: 0.6, ox: 37.3, oz: 11.9, w: 0.3 },
  { cell: 4.6, c: -0.6, s: 0.8, ox: 5.1, oz: 71.7, w: 0.15 },
] as const;

function tex(u: number, v: number): number {
  const x = u - 0.5, y = v - 0.5;
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const at = (i: number, j: number) => NOISE[(((j % NT) + NT) % NT) * NT + (((i % NT) + NT) % NT)] / 255;
  return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
}

function density(px: number, pz: number): number {
  let n = 0;
  for (const o of OCT) n += o.w * tex((px * o.c - pz * o.s) / o.cell + o.ox, (px * o.s + pz * o.c) / o.cell + o.oz);
  return n;
}

/** 0..1: cuánto cubre la nube sobre (x, z), con el corrimiento del viento. */
function cover(x: number, z: number, y: number, drift: THREE.Vector2, sun: THREE.Vector3): number {
  const sy = Math.max(sun.y, 0.2);
  const k = (CLOUD_Y - y) / sy;
  return THREE.MathUtils.smoothstep(density(x + sun.x * k - drift.x, z + sun.z * k - drift.y), LO, HI);
}

/** Dónde empieza la nube y dónde es entera (de la densidad 0..1). */
const LO = 0.515;
const HI = 0.6;

const densityGlsl = /* glsl */ `
uniform sampler2D csNoise;
float csDensity(vec2 p) {
  float n = 0.0;
${OCT.map((o) => `  n += ${o.w.toFixed(3)} * texture2D(csNoise, (vec2(dot(p, vec2(${o.c.toFixed(3)}, ${(-o.s).toFixed(3)})), dot(p, vec2(${o.s.toFixed(3)}, ${o.c.toFixed(3)}))) / ${o.cell.toFixed(2)} + vec2(${o.ox.toFixed(2)}, ${o.oz.toFixed(2)})) / ${NT}.0).r;`).join('\n')}
  return n;
}`;

/** La luz del sol que llega a (x, y, z): 1 sin nube, menos debajo de una. */
export function cloudLight(x: number, y: number, z: number): number {
  const u = cloudShadowUniforms;
  if (u.csAmount.value <= 0.001) return 1;
  return 1 - u.csAmount.value * DARK * cover(x, z, y, u.csDrift.value, u.csSun.value);
}

/** Lo mismo en GLSL (necesita `vec3 wp`, la posición en el mundo). */
export const cloudShadowGlsl = /* glsl */ `
uniform float csAmount;
uniform vec2 csDrift;
uniform vec3 csSun;
uniform float csHere;
${densityGlsl}
float cloudLight(vec3 wp) {
  if (csAmount <= 0.001) return 1.0;
  float sy = max(csSun.y, 0.2);
  float k = (${CLOUD_Y.toFixed(1)} - wp.y) / sy;
  vec2 p = wp.xz + csSun.xz * k - csDrift;
  return 1.0 - csAmount * ${DARK.toFixed(2)} * smoothstep(${LO}, ${HI}, csDensity(p));
}`;

/**
 * Las nubes mismas, allá arriba (a CLOUD_Y): la misma cuenta que las
 * sombras, sin correrla por el sol (la sombra cae de acá, en la dirección
 * del sol). El borde, deshilachado con un poco de ruido; adentro, más
 * gruesas y más grises abajo. Siguen a la cámara; lejos se funden con el aire.
 */
export class CloudLayer {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private white = new THREE.Color();

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { ...cloudShadowUniforms, tint: { value: new THREE.Color() }, camXZ: { value: new THREE.Vector2() } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float csAmount;
        uniform vec2 csDrift;
        uniform vec3 tint;
        uniform vec2 camXZ;
        varying vec3 vW;
        ${densityGlsl}
        void main() {
          vec2 p = vW.xz - csDrift;
          float n = csDensity(p);
          float c = smoothstep(${LO - 0.03}, ${HI + 0.02}, n);
          float dense = smoothstep(${HI}, ${HI + 0.12}, n);
          vec3 col = tint * mix(1.25, 0.8, dense);
          float far = 1.0 - smoothstep(500.0, 1050.0, distance(vW.xz, camXZ));
          gl_FragColor = vec4(col, c * csAmount * 0.9 * far);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }

  /** Por cuadro: sobre la cámara, con el color del aire. */
  update(cam: THREE.Vector3, air: THREE.Color): void {
    this.mesh.visible = cloudShadowUniforms.csAmount.value > 0.001;
    this.mesh.position.set(cam.x, CLOUD_Y, cam.z);
    this.mat.uniforms.camXZ.value.set(cam.x, cam.z);
    // Más blancas que el aire (les pega el sol de arriba), con su misma luz.
    const lum = air.r * 0.3 + air.g * 0.59 + air.b * 0.11;
    this.mat.uniforms.tint.value.copy(air).lerp(this.white.setScalar(lum * 1.35), 0.55);
  }
}
