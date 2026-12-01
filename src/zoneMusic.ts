// La música de la subida, por zonas, una vez cada tema:
// - "The Pouring Rain" de MC Cullah, un rato después de que empieza a llover;
// - "Through Another Man's Eyes" de MC Cullah, al salir de las nubes y ver la
//   noche por primera vez (si todavía suena el de la lluvia, se apaga).
// Con el final (los créditos tienen su tema) se apaga lo que suene.

const BASE = `${import.meta.env.BASE_URL}audio/`;
const RAIN_SONG = `${BASE}cullah_the_pouring_rain.ogg`;
const NIGHT_SONG = `${BASE}after_clouds_when_in_the_night-cullah_through_another_mans_eyes.ogg`;
/** Lo fuerte que suenan con el volumen al máximo (debajo del ambiente). */
const LEVEL = 0.5;
/** Lluvia desde la que cuenta que "empezó a llover", y cuánto después entra el tema (s). */
const RAIN_FROM = 0.35;
const RAIN_DELAY = 25;
/** Metros sobre el techo de las nubes para dar por salido. */
const ABOVE = 3;

class Track {
  el: HTMLAudioElement;
  playing = false;
  fade = 1;
  /** Velocidad del fundido (1/s): <0 se apaga. */
  fadeRate = 0;

  constructor(url: string, private fadeIn: number) {
    this.el = new Audio(url);
    this.el.preload = 'auto';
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
    this.el.volume = Math.min(1, LEVEL * volume * this.fade * this.fade);
  }

  setPaused(p: boolean): void {
    if (!this.playing) return;
    if (p) this.el.pause();
    else void this.el.play().catch(() => {});
  }
}

export class ZoneMusic {
  private rain = new Track(RAIN_SONG, 6);
  private night = new Track(NIGHT_SONG, 4);
  private volume = 1;
  private paused = false;
  /** Segundos desde que empezó a llover (−1: todavía no). */
  private rainT = -1;
  private rainDone = false;
  /** Se vio el techo de las nubes desde abajo (al cargar arriba no suena). */
  private belowTop = false;
  private nightDone = false;
  private ended = false;

  /** Al reiniciar la subida: todo de nuevo. */
  reset(): void {
    this.rain.stop();
    this.night.stop();
    this.rainT = -1;
    this.rainDone = this.nightDone = this.belowTop = this.ended = false;
  }

  /** Volumen del jugador (opciones), 0..1. */
  setVolume(v: number): void {
    this.volume = v;
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.rain.setPaused(p);
    this.night.setPaused(p);
  }

  /**
   * Por cuadro, con el tiempo del juego. `h`: altura del jugador; `rain`: la
   * lluvia (0..1); `cloudTop`: el techo de la capa de nubes (null sin nubes);
   * `inCloud`: cuánto está adentro de la nube; `finale`: la cinemática.
   */
  update(dt: number, h: number, rain: number, cloudTop: number | null, inCloud: number, finale: boolean): void {
    if (finale && !this.ended) {
      this.ended = true;
      this.rain.fadeOut(3);
      this.night.fadeOut(3);
    }
    if (!this.ended && cloudTop !== null) {
      if (!this.rainDone) {
        if (this.rainT < 0 && rain > RAIN_FROM) this.rainT = 0;
        if (this.rainT >= 0) this.rainT += dt;
        if (this.rainT >= RAIN_DELAY) {
          this.rainDone = true;
          this.rain.start(this.paused);
        }
      }
      if (h < cloudTop) this.belowTop = true;
      if (this.belowTop && !this.nightDone && h > cloudTop + ABOVE && inCloud < 0.05) {
        this.nightDone = true;
        this.rainDone = true; // si no llegó a sonar, ya no
        this.rain.fadeOut(5);
        this.night.start(this.paused);
      }
    }
    this.rain.update(dt, this.volume);
    this.night.update(dt, this.volume);
  }
}
