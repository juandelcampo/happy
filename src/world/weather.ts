// El clima, según la zona de la montaña (la altura) y una variación lenta en
// el tiempo. Abajo despejado; en la ladera pasan nubes sueltas (sus sombras
// corren por la montaña) y el viento levanta polvo; en los escalones llueve,
// cada vez más hasta la capa de nubes; adentro, llovizna; arriba despejado,
// frío y con viento, y nieva cerca de la cima.
//
// La lluvia moja el suelo de a poco y se seca despacio: mojado, la piedra
// agarra menos el suelo y los pies también (push.ts), y a veces resbala un
// pie o una mano. Arriba, las ráfagas empujan al cuerpo y a la piedra. Abajo,
// en el desierto, el sol cansa más. Sin dependencias de dibujo: la física y
// los jugadores simulados lo usan igual.

import { P } from '../config.ts';
import { clamp, smoothstep } from '../player/state.ts';
import { terrain } from './terrain.ts';

export interface WeatherState {
  cloud: number; // 0..1: cielo cubierto
  rain: number; // 0..1
  snow: number; // 0..1: nieve que cae (0,5: nevada; 1: tormenta)
  /** 0..1: tormenta de nieve (la salida, recién arriba de las nubes): viento de costado, blanco cerrado. */
  storm: number;
  wind: number; // 0..1
  /** Hacia dónde sopla (unitario, en x/z): gira despacio. */
  windX: number;
  windZ: number;
  /** 0..1: forma de las ráfagas ahora (el viento sube y baja; también se oye). */
  gustShape: number;
  /** 0..1: lo que empuja la ráfaga de este momento (solo con viento fuerte, arriba). */
  gust: number;
  /** 0..1: sol que pega (abajo, en el desierto, con el cielo despejado). */
  heat: number;
  /** 0..1: nubes sueltas que tapan el sol a ratos (la ladera; sombras que corren). */
  shade: number;
  /** 0..1: viento seco que levanta polvo (la ladera; viene en ráfagas). */
  dust: number;
  /** 0..1: el aire de arena de la base (ocre, caliente); se va apagando al subir por la ladera. */
  sand: number;
  /** 0..1: el cielo limpio, sin velo (solo llegando a la cima). */
  clear: number;
  /** 0..1: tormenta de arena (si el terreno la pide): ráfagas más largas y fuertes, más polvo, más cerrado. */
  sandstorm: number;
  wet: number; // 0..1: suelo mojado (acumulado)
  time: number; // s
  flash: number; // 0..1: luz del relámpago en este momento
  /** Truenos en camino: cuándo llegan (s de `time`) y a qué distancia cayeron (m). */
  thunders: { at: number; distance: number }[];
}

const W: WeatherState = { cloud: 0, rain: 0, snow: 0, storm: 0, wind: 0.15, windX: 1, windZ: 0, gustShape: 0.6, gust: 0, heat: 0, shade: 0, dust: 0, sand: 1, clear: 0, sandstorm: 0, wet: 0, time: 0, flash: 0, thunders: [] };

// Relámpagos: cuándo toca el próximo y su parpadeo (uno o dos destellos).
let nextStrike = 40;
let strikeAt = -1;
let doubleFlash = false;
let flashGain = 1; // más brillante cuanto más cerca

/** Cae un rayo ahora, a `distance` m (al azar si no se dice). */
export function strike(distance = 300 + Math.random() ** 1.6 * 2700): void {
  strikeAt = W.time;
  doubleFlash = Math.random() < 0.45;
  flashGain = clamp(1.15 - distance / 3000, 0.35, 1);
  // El trueno llega a la velocidad del sonido.
  W.thunders.push({ at: W.time + distance / 343, distance });
  W.thunders.sort((a, b) => a.at - b.at); // uno cercano puede llegar antes que uno lejano
}

export function weather(): WeatherState {
  return W;
}

/** Vuelve al clima de la base (al reiniciar). */
export function resetWeather(): void {
  Object.assign(W, { cloud: 0, rain: 0, snow: 0, storm: 0, wind: 0.15, windX: 1, windZ: 0, gustShape: 0.6, gust: 0, heat: 0, shade: 0, dust: 0, sand: 1, clear: 0, sandstorm: 0, wet: 0, time: 0, flash: 0, thunders: [] });
  nextStrike = 40;
  strikeAt = -1;
}

/**
 * El clima de un lugar, de una (al retomar o saltar): sin la transición de
 * segundos desde el anterior, el suelo mojado si llueve y sin un rayo de
 * entrada.
 */
export function settleWeather(h: number, x = NaN, z = NaN): void {
  resetWeather();
  updateWeather(h, 120, x, z);
  nextStrike = 30 + Math.random() * 40;
  strikeAt = -1;
  W.flash = 0;
  W.thunders.length = 0;
}

/**
 * Por cuadro. `h`: altura del jugador. Las alturas de referencia son las de
 * la capa de nubes del terreno; en la rampa (sin nubes), siempre despejado.
 */
