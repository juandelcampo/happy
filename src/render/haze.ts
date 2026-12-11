// El aire: la niebla de todos los materiales, exponencial y por altura, en
// vez de la lineal de three. Se cierra pareja con la distancia (los planos se
// separan: el frente nítido, el medio gris, el fondo casi borrado), pesa más
// abajo (una capa baja de polvo que llena el desierto de la base y que desde
// arriba se ve como un mar) y se aclara hacia el sol (el resplandor del aire
// cargado, sin disco).
//
// Sigue mandando la niebla de la escena (scene.fog, THREE.Fog): su color, y
// near/far, que ahora son dónde empieza y hasta dónde llega a cerrarse
// (casi entera) el aire de la altura del jugador. Todo lo que ya la movía
// (la hora, la nube, la lluvia, la tormenta) sigue igual. Lo nuevo va en
// `haze`, que comparten todos los materiales (un uniform struct: three copia
// por referencia los valores que son objetos sueltos).

import * as THREE from 'three';

/** Lo que lee el shader; se actualiza por cuadro con `updateHaze`. */
export const haze = {
  /** De la vista al mundo (la cámara): para saber la altura de cada punto. */
  viewInv: new THREE.Matrix4(),
  on: 1,
  /** m delante de la cámara sin aire (fog.near). */
  start: 20,
  /** 1/m: el aire de todos lados (sale de fog.near/far). */
  dens: 0.01,
  /** 1/m: la capa baja, a la altura `lowY` (crece hacia abajo, se afina hacia arriba). */
  low: 0,
  lowY: 0,
  /** m: cada cuánto se divide por e la capa baja al subir. */
  lowH: 22,
  /** Hacia dónde está el sol (unitario) y cuánto se aclara el aire hacia él. */
  sunDir: new THREE.Vector3(0, 1, 0),
  sunCol: new THREE.Color(0, 0, 0),
  sunPow: 6,
  /** El color del aire cerrado del todo: el del cielo en el horizonte. Lo lejano termina ahí, sin borde. */
  farCol: new THREE.Color(0.5, 0.5, 0.5),
  /** Lo que se levanta sobre el llano (la montaña) no termina en el color del
   * cielo sino en una masa más oscura: cuánto (0..1) y cuánto más oscura. */
  mass: 0,
  massDark: 0.45,
  /** Desde qué distancia (m) empieza a ser masa y a cuál ya lo es del todo. */
  massFrom: 150,
  massTo: 320,
  /** Tormenta de arena (0..1): el aire no es parejo, son cortinas de polvo
   * que el viento arrastra (ruido que se corre con `flow`). */
  storm: 0,
  flow: new THREE.Vector3(),
};

const GLSL_STRUCT = /* glsl */ `
struct HazeFog { mat4 viewInv; float on; float start; float dens; float low; float lowY; float lowH; vec3 sunDir; vec3 sunCol; float sunPow; vec3 farCol; float mass; float massDark; float massFrom; float massTo; float storm; vec3 flow; };
uniform HazeFog haze;
`;

const GLSL_NOISE = /* glsl */ `
float hzHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float hzNoise( vec3 x ) {
	vec3 i = floor( x ); vec3 f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( hzHash( i ), hzHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( hzHash( i + vec3( 0, 1, 0 ) ), hzHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
	            mix( mix( hzHash( i + vec3( 0, 0, 1 ) ), hzHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( hzHash( i + vec3( 0, 1, 1 ) ), hzHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
`;

let patched = false;

