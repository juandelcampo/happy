// Lo que se ve del clima (world/weather.ts): la lluvia y la nieve
// (world/precip.ts), el cielo que se apaga con las nubes, la niebla que se
// cierra con la lluvia, los relámpagos, y el suelo y la piedra más oscuros y
// brillosos cuando están mojados. En la ladera, el polvo que levanta el viento.

import * as THREE from 'three';
import { Precipitation } from './precip.ts';
import { P } from '../config.ts';
import { puffSun } from '../render/puffs.ts';
import { haze, hazeDensity, updateHazeCamera } from '../render/haze.ts';
import { heightAt, terrain } from './terrain.ts';
import type { World3D } from './scene.ts';
import { stoneOver } from './terrainMesh.ts';
import type { WeatherState } from './weather.ts';

/** Material que se oscurece y brilla mojado; se guarda cómo era seco. */
interface Wettable {
  mat: THREE.MeshStandardMaterial;
  color: THREE.Color;
  roughness: number;
}

/**
 * 1/m: lo más que pesa la capa baja. Juan la eligió (0.06) en la salida de la
 * montaña, donde el aire está abierto y llega ~una décima parte; entera, en
 * el resto de la subida no se veía a más de 12 m.
 */
const LOW_MAX = 0.01;

export class WeatherFx {
  private precip = new Precipitation();
  private wind = new THREE.Vector2();
  private wettable = new Map<THREE.MeshStandardMaterial, Wettable>();
  private scanT = 0;
  private grey = new THREE.Color(0x8b9196);
  private flashColor = new THREE.Color(0xdfe6ff);
  private sandColor = new THREE.Color();
  /** El aire de la tormenta de arena: ocre apagado, casi oliva (el horizonte de la referencia). */
  private ochre = new THREE.Color(0xaf8d52);
  private ochreLum = 0;
  private tint = new THREE.Color();
  private skyAir = new THREE.Color();
  /** Altura del pie de la montaña: ahí la capa baja de polvo es más densa. */
  private baseY = 0;
  private snowAir = new THREE.Color();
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
    this.ochreLum = lum(this.ochre);
    const T = terrain();
    this.baseY = heightAt(T.start.x, T.start.z);
    this.dry.push(this.precip.group);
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
    // En la tormenta de arena sopla más rato y entre ráfagas el polvo no se va.
    const sst = w.sandstorm;
    const blow = THREE.MathUtils.smoothstep(w.gustShape, 0.45 - 0.25 * sst, 0.9 - 0.2 * sst);
    this.dustNow = w.dust * (0.25 + 0.35 * sst + (0.75 - 0.35 * sst) * blow);
    this.precip.setDust(w.dust, blow);
    this.precip.update(w.rain, w.snow, this.wind, w.time, cam.position, world.rock, arms);
    this.wetArms?.(w.wet);

