// Un único pase de posprocesado: desaturación (salvo la piedra), viñeta,
// la vista que se nubla por el cansancio (como cuando baja la presión) y
// fundido a blanco. Acá también irán el grano fílmico y la viñeta suave
// permanente del hito 3.
//
// La piedra se excluye comparando profundidades: la escena completa y la
// piedra sola. Donde coinciden, el píxel es de la piedra y se ve. El render
// de la piedra sola se hace solo cuando hace falta (correa activa).

import * as THREE from 'three';
import type { CloudSea } from '../world/cloudSea.ts';
import type { Profiler } from '../debug/profiler.ts';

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
uniform float spots;  // 0..1: puntitos negros (antes de desmayarse)
uniform float time;
uniform float aspect;
uniform float iris;   // radio del círculo (en altos de pantalla); afuera, negro
// Mar de nubes (ver cloudSea.ts)
uniform float cloudOn;
uniform sampler2D tCloud;
uniform mat4 invProj;
uniform mat4 camWorld;
uniform vec3 camPos;
uniform float cBot;
uniform float cTop;
uniform float cScale;
uniform vec2 cDrift;
uniform vec3 cTint;
uniform vec3 cHaze;
uniform float pixAng; // radianes por píxel (para elegir el nivel de la textura)
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Puntitos negros, como antes de desmayarse: cada celda de una grilla puede
// tener uno, que aparece y se va despacio (segundos, nunca un parpadeo) y
// baja apenas, como lo que flota en el ojo. Más y más grandes con spots.
float blackSpots(vec2 uv) {
  float k = 0.0;
  for (int L = 0; L < 2; L++) {
    float cells = L == 0 ? 6.0 : 11.0;
    vec2 g = vec2(uv.x * aspect, uv.y) * cells;
    vec2 id = floor(g);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 c = id + vec2(float(i), float(j));
      float h = hash(c + float(L) * 17.3);
      if (h > spots * (L == 0 ? 0.3 : 0.22)) continue;
      float period = 2.5 + 3.0 * hash(c + 5.1);
      float ph = fract(time / period + hash(c + 9.7));
      float life = sin(3.14159 * ph);
      life *= life;
      vec2 at = c + vec2(hash(c + 2.3), hash(c + 7.9)) * 0.8 + 0.1;
      at.y -= ph * 0.35; // baja de a poco mientras dura
      float r = (L == 0 ? 0.2 : 0.13) * (0.6 + 0.8 * spots) * (0.7 + 0.6 * hash(c + 3.3));
      float d = length(g - at);
      k = max(k, life * (1.0 - smoothstep(r * 0.1, r, d)));
    }
  }
  return k;
}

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

float cloudNoise(vec2 xz, float h, float lod) {
  // Lo de arriba deriva más rápido: los jirones se corren sobre la base.
  vec2 d = cDrift * (1.0 + 0.8 * h) + h * vec2(0.11, 0.07);
  vec2 uv = xz / cScale + d;
  return textureLod(tCloud, uv, lod).r * 0.65
       + textureLod(tCloud, uv * 0.31 + vec2(0.17, 0.53) - d * 0.4, max(0.0, lod - 1.69)).r * 0.35;
}

