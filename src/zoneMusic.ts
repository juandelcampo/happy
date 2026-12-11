// La música de la subida: "Through Another Man's Eyes" de MC Cullah, una
// vez, al salir de las nubes y ver la noche por primera vez. Sale del equipo
// que alguien dejó en el rellano de arriba (main.ts → ProtoAudio.placeMusic). Mientras llueve
// no suena música: solo la lluvia.
// Con el final (los créditos tienen su tema) se apaga lo que suene.

import { element, trim } from './audio/mixer.ts';

const BASE = `${import.meta.env.BASE_URL}audio/`;
const NIGHT_SONG = `${BASE}after_clouds_when_in_the_night-cullah_through_another_mans_eyes.ogg`;
/** Lo fuerte que suenan con el volumen al máximo (debajo del ambiente). */
const LEVEL = 0.5;
/** Metros sobre el techo de las nubes para dar por salido. */
const ABOVE = 3;
/** A qué parte de la altura de las nubes se empieza a bajar el tema. */
const LOAD_AT = 0.5;

class Track {
  el: HTMLAudioElement;
  playing = false;
  fade = 1;
  /** Velocidad del fundido (1/s): <0 se apaga. */
  fadeRate = 0;

  constructor(url: string, private fadeIn: number) {
    this.el = new Audio(url);
    // Se baja durante la subida (preload), no al arrancar: son ~5 MB.
    this.el.preload = 'none';
    element('musicaNoche', () => (this.playing && !this.el.paused ? this.el.volume : 0));
  }

  preload(): void {
    if (this.el.preload === 'auto') return;
    this.el.preload = 'auto';
    if (!this.playing) this.el.load();
  }

  start(paused: boolean): void {
    this.playing = true;
    this.fade = 0;
    this.fadeRate = 1 / this.fadeIn;
    this.el.currentTime = 0;
    if (!paused) void this.el.play().catch(() => {});
  }

  fadeOut(seconds: number): void {
    if (this.playing) this.fadeRate = -1 / seconds;
  }

  stop(): void {
    this.playing = false;
    this.el.pause();
  }

  update(dt: number, volume: number): void {
    if (!this.playing) return;
    this.fade = Math.min(1, Math.max(0, this.fade + this.fadeRate * dt));
    if (this.el.ended || (this.fadeRate < 0 && this.fade <= 0)) return this.stop();
    this.el.volume = Math.min(1, LEVEL * volume * this.fade * this.fade * trim('musicaNoche'));
  }

  setPaused(p: boolean): void {
    if (!this.playing) return;
    if (p) this.el.pause();
    else void this.el.play().catch(() => {});
  }
}

export class ZoneMusic {
  private night = new Track(NIGHT_SONG, 4);
  private volume = 1;
  private paused = false;
  /** Se vio el techo de las nubes desde abajo (al cargar arriba no suena). */
  private belowTop = false;
  private nightDone = false;
  private ended = false;

  /** El tema de la noche (para hacerlo salir del equipo: ProtoAudio.placeMusic). */
  get nightElement(): HTMLAudioElement {
    return this.night.el;
  }

  /** Al reiniciar la subida: todo de nuevo. */
  reset(): void {
    this.night.stop();
    this.nightDone = this.belowTop = this.ended = false;
  }

  /** Volumen del jugador (opciones), 0..1. */
  setVolume(v: number): void {
    this.volume = v;
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.night.setPaused(p);
  }

  /**
   * Por cuadro, con el tiempo del juego. `h`: altura del jugador; `cloudTop`: el techo de la capa de nubes (null sin nubes);
   * `inCloud`: cuánto está adentro de la nube; `finale`: la cinemática.
   */
  update(dt: number, h: number, cloudTop: number | null, inCloud: number, finale: boolean): void {
    if (finale && !this.ended) {
      this.ended = true;
      this.night.fadeOut(3);
    }
    if (!this.ended && cloudTop !== null) {
      if (h > cloudTop * LOAD_AT) this.night.preload();
      if (h < cloudTop) this.belowTop = true;
      if (this.belowTop && !this.nightDone && h > cloudTop + ABOVE && inCloud < 0.05) {
        this.nightDone = true;
        this.night.start(this.paused);
      }
    }
    this.night.update(dt, this.volume);
  }
}