    // Nubes: el sol se apaga y sus sombras también; la luz del cielo se pone
    // gris. Con lluvia, la niebla se cierra.
    // La del mundo, que el cielo vuelve a poner cada cuadro. (Buscándola en
    // la escena aparecía la del meteorito, que no se repone: multiplicarla
    // cada cuadro la quemaba a blanco.)
    const hemi = world.hemi;
    sun.intensity *= 1 - 0.7 * w.cloud;
    sun.shadow.intensity *= 1 - 0.85 * w.cloud;
    {
      hemi.intensity *= 1 - 0.2 * w.cloud;
      hemi.color.lerp(this.grey, 0.5 * w.cloud);
    }
    // En la arena la luz se difumina: el polvo se come el sol directo y lo
    // devuelve desde todo el aire, ocre. Menos sol y más amarillo, sombras
    // más claras, más luz de todos lados (con el sol detrás no queda la
    // cara de mediodía: queda el aire iluminado).
    // El polvo de abajo según la hora: de noche, bruma; al amanecer el aire
    // está limpio (se ve la cima con el sol detrás); con el calor del día el
    // viento lo levanta y la tormenta de arena se va cerrando.
    const ss = THREE.MathUtils.smoothstep;
    const tod = world.sky.state.t;
    const dayDust = Math.max(P.airDawn + (1 - P.airDawn) * ss(tod, 0.08, 0.25), P.airNight * (1 - ss(tod, 0.012, 0.04)));
    // La noche de la llegada: menos bruma que de día, las dunas se van
    // perdiendo en planos en el color del cielo.
    const clearNight = 1 - 0.5 * world.sky.nightClear;
    /** Cuánto del aire de siempre hay (abajo, según la hora; arriba, todo). */
    const air = (1 - w.sand * (1 - dayDust)) * (1 - (1 - (terrain().airAt?.(cam.position.x, cam.position.z) ?? 1)) * (terrain().dawnByStone ? ss(tod, 0.008, 0.035) : 1)) * clearNight;
    const diff = P.sandDiffuse * w.sand * dayDust;
    if (diff > 0.001) {
      sun.intensity *= 1 - 0.6 * diff;
      sun.shadow.intensity *= 1 - 0.5 * diff;
      sun.color.lerp(this.tint.copy(this.ochre).multiplyScalar(lum(sun.color) / this.ochreLum), 0.35 * diff);
      {
        hemi.intensity *= 1 + 0.6 * diff;
        hemi.color.lerp(this.tint.copy(this.ochre).multiplyScalar(lum(hemi.color) / this.ochreLum), 0.6 * diff);
        hemi.groundColor.lerp(this.tint.copy(this.ochre).multiplyScalar((0.7 * lum(hemi.groundColor)) / this.ochreLum), 0.5 * diff);
      }
    }
    stoneOver.soft.value = 1 - Math.min(1, sun.shadow.intensity);
    const fog = this.scene.fog as THREE.Fog | null;
    const dark = terrain().stormDark ?? 0;
    /** 0..1: la tormenta de nieve en blanco cerrado / en siluetas. */
    const white = w.storm * (1 - dark);
    // En siluetas la tormenta ya está cerrada al 70 % (su vaivén no la abre);
    // y donde nieva, antes y después, también hay bruma, hasta que el cielo se limpia.
    const sil = dark * ss(w.storm, 0, 0.7);
    const mist = dark * Math.max(ss(w.storm, 0, 0.7), 0.72 * ss(w.snow, 0.15, 0.5) * (1 - w.clear));
    if (fog) {
      fog.color.lerp(this.grey, 0.5 * w.cloud);
      fog.far *= 1 - 0.55 * w.rain;
      // Arena: abajo el aire es ocre (con la luz que haya: el brillo lo pone
      // la hora, el color la arena); en la ladera, las ráfagas de polvo lo
      // tiñen y lo cierran.
      // (En la noche limpia de la llegada, el llano lejano se pierde en el azul del cielo.)
      const sandK = Math.min(1, P.hazeSand * w.sand * (0.35 + 0.65 * dayDust) + 0.3 * this.dustNow) * (1 - 0.9 * Math.max(world.sky.nightClear, world.sky.violet));
      if (sandK > 0.001) {
        this.sandColor.copy(this.ochre).multiplyScalar(lum(fog.color) / this.ochreLum);
        fog.color.lerp(this.sandColor, sandK);
      }
      // La tormenta de arena cierra el aire (lo lejano son siluetas que
      // aparecen y desaparecen en las cortinas de polvo: haze.storm).
      fog.far *= 1 - P.sandstormClose * sst;
      if (this.dustNow > 0.001) {
        fog.far *= 1 - Math.min(0.8, (0.22 + 0.3 * sst) * this.dustNow);
        fog.near *= 1 - Math.min(0.9, (0.35 + 0.3 * sst) * this.dustNow);
      }
      fog.near *= 1 - 0.6 * w.rain;
      // Tormenta de nieve: blanco cerrado (con la luz que haya: de noche, gris).
      if (w.storm > 0.001 || mist > 0.001) {
        const L0 = lum(fog.color);
        this.snowAir.setRGB(0.86, 0.9, 0.96).multiplyScalar(Math.min(1.4, 0.35 + L0 * 1.6));
        // Con stormDark (el terreno), un gris azulado oscuro: las paredes y la
        // piedra se recortan contra él en vez de perderse en el blanco.
        if (dark > 0) this.snowAir.lerp(this.tint.setRGB(0.62, 0.74, 0.92).multiplyScalar(Math.min(0.6, 0.2 + L0 * 0.9)), dark);
        const shut = Math.max(w.storm * (1 - dark), mist);
        fog.color.lerp(this.snowAir, (0.65 + 0.27 * dark) * shut);
        // En pleno, a unos 30 m ya no se ve nada; a 15, apenas la forma de las paredes.
        // Exponencial, como en la nube (scene.ts): se cierra parejo.
        // Oscura, respira: en las ráfagas se cierra y en las calmas se abre y
        // deja ver por dónde sigue el camino; lo de cerca, siempre limpio.
        const open = 62 - 30 * ss(w.gustShape, 0.45, 0.9);
        const farMin = 28 + (open - 28) * dark, nearMin = 1 + 4 * dark;
        if (fog.far > farMin) fog.far = farMin * Math.pow(fog.far / farMin, 1 - shut);
        if (fog.near > nearMin) fog.near = nearMin * Math.pow(fog.near / nearMin, 1 - shut);
      }
      if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.grey, 0.4 * w.cloud);
      // Relámpago: el cielo y la niebla se encienden de golpe.
      if (w.flash > 0.001) {
        fog.color.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
        if (this.scene.background instanceof THREE.Color) this.scene.background.lerp(this.flashColor, Math.min(1, w.flash * 0.75));
      }
      // El cielo de fondo también se cubre (la misma mezcla que usa la capa de nubes).
      this.precip.setTint(fog.color);
      // En la arena el cielo también es aire: sin horizonte, del mismo color.
      // El cielo, velado por el aire en toda la subida; limpio solo en la cima.
      // Todo el día tapado (blanco grisáceo, el aire cargado); de noche, en
      // la llegada, un poco menos (bruma, alguna estrella).
      const preDawn = 1 - ss(tod, 0.012, 0.04);
      const veil = P.skyVeil * (1 - w.clear) * (1 - w.sand * (1 - P.airNight) * preDawn) * (1 - 0.8 * world.sky.nightClear);
      // El color del cielo velado: el del aire, pero más blanco y gris.
      const L = lum(fog.color);
      this.skyAir.copy(fog.color).lerp(this.tint.setScalar(L * 1.35), P.skyWhite * (1 - w.clear) * (1 - preDawn));
      world.sky.setFog(this.skyAir, Math.max(world.inCloud, 0.75 * w.cloud, 0.85 * w.storm, 0.9 * mist, veil, Math.min(1, w.flash)));
      world.sky.setSunBlur(Math.min(1, Math.max(world.inCloud, w.rain, 0.7 * w.cloud, w.storm, 0.85 * sst)));
      world.sky.setMoonHalo(sil);
      // Solo donde el cielo ya está cerrado; en la arena, apenas; en la cima, limpio.
      // La noche de la llegada, estrellada (Juan, 2026-12-11): sin techo de nubes.
      const roof = P.skyRoof * Math.max(w.cloud, w.storm, 0.45 * sst) * (1 - w.clear) * (1 - world.inCloud);
      // (Aun sin viento se mueve: si no, con la brisa del principio parecía pintado.)
      const drift = dt * 0.05 * (0.6 + w.wind) * P.skyRoofFlow;
      world.sky.setOvercast(roof, w.windX * drift, w.windZ * drift);
      // Lo lejano se cierra en ese mismo color (sin borde contra el cielo).
      haze.farCol.copy(this.skyAir);
      // Lo lejano no se lava en blanco: la niebla del paisaje, más oscura que
      // el cielo, deja las masas como siluetas contra él. Adentro de la nube
      // y en la tormenta blanca, no (ahí el aire es blanco); en la arena, poco (el
      // horizonte de la referencia es apenas más oscuro que el cielo).
      fog.color.multiplyScalar(1 - (0.5 - 0.25 * mist) * (1 - world.inCloud) * (1 - white) * (1 - 0.6 * w.sand));

