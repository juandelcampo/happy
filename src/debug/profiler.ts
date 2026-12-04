// Medición del rendimiento (solo desarrollo, para tools/perf-bench.mjs):
// tiempo de CPU por tramo del cuadro, tiempo real de GPU por pase (con
// EXT_disjoint_timer_query_webgl2) y lo que se dibuja (llamadas, triángulos).
// Apagado no cuesta nada.

import type * as THREE from 'three';

interface Ext {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

const WINDOW = 240;

export class Profiler {
  enabled = false;
  private gl: WebGL2RenderingContext;
  private ext: Ext | null;
  private open: { name: string; q: WebGLQuery } | null = null;
  private waiting: { name: string; q: WebGLQuery; frame: number }[] = [];
  private cpuStart = new Map<string, number>();
  private frame = 0;
  private frameStart = 0;
  /** Muestras por nombre ("cpu:update", "gpu:scene", "calls"...), las últimas WINDOW. */
  private samples = new Map<string, number[]>();
  private gpuFrame = new Map<number, Map<string, number>>();

  constructor(private renderer: THREE.WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as Ext | null;
  }

  private push(name: string, v: number): void {
    let a = this.samples.get(name);
    if (!a) this.samples.set(name, (a = []));
    a.push(v);
    if (a.length > WINDOW) a.shift();
  }

  beginFrame(): void {
    if (!this.enabled) return;
    this.frame++;
    this.frameStart = performance.now();
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.collect();
  }

  endFrame(): void {
    if (!this.enabled) return;
    this.push('cpu:frame', performance.now() - this.frameStart);
    this.push('calls', this.renderer.info.render.calls);
    this.push('triangles', this.renderer.info.render.triangles);
    this.push('programs', this.renderer.info.programs?.length ?? 0);
    this.push('textures', this.renderer.info.memory.textures);
    this.push('geometries', this.renderer.info.memory.geometries);
  }

  cpu(name: string, start: boolean): void {
    if (!this.enabled) return;
    if (start) this.cpuStart.set(name, performance.now());
    else this.push('cpu:' + name, performance.now() - (this.cpuStart.get(name) ?? performance.now()));
  }

  /** Mide en la GPU lo que se dibuje hasta gpuEnd() (un pase por vez). */
  gpuBegin(name: string): void {
    if (!this.enabled || !this.ext || this.open) return;
    const q = this.gl.createQuery()!;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.open = { name, q };
  }

  gpuEnd(): void {
    if (!this.open || !this.ext) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.waiting.push({ ...this.open, frame: this.frame });
    this.open = null;
  }

  /** Mide aparte el mapa de sombras, que three dibuja dentro de render(). */
  wrapShadows(): void {
    const sm = this.renderer.shadowMap as unknown as { render: (...a: unknown[]) => void };
    const orig = sm.render.bind(sm);
    sm.render = (...a: unknown[]) => {
      const outer = this.open?.name ?? null;
      if (outer) this.gpuEnd();
      this.gpuBegin('shadows');
      orig(...a);
      this.gpuEnd();
      if (outer) this.gpuBegin(outer);
    };
  }

  /** Lee los resultados de la GPU que ya estén (llegan unos cuadros tarde). */
  private collect(): void {
    if (!this.ext) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.waiting.length) {
      const w = this.waiting[0];
      if (!gl.getQueryParameter(w.q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.waiting.shift();
      const ns = gl.getQueryParameter(w.q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(w.q);
      if (disjoint) continue;
      let f = this.gpuFrame.get(w.frame);
      if (!f) this.gpuFrame.set(w.frame, (f = new Map()));
      f.set(w.name, (f.get(w.name) ?? 0) + ns / 1e6);
    }
    // Cuadros completos (sin consultas pendientes): sumar por pase y en total.
    const oldest = this.waiting.length ? this.waiting[0].frame : this.frame;
    for (const [frame, f] of this.gpuFrame) {
      if (frame >= oldest) continue;
      let total = 0;
      for (const [name, ms] of f) {
        this.push('gpu:' + name, ms);
        total += ms;
      }
      this.push('gpu:total', total);
      this.gpuFrame.delete(frame);
    }
  }

  reset(): void {
    this.samples.clear();
  }

  /** Promedio y percentil 95 de cada medida. */
  stats(): Record<string, { avg: number; p95: number; n: number }> {
    const out: Record<string, { avg: number; p95: number; n: number }> = {};
    for (const [name, a] of this.samples) {
      if (!a.length) continue;
      const sorted = [...a].sort((x, y) => x - y);
      out[name] = {
        avg: a.reduce((s, v) => s + v, 0) / a.length,
        p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
        n: a.length,
      };
    }
    return out;
  }
}
