// El mixer del panel de depuración (F2): un fader por canal (mixer.ts), con
// su medidor. Muestra solo los canales que sonaron en el sector donde se
// está (o todos). Doble clic en un fader lo vuelve a 0 dB. Los niveles
// cambiados se ven abajo, como texto, y se copian con un botón.

import { type ChannelId, currentSector, report, setLevel, setMetering, view } from '../audio/mixer.ts';

const MIN_DB = -30;
const MAX_DB = 12;
/** Piso del medidor (dBFS). */
const FLOOR = -72;

const CSS = `
.mixer { position: absolute; left: 10px; bottom: 10px; z-index: 20; max-width: calc(100% - 340px);
  font: 11px ui-monospace, Menlo, Consolas, monospace; color: #e8e2d4; background: rgba(12, 12, 14, 0.82);
  border-radius: 4px; padding: 8px 10px 10px; user-select: none; }
.mixer-head { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; flex-wrap: wrap; }
.mixer-head b { font-weight: 600; margin-right: auto; }
.mixer button { font: inherit; color: inherit; background: #2a2a30; border: 1px solid #44444c; border-radius: 3px;
  padding: 2px 7px; cursor: pointer; }
.mixer button:hover { background: #3a3a42; }
.mixer-strips { display: flex; gap: 4px; overflow-x: auto; padding-bottom: 2px; }
.mixer-strip { width: 62px; flex: none; display: flex; flex-direction: column; align-items: center; gap: 4px;
  background: rgba(255, 255, 255, 0.04); border-radius: 3px; padding: 5px 2px; }
.mixer-strip.changed { background: rgba(255, 200, 120, 0.1); }
.mixer-strip .name { height: 26px; text-align: center; line-height: 1.15; overflow: hidden; }
.mixer-strip .body { display: flex; gap: 5px; height: 130px; }
.mixer-strip input { writing-mode: vertical-lr; direction: rtl; width: 18px; height: 100%; margin: 0; cursor: ns-resize;
  accent-color: #d9b77e; }
.mixer-strip .meter { width: 6px; height: 100%; background: #1c1c20; position: relative; border-radius: 2px; overflow: hidden; }
.mixer-strip .meter i { position: absolute; left: 0; right: 0; bottom: 0; background: linear-gradient(to top, #5f9e6a 60%, #d7c25a 85%, #d0614f); }
.mixer-strip .db { font-variant-numeric: tabular-nums; }
.mixer-strip .lvl { opacity: 0.55; font-variant-numeric: tabular-nums; }
.mixer-empty { opacity: 0.6; padding: 10px 4px; }
.mixer pre { margin: 8px 0 0; white-space: pre-wrap; opacity: 0.85; max-height: 120px; overflow: auto; }
`;

const fmt = (db: number) => `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1).replace('.', ',')}`;

interface Strip {
  root: HTMLDivElement;
  input: HTMLInputElement;
  db: HTMLDivElement;
  lvl: HTMLDivElement;
  bar: HTMLElement;
}

export class MixerPanel {
  private root: HTMLDivElement;
  private title: HTMLElement;
  private stripsEl: HTMLDivElement;
  private text: HTMLPreElement;
  private strips = new Map<ChannelId, Strip>();
  private shown = '';
  private all = false;
  private allBtn: HTMLButtonElement;
  private last = 0;