/** Parcha los pedazos de shader de la niebla y suma el uniform a los materiales de three. Antes del primer render. */
export function installHaze(): void {
  if (patched) return;
  patched = true;
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = C.fog_pars_vertex.replace(
    'varying float vFogDepth;',
    `varying float vFogDepth;\n#ifndef FOG_EXP2\nvarying vec3 vFogWorld;\n${GLSL_STRUCT}#endif`,
  );
  C.fog_vertex = C.fog_vertex.replace(
    'vFogDepth = - mvPosition.z;',
    'vFogDepth = - mvPosition.z;\n\t#ifndef FOG_EXP2\n\tvFogWorld = ( haze.viewInv * mvPosition ).xyz;\n\t#endif',
  );
  C.fog_pars_fragment = C.fog_pars_fragment.replace(
    'uniform float fogFar;',
    `uniform float fogFar;\n\t\tvarying vec3 vFogWorld;\n${GLSL_STRUCT}${GLSL_NOISE}`,
  );
  if (!C.fog_fragment.includes('smoothstep( fogNear, fogFar, vFogDepth )')) {
    console.warn('haze: cambió fog_fragment de three; queda la niebla lineal.');
    return;
  }
  C.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	vec3 fogTint = fogColor;
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor;
		if ( haze.on > 0.5 ) {
			vec3 ray = vFogWorld - cameraPosition;
			float dist = max( length( ray ), 1e-3 );
			vec3 dir = ray / dist;
			// Desde donde empieza el aire hasta el punto: la densidad cae con
			// la altura (exponencial); su integral a lo largo del rayo es exacta.
			float s0 = min( haze.start, dist );
			float d = dist - s0;
			float y0 = cameraPosition.y + dir.y * s0;
			float x = dir.y * d / haze.lowH;
			float lin = abs( x ) < 1e-3 ? 1.0 - 0.5 * x : ( 1.0 - exp( - x ) ) / x;
			float lowAt = haze.low * exp( clamp( ( haze.lowY - y0 ) / haze.lowH, -40.0, 4.0 ) );
			float tau = d * ( haze.dens + lowAt * lin );
			// Tormenta de arena: el aire viene en cortinas que el viento
			// arrastra; lo que hay detrás aparece y desaparece. Se mira el
			// polvo en el punto y a mitad de camino (dos escalas, a distinta
			// velocidad); de cerca, parejo (que no titile sobre el suelo).
			float sn = 0.5;
			if ( haze.storm > 0.001 ) {
				vec3 pm = cameraPosition + ray * 0.5;
				float n1 = hzNoise( vFogWorld * vec3( 0.011, 0.02, 0.011 ) + haze.flow ) * 0.6 + hzNoise( vFogWorld * vec3( 0.035, 0.06, 0.035 ) + haze.flow * 2.3 ) * 0.4;
				// Una corre a la otra: las cortinas se enroscan, no son manchas.
				float n2 = hzNoise( pm * vec3( 0.02, 0.04, 0.02 ) + haze.flow * 1.4 + 7.0 + vec3( 1.6, 0.9, -1.6 ) * ( n1 - 0.5 ) );
				sn = 0.5 * n1 + 0.5 * n2;
				tau *= mix( 1.0, 0.2 + 2.0 * sn * sn * 1.6, haze.storm * smoothstep( 6.0, 40.0, dist ) );
			}
			fogFactor = 1.0 - exp( - tau );
			// Cuanto más cerrado, más del color del cielo: donde termina el
			// terreno no queda un borde contra él. Salvo lo que se levanta
			// sobre el llano: la montaña queda como una masa oscura entre el
			// aire (el llano lejano sí se funde con el cielo).
			// Solo lo lejano: lo de cerca (las columnas, las paredes del
			// camino) se sigue perdiendo en la arena y la bruma.
			float m = min( 1.0, haze.mass * smoothstep( haze.lowY + 6.0, haze.lowY + 45.0, vFogWorld.y ) * smoothstep( haze.massFrom, haze.massTo, dist ) );
			fogTint = mix( fogColor, haze.farCol, smoothstep( 0.5, 1.0, fogFactor ) * ( 1.0 - m ) );
			fogTint *= 1.0 - haze.massDark * m * smoothstep( 0.2, 1.0, fogFactor );
			fogFactor = min( fogFactor, 1.0 - 0.06 * m );
			fogTint += haze.sunCol * ( 1.0 - 0.95 * m ) * pow( max( dot( dir, haze.sunDir ), 0.0 ), haze.sunPow );
			// Las cortinas más espesas, más oscuras; los claros, apenas más luminosos.
			fogTint *= 1.0 + haze.storm * 0.35 * ( 0.5 - sn );
		} else {
			fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		}
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );
#endif
`;
  // Los materiales de three copian sus uniforms de ShaderLib al compilar.
  for (const lib of Object.values(THREE.ShaderLib) as { uniforms: Record<string, THREE.IUniform> }[]) {
    if (lib.uniforms && 'fogColor' in lib.uniforms) lib.uniforms.haze = { value: haze };
  }
}

/** Cuánto aire por metro para que, pasando `near`, a `far` quede ~95 % cerrado (con `k` = 3). */
export function hazeDensity(near: number, far: number, k: number): number {
  return k / Math.max(1, far - near);
}

/** Por cuadro, antes de dibujar: la cámara. */
export function updateHazeCamera(cam: THREE.Camera): void {
  cam.updateMatrixWorld();
  haze.viewInv.copy(cam.matrixWorld);
}

installHaze();
