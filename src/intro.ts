// Título, pausa y pista de control. En el hito 1 sin la cita (hito 6).

export class Screens {
  private title: HTMLDivElement;
  private pause: HTMLDivElement;
  private fade: HTMLDivElement;
  private hint: HTMLDivElement;
  private hintShown = false;
  private hintDone = false;

  constructor(root: HTMLElement) {
    this.title = el(root, 'screen title', `<h1>Happy</h1><p class="faint start hidden">clic para empezar</p>`);
    this.pause = el(root, 'screen pause hidden', `<p class="faint">clic para continuar</p>`);
    this.fade = el(root, 'fade', '');
    this.hint = el(root, 'hint hidden', 'mantener W empuja con las dos manos · clic izquierdo o derecho, con una · el mouse dirige · S suelta');
  }

  /** La montaña ya está lista: invitar a empezar. */
  ready(): void {
    this.title.querySelector('.start')?.classList.remove('hidden');
  }

  /** Espera el primer clic (necesario para el audio y el puntero). */
  waitForStart(): Promise<void> {
    return new Promise((resolve) => {
      const go = () => {
        this.title.removeEventListener('click', go);
        this.title.classList.add('hidden');
        resolve();
      };
      this.title.addEventListener('click', go);
    });
  }

  /** Sin presentación (desarrollo): ni título, ni fundido, ni pista. */
  skip(): void {
    this.title.classList.add('hidden');
    this.fade.style.transition = 'none';
    this.fade.style.opacity = '0';
    this.hintShown = this.hintDone = true;
  }

  fadeIn(seconds: number): void {
    this.fade.style.transition = `opacity ${seconds}s ease`;
    requestAnimationFrame(() => (this.fade.style.opacity = '0'));
  }

  showPause(show: boolean, onClick?: () => void): void {
    this.pause.classList.toggle('hidden', !show);
    this.pause.onclick = show && onClick ? onClick : null;
  }

  showHint(): void {
    if (this.hintShown) return;
    this.hintShown = true;
    setTimeout(() => this.hint.classList.remove('hidden'), 2500);
  }

  /** La pista desaparece tras los primeros metros empujados y no vuelve. */
  updateHint(pushedMeters: number): void {
    if (!this.hintDone && pushedMeters > 6) {
      this.hintDone = true;
      this.hint.classList.add('hidden');
    }
  }

  showTouchWarning(): void {
    this.title.innerHTML = `<h1>Happy</h1><p class="faint">necesita teclado y mouse</p>`;
  }
}

function el(root: HTMLElement, cls: string, html: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  root.appendChild(d);
  return d;
}
