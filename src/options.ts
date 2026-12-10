// El menú de opciones: se abre desde el título y desde la pausa. Cada cambio
// se aplica en el momento (settings.ts avisa a quien escucha).

import { type Settings, resetSettings, setSetting, settings } from './settings.ts';
import { L, type Text, bind, onLang, t } from './i18n.ts';
import { focusQuiet, link } from './ui.ts';
import { uiMove } from './uiSound.ts';

type Refresh = () => void;
type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];

/** [teclas, qué hacen] */
const KEYS: [Text | string, Text][] = [
  ['W', L('empujar (mantener) · caminar', 'push (hold) · walk')],
  ['S', L('soltar la piedra · retroceder', 'let go of the rock · step back')],
  ['A · D', L('de costado', 'sidestep')],
  [L('mouse', 'mouse'), L('mirar y dirigir el empuje', 'look and steer the push')],
  [L('clic izq. · der.', 'left · right click'), L('girar la piedra sobre su eje · sin ella, escalar alternando', 'turn the rock on its axis · without it, climb hand over hand')],
  [L('espacio', 'space'), L('cargar el cuerpo (mantener) y meter el hombro (soltar)', 'load your weight (hold) and heave (release)')],
  ['Shift', L('correr', 'run')],
  ['Esc', L('pausa', 'pause')],
];

export class Options {
  private root: HTMLDivElement;
  private refreshers: Refresh[] = [];
  private onClose: (() => void) | null = null;
  private tabs: { btn: HTMLButtonElement; page: HTMLDivElement }[] = [];
  private tab = 0;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'screen options hidden';
    const box = document.createElement('div');
    box.className = 'options-panel';
    this.root.appendChild(box);
    const head = document.createElement('h2');
    head.className = 'panel-title';
    bind(head, L('Opciones', 'Options'));
    const tabBar = document.createElement('div');
    tabBar.className = 'tabs';
    box.append(head, tabBar);
    const pages = document.createElement('div');
    pages.className = 'tab-pages';
    box.appendChild(pages);
    let panel: HTMLElement = pages;
    const section = (name: Text) => {
      const page = document.createElement('div');
      page.className = 'tab-page';
      pages.appendChild(page);
      const i = this.tabs.length;
      const btn = link(name, () => this.showTab(i), 'tab');
      tabBar.appendChild(btn);
      this.tabs.push({ btn, page });
      panel = page;
    };
    parent.appendChild(this.root);
    // Los clics adentro no llegan a la pausa ni al título que están debajo.
    this.root.addEventListener('click', (e) => e.stopPropagation());

    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const yesNo = [
      { v: true, label: L('sí', 'on') },
      { v: false, label: L('no', 'off') },
    ];

    section(L('general', 'general'));
    // Cada idioma en su propio nombre (no se traduce).
    this.choice(panel, L('idioma', 'language'), 'lang', [
      { v: 'es', label: 'español' },
      { v: 'en', label: 'English' },
    ]);
    this.fullscreen(panel);
    this.choice(panel, L('dificultad', 'difficulty'), 'difficulty', [
      { v: 'facil', label: L('fácil', 'easy') },
      { v: 'normal', label: L('normal', 'normal') },
      { v: 'dificil', label: L('difícil', 'hard') },
    ]);

    section(L('sonido', 'sound'));
    this.slider(panel, L('general', 'master'), 'volume', 0, 1, 0.05, pct);
    this.slider(panel, L('efectos', 'effects'), 'sfx', 0, 1, 0.05, pct);
    this.slider(panel, L('música', 'music'), 'music', 0, 1, 0.05, pct);

    section(L('imagen', 'graphics'));
    this.slider(panel, L('resolución', 'resolution'), 'renderScale', 0.4, 1, 0.05, pct);
    this.choice(panel, L('cuadros por segundo', 'frame rate'), 'fpsCap', [
      { v: 30, label: '30' },
      { v: 60, label: '60' },
    ]);
    this.choice(panel, L('sombras', 'shadows'), 'shadows', [
      { v: 'low', label: L('bajas', 'low') },
      { v: 'medium', label: L('medias', 'medium') },
      { v: 'high', label: L('altas', 'high') },
    ]);
    this.slider(panel, L('campo de visión', 'field of view'), 'fov', 55, 95, 1, (v) => `${v}°`);
    this.slider(panel, L('brillo', 'brightness'), 'brightness', 0.6, 1.4, 0.05, pct);
    this.choice(panel, L('gotas y vista nublada', 'raindrops and blurred vision'), 'visionFx', yesNo);

