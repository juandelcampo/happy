// Selector de tramo al arrancar (solo en desarrollo). Elegir es también el
// clic que el navegador pide para el audio y el mouse.
//
// Teclas: Enter sigue donde estaba (o la base) · P la presentación · 0 la base · 1–9 cada tramo
// · C la cima · R el recorrido sin la piedra.

import { type DevTweaks, type HandsPreset, type Moment, saveTweaks, savedTweaks } from './devStart.ts';

export type DevChoice =
  | { kind: 'resume' }
  | { kind: 'start' }
  | { kind: 'landing'; i: number }
  | { kind: 'summit' }
  | { kind: 'tour' }
  | { kind: 'moment'; name: string };

export interface DevMenuInfo {
  canResume: boolean;
  landings: string[];
  summit: boolean;
  moments: Moment[];
  onRemoveMoment: (name: string) => void;
}

const CSS = `
.devmenu { position: absolute; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,.55); font: 13px/1.4 ui-monospace, 'SF Mono', Menlo, Consolas, monospace; color: #e8e2d4; }
.devmenu .box { width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto;
  background: rgba(14,13,12,.92); border: 1px solid #3a3631; border-radius: 6px; padding: 18px 20px; }
.devmenu h2 { font: 600 13px/1 inherit; letter-spacing: .06em; text-transform: uppercase; margin: 0 0 14px; color: #a89f8e; }
.devmenu h3 { font: 600 11px/1 inherit; letter-spacing: .06em; text-transform: uppercase; margin: 16px 0 8px; color: #7d7568; }
.devmenu .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
.devmenu button { font: inherit; color: inherit; text-align: left; background: #221f1c; border: 1px solid #3a3631;
  border-radius: 4px; padding: 7px 9px; cursor: pointer; display: flex; gap: 8px; align-items: baseline; }
.devmenu button:hover, .devmenu button:focus-visible { background: #34302b; border-color: #6d6558; outline: none; }
.devmenu button.main { width: 100%; padding: 10px 12px; background: #3b342b; border-color: #8a7a60; }
.devmenu kbd { font: inherit; font-size: 11px; color: #8a8170; min-width: 1.2em; }
.devmenu .sectors { display: flex; flex-direction: column; gap: 6px; }
.devmenu .sector { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.devmenu .sector > span { width: 130px; color: #a89f8e; }
.devmenu button.landing { min-width: 48px; justify-content: center; }
.devmenu button.landing kbd { display: none; }
.devmenu .moment { display: flex; gap: 6px; }
.devmenu .moment button:first-child { flex: 1; }
.devmenu .moment small { color: #7d7568; margin-left: auto; }
.devmenu .opts { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; align-items: center; }
.devmenu select, .devmenu input[type=range] { font: inherit; color: inherit; background: #221f1c; border: 1px solid #3a3631; border-radius: 4px; padding: 3px 6px; }
.devmenu label.chk { display: flex; gap: 6px; align-items: center; cursor: pointer; }
.devmenu .foot { margin-top: 14px; color: #7d7568; font-size: 12px; }
.devmenu .foot a { color: #a89f8e; }
`;

