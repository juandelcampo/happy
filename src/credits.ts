// Los créditos del final, con "Master of the Universe" de MC Cullah: en el
// espacio, mientras la piedra va hacia la Tierra (finale.ts). No suben: cada
// área (el juego, la música, los modelos, el sonido...) aparece con un
// fundido a la izquierda, se queda un momento y se va. Arrancan con el tema
// y terminan antes que él.

import { L, type Text, bind } from './i18n.ts';
import { element, onMix, trim } from './audio/mixer.ts';
import { PROP_CREDITS, type PropKey } from './world/propCredits.gen.ts';
import { PLACES } from './world/propPlaces.ts';

/** Los autores de las cosas que están en el camino (más la cueva; los datos completos, con los enlaces: propCredits.gen.ts). */
const USED = new Set<string>([...PLACES.map((p) => p.key), 'cave']);
const PROP_AUTHORS = [...new Set((Object.keys(PROP_CREDITS) as PropKey[]).filter((k) => USED.has(k)).map((k) => PROP_CREDITS[k]).map((c) => c.author.replace(/ /g, '\u00a0')).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
  .join(' · ');

const SONG = `${import.meta.env.BASE_URL}audio/credits_song_Masteroftheuniverse_cullah.ogg`;
/** Duración del tema (s): los créditos y el fundido se acomodan a esto. */
export const SONG_SECONDS = 52.7;

// [rol, nombre(s), nota]. Un rol vacío es un título suelto.
export const LINES: [Text | '', Text | string, (Text | string)?][] = [
  ['', 'Happy'],
  [L('un juego de', 'a game by'), 'Juan del Campo'],
  [L('música · al comienzo', 'music · opening'), '“I Got A Plan To Rule The World”', 'MC Cullah · Be Fear Not Love · CC BY 4.0 · Free Music Archive'],
  [L('música · la lluvia', 'music · the rain'), '“The Pouring Rain”', 'MC Cullah · Be Fear Not Love · CC BY 4.0 · Free Music Archive'],
  [L('música · la noche', 'music · the night'), '“Through Another Man’s Eyes”', 'MC Cullah · Be Fear Not Love · CC BY 4.0 · Free Music Archive'],
  [L('música · al final', 'music · ending'), '“Master of the Universe”', 'MC Cullah · Be Fear Not Love · CC BY 4.0 · Free Music Archive'],
  [L('brazos', 'arms'), L('“Rigged Arms” de mrgyarmati', '“Rigged Arms” by mrgyarmati'), 'CC BY 4.0'],
  [L('la piedra', 'the boulder'), L('“Realistic boulder” de Luke.G', '“Realistic boulder” by Luke.G'), 'CC BY 4.0'],
  [L('la montaña', 'the mountain'), L('“Snow Mountain” de AbsoluteWitchCreations', '“Snow Mountain” by AbsoluteWitchCreations'), 'CC BY 4.0'],
  [L('lajas y rocas', 'slabs and rocks'), L('“Block Sand Rock” de bilgehan.korkmaz', '“Block Sand Rock” by bilgehan.korkmaz'), 'CC BY 4.0'],
  [L('árboles muertos', 'dead trees'), 'waffen2009', 'CC BY 4.0'],
  [L('el cuerpo de la sombra', 'the shadow’s body'), L('assetfactory (cuerpo) · Quaternius (movimientos)', 'assetfactory (body) · Quaternius (motion)'), 'Sketchfab Standard · CC0'],
  [L('el suelo', 'the ground'), 'Amal Kumar · Rob Tuytel', 'Poly Haven · CC0'],
  [L('la luna', 'the moon'), 'NASA · LRO · CGI Moon Kit', L('dominio público', 'public domain')],
  [L('la Tierra', 'the Earth'), 'NASA · Blue Marble 2002', L('dominio público', 'public domain')],
  [L('lo que quedó en el camino', 'what was left along the way'), PROP_AUTHORS, 'Sketchfab · CC BY 4.0'],
  [L('truenos', 'thunder'), 'Dave Welsh · AyaDrevis', 'Freesound · CC0'],
  [L('quejidos', 'groans'), 'DeqstersLab', 'Freesound · CC0'],
  [L('lluvia', 'rain'), 'vibe_crc', 'Freesound · CC0'],
  [L('grillos', 'crickets'), 'kyles · stondi', 'Freesound · CC0'],
  [L('chicharras', 'cicadas'), 'longshot', 'Freesound · CC0'],
  [L('la mosca', 'the fly'), 'mudflea2', 'Freesound · CC0'],
  [L('lobos', 'wolves'), 'betchkal', 'Freesound · CC0'],
  [L('hecho con', 'made with'), 'three.js · Rapier'],
];

/** Las áreas: qué líneas (de LINES), con qué título, y cuándo (s desde que arranca el tema). */
const CARDS: { head: Text | null; from: number; to: number; at: number; until: number }[] = [
  { head: null, from: 0, to: 2, at: 11.5, until: 17 },
  { head: L('música', 'music'), from: 2, to: 6, at: 18, until: 23.8 },
  { head: L('modelos y texturas', 'models and textures'), from: 6, to: 15, at: 24.6, until: 30.6 },
  { head: null, from: 15, to: 16, at: 31.3, until: 37.3 },
  { head: L('sonido', 'sound'), from: 16, to: 23, at: 38, until: 44 },
  { head: null, from: 23, to: 24, at: 44.8, until: 49.5 },
];

export class Credits {
  private root: HTMLDivElement;
  private cards: { el: HTMLDivElement; at: number; until: number }[] = [];
  private music: HTMLAudioElement;
  private t = 0;
  private running = false;
  private paused = false;
  private volume = 1;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'credits hidden';
    for (const c of CARDS) {
      const card = document.createElement('div');
      card.className = 'credit-card';
      if (c.head) bind(card.appendChild(document.createElement('div')), c.head).className = 'credit-head';
      const rows = card.appendChild(document.createElement('div'));
      rows.className = 'credit-rows' + (c.to - c.from > 4 ? ' two' : '');
      LINES.slice(c.from, c.to).forEach(([role, name, note], i) => {
        const b = document.createElement('div');
        b.className = role ? 'credit' : 'credit title';
        // Una lista larga de nombres (los objetos): más chica, en un párrafo.
        if (typeof name === 'string' && name.length > 120) b.classList.add('many');
        b.style.setProperty('--i', String(i));
        if (role) b.appendChild(span('role', role));
        b.appendChild(span('name', name));
        if (note) b.appendChild(span('note', note));
        rows.appendChild(b);
      });
      this.root.appendChild(card);
      this.cards.push({ el: card, at: c.at, until: c.until });
    }
    parent.appendChild(this.root);
    this.music = new Audio(SONG);
    // Se baja cerca de la cima (preload), no al arrancar: son ~0,8 MB.
    this.music.preload = 'none';
    onMix(() => this.setVolume(this.volume));
    element('musicaFinal', () => (this.music.paused ? 0 : this.music.volume));
  }

  /** Que el tema ya esté cargado cuando haga falta. */
  preload(): void {
    if (this.music.preload === 'auto') return;
    this.music.preload = 'auto';
    this.music.load();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.t = 0;
    this.root.classList.remove('hidden');
    for (const c of this.cards) c.el.classList.remove('on', 'off');
    this.music.currentTime = 0;
    this.music.volume = Math.min(1, 0.9 * this.volume * trim('musicaFinal'));
    if (!this.paused) void this.music.play().catch(() => {});
  }

  /** Se corta todo (reinicio, o vuelta al título). */
  stop(): void {
    this.running = false;
    this.music.pause();
    this.root.classList.add('hidden');
    for (const c of this.cards) c.el.classList.remove('on', 'off');
  }

  /** Volumen del jugador (opciones), 0..1. */
  setVolume(v: number): void {
    this.volume = v;
    this.music.volume = Math.min(1, 0.9 * v * trim('musicaFinal'));
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (!this.running) return;
    if (p) this.music.pause();
    else if (this.t < SONG_SECONDS) void this.music.play().catch(() => {});
  }

  /** Tiempo desde que arrancó. */
  get time(): number {
    return this.t;
  }

  /** Saltar a un momento (desarrollo y capturas). */
  seek(t: number): void {
    this.t = t;
    if (this.running) this.music.currentTime = Math.min(t, SONG_SECONDS - 0.1);
  }

  update(dt: number): void {
    if (!this.running) return;
    // El reloj del juego, el mismo de la toma (se pausan juntos con el tema).
    this.t += dt;
    for (const c of this.cards) {
      c.el.classList.toggle('on', this.t >= c.at && this.t < c.until);
      c.el.classList.toggle('off', this.t >= c.until);
    }
  }
}

function span(cls: string, text: Text | string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = cls;
  return bind(s, text);
}
