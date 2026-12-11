// Título, la cita de Heráclito, pausa, opciones, créditos y pista de control.
//
// Primero una pre-pantalla (boot): todo se carga y se dibuja en segundo plano,
// detrás del negro, con una línea de progreso. Cuando está, "clic para
// continuar": ese gesto deja sonar la música. Recién ahí se abre el título,
// sobre la piedra girando en el espacio (titleScene.ts), ya completa.

import { BootMeteor } from './bootMeteor.ts';
import { LINES } from './credits.ts';
import { L, type Text, bind, unbind } from './i18n.ts';
import { Options } from './options.ts';
import { Menu, focusQuiet, link } from './ui.ts';
import { uiUnlock } from './uiSound.ts';

const CONTROLS = L(
  'mantener W empuja · clic izquierdo o derecho la gira sobre su eje · el mouse dirige · espacio mete el hombro · S suelta',
  'hold W to push · left or right click turns it on its axis · the mouse steers · space heaves with your shoulder · S lets go',
);

const QUIT = L('menú principal', 'main menu');

export class Screens {
  readonly options: Options;
  private credits: CreditsPanel;
  private title: HTMLDivElement;
  private titleMenu: Menu;
  private boot: HTMLDivElement;
  private bootMeteor: BootMeteor;
  private bootNote: HTMLElement;
  private pause: HTMLDivElement;
  private pauseMenu: Menu;
  private onResume: (() => void) | null = null;
  private fade: HTMLDivElement;
  private quoteEl: HTMLDivElement;
  private hint: HTMLDivElement;
  private saved: HTMLDivElement;
  private savedTimer = 0;
  private hintShown = false;
  private hintDone = false;
  private isReady = false;
  private startResolve: ((choice: 'continue' | 'new') => void) | null = null;
  private continueBtn: HTMLButtonElement;
  private continueSub: HTMLElement;
  private startBtn: HTMLButtonElement;
  private hasSave = false;
  private confirmNew = false;
  private returnBtn: HTMLButtonElement;
  private onReturn: (() => void) | null = null;
  private quitBtn: HTMLButtonElement;
  private confirmQuit = false;
  /** "Menú principal" desde la pausa (lo pone main.ts). */
  onQuit: (() => void) | null = null;

