// Un único pase de posprocesado: desaturación (salvo la piedra), viñeta,
// la vista que se nubla por el cansancio (como cuando baja la presión) y
// fundido a blanco. Acá también irán el grano fílmico y la viñeta suave
// permanente del hito 3.
//
// La piedra se excluye comparando profundidades: la escena completa y la
// piedra sola. Donde coinciden, el píxel es de la piedra y se ve. El render
// de la piedra sola se hace solo cuando hace falta (correa activa).

import * as THREE from 'three';

export const ROCK_LAYER = 1;

const vert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tSceneDepth;
uniform sampler2D tRockDepth;
uniform float desat;
uniform float vignette;
uniform float white;
uniform float black;
uniform float useMask;
uniform float faint;
uniform float lens;   // 0..1: gotas sobre la vista (lluvia)
uniform float time;
uniform float aspect;
uniform float iris;   // radio del círculo (en altos de pantalla); afuera, negro
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Gotas de lluvia sobre la vista: cada celda de una grilla puede tener una
// gota que aparece, se desliza hacia abajo y se seca. Devuelve cuánto se
// corre lo que se ve detrás (la gota hace de lente) y, en z, cuánto brilla
// (abajo, donde junta la luz del cielo; negativo: el borde, más oscuro).
vec3 drops(vec2 uv, float cells, float seed, float density) {
  vec2 g = vec2(uv.x * aspect, uv.y) * cells;
  vec2 id = floor(g);
  float h = hash(id + seed);
  // Cuántas celdas tienen gota: más cuanto más llueve.
  if (hash(id + seed + 13.1) > lens * density) return vec3(0.0);
  float life = fract(time * (0.05 + 0.08 * h) + h * 7.0);
  vec2 c = vec2(0.25 + 0.5 * hash(id + seed + 1.7), 0.85 - life * 0.7);
  vec2 d = fract(g) - c;
  d.y *= 0.8; // un poco alargadas hacia abajo
  float r = (0.12 + 0.14 * hash(id + seed + 5.3)) * (1.0 - life * 0.6);
  float k = smoothstep(r, r * 0.75, length(d));
  float edge = smoothstep(r * 0.6, r * 0.95, length(d)) * k;
  float glint = smoothstep(0.2, 0.9, d.y / r * -1.0) * k * (1.0 - edge);
  float fade = 1.0 - smoothstep(0.75, 1.0, life);
  return vec3(-d * k * (1.8 / cells) * fade, (k * 0.06 + glint * 0.22 - edge * 0.22) * fade);
}

void main() {
  vec2 uv = vUv;
  float rim = 0.0;
  if (lens > 0.001) {
    vec3 a = drops(vUv, 7.0, 0.0, 0.4);
    vec3 b = drops(vUv, 14.0, 31.0, 0.18);
    uv += a.xy + b.xy * 0.7;
    rim = a.z + b.z * 0.7;
  }
  vec3 c = texture2D(tColor, uv).rgb;
  c *= 1.0 + rim; // brillo abajo de la gota, borde un poco más oscuro
  float d = distance(vUv, vec2(0.5)) * 1.41;
  // Desmayo: desenfoque, más hacia los bordes.
  if (faint > 0.001) {
    float r = faint * (0.002 + 0.012 * d);
    vec3 acc = c;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      acc += texture2D(tColor, uv + vec2(cos(a), sin(a) * 1.4) * r).rgb;
    }
    c = mix(c, acc / 9.0, clamp(faint * 1.3, 0.0, 1.0));
  }
  float isRock = 0.0;
  if (useMask > 0.5) {
    float rd = texture2D(tRockDepth, vUv).x;
    float sd = texture2D(tSceneDepth, vUv).x;
    isRock = (rd < 1.0 && rd <= sd + 0.00002) ? 1.0 : 0.0;
  }
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(l), desat * (1.0 - isRock));
  c *= 1.0 - smoothstep(0.45, 1.05, d) * vignette;
  // Desmayo: pierde el color, se apaga y se cierra en túnel.
  float lf = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(lf) * 0.92, faint * 0.75);
  c *= 1.0 - smoothstep(0.1, 0.95, d) * faint * 0.92;
  c *= 1.0 - 0.3 * faint;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), white);
  gl_FragColor.rgb *= 1.0 - black;
  // El iris (como al final de las películas mudas): negro fuera del círculo.
  float id = length((vUv - 0.5) * vec2(aspect, 1.0));
  gl_FragColor.rgb *= 1.0 - smoothstep(iris - 0.0015, iris + 0.0015, id);
}`;

export class Post {
  desat = 0;
  vignette = 0;
  white = 0;
  black = 0;
  /** Radio del iris en altos de pantalla (grande = sin iris). */
  iris = 9;
  /** 0..1: la vista se nubla (cansancio). */
  faint = 0;
  /** 0..1: gotas de lluvia sobre la vista. */
  lens = 0;

  private main: THREE.WebGLRenderTarget;
  private rockOnly: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  // Sin propiedades de parámetro (`private renderer` en el constructor):
  // Node no las entiende, y las pruebas sin navegador llegan a este archivo.
  private renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.main = this.makeTarget(true);
    this.rockOnly = this.makeTarget(false);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tColor: { value: this.main.texture },
        tSceneDepth: { value: this.main.depthTexture },
        tRockDepth: { value: this.rockOnly.depthTexture },
        desat: { value: 0 },
        vignette: { value: 0 },
        white: { value: 0 },
        black: { value: 0 },
        iris: { value: 9 },
        useMask: { value: 0 },
        faint: { value: 0 },
        lens: { value: 0 },
        time: { value: 0 },
        aspect: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  private makeTarget(hdr: boolean): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(1, 1, {
      type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: true,
    });
    rt.depthTexture = new THREE.DepthTexture(1, 1);
    return rt;
  }

  setSize(w: number, h: number): void {
    this.main.setSize(w, h);
    this.rockOnly.setSize(w, h);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const r = this.renderer;
    r.setRenderTarget(this.main);
    r.render(scene, camera);

    const useMask = this.desat > 0.005;
    if (useMask) {
      // Solo la piedra, para la máscara. Sin recalcular sombras.
      const layers = camera.layers.mask;
      const bg = scene.background;
      const autoShadow = r.shadowMap.autoUpdate;
      r.shadowMap.autoUpdate = false;
      scene.background = null;
      camera.layers.set(ROCK_LAYER);
      r.setRenderTarget(this.rockOnly);
      r.clear();
      r.render(scene, camera);
      camera.layers.mask = layers;
      scene.background = bg;
      r.shadowMap.autoUpdate = autoShadow;
    }

    const u = this.mat.uniforms;
    u.desat.value = this.desat;
    u.vignette.value = this.vignette;
    u.white.value = this.white;
    u.black.value = this.black;
    u.iris.value = this.iris;
    u.useMask.value = useMask ? 1 : 0;
    u.faint.value = this.faint;
    u.lens.value = this.lens;
    u.time.value = performance.now() / 1000;
    u.aspect.value = r.domElement.width / Math.max(1, r.domElement.height);
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
