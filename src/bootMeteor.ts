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

export class BootMeteor {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private rock = new Image();
  private target = 0;
  private x = 0; // px recorridos
  private v = 0; // px/s
  private angle = 0;
  private last = 0;
  private emit = 0; // partículas pendientes (fracción)
  private parts: Part[] = [];
  private frame = 0;
  private puff = softPuff(); // el humo: una mancha difusa, no un disco
  private hot = document.createElement('canvas'); // la piedra con su calor, recortado a su forma

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'boot-track boot-meteor';
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.rock.src = `${import.meta.env.BASE_URL}favicon-32x32.png`;
    this.frame = requestAnimationFrame((t) => this.tick(t));
  }

  /** Cuánto se cargó (0..1). */
  set(k: number): void {
    this.target = Math.min(1, Math.max(0, k));
  }

  private tick(t: number): void {
    if (!this.canvas.isConnected) return;
    this.frame = requestAnimationFrame((tt) => this.tick(tt));
    // Con el hilo trabado (al generar la montaña) no salta: retoma.
    const dt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 0;
    this.last = t;

    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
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
    // La estela de fuego: una cuña que se afina y enfría hacia atrás.
    const len = Math.min(cx - x0 + ROCK * 0.5, 70 + speed * 0.7);
    if (len > 2) {
      const flick = 1 + Math.sin(t * 0.03) * 0.08 + Math.sin(t * 0.071) * 0.05;
      const tail = cx - len * flick;
      const fire = g.createLinearGradient(cx, 0, tail, 0);
      fire.addColorStop(0, 'rgba(255, 240, 200, 0.9)');
      fire.addColorStop(0.15, 'rgba(255, 180, 90, 0.7)');
      fire.addColorStop(0.5, 'rgba(220, 80, 30, 0.3)');
      fire.addColorStop(1, 'rgba(120, 30, 10, 0)');
      g.fillStyle = fire;
      const half = ROCK * 0.36;
      g.beginPath();
      g.moveTo(cx, cy - half);
      g.quadraticCurveTo(cx - len * 0.35, cy - half * 0.7, tail, cy);
      g.quadraticCurveTo(cx - len * 0.35, cy + half * 0.7, cx, cy + half);
      g.closePath();
      g.fill();
    }

    // Brasas.
    for (const p of this.parts) {
      if (p.smoke) continue;
      const k = p.age / p.life;
      const gg = Math.round(220 - 160 * k), b = Math.round(140 - 120 * k);
      g.fillStyle = `rgba(255, ${gg}, ${b}, ${(1 - k).toFixed(3)})`;
      g.beginPath();
      g.arc(p.x, p.y, p.size * (1 - k * 0.5), 0, Math.PI * 2);
      g.fill();
    }

    // El resplandor alrededor de la piedra, que late.
    const pulse = 1 + Math.sin(t * 0.009) * 0.08;
    const glow = g.createRadialGradient(cx, cy, ROCK * 0.2, cx, cy, ROCK * 1.5 * pulse);
    glow.addColorStop(0, 'rgba(255, 170, 80, 0.55)');
    glow.addColorStop(0.5, 'rgba(255, 100, 40, 0.18)');
    glow.addColorStop(1, 'rgba(255, 80, 30, 0)');
    g.fillStyle = glow;
    g.fillRect(cx - ROCK * 2, cy - ROCK * 2, ROCK * 4, ROCK * 4);
    g.globalCompositeOperation = 'source-over';

    // La piedra, girando, con la cara de adelante al rojo (sólo sobre la piedra).
    if (this.rock.complete && this.rock.naturalWidth) {
      const hs = Math.ceil(ROCK * dpr);
      const hot = this.hot;
      if (hot.width !== hs) hot.width = hot.height = hs;
      const h = hot.getContext('2d')!;
      h.setTransform(1, 0, 0, 1, 0, 0);
      h.globalCompositeOperation = 'source-over';
      h.clearRect(0, 0, hs, hs);
      h.translate(hs / 2, hs / 2);
      h.rotate(this.angle);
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

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.canvas.remove();
  }
}

function softPuff(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(150, 140, 130, 1)');
  r.addColorStop(0.5, 'rgba(150, 140, 130, 0.45)');
  r.addColorStop(1, 'rgba(150, 140, 130, 0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return c;
}
