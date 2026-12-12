// Parámetros ajustables en vivo desde el panel de depuración (F2).
// Los valores son puntos de partida para tocar jugando, no verdades.

export const P = {
  // Render
  renderScale: 0.7,
  fpsCap: 30,
  // Grabado (prueba, post.ts): 0 el juego como es, 1 blanco y negro dramático
  // sobre papel, con líneas de grabado encima.
  engrave: 0,
  engraveLines: 0.6, // cuánto se ven las líneas sobre la imagen (0..1)
  engravePitch: 2.5, // px de pantalla entre líneas
  engraveDark: 1.15, // cuánto se oscurece (1 = igual)
  // Luz de Doré a color (post.ts y sky.ts) y paredes de roca (terrainMesh.ts).
  gradeHue: 32, // el tono general: hacia qué color (grados; 32: ámbar, el polvo de Blade Runner 2049)
  gradeAmount: 0, // ... y cuánto (0: la imagen como sale; 1: toda de ese color)
  gradeCold: 0.35, // con el tono general: cuánto van las sombras al color de enfrente (0: del mismo tono)
  dore: 0, // 0 apaga el ajuste de tono (Juan lo prefirió apagado, 2026-12-05)
  doreContrast: 1.35, // contraste debajo del tono medio: sombras más hondas
  doreLift: 1.1, // contraste arriba del tono medio: las luces se abren
  doreCool: 0, // las sombras van hacia una tinta fría
  doreMid: 0, // los tonos medios pierden color; la luz lo guarda
  doreFill: 0.8, // × la luz de relleno del cielo (lo que no da el sol)
  doreCliff: 1, // paredes de roca (textura de pared proyectada de costado)
  groundGrain: 1, // cuánto se ve el grano de la textura del suelo (1: todo; menos, se aplana hacia su color medio)
  groundMix: 0, // 0..1: mezcla con otra copia girada de la textura (que no se note que se repite)
  terrainRound: 2, // pulido de los cantos de la montaña (solo lo que se ve; 0: como sale, 2: radio ~7 m)
  doreCliffTex: 3, // 3: marble_cliff_03 (cornisas) · 6: marble_cliff_06 (agrietada)
  doreCliffScale: 30, // m que abarca una repetición (los escalones de mountain.ts siguen las cornisas a 30: ROCK_TILE)
  doreCliffBump: 1.85, // relieve del mapa de normales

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
  handForceHard: 12000, // ... en la dificultad difícil
  handMaxSpeed: 1.2, // m/s: a esta velocidad la mano ya no alcanza a empujar
  handEccentric: 1.4, // aguantar la piedra que viene: × la fuerza máxima
  handHeight: 1.0, // m sobre los pies donde apoyan las manos (a media piedra; en pendiente fuerte suben, ver handAboveCenter)
  handSpread: 0.25, // m del centro a cada mano
  reachRise: 0.22, // m: lo más que se endereza y sube el cuerpo (puntas de pie) para llegar a manos altas
  handAboveCenter: -0.2, // m: las manos buscan apoyo al menos a esta altura respecto del centro de la piedra (negativo: debajo)
  pushAimAbove: 0.2, // m: apoyada debajo del centro, la mano empuja apuntando a esto por encima de él
  regripDrift: 0.25, // m que la piedra se lleva el apoyo (adelante o arriba) antes de que la mano se reacomode
  wristFace: 0, // la cara donde apoya una mano tiene que mirar al hombro al menos esto (coseno: 0 = 90°; la muñeca visible tiene su propio tope)
  regripTime: 0.25, // s que tarda una mano en soltarse y apoyarse más abajo (más largo, cada cambio de apoyo hamaca la piedra: con W sola pasa escalones y se escapa en los resaltes)
  twistShare: 1, // girarla (clics): fracción de la fuerza de cada mano en el par (una empuja, la otra tira)
  twistPull: 1, // tirando hacia sí, una mano da esto × su fuerza máxima (agarra con los dedos)
  twistRise: 0.3, // s que tardan los brazos en cargar el giro (y en aflojarlo)
  // El hombro (Espacio): un toque; el cuerpo toma envión solo y entra.
  heaveForce: 20000, // N del hombro, (encima de las manos)
  heaveCold: 0.75, // en cualquier lado, entra con esto de su fuerza
  heaveStuck: 0.2, // trabada en un escalón y sin envión: casi no la mueve
  heaveSwing: 1.6, // ... y con todo el envión del vaivén
  heaveSeconds: 0.8, // s que dura el empujón
  heaveCarry: 1.6, // ... y con todo el envión: la acompaña hasta arriba del escalón
  heaveCharge: 0.32, // s que tarda en echarse atrás antes de entrar
  heaveRest: 0.7, // s hasta poder meterlo otra vez
  heaveSpeed: 1.3, // m/s: si la piedra ya va a esto, el hombro no suma
  heaveUp: 0.55, // m sobre el centro de la piedra donde empuja (la ayuda a volcar)
  heaveCost: 0.1, // cansancio que cuesta uno con todo
  // El vaivén (push.ts, updateSway): trabada en un escalón, soltar W la deja
  // venir; empujar cuando vuelve a ir para adelante suma envión.
  swayForce: 9000, // N que suma el cuerpo con todo el envión (encima de las manos)
  swaySpring: 14, // 1/s²: cuánto la devuelve el cuerpo cuando se viene
  swayDamp: 0.7, // 1/s: lo que se pierde en cada ida y vuelta
  swayGive: 0.7, // al soltar W, cuánto de su peso dejan de sostener las manos
  swayMax: 0.35, // m que se la deja venir, como mucho
  swayCatch: 0.45, // m/s: si se viene más rápido, el cuerpo se planta
  swayBeats: 3, // empujones a tiempo hasta tener todo el envión
  // La piedra se va de lado (push.ts, updateSide). El cuerpo ya no se
  // acomoda solo detrás de ella: hay que seguirla con A/D.
  // (Apagada, 2026-12-11, Juan: A/D vuelven a girar en todos lados.)
  veer: 0, // 0 como siempre; 1 se va; más, se va más rápido (solo donde el terreno lo pide: veerAt)
  veerGain: 0.6, // rad de desvío del empuje por m que el cuerpo quedó corrido
  veerStep: 0.6, // m/s del paso al costado con A/D
  veerFollow: 1.6, // 1/s: empujando, lo poco que el cuerpo la sigue solo
  veerSettle: 1.2, // 1/s: sin empujar, el cuerpo se vuelve a acomodar solo
  veerHold: 0.6, // sin empujar, las palmas la frenan de costado con esto de su fuerza
  veerLose: 0.46, // m corrido a partir de los que las manos ya no la tienen
  veerTime: 1.05, // s empujando así hasta que se le va
  // Donde manda la ladera (terrain.sideHillAt): se va para donde cae el suelo.
  sideHill: 1, // 0 el cuerpo la sigue solo, como antes; 1 hay que sostenerla desde abajo
  sideHillFrom: 2.5, // grados de costado desde los que se empieza a ir
  sideHillFull: 6, // ... y desde los que hay que seguirla del todo
  steerMaxDeg: 30, // cuánto se puede desviar el empuje respecto del cuerpo
  steerRate: 0.8, // rad/s que gira la mirada con A/D al empujar
  turnRate: 0.7, // rad/s que gira el cuerpo alrededor de la piedra al avanzar

  // Soltar
  // Dejarla sola (push.ts): en lo tendido se asienta y se queda; en lo
  // empinado cede despacio un rato, con tiempo de volver a agarrarla.
  seatMaxDeg: 18, // hasta esta pendiente se queda donde la dejan (0 = nunca)
  seatSeconds: 0.8, // s sosteniéndola quieta hasta que se asienta
  // Soltada en lo empinado no engaña (Juan, 2026-12-12): cede enseguida, a la
  // vista, el rato justo para dar un paso atrás y embestirla.
  yieldSeconds: 3.5, // s cediendo antes de irse del todo
  yieldSpeed: 0.22, // m/s a los que llega cediendo (a menos de 0,3 se la puede agarrar)
  yieldStart: 0.4, // ... y desde el primer momento, esta parte de eso
  // La embestida: llegar caminando o corriendo y agarrarla en subida es un
  // empujón del cuerpo entero (como el hombro), más fuerte cuanto más rápido.
  chargeFrom: 0.5, // m/s hacia ella: más despacio, la agarra sin embestir
  chargeFull: 3, // m/s: corriendo, con todo
  chargeWeak: 0.5, // fuerza del hombro (heaveK) al paso más lento que embiste
  chargeStrong: 2, // ... y corriendo
  landingDeg: 4, // por debajo de esto, rellano
  holdDamping: 3, // sosteniendo: cuánto frenan las manos el retroceso (1/s)
  anchorMaxDeg: 22, // por encima de esto ninguna piedrita la sostiene
  creepMinSpeed: 0.15, // la tendencia a bajar solo actúa si ya rueda (m/s)
  creep: 0.6, // tendencia a bajar sola cuando nadie la sostiene
  creepRoll: 1.6, // ... y a volcarse cuesta abajo (brazo de palanca, m)
  looseFriction: 0.5, // agarre cuando nadie la sostiene en pendiente
  escapeSpeed: 1.1, // m/s cuesta abajo a partir de la cual la piedra se escapa
  downhillDeg: 5, // grados de bajada desde los que, empujándola, se puede embalar ...
  downhillLose: 1.8, // ... y m/s a los que se va de las manos, rodando sola (soltar W la frena)
  braceForce: 14000, // N con los que el cuerpo, plantado, la frena si se viene

  // Cansancio. Lo que cansa es la fuerza, no el tiempo. Agotado no se puede
  // empujar, pero las manos siguen sosteniendo: la piedra no se suelta.
  fatigueEnabled: true,
  aerobic: 0.4, // fracción de la fuerza máxima que se aguanta sin cansarse
  fatigueSeconds: 75, // s empujando a fondo hasta agotarse
  recoverPushSeconds: 120, // s para recuperarse del todo empujando muy liviano
  recoverHoldSeconds: 45, // ... sosteniendo en pendiente
  recoverRestSeconds: 18, // ... con la piedra quieta en un rellano o calzada, o caminando
  exhaustedUntil: 0.6, // agotado, se vuelve a poder empujar por debajo de esto
  collapseInsist: 1, // s insistiendo en empujar agotado hasta caer de rodillas
  kneelUntil: 0.45, // de rodillas, se levanta recién por debajo de este cansancio
  kneelDrop: 0.55, // m que bajan los ojos (y los hombros) de rodillas
  fatigueWeakness: 0.4, // cansado, a ratos la fuerza cae hasta esto (× la máxima, agotado)
  fatigueTremor: 1, // cuánto tiemblan brazos y vista con el cansancio (×)
  // Llegar al límite (agotarse) deja secuelas un rato: se recupera más lento
  // que si se hubiera parado antes, las manos tiemblan, agarran peor y se
  // lastiman más.
  spentSeconds: 150, // s hasta que se pasa el haber llegado al límite
  spentRecover: 0.55, // recién agotado, recupera el cansancio esto más lento (×)
  tiredGrip: 0.4, // muy cansado, atajarla cuando viene cayendo: hasta esto menos de velocidad (×)
  tiredWound: 2, // muy cansado, las manos se lastiman esto más (+× herida)
  tiredBlur: 1, // la mirada se desenfoca, muy cansado (×; 0 = nunca)
  heartRest: 60, // latidos por minuto descansado
  heartMax: 170, // ... agotado

  // Las manos se gastan (wear.ts). Solo se ve: no cambia el empuje.
  lookAfter: 7, // s quieto, con la piedra quieta, hasta mirarse las palmas
  lookSeconds: 5, // cuánto se las mira (más si están lastimadas)
  lookCooldown: 120, // s antes de volver a mirárselas
  skinPale: 0.4, // 0 la piel del modelo, 1 sin color
  armDirtBase: 0.35, // tierra con la que ya arrancan los brazos (y el reverso de las manos)
  dirtBase: 0.3, // tierra con la que ya arranca (0..1)
  dirtSeconds: 600, // s con las manos apoyadas hasta quedar sucias del todo
  woundFrom: 0.45, // fracción de la fuerza máxima desde la que la piedra lastima
  woundAfterDirt: 0.5, // primero se ensucian: hasta esta tierra, la piedra todavía no lastima
  woundSeconds: 1500, // s empujando a fondo hasta tener las manos destrozadas
  regripScrape: 0.0008, // herida por cada vez que una mano se reacomoda
  catchScrape: 0.015, // herida por atajar la piedra (× lo rápido que venía)
  woundScar: 0.7, // lo que queda de la peor herida aunque se descanse
  healSeconds: 300, // s lejos de la piedra para cerrar una herida entera
  turnsToRuin: 260, // vueltas de la piedra bajo las manos hasta la cima (una subida limpia son ~250)
  turnScarMax: 0.85, // la marca que dejan todas esas vueltas (no cierra)
  turnScarCurve: 1.3, // > 1: las primeras vueltas marcan poco, las de arriba más
  turnWound: 0.004, // herida abierta por vuelta, a fuerza máxima (cierra hasta la marca)

  // Clima (world/weather.ts): la lluvia moja el suelo.
  weatherForce: -1, // panel: forzar lluvia 0..1 (-1 = según la zona)
  // El aire (render/haze.ts): niebla exponencial y por altura.
  hazeK: 1.5, // cuánto aire: a fog.far queda cerrado 1 − e^(−k) (3: 95 %)
  hazeLow: 0, // 1/m: la capa baja de polvo, al pie de la montaña
  hazeLowH: 80, // m: cada cuánto se afina por e al subir
  hazeSun: 0, // cuánto se aclara el aire hacia el sol (× su color)
  skinRelief: 0.45, // relieve de la piel: líneas, pliegues, tendones, venas (0 lisa; solo se dibuja)
  armHair: 1, // vello de los brazos (0..1, solo se dibuja)
  hazeMass: 0, // lo que se levanta sobre el llano termina en masa oscura, no en el color del cielo (0..1)
  hazeMassDark: 0.9, // cuánto más oscura que el aire queda esa masa
  sandstormFx: 0.65, // tormenta de arena: cuánto se mueve el aire en cortinas de polvo (0..1)
  sandstormClose: 0, // y cuánto más se cierra
  hazeSand: 1, // abajo, cuánto se tiñe el aire de ocre
  sandDiffuse: 1, // abajo, cuánto difumina el polvo la luz del sol (menos directa, más de todos lados)
  airNight: 1, // abajo, de noche (la llegada): cuánto del aire de arena hay (bruma)
  airDawn: 1, // abajo, al amanecer: el aire limpio (después el día levanta el polvo)
  sunSize: 8, // grados: el radio del sol que se ve en el polvo (enorme; el de verdad mide 0,27)
  sunGlare: 0, // cuánto encandila el sol a la vista (el resplandor)
  summitLight: 1, // el fulgor del cartel visto de lejos: cuánto brilla (0: no hay)
  glareDim: 0.3, // mirando al sol, cuánto baja la exposición (contraluz, siluetas)
  skyWhite: 0, // cuánto tira a blanco grisáceo el cielo velado (de día)
  skyClouds: 0, // las vetas de nubes del cielo (0: sin nubes; el mar de nubes de la mitad sigue)
  skyRoofFlow: 1, // cuánto se mueve el techo de nubes (viento y cómo se deshacen; 0: quieto)
  skyRoof: 1, // con el cielo tapado (lluvia, tormentas): cuánto relieve tiene el techo de nubes (0: liso)
  skyVeil: 1, // cuánto tapa el aire los detalles del cielo (salvo en la cima)
  wetSeconds: 40, // s de lluvia fuerte hasta el suelo empapado
  drySeconds: 240, // s sin lluvia hasta secarse del todo
  wetGrip: 0.3, // empapado, la piedra agarra el suelo esto menos (×)
  wetFooting: 0.15, // empapado, los pies agarran esto menos: menos fuerza (×)
  snowGrip: 0.3, // sobre nieve, la piedra agarra el suelo esto menos (×)
  snowFooting: 0.15, // sobre nieve, los pies agarran esto menos (×)
  footSlip: 0.06, // empapado, a fondo y en pendiente: probabilidad de que un paso resbale
  footSlipLoss: 0.8, // resbalando, el pie pierde esto de la fuerza (× , dura ~0,6 s)
  handSlip: 0.015, // empapada la piedra, empujando: resbalones de una mano por segundo (solo el gesto: no pierde fuerza)
  windRock: 1500, // N con que una ráfaga fuerte empuja la piedra de costado (arriba)
  windWalk: 0.8, // m/s que una ráfaga fuerte corre al cuerpo caminando
  heatAerobic: 0.35, // sol del desierto: lo que se aguanta sin cansarse baja esto (×)
  heatRecover: 0.3, // ... y se recupera esto más lento (×)
  breathVapor: 1, // el vaho en el frío, cuánto se ve (render/breathVapor.ts)
  rockfall: true, // desprendimientos en el desierto (world/rockfall.ts)

  // Cuerpo y cámara
  eyeHeight: 1.62,
  eyeHeightPushing: 1.45, // inclinado sobre la piedra (las manos apoyan más abajo, a la altura del pecho)
  contactGap: 0.5, // distancia del ojo a la superficie de la piedra
  contactGapSteep: 0.3, // ... en lo empinado: más pegado, el cuerpo debajo de las manos
  contactGapFromDeg: 18, // pendiente desde la que se empieza a pegar ...
  contactGapFullDeg: 32, // ... y desde la que ya está a contactGapSteep
  catchSpeed: 2.0, // m/s máximos a los que se puede atajar la piedra

  // Lejos de la piedra (player/leash.ts, audio/stoneBreath.ts)
  leashFree: 5, // m hasta los que no pasa nada
  leashFull: 80, // m: todo negro, menos ella
  leashRise: 2.4, // s, como mínimo, para que se apague (vuelve al doble)
  voidNear: 23, // m: en lo negro, a esta distancia de ella vuelve el mundo
  voidFar: 120, // m: en lo negro, de ella no se aleja más que esto
  stoneBreath: 1.25, // cuánto se la oye respirar (0 = no)
  stoneWhisper: 1, // muy lejos y de espaldas a ella, el susurro: cuánto se oye (0 = no)
  stoneHush: 0.97, // cuánto se apagan el viento y la lluvia
  stoneGlow: 4, // su brillo (×)
  stoneEmber: 0.12, // lo que le queda entre latido y latido (0..1), cerca
  stoneEmberFar: 0.11, // y de lejos, en lo negro: no se apaga nunca
  stoneFar: 2, // cuánto más brilla cuanto más lejos (0 = igual a cualquier distancia)
  stoneFloor: 0.04, // cuánto alumbra el piso al latir
  stepsFar: 320, // Hz: lo más agudo que queda de los pasos en lo negro
  stepsThud: 0.03, // y el golpe sordo de cada uno
  stepsHeart: 1, // en lo negro, los pasos son latidos: cuánto (0 = quedan los sordos)
  stoneDim: 1, // cuánta luz pierde el mundo (1: negro, y solo se la ve a ella)
  stoneGrey: 0.85, // cuánto color pierde (0..1)

  // Sin la piedra, en lo empinado (player/walk.ts).
  // A pie se llega a donde se llega con la piedra, ni más ni menos (Juan,
  // 2026-12-12): así se tantea el camino antes de arrastrarla. La piedra sube
  // empujada hasta ~44° (medido en la montaña del juego); más empinado ya es
  // piedra (terrainMesh.ts: la textura de pared entra a los 37°). Con 48 se
  // llegaba a pie adonde la piedra no; sin tope se caminaban paredes.
  walkMaxDeg: 44, // hasta acá se camina (subiendo, cada vez más lento)
  slideDeg: 43, // desde acá, sin agarre, se resbala ladera abajo
  slideFriction: 0.55, // roce al resbalar (mojado, menos)
  tumbleSpeed: 5.5, // m/s resbalando a partir de los que se cae rodando
  tumbleDeg: 48, // o cayendo por algo así de empinado
  // Escalar: clic = esa mano va a donde se mira (dentro de lo que alcanza el
  // brazo); W tira del cuerpo hacia las manos, S lo baja, A/D de costado.
  climbSpeed: 0.45, // m/s a lo largo de la ladera tirando con las dos manos (en promedio: va a envíones)
  climbDownSpeed: 0.5, // m/s bajando (cuesta menos)
  climbReachLow: 0.5, // m: lo más abajo que agarra una mano (a lo largo de la ladera, desde los pies)
  climbReachHigh: 1.55, // m: lo más arriba (brazo estirado sobre la cabeza; colgado, el cuerpo se estira hasta acá)
  climbHandSpeed: 1.6, // m/s de la mano yendo a su agarre
  climbEye: 1.2, // m de los pies a los ojos, a lo largo de la ladera
  climbEyeOff: 0.42, // m de los ojos a la ladera
  tumbleRadius: 0.55, // m: radio con el que rueda el cuerpo (más grande: gira más despacio)
  getUpSeconds: 2.4, // s para levantarse después de caer
  fallViolence: 1, // los golpes al caer: cuánto sacuden la vista y cuánta tierra levantan (×)

  walkSpeed: 1.4,
  runSpeed: 3.5,
  runFatigue: 1 / 150, // cansancio por segundo corriendo
  runStepLength: 1.2, // m por paso corriendo
  mouseSens: 0.0022,
  lookYawLimitDeg: 40,
  lookDownDeg: 20,
  lookUpDeg: 25,
  bobAmount: 1,
  stepLength: 0.32, // m por paso empujando (pasitos cortos)
  walkStepLength: 0.7, // m por paso caminando
};

export type Params = typeof P;