  constructor(root: HTMLElement) {
    const overlay = () => this.options.isOpen || this.credits.isOpen;

    this.title = el(root, 'screen title menu-screen', '');
    el(this.title, 'shade', '');
    el(this.title, 'brand', `<h1>Happy</h1>`);
    this.titleMenu = new Menu(this.title, 'main-menu hidden', () => this.isReady && !!this.startResolve && !overlay());
    // Continuar (si hay un rellano guardado), con el rellano debajo.
    this.continueBtn = this.titleMenu.add('', () => this.start('continue'));
    unbind(this.continueBtn);
    this.continueBtn.textContent = '';
    this.continueBtn.appendChild(bind(document.createElement('span'), L('continuar', 'continue')));
    this.continueSub = this.continueBtn.appendChild(document.createElement('span'));
    this.continueSub.className = 'sub';
    this.continueBtn.classList.add('hidden');
    this.startBtn = this.titleMenu.add(L('empezar', 'start'), () => this.newGame());
    // Pedir confirmación se deshace al irse de la opción.
    this.startBtn.addEventListener('blur', () => {
      if (!this.confirmNew) return;
      this.confirmNew = false;
      bind(this.startBtn, L('nueva partida', 'new game'));
    });
    this.titleMenu.add(L('opciones', 'options'), () => this.openOver(this.title, (cb) => this.options.open(cb)));
    this.titleMenu.add(L('créditos', 'credits'), () => this.openOver(this.title, (cb) => this.credits.open(cb)));
    const tf = el(this.title, 'screen-foot', `<span></span><span>v${__VERSION__}</span>`);
    bind(tf.firstElementChild as HTMLElement, L('↑ ↓ elegir · Enter aceptar', '↑ ↓ select · Enter confirm'));

    this.pause = el(root, 'screen pause menu-screen hidden', '');
    el(this.pause, 'shade', '');
    bind(el(this.pause, 'pause-title', ''), L('pausa', 'paused'));
    this.pauseMenu = new Menu(this.pause, 'main-menu', () => !!this.onResume && !overlay());
    this.pauseMenu.add(L('continuar', 'resume'), () => this.onResume?.());
    // Lejos de la piedra, para el que se perdió.
    this.returnBtn = this.pauseMenu.add(L('volver a la piedra', 'return to the stone'), () => {
      this.onReturn?.();
      this.onReturn = null;
      this.onResume?.();
    });
    this.returnBtn.classList.add('hidden');
    this.pauseMenu.add(L('opciones', 'options'), () => this.openOver(this.pause, (cb) => this.options.open(cb)));
    // Salir al título pide un segundo clic (queda guardado: main.ts, keepNow).
    this.quitBtn = this.pauseMenu.add(QUIT, () => this.quit());
    this.quitBtn.addEventListener('blur', () => this.resetQuit());
    bind(el(el(this.pause, 'screen-foot', ''), '', ''), CONTROLS);

    this.options = new Options(root);
    this.credits = new CreditsPanel(root);
    this.fade = el(root, 'fade', '');
    // La cita, sobre el negro, en el idioma elegido.
    this.quoteEl = el(root, 'quote', '<p></p><span></span>');
    bind(this.quoteEl.querySelector('p') as HTMLElement, L('El camino hacia arriba y el camino hacia abajo son uno y el mismo.', 'The road up and the road down are one and the same.'));
    bind(this.quoteEl.querySelector('span') as HTMLElement, L('Heráclito', 'Heraclitus'));

    this.boot = el(root, 'boot', '');
    const card = el(this.boot, 'boot-card', '<div class="boot-title">Happy</div>');
    this.bootNote = el(card, 'boot-note', '');
    // La carga: la piedra cruza como un meteorito, con su estela.
    this.bootMeteor = new BootMeteor(this.boot);
    this.hint = bind(el(root, 'hint hidden', ''), CONTROLS);
    this.saved = bind(el(root, 'saved hidden', ''), L('guardado', 'saved'));

  }

  /** Abre un panel (opciones, créditos) encima de un menú; al volver, el menú reaparece. */
  private openOver(under: HTMLElement, open: (onClose: () => void) => void): void {
    under.classList.add('behind');
    open(() => {
      under.classList.remove('behind');
      (under === this.title ? this.titleMenu : this.pauseMenu).focusFirst();
    });
  }

  private start(choice: 'continue' | 'new'): void {
    const go = this.startResolve;
    if (!go) return;
    this.startResolve = null;
    go(choice);
  }

  /** Con algo guardado, empezar de nuevo pide un segundo clic. */
  private newGame(): void {
    if (!this.hasSave || this.confirmNew) {
      this.start('new');
      return;
    }
    this.confirmNew = true;
    bind(this.startBtn, L('¿seguro? se pierde lo subido', 'sure? your progress will be lost'));
  }

  private quit(): void {
    if (!this.confirmQuit) {
      this.confirmQuit = true;
      bind(this.quitBtn, L('¿salir? queda guardado donde estás', 'quit? your place is saved'));
      return;
    }
    this.resetQuit();
    this.onQuit?.();
  }

  private resetQuit(): void {
    if (!this.confirmQuit) return;
    this.confirmQuit = false;
    bind(this.quitBtn, QUIT);
  }

  /** Hay un rellano guardado: "continuar" primero, y "empezar" pasa a "nueva partida". */
  setContinue(where: Text | null): void {
    this.hasSave = !!where;
    this.continueBtn.classList.toggle('hidden', !where);
    if (where) bind(this.continueSub, where);
    bind(this.startBtn, where ? L('nueva partida', 'new game') : L('empezar', 'start'));
  }

  /** Cuánto se cargó (0..1). */
  bootProgress(k: number): void {
    this.bootMeteor.set(k);
  }

