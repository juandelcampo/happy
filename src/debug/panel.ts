// Panel de depuración oculto (F2). Solo para construir: nunca lo ve el público.

import GUI from 'lil-gui';
import { P } from '../config.ts';
import type { LeashState } from '../player/leash.ts';
import type { Ascent } from '../ascent.ts';
import type { PlayerState } from '../player/state.ts';

export interface DebugHooks {
  state: () => PlayerState;
  leash: () => LeashState;
  ascent: () => Ascent;
  landings: () => string[];
  teleport: (landing: number) => void;
  toStart: () => void;
  toSummit: (() => void) | null;
  terrainName: string;
  setRenderScale: (s: number) => void;
  fps: () => number;
}

const STORAGE_KEY = 'happy.debug.params';

/** Muestra un parámetro "por segundo" como "por minuto". */
function perMinOf(obj: typeof P, k: keyof typeof P) {
  return {
    get v() { return (obj[k] as number) * 60; },
    set v(x: number) { (obj as unknown as Record<string, number>)[k] = x / 60; },
  };
}

const ESCAPE_NAMES: Record<string, string> = {
  imbalance: 'se volcó (perdió el equilibrio)',
  exhausted: 'cansancio al máximo',
  jolt: 'sacudida mientras empujabas',
  tooFar: 'se separó de vos',
  released: 'soltaste en pendiente',
};

export class DebugPanel {
  private gui: GUI;
  private readout: HTMLPreElement;
  visible = false;

