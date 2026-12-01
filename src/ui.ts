// Piezas de los menús: botones de texto y navegación con el teclado. El mouse
// y las flechas mueven el mismo foco, así siempre hay una opción marcada.

import { type Text, bind } from './i18n.ts';
import { uiMove, uiSelect } from './uiSound.ts';

/** Mover el foco sin sonido (al abrir un menú). */
let quiet = false;
export function focusQuiet(el: HTMLElement): void {
  quiet = true;
  el.focus({ preventScroll: true });
  quiet = false;
}

export function link(text: Text | string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `link ${cls}`.trim();
  bind(b, text);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    uiSelect();
    onClick();
  });
  b.addEventListener('mouseenter', () => {
    if (document.activeElement !== b) b.focus({ preventScroll: true });
  });
  b.addEventListener('focus', () => {
    if (!quiet) uiMove();
  });
  return b;
}

/** Un menú vertical: ↑ ↓ (o W S) eligen, Enter acepta (lo hace el botón). */
export class Menu {
  readonly el: HTMLElement;
  private items: HTMLButtonElement[] = [];

  /** `active`: si este menú es el que manda ahora (visible y sin nada encima). */
  constructor(parent: HTMLElement, cls: string, private active: () => boolean) {
    this.el = document.createElement('nav');
    this.el.className = `menu ${cls}`;
    parent.appendChild(this.el);
    window.addEventListener('keydown', (e) => {
      if (!this.active()) return;
      const d = e.code === 'ArrowDown' || e.code === 'KeyS' ? 1 : e.code === 'ArrowUp' || e.code === 'KeyW' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      this.move(d);
    });
  }

  add(text: Text | string, onClick: () => void): HTMLButtonElement {
    const b = link(text, onClick);
    b.style.setProperty('--i', String(this.items.length));
    this.items.push(b);
    this.el.appendChild(b);
    return b;
  }

  private visible(): HTMLButtonElement[] {
    return this.items.filter((b) => !b.classList.contains('hidden') && !b.disabled);
  }

  private move(d: number): void {
    const list = this.visible();
    if (!list.length) return;
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length;
    list[next].focus({ preventScroll: true });
  }

  /** Marca la primera opción (sin sonido). */
  focusFirst(): void {
    const b = this.visible()[0];
    if (b) focusQuiet(b);
  }
}
