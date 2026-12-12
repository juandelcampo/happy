// Panel de depuración oculto (F2). Solo para construir: nunca lo ve el público.

import GUI from 'lil-gui';
import { P } from '../config.ts';
import type { LeashState } from '../player/leash.ts';
import type { Ascent } from '../ascent.ts';
import type { PlayerState } from '../player/state.ts';
import { strike, weather } from '../world/weather.ts';
import { aerobicNow } from '../player/body.ts';
import { devSession } from './devStart.ts';

export interface DebugHooks {
  state: () => PlayerState;
  leash: () => LeashState;
  ascent: () => Ascent;
  landings: () => string[];
  teleport: (landing: number) => void;
  /** Al pie de un escalón (vaivén), si el terreno tiene. */
  toStep?: (i: number) => void;
  steps?: number;
  toStart: () => void;
  toSummit: (() => void) | null;
  terrainName: string;
  setRenderScale: (s: number) => void;
  fps: () => number;
  elbows: () => number[];
  lookNow?: () => void;
  rockfallNow?: () => void;
  tumbleNow?: () => void;
  moments: {
    list: () => string[];
    /** false si ahora no se puede (en el final o volviendo a la piedra). */
    save: (name: string) => boolean;
    load: (name: string) => void;
    remove: (name: string) => void;
  };
  timeScale: () => number;
  setTimeScale: (v: number) => void;
  toggleFreeCam: () => void;
  /** Rearma la malla del terreno (cambió algo de cómo se dibuja). */
  rebuildGround?: () => void;
  /** La montaña del asset (la del juego): sus valores se guardan aparte de los de la legacy, y arrancan de los de ella con estos encima. */
  preset?: Partial<typeof P>;
}

const STORAGE_KEY = 'happy.debug.params';

/**
 * Arreglos a los valores guardados: cada uno se aplica una sola vez (por
 * navegador y montaña); después, lo que se toque en el panel queda.
 */
const MIGRATIONS: { id: string; set: Partial<typeof P> }[] = [
  // Lejos de la piedra, todo negro menos ella (Juan, 2026-12-10).
  // (Los valores, elegidos por él en F2.)
  {
    id: '2026-12-10-late',
    set: {
      leashFree: 5, leashFull: 80, leashRise: 2.4, voidNear: 23, voidFar: 120, stoneBreath: 1.25, stoneGlow: 4, stoneEmber: 0.12,
      stoneEmberFar: 0.11, stoneFar: 2, stoneFloor: 0.04, stoneHush: 0.97, stoneDim: 1, stoneGrey: 0.85,
    },
  },
  // Que no se suelte sola (Juan, 2026-12-07): 0,3 s arrastrándola ya la
  // soltaba; las manos y los pies resbalaban diez veces más que en el juego.
  { id: '2026-12-07-soltar', set: { handSlip: 0.04, footSlip: 0.06 } },
  // Perderla solo de costado, y con tiempo de verlo (Juan, 2026-12-10).
  { id: '2026-12-10-insistir', set: { veerTime: 1.6 } },
  // Las manos, más lentas (Juan, 2026-12-10).
  { id: '2026-12-10-manos', set: { handMaxSpeed: 0.9 } },
  // El hombro, de un toque (Juan, 2026-12-10).
  { id: '2026-12-10-toque', set: { heaveCharge: 0.25, heaveRest: 0.7 } },
  // ... y que se vea tomar envión (Juan, 2026-12-11).
  { id: '2026-12-11-envion', set: { heaveCharge: 0.32 } },
  // La fuerza en dificultad normal (Juan, 2026-12-10).
  { id: '2026-12-10-fuerza', set: { handForce: 15200, handForceHard: 10300 } },
  // El sol encandila más y no oscurece el resto (Juan, 2026-12-10).
  { id: '2026-12-10-sol', set: { sunGlare: 3, glareDim: 0 } },
  // El aire, elegido en la salida de ?montana4limpia (Juan, 2026-12-11).
  // Que no se vaya de lado (Juan, 2026-12-11).
  { id: '2026-12-11-lado', set: { veer: 0, sideHill: 1, veerStep: 0.6, veerSettle: 1.2, veerLose: 0.46, veerTime: 1.05 } },
  { id: '2026-12-11-aire', set: { weatherForce: -1, hazeK: 1.5, hazeLow: 0.06, hazeLowH: 80, hazeSun: 1.5, hazeMass: 0.4, hazeMassDark: 0.05 } },
];