  constructor(readonly hooks: DebugHooks) {
    this.loadSaved();
    this.gui = new GUI({ title: 'Happy · depuración (F2)', width: 300 });
    this.gui.domElement.style.zIndex = '20';
    const g = this.gui;

    const nav = g.addFolder('Ir a');
    nav.add({ go: () => hooks.toStart() }, 'go').name('La base (de cero)');
    hooks.landings().forEach((name, i) => nav.add({ go: () => hooks.teleport(i) }, 'go').name(name));
    if (hooks.toSummit) nav.add({ go: () => hooks.toSummit!() }, 'go').name('La cima (dispara el final)');
    const other = hooks.terrainName === 'rampa' ? 'montaña' : 'rampa';
    nav.add({ go: () => { location.search = other === 'rampa' ? '?rampa' : ''; } }, 'go').name(`Cambiar a la ${other}`);
    const timeCtl = { hora: -0.05 };
    nav.add(timeCtl, 'hora', -0.05, 1, 0.01).name('Forzar hora (−: auto)').onChange((v: number) => (hooks.ascent().forcedTime = v < 0 ? -1 : v));
    const st = {
      cansancio0: () => (hooks.state().fatigue = 0),
      cansancio08: () => (hooks.state().fatigue = 0.8),
    };
    nav.add(st, 'cansancio0').name('Cansancio a 0');
    nav.add(st, 'cansancio08').name('Cansancio a 0,8');

    const push = g.addFolder('Empuje');
    push.add(P, 'speedEasy', 0.1, 1.5, 0.01).name('vel. base (m/s)');
    push.add(P, 'speedSteep', 0.05, 0.8, 0.01).name('vel. empinado (m/s)');
    push.add(P, 'pushGain', 0.5, 15, 0.1).name('ganancia');
    push.add(P, 'strength', 0.5, 4, 0.05).name('fuerza máx.');
    push.add(P, 'rollTorque', 0, 30000, 100).name('torque rodar');
    push.add(P, 'rollGain', 0, 10, 0.1).name('ganancia rodar');
    push.add(P, 'pushFriction', 0.05, 1, 0.01).name('agarre al empujar');
    push.add(P, 'frictionAssist', 0, 1.5, 0.01).name('ayuda contra roce');
    push.add(P, 'pushHeight', -0.4, 0.6, 0.01).name('altura manos');
    push.add(P, 'lateralGrip', 0, 10, 0.1).name('corrección lateral');
    push.add(P, 'yawDamping', 0, 15, 0.1).name('freno de giro');
    push.add(P, 'effortRise', 0.2, 5, 0.1).name('esfuerzo: subida (s)');
    push.add(P, 'effortFatigue', 0, 5, 0.1).name('esfuerzo: cansancio ×');
    push.add(P, 'steerMaxDeg', 0, 60, 1).name('desvío máx. (°)');
    push.add(P, 'turnRate', 0.1, 3, 0.05).name('giro cuerpo');
    push.add(P, 'steerRate', 0.1, 3, 0.05).name('giro con A/D');

    const bal = g.addFolder('Equilibrio');
    bal.add(P, 'leanGrowEasy', 0, 5, 0.05).name('vuelco suave');
    bal.add(P, 'leanGrowSteep', 0, 8, 0.05).name('vuelco empinado');
    bal.add(P, 'leanBiasEasy', 0, 1, 0.01).name('lado pesado suave');
    bal.add(P, 'leanBiasSteep', 0, 2, 0.01).name('lado pesado empinado');
    bal.add(P, 'leanDamping', 0, 5, 0.05).name('amortiguación');
    bal.add(P, 'leanNoise', 0, 2, 0.01).name('irregularidad suelo');
    bal.add(P, 'gravelNoiseMul', 1, 5, 0.1).name('× pedregal');
    bal.add(P, 'gravelKick', 0, 1, 0.01).name('tirón pedregal');
    bal.add(P, 'handAuthority', 0.5, 12, 0.1).name('fuerza de manos');
    bal.add(P, 'handSens', 0.0005, 0.015, 0.0005).name('sensib. manos');
    bal.add(P, 'handHoldFatigue', 0, 4, 0.05).name('cansancio manos corridas ×');
    bal.add(P, 'handMoveFatigue', 0, 0.1, 0.001).name('cansancio por corrección');
    bal.add(P, 'fatigueTremor', 0, 0.5, 0.01).name('temblor agotado');
    bal.add(P, 'braceDamp', 0, 1, 0.01).name('afirmarse: freno');
    bal.add(P, 'braceFatigue', 0, 0.2, 0.005).name('afirmarse: cansancio');
    bal.add(P, 'leanTorque', 0, 5000, 10).name('torque inclinada');
    bal.add(P, 'leanVisualDeg', 0, 40, 0.5).name('inclinación visible (°)');

    const grip = g.addFolder('Manos con clics');
    grip.add(P, 'handMode', { mouse: 'mouse', clics: 'clicks' }).name('manos con');
    grip.add(P, 'gripRise', 0.05, 1.5, 0.01).name('apretar (s)');
    grip.add(P, 'gripFall', 0.05, 1.5, 0.01).name('aflojar (s)');
    grip.add(P, 'gripLooseForce', 0, 1, 0.01).name('fuerza sin apretar ×');
    grip.add(P, 'gripLooseLateral', 0, 1, 0.01).name('deriva sin apretar ×');
    grip.add(perMinOf(P, 'gripStrainFlat'), 'v', 0, 10, 0.1).name('carga plano /min');
    grip.add(perMinOf(P, 'gripStrainSteep'), 'v', 0, 15, 0.1).name('carga empinado /min');
    grip.add(perMinOf(P, 'gripRecover'), 'v', 0, 30, 0.5).name('descarga /min');
    grip.add(P, 'gripStrainLoss', 0, 1, 0.01).name('brazo cargado: pierde');
    grip.add(P, 'gripStrainTremor', 0, 1, 0.01).name('brazo cargado: tiembla');

    const rel = g.addFolder('Soltar');
    rel.add(P, 'landingDeg', 0, 10, 0.5).name('rellano bajo (°)');
    rel.add(P, 'holdSeconds', 0.5, 12, 0.1).name('agotado: sostén (s)');
    rel.add(P, 'holdDamping', 0, 10, 0.1).name('freno al soltar');
    rel.add(P, 'holdStart', 0, 1, 0.01).name('sostén inicial');
    rel.add(P, 'anchorMaxDeg', 0, 35, 0.5).name('anclaje hasta (°)');
    rel.add(P, 'creepMinSpeed', 0, 1, 0.01).name('rueda desde (m/s)');
    rel.add(P, 'creep', 0, 2, 0.05).name('tendencia a bajar');
    rel.add(P, 'creepRoll', 0, 4, 0.05).name('tendencia a volcar');
    rel.add(P, 'looseFriction', 0.05, 1, 0.01).name('agarre suelta');
    rel.add(P, 'escapeSpeed', 0.3, 3, 0.05).name('vel. de escape');

    const fat = g.addFolder('Cansancio');
    const perMin = (k: keyof typeof P) => ({
      get v() { return (P[k] as number) * 60; },
      set v(x: number) { (P as unknown as Record<string, number>)[k] = x / 60; },
    });
    fat.add(P, 'fatigueEnabled').name('activado');
    fat.add(perMin('fatigueFlat'), 'v', 0, 0.5, 0.005).name('subida plano /min');
    fat.add(perMin('fatigueSteep'), 'v', 0, 3, 0.01).name('subida empinado /min');
    fat.add(perMin('recoverRest'), 'v', 0, 5, 0.05).name('recup. rellano /min');
    fat.add(perMin('recoverWalk'), 'v', 0, 3, 0.05).name('recup. caminando /min');
    fat.add(perMin('runFatigue'), 'v', 0, 3, 0.05).name('subida corriendo /min');
    fat.add(P, 'fatigueHoldMul', 0, 1.5, 0.05).name('× sostener');

    const cam = g.addFolder('Cuerpo y cámara');
    cam.add(P, 'mouseSens', 0.0005, 0.006, 0.0001).name('sensibilidad');
    cam.add(P, 'bobAmount', 0, 3, 0.05).name('oscilación paso');
    cam.add(P, 'stepLength', 0.15, 0.8, 0.01).name('largo de paso');
    cam.add(P, 'contactGap', 0.25, 0.8, 0.01).name('distancia a la piedra');
    cam.add(P, 'walkSpeed', 0.5, 4, 0.05).name('caminar (m/s)');
    cam.add(P, 'runSpeed', 1, 7, 0.05).name('correr (m/s)');
    cam.add(P, 'lookYawLimitDeg', 10, 90, 1).name('mirada lateral (°)');

    const lf = g.addFolder('Correa');
    lf.add(P, 'leashFree', 5, 80, 1).name('libre hasta (m)');
    lf.add(P, 'leashLimit', 10, 120, 1).name('límite (m)');
    lf.add(P, 'leashRise', 0.3, 8, 0.1).name('subida (s)');
    lf.add(P, 'catchSpeed', 0, 4, 0.05).name('atajar hasta (m/s)');

    const ren = g.addFolder('Render');
    ren.add(P, 'renderScale', 0.4, 1, 0.05).name('escala').onChange((v: number) => hooks.setRenderScale(v));
    ren.add(P, 'fpsCap', { '30': 30, '60': 60 }).name('fps tope');

    const io = g.addFolder('Guardar');
    io.add({ save: () => this.save() }, 'save').name('Guardar parámetros (local)');
    io.add({ copy: () => navigator.clipboard?.writeText(JSON.stringify(P, null, 2)) }, 'copy').name('Copiar como JSON');
    io.add({ reset: () => { localStorage.removeItem(STORAGE_KEY); location.reload(); } }, 'reset').name('Volver a los valores de fábrica');

    for (const f of g.folders) f.close();
    nav.open();

    this.readout = document.createElement('pre');
    this.readout.className = 'debug-readout';
    document.body.appendChild(this.readout);
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.gui.domElement.style.display = v ? '' : 'none';
    this.readout.style.display = v ? '' : 'none';
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  update(): void {
    if (!this.visible) return;
    const s = this.hooks.state();
    const bar = (x: number) => '█'.repeat(Math.round(x * 20)).padEnd(20, '·');
    this.readout.textContent =
      `fase        ${s.phase}${s.pushing ? ' · empujando' : ''}${s.exhausted ? ' · agotado' : ''}${s.freeLook ? ' · mirada libre' : ''}\n` +
      `superficie  ${s.surface}${s.onLanding ? ' (rellano)' : ''}\n` +
      `pendiente   ${s.slopeDeg.toFixed(1)}°\n` +
      `velocidad   ${s.rockSpeedAlong.toFixed(2)} m/s  (objetivo ${s.targetSpeed.toFixed(2)})\n` +
      `inclinación ${bar(Math.min(1, Math.abs(s.lean)))} ${s.lean >= 0 ? '→' : '←'} ${s.lean.toFixed(2)}  manos ${s.hands.toFixed(2)}  pesado ${s.heavySide.toFixed(2)}${s.edgeT > 0 ? ' · AL BORDE' : ''}\n` +
      (P.handMode === 'clicks'
        ? `aprieta     izq ${s.gripL.toFixed(2)} der ${s.gripR.toFixed(2)}  carga izq ${s.strainL.toFixed(2)} der ${s.strainR.toFixed(2)}\n`
        : '') +
      (P.fatigueEnabled ? `cansancio  ${bar(s.fatigue)} ${s.fatigue.toFixed(2)}\n` : '') +
      `firmeza     ${bar(s.steadiness)} ${s.steadiness.toFixed(2)}  (${s.steadyTime.toFixed(0)} s firme)\n` +
      `esfuerzo    ${bar(s.effort)} ${s.effort.toFixed(2)}\n` +
      `sostén      ${s.holdT.toFixed(1)} s${s.anchored ? ' · anclada' : ''}${s.giveT > 0 ? ` · cediendo ${s.giveT.toFixed(1)} s` : ''}\n` +
      `empujado    ${s.pushedDistance.toFixed(1)} m\n` +
      `últ. escape ${s.lastEscape ? ESCAPE_NAMES[s.lastEscape] : '—'}\n` +
      `correa      ${bar(this.hooks.leash().intensity)} ${this.hooks.leash().distance.toFixed(0)} m${this.hooks.leash().phase !== 'none' ? ' · ' + this.hooks.leash().phase : ''}\n` +
      `subida      ${this.hooks.ascent().phase} · altura máx ${this.hooks.ascent().maxHeight.toFixed(0)} m · hora ${this.hooks.ascent().timeOfDay().toFixed(2)} · últ. rellano ${this.hooks.ascent().lastLanding + 1}\n` +
      `fps         ${this.hooks.fps().toFixed(0)}`;
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(P));
    } catch {
      /* sin almacenamiento: no pasa nada */
    }
  }

  private loadSaved(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) Object.assign(P, JSON.parse(raw));
    } catch {
      /* ignorar */
    }
  }
}
