// El mar de nubes visto desde arriba: varias capas finas apiladas en vez de
// un plano. Donde el terreno asoma, las capas lo van tapando de a poco (un
// borde difuso, no un corte), y cada una deriva despacio a su velocidad.
// Arriba del todo quedan jirones sueltos. Cuesta poco: unos planos con una
// textura, sin niebla ni luz.

import * as THREE from 'three';

const LAYERS = 6;
/** Separación entre capas (m): de la base del mar al tope del banco. */
const SPACING = 1.8;

const vert = /* glsl */ `
varying vec2 vXZ;
varying float vDist;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vXZ = wp.xz;
  vDist = distance(wp.xyz, cameraPosition);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const frag = /* glsl */ `
uniform sampler2D map;
uniform vec3 color;
uniform vec3 haze;
uniform vec2 drift;
uniform float scale;
uniform float thresh;
uniform float opacity;
varying vec2 vXZ;
varying float vDist;
void main() {
  vec2 uv = vXZ / scale + drift;
  float n = texture2D(map, uv).r * 0.65 + texture2D(map, uv * 0.31 + vec2(0.17, 0.53) - drift * 0.4).r * 0.35;
  float a = smoothstep(thresh, thresh + 0.28, n) * opacity;
  // Cerca de la cámara se abre: el plano no corta la pantalla al cruzarlo.
  a *= smoothstep(3.0, 30.0, vDist);
  // Lejos, más denso (se mira de costado): el mar se cierra hacia el horizonte.
  a = min(1.0, a * (1.0 + smoothstep(150.0, 900.0, vDist) * 1.5));
  vec3 c = color * (0.86 + 0.22 * n);
  // Hacia el horizonte se funde con el cielo (sin un borde recto).
  c = mix(c, haze, smoothstep(250.0, 2200.0, vDist));
  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class CloudSea {
  readonly group = new THREE.Group();
  private layers: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; y: number; base: number; speed: THREE.Vector2 }[] = [];
  private t = 0;

  /** `top`: tope del banco de nubes (m). */
  constructor(top: number) {
    const tex = noiseTexture();
    const geo = new THREE.CircleGeometry(2600, 64).rotateX(-Math.PI / 2);
    for (let i = 0; i < LAYERS; i++) {
      // De abajo (denso, casi opaco) a arriba (jirones).
      const f = i / (LAYERS - 1);
      const y = top - 8 + i * SPACING;
      const mat = new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        uniforms: {
          map: { value: tex },
          color: { value: new THREE.Color(1, 1, 1) },
          haze: { value: new THREE.Color() },
          drift: { value: new THREE.Vector2(i * 0.37, i * 0.61) },
          scale: { value: 70 + i * 9 },
          thresh: { value: i === 0 ? -1 : 0.25 + f * 0.3 },
          opacity: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = y;
      mesh.renderOrder = -5 + i;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      // Todas hacia el mismo lado, las de arriba un poco más rápido.
      const ang = 0.6 + i * 0.12;
      const v = 0.0009 + f * 0.0012;
      this.layers.push({ mesh, mat, y, base: i === 0 ? 0.97 : 0.55 - f * 0.25, speed: new THREE.Vector2(Math.cos(ang) * v, Math.sin(ang) * v) });
    }
  }

  /** Por cuadro. `tint`: color de las nubes según la hora; `haze`: el del horizonte. */
  update(cam: THREE.Camera, tint: THREE.Color, haze: THREE.Color, dt: number): void {
    this.t += dt;
    const camY = cam.position.y;
    for (const L of this.layers) {
      // Cada capa aparece al subir por encima de ella; desde abajo no se ve
      // (adentro del banco manda la niebla).
      const show = THREE.MathUtils.smoothstep(camY, L.y - 1, L.y + 5);
      L.mesh.visible = show > 0.001;
      L.mesh.position.x = cam.position.x;
      L.mesh.position.z = cam.position.z;
      const u = L.mat.uniforms;
      (u.color.value as THREE.Color).copy(tint);
      (u.haze.value as THREE.Color).copy(haze);
      (u.drift.value as THREE.Vector2).addScaledVector(L.speed, dt);
      u.opacity.value = L.base * show;
    }
  }
}

/** Ruido suave que se repite (para las nubes): manchas de varios tamaños. */
function noiseTexture(): THREE.Texture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [count, rMin, rMax, a] of [
    [60, 30, 70, 0.22],
    [180, 10, 30, 0.2],
    [400, 3, 10, 0.16],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const x = rnd() * size, y = rnd() * size, r = rMin + rnd() * (rMax - rMin);
      for (const ox of [-size, 0, size])
        for (const oy of [-size, 0, size]) {
          const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          g.addColorStop(0, `rgba(255,255,255,${a})`);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
          ctx.fill();
        }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
