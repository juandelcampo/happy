// Ajustes del jugador (sonido, imagen, controles): se eligen en el menú de
// opciones (options.ts) y se guardan en el navegador. Son distintos de los
// parámetros de diseño de config.ts, que solo toca el panel de depuración.

import { P } from './config.ts';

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
  /** Cuánto cuesta subir. */
  difficulty: 'facil' | 'normal' | 'dificil';
}

/**
 * Lo que cambia cada dificultad (× los valores de diseño): la fuerza de las
 * manos, cuánto aguanta el cuerpo antes de cansarse, cuánto empuja el viento
 * a la piedra y cuánta fuerza se pierde cuando resbala un pie. Corridas un
 * escalón el 2026-12-09 (Juan): la normal es la que era fácil y la difícil, la
 * que era normal; la difícil de antes (todo × 1, los valores de diseño) no está.
 */
export const DIFFICULTY: Record<Settings['difficulty'], { force: number; aerobic: number; wind: number; slip: number }> = {
  facil: { force: 1.35, aerobic: 2, wind: 0.25, slip: 0.15 },
  normal: { force: 1.25, aerobic: 1.6, wind: 0.4, slip: 0.3 },
  dificil: { force: 1.15, aerobic: 1.25, wind: 0.7, slip: 0.6 },
};

/** Los multiplicadores de la dificultad elegida. */
export function difficulty(): (typeof DIFFICULTY)['normal'] {
  return DIFFICULTY[settings.difficulty] ?? DIFFICULTY.normal;
}

/** La fuerza de diseño de una mano en esta dificultad (N). */
export function handForceBase(): number {
  return settings.difficulty === 'dificil' ? P.handForceHard : P.handForce;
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
  difficulty: 'normal',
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
    if (!(s.difficulty in DIFFICULTY)) s.difficulty = DEFAULTS.difficulty;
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
