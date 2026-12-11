// La mezcla: cada sonido del juego pasa por un canal con su propio nivel
// (en dB, 0 = como está en el código) y un medidor. Sirve para nivelar los
// sonidos de a poco desde el panel de depuración (F2): los niveles quedan
// guardados en el navegador y se copian como texto para fijarlos en el código.
//
// Cada canal recuerda en qué sectores de la montaña sonó: el panel muestra
// solo los de donde se está.

/** Los canales, en el orden del mixer. */
export const CHANNELS = [
  ['viento', 'viento'],
  ['rafagas', 'ráfagas (clima)'],
  ['lluvia', 'lluvia'],
  ['truenos', 'truenos'],
  ['chicharras', 'chicharras'],
  ['grillos', 'grillos'],
  ['pajaros', 'pájaros'],
  ['mosca', 'mosca'],
  ['lobos', 'lobos'],
  ['ripio', 'piedra: ripio'],
  ['golpes', 'piedra: golpes'],
  ['derrumbes', 'desprendimientos'],
  ['pasos', 'pasos'],
  ['manos', 'manos'],
  ['respiracion', 'respiración'],
  ['alientoPiedra', 'piedra: respiración'],
  ['susurro', 'piedra: susurro'],
  ['quejidos', 'quejidos'],
  ['corazon', 'corazón'],
  ['cuerpo', 'golpes al cuerpo'],
  ['cartel', 'cartel'],
  ['meteorito', 'meteorito'],
  ['musicaTitulo', 'música: título'],
  ['musicaNoche', 'música: noche'],
  ['musicaFinal', 'música: final'],
  ['interfaz', 'menús'],
] as const;

export type ChannelId = (typeof CHANNELS)[number][0];

const STORAGE_KEY = 'happy.dev.mix';
/** Por debajo de esto (dBFS) el canal no cuenta como "sonando". */
const HEARD_DB = -66;

interface Channel {
  id: ChannelId;
  label: string;
  db: number;
  gains: GainNode[];
  taps: AnalyserNode[];
  /** Canales de <audio>: el volumen con que suena ahora (0 si está parado). */
  elements: (() => number)[];
  /** Nivel medido ahora (dBFS, con caída lenta para leerlo). */
  level: number;
}

const channels = new Map<ChannelId, Channel>(
  CHANNELS.map(([id, label]) => [id, { id, label, db: 0, gains: [], taps: [], elements: [], level: -Infinity }]),
);
const listeners: (() => void)[] = [];
/** Sector → canales que sonaron ahí. */
const heardIn = new Map<string, Set<ChannelId>>();
let sector = '';
let buf: Float32Array<ArrayBuffer> | null = null;

try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, number>;
  for (const [id, db] of Object.entries(saved)) {
    const c = channels.get(id as ChannelId);
    if (c && Number.isFinite(db)) c.db = db;
  }
} catch {
  /* sin almacenamiento (pruebas): todo en 0 dB */
}

const toGain = (db: number) => Math.pow(10, db / 20);

/** Un canal de Web Audio: devuelve su entrada (va a `dest`). */
export function bus(ctx: BaseAudioContext, id: ChannelId, dest: AudioNode): GainNode {
  const c = channels.get(id)!;
  const g = ctx.createGain();
  g.gain.value = toGain(c.db);
  g.connect(dest);
  const tap = ctx.createAnalyser();
  tap.fftSize = 512;
  // Los medidores, solo con el panel del mezclador abierto: cada uno procesa
  // todo lo que pasa por su canal, y son una veintena (pesaban en el hilo
  // de audio).
  if (metering) g.connect(tap);
  c.gains.push(g);
  c.taps.push(tap);
  return g;
}

/** Cuánto multiplica el canal (para los <audio>, que no pasan por Web Audio). */
let metering = false;
/** Prende o apaga los medidores (el panel del mezclador). */
export function setMetering(on: boolean): void {
  if (on === metering) return;
  metering = on;
  for (const c of channels.values())
    c.gains.forEach((g, i) => {
      if (on) g.connect(c.taps[i]);
      else g.disconnect(c.taps[i]);
    });
}

export function trim(id: ChannelId): number {
  return toGain(channels.get(id)!.db);
}

/** Un canal de <audio>: `level` es el volumen con que suena ahora (0..1, 0 si está parado). */
export function element(id: ChannelId, level: () => number): void {
  channels.get(id)!.elements.push(level);
}

/** Llama cuando cambia un nivel (para reaplicar el volumen de los <audio>). */
export function onMix(fn: () => void): void {
  listeners.push(fn);
}

export function setLevel(id: ChannelId, db: number): void {
  const c = channels.get(id)!;
  c.db = db;
  const g = toGain(db);
  for (const n of c.gains) n.gain.setTargetAtTime(g, n.context.currentTime, 0.03);
  for (const fn of listeners) fn();
  try {
    const out: Record<string, number> = {};
    for (const ch of channels.values()) if (ch.db !== 0) out[ch.id] = ch.db;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    /* ignorar */
  }
}

/** Dónde se está (nombre del sector de la montaña, o "título"). */
export function setSector(name: string): void {
  sector = name;
}

export function currentSector(): string {
  return sector;
}

/** Mide los canales (unas veces por segundo) y anota cuáles sonaron en este sector. */
export function poll(dt: number): void {
  let heard = heardIn.get(sector);
  if (!heard) heardIn.set(sector, (heard = new Set()));
  for (const c of channels.values()) {
    let peak = 0;
    for (const tap of c.taps) {
      if (!buf || buf.length !== tap.fftSize) buf = new Float32Array(tap.fftSize);
      tap.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      peak = Math.max(peak, Math.sqrt(sum / buf.length));
    }
    for (const el of c.elements) peak = Math.max(peak, el() * 0.25); // una canción a volumen 1 ronda −12 dBFS
    const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
    // Sube enseguida, baja despacio (como un vúmetro).
    c.level = db > c.level ? db : Math.max(db, c.level - 20 * dt);
    if (db > HEARD_DB) heard.add(c.id);
  }
}

export interface ChannelView {
  id: ChannelId;
  label: string;
  db: number;
  level: number;
  heardHere: boolean;
}

export function view(): ChannelView[] {
  const heard = heardIn.get(sector);
  return [...channels.values()].map((c) => ({ id: c.id, label: c.label, db: c.db, level: c.level, heardHere: !!heard?.has(c.id) }));
}

/** Los niveles como texto, para pasarlos y fijarlos en el código. */
export function report(): string {
  const fmt = (db: number) => `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1).replace('.', ',')} dB`;
  const where = (id: ChannelId) => [...heardIn].filter(([, set]) => set.has(id)).map(([s]) => s);
  const lines = [...channels.values()]
    .filter((c) => c.db !== 0)
    .map((c) => {
      const w = where(c.id);
      return `- ${c.label}: ${fmt(c.db)}${w.length ? ` (sonó en: ${w.join(', ')})` : ''}`;
    });
  return lines.length ? `Mezcla:\n${lines.join('\n')}` : 'Mezcla: todo en 0 dB';
}
