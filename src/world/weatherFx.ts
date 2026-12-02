// Lo que se ve del clima (world/weather.ts): la lluvia y la nieve
// (world/precip.ts), el cielo que se apaga con las nubes, la niebla que se
// cierra con la lluvia, los relámpagos, y el suelo y la piedra más oscuros y
// brillosos cuando están mojados.

import * as THREE from 'three';
import { Precipitation } from './precip.ts';
import type { World3D } from './scene.ts';
import type { WeatherState } from './weather.ts';

/** Material que se oscurece y brilla mojado; se guarda cómo era seco. */
interface Wettable {
  mat: THREE.MeshStandardMaterial;
  color: THREE.Color;
  roughness: number;
}

export class WeatherFx {
  private precip = new Precipitation();
  private wind = new THREE.Vector2();
  private wettable = new Map<THREE.MeshStandardMaterial, Wettable>();
  private scanT = 0;
  private hemi: THREE.HemisphereLight | null = null;
  private grey = new THREE.Color(0x8b9196);
  private flashColor = new THREE.Color(0xdfe6ff);
  private armPts = Array.from({ length: 6 }, () => new THREE.Vector3());
  /** Dónde están los brazos (para que la lluvia los salpique); false si no se ven. */
  armPoints: ((out: THREE.Vector3[]) => boolean) | null = null;
  /** Mojar los brazos (0..1): no son materiales del escenario, se mojan aparte. */
  wetArms: ((k: number) => void) | null = null;

  /** `dry`: objetos que no se mojan (los brazos, el cuerpo de la sombra). */
  constructor(private scene: THREE.Scene, private dry: THREE.Object3D[]) {
    scene.add(this.precip.group);
    this.dry.push(this.precip.group);
  }

  /** Por cuadro, después de world.update (retoca las luces y la niebla que pone el cielo). */
  apply(w: WeatherState, cam: THREE.Camera, world: World3D, dt: number): void {
    const sun = world.sun;
    // Viento de costado: gira despacio.
    const ang = w.time * 0.02;
    this.wind.set(Math.cos(ang) * w.wind * 6, Math.sin(ang) * w.wind * 6);
    const arms = this.armPoints?.(this.armPts) ? this.armPts : null;
    this.precip.update(w.rain, w.snow, this.wind, w.time, cam.position, world.rock, arms);
    this.wetArms?.(w.wet);

    // Nubes: el sol se apaga y sus sombras también; la luz del cielo se pone
    // gris. Con lluvia, la niebla se cierra.
    if (!this.hemi) this.scene.traverse((o) => { if ((o as THREE.HemisphereLight).isHemisphereLight) this.hemi = o as THREE.HemisphereLight; });
    sun.intensity *= 1 - 0.7 * w.cloud;
    sun.shadow.intensity *= 1 - 0.85 * w.cloud;
    if (this.hemi) {
      this.hemi.intensity *= 1 - 0.2 * w.cloud;
      this.hemi.color.lerp(this.grey, 0.5 * w.cloud);
    }
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.lerp(this.grey, 0.5 * w.cloud);
      fog.far *= 1 - 0.55 * w.rain;
      fog.near *= 1 - 0.6 * w.rain;
      if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.grey, 0.4 * w.cloud);
      // Relámpago: el cielo y la niebla se encienden de golpe.
      if (w.flash > 0.001) {
        fog.color.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
        if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
      }
      // El cielo de fondo también se cubre (la misma mezcla que usa la capa de nubes).
      this.precip.setTint(fog.color);
      world.sky.setFog(fog.color, Math.max(world.inCloud, 0.75 * w.cloud, Math.min(1, w.flash)));
    }
    // ... y el paisaje se ilumina un instante, sin dirección (luz de todo el cielo).
    if (w.flash > 0.001) {
      if (this.hemi) {
        this.hemi.intensity += 4 * w.flash;
        this.hemi.color.lerp(this.flashColor, Math.min(1, w.flash));
      }
      world.exposure *= 1 + 0.6 * w.flash;
    }

    // Mojado: el suelo y las piedras más oscuros y brillosos. Los materiales
    // se buscan cada tanto (el terreno arma bloques nuevos al moverse).
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 2;
      this.scan();
    }
    for (const it of this.wettable.values()) {
      // El suelo lo resuelve su shader (manchas, charcos).
      const u = it.mat.userData.wet as { value: number } | undefined;
      if (u) {
        u.value = w.wet;
        // Los arroyitos: con lluvia fuerte y el suelo ya cargado de agua.
        const r = it.mat.userData.runoff as { value: number } | undefined;
        if (r) r.value = THREE.MathUtils.smoothstep(w.rain, 0.3, 0.8) * THREE.MathUtils.smoothstep(w.wet, 0.15, 0.5);
        const t = it.mat.userData.time as { value: number } | undefined;
        if (t) t.value = w.time;
        continue;
      }
      it.mat.color.copy(it.color).multiplyScalar(1 - 0.3 * w.wet);
      it.mat.roughness = it.roughness * (1 - 0.5 * w.wet);
    }
  }

  private scan(): void {
    const skip = new Set<THREE.Object3D>();
    for (const d of this.dry) d.traverse((o) => skip.add(o));
    this.scene.traverse((o) => {
      if (skip.has(o)) return;
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        const sm = mat as THREE.MeshStandardMaterial;
        if (!sm.isMeshStandardMaterial || this.wettable.has(sm)) continue;
        this.wettable.set(sm, { mat: sm, color: sm.color.clone(), roughness: sm.roughness });
      }
    });
  }
}