/** `x`, `z`: dónde (para el clima que depende del lugar, no solo de la altura). */
export function updateWeather(h: number, dt: number, x = NaN, z = NaN): void {
  W.time += dt;
  const t = W.time;
  const c = terrain().clouds;
  let cloud = 0, rain = 0, snow = 0, storm = 0, wind = 0.15, heat = 0, shade = 0, dust = 0, sand = 0, clear = 0, sandstorm = 0;
  if (c) {
    const cb = c.bottom, ct = c.top;
    // Variación lenta: la lluvia no es igual cada vez (0,6..1).
    const vary = 0.8 + 0.2 * Math.sin(t / 53) * Math.sin(t / 31 + 1.3);
    // Cubierto recién al llegar a los escalones; antes, en la ladera, nubes sueltas.
    cloud = smoothstep(cb * 0.45, cb * 0.62, h) * (1 - smoothstep(ct - 5, ct + 15, h));
    shade = smoothstep(cb * 0.17, cb * 0.26, h) * (1 - smoothstep(cb * 0.5, cb * 0.62, h));
    // El polvo, en el medio de la ladera; más viento ahí (se oye), sin que empuje.
    dust = smoothstep(cb * 0.2, cb * 0.28, h) * (1 - smoothstep(cb * 0.48, cb * 0.58, h));
    rain = smoothstep(cb * 0.55, cb * 0.85, h) * (1 - 0.6 * smoothstep(cb + 5, cb + 25, h)) * (1 - smoothstep(ct - 25, ct, h)) * vary;
    // Al salir de las nubes, la tormenta: entra de a poco, cierra todo en la
    // salida y afloja llegando a los planos. Arriba queda nevando, de noche.
    storm = smoothstep(ct + 12, ct + 30, h) * (1 - smoothstep(ct + 44, ct + 60, h)) * (0.85 + 0.15 * Math.sin(t / 23));
    snow = Math.max(0.5 * smoothstep(ct + 30, ct + 75, h) * (0.7 + 0.3 * Math.sin(t / 41)), storm);
    wind = 0.15 + 0.3 * smoothstep(0, cb, h) + 0.2 * dust + 0.5 * smoothstep(ct - 10, ct + 40, h);
    // El desierto de la base (hasta ~1/5 de la altura de las nubes).
    heat = 1 - smoothstep(cb * 0.14, cb * 0.26, h);
    // El aire de arena: entero en el desierto y se apaga de a poco por toda
    // la ladera, antes de la lluvia (sin borde: se pasa de un aire al otro).
    sand = 1 - smoothstep(cb * 0.12, cb * 0.5, h);
    // Pasada la tormenta, el velo del cielo se levanta: arriba se ve todo.
    clear = smoothstep(ct + 55, ct + 85, h);
  }
  const tune = terrain().weatherTune;
  if (tune) {
    const m = { cloud, rain, snow, storm, wind, heat, shade, dust, sand, clear, sandstorm };
    tune(h, m, x, z);
    ({ cloud, rain, snow, storm, wind, heat, shade, dust, sand, clear, sandstorm } = m);
  }
  // Forzado desde el panel (para probar): -1 = automático.
  if (P.weatherForce >= 0) {
    rain = P.weatherForce;
    cloud = Math.max(cloud, P.weatherForce);
  }
  // El cielo cambia despacio: no de un paso al otro.
  const k = 1 - Math.exp(-dt / 6);
  W.cloud += (cloud - W.cloud) * k;
  W.rain += (rain - W.rain) * k;
  W.snow += (snow - W.snow) * k;
  W.storm += (storm - W.storm) * k;
  W.wind += (wind - W.wind) * k;
  W.heat += (heat * (1 - W.cloud) - W.heat) * k;
  W.shade += (shade - W.shade) * k;
  W.clear += (clear - W.clear) * k;
  W.sand += (sand * (1 - 0.7 * W.rain) - W.sand) * k;
  // Mojado, el polvo no se levanta.
  W.dust += (dust * (1 - W.wet) * (1 - W.rain) - W.dust) * k;
  W.sandstorm += (sandstorm - W.sandstorm) * k;
  // De dónde viene: gira despacio. Las ráfagas: la suma de dos ondas lentas
  // (de 2 a 1 cada 15-50 s); empujan solo los picos, y solo con viento fuerte.
  const ang = t * 0.02;
  W.windX = Math.cos(ang);
  W.windZ = Math.sin(ang);
  W.gustShape = 0.6 + 0.4 * Math.sin(t * 0.37) * Math.sin(t * 0.13 + 1);
  // En la tormenta de arena las ráfagas duran más.
  W.gust = smoothstep(0.55, 0.9, W.wind) * smoothstep(0.72 - 0.22 * W.sandstorm, 0.97 - 0.12 * W.sandstorm, W.gustShape);
  // Tormenta: con lluvia fuerte, un rayo cada uno o dos minutos.
  if (W.rain > 0.6) {
    nextStrike -= dt;
    if (nextStrike <= 0) {
      strike();
      nextStrike = 60 + Math.random() * 70;
    }
  }
  // El relámpago: un destello (a veces dos) que se apaga enseguida.
  const since = W.time - strikeAt;
  W.flash =
    strikeAt < 0 || since > 1
      ? 0
      : flashGain *
        (Math.exp(-since * 14) * (since < 0.06 ? since / 0.06 : 1) +
          (doubleFlash && since > 0.18 ? 0.8 * Math.exp(-(since - 0.18) * 10) : 0));

  // Truenos que nadie escuchó (sin audio todavía): se descartan.
  while (W.thunders.length && W.thunders[0].at < W.time - 5) W.thunders.shift();

  // El suelo se moja con la lluvia y se seca despacio cuando para.
  const dWet = W.rain > 0.05 ? W.rain / P.wetSeconds : -1 / P.drySeconds;
  W.wet = clamp(W.wet + dWet * dt, 0, 1);
}
