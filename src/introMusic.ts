// La música del título: "I Got A Plan To Rule The World" de MC Cullah, en
// bucle mientras se está en el título y las opciones. Al empezar se apaga
// despacio, mientras aparece la montaña.
//
// El navegador no deja sonar nada antes de que se toque la página: se
// intenta ya y, si no deja, arranca con el primer clic o tecla.

import { element, onMix, trim } from './audio/mixer.ts';

const SONG = `${import.meta.env.BASE_URL}audio/intro_song_IGotAPlanToRuleTheWorld_cullah.ogg`;
/** Lo fuerte que suena con el volumen al máximo (es más fuerte que los créditos). */
const LEVEL = 0.6;

export class IntroMusic {
  private music = new Audio(SONG);
  private volume = 1;
  private fade = 1;
  private done = false;
  private unlock = () => this.play();

  constructor() {
    this.music.loop = true;
    // Se baja cuando ya está el resto (preload), o al darle play.
    this.music.preload = 'none';
    this.apply();
    onMix(() => this.apply());
    element('musicaTitulo', () => (this.music.paused ? 0 : this.music.volume));
  }

  /** Empieza a bajarla (suena mientras baja: no hace falta esperarla). */
  preload(): void {
    if (this.music.preload === 'auto') return;
    this.music.preload = 'auto';
    this.music.load();
  }

  /** Resuelve cuando ya puede sonar de corrido (o a los `maxMs`, para no trabar). */
  whenReady(maxMs = 6000): Promise<void> {
    if (this.music.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.music.removeEventListener('canplaythrough', done);
        resolve();
      };
      const t = setTimeout(done, maxMs);
      this.music.addEventListener('canplaythrough', done);
    });
  }

  start(): void {
    this.play();
    window.addEventListener('pointerdown', this.unlock);
    window.addEventListener('keydown', this.unlock);
  }

  private play(): void {
    if (this.done || !this.music.paused) return;
    this.music.play().then(
      () => {
        window.removeEventListener('pointerdown', this.unlock);
        window.removeEventListener('keydown', this.unlock);
      },
      () => {},
    );
  }

  /** De nuevo desde el principio (al volver al título). */
  restart(): void {
    this.done = false;
    this.fade = 1;
    this.apply();
    this.music.currentTime = 0;
    this.start();
  }

  /** Volumen del jugador (opciones), 0..1. */
  setVolume(v: number): void {
    this.volume = v;
    this.apply();
  }

  /** Se apaga en `seconds` y no vuelve. */
  fadeOut(seconds: number): void {
    if (this.done) return;
    this.done = true;
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 1000 / seconds);
      // Más rápido al principio, con cola larga (como un fader).
      this.fade = Math.max(0, (1 - k) ** 2);
      this.apply();
      if (k < 1) requestAnimationFrame(step);
      else this.music.pause();
    };
    requestAnimationFrame(step);
  }

  private apply(): void {
    this.music.volume = Math.min(1, LEVEL * this.volume * this.fade * trim('musicaTitulo'));
  }
}