const ESCAPE_NAMES: Record<string, string> = {
  jolt: 'te ganó: rodó para atrás mientras empujabas',
  tooFar: 'se separó de vos',
  released: 'soltaste en pendiente',
  side: 'se te fue de costado',
  downhill: 'se embaló en la bajada',
};

export class DebugPanel {
  private gui: GUI;
  private readout: HTMLPreElement;
  private syncSpeed = () => {};
  visible = false;

  constructor(readonly hooks: DebugHooks) {
    this.loadSaved();
    this.gui = new GUI({ title: 'Happy · depuración (F2)', width: 300 });
    this.gui.domElement.style.zIndex = '20';
    const g = this.gui;

    const nav = g.addFolder('Ir a');
    nav.add({ go: () => hooks.toStart() }, 'go').name('La base (de cero)');
    hooks.landings().forEach((name, i) => nav.add({ go: () => hooks.teleport(i) }, 'go').name(name));
    for (let i = 0; i < (hooks.steps ?? 0); i++) nav.add({ go: () => hooks.toStep!(i) }, 'go').name(`Escalón ${i + 1} (vaivén)`);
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

    // Momentos guardados: volver a la misma situación las veces que haga falta.
    const mom = g.addFolder('Momentos');
    const momList = mom.addFolder('Volver a');
    const refreshMoments = () => {
      for (const c of [...momList.controllers]) c.destroy();
      const names = hooks.moments.list();
      if (!names.length) momList.add({ x: '(ninguno todavía)' }, 'x').name('').disable();
      for (const name of [...names].reverse()) momList.add({ go: () => hooks.moments.load(name) }, 'go').name(name);
    };
    mom.add({
      go: () => {
        const name = prompt('Nombre del momento (si ya existe, se reemplaza):', `momento ${hooks.moments.list().length + 1}`);
        if (!name) return;
        if (!hooks.moments.save(name.trim())) alert('Ahora no se puede guardar (final, o volviendo a la piedra).');
        refreshMoments();
      },
    }, 'go').name('Guardar este momento…');
    mom.add({
      go: () => {
        const name = prompt('¿Qué momento borrar? (nombre exacto)\n' + hooks.moments.list().join('\n'));
        if (!name) return;
        hooks.moments.remove(name.trim());
        refreshMoments();
      },
    }, 'go').name('Borrar un momento…');
    refreshMoments();

    const time = g.addFolder('Tiempo y cámara');
    const speed = { v: hooks.timeScale() };
    time
      .add(speed, 'v', { congelado: 0, '×0,25': 0.25, '×1': 1, '×4': 4 })
      .name('velocidad (F4)')
      .onChange((v: number) => hooks.setTimeScale(v));
    this.syncSpeed = () => {
      speed.v = hooks.timeScale();
      time.controllers[0].updateDisplay();
    };
    time.add({ go: () => hooks.toggleFreeCam() }, 'go').name('Cámara libre (F3)');

    const push = g.addFolder('Empuje');
    push.add(P, 'handForce', 1000, 20000, 100).name('fuerza por mano (N)');
    push.add(P, 'handForceHard', 1000, 20000, 100).name('fuerza por mano en difícil (N)');
    push.add(P, 'handMaxSpeed', 0.2, 3, 0.05).name('vel. máx. de mano (m/s)');
    push.add(P, 'handEccentric', 1, 2.5, 0.05).name('aguantar ×');
    push.add(P, 'handHeight', 0.5, 1.6, 0.01).name('altura manos (m)');
    push.add(P, 'handSpread', 0.05, 0.6, 0.01).name('separación manos (m)');
    push.add(P, 'handAboveCenter', -0.3, 0.6, 0.01).name('manos sobre el centro (m)');
    push.add(P, 'regripDrift', 0.05, 0.6, 0.01).name('reacomodar tras (m)');
    push.add(P, 'regripTime', 0.05, 1, 0.01).name('reacomodar en (s)');
    push.add(P, 'steerMaxDeg', 0, 60, 1).name('desvío máx. (°)');
    push.add(P, 'turnRate', 0.1, 3, 0.05).name('giro cuerpo');
    push.add(P, 'steerRate', 0.1, 3, 0.05).name('giro con A/D');

    const ve = g.addFolder('Piedra que se va de lado');
    ve.add(P, 'veer', 0, 2, 0.05).name('cuánto se va (0 = no)');
    ve.add(P, 'sideHill', 0, 1, 0.05).name('la ladera tira, al rellano 1 (0 = no)');
    ve.add(P, 'veerStep', 0.1, 1.5, 0.05).name('paso al costado, A/D (m/s)');
    ve.add(P, 'veerSettle', 0, 4, 0.1).name('parado, se acomoda');
    ve.add(P, 'veerLose', 0.3, 0.75, 0.01).name('se pierde desde (m)');
    ve.add(P, 'veerTime', 0.2, 3, 0.05).name('... tras (s)');

    const de = g.addFolder('Dejar la piedra');
    de.add(P, 'seatMaxDeg', 0, 35, 1).name('se queda sola hasta (°)');
    de.add(P, 'seatSeconds', 0, 3, 0.1).name('se asienta tras (s)');
    de.add(P, 'yieldSeconds', 0.1, 10, 0.1).name('empinado: cede durante (s)');
    de.add(P, 'yieldSpeed', 0.05, 0.29, 0.01).name('... hasta (m/s)');
    de.add(P, 'yieldStart', 0, 1, 0.05).name('... y al soltarla, esa parte');
    de.add(P, 'chargeFrom', 0.2, 2, 0.05).name('embiste desde (m/s)');
    de.add(P, 'chargeWeak', 0, 2, 0.05).name('embestida caminando');
    de.add(P, 'chargeStrong', 0, 3, 0.05).name('embestida corriendo');

    const sh = g.addFolder('Hombro (Espacio)');
    sh.add(P, 'heaveForce', 0, 40000, 500).name('fuerza (N; 0 = no hay)');
    sh.add(P, 'heaveSeconds', 0.1, 1.5, 0.05).name('dura (s)');
    sh.add(P, 'heaveCold', 0, 1, 0.05).name('sin envión, ×');
    sh.add(P, 'heaveCharge', 0.05, 1, 0.05).name('se echa atrás (s)');
    sh.add(P, 'heaveRest', 0, 2, 0.05).name('espera entre uno y otro (s)');
    sh.add(P, 'heaveUp', -0.3, 0.8, 0.05).name('empuja sobre el centro (m)');
    sh.add(P, 'heaveCost', 0, 0.2, 0.005).name('cansa');

    const sw = g.addFolder('Vaivén (escalones)');
    sw.add(P, 'swayBeats', 1, 6, 1).name('empujones para todo el envión');
    sw.add(P, 'swayForce', 0, 25000, 500).name('fuerza del envión (N)');
    sw.add(P, 'swaySpring', 4, 40, 1).name('qué rápido la devuelve');
    sw.add(P, 'swayGive', 0, 1, 0.05).name('cuánto se la deja venir');
    sw.add(P, 'heaveSwing', 0.5, 3, 0.05).name('hombro con envión, ×');
    sw.add(P, 'heaveStuck', 0, 1, 0.05).name('hombro trabada y sin envión, ×');

    const rel = g.addFolder('Soltar');
    rel.add(P, 'landingDeg', 0, 10, 0.5).name('rellano bajo (°)');
    rel.add(P, 'holdDamping', 0, 10, 0.1).name('freno al soltar');
    rel.add(P, 'anchorMaxDeg', 0, 35, 0.5).name('anclaje hasta (°)');
    rel.add(P, 'creepMinSpeed', 0, 1, 0.01).name('rueda desde (m/s)');
    rel.add(P, 'creep', 0, 2, 0.05).name('tendencia a bajar');
    rel.add(P, 'creepRoll', 0, 4, 0.05).name('tendencia a volcar');
    rel.add(P, 'looseFriction', 0.05, 1, 0.01).name('agarre suelta');
    rel.add(P, 'escapeSpeed', 0.3, 3, 0.05).name('vel. de escape');
    rel.add(P, 'downhillLose', 1, 5, 0.1).name('en bajada, se va a (m/s)');
    rel.add(P, 'braceForce', 0, 25000, 500).name('plantado, la frena con (N)');

    const fat = g.addFolder('Cansancio');
    const perMin = (k: keyof typeof P) => ({
      get v() { return (P[k] as number) * 60; },
      set v(x: number) { (P as unknown as Record<string, number>)[k] = x / 60; },
    });
    fat.add(P, 'fatigueEnabled').name('activado');
    fat.add(P, 'aerobic', 0, 1, 0.01).name('sin cansarse hasta (× fuerza)');
    fat.add(P, 'fatigueSeconds', 10, 600, 1).name('a fondo: agotado en (s)');
    fat.add(P, 'recoverPushSeconds', 10, 600, 1).name('recup. empujando liviano (s)');
    fat.add(P, 'recoverHoldSeconds', 5, 300, 1).name('recup. sosteniendo (s)');
    fat.add(P, 'recoverRestSeconds', 5, 120, 1).name('recup. quieto / caminando (s)');
    fat.add(P, 'exhaustedUntil', 0, 0.95, 0.01).name('agotado: vuelve a empujar bajo');
    fat.add(perMin('runFatigue'), 'v', 0, 3, 0.05).name('subida corriendo /min');
    fat.add(P, 'fatigueWeakness', 0, 0.9, 0.01).name('flojeras: cae la fuerza ×');
    fat.add(P, 'fatigueTremor', 0, 3, 0.05).name('temblor ×');
    fat.add(P, 'spentSeconds', 10, 600, 5).name('al límite: se pasa en (s)');
    fat.add(P, 'spentRecover', 0, 0.9, 0.01).name('al límite: recupera más lento');
    fat.add(P, 'tiredGrip', 0, 0.8, 0.01).name('al límite: atajarla −');
    fat.add(P, 'tiredWound', 0, 6, 0.1).name('al límite: heridas +×');
    fat.add(P, 'tiredBlur', 0, 1, 0.05).name('al límite: mirada desenfocada');
    fat.add(P, 'heartRest', 30, 120, 1).name('latidos descansado');
    fat.add(P, 'heartMax', 80, 220, 1).name('latidos agotado');

    const wx = g.addFolder('Clima');
    wx.add(P, 'weatherForce', -1, 1, 0.05).name('forzar lluvia (−1: según la zona)');
    wx.add(P, 'hazeK', 0, 6, 0.05).name('aire: cuánto (× hasta fog.far)');
    wx.add(P, 'hazeLow', 0, 0.06, 0.001).name('aire: capa baja (1/m)');
    wx.add(P, 'hazeLowH', 4, 80, 1).name('aire: capa baja, espesor (m)');
    wx.add(P, 'hazeSun', 0, 3, 0.05).name('aire: brillo hacia el sol');
    wx.add(P, 'hazeMass', 0, 1, 0.05).name('aire: montaña como masa');
    wx.add(P, 'hazeMassDark', 0, 0.9, 0.05).name('aire: masa, cuán oscura');
    wx.add(P, 'sandstormFx', 0, 1, 0.05).name('tormenta de arena: cortinas');
    wx.add(P, 'sandstormClose', 0, 0.8, 0.05).name('tormenta de arena: cierra');
    wx.add(P, 'hazeSand', 0, 1, 0.01).name('aire: ocre abajo');
    wx.add(P, 'skyVeil', 0, 1, 0.01).name('aire: velo del cielo');
    wx.add(P, 'skyClouds', 0, 1, 0.01).name('nubes del cielo');
    wx.add(P, 'skyRoof', 0, 2, 0.05).name('cielo tapado: relieve');
    wx.add(P, 'skyRoofFlow', 0, 4, 0.05).name('cielo tapado: movimiento');
    wx.add(P, 'skyWhite', 0, 1, 0.01).name('aire: cielo blanco grisáceo');
    wx.add(P, 'sandDiffuse', 0, 1, 0.01).name('aire: luz difusa abajo');
    wx.add(P, 'airNight', 0, 1, 0.01).name('aire: bruma de noche (abajo)');
    wx.add(P, 'airDawn', 0, 1, 0.01).name('aire: limpio al amanecer (abajo)');
    wx.add(P, 'sunSize', 0.3, 8, 0.1).name('sol: tamaño en el polvo (°)');
    wx.add(P, 'sunGlare', 0, 3, 0.05).name('sol: encandilamiento');
    wx.add(P, 'summitLight', 0, 1, 0.05).name('fulgor del cartel, de lejos (0 = no hay)');
    wx.add(P, 'glareDim', 0, 0.9, 0.01).name('sol: contraluz (baja exposición)');
    wx.add({ mojar: () => (weather().wet = 1) }, 'mojar').name('Empapar el suelo');
    wx.add({ secar: () => (weather().wet = 0) }, 'secar').name('Secar el suelo');
    wx.add({ cerca: () => strike(350) }, 'cerca').name('Rayo cerca');
    wx.add({ lejos: () => strike(2400) }, 'lejos').name('Rayo lejos');
    wx.add(P, 'wetSeconds', 5, 300, 1).name('se empapa en (s de lluvia)');
    wx.add(P, 'drySeconds', 10, 1200, 5).name('se seca en (s)');
    wx.add(P, 'wetGrip', 0, 0.9, 0.01).name('mojado: agarre de la piedra −');
    wx.add(P, 'wetFooting', 0, 0.9, 0.01).name('mojado: fuerza (pies) −');
    wx.add(P, 'snowGrip', 0, 0.9, 0.01).name('nieve: agarre de la piedra −');
    wx.add(P, 'snowFooting', 0, 0.9, 0.01).name('nieve: fuerza (pies) −');
    wx.add(P, 'footSlip', 0, 1, 0.01).name('mojado: pie que resbala (por paso)');
    wx.add(P, 'footSlipLoss', 0, 1, 0.01).name('pie que resbala: fuerza −');
    wx.add(P, 'handSlip', 0, 1, 0.01).name('mojado: mano que resbala (por s)');
    wx.add(P, 'windRock', 0, 8000, 50).name('ráfaga: empuja la piedra (N)');
    wx.add(P, 'windWalk', 0, 3, 0.05).name('ráfaga: corre al cuerpo (m/s)');
    wx.add(P, 'heatAerobic', 0, 0.8, 0.01).name('sol: aguante −');
    wx.add(P, 'heatRecover', 0, 0.8, 0.01).name('sol: recuperación −');
    wx.add(P, 'breathVapor', 0, 2.5, 0.05).name('vaho (cuánto)');
    wx.add(P, 'rockfall').name('desprendimientos');
    if (hooks.rockfallNow) wx.add({ go: () => hooks.rockfallNow!() }, 'go').name('Desprendimiento (el más cercano) ahora');

    const wear = g.addFolder('Manos (tierra y heridas)');
    wear.add(P, 'skinRelief', 0, 2.5, 0.05).name('relieve de la piel');
    wear.add(P, 'armHair', 0, 2, 0.05).name('vello de los brazos');
    const setWear = (d: number, w: number, turns: number) => {
      const s = hooks.state();
      s.dirt = [d, d];
      s.wound = [w, w];
      s.scar = [w * P.woundScar, w * P.woundScar];
      s.turns = turns;
    };
    wear.add({ go: () => setWear(0, 0, 0) }, 'go').name('Limpias');
    wear.add({ go: () => setWear(0.6, 0.3, P.turnsToRuin * 0.45) }, 'go').name('A media subida');
    wear.add({ go: () => setWear(1, 0.8, P.turnsToRuin) }, 'go').name('Destrozadas');
    if (hooks.lookNow) wear.add({ go: () => hooks.lookNow!() }, 'go').name('Mirarse las palmas ahora');
    wear.add(P, 'lookAfter', 1, 60, 0.5).name('mirarse tras (s quieto)');
    wear.add(P, 'lookSeconds', 1, 20, 0.5).name('mirarse durante (s)');
    wear.add(P, 'lookCooldown', 0, 600, 5).name('volver a mirarse tras (s)');
    wear.add(P, 'skinPale', 0, 1, 0.01).name('piel pálida');
    wear.add(P, 'armDirtBase', 0, 1, 0.01).name('tierra de arranque (brazos)');
    wear.add(P, 'dirtBase', 0, 1, 0.01).name('tierra de arranque');
    wear.add(P, 'dirtSeconds', 10, 2000, 10).name('sucias en (s apoyadas)');
    wear.add(P, 'woundAfterDirt', 0, 1, 0.01).name('lastima con tierra desde');
    wear.add(P, 'woundFrom', 0, 0.95, 0.01).name('lastima desde (× fuerza)');
    wear.add(P, 'woundSeconds', 20, 4000, 10).name('a fondo: destrozadas en (s)');
    wear.add(P, 'regripScrape', 0, 0.05, 0.001).name('raspón al reacomodar');
    wear.add(P, 'catchScrape', 0, 0.3, 0.005).name('raspón al atajar');
    wear.add(P, 'woundScar', 0, 1, 0.01).name('queda de la peor');
    wear.add(P, 'healSeconds', 10, 1200, 1).name('cierra en (s lejos)');
    wear.add(P, 'turnsToRuin', 20, 600, 5).name('vueltas hasta la cima');
    wear.add(P, 'turnScarMax', 0, 1, 0.01).name('marca de todas las vueltas');
    wear.add(P, 'turnScarCurve', 0.5, 3, 0.05).name('curva de la marca');
    wear.add(P, 'turnWound', 0, 0.03, 0.0005).name('herida por vuelta (a fondo)');

    const cam = g.addFolder('Cuerpo y cámara');
    cam.add(P, 'mouseSens', 0.0005, 0.006, 0.0001).name('sensibilidad');
    cam.add(P, 'bobAmount', 0, 3, 0.05).name('oscilación paso');
    cam.add(P, 'stepLength', 0.15, 0.8, 0.01).name('largo de paso');
    cam.add(P, 'contactGap', 0.25, 0.8, 0.01).name('distancia a la piedra');
    cam.add(P, 'contactGapSteep', 0.15, 0.8, 0.01).name('distancia en lo empinado');
    cam.add(P, 'walkSpeed', 0.5, 4, 0.05).name('caminar (m/s)');
    cam.add(P, 'runSpeed', 1, 7, 0.05).name('correr (m/s)');
    cam.add(P, 'lookYawLimitDeg', 10, 90, 1).name('mirada lateral (°)');
    cam.add(P, 'fallViolence', 0, 2, 0.05).name('caídas: golpes (×)');
    if (hooks.tumbleNow) cam.add({ go: () => hooks.tumbleNow!() }, 'go').name('Caer rodando ahora');

    const lf = g.addFolder('Lejos de la piedra');
    lf.add(P, 'leashFree', 5, 150, 1).name('no pasa nada hasta (m)');
    lf.add(P, 'leashFull', 10, 300, 1).name('todo negro a (m)');
    lf.add(P, 'leashRise', 0.3, 20, 0.1).name('se apaga en, mínimo (s)');
    lf.add(P, 'voidNear', 3, 25, 0.5).name('vuelve el mundo a (m)');
    lf.add(P, 'voidFar', 20, 300, 5).name('en lo negro, lo más lejos (m)');
    lf.add(P, 'stoneBreath', 0, 3, 0.05).name('respiración: cuánto se oye');
    lf.add(P, 'stoneWhisper', 0, 4, 0.05).name('susurro (de espaldas): cuánto se oye');
    lf.add(P, 'stoneGlow', 0, 4, 0.05).name('brillo de la piedra ×');
    lf.add(P, 'stoneEmber', 0, 0.5, 0.005).name('brillo entre latidos, cerca');
    lf.add(P, 'stoneEmberFar', 0, 1, 0.01).name('brillo entre latidos, en lo negro');
    lf.add(P, 'stoneFar', 0, 2, 0.05).name('más brillo cuanto más lejos');
    lf.add(P, 'stoneFloor', 0, 1, 0.01).name('cuánto alumbra el piso');
    lf.add(P, 'stoneHush', 0, 1, 0.01).name('apaga el viento y la lluvia');
    lf.add(P, 'stepsFar', 80, 4000, 10).name('pasos: agudo que queda (Hz)');
    lf.add(P, 'stepsThud', 0, 0.3, 0.005).name('pasos: golpe sordo');
    lf.add(P, 'stepsHeart', 0, 4, 0.05).name('pasos en lo negro: latidos (0 = sordos)');
    lf.add(P, 'stoneDim', 0, 1, 0.05).name('apaga la luz');
    lf.add(P, 'stoneGrey', 0, 1, 0.05).name('apaga el color');
    lf.add(P, 'catchSpeed', 0, 4, 0.05).name('atajar hasta (m/s)');

    const ren = g.addFolder('Render');
    ren.add(P, 'renderScale', 0.4, 1, 0.05).name('escala').onChange((v: number) => hooks.setRenderScale(v));
    ren.add(P, 'fpsCap', { '30': 30, '60': 60 }).name('fps tope');
    ren.add(P, 'engrave', 0, 1, 0.05).name('grabado');
    ren.add(P, 'engraveLines', 0, 1, 0.05).name('grabado: cuánta línea');
    ren.add(P, 'engravePitch', 1.5, 6, 0.25).name('grabado: líneas (px)');
    ren.add(P, 'engraveDark', 0.6, 2.5, 0.05).name('grabado: oscuridad');
    ren.add(P, 'gradeAmount', 0, 1, 0.01).name('color: tono general (cuánto)');
    ren.add(P, 'gradeCold', 0, 1, 0.01).name('color: sombras al color de enfrente');
    ren.add(P, 'gradeHue', 0, 360, 1).name('color: tono general (cuál)');
    ren.add(P, 'dore', 0, 1, 0.05).name('Doré: tono');
    ren.add(P, 'doreContrast', 1, 2, 0.05).name('Doré: sombras hondas');
    ren.add(P, 'doreLift', 0.8, 1.6, 0.05).name('Doré: luces abiertas');
    ren.add(P, 'doreCool', 0, 1, 0.05).name('Doré: sombra fría');
    ren.add(P, 'doreMid', 0, 1, 0.05).name('Doré: medios sin color');
    ren.add(P, 'doreFill', 0.2, 1.2, 0.05).name('Doré: luz de relleno');
    ren.add(P, 'groundGrain', 0, 1, 0.01).name('suelo: cuánto se ve el grano');
    ren.add(P, 'groundMix', 0, 1, 0.01).name('suelo: romper la repetición');
    ren.add(P, 'terrainRound', 0, 2, 0.05).name('montaña: redondeo (puntas y aristas)').onFinishChange(() => hooks.rebuildGround?.());
    ren.add(P, 'doreCliff', 0, 1, 0.05).name('Doré: paredes de roca');
    ren.add(P, 'doreCliffTex', { 'cornisas (03)': 3, 'agrietada (06)': 6 }).name('Doré: textura de pared');
    ren.add(P, 'doreCliffScale', 3, 30, 0.5).name('Doré: pared, tamaño (m)');
    ren.add(P, 'doreCliffBump', 0, 2.5, 0.05).name('Doré: pared, relieve');

    const io = g.addFolder('Guardar');
    io.add({ save: () => this.save() }, 'save').name('Guardar parámetros (local)');
    io.add({ copy: () => navigator.clipboard?.writeText(JSON.stringify(P, null, 2)) }, 'copy').name('Copiar como JSON');
    io.add({ reset: () => { localStorage.removeItem(this.key); location.reload(); } }, 'reset').name('Volver a los valores de fábrica');

    for (const f of g.folders) f.close();
    nav.open();
    momList.open();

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
    this.syncSpeed();
    const s = this.hooks.state();
    const bar = (x: number) => '█'.repeat(Math.round(x * 20)).padEnd(20, '·');
    this.readout.textContent =
      `fase        ${s.phase}${s.pushing ? ' · empujando' : ''}${s.exhausted ? ' · agotado' : ''}${s.freeLook ? ' · mirada libre' : ''}\n` +
      `superficie  ${s.surface}${s.onLanding ? ' (rellano)' : ''}\n` +
      `pendiente   ${s.slopeDeg.toFixed(1)}°\n` +
      `velocidad   ${s.rockSpeedAlong.toFixed(2)} m/s\n` +
      `manos       izq ${(s.forceL / 1000).toFixed(1)} kN${s.pushL ? ' (empuja)' : ''}  der ${(s.forceR / 1000).toFixed(1)} kN${s.pushR ? ' (empuja)' : ''}\n` +
      `codos       izq ${this.hooks.elbows()[0].toFixed(0)}°  der ${this.hooks.elbows()[1].toFixed(0)}°  (180° = estirado)\n` +
      `fuerza      ${bar(Math.min(1, s.strain))} ${(s.strain * 100).toFixed(0)}% de la máxima · ${(s.power / 1000).toFixed(1)} kW\n` +
      `esfuerzo    ${bar(s.effort)} ${(s.effort * 100).toFixed(0)}%${s.effort > aerobicNow() ? ' · cansa' : ''}\n` +
      (P.fatigueEnabled ? `cansancio   ${bar(s.fatigue)} ${s.fatigue.toFixed(2)}${s.exhausted ? ' · AGOTADO' : ''}${s.weak > 0.1 ? ` · flojera ${(s.weak * 100).toFixed(0)}%` : ''} · ${s.heartRate.toFixed(0)} lpm${s.spent > 0.01 ? ` · al límite ${(s.spent * 100).toFixed(0)}%` : ''}\n` : '') +
      `manos       tierra ${s.dirt.map((d) => d.toFixed(2)).join('/')} · heridas ${s.wound.map((w) => w.toFixed(2)).join('/')} · vueltas ${s.turns.toFixed(0)}\n` +
      `sostén      ${s.holdT.toFixed(1)} s${s.seated ? ' · asentada' : s.anchored ? ' · anclada' : ''}\n` +
      `empujado    ${s.pushedDistance.toFixed(1)} m\n` +
      `últ. escape ${s.lastEscape ? ESCAPE_NAMES[s.lastEscape] : '—'}\n` +
      `lejos       ${bar(this.hooks.leash().intensity)} ${this.hooks.leash().distance.toFixed(0)} m${this.hooks.leash().phase !== 'none' ? ' · ' + this.hooks.leash().phase : ''}\n` +
      `subida      ${this.hooks.ascent().phase} · altura máx ${this.hooks.ascent().maxHeight.toFixed(0)} m · hora ${this.hooks.ascent().timeOfDay().toFixed(2)} · últ. rellano ${this.hooks.ascent().lastLanding + 1}\n` +
      `clima       nubes ${weather().cloud.toFixed(2)} · lluvia ${weather().rain.toFixed(2)} · nieve ${weather().snow.toFixed(2)} · viento ${weather().wind.toFixed(2)} · ráfaga ${weather().gust.toFixed(2)} · sol ${weather().heat.toFixed(2)} · suelo mojado ${weather().wet.toFixed(2)}\n` +
      `fps         ${this.hooks.fps().toFixed(0)}`;
  }

  private get key(): string {
    return this.hooks.preset ? `${STORAGE_KEY}.prueba` : STORAGE_KEY;
  }

  private save(): void {
    try {
      // «sin cansancio» (?sincansancio) es de esta partida: no se guarda (si
      // no, quedaba apagado para siempre al tocar cualquier otro valor).
      const out: Partial<typeof P> = { ...P };
      if (devSession.noFatigue) delete out.fatigueEnabled;
      localStorage.setItem(this.key, JSON.stringify(out));
    } catch {
      /* sin almacenamiento: no pasa nada */
    }
  }

  private loadSaved(): void {
    try {
      const own = localStorage.getItem(this.key);
      if (own) Object.assign(P, JSON.parse(own));
      else {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) Object.assign(P, JSON.parse(raw));
        if (this.hooks.preset) Object.assign(P, this.hooks.preset);
      }
      let changed = false;
      for (const m of MIGRATIONS) {
        const k = `${this.key}.mig.${m.id}`;
        if (localStorage.getItem(k)) continue;
        Object.assign(P, m.set);
        localStorage.setItem(k, '1');
        changed = true;
      }
      if (changed) this.save();
    } catch {
      /* ignorar */
    }
  }
}
