// El mar de nubes visto desde arriba: un volumen continuo entre `bottom` y
// `top` (sin capas apiladas, que se veían como escalones donde el terreno
// las cortaba). Se dibuja en el posprocesado (ver post.ts): cada píxel
// recorre la franja de nubes hasta la profundidad de la escena, así donde el
// terreno asoma la nube lo va tapando de a poco según cuánta nube hay
// delante. Abajo es denso y parejo; hacia arriba se deshace en jirones que
// derivan un poco más rápido.

import * as THREE from 'three';

export class CloudSea {
  readonly tex = noiseTexture();
  /** Base del tramo con forma (m); debajo, nube cerrada y pareja. */
  readonly bottom: number;
  /** Tope de los jirones más altos (m). */
  readonly top: number;
  /** Tamaño (m) que abarca una repetición de la textura de ruido. */
  readonly scale = 80;
  readonly tint = new THREE.Color(1, 1, 1);
  readonly haze = new THREE.Color();
  readonly drift = new THREE.Vector2();
  private speed: THREE.Vector2;

  /** `top`: tope del banco de nubes (m). */
  constructor(top: number) {
    this.bottom = top - 8;
    this.top = top + 2;
    const ang = 0.8, v = 0.0012;
    this.speed = new THREE.Vector2(Math.cos(ang) * v, Math.sin(ang) * v);
  }

  /** Por cuadro. `tint`: color de las nubes según la hora; `haze`: el del horizonte. */
  update(tint: THREE.Color, haze: THREE.Color, dt: number): void {
    this.tint.copy(tint);
    this.haze.copy(haze);
    this.drift.addScaledVector(this.speed, dt);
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