export function showDevMenu(root: HTMLElement, info: DevMenuInfo): Promise<{ choice: DevChoice; tweaks: DevTweaks }> {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const el = document.createElement('div');
  el.className = 'devmenu';
  root.appendChild(el);

  const t = savedTweaks();

  return new Promise((resolve) => {
    const done = (choice: DevChoice) => {
      const tweaks = readTweaks();
      saveTweaks(tweaks);
      window.removeEventListener('keydown', onKey, true);
      el.remove();
      style.remove();
      resolve({ choice, tweaks });
    };

    const box = document.createElement('div');
    box.className = 'box';
    el.appendChild(box);
    const h = (tag: string, text: string) => {
      const e = document.createElement(tag);
      e.textContent = text;
      box.appendChild(e);
      return e;
    };
    const btn = (parent: HTMLElement, label: string, key: string, choice: DevChoice, cls = '') => {
      const b = document.createElement('button');
      b.className = cls;
      b.innerHTML = `<kbd>${key}</kbd><span></span>`;
      b.querySelector('span')!.textContent = label;
      b.onclick = () => done(choice);
      parent.appendChild(b);
      return b;
    };

    h('h2', 'Happy · desarrollo');
    const first = info.canResume
      ? btn(box, 'Seguir donde estaba', '↵', { kind: 'resume' }, 'main')
      : btn(box, 'Desde la base', '↵', { kind: 'start' }, 'main');
    // Como el público: carga, título, opciones (recarga con ?intro).
    // En una montaña legacy, sin salir de ella.
    const q = new URLSearchParams(location.search);
    const keep = q.has('legacy') ? 'legacy&' : q.has('rampa') ? 'rampa&' : q.has('montana2') ? 'montana2&' : q.has('montana3') ? 'montana3&' : q.has('montana4') ? 'montana4&' : q.has('montana4limpia') ? 'montana4limpia&' : '';
    const toIntro = () => location.assign(`${location.pathname}?${keep}intro`);
    const toArrival = () => location.assign(`${location.pathname}?${keep}llegada`);
    const intro = document.createElement('button');
    intro.className = 'main';
    intro.style.marginTop = '6px';
    intro.innerHTML = '<kbd>P</kbd><span>Presentación (carga, título y menú, como el público)</span>';
    intro.onclick = toIntro;
    box.appendChild(intro);
    // Subir solo, sin la piedra: para ver el camino, el clima y la hora.
    const tour = btn(box, 'Recorrido sin la piedra (caminás vos; el clima y la hora pasan)', 'R', { kind: 'tour' }, 'main');
    tour.style.marginTop = '6px';
    // La llegada: la piedra cae del cielo y la empujás (sin título).
    const arr = document.createElement('button');
    arr.className = 'main';
    arr.style.marginTop = '6px';
    arr.innerHTML = '<kbd>L</kbd><span>La llegada (la piedra cae del cielo; después, a empujarla)</span>';
    arr.onclick = toArrival;
    box.appendChild(arr);
    // Las otras montañas (legacy): la procedural y la rampa de pruebas.
    const other = document.createElement('p');
    other.className = 'foot';
    other.style.marginTop = '8px';
    const link = (label: string, query: string) => {
      const a = document.createElement('a');
      a.href = `${location.pathname}${query}`;
      a.textContent = label;
      a.style.color = 'inherit';
      return a;
    };
    other.append(
      keep === 'montana2&' || keep === 'montana3&' || keep === 'montana4&' || keep === 'montana4limpia&' ? 'Estás en la montaña de prueba · ' : keep ? 'Estás en una montaña legacy · ' : 'Otras: ',
      ...(keep
        ? [link('volver a la del juego', '')]
        : [link('de prueba: varias subidas', '?montana2'), ' · ', link('de prueba: la roja, con paredones', '?montana3'), ' · ', link('de prueba: una sola cima (Rugged)', '?montana4'), ' · ', link('la misma, como viene el modelo', '?montana4limpia'), ' · ', link('la montaña procedural', '?legacy'), ' · ', link('la rampa', '?rampa')]),
    );
    box.appendChild(other);

    h('h3', 'Ir a');
    const sectors = document.createElement('div');
    sectors.className = 'sectors';
    box.appendChild(sectors);
    if (info.canResume) {
      const row = document.createElement('div');
      row.className = 'sector';
      sectors.appendChild(row);
      btn(row, 'La base (de cero)', '0', { kind: 'start' });
    }
    // Los rellanos se llaman «Rellano 4 · La ladera»: una fila por sector.
    let row: HTMLDivElement | null = null;
    let current = '';
    info.landings.forEach((name, i) => {
      const [label, sector = ''] = name.split(' · ');
      if (!row || sector !== current) {
        current = sector;
        row = document.createElement('div');
        row.className = 'sector';
        const t = document.createElement('span');
        t.textContent = sector || '—';
        row.appendChild(t);
        sectors.appendChild(row);
      }
      const b = btn(row, label.replace(/^Rellano\s*/i, ''), i < 9 ? String(i + 1) : '', { kind: 'landing', i }, 'landing');
      b.title = name;
    });
    if (info.summit) {
      const r = document.createElement('div');
      r.className = 'sector';
      sectors.appendChild(r);
      btn(r, 'La cima (dispara el final)', 'C', { kind: 'summit' });
    }

    if (info.moments.length) {
      h('h3', 'Momentos guardados');
      const list = document.createElement('div');
      list.className = 'grid';
      list.style.gridTemplateColumns = '1fr';
      box.appendChild(list);
      for (const m of [...info.moments].reverse()) {
        const row = document.createElement('div');
        row.className = 'moment';
        list.appendChild(row);
        const b = btn(row, m.name, '', { kind: 'moment', name: m.name });
        const when = document.createElement('small');
        when.textContent = new Date(m.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
        b.appendChild(when);
        const x = document.createElement('button');
        x.textContent = '✕';
        x.title = 'Borrar este momento';
        x.onclick = () => {
          if (!confirm(`¿Borrar «${m.name}»?`)) return;
          info.onRemoveMoment(m.name);
          row.remove();
        };
        row.appendChild(x);
      }
    }

    h('h3', 'Al llegar');
    const opts = document.createElement('div');
    opts.className = 'opts';
    box.appendChild(opts);
    const select = (label: string, values: [string, string][], current: string) => {
      const l = document.createElement('span');
      l.textContent = label;
      const s = document.createElement('select');
      for (const [v, text] of values) s.add(new Option(text, v, false, v === current));
      opts.append(l, s);
      return s;
    };
    const fatigueSel = select('cansancio', [['', 'como esté'], ['0', '0'], ['0.5', '0,5'], ['0.8', '0,8'], ['1', '1 (agotado)']], t.fatigue === null ? '' : String(t.fatigue));
    const handsSel = select('manos', [['', 'como estén'], ['limpias', 'limpias'], ['media', 'a media subida'], ['destrozadas', 'destrozadas']], t.hands ?? '');
    const hourSel = select('hora', [['', 'según la altura'], ['0', '0'], ['0.25', '0,25'], ['0.5', '0,5'], ['0.75', '0,75'], ['1', '1']], t.hour === null ? '' : String(t.hour));
    const chk = (label: string, on: boolean) => {
      const l = document.createElement('label');
      l.className = 'chk';
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = on;
      l.append(c, label);
      opts.append(document.createElement('span'), l);
      return c;
    };
    const noFatigue = chk('sin cansancio', t.noFatigue);
    const noLeash = chk('sin correa', t.noLeash);

    const foot = document.createElement('p');
    foot.className = 'foot';
    foot.innerHTML = `En el juego: <b>F2</b> panel · <b>F3</b> cámara libre · <b>F4</b> velocidad del tiempo · <b>F8</b> coordenadas (<b>F9</b> las copia) · en el recorrido: <b>+ −</b> más o menos rápido, <b>RePág AvPág</b> rellano siguiente / anterior · la presentación también con <b>?intro</b> en la URL`;
    box.appendChild(foot);

    const readTweaks = (): DevTweaks => ({
      fatigue: fatigueSel.value === '' ? null : Number(fatigueSel.value),
      hands: (handsSel.value || null) as HandsPreset | null,
      hour: hourSel.value === '' ? null : Number(hourSel.value),
      noFatigue: noFatigue.checked,
      noLeash: noLeash.checked,
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLSelectElement) return;
      // Enter sobre un botón con foco: que lo apriete el navegador.
      if (e.code === 'Enter' && e.target instanceof HTMLButtonElement) return;
      const n = e.code.startsWith('Digit') ? Number(e.code.slice(5)) : NaN;
      if (e.code === 'Enter') first.click();
      else if (n === 0) done({ kind: 'start' });
      else if (n >= 1 && n <= info.landings.length) done({ kind: 'landing', i: n - 1 });
      else if (e.code === 'KeyC' && info.summit) done({ kind: 'summit' });
      else if (e.code === 'KeyP') toIntro();
      else if (e.code === 'KeyR') done({ kind: 'tour' });
      else if (e.code === 'KeyL') toArrival();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    first.focus();
  });
}