      // El aire (render/haze.ts): cuánto hay, la capa baja y el brillo hacia el sol.
      updateHazeCamera(cam);
      haze.start = fog.near;
      haze.dens = hazeDensity(fog.near, fog.far, P.hazeK) * air;
      const mistLow = terrain().lowMistAt?.(cam.position.x, cam.position.z);
      if (mistLow?.bank) haze.start += (Math.min(haze.start, mistLow.bank.start) - haze.start) * mistLow.bank.k;
      haze.low = Math.min(LOW_MAX, P.hazeLow * air) + (mistLow?.density ?? 0) * clearNight;
      haze.lowY = this.baseY;
      haze.lowH = mistLow && mistLow.density > 0 ? mistLow.height : P.hazeLowH;
      const sd = world.sky.state.sunDir;
      haze.sunDir.copy(sd);
      // El humo y el polvo en bocanadas (render/puffs.ts) toman el sol del mismo lado.
      puffSun.dir.copy(sd);
      puffSun.k = ss(sd.y, -0.02, 0.1) * (1 - ss(world.sky.state.night, 0.2, 0.5)) * (1 - 0.85 * w.cloud) * (1 - w.storm) * (1 - 0.5 * sst) * (1 - world.inCloud);
      // Con el sol arriba y el cielo abierto; el polvo lo abre más (se dispersa ancho).
      const glow = P.hazeSun * THREE.MathUtils.smoothstep(sd.y, -0.05, 0.12) * (1 - 0.8 * w.cloud) * (1 - w.storm) * (1 - 0.6 * sst);
      haze.sunCol.copy(sun.color).multiply(fog.color).multiplyScalar(glow);
      haze.sunPow = 8 - 4 * sandK;
      // La montaña, masa oscura contra el cielo; con lluvia, la mitad (el
      // aire cerrado la tapa más); en la tormenta de nieve y adentro de la
      // nube, no (ahí todo es blanco).
      // Drama todo el tiempo (Juan): el aire nunca es parejo. Abajo, cortinas
      // de arena; en el medio, de lluvia; arriba, nieve que vuela.
      haze.storm = P.sandstormFx * Math.min(1, Math.max(sst, 0.75 * w.rain, w.storm, 0.7 * w.snow));
      // El polvo viaja con el viento (y sube y baja, despacio).
      haze.flow.x -= w.windX * dt * 0.16 * (0.6 + w.wind);
      haze.flow.z -= w.windZ * dt * 0.16 * (0.6 + w.wind);
      haze.flow.y += dt * 0.03;
      haze.mass = P.hazeMass * (1 - 0.5 * w.rain) * (1 - w.storm) * (1 - world.inCloud);
      haze.massDark = P.hazeMassDark;
      haze.massFrom = 150;
      haze.massTo = 320;
      if (sil > 0.001) {
        // En siluetas: desde cerca, lo que se levanta no llega al color del
        // cielo; cuanto más lejos, más pálido (planos, uno detrás de otro).
        haze.mass += (0.7 - haze.mass) * sil;
        haze.massDark *= 1 - sil;
        haze.massFrom = 150 - 120 * sil;
        haze.massTo = 320 - 230 * sil;
      }
      world.sky.setHaze(haze.sunCol, haze.sunPow);
    }
    // ... y el paisaje se ilumina un instante, sin dirección (luz de todo el cielo).
    if (w.flash > 0.001) {
      {
        hemi.intensity += 4 * w.flash;
        hemi.color.lerp(this.flashColor, Math.min(1, w.flash));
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

/** Luminancia (lineal). */
function lum(c: THREE.Color): number {
  return c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
}
