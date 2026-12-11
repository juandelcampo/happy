// La barra de carga de la pre-pantalla: la piedra cae como un meteorito.
//
// Avanza siguiendo lo cargado (con un resorte: arranca, se apura y se
// asienta), girando sobre sí misma. Detrás deja la estela: fuego cerca de la
// piedra que se enfría hacia atrás, y una huella de ceniza tenue que marca
// cuánto se recorrió. Brasas y humo salen siempre hacia atrás, así parece que
// vuela aunque la carga esté quieta.

const H = 72; // alto del lienzo (px CSS); la línea va al medio
const ROCK = 24; // diámetro de la piedra
const MAX_PARTS = 220;
const PAD = 56; // margen a los lados donde la estela se desvanece (no se corta)

interface Part {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  smoke: boolean;
}

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** La piedra: en un trabajador aparte (bootMeteor.worker.ts) con su propio
 *  lienzo, así sigue girando y echando fuego aunque el juego se trabe al
 *  cargar; donde no se puede, en el hilo del juego. */
export class BootMeteor {
  readonly canvas: HTMLCanvasElement;
  private worker: Worker | null = null;
  private painter: MeteorPainter | null = null;
  private frame = 0;
  private resize: ResizeObserver | null = null;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'boot-track boot-meteor';
    parent.appendChild(this.canvas);
    const rockUrl = new URL(`${import.meta.env.BASE_URL}favicon-32x32.png`, location.href).href;
    const size = () => ({ width: this.canvas.clientWidth, dpr: Math.min(2, window.devicePixelRatio || 1) });
    if ('transferControlToOffscreen' in this.canvas && typeof OffscreenCanvas !== 'undefined') {
      try {
        const off = this.canvas.transferControlToOffscreen();
        this.worker = new Worker(new URL('./bootMeteor.worker.ts', import.meta.url), { type: 'module' });
        this.worker.postMessage({ canvas: off, rockUrl, ...size() }, [off]);
        this.resize = new ResizeObserver(() => this.worker?.postMessage(size()));
        this.resize.observe(this.canvas);
        return;
      } catch {
        this.worker?.terminate();
        this.worker = null;
      }
    }
    // Sin trabajador: en este hilo.
    const img = new Image();
    img.src = rockUrl;
    const p = (this.painter = new MeteorPainter(this.canvas, img));
    const tick = (t: number) => {
      if (!this.canvas.isConnected) return;
      this.frame = requestAnimationFrame(tick);
      Object.assign(p, size());
      p.draw(t);
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** Cuánto se cargó (0..1). */
  set(k: number): void {
    const target = Math.min(1, Math.max(0, k));
    if (this.worker) this.worker.postMessage({ target });
    else if (this.painter) this.painter.target = target;
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.worker?.terminate();
    this.resize?.disconnect();
    this.canvas.remove();
  }
}

export class MeteorPainter {
  target = 0;
  width = 0; // ancho CSS del lienzo
  dpr = 1;
  private ctx: Ctx;
  private x = 0; // px recorridos
  private v = 0; // px/s
  private angle = 0;
  private last = 0;
  private emit = 0; // partículas pendientes (fracción)
  private parts: Part[] = [];
  private puff = softPuff(); // el humo: una mancha difusa, no un disco
  private hot = new OffscreenCanvas(1, 1); // la piedra con su calor, recortado a su forma

  constructor(
    private canvas: Canvas,
    public rock: CanvasImageSource | null,
  ) {
    this.ctx = canvas.getContext('2d') as Ctx;
  }

  draw(t: number): void {
    // Si igual se traba, no salta: retoma.
    const dt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 0;
    this.last = t;

    const c = this.canvas;
    const dpr = this.dpr;
    const w = this.width;
    if (!w) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(H * dpr);
    }
    // La piedra entera dentro del lienzo, de punta a punta, dejando a los
    // lados un margen donde el humo y las brasas se disuelven.
    const pad = Math.min(PAD, w * 0.12);
    const x0 = pad + ROCK, span = Math.max(1, w - 2 * (pad + ROCK));

    // El avance: resorte apenas amortiguado, con tope de velocidad.
    const omega = 3, zeta = 0.85;
    this.v += (omega * omega * (this.target * span - this.x) - 2 * zeta * omega * this.v) * dt;
    const vMax = span * 0.45;
    this.v = Math.max(-vMax, Math.min(vMax, this.v));
    this.x += this.v * dt;
    // Gira siempre (va cayendo), más rápido cuanto más avanza.
    this.angle += (1.6 + this.v / (ROCK / 2)) * dt;

    // Un temblor leve, como si cortara el aire.
    const cy = H / 2 + Math.sin(t * 0.0131) * 0.6 + Math.sin(t * 0.0377) * 0.35;
    const cx = x0 + this.x;