    section(L('controles', 'controls'));
    this.slider(panel, L('sensibilidad del mouse', 'mouse sensitivity'), 'sensitivity', 0.25, 2.5, 0.05, pct);
    this.choice(panel, L('invertir vertical', 'invert vertical'), 'invertY', yesNo);
    const keys = document.createElement('dl');
    keys.className = 'opt-keys';
    for (const [k, what] of KEYS) {
      keys.append(bind(document.createElement('dt'), k), bind(document.createElement('dd'), what));
    }
    panel.appendChild(keys);

    const foot = document.createElement('div');
    foot.className = 'options-foot';
    foot.appendChild(
      link(L('valores de fábrica', 'restore defaults'), () => {
        resetSettings();
        this.refresh();
      }, 'faint'),
    );
    foot.appendChild(link(L('volver', 'back'), () => this.close()));
    box.appendChild(foot);
    this.showTab(0);

    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.code === 'Escape') this.close();
      // Q / E (o ← → fuera de un deslizador) cambian de pestaña.
      const inRange = (document.activeElement as HTMLInputElement | null)?.type === 'range';
      const d = e.code === 'KeyE' || (!inRange && e.code === 'ArrowRight') ? 1 : e.code === 'KeyQ' || (!inRange && e.code === 'ArrowLeft') ? -1 : 0;
      if (d) {
        e.preventDefault();
        this.showTab((this.tab + d + this.tabs.length) % this.tabs.length);
        uiMove();
      }
    });
    document.addEventListener('fullscreenchange', () => this.refresh());
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(onClose?: () => void): void {
    this.onClose = onClose ?? null;
    this.refresh();
    this.root.classList.remove('hidden');
    focusQuiet(this.tabs[this.tab].btn);
  }

  private showTab(i: number): void {
    this.tab = i;
    this.tabs.forEach((t, j) => {
      t.btn.classList.toggle('on', i === j);
      t.page.classList.toggle('off', i !== j);
    });
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.classList.add('hidden');
    const cb = this.onClose;
    this.onClose = null;
    cb?.();
  }

  private refresh(): void {
    for (const r of this.refreshers) r();
  }

  private row(panel: HTMLElement, label: Text): HTMLDivElement {
    const r = document.createElement('div');
    r.className = 'opt-row';
    const l = document.createElement('span');
    l.className = 'opt-label';
    bind(l, label);
    const c = document.createElement('div');
    c.className = 'opt-ctl';
    r.append(l, c);
    panel.appendChild(r);
    return c;
  }

  private slider(
    panel: HTMLElement,
    label: Text,
    key: NumKey,
    min: number,
    max: number,
    step: number,
    fmt: (v: number) => string,
  ): void {
    const c = this.row(panel, label);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.dataset.key = key;
    input.setAttribute('aria-label', t(label));
    onLang(() => input.setAttribute('aria-label', t(label)));
    input.addEventListener('mouseenter', () => input.focus({ preventScroll: true }));
    const out = document.createElement('span');
    out.className = 'opt-value';
    const show = () => {
      const v = settings[key];
      input.value = String(v);
      out.textContent = fmt(v);
      input.style.setProperty('--fill', `${((v - min) / (max - min)) * 100}%`);
    };
    input.addEventListener('input', () => {
      setSetting(key, Number(input.value) as never);
      show();
    });
    c.append(input, out);
    this.refreshers.push(show);
  }

  private choice<K extends keyof Settings>(panel: HTMLElement, label: Text, key: K, opts: { v: Settings[K]; label: Text | string }[]): void {
    const c = this.row(panel, label);
    const btns = opts.map((o) => {
      const b = link(o.label, () => {
        setSetting(key, o.v);
        show();
      });
      c.appendChild(b);
      return b;
    });
    const show = () => btns.forEach((b, i) => b.classList.toggle('on', opts[i].v === settings[key]));
    this.refreshers.push(show);
  }

  private fullscreen(panel: HTMLElement): void {
    if (!document.fullscreenEnabled) return;
    const c = this.row(panel, L('pantalla completa', 'fullscreen'));
    const set = (on: boolean) => {
      if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => {});
      else if (!on && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
    const yes = link(L('sí', 'on'), () => set(true));
    const no = link(L('no', 'off'), () => set(false));
    c.append(yes, no);
    this.refreshers.push(() => {
      yes.classList.toggle('on', !!document.fullscreenElement);
      no.classList.toggle('on', !document.fullscreenElement);
    });
  }
}
