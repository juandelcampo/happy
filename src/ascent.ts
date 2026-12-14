// La subida: la hora según la altura máxima, el último rellano visitado, la
// piedra que vuelve si cae donde no se puede llegar, y el final.
//
// climb → summit (la piedra queda quieta junto al cartel) → sign (HAPPY → HA)
// → credits (corte al espacio: otra piedra va hacia la Tierra, con música y
// créditos; la correa se apaga para siempre; ver finale.ts) → end (fundido a
// negro con el final del tema; después, main.ts vuelve al título).

import { SONG_SECONDS } from './credits.ts';
import { Finale } from './finale.ts';
import type { LeashState } from './player/leash.ts';
import { type Physics, placeRock } from './physics.ts';
import type { PlayerState } from './player/state.ts';
import { heightAt, terrain } from './world/terrain.ts';
import type { Sign } from './world/sign.ts';

export type AscentPhase = 'climb' | 'summit' | 'sign' | 'credits' | 'end';

/** La hora a la que llega el amanecer de la llegada al agarrar la piedra y al empujarla, y cuánto avanza por segundo. */
const DAWN_TOUCH = 0.03;
const DAWN_PUSH = 0.11;
const DAWN_RATE = 0.0015;
/** Empujando, el amanecer va más despacio (la llegada fue de madrugada: el sol tarda). */
const DAWN_PUSH_RATE = 0.0008;

/**
 * Con terrain().dawnByStone, un amanecer lento, como uno de verdad, que
 * arranca con el golpe y no espera a que se empuje (Juan: es lo que dice
 * adónde ir): el borde del sol asoma a los ~30 s y termina de salir a los
 * ~5 min. Por segundo, hasta que asoma y después:
 */
const DAWN_IMPACT = 0.03;
const DAWN_IMPACT_RATE = 0.0012;
const DAWN_STONE_RATE = 0.0003;
/** Segundos que tarda en cambiar de ritmo. */
const DAWN_EASE = 6;

/** Por dónde iba el amanecer (se guarda: no sale de la altura). */
export interface SavedDawn {
  at: number;
  done: boolean;
}

/** Segundos del fundido a negro, que termina con el tema. */
const FADE_SECONDS = 4;

export class Ascent {
  phase: AscentPhase = 'climb';
  phaseT = 0;
  maxHeight = 0; // alturaMax: sobre la base
  drift = 0; // la hora avanza apenas mientras se descansa
  /** La hora de la llegada: noche hasta agarrar la piedra; al agarrarla clarea, al empujar sale el sol. */
  dawn = 0;
  /** La piedra ya cayó (main.ts). */
  fallen = false;
  /** dawnByStone: la hora ya alcanzó a la de la altura, y manda ella. */
  private dawnDone = false;
  private dawnV = 0;
  private lastMax = 0;
  private touched = false;
  private pushed = false;
  lastLanding = -1;
  black = 0;
  private endBlack = 0;
  private stillT = 0;
  /** Sin rellanos (terrain().saveAnywhere): dónde se quedó quieta la piedra por última vez. */
  private rested: { x: number; z: number } | null = null;
  private baseY: number;
  /** La cinemática final (otra piedra que cae), desde que empieza. */
  finale: Finale | null = null;
  /** Forzar la hora desde el panel (-1 = automática). */
  forcedTime = -1;

  constructor() {
    const T = terrain();
    this.baseY = heightAt(T.start.x, T.start.z);
  }

  /** ¿El jugador puede empujar? (no después de llegar). */
  get pushLocked(): boolean {
    return this.phase !== 'climb';
  }

  /** ¿Sin ningún control (salvo mirar)? */
  get inputLocked(): boolean {
    return this.phase !== 'climb';
  }

  /** ¿Terminó todo (negro, y el tema)? Se vuelve al título. */
  get finished(): boolean {
    return this.phase === 'end' && this.phaseT > FADE_SECONDS + 1.2;
  }

  /** ¿Se está viendo la cinemática del final? */
  get cinematic(): boolean {
    return this.finale !== null;
  }