// Recorre la franja de nubes desde la cámara hasta lo que haya en el píxel.
// Devuelve el color que suma la nube (rgb) y cuánto se sigue viendo detrás (a).
// La densidad varía de forma continua con la altura: no hay capas ni bordes.
vec4 cloudSea(vec2 uv, float depth) {
  vec4 vp = invProj * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vp.xyz /= vp.w;
  float sceneT = depth >= 0.999999 ? 1e6 : length(vp.xyz);
  vec3 dir = normalize((camWorld * vec4(vp.xyz, 0.0)).xyz);
  float tMax = min(sceneT, 2600.0);
  vec3 acc = vec3(0.0);
  float T = 1.0;
  // Arriba del banco se ve; adentro y abajo manda la niebla de la escena.
  float camShow = smoothstep(cBot - 1.0, cBot + 5.0, camPos.y);
  float dy = abs(dir.y) < 1e-5 ? 1e-5 : dir.y;
  float ta = (cBot - camPos.y) / dy, tb = (cTop - camPos.y) / dy;
  float t0 = max(min(ta, tb), 0.0), t1 = min(max(ta, tb), tMax);
  if (t1 > t0) {
    const int N = 28;
    float dt = (t1 - t0) / float(N);
    // Cada píxel empieza en otro punto del paso: sin bandas, apenas grano.
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float texel = cScale / 256.0;
    for (int i = 0; i < N; i++) {
      float t = t0 + (float(i) + j) * dt;
      vec3 p = camPos + dir * t;
      float h = clamp((p.y - cBot) / (cTop - cBot), 0.0, 1.0);
      float lod = log2(max(1.0, t * pixAng / (texel * max(abs(dir.y), 0.15))));
      float n = cloudNoise(p.xz, h, lod);
      // Abajo cubre todo; al subir hace falta más ruido para que haya nube.
      float th = mix(-1.0, 0.25, smoothstep(0.0, 0.25, h)) + 0.3 * smoothstep(0.25, 1.0, h);
      float sig = smoothstep(th, th + 0.28, n) * mix(1.0, 0.3, smoothstep(0.0, 0.4, h));
      // Cerca de la cámara se abre, y solo cuenta lo que está por debajo de ella.
      sig *= smoothstep(3.0, 30.0, t) * smoothstep(p.y - 1.0, p.y + 5.0, camPos.y);
      float a = 1.0 - exp(-sig * dt);
      vec3 col = cTint * (0.86 + 0.22 * n) * (0.92 + 0.12 * h);
      col = mix(col, cHaze, smoothstep(250.0, 2200.0, t));
      acc += T * a * col;
      T *= 1.0 - a;
      if (T < 0.004) break;
    }
  }
  // Debajo de la franja: nube cerrada y pareja (cuenta exacta, sin pasos).
  if (dir.y < 0.0 && T > 0.004) {
    float s0 = max((cBot - camPos.y) / dir.y, 0.0);
    if (tMax > s0) {
      float a = (1.0 - exp(-(tMax - s0))) * smoothstep(3.0, 30.0, s0);
      vec3 col = mix(cTint * 0.9, cHaze, smoothstep(250.0, 2200.0, s0));
      acc += T * a * col;
      T *= 1.0 - a;
    }
  }
  return vec4(acc, T) * camShow + vec4(0.0, 0.0, 0.0, 1.0 - camShow);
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
  if (cloudOn > 0.5) {
    vec4 cl = cloudSea(uv, texture2D(tSceneDepth, uv).x);
    c = c * cl.a + cl.rgb;
  }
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
  if (spots > 0.001) c *= 1.0 - 0.85 * blackSpots(vUv) * smoothstep(0.0, 0.25, spots);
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
  /** 0..1: puntitos negros en la vista (muy cansado). */
  spots = 0;

  private main: THREE.WebGLRenderTarget;
  private rockOnly: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  // Sin propiedades de parámetro (`private renderer` en el constructor):
  // Node no las entiende, y las pruebas sin navegador llegan a este archivo.
  private renderer: THREE.WebGLRenderer;
  /** Medición de desarrollo (debug/profiler.ts). */
  profiler: Profiler | null = null;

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
        spots: { value: 0 },
        time: { value: 0 },
        aspect: { value: 1 },
        cloudOn: { value: 0 },
        tCloud: { value: null },
        invProj: { value: new THREE.Matrix4() },
        camWorld: { value: new THREE.Matrix4() },
        camPos: { value: new THREE.Vector3() },
        cBot: { value: 0 },
        cTop: { value: 1 },
        cScale: { value: 80 },
        cDrift: { value: new THREE.Vector2() },
        cTint: { value: new THREE.Color() },
        cHaze: { value: new THREE.Color() },
        pixAng: { value: 0.001 },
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

  /** `clouds`: el mar de nubes que se suma sobre la escena (o ninguno). */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, clouds: CloudSea | null = null): void {
    const r = this.renderer;
    const prof = this.profiler;
    r.setRenderTarget(this.main);
    prof?.gpuBegin('scene');
    r.render(scene, camera);
    prof?.gpuEnd();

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
      prof?.gpuBegin('rockMask');
      r.clear();
      r.render(scene, camera);
      prof?.gpuEnd();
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
    u.spots.value = this.spots;
    u.time.value = performance.now() / 1000;
    u.aspect.value = r.domElement.width / Math.max(1, r.domElement.height);
    const cloudOn = !!clouds && camera.position.y > clouds.bottom - 1;
    u.cloudOn.value = cloudOn ? 1 : 0;
    if (cloudOn) {
      u.tCloud.value = clouds.tex;
      (u.invProj.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.camWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
      (u.camPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
      u.cBot.value = clouds.bottom;
      u.cTop.value = clouds.top;
      u.cScale.value = clouds.scale;
      (u.cDrift.value as THREE.Vector2).copy(clouds.drift);
      (u.cTint.value as THREE.Color).copy(clouds.tint);
      (u.cHaze.value as THREE.Color).copy(clouds.haze);
      u.pixAng.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, this.main.height) / camera.zoom;
    }
    r.setRenderTarget(null);
    prof?.gpuBegin('post');
    r.render(this.quadScene, this.quadCam);
    prof?.gpuEnd();
  }
}