  /** Todo cargado: "clic para continuar" (o cualquier tecla). Resuelve con ese gesto.
   *  `onGo` corre dentro del gesto mismo (la música, sin esperar a nadie). */
  bootReady(onGo?: () => void): Promise<void> {
    this.bootProgress(1);
    this.boot.classList.add('done');
    const go = el(this.boot, 'boot-go', '');
    bind(go, L('clic para continuar', 'click to continue'));
    return new Promise((resolve) => {
      const done = (e: Event) => {
        if (e instanceof KeyboardEvent && (e.repeat || e.code.startsWith('F'))) return;
        window.removeEventListener('pointerdown', done);
        window.removeEventListener('keydown', done);
        uiUnlock();
        onGo?.();
        this.boot.classList.add('hidden');
        setTimeout(() => {
          this.bootMeteor.dispose();
          this.boot.remove();
        }, 1500);
        resolve();
      };
      // Un momento, para que no se saltee con un clic que venía de antes.
      setTimeout(() => {
        window.addEventListener('pointerdown', done);
        window.addEventListener('keydown', done);
      }, 300);
    });
  }

  /** Se abre la imagen y aparece el menú. */
  ready(): void {
    this.isReady = true;
    this.title.classList.add('open');
    this.fade.style.transition = 'opacity 3.5s ease';
    requestAnimationFrame(() => (this.fade.style.opacity = '0'));
    setTimeout(() => {
      this.titleMenu.el.classList.remove('hidden');
      this.titleMenu.focusFirst();
    }, 900);
  }

  /** Espera "continuar" o "empezar" (ese clic hace falta para el audio y el puntero). */
  waitForStart(): Promise<'continue' | 'new'> {
    return new Promise((resolve) => (this.startResolve = resolve));
  }

  /** Del título al juego: se va el menú, negro, y vuelve la imagen en primera persona. */
  leaveTitle(): Promise<void> {
    this.title.classList.add('leaving');
    this.title.classList.add('hidden');
    this.fade.style.transition = 'opacity 1.4s ease';
    this.fade.style.opacity = '1';
    return new Promise((r) => setTimeout(r, 1600));
  }

  /** En el negro: la frase, después el autor, y otra vez negro.
   *  Un clic, Enter o espacio la cortan (se va igual, con su fundido). */
  showQuote(): Promise<void> {
    const q = this.quoteEl;
    return new Promise((resolve) => {
      const timers: number[] = [];
      const at = (s: number, fn: () => void) => timers.push(window.setTimeout(fn, s * 1000));
      let leaving = false;
      const leave = (s: number) => {
        if (leaving) return;
        leaving = true;
        timers.forEach(clearTimeout);
        window.removeEventListener('pointerdown', skip);
        window.removeEventListener('keydown', onKey);
        q.style.setProperty('--quote-out', `${s}s`);
        q.classList.add('out');
        setTimeout(() => {
          q.classList.remove('in', 'by', 'out');
          resolve();
        }, s * 1000 + 600); // y un momento de negro antes de la imagen
      };
      const skip = () => leave(1.2);
      const onKey = (e: KeyboardEvent) => {
        if (!e.repeat && (e.code === 'Enter' || e.code === 'Space')) skip();
      };
      at(0.4, () => q.classList.add('in'));
      at(3.2, () => q.classList.add('by'));
      at(9.5, () => leave(2.4));
      // Que el clic de "empezar" no la corte.
      at(0.8, () => {
        window.addEventListener('pointerdown', skip);
        window.addEventListener('keydown', onKey);
      });
    });
  }

  /** Al terminar el final: el título otra vez, desde negro (después, ready()). */
  backToTitle(): void {
    this.fade.style.transition = 'none';
    this.fade.style.opacity = '1';
    this.hint.classList.add('hidden');
    this.isReady = false;
    this.title.classList.remove('hidden', 'leaving', 'open');
    this.titleMenu.el.classList.add('hidden');
    void this.title.offsetWidth; // que las animaciones del título vuelvan a correr
  }