  timeOfDay(): number {
    if (this.forcedTime >= 0) return this.forcedTime;
    const T = terrain();
    if (T.fixedTime !== null) return T.fixedTime;
    // En la cinemática, la segunda toma es al amanecer (como al empezar).
    const ft = this.finale?.timeOfDay;
    if (ft !== undefined && ft !== null) return ft;
    if (T.dawnByStone && !this.dawnDone) return this.dawn;
    return Math.max(this.dawn, this.tauAt(T.progressAt(this.maxHeight), this.drift));
  }

  /** La hora, la de la altura, sin amanecer (recorriendo sin la piedra). */
  skipDawn(): void {
    this.dawnDone = true;
  }

  saveDawn(): SavedDawn {
    return { at: this.dawn, done: this.dawnDone };
  }

  /**
   * Al retomar, después de poner la altura: la hora sigue de donde estaba (si
   * no, cerca de la salida volvía a ser de noche). Los guardados viejos no la
   * tienen: ahí, con el sol ya afuera.
   */
  restoreDawn(d: SavedDawn | undefined): void {
    this.lastMax = this.maxHeight; // no apareció más arriba: ya estaba
    if (d && Number.isFinite(d.at)) {
      this.dawn = d.at;
      this.dawnDone = d.done;
    } else if (terrain().dawnByStone) {
      this.dawn = DAWN_PUSH;
      this.dawnDone = true;
    }
  }

  /**
   * El amanecer que trae la piedra: arranca con el golpe y sigue solo.
   * Mientras sale, la altura no apura la hora;
   * después la alcanza de a poco.
   */
  private slowDawn(dt: number): void {
    const tau = this.tauAt(terrain().progressAt(this.maxHeight), this.drift);
    // Apareció más arriba (retomar, saltar a un rellano): la hora de ahí.
    if (this.maxHeight - this.lastMax > 5) {
      this.dawn = Math.max(this.dawn, tau);
      this.dawnDone = true;
    }
    this.lastMax = this.maxHeight;
    if (this.dawnDone) return;
    let want = 0;
    if (!this.fallen) want = 0;
    else if (this.dawn < DAWN_IMPACT) want = DAWN_IMPACT_RATE;
    else want = this.dawn < DAWN_PUSH ? DAWN_STONE_RATE : Math.max(DAWN_STONE_RATE, (tau - this.dawn) / 90);
    this.dawnV += (want - this.dawnV) * Math.min(1, dt / DAWN_EASE);
    this.dawn += this.dawnV * dt;
    if (this.dawn >= DAWN_PUSH && this.dawn >= tau - 1e-3) this.dawnDone = true;
  }

  /** La hora según el avance (0..1), por las claves del terreno. */
  private tauAt(p: number, drift: number): number {
    const T = terrain();
    const keys = T.timeKeys ?? [[0, 0], [1, 1]];
    let tau = keys[keys.length - 1][1];
    for (let i = 1; i < keys.length; i++) {
      if (p <= keys[i][0]) {
        const [p0, t0] = keys[i - 1], [p1, t1] = keys[i];
        tau = t0 + ((t1 - t0) * (p - p0)) / Math.max(1e-6, p1 - p0);
        break;
      }
    }
    return Math.min(1, tau + drift);
  }

