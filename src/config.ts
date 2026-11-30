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
  rollGain: 1.5,
  pushFriction: 0.3, // agarre piedra-suelo mientras se empuja (arrastre + rodadura)
  frictionAssist: 0.5, // cuánto de ese roce compensa el empuje
  rollRadius: 0.8,
  lateralGrip: 12, // cuánto corrigen las manos la deriva lateral (1/s)
  yawDamping: 4, // cuánto frenan el giro sobre sí misma (1/s)
  effortRise: 1.2, // s hasta el esfuerzo máximo si la piedra no avanza
  effortFatigue: 1.5, // cansancio extra al máximo esfuerzo (×)
  steerMaxDeg: 30, // cuánto se puede desviar el empuje respecto del cuerpo
  steerRate: 0.8, // rad/s que gira la mirada con A/D al empujar
  turnRate: 0.7, // rad/s que gira el cuerpo alrededor de la piedra al avanzar

  // Equilibrio: la piedra como péndulo invertido; las manos la enderezan.
  // Unidades: inclinación normalizada (1 = se vuelca), por segundo².
  leanGrowEasy: 0.3, // qué tan rápido se vuelca sola en pendiente suave (ahí se aprende)
  leanGrowSteep: 2.4, // ... en la más fuerte
  leanBiasEasy: 0.05, // empuje hacia el lado pesado
  leanBiasSteep: 0.45,
  leanDamping: 0.9,
  leanNoise: 0.35, // irregularidades del suelo al avanzar
  gravelNoiseMul: 2,
  gravelKickPerSec: 0.35, // probabilidad por segundo de un tirón en el pedregal
  gravelKick: 0.25, // velocidad de vuelco que mete un tirón
  handAuthority: 4.5, // cuánto enderezan las manos corridas del todo
  handSens: 0.004, // recorrido de manos por píxel de mouse (1 = todo un lado)
  handHoldFatigue: 1.2, // cansancio extra (×) con las manos corridas del todo
  handMoveFatigue: 0.01, // cansancio por recorrido completo de manos (de golpe cansa)
  fatigueTremor: 0.12, // temblor de manos agotado
  braceDamp: 0.85, // espacio: cuánto frena el vuelco
  braceFatigue: 0.05,
  braceCooldown: 1.2,
  edgeGrace: 0.5, // s que queda al borde del vuelco antes de caer (se salva con manos o espacio)
  leanTorque: 900, // N·m con que tira la piedra inclinada del todo
  leanVisualDeg: 14, // cuánto se ve ladeada al borde del vuelco

  // Manos con clics (a prueba): clic izquierdo y derecho aprietan cada mano.
  // La diferencia entre las dos endereza la piedra; la suma es el agarre.
  // El mouse queda libre para mirar y dirigir.
  handMode: 'mouse' as 'mouse' | 'clicks',
  gripRise: 0.35, // s de floja a apretada del todo
  gripFall: 0.25, // s para aflojar
  gripLooseForce: 0.7, // fuerza de empuje sin apretar ninguna mano (× la máxima)
  gripLooseLateral: 0.4, // corrección de deriva lateral sin apretar (×)
  gripStrainFlat: 1 / 90, // carga del brazo por segundo apretando del todo, en plano
  gripStrainSteep: 1 / 35, // ... en la pendiente más fuerte
  gripRecover: 1 / 6, // descarga por segundo con la mano floja
  gripStrainLoss: 0.5, // cuánto pierde de fuerza un brazo cargado del todo
  gripStrainTremor: 0.25, // temblor de un brazo cargado

  // Soltar
  landingDeg: 4, // por debajo de esto, rellano
  holdSeconds: 5, // agotado y sin calzar: cuánto aguantan las manos antes de ceder
  holdStart: 0.92, // fracción del peso que sostienen las manos sin empujar
  holdDamping: 3, // cuánto frenan las manos el retroceso al soltar (1/s)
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
  eyeHeightPushing: 1.32, // inclinado sobre la piedra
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
