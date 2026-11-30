// Parámetros ajustables en vivo desde el panel de depuración (F2).
// Los valores son puntos de partida para tocar jugando, no verdades.

export const P = {
  // Render
  renderScale: 0.7,
  fpsCap: 30,

  // Piedra
  rockMass: 1800,
  rockFriction: 0.9,
  rockAngularDamping: 0.6,
  rockLinearDamping: 0.05,

  // Empuje
  speedEasy: 0.6, // m/s en pendiente suave
  speedSteep: 0.15, // m/s en la pendiente más fuerte
  slopeEasyDeg: 7,
  slopeSteepDeg: 30,
  pushGain: 6, // qué tan rápido se corrige la velocidad hacia la deseada
  strength: 2.2, // fuerza máxima, en múltiplos del peso a 30°
  pushHeight: 0.15, // dónde apoyan las manos, sobre el centro de masa (m)
  rollTorque: 15000, // N·m máximos para hacerla rodar
  rollGain: 3,
  pushFriction: 0.3, // agarre piedra-suelo mientras se empuja (arrastre + rodadura)
  frictionAssist: 0.5, // cuánto de ese roce compensa el empuje
  rollRadius: 0.58,
  steerMaxDeg: 30, // cuánto se puede desviar el empuje respecto del cuerpo
  turnRate: 0.7, // rad/s que gira el cuerpo alrededor de la piedra al avanzar

  // Desequilibrio y reacomodo
  rhythmEasy: 6, // segundos ideales entre reacomodos en la base
  rhythmSteep: 2, // ... en el tramo más empinado
  idealImbalance: 0.75, // el punto ideal de la ventana
  earlyBelow: 0.4, // reacomodar antes de esto es "muy temprano"
  earlyFatigue: 0.03,
  imbalanceTorque: 900, // N·m de vuelco al máximo de desequilibrio
  gravelImbalanceMul: 1.3,
  gravelKickPerSec: 0.35, // probabilidad por segundo de un tirón en el pedregal
  gravelKick: 0.12,

  // Soltar
  landingDeg: 4, // por debajo de esto, rellano
  holdSeconds: 2.5, // cuánto sostienen las manos al soltar en pendiente
  holdStart: 0.92, // fracción del peso que sostienen al principio
  creep: 0.6, // tendencia a bajar sola cuando nadie la sostiene
  creepRoll: 1.6, // ... y a volcarse cuesta abajo (brazo de palanca, m)
  looseFriction: 0.5, // agarre cuando nadie la sostiene en pendiente
  escapeSpeed: 1.1, // m/s cuesta abajo a partir de la cual la piedra se escapa

  // Cansancio (por segundo)
  fatigueFlat: 1 / 420,
  fatigueSteep: 1 / 75,
  fatigueHoldMul: 0.4,
  recoverRest: 1 / 35,
  recoverWalk: 1 / 90,
  exhaustedUntil: 0.8,

  // Cuerpo y cámara
  eyeHeight: 1.62,
  eyeHeightPushing: 1.32, // inclinado sobre la piedra
  contactGap: 0.5, // distancia del ojo a la superficie de la piedra
  walkSpeed: 1.4,
  mouseSens: 0.0022,
  lookYawLimitDeg: 40,
  lookDownDeg: 20,
  lookUpDeg: 25,
  bobAmount: 1,
  stepLength: 0.32,
};

export type Params = typeof P;