  update(dt: number, s: PlayerState, ph: Physics, leash: LeashState, sign: Sign | null): void {
    const T = terrain();
    const r = ph.rock.translation();
    this.phaseT += dt;

    if (this.phase === 'climb') {
      this.maxHeight = Math.max(this.maxHeight, r.y - 0.8 - this.baseY);
      // El amanecer de la llegada: con las manos en la piedra empieza a
      // clarear (~20 s hasta el horizonte encendido); empujando, sale el sol
      // detrás de la cima (~100 s más, sky.ts). Después manda la altura.
      if (s.phase === 'contact') this.touched = true;
      if (s.pushing) this.pushed = true;
      if (T.dawnByStone) this.slowDawn(dt);
      const goal = T.dawnByStone ? 0 : this.pushed ? DAWN_PUSH : this.touched ? DAWN_TOUCH : 0;
      const rate = this.dawn < DAWN_TOUCH ? DAWN_RATE : DAWN_PUSH_RATE;
      if (this.dawn < goal) this.dawn = Math.min(goal, this.dawn + dt * rate);
      // Descansando: el cielo nunca está quieto del todo.
      if (s.phase === 'contact' && !s.pushing) this.drift = Math.min(0.012, this.drift + dt / 4000);

      // Último rellano visitado
      if (T.saveAnywhere) {
        if (s.rockSpeed < 0.3 && Number.isFinite(r.y) && r.y > -60 && T.reachable(r.x, r.z)) this.rested = { x: r.x, z: r.z };
      } else if (s.rockSpeed < 0.3) {
        T.landings.forEach((l, i) => {
          if ((l.x - r.x) ** 2 + (l.z - r.z) ** 2 < 81 && i > this.lastLanding - 3) this.lastLanding = i;
        });
      }

      // Si la piedra quedó donde no se puede llegar, aparece en el último
      // rellano. Sin explicación: algo la devuelve. Nunca con las manos en
      // ella: si el jugador la toca, la alcanza.
      const holding = s.phase === 'contact' || s.phase === 'engaging';
      this.stillT = s.rockSpeed < 0.15 && !holding ? this.stillT + dt : 0;
      const lost = r.y < -60 || !Number.isFinite(r.y);
      if (lost || (this.stillT > 2.5 && !T.reachable(r.x, r.z))) {
        const l = T.saveAnywhere ? this.rested : this.lastLanding >= 0 ? T.landings[this.lastLanding] : null;
        if (l) placeRock(ph, l.x, l.z);
        else placeRock(ph, T.start.x, T.start.z);
        this.stillT = 0;
      }

      // La cima: en cualquier parte de la explanada (no solo en el medio:
      // llegando por un costado ya se llegó), quieta, y con el jugador ahí.
      // Con el cartel en otro lado (su hondonada), se llega ahí.
      const sm = T.signAt ? { x: T.signAt.x, z: T.signAt.z, r: T.signAt.r } : T.summit;
      const near = s.phase === 'contact' || Math.hypot(s.pos.x - r.x, s.pos.z - r.z) < 3;
      if (sm && Math.hypot(r.x - sm.x, r.z - sm.z) < sm.r - 2 && s.rockSpeed < 0.6 && near) {
        this.go('summit');
      }
      return;
    }

    if (this.phase === 'summit') {
      // La piedra queda quieta junto al cartel (se frena de a poco, también
      // el giro: frenarla de golpe cada cuadro la hacía saltar).
      settle(ph, dt);
      s.pushing = false;
      if (this.phaseT > 2) {
        sign?.ignite();
        this.go('sign');
      }
      return;
    }

    if (this.phase === 'sign') {
      const v = ph.rock.linvel();
      ph.rock.setLinvel({ x: v.x * 0.9, y: v.y, z: v.z * 0.9 }, true);
      if (!sign || sign.done) this.startCredits(ph, leash, s);
      return;
    }

    if (this.phase === 'credits' || this.phase === 'end') {
      // La nuestra queda arriba, quieta (sin física: no se mueve más).
      const f = this.finale!;
      f.update(dt);
      if (this.phase === 'credits' && f.clock > SONG_SECONDS - FADE_SECONDS) this.go('end');
      if (this.phase === 'end') this.endBlack = Math.min(1, this.phaseT / FADE_SECONDS);
      this.black = Math.max(this.endBlack, f.black);
    }
  }

  /** La caída final: sin que el jugador haga nada. */
  startCredits(ph: Physics, leash: LeashState, s: PlayerState): void {
    leash.enabled = false;
    s.phase = 'walking';
    s.pushing = false;
    const r = ph.rock.translation();
    ph.rock.setLinvel({ x: 0, y: 0, z: 0 }, false);
    ph.rock.setAngvel({ x: 0, y: 0, z: 0 }, false);
    this.finale = new Finale({ x: r.x, y: r.y, z: r.z });
    this.go('credits');
  }

  private go(p: AscentPhase): void {
    this.phase = p;
    this.phaseT = 0;
  }
}

/** Frena la piedra de a poco (desplazamiento y giro), sin pisar la caída. */
function settle(ph: Physics, dt: number): void {
  const k = Math.exp(-dt * 3);
  const v = ph.rock.linvel();
  ph.rock.setLinvel({ x: v.x * k, y: Math.min(v.y, v.y * k), z: v.z * k }, true);
  const w = ph.rock.angvel();
  ph.rock.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
}
