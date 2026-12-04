// Las luces apagadas no se calculan. El destello del meteorito y la luz del
// cartel están siempre en la escena a intensidad 0 (agregarlas o sacarlas
// recompilaría todos los materiales), y la luz de la sombra del cuerpo es
// negra (solo está por su mapa de sombra, que usa la del sol: shadowBody.ts).
// Sin esto, cada píxel de cada material iluminado hace la cuenta entera de
// esas luces (y la sombra suave de la del cuerpo) para sumar cero.
//
// El if va sobre el color de la luz, que es igual para todos los píxeles:
// la GPU lo salta entero. Lo que se saltea sumaba exactamente cero, así que
// la imagen es la misma.

import * as THREE from 'three';
import { PERF_FLAGS } from '../debug/perfFlags.ts';

/** Envuelve el cuerpo del bucle de una clase de luz en `if (<color> != 0)`. */
function guard(chunk: string, header: string, assign: string, color: string): string | null {
  const start = chunk.indexOf(header);
  if (start < 0) return null;
  const at = chunk.indexOf(assign, start);
  const end = chunk.indexOf('#pragma unroll_loop_end', at);
  if (at < 0 || end < 0) return null;
  const close = chunk.lastIndexOf('}', end);
  if (close < at) return null;
  const after = at + assign.length;
  return chunk.slice(0, after) + `\n\t\tif ( ${color} != vec3( 0.0 ) ) {` + chunk.slice(after, close) + '\t}\n\t' + chunk.slice(close);
}

if (PERF_FLAGS.skipDarkLights && !THREE.ShaderChunk.lights_fragment_begin.includes('/*luces apagadas*/')) {
  let c: string | null = THREE.ShaderChunk.lights_fragment_begin;
  c = guard(c, '#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', 'pointLight = pointLights[ i ];', 'pointLight.color');
  if (c) c = guard(c, '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', 'directionalLight = directionalLights[ i ];', 'directionalLight.color');
  if (c) THREE.ShaderChunk.lights_fragment_begin = '/*luces apagadas*/\n' + c;
  else console.warn('darkLights: cambió lights_fragment_begin de three; las luces apagadas se calculan igual.');
}
