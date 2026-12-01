// Ajustes del jugador (sonido, imagen, controles): se eligen en el menú de
// opciones (options.ts) y se guardan en el navegador. Son distintos de los
// parámetros de diseño de config.ts, que solo toca el panel de depuración.

export interface Settings {
  lang: 'es' | 'en';
  /** 0..1 */
  volume: number;
  /** 0..1: el cuerpo, la piedra, el mundo y el clima. */
  sfx: number;
  /** 0..1: el tema de los créditos. */
  music: number;
  /** Fracción de la resolución de la ventana a la que se dibuja. */
  renderScale: number;
  fpsCap: 30 | 60;
  shadows: 'low' | 'medium' | 'high';
  /** Grados (vertical). */
  fov: number;
  /** Multiplica la exposición. */
  brightness: number;
  /** Gotas sobre la vista y la vista que se nubla de cansancio. */
  visionFx: boolean;
  /** Multiplica la sensibilidad del mouse. */
  sensitivity: number;
  invertY: boolean;
}

/** El del navegador: español si lo pide, si no inglés. */
function browserLang(): Settings['lang'] {
  const langs = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language];
  for (const l of langs) {
    if (l.toLowerCase().startsWith('es')) return 'es';
    if (l.toLowerCase().startsWith('en')) return 'en';
  }
  return 'en';
}

export const DEFAULTS: Settings = {
  lang: browserLang(),
  volume: 0.8,
  sfx: 1,
  music: 1,
  renderScale: 0.7,
  fpsCap: 30,
  shadows: 'medium',
  fov: 68,
  brightness: 1,
  visionFx: true,
  sensitivity: 1,
  invertY: false,
};

export const SHADOW_SIZES: Record<Settings['shadows'], number> = { low: 1024, medium: 2048, high: 4096 };

const KEY = 'happy.settings';

function load(): Settings {
  const s = { ...DEFAULTS };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return s;
    const saved = JSON.parse(raw) as Partial<Settings>;
    // Solo lo que existe y tiene el tipo correcto (versiones viejas, a mano).
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (k in saved && typeof saved[k] === typeof DEFAULTS[k]) (s as Record<string, unknown>)[k] = saved[k];
    }
    if (s.lang !== 'es' && s.lang !== 'en') s.lang = DEFAULTS.lang;
  } catch {
    /* sin almacenamiento: los de fábrica */
  }
  return s;
}

export const settings: Settings = load();

const listeners: ((s: Settings) => void)[] = [];

/** Llama ya y cada vez que cambia algo. */
export function onSettings(fn: (s: Settings) => void): void {
  listeners.push(fn);
  fn(settings);
}

export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]): void {
  settings[k] = v;
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* sin almacenamiento: vale para esta vez */
  }
  for (const fn of listeners) fn(settings);
}

export function resetSettings(): void {
  Object.assign(settings, DEFAULTS);
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nada */
  }
  for (const fn of listeners) fn(settings);
}