  constructor(parent: HTMLElement) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.className = 'mixer';
    this.root.style.display = 'none';
    // Que los clics del mixer no tomen el mouse para el juego.
    this.root.addEventListener('click', (e) => e.stopPropagation());
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    const head = this.root.appendChild(document.createElement('div'));
    head.className = 'mixer-head';
    this.title = head.appendChild(document.createElement('b'));
    this.allBtn = this.button(head, 'ver todos', () => {
      this.all = !this.all;
      this.allBtn.textContent = this.all ? 'solo este sector' : 'ver todos';
      this.shown = '';
    });
    this.button(head, 'copiar niveles', (b) => {
      void navigator.clipboard?.writeText(report()).then(() => {
        b.textContent = 'copiado ✓';
        setTimeout(() => (b.textContent = 'copiar niveles'), 1500);
      });
    });
    this.button(head, 'todo a 0 dB', () => {
      if (!confirm('¿Volver todos los canales a 0 dB?')) return;
      for (const c of view()) if (c.db !== 0) setLevel(c.id, 0);
      this.sync();
    });
    this.stripsEl = this.root.appendChild(document.createElement('div'));
    this.stripsEl.className = 'mixer-strips';
    this.text = this.root.appendChild(document.createElement('pre'));
    parent.appendChild(this.root);
  }

  private button(parent: HTMLElement, label: string, onClick: (b: HTMLButtonElement) => void): HTMLButtonElement {
    const b = parent.appendChild(document.createElement('button'));
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => onClick(b));
    return b;
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
    if (v) this.shown = '';
    setMetering(v);
  }

  private strip(id: ChannelId, label: string): Strip {
    let s = this.strips.get(id);
    if (s) return s;
    const root = document.createElement('div');
    root.className = 'mixer-strip';
    root.title = 'doble clic: 0 dB';
    const name = root.appendChild(document.createElement('div'));
    name.className = 'name';
    name.textContent = label;
    const body = root.appendChild(document.createElement('div'));
    body.className = 'body';
    const input = body.appendChild(document.createElement('input'));
    input.type = 'range';
    input.min = String(MIN_DB);
    input.max = String(MAX_DB);
    input.step = '0.5';
    const meter = body.appendChild(document.createElement('div'));
    meter.className = 'meter';
    const bar = meter.appendChild(document.createElement('i'));
    const db = root.appendChild(document.createElement('div'));
    db.className = 'db';
    const lvl = root.appendChild(document.createElement('div'));
    lvl.className = 'lvl';
    lvl.title = 'lo que suena ahora (dBFS)';
    input.addEventListener('input', () => {
      setLevel(id, Number(input.value));
      this.sync();
    });
    input.addEventListener('dblclick', () => {
      setLevel(id, 0);
      this.sync();
    });
    // Las flechas mueven el fader, no el juego ni los menús.
    input.addEventListener('keydown', (e) => e.stopPropagation());
    s = { root, input, db, lvl, bar };
    this.strips.set(id, s);
    return s;
  }

  /** Los valores en pantalla, según la mezcla. */
  private sync(): void {
    for (const c of view()) {
      const s = this.strips.get(c.id);
      if (!s) continue;
      if (document.activeElement !== s.input) s.input.value = String(c.db);
      s.db.textContent = `${fmt(c.db)} dB`;
      s.root.classList.toggle('changed', c.db !== 0);
    }
    this.text.textContent = report();
  }

  update(): void {
    if (this.root.style.display === 'none') return;
    const now = performance.now();
    if (now - this.last < 66) return;
    this.last = now;
    const channels = view();
    const list = channels.filter((c) => this.all || c.heardHere);
    const key = currentSector() + '|' + list.map((c) => c.id).join(',');
    if (key !== this.shown) {
      this.shown = key;
      this.title.textContent = `Mezcla · ${currentSector() || '—'}`;
      this.stripsEl.textContent = '';
      for (const c of list) this.stripsEl.appendChild(this.strip(c.id, c.label).root);
      if (!list.length) {
        const empty = this.stripsEl.appendChild(document.createElement('div'));
        empty.className = 'mixer-empty';
        empty.textContent = 'Todavía no sonó nada en este sector (aparecen a medida que suenan).';
      }
      this.sync();
    }
    for (const c of list) {
      const s = this.strips.get(c.id)!;
      const k = Number.isFinite(c.level) ? Math.max(0, Math.min(1, (c.level - FLOOR) / -FLOOR)) : 0;
      s.bar.style.height = `${(k * 100).toFixed(1)}%`;
      s.lvl.textContent = Number.isFinite(c.level) && c.level > FLOOR ? c.level.toFixed(0) : '—';
    }
  }
}
