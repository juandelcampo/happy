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
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tColor, vUv).rgb;
  float d = distance(vUv, vec2(0.5)) * 1.41;
  // Desmayo: desenfoque, más hacia los bordes.
  if (faint > 0.001) {
    float r = faint * (0.002 + 0.012 * d);
    vec3 acc = c;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      acc += texture2D(tColor, vUv + vec2(cos(a), sin(a) * 1.4) * r).rgb;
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
}`;

export class Post {
  desat = 0;
  vignette = 0;
  white = 0;
  black = 0;
  /** 0..1: la vista se nubla (cansancio). */
  faint = 0;

  private main: THREE.WebGLRenderTarget;
  private rockOnly: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;

  constructor(private renderer: THREE.WebGLRenderer) {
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
        useMask: { value: 0 },
        faint: { value: 0 },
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
    u.useMask.value = useMask ? 1 : 0;
    u.faint.value = this.faint;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
