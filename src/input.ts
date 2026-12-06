// Teclado y mouse. Se usan códigos físicos (KeyW, etc.) para que funcione
// igual en teclados españoles, franceses o alemanes.

export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  locked = false;
  onLockChange: (locked: boolean) => void = () => {};

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      // F3, F4, F8 y F9 son de las herramientas de desarrollo (F3 abre la búsqueda);
      // RePág y AvPág, del recorrido (debug/tour.ts).
      if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code.startsWith('Page') || e.code === 'F3' || e.code === 'F4' || e.code === 'F8' || e.code === 'F9') e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    // Botones del mouse como teclas: 'Mouse0' izquierdo, 'Mouse2' derecho.
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      const code = `Mouse${e.button}`;
      if (!this.down.has(code)) this.pressed.add(code);
      this.down.add(code);
    });
    document.addEventListener('mouseup', (e) => this.down.delete(`Mouse${e.button}`));
    document.addEventListener('contextmenu', (e) => {
      if (this.locked) e.preventDefault();
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.down.clear();
      this.onLockChange(this.locked);
    });
  }

  requestLock(): void {
    const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** Si se está tocando algo este cuadro (tecla, botón o mouse). */
  active(): boolean {
    return this.down.size > 0 || this.mouseDX !== 0 || this.mouseDY !== 0;
  }

  /** Llamar al final de cada cuadro. */
  endFrame(): void {
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
