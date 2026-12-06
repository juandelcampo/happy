// Lo que se ve del clima (world/weather.ts): la lluvia y la nieve
// (world/precip.ts), el cielo que se apaga con las nubes, la niebla que se
// cierra con la lluvia, los relámpagos, y el suelo y la piedra más oscuros y
// brillosos cuando están mojados. En la ladera, las sombras de las nubes que
// pasan (cloudShadow.ts) y el polvo que levanta el viento.

import * as THREE from 'three';
import { CloudLayer, cloudLight, cloudShadowUniforms } from './cloudShadow.ts';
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
  private clouds = new CloudLayer();
  private wind = new THREE.Vector2();
  private wettable = new Map<THREE.MeshStandardMaterial, Wettable>();
  private scanT = 0;
  private hemi: THREE.HemisphereLight | null = null;
  private grey = new THREE.Color(0x8b9196);
  private flashColor = new THREE.Color(0xdfe6ff);
  private sandColor = new THREE.Color(0xc4a07a);
  private snowAir = new THREE.Color();
  private sunDir = new THREE.Vector3();
  /** 0..1: el polvo que hay ahora donde está la cámara (para el aire que tiembla, etc.). */
  dustNow = 0;
  private armPts = Array.from({ length: 6 }, () => new THREE.Vector3());
  /** Dónde están los brazos (para que la lluvia los salpique); false si no se ven. */
  armPoints: ((out: THREE.Vector3[]) => boolean) | null = null;
  /** Mojar los brazos (0..1): no son materiales del escenario, se mojan aparte. */
  wetArms: ((k: number) => void) | null = null;

  /** `dry`: objetos que no se mojan (los brazos, el cuerpo de la sombra). */
  constructor(private scene: THREE.Scene, private dry: THREE.Object3D[]) {
    scene.add(this.precip.group);
    scene.add(this.clouds.mesh);
    this.dry.push(this.precip.group, this.clouds.mesh);
  }

  /** Por cuadro, después de world.update (retoca las luces y la niebla que pone el cielo). */
  apply(w: WeatherState, cam: THREE.Camera, world: World3D, dt: number): void {
    const sun = world.sun;
    // Viento de costado: gira despacio.
    // En la tormenta, la nieve viaja casi de costado.
    const k = w.wind * 6 * (0.8 + 0.5 * w.gust) * (1 + 1.4 * w.storm);
    this.wind.set(w.windX * k, w.windZ * k);
    const arms = this.armPoints?.(this.armPts) ? this.armPts : null;
    // El polvo llega con las ráfagas (la forma del viento, aunque no empuje).
    const blow = THREE.MathUtils.smoothstep(w.gustShape, 0.45, 0.9);
    this.dustNow = w.dust * (0.25 + 0.75 * blow);
    this.precip.setDust(w.dust, blow);
    this.precip.update(w.rain, w.snow, this.wind, w.time, cam.position, world.rock, arms);
    this.wetArms?.(w.wet);

    // Nubes: el sol se apaga y sus sombras también; la luz del cielo se pone
    // gris. Con lluvia, la niebla se cierra.
    if (!this.hemi) this.scene.traverse((o) => { if ((o as THREE.HemisphereLight).isHemisphereLight) this.hemi = o as THREE.HemisphereLight; });
    sun.intensity *= 1 - 0.7 * w.cloud;
    // Nubes sueltas: sus sombras corren con el viento (unos 7 m/s, allá arriba).
    const cs = cloudShadowUniforms;
    cs.csAmount.value = w.shade;
    cs.csDrift.value.x += w.windX * 7 * dt;
    cs.csDrift.value.y += w.windZ * 7 * dt;
    cs.csSun.value.copy(this.sunDir.subVectors(sun.position, sun.target.position).normalize());
    cs.csHere.value = cloudLight(cam.position.x, cam.position.y, cam.position.z);
    sun.intensity *= cs.csHere.value;
    sun.shadow.intensity *= 1 - 0.85 * w.cloud;
    if (this.hemi) {
      this.hemi.intensity *= 1 - 0.2 * w.cloud;
      this.hemi.color.lerp(this.grey, 0.5 * w.cloud);
    }
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.lerp(this.grey, 0.5 * w.cloud);
      fog.far *= 1 - 0.55 * w.rain;
      // Polvo: el aire se pone del color de la arena y se ve menos lejos.
      if (this.dustNow > 0.001) {
        const lum = fog.color.r * 0.3 + fog.color.g * 0.59 + fog.color.b * 0.11;
        this.sandColor.setHex(0xc4a07a).multiplyScalar(lum / 0.62);
        fog.color.lerp(this.sandColor, 0.3 * this.dustNow);
        fog.far *= 1 - 0.22 * this.dustNow;
        fog.near *= 1 - 0.35 * this.dustNow;
      }
      fog.near *= 1 - 0.6 * w.rain;
      // Tormenta de nieve: blanco cerrado (con la luz que haya: de noche, gris).
      if (w.storm > 0.001) {
        const lum = fog.color.r * 0.3 + fog.color.g * 0.59 + fog.color.b * 0.11;
        this.snowAir.setRGB(0.86, 0.9, 0.96).multiplyScalar(Math.min(1.4, 0.35 + lum * 1.6));
        fog.color.lerp(this.snowAir, 0.65 * w.storm);
        // En pleno, a unos 30 m ya no se ve nada; a 15, apenas la forma de las paredes.
        // Exponencial, como en la nube (scene.ts): se cierra parejo.
        if (fog.far > 28) fog.far = 28 * Math.pow(fog.far / 28, 1 - w.storm);
        if (fog.near > 1) fog.near = Math.pow(fog.near, 1 - w.storm);
      }
      if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.grey, 0.4 * w.cloud);
      // Relámpago: el cielo y la niebla se encienden de golpe.
      if (w.flash > 0.001) {
        fog.color.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
        if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
      }
      this.clouds.update(cam.position, fog.color);
      // El cielo de fondo también se cubre (la misma mezcla que usa la capa de nubes).
      this.precip.setTint(fog.color);
      world.sky.setFog(fog.color, Math.max(world.inCloud, 0.75 * w.cloud, 0.85 * w.storm, Math.min(1, w.flash)));
      // Lo lejano no se lava en blanco: la niebla del paisaje, más oscura que
      // el cielo, deja las masas como siluetas contra él. Adentro de la nube
      // y en la tormenta, no (ahí el aire es blanco).
      fog.color.multiplyScalar(1 - 0.5 * (1 - world.inCloud) * (1 - w.storm));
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
