// Idiomas: español e inglés. Cada texto va con sus dos versiones donde se usa
// (L('empezar', 'start')); los elementos atados con bind() cambian solos al
// elegir otro idioma en las opciones. Las herramientas de desarrollo quedan en
// español.

import { onSettings, settings } from './settings.ts';

export type Lang = 'es' | 'en';
export interface Text {
  es: string;
  en: string;
}

export const L = (es: string, en: string): Text => ({ es, en });

/** El texto en el idioma elegido. */
export function t(x: Text | string): string {
  return typeof x === 'string' ? x : x[settings.lang];
}

export function lang(): Lang {
  return settings.lang;
}

const bound: { el: HTMLElement; x: Text }[] = [];
const listeners: (() => void)[] = [];
let current: Lang | null = null;

/** Pone el texto y lo cambia cuando cambia el idioma. */
export function bind<E extends HTMLElement>(el: E, x: Text | string): E {
  el.textContent = t(x);
  // Atar de nuevo el mismo elemento reemplaza su texto (no se acumulan).
  unbind(el);
  if (typeof x !== 'string') bound.push({ el, x });
  return el;
}

/** Deja de cambiarlo con el idioma (por ejemplo, si se arma por dentro con otros elementos). */
export function unbind(el: HTMLElement): void {
  const i = bound.findIndex((b) => b.el === el);
  if (i >= 0) bound.splice(i, 1);
}

/** Llama cada vez que cambia el idioma (no ya). */
export function onLang(fn: () => void): void {
  listeners.push(fn);
}

onSettings((s) => {
  if (s.lang === current) return;
  const first = current === null;
  current = s.lang;
  if (typeof document !== 'undefined') document.documentElement.lang = s.lang; // sin navegador (pruebas), no hay documento
  if (first) return;
  for (const b of bound) b.el.textContent = t(b.x);
  for (const fn of listeners) fn();
});