    // Brasas y humo: siempre algo, más con la velocidad.
    const speed = Math.abs(this.v);
    this.emit += dt * (38 + speed * 0.9);
    while (this.emit >= 1 && this.parts.length < MAX_PARTS) {
      this.emit -= 1;
      const smoke = Math.random() < 0.35;
      const a = (Math.random() - 0.5) * 1.6;
      this.parts.push({
        x: cx - ROCK * 0.3 + (Math.random() - 0.5) * 6,
        y: cy + Math.sin(a) * ROCK * 0.35,
        vx: -(smoke ? 25 : 45) - Math.random() * 60 - speed * 0.3,
        vy: (Math.random() - 0.5) * 18 - (smoke ? 6 : 2),
        age: 0,
        life: smoke ? 1 + Math.random() * 0.9 : 0.35 + Math.random() * 0.6,
        size: smoke ? 3 + Math.random() * 3 : 0.8 + Math.random() * 1.4,
        smoke,
      });
    }
    if (this.emit > 1) this.emit = 1;
    for (const p of this.parts) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 1.2 * dt;
      if (p.smoke) {
        p.vy -= 4 * dt; // el humo sube un poco
        p.size += 7 * dt;
      }
    }
    this.parts = this.parts.filter((p) => p.age < p.life && p.x > -10);

    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, H);

    // Huella de ceniza: lo recorrido, tenue.
    g.fillStyle = 'rgba(232, 226, 212, 0.07)';
    g.fillRect(x0, H / 2 - 0.5, span, 1);
    const ash = g.createLinearGradient(x0, 0, cx, 0);
    ash.addColorStop(0, 'rgba(232, 226, 212, 0.18)');
    ash.addColorStop(1, 'rgba(232, 226, 212, 0.4)');
    g.fillStyle = ash;
    g.fillRect(x0, H / 2 - 0.5, Math.max(0, cx - x0), 1);

    // Humo (debajo del fuego).
    for (const p of this.parts) {
      if (!p.smoke) continue;
      const k = p.age / p.life;
      g.globalAlpha = 0.28 * (1 - k) * Math.min(1, k * 6);
      const r = p.size * 1.6;
      g.drawImage(this.puff, p.x - r, p.y - r, 2 * r, 2 * r);
    }
    g.globalAlpha = 1;

    g.globalCompositeOperation = 'lighter';
    // La estela de fuego: no una cuña sino un chorro de llama blanda, hecho
    // de manchas que se encogen y se enfrían hacia atrás y ondulan solas.
    const len = Math.min(cx - x0 + ROCK * 0.6, 78 + speed * 0.8);
    if (len > 2) {
      const N = 22;
      for (let i = N - 1; i >= 0; i--) {
        const u = i / (N - 1); // 0 en la piedra, 1 en la punta
        const flick = 1 + Math.sin(t * 0.021 + i * 1.7) * 0.12 + Math.sin(t * 0.053 + i * 0.9) * 0.07;
        const x = cx - ROCK * 0.15 - len * u * flick;
        // La cola se mece más cuanto más lejos de la piedra.
        const y = cy + (Math.sin(t * 0.006 - i * 0.55) * 2.2 + Math.sin(t * 0.017 - i * 1.3) * 0.9) * u;
        const r = ROCK * (0.5 * (1 - u) ** 0.8 + 0.07) * flick;
        const [cr, cg, cb] = flame(u);
        const a = 0.34 * (1 - u) ** 1.3 + 0.03;
        const f = g.createRadialGradient(x, y, 0, x, y, r);
        f.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${a.toFixed(3)})`);
        f.addColorStop(0.45, `rgba(${cr}, ${cg}, ${cb}, ${(a * 0.45).toFixed(3)})`);
        f.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
        g.fillStyle = f;
        // Estirada a lo largo: corre, no son pompas.
        g.save();
        g.translate(x, y);
        g.scale(1.9, 1);
        g.translate(-x, -y);
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
        g.restore();
      }
    }

    // Brasas: chispas cortas, estiradas en la dirección en que van.
    g.lineCap = 'round';
    for (const p of this.parts) {
      if (p.smoke) continue;
      const k = p.age / p.life;
      const gg = Math.round(225 - 150 * k), b = Math.round(150 - 125 * k);
      g.strokeStyle = `rgba(255, ${gg}, ${b}, ${(1 - k) ** 1.5 * 0.95})`;
      g.lineWidth = p.size * (1 - k * 0.6);
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
      g.stroke();
    }

    // El aire que choca adelante: un resplandor que envuelve la cara de
    // adelante de la piedra (más blanco al frente), y un halo que late.
    const pulse = 1 + Math.sin(t * 0.009) * 0.06 + Math.sin(t * 0.031) * 0.03;
    const glow = g.createRadialGradient(cx, cy, ROCK * 0.2, cx, cy, ROCK * 1.6 * pulse);
    glow.addColorStop(0, 'rgba(255, 170, 80, 0.45)');
    glow.addColorStop(0.45, 'rgba(255, 110, 45, 0.14)');
    glow.addColorStop(1, 'rgba(255, 80, 30, 0)');
    g.fillStyle = glow;
    g.fillRect(cx - ROCK * 2, cy - ROCK * 2, ROCK * 4, ROCK * 4);
    const fx0 = cx + ROCK * 0.18;
    const shock = g.createRadialGradient(fx0, cy, 0, fx0, cy, ROCK * 0.62 * pulse);
    shock.addColorStop(0, 'rgba(255, 250, 230, 0.75)');
    shock.addColorStop(0.35, 'rgba(255, 215, 150, 0.4)');
    shock.addColorStop(1, 'rgba(255, 150, 70, 0)');
    g.fillStyle = shock;
    g.save();
    g.translate(fx0, cy);
    g.scale(0.75, 1.1);
    g.translate(-fx0, -cy);
    g.fillRect(fx0 - ROCK, cy - ROCK, 2 * ROCK, 2 * ROCK);
    g.restore();
    g.globalCompositeOperation = 'source-over';

    // La piedra, girando, con la cara de adelante al rojo (sólo sobre la piedra).
    if (this.rock && ready(this.rock)) {
      const hs = Math.ceil(ROCK * dpr);
      const hot = this.hot;
      if (hot.width !== hs) hot.width = hot.height = hs;
      const h = hot.getContext('2d') as OffscreenCanvasRenderingContext2D;
      h.setTransform(1, 0, 0, 1, 0, 0);
      h.globalCompositeOperation = 'source-over';
      h.clearRect(0, 0, hs, hs);
      h.translate(hs / 2, hs / 2);
      h.rotate(this.angle);
      h.imageSmoothingQuality = 'high';
      h.drawImage(this.rock, -hs / 2, -hs / 2, hs, hs);
      h.setTransform(1, 0, 0, 1, 0, 0);
      h.globalCompositeOperation = 'source-atop';
      const face = h.createRadialGradient(hs * 0.85, hs / 2, 0, hs * 0.85, hs / 2, hs * 0.75);
      face.addColorStop(0, 'rgba(255, 170, 70, 0.85)');
      face.addColorStop(0.5, 'rgba(230, 90, 30, 0.35)');
      face.addColorStop(1, 'rgba(200, 60, 20, 0)');
      h.fillStyle = face;
      h.fillRect(0, 0, hs, hs);
      g.drawImage(hot, cx - ROCK / 2, cy - ROCK / 2, ROCK, ROCK);
    }

    // Los bordes se esfuman: la estela se pierde en la noche, sin caja.
    g.globalCompositeOperation = 'destination-in';
    const fx = g.createLinearGradient(0, 0, w, 0);
    const e = Math.min(0.45, (pad + ROCK * 0.5) / w);
    fx.addColorStop(0, 'rgba(0,0,0,0)');
    fx.addColorStop(e, 'rgba(0,0,0,1)');
    fx.addColorStop(1 - e, 'rgba(0,0,0,1)');
    fx.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fx;
    g.fillRect(0, 0, w, H);
    const fy = g.createLinearGradient(0, 0, 0, H);
    fy.addColorStop(0, 'rgba(0,0,0,0)');
    fy.addColorStop(0.25, 'rgba(0,0,0,1)');
    fy.addColorStop(0.75, 'rgba(0,0,0,1)');
    fy.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fy;
    g.fillRect(0, 0, w, H);
    g.globalCompositeOperation = 'source-over';
  }

}

function ready(img: CanvasImageSource): boolean {
  return typeof HTMLImageElement === 'undefined' || !(img instanceof HTMLImageElement) || (img.complete && img.naturalWidth > 0);
}

/** El color de la llama a lo largo de la estela (0 en la piedra, 1 en la punta). */
function flame(u: number): [number, number, number] {
  const stops: [number, number, number, number][] = [
    [0, 255, 236, 200],
    [0.18, 255, 190, 105],
    [0.5, 235, 110, 45],
    [1, 140, 45, 20],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [u1, r1, g1, b1] = stops[i];
    if (u <= u1) {
      const [u0, r0, g0, b0] = stops[i - 1];
      const k = (u - u0) / (u1 - u0);
      return [Math.round(r0 + (r1 - r0) * k), Math.round(g0 + (g1 - g0) * k), Math.round(b0 + (b1 - b0) * k)];
    }
  }
  return [140, 45, 20];
}

function softPuff(): OffscreenCanvas {
  const c = new OffscreenCanvas(64, 64);
  const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(150, 140, 130, 1)');
  r.addColorStop(0.5, 'rgba(150, 140, 130, 0.45)');
  r.addColorStop(1, 'rgba(150, 140, 130, 0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return c;
}
