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

  // Empuje. Cada mano es una fuerza real donde toca la piedra; la piedra
  // rueda por su forma. Nada de velocidad objetivo ni equilibrio inventado.
  slopeEasyDeg: 7, // para el cansancio: pendiente "suave" ...
  slopeSteepDeg: 30, // ... y "fuerte"
  handForce: 12000, // N máximos por mano (juego: un Sísifo, no una persona)
  handMaxSpeed: 1.2, // m/s: a esta velocidad la mano ya no alcanza a empujar
  handEccentric: 1.4, // aguantar la piedra que viene: × la fuerza máxima
  handHeight: 1.0, // m sobre los pies donde apoyan las manos (a media piedra; en pendiente fuerte suben, ver handAboveCenter)
  handSpread: 0.25, // m del centro a cada mano
  handAboveCenter: 0.15, // m: las manos buscan apoyo al menos esto por encima del centro de la piedra
  regripDrift: 0.25, // m que la piedra se lleva el apoyo (adelante o arriba) antes de que la mano se reacomode
  regripTime: 0.25, // s que tarda una mano en soltarse y apoyarse más abajo
  steerMaxDeg: 30, // cuánto se puede desviar el empuje respecto del cuerpo
  steerRate: 0.8, // rad/s que gira la mirada con A/D al empujar
  turnRate: 0.7, // rad/s que gira el cuerpo alrededor de la piedra al avanzar
  strainFatigue: 1.5, // cansancio extra empujando con toda la fuerza (×)

  // Soltar
  landingDeg: 4, // por debajo de esto, rellano
  holdSeconds: 5, // agotado y sin calzar: cuánto aguantan las manos antes de ceder
  holdDamping: 3, // sosteniendo: cuánto frenan las manos el retroceso (1/s)
  anchorMaxDeg: 22, // por encima de esto ninguna piedrita la sostiene
  creepMinSpeed: 0.15, // la tendencia a bajar solo actúa si ya rueda (m/s)
  creep: 0.6, // tendencia a bajar sola cuando nadie la sostiene
  creepRoll: 1.6, // ... y a volcarse cuesta abajo (brazo de palanca, m)
  looseFriction: 0.5, // agarre cuando nadie la sostiene en pendiente
  escapeSpeed: 1.1, // m/s cuesta abajo a partir de la cual la piedra se escapa

  // Cansancio (por segundo)
  fatigueEnabled: false, // apagado por ahora: confundía y hacía escapar la piedra
  fatigueFlat: 1 / 600, // de 0 a agotado: 10 min empujando en plano
  fatigueSteep: 1 / 300, // ... 5 min en la pendiente más fuerte
  fatigueHoldMul: 0.4, // sostener sin empujar (y sin calzar) cansa esto × empujar
  recoverRest: 1 / 35,
  recoverWalk: 1 / 90,
  exhaustedUntil: 0.8,

  // Cuerpo y cámara
  eyeHeight: 1.62,
  eyeHeightPushing: 1.45, // inclinado sobre la piedra (las manos apoyan más abajo, a la altura del pecho)
  contactGap: 0.5, // distancia del ojo a la superficie de la piedra
  catchSpeed: 2.0, // m/s máximos a los que se puede atajar la piedra

  // La correa
  leashFree: 30, // m de distancia efectiva sin efectos
  leashLimit: 45, // m: fundido a blanco y regreso a la piedra
  leashRise: 2, // s para que la intensidad suba de 0 a 1 (baja al doble)

  walkSpeed: 1.4,
  runSpeed: 3.5,
  runFatigue: 1 / 150, // cansancio por segundo corriendo
  runStepLength: 0.8,
  mouseSens: 0.0022,
  lookYawLimitDeg: 40,
  lookDownDeg: 20,
  lookUpDeg: 25,
  bobAmount: 1,
  stepLength: 0.32,
};

export type Params = typeof P;
