// Los créditos: suben por la pantalla mientras la piedra cae, con "Master of
// the Universe" de MC Cullah. Arrancan con la música, cuando la piedra se
// desequilibra en la cima, y terminan con ella.

const SONG = `${import.meta.env.BASE_URL}audio/credits_song_Masteroftheuniverse_cullah.ogg`;
/** Duración del tema (s): los créditos y el fundido se acomodan a esto. */
export const SONG_SECONDS = 52.7;

// [rol, nombre(s), nota]. Un rol vacío es un título suelto.
const LINES: [string, string, string?][] = [
  ['', 'Happy'],
  ['un juego de', 'Juan Pablo Cascini'],
  ['música', '“Master of the Universe”', 'MC Cullah · Be Fear Not Love · CC BY-NC-ND 3.0 · Free Music Archive'],
  ['brazos', '“Rigged Arms” de mrgyarmati', 'CC BY 4.0'],
  ['la piedra', '“Realistic boulder” de Luke.G', 'CC BY 4.0'],
  ['lajas y rocas', '“Block Sand Rock” de bilgehan.korkmaz', 'CC BY 4.0'],
  ['árboles muertos', 'waffen2009', 'CC BY 4.0'],
  ['el cuerpo de la sombra', 'Quaternius', 'Universal Animation Library · CC0'],
  ['el suelo', 'Amal Kumar · Rob Tuytel', 'Poly Haven · CC0'],
  ['truenos', 'Dave Welsh · AyaDrevis', 'Freesound · CC0'],
  ['quejidos', 'DeqstersLab', 'Freesound · CC0'],
  ['hecho con', 'three.js · Rapier'],
];

/** Cuándo empiezan a subir y cuándo sale la última línea de la pantalla (s). */
const ROLL_FROM = 2.5;
const ROLL_TO = SONG_SECONDS - 5;

export class Credits {
  private root: HTMLDivElement;
  private reel: HTMLDivElement;
  private music: HTMLAudioElement;
  private t = 0;
  private running = false;
  private paused = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'credits hidden';
    this.reel = document.createElement('div');
    this.reel.className = 'credits-reel';
    for (const [role, name, note] of LINES) {
      const b = document.createElement('div');
      b.className = role ? 'credit' : 'credit title';
      if (role) b.appendChild(span('role', role));
      b.appendChild(span('name', name));
      if (note) b.appendChild(span('note', note));
      this.reel.appendChild(b);
    }
    this.root.appendChild(this.reel);
    parent.appendChild(this.root);
    this.music = new Audio(SONG);
    this.music.preload = 'auto';
  }

  /** Que el tema ya esté cargado cuando haga falta. */
  preload(): void {
    this.music.load();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.t = 0;
    this.root.classList.remove('hidden');
    this.music.currentTime = 0;
    this.music.volume = 0.9;
    if (!this.paused) void this.music.play().catch(() => {});
  }

  /** Se corta todo (reinicio). */
  stop(): void {
    this.running = false;
    this.music.pause();
    this.root.classList.add('hidden');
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

  update(dt: number): void {
    if (!this.running) return;
    // El reloj del juego, el mismo de la caída (se pausan juntos con el tema).
    this.t += dt;
    const vh = this.root.clientHeight;
    const h = this.reel.offsetHeight;
    const k = Math.min(1, Math.max(0, (this.t - ROLL_FROM) / (ROLL_TO - ROLL_FROM)));
    // De abajo de la pantalla hasta que la última línea se va por arriba.
    const y = vh - k * (vh + h);
    this.reel.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`;
  }
}

function span(cls: string, text: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}