  /** Sin presentación (desarrollo): ni título, ni fundido, ni pista. */
  skip(): void {
    this.bootMeteor.dispose();
    this.boot.remove();
    this.title.classList.add('hidden');
    this.fade.style.transition = 'none';
    this.fade.style.opacity = '0';
    this.hintShown = this.hintDone = true;
  }

  fadeIn(seconds: number): void {
    this.fade.style.transition = `opacity ${seconds}s ease`;
    requestAnimationFrame(() => (this.fade.style.opacity = '0'));
  }

  /** A negro (por ejemplo, al salir de la partida al título). */
  fadeOut(seconds: number): Promise<void> {
    this.fade.style.transition = `opacity ${seconds}s ease`;
    this.fade.style.opacity = '1';
    return new Promise((r) => setTimeout(r, seconds * 1000 + 100));
  }

  /** `onReturn`: volver a la piedra, si está lejos (si no, la opción no aparece). */
  showPause(show: boolean, onResume?: () => void, onReturn: (() => void) | null = null): void {
    const was = !this.pause.classList.contains('hidden');
    if (!show) this.resetQuit();
    this.pause.classList.toggle('hidden', !show);
    this.onResume = show && onResume ? onResume : null;
    this.onReturn = show ? onReturn : null;
    this.returnBtn.classList.toggle('hidden', !this.onReturn);
    if (!show) {
      this.options.close();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    } else if (!was) this.pauseMenu.focusFirst();
  }

  /** Un aviso chico al llegar a un rellano (punto de control). */
  flashSaved(): void {
    this.saved.classList.remove('hidden');
    clearTimeout(this.savedTimer);
    this.savedTimer = window.setTimeout(() => this.saved.classList.add('hidden'), 2800);
  }

  showHint(): void {
    if (this.hintShown) return;
    this.hintShown = true;
    setTimeout(() => this.hint.classList.remove('hidden'), 2500);
  }

  /** Sin pista (se retoma una partida: ya se sabe jugar). */
  skipHint(): void {
    this.hintShown = this.hintDone = true;
  }

  /** La pista desaparece tras los primeros metros empujados y no vuelve. */
  updateHint(pushedMeters: number): void {
    if (!this.hintDone && pushedMeters > 6) {
      this.hintDone = true;
      this.hint.classList.add('hidden');
    }
  }

  showTouchWarning(): void {
    bind(this.bootNote, L('necesita teclado y mouse', 'needs a keyboard and mouse'));
    this.bootMeteor.dispose();
  }
}

/** Los créditos como lista, desde el título (los que suben al final son otros). */
class CreditsPanel {
  private root: HTMLDivElement;
  private back: HTMLButtonElement;
  private onClose: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = el(parent, 'screen options credits-panel hidden', '');
    this.root.addEventListener('click', (e) => e.stopPropagation());
    const box = el(this.root, 'options-panel', '<h2 class="panel-title"></h2>');
    bind(box.firstElementChild as HTMLElement, L('Créditos', 'Credits'));
    const list = el(box, 'credit-list', '');
    for (const [role, name, note] of LINES) {
      if (!role) continue; // el título del juego
      const row = el(list, 'credit-row', '');
      bind(el(row, 'role', ''), role);
      const n = el(row, 'name', '');
      bind(el(n, '', ''), name);
      if (note) bind(el(n, 'note', ''), note);
    }
    const foot = el(box, 'options-foot', '');
    this.back = link(L('volver', 'back'), () => this.close());
    foot.append(document.createElement('span'), this.back);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.isOpen) this.close();
    });
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(onClose: () => void): void {
    this.onClose = onClose;
    this.root.classList.remove('hidden');
    focusQuiet(this.back);
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.classList.add('hidden');
    const cb = this.onClose;
    this.onClose = null;
    cb?.();
  }
}

function el(root: HTMLElement, cls: string, html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  root.appendChild(d);
  return d;
}
