// La sombra del personaje. El cuerpo no se ve (solo los brazos, en primera
// persona), pero proyecta sombra: un maniquí con esqueleto y animaciones
// capturadas (Universal Animation Library de Quaternius, CC0), invisible.
//
// La animación pone el movimiento; el juego corrige encima lo que ella no
// sabe:
// - Qué animación y a qué velocidad: quieto, caminar, trotar, correr o
//   empujar, mezcladas según el estado y la velocidad real.
// - Empujando, los brazos van a donde la física tiene agarradas las manos
//   (cinemática inversa, conservando el codo de la animación).
// - Los pies pisan el terreno real: en pendiente la pierna se dobla en vez
//   de flotar o meterse en el suelo.
//
// El modelo lo prepara tools/character-model.mjs.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { P } from '../config.ts';
import { heightAt, terrainOrNull } from '../world/terrain.ts';
import type { PlayerState } from './state.ts';

// No escribe color ni profundidad: invisible en la imagen, pero el pase de
// sombras lo dibuja igual.
const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

// Sombra propia, nítida. En el mapa del sol (80 m en 2048 puntos, ~4 cm cada
// uno) brazos y piernas salían escalonados y temblando. El cuerpo va en su
// propia capa, fuera de ese mapa, y lo dibuja una segunda luz del sol (sin
// luz: color negro) con un mapa chico que lo sigue, de ~3 mm por punto. Los
// materiales oscurecen el sol con la más oscura de las dos sombras: la del
// cuerpo se suma a la del mundo con la misma intensidad, sin oscurecer doble.
// La luz se agrega a la escena después del sol: es la segunda sombra
// direccional (índice 1) y el sol la primera (índice 0).
//
// Como la de verdad, es filosa donde el cuerpo toca lo que la recibe y se
// ablanda con la distancia: el borde se abre según cuánto viaja la luz desde
// lo que la tapa. Lo que la tapa se supone sobre el eje del cuerpo: su altura
// sale de dónde cae en el mapa (h·cos e sobre los pies) y su profundidad de
// esa altura; la del que recibe, del mapa. Así vale para el suelo lejos de
// los pies y para la piedra pegada al pecho.
export const BODY_LAYER = 5;
/** Encuadre del mapa (m, en el plano de la luz), con los pies en el origen. */
// Entra también la piedra cuando está cerca (ver rockInFrame): ~6 m de lado,
// ~3 mm por punto.
const BODY_FRAME = { half: 3.0, below: 2.4, above: 3.4 };
const BODY_SHADOW_MAP = 2048;
const BODY_LIGHT_DIST = 12; // m: la luz, de los pies hacia el sol
const BODY_NEAR = 0.5;
const BODY_FAR = BODY_LIGHT_DIST + 30; // el suelo que recibe puede estar lejos detrás del cuerpo
/** Cuánto se abre el borde (radio, m) por metro entre el cuerpo y el suelo. */
const PENUMBRA = 0.006;
/** Radio del borde junto a lo que toca (en puntos del mapa). */
const EDGE_TEXELS = 1.2;
{
  const span = [2 * BODY_FRAME.half, BODY_FRAME.below + BODY_FRAME.above];
  const feet = [0.5, BODY_FRAME.below / span[1]];
  const near = BODY_NEAR, far = BODY_FAR;
  const f = (n: number) => n.toFixed(5);
  const pars = `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 1
	// La sombra del cuerpo (shadowBody.ts). tanE: tangente de la altura del sol
	// (viene en el lugar del radio, que acá es fijo).
	float bodyShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float tanE, vec4 shadowCoord ) {
		shadowCoord.xyz /= shadowCoord.w;
		shadowCoord.z += shadowBias;
		if ( shadowCoord.x < 0.0 || shadowCoord.x > 1.0 || shadowCoord.y < 0.0 || shadowCoord.y > 1.0 || shadowCoord.z > 1.0 ) return 1.0;
		const vec2 span = vec2( ${f(span[0])}, ${f(span[1])} );
		float up = max( 0.0, ( shadowCoord.y - ${f(feet[1])} ) * span.y ); // h·cos e
		float depth = shadowCoord.z * ${f(far - near)} + ${f(near - BODY_LIGHT_DIST)}; // del que recibe, desde los pies
		float far = max( 0.0, depth + up * tanE ); // m de luz entre el cuerpo y el que recibe
		vec2 radius = ${f(EDGE_TEXELS)} / shadowMapSize + ${f(PENUMBRA)} * far / span;
		float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
		float s = 0.0;
		for ( int k = 0; k < 12; k ++ ) s += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( k, 12, phi ) * radius, shadowCoord.z ) );
		return mix( 1.0, s / 12.0, shadowIntensity );
	}
#endif
`;
  const line =
    'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (THREE.ShaderChunk.shadowmap_pars_fragment.includes('bodyShadow(')) {
    // ya parchado (recarga del módulo)
  } else if (chunk.includes(line)) {
    THREE.ShaderChunk.shadowmap_pars_fragment += pars;
    const both = line.replace(
      '? getShadow(',
      '? min( bodyShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] ), getShadow(',
    ).replace(' : 1.0;', ' ) : 1.0;');
    THREE.ShaderChunk.lights_fragment_begin = chunk.replace(
      line,
      `#if ( UNROLLED_LOOP_INDEX == 0 ) && ( NUM_DIR_LIGHT_SHADOWS > 1 ) && defined( SHADOWMAP_TYPE_PCF )\n\t\t${both}\n\t\t#else\n\t\t${line}\n\t\t#endif`,
    );
  } else console.warn('shadowBody: cambió lights_fragment_begin de three; la sombra del cuerpo no se combina con la del sol.');
}

/** Altura del personaje (m); el modelo mide 1,83. */
const HEIGHT = 1.78;
const SCALE = HEIGHT / 1.83;
/**
 * Corriendo, cuánto de sprint y cuánto de trote según la velocidad (m/s):
 * descansado se corre a 3,5 (casi todo sprint); cansado, más lento, trota.
 */
const SPRINT_FROM = 2.9, SPRINT_TO = 3.8;
/** Caminar, trotar y correr: su paso lo marca el del juego (stepPhase). */
const GAITS = ['walk', 'jog', 'sprint'] as const;
/**
 * Caminando de costado o en diagonal, el cuerpo gira hacia donde va hasta
 * este ángulo (rad, ~70°) y la cabeza sigue mirando adonde mira la cámara.
 * Hacia atrás (más de BACK_FROM del frente) camina de espaldas: la
 * caminata al revés.
 */
const TURN_MAX = 1.22, BACK_FROM = 1.75;
/**
 * Corriendo, cuánto de caminata se mezcla (0..1): las de la librería son
 * exageradas (la cadera rebota 23 cm, los brazos bombean a la altura del
 * pecho); con algo de caminata, al mismo paso, se calman.
 */
const RUN_CALM = 0.35;
/** Al arrancar a correr, cuánto de caminata (un trote suave): baja a RUN_CALM con la velocidad. */
const RUN_CALM_START = 0.75;
/** Cuánto tarda en ir entrando la carrera (1/s), y en irse si algo frena. */
const RUN_IN = 1.5, RUN_OUT = 6;
/**
 * La carrera sacada (el braceo entero y el sprint) llega recién después de
 * correr un rato sin parar (s): antes, los brazos van a RUN_ARM_CALM del
 * vaivén. Parando, se vacía enseguida.
 */
const RUN_FULL_FROM = 3.5, RUN_FULL_AT = 5, RUN_ARM_CALM = 0.35;
/**
 * Suavizado de la pose (1/s): cada hueso sigue a la animación con ~1/30 s
 * de atraso. Las animaciones vienen a 30 cuadros por segundo, en línea
 * recta de uno a otro, y la carrera cambia de golpe la velocidad del pie:
 * en la sombra nítida se veía a saltitos, como stop motion.
 */
const POSE_SMOOTH = 30;
/**
 * Inclinación del torso hacia adelante (rad, de la cadera al cuello): la de
 * caminar en llano, ~12°. Corriendo el sprint se tira ~40° y el trote ~26°:
 * se endereza a esta, más un poco al correr y lo que pida la pendiente.
 */
const UPRIGHT = 0.21, RUN_LEAN = 0.09;
/** En cuántos cuadros se lee la caminata propia del cuerpo. */
const OWN_FRAMES = 60;
/** Corriendo, la espalda y los hombros también son los del cuerpo (los del maniquí, jorobados y encogidos), en esta medida. */
// Las manos y los dedos también: los del maniquí, corriendo, son puños de
// muestrario; los del cuerpo cuelgan sueltos.
const OWN_TORSO = /^(spine|clavicle|neck|hand|thumb|index|middle|ring|pinky)/, OWN_TORSO_RUN = 1;
/** Inclinación de la espalda corriendo en llano (rad), sin lo que suman la carrera y la pendiente: volcado, a la desesperada. */
const OWN_RUN_LEAN = 0.52;
/**
 * Trotando (antes de la carrera sacada, ver RUN_FULL_FROM): la espalda más
 * derecha (rad) y los codos más cerrados (rad de doblez; en la sacada,
 * RUN_ARM.elbow): brazos cortos, de quien trota.
 */
const OWN_TROT_LEAN = 0.26, TROT_ELBOW = 1.45;
/**
 * Corriendo, los brazos (en vez de los del maniquí, puños quietos a la altura
 * del pecho): hacia adelante y hacia atrás (rad desde colgar), abiertos del
 * cuerpo, y el codo (rad de doblez) más cerrado adelante que atrás.
 * `cross`: adelante, la mano va hacia el medio del cuerpo (rad) y el codo
 * queda afuera; derechos, los brazos iban como rieles.
 */
const RUN_ARM = { fwd: 0.6, back: 1.6, out: 0.14, flail: 0.1, elbow: 1.02, elbowSwing: 0.87, cross: 0.55 };
/** Cuánto cambia cada vuelta (0..1): el largo del vaivén, el codo, lo abierto y el torso que se ladea, cada brazo a su aire. */
const RUN_RAGGED = 0.18;
/** Corriendo, la cadera se mete (rad): la del maniquí va volcada y, con la espalda enderezada encima, sacaba cola. */
const RUN_TUCK = 0.3;
/** En pendiente: subiendo, adelante (por radián de pendiente, y tope); bajando, atrás. */
/** La cabeza: un poco hacia abajo en reposo (rad) y cuánto de lo que baja o sube la vista. */
const HEAD_REST = -0.06, HEAD_PITCH = 0.6;
/** Reteniendo la piedra en bajada: el torso hacia atrás (rad; gira desde la cintura, queda en ~la mitad). */
const HOLD_LEAN = -0.34;
const UPHILL_LEAN = 0.45, UPHILL_MAX = 0.26, DOWNHILL_LEAN = 0.3, DOWNHILL_MAX = 0.12;
type Gait = (typeof GAITS)[number];
/** Altura del tobillo sobre el suelo en las animaciones (m, ya escalada). */
const ANKLE = 0.1 * SCALE;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _e = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _o = new THREE.Vector3();
const _dn = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _q4 = new THREE.Quaternion();
const _qw = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const _w = new THREE.Vector3();
const _m1 = new THREE.Vector3();
const _m2 = new THREE.Vector3();
const _m3 = new THREE.Vector3();
const _m4 = new THREE.Vector3();

const _s = new THREE.Vector3();
const _pp = new THREE.Vector3();

/** Gira un hueso en espacio del mundo. (Sus matrices y las de sus padres tienen que estar al día.) */
function rotateWorld(bone: THREE.Object3D, delta: THREE.Quaternion): void {
  bone.matrixWorld.decompose(_pp, _qw, _s);
  bone.parent!.matrixWorld.decompose(_pp, _qp, _s);
  _qp.invert();
  bone.quaternion.copy(_qp.multiply(_q.copy(delta).multiply(_qw)));
  bone.updateMatrixWorld(true);
}

/** Gira el hueso para que la dirección `from` pase a ser `to` (mundo). */
function aim(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
  if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
  rotateWorld(bone, new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize()));
}

/** Como aim, pero solo `w` (0..1) del giro. */
function aimToward(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, w: number): void {
  if (w <= 0.001 || from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
  _q.setFromUnitVectors(_t.copy(from).normalize(), _e.copy(to).normalize());
  rotateWorld(bone, new THREE.Quaternion().slerp(_q, w));
}

/**
 * Cinemática inversa de dos huesos (brazo o pierna): lleva la punta `end`
 * hacia `target` conservando hacia dónde se dobla la articulación en la pose
 * actual (la de la animación). `w` mezcla con la pose original. `soft`: en qué
 * parte final del largo (0..1) se frena al estirarse: derecha de golpe, la
 * rodilla pegaba un latigazo.
 */
function reach(root: THREE.Object3D, joint: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, w: number, stretch = 1, soft = 0): void {
  if (w <= 0.001) return;
  // (Las matrices ya están al día: quien llama las actualiza, y aim también.)
  _a.setFromMatrixPosition(root.matrixWorld);
  _b.setFromMatrixPosition(joint.matrixWorld);
  _c.setFromMatrixPosition(end.matrixWorld);
  let l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c);
  // Si no llega, el brazo se alarga (hasta `stretch` veces) corriendo la
  // articulación y la punta a lo largo de sus huesos: la mano que se ve puede
  // estar más lejos del hombro del maniquí de lo que mide su brazo, y la
  // sombra del brazo quedaba corta, separada de la de la mano.
  if (stretch > 1) {
    const want = _t.lerpVectors(_c, target, w).distanceTo(_a) / ((l1 + l2) * 0.999);
    if (want > 1) {
      const k = Math.min(want, stretch);
      joint.position.multiplyScalar(k);
      end.position.multiplyScalar(k);
      root.updateMatrixWorld(true);
      _b.setFromMatrixPosition(joint.matrixWorld);
      _c.setFromMatrixPosition(end.matrixWorld);
      l1 = _a.distanceTo(_b);
      l2 = _b.distanceTo(_c);
    }
  }
  // Hacia dónde se dobla ahora: la articulación respecto de la línea raíz–punta.
  _u.subVectors(_c, _a).normalize();
  const pole = new THREE.Vector3().subVectors(_b, _a);
  pole.addScaledVector(_u, -pole.dot(_u));
  if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1);
  // Objetivo, mezclado con la pose de la animación.
  _t.lerpVectors(_c, target, w);
  _u.subVectors(_t, _a);
  let far = _u.length();
  const ds = (l1 + l2) * 0.999 * soft, da = (l1 + l2) * 0.999 - ds;
  if (ds > 0 && far > da) far = da + ds * (1 - Math.exp(-(far - da) / ds));
  const d = THREE.MathUtils.clamp(far, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
  _u.normalize();
  pole.addScaledVector(_u, -pole.dot(_u)).normalize();
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  _e.copy(_a).addScaledVector(_u, l1 * cosA).addScaledVector(pole, l1 * Math.sqrt(1 - cosA * cosA));
  aim(root, _b.clone().sub(_a), _e.clone().sub(_a));
  _b.setFromMatrixPosition(joint.matrixWorld);
  _c.setFromMatrixPosition(end.matrixWorld);
  aim(joint, _c.clone().sub(_b), _v.copy(_a).addScaledVector(_u, d).sub(_b));
}

/**
 * La silueta del Sísifo de Stuck sobre el maniquí: desnudo, enjuto, de
 * proporciones naturales, con pelo y barba desprolijos, desgarbado y
 * cansado. Lo que más cambia la
 * sombra es la cabeza (el maniquí es calvo y liso); en el cuerpo, volúmenes
 * apenas más anchos que la malla para que hombros, espalda y
 * pantorrillas no sean tubos. Son elipsoides pegados a los huesos que solo
 * hacen sombra. Coordenadas del hueso, en metros del modelo (antes de
 * SCALE): Y a lo largo del hueso; en la cabeza y el tronco Y arriba, Z
 * adelante, X a la izquierda del personaje; en las piernas Y hacia abajo y Z
 * hacia atrás.
 */
const VOLUMES: [bone: string, pos: [number, number, number], radii: [number, number, number], tilt?: number][] = [
  // (Cuello y hombros: ver NECK_SHOULDERS.)
  ['calf_l', [0, 0.12, 0.025], [0.045, 0.1, 0.05]], // gemelos
  ['calf_r', [0, 0.12, 0.025], [0.045, 0.1, 0.05]],
];

/**
 * Cuello y hombros, para que del cuello a los brazos baje una sola curva,
 * como en una persona (el maniquí tiene cuello de tubo, trapecios cortos y
 * hombreras con esquina). En coordenadas del modelo en reposo (en T, metros
 * antes de SCALE, X a la izquierda del personaje, Z adelante); `tilt` gira
 * sobre Z (rad). Lo del lado izquierdo se espeja al derecho. Cada pieza va
 * con el hueso que la mueve: el trapecio en dos, una con el tronco y otra
 * con la clavícula, que sube al levantar los brazos (empujando).
 */
const NECK_SHOULDERS: [bone: string, pos: [number, number, number], radii: [number, number, number], tilt: number][] = [
  ['neck_01', [0, 1.53, -0.025], [0.06, 0.075, 0.058], 0], // cuello, más ancho abajo
  ['spine_03', [0.065, 1.53, -0.04], [0.095, 0.042, 0.06], -0.6], // trapecio: sube por el cuello...
  ['clavicle_l', [0.15, 1.475, -0.045], [0.08, 0.04, 0.06], -0.32], // ...y baja hasta el hombro
  ['upperarm_l', [0.215, 1.44, -0.05], [0.062, 0.06, 0.062], 0], // deltoide: redondo, sin esquina
];

/**
 * Grosor de cada hueso respecto del maniquí (que tiene proporciones de
 * caricatura: antebrazos y pantorrillas de tubo). Se afina la malla hacia el
 * eje del hueso, no el hueso: sin deformar lo que cuelga de él, y con
 * transiciones suaves en codos y rodillas (los vértices compartidos se
 * mezclan según su peso).
 */
const SLIM: Record<string, number> = {
  upperarm_l: 0.88, upperarm_r: 0.88,
  lowerarm_l: 0.78, lowerarm_r: 0.78,
  thigh_l: 0.93, thigh_r: 0.93,
  calf_l: 0.88, calf_r: 0.88,
};

/** Altura (m del modelo) de la zona de los glúteos, la línea de la espalda (z) y cuánto se conserva de lo que sale de ella. */
const GLUTES = { y0: 0.8, y1: 1.06, fade: 0.06, back: -0.088, keep: 0.25 };

function slimMesh(mesh: THREE.SkinnedMesh): void {
  const g = mesh.geometry;
  const pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const bones = mesh.skeleton.bones, inv = mesh.skeleton.boneInverses;
  const toBone = inv.map((m) => m.clone().multiply(mesh.bindMatrix));
  const fromBone = toBone.map((m) => m.clone().invert());
  const v = new THREE.Vector3(), b = new THREE.Vector3(), acc = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    acc.set(0, 0, 0);
    let moved = false;
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w <= 0) continue;
      const j = si.getComponent(i, k);
      const s = SLIM[bones[j].name] ?? 1;
      if (s !== 1) moved = true;
      b.copy(v).applyMatrix4(toBone[j]);
      b.x *= s;
      b.z *= s;
      acc.addScaledVector(b.applyMatrix4(fromBone[j]), w);
    }
    if (moved) pos.setXYZ(i, acc.x, acc.y, acc.z);
    else acc.copy(v);
    // Glúteos casi planos: el maniquí tiene cola de caricatura, que de perfil
    // salía ~3,5 cm de la línea de la espalda. Lo que sobresale detrás de esa
    // línea se aplasta hacia ella (en reposo, coordenadas del modelo).
    const band = THREE.MathUtils.smoothstep(acc.y, GLUTES.y0, GLUTES.y0 + GLUTES.fade) * (1 - THREE.MathUtils.smoothstep(acc.y, GLUTES.y1 - GLUTES.fade, GLUTES.y1));
    if (band > 0 && acc.z < GLUTES.back) {
      pos.setXYZ(i, acc.x, acc.y, acc.z + (GLUTES.back - acc.z) * (1 - GLUTES.keep) * band);
    }
  }
  pos.needsUpdate = true;
}


function addSilhouette(bones: Record<string, THREE.Bone>): void {
  const ball = new THREE.SphereGeometry(1, 14, 10);
  const add = (bone: string, p: number[], r: number[], tilt = 0) => {
    const m = new THREE.Mesh(ball, ghost);
    m.position.set(p[0], p[1], p[2]);
    m.rotation.z = tilt;
    m.scale.set(r[0], r[1], r[2]);
    m.castShadow = true;
    m.receiveShadow = false;
    m.frustumCulled = false;
    m.layers.set(BODY_LAYER);
    bones[bone].add(m);
  };
  for (const [bone, p, r, tilt] of VOLUMES) add(bone, p, r, tilt);
  {
    let model: THREE.Object3D = bones.pelvis;
    while (model.parent) model = model.parent;
    model.updateWorldMatrix(false, true);
    const zq = new THREE.Quaternion();
    for (const [name, p, r, tilt] of NECK_SHOULDERS) {
      for (const side of name.endsWith('_l') || p[0] !== 0 ? [1, -1] : [1]) {
        const bone = bones[side < 0 ? name.replace(/_l$/, '_r') : name];
        const m = new THREE.Mesh(ball, ghost);
        m.position.copy(bone.worldToLocal(new THREE.Vector3(p[0] * side, p[1], p[2]).applyMatrix4(model.matrixWorld)));
        zq.setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt * side);
        m.quaternion.copy(bone.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(model.getWorldQuaternion(new THREE.Quaternion())).multiply(zq));
        m.scale.set(r[0], r[1], r[2]);
        m.castShadow = true;
        m.receiveShadow = false;
        m.frustumCulled = false;
        m.layers.set(BODY_LAYER);
        bone.add(m);
      }
    }
  }
  const rnd = (i: number) => {
    const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const up = new THREE.Vector3(0, 1, 0);
  const tuft = (bone: string, p: THREE.Vector3, dir: THREE.Vector3, k: number, len: number) => {
    const m = new THREE.Mesh(ball, ghost);
    m.position.copy(p);
    m.quaternion.setFromUnitVectors(up, dir);
    m.scale.set(k, k * len, k);
    m.castShadow = true;
    m.receiveShadow = false;
    m.frustumCulled = false;
    m.layers.set(BODY_LAYER);
    bones[bone].add(m);
  };
  // Pelado (Juan, 2026-12-07: el pelo, de bolas o de hebras, parecía
  // peluca). Solo la barba: mechones de hebras finas colgando, en una sola
  // malla pegada a la cabeza. Desorden fijo (igual cada partida).
  {
    const strand = new THREE.SphereGeometry(1, 6, 5);
    const parts: THREE.BufferGeometry[] = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    const put = (center: THREE.Vector3, dir: THREE.Vector3, r: number, half: number, geo = strand) => {
      q.setFromUnitVectors(up, dir);
      m4.compose(center, q, sc.set(r, half, r));
      parts.push(geo.clone().applyMatrix4(m4));
    };
    let seed = 0;
    // Barba: mechones por la mandíbula y el mentón, colgando, desparejos.
    const beard: [number, number, number][] = [
      [0, 0.0, 0.08], [0, -0.02, 0.072], [0.03, 0.005, 0.075], [-0.03, 0.005, 0.075],
      [0.055, 0.03, 0.055], [-0.055, 0.03, 0.055], [0.075, 0.065, 0.03], [-0.075, 0.065, 0.03],
      [0.015, -0.035, 0.062], [-0.02, -0.03, 0.064], [0.045, 0.0, 0.065], [-0.045, 0.0, 0.065],
    ];
    put(new THREE.Vector3(0, 0.015, 0.06), new THREE.Vector3(0, 1, 0.2).normalize(), 0.06, 0.045, new THREE.SphereGeometry(1, 12, 8));
    beard.forEach(([x, y, z], i) => {
      const root = new THREE.Vector3(x, y, z);
      for (let j = 0; j < 3; j++) {
        seed++;
        const d = new THREE.Vector3(x * 1.5 + (rnd(seed + 201) - 0.5) * 0.5, -1, 0.35 + rnd(i + 50) * 0.4 + (rnd(seed + 203) - 0.5) * 0.3).normalize();
        const l = 0.04 + 0.05 * rnd(seed + 207);
        put(root.clone().addScaledVector(d, l * 0.5), d, 0.007 + 0.006 * rnd(seed + 211), l * 0.5);
      }
    });
    const hair = new THREE.Mesh(mergeGeometries(parts), ghost);
    hair.name = 'barba';
    hair.castShadow = true;
    hair.receiveShadow = false;
    hair.frustumCulled = false;
    hair.layers.set(BODY_LAYER);
    bones.Head.add(hair);
  }
  // Desnudo, como en el cuadro: el sexo, que se lee de perfil. Ubicado en
  // coordenadas del modelo en reposo (pies en 0, mira a +Z) y pasado a la
  // pelvis.
  const pelvis = bones.pelvis;
  pelvis.updateWorldMatrix(true, false);
  const pq = pelvis.getWorldQuaternion(new THREE.Quaternion()).invert();
  let model: THREE.Object3D = pelvis;
  while (model.parent) model = model.parent;
  const at = (p: [number, number, number], dir: [number, number, number], r: number, len: number) => {
    const local = pelvis.worldToLocal(new THREE.Vector3(...p).applyMatrix4(model.matrixWorld));
    tuft('pelvis', local, new THREE.Vector3(...dir).normalize().applyQuaternion(pq), r, len);
  };
  at([0, 0.835, 0.07], [0, -1, 0.15], 0.032, 0.9);
  at([0, 0.815, 0.092], [0, -1, 0.3], 0.02, 2.3);
}

/**
 * La misma animación cíclica, sin quiebres: las de correr traen una clave
 * cada 1/30 s, en línea recta de una a otra, y a ese ritmo la sombra iba a
 * saltitos. Cada curva se relee en LOOP_FRAMES cuadros, promediada con los
 * de alrededor (dando la vuelta: el final sigue en el principio).
 */
const LOOP_FRAMES = 96, LOOP_SIGMA = 2.6;
function smoothLoop(clip: THREE.AnimationClip): THREE.AnimationClip {
  const N = LOOP_FRAMES, R = Math.ceil(LOOP_SIGMA * 3), dur = clip.duration;
  const tracks = clip.tracks.map((track) => {
    const size = track.getValueSize();
    const quat = track instanceof THREE.QuaternionKeyframeTrack;
    const read = (track as unknown as { createInterpolant(b?: unknown): THREE.Interpolant }).createInterpolant();
    const raw = Array.from({ length: N }, (_, f) => Array.from(read.evaluate((f / N) * dur) as ArrayLike<number>).slice(0, size));
    const times = new Float32Array(N + 1), values = new Float32Array((N + 1) * size);
    for (let f = 0; f <= N; f++) {
      times[f] = (f / N) * dur;
      const at = raw[f % N], sum = new Array<number>(size).fill(0);
      let all = 0;
      for (let k = -R; k <= R; k++) {
        const v = raw[(f + k + 2 * N) % N];
        const g = Math.exp((-k * k) / (2 * LOOP_SIGMA * LOOP_SIGMA));
        const sign = quat && v.reduce((a, x, j) => a + x * at[j], 0) < 0 ? -1 : 1;
        for (let j = 0; j < size; j++) sum[j] += g * sign * v[j];
        all += g;
      }
      const len = quat ? Math.hypot(...sum) : all;
      for (let j = 0; j < size; j++) values[f * size + j] = sum[j] / len;
    }
    return quat ? new THREE.QuaternionKeyframeTrack(track.name, times as never, values as never) : new THREE.VectorKeyframeTrack(track.name, times as never, values as never);
  });
  return new THREE.AnimationClip(clip.name, dur, tracks);
}

/**
 * En qué momento de la animación (0..1) apoya cada pie (izquierdo,
 * derecho): el cuadro en que baja al 5 % más bajo de su recorrido (toca el
 * suelo). Con `lift`, en cuál se despega la punta: cuando el pie deja de
 * ir hacia atrás con el cuerpo, justo antes de lo más atrás (el talón sube
 * antes y la punta sigue apoyada; el modelo mira a +Z). Reproducida al revés, es donde apoya,
 * de punta. Las animaciones son en el lugar y traen dos pasos
 * por vuelta.
 */
function footfalls(clip: THREE.AnimationClip, root: THREE.Object3D, feet: THREE.Object3D[], lift = false): [number, number] {
  const N = 240;
  const dur = clip.duration;
  const ys = feet.map(() => new Float32Array(N));
  const zs = feet.map(() => new Float32Array(N));
  // Un mezclador aparte, para no tocar lo que recuerda el del cuerpo. Mueve
  // los huesos: quien llama los devuelve a su pose.
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip).play();
  // Derecho y en el origen mientras se mide (adelante es +Z).
  const pos = root.position.clone(), rot = root.quaternion.clone();
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  for (let i = 0; i < N; i++) {
    action.time = (i / N) * dur;
    mixer.update(0);
    root.updateMatrixWorld(true);
    feet.forEach((f, k) => {
      f.getWorldPosition(_c);
      ys[k][i] = _c.y;
      zs[k][i] = _c.z;
    });
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(root);
  root.position.copy(pos);
  root.quaternion.copy(rot);
  if (lift) {
    return zs.map((z) => {
      // Apoyado, el pie va hacia atrás a la velocidad del cuerpo; al
      // despegarse frena antes de volver. Desde lo más atrás, hacia antes,
      // hasta donde todavía iba a más de la mitad de esa velocidad.
      const d = (i: number) => z[(i + N) % N] - z[(i - 1 + N) % N];
      let fast = 0;
      for (let i = 0; i < N; i++) fast = Math.min(fast, d(i));
      let i = z.indexOf(Math.min(...z));
      for (let k = 0; k < N / 2 && d(i) > 0.5 * fast; k++) i--;
      return (((i % N) + N) % N) / N;
    }) as [number, number];
  }
  return ys.map((y) => {
    let lo = Infinity, hi = -Infinity;
    for (const v of y) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
    const thr = lo + 0.05 * (hi - lo);
    for (let i = 0; i < N; i++) {
      const prev = y[(i + N - 1) % N];
      if (prev >= thr && y[i] < thr) return (i - 1 + (prev - thr) / (prev - y[i])) / N;
    }
    return 0;
  }) as [number, number];
}

/**
 * El momento de la animación (0..1) para un paso del juego: en stepPhase
 * 0, 2π, 4π… apoya el pie izquierdo; en π, 3π… el derecho (ahí suena la
 * pisada y baja la cámara). Entre uno y otro, a ritmo parejo. `back`: la
 * animación al revés (`[l, r]`, donde se despega cada pie).
 */
function gaitTime(stepPhase: number, [l, r]: [number, number], back = false): number {
  const p = (((stepPhase / Math.PI) % 2) + 2) % 2; // 0..2
  // De un pie al otro, hacia adelante en la animación (o hacia atrás).
  const span = (a: number, b: number) => ((((back ? a - b : b - a) % 1) + 1) % 1) * (back ? -1 : 1);
  const u = p < 1 ? l + p * span(l, r) : r + (p - 1) * span(r, l);
  return u - Math.floor(u);
}

/** Gira un hueso un ángulo alrededor de un eje del mundo. */
function turnWorld(bone: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
  if (Math.abs(angle) < 1e-5) return;
  rotateWorld(bone, new THREE.Quaternion().setFromAxisAngle(axis, angle));
}

/**
 * Material del pase de sombras que deja solo la mano: descarta lo que queda
 * del lado del codo de cada muñeca (con un poco de solape, para que se una
 * al antebrazo del cuerpo sin un hueco) o lejos de ella.
 */
function handOnlyDepth(wrist: { at: THREE.Vector3[]; dir: THREE.Vector3[] }): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.wristAt = { value: wrist.at };
    sh.uniforms.wristDir = { value: wrist.dir };
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vWorldHand;\nvoid main() {')
      .replace('#include <skinning_vertex>', '#include <skinning_vertex>\n\tvWorldHand = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace(
      'void main() {',
      `varying vec3 vWorldHand;
uniform vec3 wristAt[2];
uniform vec3 wristDir[2];
bool inHand(int i) {
  vec3 d = vWorldHand - wristAt[i];
  return dot(d, wristDir[i]) > -0.02 && dot(d, d) < 0.3 * 0.3;
}
void main() {
  if (!inHand(0) && !inHand(1)) discard;`,
    );
  };
  return m;
}

/** Escalando, cuánto se acuesta el cuerpo hacia la normal de la ladera (0..1). */
const CLIMB_LEAN = 0.6;

const FP_BONES = ['upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r', 'middle_01_l', 'middle_01_r'];

type Clip = 'idle' | 'walk' | 'jog' | 'sprint' | 'push' | 'kneel';
const CLIPS: Record<Clip, string> = {
  idle: 'Idle_Loop',
  walk: 'Walk_Loop',
  jog: 'Jog_Fwd_Loop',
  sprint: 'Sprint_Loop',
  push: 'Push_Loop',
  kneel: 'Crouch_Idle_Loop', // de rodillas contra la piedra, agotado
};

interface Rig {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<Clip, THREE.AnimationAction>;
  bones: Record<string, THREE.Bone>;
}

export class ShadowBody {
  readonly group = new THREE.Group();
  /** La luz que dibuja solo la sombra del cuerpo (ver BODY_LAYER). */
  readonly light = new THREE.DirectionalLight(0x000000, 1);
  private sun: THREE.DirectionalLight | null = null;
  /** La piedra, y si este cuadro su sombra la hace este mapa (no el del sol). */
  private rock: THREE.Mesh | null = null;
  private rockHere = false;
  private fpArms: { from: THREE.Object3D; bones: Record<string, THREE.Object3D> } | null = null;
  private rig: Rig | null = null;
  private weights: Record<Clip, number> = { idle: 1, walk: 0, jog: 0, sprint: 0, push: 0, kneel: 0 };
  private speed = 0; // m/s del cuerpo, suavizada
  /** 0..1: cuánto corre el cuerpo (ver update: la velocidad real, no la tecla). */
  private runK = 0;
  /** s corriendo sin parar (ver RUN_FULL_FROM), y de 0 a 1 cuánto de la carrera sacada. */
  private runT = 0;
  private runFull = 0;
  /** Dónde apoya cada pie (izquierdo, derecho) en caminar, trotar y correr. */
  private falls = {} as Record<Gait, [number, number]>;
  /** Lo mismo para caminar de espaldas: donde se despega cada pie. */
  private fallsBack: [number, number] = [0, 0.5];
  /** Empujando: dónde apoya y dónde se despega cada pie (para cuando la piedra lo lleva hacia atrás). */
  private fallsPush: [number, number] = [0, 0.5];
  private fallsPushBack: [number, number] = [0, 0.5];
  private vel = { x: 0, z: 0 }; // m/s, suavizada
  private turn = 0; // cuánto se gira el cuerpo respecto de la mirada (rad)
  private back = false; // caminando de espaldas
  private pushBack = false; // empujando, pero yendo para atrás
  private lean = UPRIGHT; // inclinación buscada del torso (rad), suavizada
  private wasShown = false; // el cuadro anterior se dibujó (para no suavizar al reaparecer)
  private lastPos: { x: number; z: number } | null = null;
  private hands = [new THREE.Vector3(), new THREE.Vector3()];
  private handsReady = [false, false];
  /** La pose que dejó la animación en cada hueso, antes de corregirla. */
  private pose: { bone: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }[] = [];
  /** La misma pose, suavizada (ver POSE_SMOOTH): de ella parten las correcciones. */
  private soft: { p: THREE.Vector3; q: THREE.Quaternion }[] | null = null;
  /** Muñecas y hacia dónde va cada mano (de la muñeca a los dedos), para el corte (ver firstPersonArms). */
  private wrist = { at: [new THREE.Vector3(), new THREE.Vector3()], dir: [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0)] };
  private grip = 0; // 0..1: cuánto mandan los puntos de agarre sobre los brazos
  private ray = new THREE.Raycaster(undefined, undefined, 0, 0.4);

  /** `load`: cargar el modelo (las pruebas sin navegador se lo pasan con useModel). */
  constructor(load = true) {
    const L = this.light;
    L.castShadow = false; // se prende con el sol (update)
    L.shadow.mapSize.set(BODY_SHADOW_MAP, BODY_SHADOW_MAP);
    const sc = L.shadow.camera;
    sc.left = -BODY_FRAME.half;
    sc.right = BODY_FRAME.half;
    sc.bottom = -BODY_FRAME.below;
    sc.top = BODY_FRAME.above;
    sc.near = BODY_NEAR;
    sc.far = BODY_FAR;
    sc.layers.set(BODY_LAYER);
    // En este mapa solo está el cuerpo, que no recibe sombra: sin acné, no
    // hace falta correr la sombra (y los pies quedan pegados al suelo).
    // Los brazos de primera persona están en este mapa y reciben su sombra:
    // una corrección mínima para que no se manchen a sí mismos (~1 cm).
    L.shadow.bias = -0.0003;
    L.shadow.normalBias = 0.008;
    // (shadow.radius lleva otra cosa: ver followSun.)
    this.group.add(L, L.target);
    if (!load) return;
    // Son dos bajadas seguidas: que entre una y otra no parezca que está todo.
    THREE.DefaultLoadingManager.itemStart('cuerpo');
    new GLTFLoader()
      .loadAsync(`${import.meta.env.BASE_URL}models/character.glb`)
      .then((gltf) => {
        this.useModel(gltf);
        // El cuerpo que hace la sombra: un hombre de proporciones reales
        // (body.glb). El maniquí queda de esqueleto: lo mueven sus
        // animaciones y las correcciones (manos en la piedra, cabeza...), y
        // cada cuadro su pose pasa a este. Si no carga, la hace el maniquí.
        return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}models/body.glb`);
      })
      .then((gltf) => this.useBody(gltf.scene, gltf.animations[0]))
      .catch((e) => console.warn('No se pudo cargar el cuerpo de la sombra.', e))
      .finally(() => THREE.DefaultLoadingManager.itemEnd('cuerpo'));
  }

  /** El cuerpo real: sus huesos, cuál del maniquí copia cada uno y las poses de reposo. */
  private body: {
    root: THREE.Object3D;
    map: { bone: THREE.Bone; from: THREE.Bone; restN: THREE.Quaternion; restM: THREE.Quaternion }[];
    pelvis: { bone: THREE.Bone; from: THREE.Bone; restN: THREE.Vector3; restM: THREE.Vector3 } | null;
    k: number; // cuánto mide un metro del maniquí en este (alto)
    bones: Record<string, THREE.Bone>; // por nombre (el del maniquí)
    rest: { bone: THREE.Bone; p: THREE.Vector3 }[]; // largos de los brazos (reach los estira)
  } | null = null;
  /**
   * La caminata propia del cuerpo real (capturada con él), y parado: la del
   * maniquí, pasada a este cuerpo, quedaba con los hombros encogidos, los
   * brazos cruzados adelante y la rodilla alta. `quats[i]`, un cuadro por
   * hueso de `map`.
   */
  private own: {
    quats: THREE.Quaternion[][];
    hips: THREE.Vector3[]; // la cadera (posición local) en cada cuadro
    stand: THREE.Quaternion[];
    standHip: THREE.Vector3;
    falls: [number, number];
    fallsBack: [number, number];
  } | null = null;
  /** Cuánto manda la caminata propia este cuadro (0..1), y de eso cuánto es caminar (el resto, parado). */
  private ownW = 0;
  private ownWalk = 0;
  private ownTorso = 0; // en la espalda, los hombros y el cuello (también corriendo)
  private ownPhase = 0; // 0..1
  private bodyPhase = 0; // el paso (rad: 0 apoya el izquierdo, π el derecho), suavizado
  private clock = 0; // s
  private look = { yaw: 0, pitch: 0, lean: 0, breath: 0 }; // lo que se le corrige encima (rad)
  /** A dónde va cada muñeca este cuadro (las de primera persona o el apoyo en la piedra); null: suelta. */
  private armGoal: ({ at: THREE.Vector3; stretch: number; follow: boolean; cast: boolean } | null)[] = [null, null];

  /** Arma el cuerpo real sobre el esqueleto del maniquí. */
  useBody(scene: THREE.Object3D, walk?: THREE.AnimationClip): void {
    const rig = this.rig;
    if (!rig) return;
    const root = scene;
    // A la altura del personaje.
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    root.scale.setScalar(HEIGHT / Math.max(1e-6, box.max.y - box.min.y));
    root.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(root);
    const lift = -box2.min.y;
    const holder = new THREE.Group();
    holder.add(root);
    root.position.y += lift / 1; // los pies en 0
    const bones: THREE.Bone[] = [];
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.material = ghost;
        m.castShadow = true;
        m.receiveShadow = false;
        m.frustumCulled = false;
        m.layers.set(BODY_LAYER);
      }
    });
    // Los dos en reposo, en el mismo lugar, para medir sus poses de reposo.
    const mRoot = rig.root;
    const saved = { p: mRoot.position.clone(), q: mRoot.quaternion.clone() };
    mRoot.position.set(0, 0, 0);
    mRoot.quaternion.identity();
    for (const e of this.pose) {
      e.bone.position.copy(e.p);
      e.bone.quaternion.copy(e.q);
    }
    mRoot.updateMatrixWorld(true);
    holder.updateMatrixWorld(true);
    const name = (n: string) => n.replace(/_\d+$/, '').replace(/^head$/, 'Head').replace(/^Root$/, 'root');
    const map: NonNullable<typeof this.body>['map'] = [];
    let pelvis: NonNullable<typeof this.body>['pelvis'] = null;
    // Los reposos de los dos no son la misma pose (uno en T, el otro con los
    // brazos más abajo): el de este se gira para que cada hueso apunte hacia
    // su hijo como en el maniquí; después se copian los giros desde ahí.
    const firstChild = (b: THREE.Object3D) => b.children.find((c) => (c as THREE.Bone).isBone && rig.bones[name(c.name)]) as THREE.Bone | undefined;
    const pa = new THREE.Vector3(), pb = new THREE.Vector3(), da = new THREE.Vector3(), db = new THREE.Vector3();
    for (const b of bones) {
      const from = rig.bones[name(b.name)];
      if (!from) continue;
      const restN = b.getWorldQuaternion(new THREE.Quaternion());
      const child = firstChild(b);
      const mChild = child ? rig.bones[name(child.name)] : undefined;
      if (child && mChild && mChild.parent === from) {
        da.subVectors(child.getWorldPosition(pa), b.getWorldPosition(pb)).normalize();
        db.subVectors(mChild.getWorldPosition(pa), from.getWorldPosition(pb)).normalize();
        if (da.lengthSq() > 0.5 && db.lengthSq() > 0.5) restN.premultiply(new THREE.Quaternion().setFromUnitVectors(da, db));
      }
      map.push({ bone: b, from, restN, restM: from.getWorldQuaternion(new THREE.Quaternion()) });
      if (name(b.name) === 'pelvis') pelvis = { bone: b, from, restN: b.getWorldPosition(new THREE.Vector3()), restM: from.getWorldPosition(new THREE.Vector3()) };
    }
    mRoot.position.copy(saved.p);
    mRoot.quaternion.copy(saved.q);
    // Padres antes que hijos (el orden del recorrido ya lo es).
    const byName: Record<string, THREE.Bone> = {};
    for (const b of bones) byName[name(b.name)] ??= b;
    // Los ojos del modelo son huecos (cuencas sin ojo): a contraluz la luz
    // pasaba por la cabeza. Un relleno dentro del cráneo, del tamaño de la
    // cabeza (sus vértices en reposo), que solo hace sombra.
    const head = byName.Head;
    if (head) {
      const hb = new THREE.Box3();
      const v = new THREE.Vector3();
      root.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isSkinnedMesh) return;
        m.skeleton.update();
        const hi = m.skeleton.bones.indexOf(head);
        const pos = m.geometry.attributes.position, j = m.geometry.attributes.skinIndex, w = m.geometry.attributes.skinWeight;
        for (let k = 0; k < pos.count; k++) {
          for (let c = 0; c < 4; c++) {
            if (j.getComponent(k, c) === hi && w.getComponent(k, c) > 0.5) {
              hb.expandByPoint(m.getVertexPosition(k, v).applyMatrix4(m.matrixWorld));
              break;
            }
          }
        }
      });
      if (!hb.isEmpty()) {
        const size = hb.getSize(new THREE.Vector3()), mid = hb.getCenter(new THREE.Vector3());
        const fill = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), ghost);
        fill.name = 'relleno-cabeza';
        fill.castShadow = true;
        fill.frustumCulled = false;
        fill.layers.set(BODY_LAYER);
        // En el espacio del hueso: ubicarlo en el mundo y pasarlo a su sistema.
        head.add(fill);
        const inv = new THREE.Matrix4().copy(head.matrixWorld).invert();
        const hq = head.getWorldQuaternion(new THREE.Quaternion());
        const hs = head.getWorldScale(new THREE.Vector3());
        fill.position.copy(mid).applyMatrix4(inv);
        fill.quaternion.copy(hq).invert();
        fill.scale.set(size.x * 0.86, size.y * 0.8, size.z * 0.86).divide(hs);
      }
    }
    const rest = ['lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r']
      .filter((n) => byName[n])
      .map((n) => ({ bone: byName[n], p: byName[n].position.clone() }));
    // Sin pies (Juan): la sombra de las piernas entra desde el borde de la
    // imagen y termina en los tobillos fuera de cuadro; un pie levantado, con
    // el sol bajo, proyectaba su sombra suelta delante. Se aplastan a lo
    // largo (hacia los dedos): el tobillo queda con su grosor.
    for (const side of ['l', 'r']) {
      const foot = byName[`foot_${side}`];
      const toe = foot?.children.find((c) => (c as THREE.Bone).isBone);
      if (!foot || !toe) continue;
      const ax = toe.position, x = Math.abs(ax.x), y = Math.abs(ax.y), z = Math.abs(ax.z);
      const k = 0.02;
      foot.scale.set(x >= y && x >= z ? k : 1, y > x && y >= z ? k : 1, z > x && z > y ? k : 1);
    }
    this.body = { root: holder, map, pelvis, k: 1, bones: byName, rest };
    if (walk) this.own = this.sampleWalk(root, holder, map, byName, walk);
    this.group.add(holder);
    // El maniquí ya no hace sombra (ni sus volúmenes, ni la barba).
    mRoot.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = false;
    });
  }

  /** Lee la caminata propia en OWN_FRAMES cuadros, y de ella saca cómo se para. */
  private sampleWalk(root: THREE.Object3D, holder: THREE.Object3D, map: { bone: THREE.Bone }[], B: Record<string, THREE.Bone>, clip: THREE.AnimationClip): typeof this.own {
    const keep = map.map((e) => [e.bone.position.clone(), e.bone.quaternion.clone()] as const);
    const mixer = new THREE.AnimationMixer(root);
    const action = mixer.clipAction(clip).play();
    const quats: THREE.Quaternion[][] = [], hips: THREE.Vector3[] = [];
    const feet = [B.foot_l, B.foot_r], z: number[][] = [[], []];
    for (let f = 0; f < OWN_FRAMES; f++) {
      action.time = (f / OWN_FRAMES) * clip.duration;
      mixer.update(0);
      holder.updateMatrixWorld(true);
      quats.push(map.map((e) => e.bone.quaternion.clone()));
      hips.push(B.pelvis.position.clone());
      feet.forEach((b, i) => z[i].push(b.getWorldPosition(new THREE.Vector3()).z));
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    // Las curvas vienen con pocas claves, en línea recta de una a otra: la
    // rodilla arrancaba y frenaba de golpe. Se suavizan a lo largo del ciclo
    // (los brazos más: son péndulos).
    const raw = quats.map((f) => f.map((q) => q.clone()));
    map.forEach((e, i) => {
      const sigma = /^(thigh|calf|foot|ball)/.test(e.bone.name) ? 1.6 : 3.2, n = Math.ceil(sigma * 3);
      for (let f = 0; f < OWN_FRAMES; f++) {
        const at = raw[f][i];
        let x = 0, y = 0, zz = 0, ww = 0;
        for (let k = -n; k <= n; k++) {
          const q = raw[(f + k + OWN_FRAMES) % OWN_FRAMES][i], g = Math.exp((-k * k) / (2 * sigma * sigma)) * (q.dot(at) < 0 ? -1 : 1);
          (x += g * q.x), (y += g * q.y), (zz += g * q.z), (ww += g * q.w);
        }
        quats[f][i].set(x, y, zz, ww).normalize();
      }
    });
    map.forEach((e, i) => (e.bone.position.copy(keep[i][0]), e.bone.quaternion.copy(keep[i][1])));
    holder.updateMatrixWorld(true);
    // Apoya donde el pie está más adelante; se despega donde está más atrás.
    const at = (v: number[], pick: (...n: number[]) => number) => v.indexOf(pick(...v));
    const falls = z.map((v) => at(v, Math.max) / OWN_FRAMES) as [number, number];
    const fallsBack = z.map((v) => at(v, Math.min) / OWN_FRAMES) as [number, number];
    // Parado: el torso y los brazos, en el medio de su vaivén; cada pierna,
    // derecha, en el momento en que la otra la pasa (el pie bajo el cuerpo).
    const under = z.map((v, i) => {
      const a = Math.round(falls[i] * OWN_FRAMES);
      for (let k = 0; k < OWN_FRAMES; k++) if (v[(a + k) % OWN_FRAMES] <= 0) return (a + k) % OWN_FRAMES;
      return a;
    });
    const name = (b: THREE.Object3D) => b.name.replace(/_\d+$/, '');
    const stand = map.map((e, i) => {
      const leg = /^(thigh|calf|foot|ball)_([lr])/.exec(name(e.bone));
      if (leg) return quats[under[leg[2] === 'l' ? 0 : 1]][i].clone();
      const q = new THREE.Quaternion(0, 0, 0, 0), first = quats[0][i];
      for (const f of quats) {
        const s = f[i].dot(first) < 0 ? -1 : 1;
        q.set(q.x + s * f[i].x, q.y + s * f[i].y, q.z + s * f[i].z, q.w + s * f[i].w);
      }
      return q.normalize();
    });
    const standHip = hips[under[0]].clone().lerp(hips[under[1]], 0.5);
    return { quats, hips, stand, standHip, falls, fallsBack };
  }

  /**
   * Encima de la pose del maniquí, la caminata propia (o parado), con lo que
   * pide el juego: la cabeza mira con la cámara, el torso se inclina en la
   * pendiente y los pies pisan el terreno.
   */
  private ownPose(headQ: THREE.Quaternion | null): void {
    const b = this.body, own = this.own, w = this.ownW, wt = this.ownTorso;
    if (!b || !own || wt < 0.001) return;
    const x = this.ownPhase * OWN_FRAMES, f0 = Math.floor(x) % OWN_FRAMES, f1 = (f0 + 1) % OWN_FRAMES, u = x - Math.floor(x);
    // Corriendo, los brazos siguen siendo los de la carrera (en el mundo: no
    // se van con la espalda al enderezarla).
    const arms = [b.bones.upperarm_l, b.bones.upperarm_r].map((a) => a.getWorldQuaternion(new THREE.Quaternion()));
    b.map.forEach((e, i) => {
      _q3.copy(own.quats[f0][i]).slerp(own.quats[f1][i], u);
      _q4.copy(own.stand[i]).slerp(_q3, this.ownWalk);
      e.bone.quaternion.slerp(_q4, OWN_TORSO.test(e.bone.name) ? wt : w);
    });
    const B = b.bones;
    _v.copy(own.hips[f0]).lerp(own.hips[f1], u);
    _u.copy(own.standHip).lerp(_v, this.ownWalk);
    B.pelvis.position.lerp(_u, w);
    b.root.updateMatrixWorld(true);
    // La animación trae la cadera y la espalda quietas (un bloque del que
    // cuelgan piernas y brazos). Lo que hace un cuerpo, con los ejes del
    // modelo (x a la izquierda, y arriba, z adelante) y el paso (0: apoya el
    // izquierdo; π: el derecho).
    const left = new THREE.Vector3(1, 0, 0).transformDirection(b.root.matrixWorld), up = new THREE.Vector3(0, 1, 0);
    const fwd = new THREE.Vector3(0, 0, 1).transformDirection(b.root.matrixWorld);
    const go = w * this.ownWalk, rest = w * (1 - this.ownWalk);
    // (Del ciclo de la animación: de espaldas va al revés, y esto con ella.)
    const cyc = (this.ownPhase - own.falls[0]) * Math.PI * 2;
    const c = Math.cos(cyc), sn = Math.sin(cyc);
    // Parado, el peso en una pierna y, cada tanto, en la otra (st: 1 la
    // izquierda, −1 la derecha), con un vaivén lento que no se repite.
    const T = this.clock;
    const st = Math.tanh(2.6 * Math.sin(T * 0.19 + 0.9));
    const sway = 0.6 * Math.sin(T * 0.83) + 0.4 * Math.sin(T * 1.37 + 1.1);
    const feet = [B.foot_l, B.foot_r].map((f) => f.getWorldPosition(new THREE.Vector3()));
    if (w > 0.001) {
      // Dónde pisa cada pie no cambia: se lee antes de mover la cadera. Parado,
      // apenas abiertos y el que descansa, un poco adelante.
      feet.forEach((f, i) => {
        const me = i ? -1 : 1, idle = Math.max(0, -me * st);
        f.addScaledVector(left, me * 0.025 * rest).addScaledVector(fwd, (0.02 + 0.09 * idle - 0.03) * rest);
      });
      const lift = feet.map((f) => f.y - b.root.position.y), ground = feet.map((f) => heightAt(f.x, f.z));
      // El cuerpo baja hasta donde pisa el pie más bajo (los de esta pose, no
      // los del maniquí, que se para más abierto) y cada uno queda levantado
      // de su suelo lo que está en la animación.
      const flat = heightAt(b.root.position.x, b.root.position.z);
      b.root.position.y += (Math.min(flat, ...ground) - b.root.position.y) * w;
      b.root.updateMatrixWorld(true);
      // La cadera va sobre la pierna que pisa, cae del otro lado y gira con
      // la pierna que adelanta.
      B.pelvis.getWorldPosition(_m1);
      _m1.addScaledVector(left, 0.02 * sn * go + (0.03 * st + 0.006 * sway) * rest);
      _m1.y -= 0.012 * rest;
      B.pelvis.position.copy(B.pelvis.parent!.worldToLocal(_m1));
      B.pelvis.updateMatrixWorld(true);
      const roll = 0.06 * sn * go + 0.055 * st * rest, yaw = -0.11 * c * go - 0.05 * st * rest;
      turnWorld(B.pelvis, fwd, roll);
      turnWorld(B.pelvis, up, yaw);
      (['l', 'r'] as const).forEach((side, i) => {
        feet[i].y = ground[i] + lift[i];
        reach(B[`thigh_${side}`], B[`calf_${side}`], B[`foot_${side}`], feet[i], w);
      });
      // La espalda deshace el giro de la cadera y los hombros van al revés,
      // algo después; de vértebra en vértebra, no de una.
      const late = Math.cos(cyc - 0.35);
      const twist = -yaw + 0.1 * late * go + (0.03 * st + 0.012 * sway) * rest, side = -roll * 1.25 + 0.01 * sway * rest;
      for (const v of [B.spine_01, B.spine_02, B.spine_03]) {
        turnWorld(v, up, twist / 3);
        turnWorld(v, fwd, side / 3);
      }
      // El torso cabecea apenas en cada apoyo.
      turnWorld(B.spine_02, left, (0.03 + 0.018 * Math.cos(2 * cyc - 0.6)) * go + 0.025 * rest);
      // Los brazos, péndulos: un poco más de vaivén, y el antebrazo llega
      // después que el hombro. Parado, cada uno cuelga a su manera.
      const swing = Math.cos(cyc - 0.45), fore = Math.cos(cyc - 1.0);
      ([['l', 1], ['r', -1]] as const).forEach(([k, me]) => {
        turnWorld(B[`upperarm_${k}`], left, 0.1 * me * swing * go + (0.02 * sway - 0.05 * (me > 0 ? 1 : 0)) * rest);
        turnWorld(B[`lowerarm_${k}`], left, (0.1 * me * fore - 0.06) * go - (0.16 + 0.08 * me + 0.02 * sway) * rest);
      });
    }
    turnWorld(B.spine_01, left, this.look.lean * w);
    if (wt - w > 0.001) {
      // Corriendo, la cadera del maniquí va muy volcada: se mete (las
      // piernas quedan donde estaban) y la espalda se endereza desde ahí a
      // la inclinación que toca.
      turnWorld(B.pelvis, left, -RUN_TUCK * (wt - w));
      turnWorld(B.thigh_l, left, RUN_TUCK * (wt - w));
      turnWorld(B.thigh_r, left, RUN_TUCK * (wt - w));
      B.neck_01.getWorldPosition(_m1).sub(B.pelvis.getWorldPosition(_m2));
      const runLean = OWN_TROT_LEAN + (OWN_RUN_LEAN - OWN_TROT_LEAN) * this.runFull;
      turnWorld(B.spine_01, left, (runLean + this.look.lean - Math.atan2(_m1.dot(fwd), _m1.y)) * (wt - w));
      const run = wt - w;
      [B.upperarm_l, B.upperarm_r].forEach((a, i) => {
        a.parent!.getWorldQuaternion(_qp).invert();
        a.quaternion.slerp(_q3.copy(_qp).multiply(arms[i]), 1 - w);
        a.updateMatrixWorld(true);
      });
      // Los brazos, de punta a punta del paso: largos, atrás más que adelante,
      // abiertos y sin la misma trayectoria en cada vuelta. Cada uno va con la
      // pierna de enfrente (apoya el izquierdo: el derecho adelante).
      const A = RUN_ARM, T = this.clock, R = RUN_RAGGED;
      // Cuánto del braceo: poco al principio, entero después de un rato.
      const big = RUN_ARM_CALM + (1 - RUN_ARM_CALM) * this.runFull;
      // Algo que no se repite: sumas de senos de períodos sin múltiplo común.
      const wob = (a: number) => 0.6 * Math.sin(T * 0.73 + a) + 0.4 * Math.sin(T * 1.91 + 2.3 * a);
      // El torso se ladea con cada paso, un poco distinto cada vez.
      turnWorld(B.spine_02, fwd, -0.07 * Math.sin(cyc) * (1 + R * wob(5)) * run * big);
      turnWorld(B.spine_03, up, 0.08 * Math.cos(cyc - 0.35) * (1 + R * wob(7)) * run * big);
      ([['l', -1], ['r', 1]] as const).forEach(([k, me]) => {
        const sw = me * Math.cos(cyc - 0.35); // 1: adelante, −1: atrás
        const amp = 1 + R * wob(me);
        const ang = (sw > 0 ? sw * A.fwd : sw * A.back) * amp * big;
        const out = A.out + A.flail * big * (0.5 + 0.5 * Math.sin(cyc * 2 + (me > 0 ? 0.7 : 2.1)) + 0.5 * wob(3 + me));
        const sideOut = left.clone().multiplyScalar(k === 'l' ? 1 : -1);
        const up_ = B[`upperarm_${k}`], low = B[`lowerarm_${k}`], hand = B[`hand_${k}`];
        // El brazo: colgando, girado adelante/atrás y separado del cuerpo.
        _m3.copy(up).multiplyScalar(-Math.cos(ang)).addScaledVector(fwd, Math.sin(ang)).addScaledVector(sideOut, Math.sin(out)).normalize();
        _m1.copy(low.getWorldPosition(_m2)).sub(up_.getWorldPosition(_m4));
        aimToward(up_, _m1, _m3, run);
        // El antebrazo: doblado hacia adelante y arriba, más cuanto más adelante va.
        const bend = TROT_ELBOW + (A.elbow - TROT_ELBOW) * this.runFull + (A.elbowSwing * sw + 0.35 * R * wob(11 + me)) * big;
        _m3.copy(up).multiplyScalar(-Math.cos(ang + bend)).addScaledVector(fwd, Math.sin(ang + bend)).addScaledVector(sideOut, 0.5 * Math.sin(out) - Math.sin(A.cross * Math.max(0, sw))).normalize();
        _m1.copy(hand.getWorldPosition(_m2)).sub(low.getWorldPosition(_m4));
        aimToward(low, _m1, _m3, run);
      });
    }
    turnWorld(B.spine_03, left, -this.look.breath * w); // respira
    turnWorld(B.neck_01, up, this.look.yaw * 0.4 * w);
    turnWorld(B.neck_01, left, -this.look.pitch * 0.2 * w);
    // La cabeza, adonde mira la cámara (ya resuelto en el maniquí).
    if (headQ) {
      B.Head.parent!.getWorldQuaternion(_qp).invert();
      B.Head.quaternion.copy(_qp.multiply(headQ));
      B.Head.updateMatrixWorld(true);
    }
  }

  /** Pasa la pose del maniquí al cuerpo real (después de todas las correcciones). */
  private retarget(): void {
    const b = this.body, rig = this.rig;
    if (!b || !rig) return;
    const mRoot = rig.root;
    b.root.position.copy(mRoot.position);
    b.root.quaternion.copy(mRoot.quaternion);
    b.root.visible = mRoot.visible;
    for (const r of b.rest) r.bone.position.copy(r.p);
    b.root.updateMatrixWorld(true);
    mRoot.updateMatrixWorld(true);
    const rootQ = _q1.copy(mRoot.quaternion);
    const rootQi = _q2.copy(rootQ).invert();
    let headQ: THREE.Quaternion | null = null;
    for (const e of b.map) {
      // Rotación del hueso del maniquí respecto de su reposo (en el espacio
      // del modelo), aplicada sobre el reposo de este.
      e.from.matrixWorld.decompose(_pp, _q3, _s); // (el maniquí, recién puesto al día)
      const rel = _q3.premultiply(rootQi).multiply(_q4.copy(e.restM).invert()); // giro desde el reposo
      const want = rel.multiply(e.restN).premultiply(rootQ); // mundo
      const parent = e.bone.parent!;
      if (e.bone === b.bones.Head) headQ = want.clone();
      parent.getWorldQuaternion(_q4);
      e.bone.quaternion.copy(_q4.invert().multiply(want));
      // Solo este hueso (los padres ya están): recalcular todo el subárbol
      // por cada hueso eran miles de matrices por cuadro.
      e.bone.updateWorldMatrix(false, false);
    }
    // La cadera: se mueve como la del maniquí (agacharse, el vaivén del paso).
    const p = b.pelvis;
    if (p) {
      p.from.getWorldPosition(_v);
      _v.sub(mRoot.position).applyQuaternion(rootQi).sub(p.restM); // desplazamiento en el modelo
      const target = _v.add(p.restN).applyQuaternion(rootQ).add(mRoot.position);
      p.bone.position.copy(p.bone.parent!.worldToLocal(target));
      p.bone.updateMatrixWorld(true);
    }
    this.ownPose(headQ);
    // Los brazos: copiar los giros no alcanza (este tiene otros largos y el
    // maniquí se estiraba para llegar): cada muñeca se lleva a donde está la
    // que se ve, con los brazos de este.
    const B = b.bones;
    for (let i = 0; i < 2; i++) {
      const goal = this.armGoal[i];
      const side = i === 0 ? 'l' : 'r';
      const up = B[`upperarm_${side}`], low = B[`lowerarm_${side}`], hand = B[`hand_${side}`];
      if (hand) hand.scale.setScalar(1);
      B[`thumb_01_${side}`]?.scale.setScalar(1);
      if (!goal || !up || !low || !hand) continue;
      reach(up, low, hand, goal.at, this.grip, goal.stretch);
      const mid = B[`middle_01_${side}`], fp = this.fpArms?.bones;
      if (goal.follow && fp && mid) {
        fp[`middle_01_${side}`].getWorldPosition(_m1).sub(fp[`hand_${side}`].getWorldPosition(_m2));
        mid.getWorldPosition(_m3).sub(hand.getWorldPosition(_m4));
        if (_m1.lengthSq() > 1e-8 && _m3.lengthSq() > 1e-8) {
          _q.setFromUnitVectors(_m3.normalize(), _m1.normalize());
          rotateWorld(hand, _qp.identity().slerp(_q, this.grip).clone());
        }
        // La mano y los dedos los pone la que se ve. Se aplasta solo a lo
        // largo (hacia los dedos): achicada entera arrastraba los últimos
        // vértices del antebrazo y la muñeca quedaba como un cuello fino.
        const k = goal.cast ? Math.max(1e-3, 1 - this.grip) : 1;
        const ax = mid.position, x = Math.abs(ax.x), y = Math.abs(ax.y), z = Math.abs(ax.z);
        hand.scale.set(x >= y && x >= z ? k : 1, y > x && y >= z ? k : 1, z > x && z > y ? k : 1);
        B[`thumb_01_${side}`]?.scale.setScalar(k); // el pulgar sale de costado
        hand.updateMatrixWorld(true);
      }
    }
  }

  /** Cuánto corre (0..1), de lo que se está viendo. */
  private weightRun(): number {
    const W = this.weights;
    return Math.min(1, (W.jog + W.sprint) / (1 - RUN_CALM));
  }

  /** Arma el cuerpo con el modelo ya cargado. */
  useModel(gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }): void {
    const root = gltf.scene;
    root.scale.setScalar(SCALE);
    const bones: Record<string, THREE.Bone> = {};
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones[o.name] = o as THREE.Bone;
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.material = ghost;
        m.castShadow = true;
        m.receiveShadow = false;
        m.frustumCulled = false; // invisible igual; que siempre llegue al pase de sombras
        m.layers.set(BODY_LAYER); // solo en el mapa de su luz (ni en la imagen ni en el del sol)
        if ((m as THREE.SkinnedMesh).isSkinnedMesh) slimMesh(m as THREE.SkinnedMesh);
      }
    });
    // Dónde apoya cada pie en caminar, trotar, correr y empujar (ver
    // footfalls); después, los huesos vuelven a como estaban.
    const loops = new Map(GAITS.map((g) => [CLIPS[g], smoothLoop(gltf.animations.find((c) => c.name === CLIPS[g])!)]));
    const clips = gltf.animations.map((c) => loops.get(c.name) ?? c);
    {
      const saved = Object.values(bones).map((b) => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()] as const);
      const feet = [bones.foot_l, bones.foot_r];
      const clip = (key: Clip) => clips.find((c) => c.name === CLIPS[key])!;
      for (const g of GAITS) this.falls[g] = footfalls(clip(g), root, feet);
      this.fallsBack = footfalls(clip('walk'), root, feet, true);
      this.fallsPush = footfalls(clip('push'), root, feet);
      this.fallsPushBack = footfalls(clip('push'), root, feet, true);
      for (const [b, p, q, sc] of saved) (b.position.copy(p), b.quaternion.copy(q), b.scale.copy(sc));
    }
    const mixer = new THREE.AnimationMixer(root);
    const actions = {} as Record<Clip, THREE.AnimationAction>;
    for (const key of Object.keys(CLIPS) as Clip[]) {
      const clip = clips.find((c) => c.name === CLIPS[key]);
      if (!clip) throw new Error(`character.glb: falta ${CLIPS[key]}`);
      const a = mixer.clipAction(clip);
      a.play();
      a.setEffectiveWeight(key === 'idle' ? 1 : 0);
      actions[key] = a;
    }
    addSilhouette(bones);
    this.group.add(root);
    this.rig = { root, mixer, actions, bones };
    this.pose = Object.values(bones).map((bone) => ({
      bone,
      p: bone.position.clone(),
      q: bone.quaternion.clone(),
      s: bone.scale.clone(),
    }));
    // Caminar, trotar, correr y empujar: su tiempo lo pone el paso (update).
    for (const g of [...GAITS, 'push'] as const) actions[g].timeScale = 0;
  }

  /**
   * `rock`: la piedra visible, para llevar los brazos a donde las manos
   * están agarradas. `arms`: los brazos de primera persona, yendo a
   * apoyarse, apoyados o soltando: los del cuerpo los siguen del hombro a
   * la muñeca. `armsCast`: la mano y los dedos de la sombra son los de ellos.
   * `armsLead`: sin la piedra, los brazos van a ellos (las que hacen sombra,
   * o mirándose las palmas, que suben a la cara aunque no la hagan).
   */
  update(s: PlayerState, cam: THREE.Camera, rock: THREE.Object3D, dt: number, arms: THREE.Object3D | null = null, armsCast = true, armsLead = armsCast): void {
    this.useRock(rock);
    const rig = this.rig;
    if (!rig) {
      this.light.castShadow = false;
      return;
    }
    // Rodando o tirado, un cuerpo parado haciendo sombra queda raro: se
    // esconde. (La luz sigue prendida: apagarla recompilaría los shaders.)
    const down = s.tumble > 0 || s.lying > 0.5;
    rig.root.visible = !down;
    if (down) {
      rig.root.position.set(s.pos.x, heightAt(s.pos.x, s.pos.z), s.pos.z);
      if (this.body) this.body.root.visible = false;
      this.lastPos = null;
      this.wasShown = false;
      this.followSun(rig.root.position);
      return;
    }
    const contact = s.phase === 'contact' || s.phase === 'engaging';

    // Velocidad real del cuerpo.
    if (this.lastPos && dt > 0) {
      const ks = 1 - Math.exp(-dt * 5);
      const vx = (s.pos.x - this.lastPos.x) / dt, vz = (s.pos.z - this.lastPos.z) / dt;
      const v = Math.hypot(vx, vz);
      this.speed += (Math.min(v, 6) - this.speed) * ks;
      this.vel.x += (vx - this.vel.x) * ks;
      this.vel.z += (vz - this.vel.z) * ks;
    }
    this.lastPos = { x: s.pos.x, z: s.pos.z };

    // Cuánto corre: lo que de verdad avanza, entre el paso de caminar y el de
    // correr (con el cansancio, como en walk.ts), y solo si se quiere correr.
    // Antes lo decía la tecla, y en medio segundo pasaba de caminar tranquilo
    // a la carrera sacada; y trabado contra algo seguía corriendo en el lugar.
    // Entra de a poco (caminata larga, trote suave, trote, carrera) y se va
    // enseguida si algo frena.
    {
      const ss = THREE.MathUtils.smoothstep;
      const f = 1 - 0.3 * s.fatigue, wv = P.walkSpeed * f, rv = P.runSpeed * f;
      const to = ss(s.running, 0.05, 0.9) * ss(this.speed, wv + 0.1 * (rv - wv), wv + 0.8 * (rv - wv));
      this.runK += (to - this.runK) * (1 - Math.exp(-dt * (to > this.runK ? RUN_IN : RUN_OUT)));
      this.runT = this.runK > 0.5 ? this.runT + dt : Math.max(0, this.runT - dt * 4);
      this.runFull = ss(this.runT, RUN_FULL_FROM, RUN_FULL_AT);
    }

    // Hacia dónde mira el cuerpo. Caminando, hacia donde va (de costado se
    // gira, de espaldas camina al revés) y la cabeza mira con la cámara.
    let turnTo = 0;
    const vlen = Math.hypot(this.vel.x, this.vel.z);
    if (!contact && s.phase === 'walking' && vlen > 0.15) {
      let rel = Math.atan2(-this.vel.x, -this.vel.z) - s.lookYaw; // adelante es -sin, -cos
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      // Con un margen para no ir y venir entre las dos cerca de lo lateral.
      this.back = Math.abs(rel) > (this.back ? BACK_FROM - 0.2 : BACK_FROM);
      if (this.back) rel = Math.atan2(Math.sin(rel - Math.PI), Math.cos(rel - Math.PI));
      turnTo = THREE.MathUtils.clamp(rel, -TURN_MAX, TURN_MAX) * THREE.MathUtils.smoothstep(vlen, 0.15, 0.5);
    } else if (vlen < 0.1) this.back = false;
    this.turn += (turnTo - this.turn) * (1 - Math.exp(-dt * 6));
    const yaw = contact ? s.bodyYaw : s.lookYaw + this.turn;

    // Qué animación: con la piedra, la de empujar (también sosteniendo);
    // caminando, según la velocidad; si no, quieto.
    const want: Record<Clip, number> = { idle: 0, walk: 0, jog: 0, sprint: 0, push: 0, kneel: 0 };
    if (contact) {
      want.push = 1 - s.kneel;
      want.kneel = s.kneel;
    }
    else if (s.phase === 'walking' || s.phase === 'slipping') {
      // (Al írsele la piedra, unos pasos más con el envión: quieto, patinaba.)
      // Caminar o correr: runK (arriba), sin umbrales que salten. Al arrancar
      // la carrera lleva mucho de caminata (trote suave) y se suelta con la
      // velocidad; el sprint, solo ya lanzado. Todas van al mismo paso: se
      // mezclan sin tijeras.
      const ss = THREE.MathUtils.smoothstep;
      const move = ss(this.speed, 0.1, 0.35);
      const run = this.runK;
      const calm = RUN_CALM + (RUN_CALM_START - RUN_CALM) * (1 - run);
      const sprint = ss(this.speed, SPRINT_FROM, SPRINT_TO) * this.runFull;
      want.walk = move * (1 - run + run * calm);
      want.jog = move * run * (1 - calm) * (1 - sprint);
      want.sprint = move * run * (1 - calm) * sprint;
      want.idle = 1 - move;
    } else want.idle = 1;
    const k = 1 - Math.exp(-dt * 8);
    for (const key of Object.keys(want) as Clip[]) {
      this.weights[key] += (want[key] - this.weights[key]) * k;
      rig.actions[key].setEffectiveWeight(this.weights[key]);
    }
    // Caminando, corriendo o empujando, cada pie apoya cuando el juego da el
    // paso (suena la pisada, baja la cámara): el pie no patina y quieto no
    // sigue andando. Sosteniendo sin avanzar, la pose de hacer fuerza queda
    // quieta.
    for (const g of GAITS) {
      const back = this.back && g === 'walk'; // de espaldas no se corre
      rig.actions[g].time = gaitTime(s.stepPhase, back ? this.fallsBack : this.falls[g], back) * rig.actions[g].getClip().duration;
    }
    {
      // Empujando y yendo para atrás (la piedra puede más): la animación al
      // revés, los pies apoyan de punta.
      const along = -(this.vel.x * Math.sin(s.bodyYaw) + this.vel.z * Math.cos(s.bodyYaw));
      if (along < -0.05) this.pushBack = true;
      else if (along > 0.05) this.pushBack = false;
      const back = this.pushBack;
      rig.actions.push.time = gaitTime(s.stepPhase, back ? this.fallsPushBack : this.fallsPush, back) * rig.actions.push.getClip().duration;
    }
    // El mezclador solo escribe en los huesos lo que cambió desde la última
    // vez: en pausa (dt = 0) no escribe nada y las correcciones de abajo
    // (giros que se suman a la pose) se acumulaban cuadro a cuadro: la
    // sombra giraba sin parar. Se parte siempre de la pose de la animación.
    for (const b of this.pose) {
      b.bone.position.copy(b.p);
      b.bone.quaternion.copy(b.q);
      b.bone.scale.copy(b.s);
    }
    rig.mixer.update(dt);
    for (const b of this.pose) {
      b.p.copy(b.bone.position);
      b.q.copy(b.bone.quaternion);
      b.s.copy(b.bone.scale);
    }
    // Los huesos siguen a la animación con un poco de atraso: sin quiebres.
    // (Al aparecer, de una.)
    if (!this.soft || !this.wasShown) this.soft = this.pose.map((b) => ({ p: b.p.clone(), q: b.q.clone() }));
    else {
      const a = 1 - Math.exp(-dt * POSE_SMOOTH);
      this.pose.forEach((b, i) => {
        const sb = this.soft![i];
        sb.p.lerp(b.p, a);
        sb.q.slerp(b.q, a);
        b.bone.position.copy(sb.p);
        b.bone.quaternion.copy(sb.q);
      });
    }
    this.wasShown = true;

    // Lugar y orientación: los pies del jugador (el modelo mira hacia +Z).
    // Dónde están los pies respecto del centro en la pose de ahora (caminando,
    // el de adelante se adelanta ~40 cm): para sacarlos de cuadro de verdad.
    rig.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) (i ? rig.bones.foot_r : rig.bones.foot_l).getWorldPosition(this.feetOff[i]).sub(rig.root.position);
    rig.root.position.set(s.pos.x, heightAt(s.pos.x, s.pos.z), s.pos.z);
    this.keepFeetOutOfView(s, cam, rig.root.position, dt);
    // Escalando, el cuerpo se inclina hacia la ladera (la normal sale hacia
    // afuera: se usa espejada, hacia adentro), parte del camino desde la
    // vertical.
    _qw.setFromAxisAngle(_m1.set(0, 1, 0), yaw + Math.PI);
    if (s.climbT > 0.001) {
      _m2.set(-s.climbN.x, s.climbN.y, -s.climbN.z);
      if (_m2.lengthSq() > 1e-6) {
        _m2.normalize().lerp(_m1, 1 - CLIMB_LEAN).normalize();
        _q.setFromUnitVectors(_m1, _m2);
        _qw.premultiply(_qp.identity().slerp(_q, THREE.MathUtils.clamp(s.climbT, 0, 1)));
      }
    }
    rig.root.quaternion.copy(_qw);
    rig.root.updateMatrixWorld(true);
    const B = rig.bones;

    // Reteniéndola en bajada (s.brake), el peso atrás y los pies adelante: la
    // animación de empujar lo echaba encima de la piedra. Antes de llevar los
    // hombros a su lugar, así los que se adelantan son los pies.
    const hold = contact ? s.brake * (1 - s.kneel) : 0;
    if (hold > 0.001) {
      _a.set(1, 0, 0).transformDirection(rig.root.matrixWorld); // izquierda del cuerpo
      _c.set(0, 0, 1).transformDirection(rig.root.matrixWorld); // adelante
      B.pelvis.getWorldPosition(_m1);
      B.neck_01.getWorldPosition(_m2).sub(_m1);
      turnWorld(B.spine_01, _a, (HOLD_LEAN - Math.atan2(_m2.dot(_c), _m2.y)) * hold);
    }

    // Con los brazos de primera persona apoyados, el cuerpo se corre (de
    // costado) para que sus hombros queden donde nacen esos brazos: la cámara
    // se mete hacia la piedra y el cuerpo, si no, queda atrás.
    B.hand_l.scale.setScalar(1);
    B.hand_r.scale.setScalar(1);
    const fp = arms ? this.firstPersonArms(arms) : null;
    this.grip += ((contact || (fp && armsLead) ? 1 : 0) - this.grip) * (1 - Math.exp(-dt * 8));
    if (fp && this.grip > 0.001) {
      fp.upperarm_l.getWorldPosition(_m1).add(fp.upperarm_r.getWorldPosition(_m2)).multiplyScalar(0.5);
      B.upperarm_l.getWorldPosition(_m2).add(B.upperarm_r.getWorldPosition(_m3)).multiplyScalar(0.5);
      rig.root.position.x += (_m1.x - _m2.x) * this.grip;
      rig.root.position.z += (_m1.z - _m2.z) * this.grip;
      rig.root.position.y = heightAt(rig.root.position.x, rig.root.position.z);
      rig.root.updateMatrixWorld(true);
    }

    // Pies sobre el terreno real: el cuerpo baja hasta donde pisa el pie más
    // bajo y cada pierna se acomoda a su suelo, conservando lo que el pie
    // está levantado en la animación.
    const animLift = [B.foot_l, B.foot_r].map((f) => f.getWorldPosition(_c).y - rig.root.position.y - ANKLE);
    const ground = [B.foot_l, B.foot_r].map((f) => {
      f.getWorldPosition(_c);
      return heightAt(_c.x, _c.z);
    });
    // Cuenta el pie que pisa; el que va por el aire, cada vez menos cuanto
    // más alto (corriendo en bajada, el cuerpo caía con cada pierna).
    const drops = ground.map((y, i) => Math.min(0, y - rig.root.position.y) * (1 - 0.8 * this.weightRun() * THREE.MathUtils.smoothstep(animLift[i], 0.03, 0.2)));
    // Corriendo, además, la cadera baja y sube con algo de demora.
    const low = Math.min(drops[0], drops[1]);
    this.dropNow += (low - this.dropNow) * (1 - Math.exp(-dt * 9));
    const drop = THREE.MathUtils.lerp(low, this.dropNow, this.weightRun());
    if (drop < 0) {
      rig.root.position.y += drop;
      rig.root.updateMatrixWorld(true);
    }
    const legs = [
      [B.thigh_l, B.calf_l, B.foot_l],
      [B.thigh_r, B.calf_r, B.foot_r],
    ] as const;
    legs.forEach(([thigh, calf, foot], i) => {
      foot.getWorldPosition(_c);
      const target = new THREE.Vector3(_c.x, ground[i] + ANKLE + Math.max(0, animLift[i]), _c.z);
      reach(thigh, calf, foot, target, 1, 1, 0.06 * this.weightRun());
    });

    // Erguido: el torso, con la inclinación de caminar en llano (corriendo,
    // apenas más), y lo que pide la pendiente: subiendo se va hacia adelante,
    // bajando frena con el cuerpo atrás. Sin la piedra ni escalando (ahí
    // manda su animación o la ladera).
    {
      const free = (1 - this.grip) * (1 - THREE.MathUtils.clamp(s.climbT, 0, 1));
      _a.set(1, 0, 0).transformDirection(rig.root.matrixWorld); // izquierda del cuerpo
      _c.set(0, 0, 1).transformDirection(rig.root.matrixWorld); // adelante
      const px = rig.root.position.x, pz = rig.root.position.z;
      const slope = Math.atan((heightAt(px + _c.x * 0.7, pz + _c.z * 0.7) - heightAt(px - _c.x * 0.7, pz - _c.z * 0.7)) / 1.4);
      const want = UPRIGHT + RUN_LEAN * this.runK * (1 - this.weights.idle)
        + (slope > 0 ? Math.min(slope * UPHILL_LEAN, UPHILL_MAX) : Math.max(slope * DOWNHILL_LEAN, -DOWNHILL_MAX));
      this.lean += (want - this.lean) * (1 - Math.exp(-dt * 4));
      if (free > 0.001) {
        B.pelvis.getWorldPosition(_m1);
        B.neck_01.getWorldPosition(_m2).sub(_m1);
        const now = Math.atan2(_m2.dot(_c), _m2.y);
        // Girar alrededor de la izquierda, en positivo, inclina hacia adelante.
        turnWorld(B.spine_01, _a, (this.lean - now) * free);
      }
    }

    // Quieto, la animación lleva el brazo derecho detrás de la espalda (el
    // codo 26 cm atrás): de perfil, en la sombra, parecía un culo enorme. Se
    // copia en espejo el izquierdo, que cuelga natural.
    const still = this.weights.idle * (1 - this.grip);
    if (still > 0.01) {
      _m1.set(1, 0, 0).transformDirection(rig.root.matrixWorld); // izquierda del cuerpo
      // También tuerce el torso ~13°: enderezarlo (los hombros, parejos).
      _m2.set(1, 0, 0).transformDirection(B.spine_03.matrixWorld);
      const twist = Math.atan2(_m2.x * _m1.z - _m2.z * _m1.x, _m2.x * _m1.x + _m2.z * _m1.z);
      turnWorld(B.spine_03, _m3.set(0, 1, 0), -twist * still);
      for (const [l, lc, r, rc] of [
        [B.upperarm_l, B.lowerarm_l, B.upperarm_r, B.lowerarm_r],
        [B.lowerarm_l, B.hand_l, B.lowerarm_r, B.hand_r],
      ] as const) {
        lc.getWorldPosition(_m2).sub(l.getWorldPosition(_m3));
        _m2.addScaledVector(_m1, -2 * _m2.dot(_m1)).normalize(); // en espejo
        rc.getWorldPosition(_m3).sub(r.getWorldPosition(_m4)).normalize();
        _q.setFromUnitVectors(_m3, _m2);
        rotateWorld(r, _qp.identity().slerp(_q, still).clone());
      }
    }

    // La cabeza mira a donde mira la cámara: girás o bajás la vista y la
    // sombra hace lo mismo. Pero baja menos que la vista (el resto lo hacen
    // los ojos: mirando la propia sombra, la cabeza se doblaba ~80°) y va
    // estable, derecha, sin el vaivén de costado de la animación. El cuello
    // y algo de la espalda acompañan.
    {
      let dy = s.lookYaw - yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      dy = THREE.MathUtils.clamp(dy, -1.2, 1.2);
      const pitch = THREE.MathUtils.clamp(s.pitch, -1.0, 0.7);
      _a.set(Math.cos(s.lookYaw), 0, -Math.sin(s.lookYaw)); // derecha de la mirada
      _b.set(0, 1, 0);
      turnWorld(B.spine_03, _a, Math.min(0, pitch) * 0.1);
      turnWorld(B.neck_01, _b, dy * 0.4);
      turnWorld(B.neck_01, _a, pitch * 0.25);
      // La cabeza, en el mundo: su x es la izquierda, su y arriba y su z la
      // cara.
      const hy = yaw + dy, hp = HEAD_REST + HEAD_PITCH * pitch;
      _m1.set(-Math.sin(hy) * Math.cos(hp), Math.sin(hp), -Math.cos(hy) * Math.cos(hp)); // la cara
      _m2.crossVectors(_b, _m1).normalize(); // izquierda
      _m3.crossVectors(_m1, _m2); // arriba
      _q.setFromRotationMatrix(_mat.makeBasis(_m2, _m3, _m1));
      B.Head.parent!.getWorldQuaternion(_q1).invert();
      B.Head.quaternion.copy(_q1.multiply(_q));
    }

    // Brazos sueltos: las animaciones los llevan separados del cuerpo (~20°,
    // de maniquí); se acercan, salvo cuando agarran la piedra.
    const loose = (1 - this.grip) * 0.2;
    if (loose > 0.001) {
      _a.set(0, 0, 1).transformDirection(rig.root.matrixWorld); // adelante del cuerpo
      turnWorld(B.upperarm_l, _a, -loose);
      turnWorld(B.upperarm_r, _a, loose);
      // Los codos ceden un poco y las manos caen algo por delante del muslo.
      _b.set(1, 0, 0).transformDirection(rig.root.matrixWorld); // izquierda del cuerpo
      const bend = (1 - this.grip) * (0.22 + 0.12 * THREE.MathUtils.clamp(s.fatigue, 0, 1));
      turnWorld(B.upperarm_l, _b, -bend * 0.6);
      turnWorld(B.upperarm_r, _b, -bend * 0.6);
      turnWorld(B.lowerarm_l, _b, -bend);
      turnWorld(B.lowerarm_r, _b, -bend);
    }

    // Brazos: siguiendo a los de primera persona (muñeca en su muñeca, mano
    // hacia sus dedos); sin ellos, con la piedra, a donde la física tiene
    // agarradas las manos (o viajando a su nuevo apoyo).
    for (let i = 0; i < 2; i++) {
      const g = s.grips[i];
      const side = i === 0 ? 'l' : 'r';
      this.armGoal[i] = null;
      let have = false;
      const target = new THREE.Vector3();
      if (fp) {
        fp[`hand_${side}`].getWorldPosition(target);
        this.wrist.at[i].copy(target);
        // El corte, como en una articulación: por la bisectriz entre el
        // antebrazo y la mano. Perpendicular a la mano, con la muñeca doblada
        // (la palma contra la piedra) quedaba una cuña de antebrazo en la
        // sombra, apuntando para otro lado que el brazo del cuerpo.
        fp[`middle_01_${side}`].getWorldPosition(_m1).sub(target).normalize();
        fp[`lowerarm_${side}`].getWorldPosition(_m2);
        _m2.subVectors(target, _m2).normalize();
        this.wrist.dir[i].addVectors(_m1, _m2);
        if (this.wrist.dir[i].lengthSq() < 1e-6) this.wrist.dir[i].copy(_m1);
        this.wrist.dir[i].normalize();
        reach(B[`upperarm_${side}`], B[`lowerarm_${side}`], B[`hand_${side}`], target, this.grip, 1.4);
        fp[`middle_01_${side}`].getWorldPosition(_m1).sub(fp[`hand_${side}`].getWorldPosition(_m2));
        B[`middle_01_${side}`].getWorldPosition(_m3).sub(B[`hand_${side}`].getWorldPosition(_m4));
        if (_m1.lengthSq() > 1e-8 && _m3.lengthSq() > 1e-8) {
          _q.setFromUnitVectors(_m3.normalize(), _m1.normalize());
          rotateWorld(B[`hand_${side}`], _qp.identity().slerp(_q, this.grip).clone());
        }
        // La sombra de la mano y los dedos la hace la mano que se ve (ver
        // firstPersonArms): la del maniquí, con otros dedos, se esconde.
        // Mientras esa no hace sombra (llegando, o ya soltó), queda la del cuerpo.
        if (armsCast) B[`hand_${side}`].scale.setScalar(Math.max(1e-3, 1 - this.grip));
        // Si deja de seguirlos con la piedra agarrada, arranca desde acá.
        this.hands[i].copy(target);
        this.handsReady[i] = true;
        this.armGoal[i] = { at: target, stretch: 1.4, follow: true, cast: armsCast };
        continue;
      }
      if (contact && g.planted) {
        target.set(g.local.x, g.local.y, g.local.z).applyMatrix4(rock.matrixWorld);
        // El apoyo está sobre el casco de la física, que envuelve a la piedra:
        // llevarlo a la superficie que se ve, más lo que mide la mano.
        const n = _n.set(g.normal.x, g.normal.y, g.normal.z).transformDirection(rock.matrixWorld);
        this.ray.set(_o.copy(target).addScaledVector(n, 0.15), _dn.copy(n).negate());
        const hit = this.ray.intersectObject(rock, false)[0];
        if (hit) target.copy(hit.point);
        target.addScaledVector(n, 0.03);
        have = true;
      } else if (contact && Number.isFinite(g.from.x)) {
        target.set(g.from.x, g.from.y, g.from.z).lerp(new THREE.Vector3(g.home.x, g.home.y, g.home.z), g.move);
        target.y += Math.sin(Math.PI * g.move) * 0.06;
        have = true;
      }
      if (!have) {
        this.handsReady[i] = false;
        continue;
      }
      if (!this.handsReady[i]) B[`hand_${side}`].getWorldPosition(this.hands[i]);
      this.handsReady[i] = true;
      this.hands[i].lerp(target, 1 - Math.exp(-dt * 25));
      reach(B[`upperarm_${side}`], B[`lowerarm_${side}`], B[`hand_${side}`], this.hands[i], this.grip);
      this.armGoal[i] = { at: this.hands[i], stretch: 1, follow: false, cast: false };
    }

    // Caminando o parado, la caminata propia del cuerpo; corriendo, empujando
    // o escalando, el maniquí.
    if (this.own) {
      const W = this.weights;
      const own = W.walk * (1 - this.runK) + W.idle;
      const all = own + W.jog + W.sprint + W.push + W.kneel + W.walk * this.runK;
      const free = (1 - this.grip) * (1 - THREE.MathUtils.clamp(s.climbT, 0, 1));
      this.ownW = (own / Math.max(1e-3, all)) * free;
      this.ownTorso = Math.max(this.ownW, OWN_TORSO_RUN * free);
      this.ownWalk = W.walk / Math.max(1e-3, W.walk + W.idle);
      // El paso del juego avanza con lo que se movió el cuerpo, a saltitos:
      // se lo sigue con un atraso mínimo (~35 ms).
      const behind = s.stepPhase - this.bodyPhase;
      this.bodyPhase = Math.abs(behind) > 2 ? s.stepPhase : this.bodyPhase + behind * (1 - Math.exp(-dt * 28));
      this.clock += dt;
      this.ownPhase = gaitTime(this.bodyPhase, this.back ? this.own.fallsBack : this.own.falls, this.back);
      const dy = s.lookYaw - yaw;
      this.look.yaw = THREE.MathUtils.clamp(Math.atan2(Math.sin(dy), Math.cos(dy)), -1.2, 1.2);
      this.look.pitch = THREE.MathUtils.clamp(s.pitch, -1, 0.7);
      this.look.lean = this.lean - UPRIGHT;
      this.look.breath = 0.045 * Math.max(0, s.breathLift);
    }
    this.retarget();
    this.followSun(rig.root.position);
  }

  /** Los huesos de los brazos de primera persona (su modelo agrega `_123` al nombre). */
  private firstPersonArms(arms: THREE.Object3D): Record<string, THREE.Object3D> | null {
    if (this.fpArms?.from === arms) return this.fpArms.bones;
    const bones: Record<string, THREE.Object3D> = {};
    arms.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const n = o.name.replace(/_\d+$/, '');
      if (FP_BONES.includes(n)) bones[n] ??= o;
    });
    if (!FP_BONES.every((n) => bones[n])) return null; // todavía cargando (o manos simples)
    this.fpArms = { from: arms, bones };
    // Su sombra (cuando hacen: Hands.ownShadow) va solo al mapa del cuerpo,
    // nítido, con los dedos como se ven; en el del sol (~4 cm por punto)
    // sería una mancha corrida encima. Para ese mapa se aplastan a un punto.
    // Y solo de la muñeca a los dedos: el brazo lo pone el del cuerpo (que
    // nace de sus hombros). Con los dos, a contraluz se veían dos brazos.
    const bodyCam = this.light.shadow.camera;
    const depth = handOnlyDepth(this.wrist);
    arms.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.layers.enable(BODY_LAYER);
      if ((m as THREE.SkinnedMesh).isSkinnedMesh) m.customDepthMaterial = depth;
      m.onBeforeShadow = (_r, _o, _c, shadowCamera) => {
        if (shadowCamera !== bodyCam) m.modelViewMatrix.makeScale(0, 0, 0);
      };
    });
    return bones;
  }

  /**
   * Mirando hacia abajo el borde de abajo de la imagen llega a ver el suelo
   * debajo y detrás de uno: los pies del cuerpo (que no se ve) entraban en
   * cuadro y la sombra arrancaba ahí, cortada en el aire. El cuerpo se corre
   * hacia atrás lo justo para que los pies queden siempre fuera de cuadro y
   * la sombra entre desde el borde, como si el cuerpo estuviera.
   */
  private feetOff = [new THREE.Vector3(), new THREE.Vector3()];
  /** Lo más que se adelantan los tobillos en los últimos pasos, y lo mismo suavizado. */
  private aheadTop = 0;
  private aheadNow = 0;
  private dropNow = 0; // cuánto baja la cadera por el terreno, suavizado (corriendo)
  private keepFeetOutOfView(s: PlayerState, cam: THREE.Camera, root: THREE.Vector3, dt: number): void {
    const pc = cam as THREE.PerspectiveCamera;
    if (!pc.isPerspectiveCamera || s.tumble > 0 || s.lying > 0.5) return;
    cam.getWorldDirection(_v);
    const fl = Math.hypot(_v.x, _v.z);
    if (fl < 1e-3) return;
    const fx = _v.x / fl, fz = _v.z / fl;
    // Ángulo bajo el horizonte del borde de abajo de la imagen.
    const a = Math.asin(THREE.MathUtils.clamp(-_v.y, -1, 1)) + THREE.MathUtils.degToRad(pc.fov / pc.zoom) / 2;
    if (a < 0.6 || a >= Math.PI - 0.1) return;
    const eye = cam.position.y - root.y;
    if (eye <= 0.2) return;
    // Dónde toca el suelo ese borde, adelante (+) o detrás (−) de la cámara.
    // El suelo de verdad, no uno plano a la altura de los pies: bajando una
    // duna y mirando hacia atrás y abajo (a la sombra, en la cara que sube),
    // el suelo detrás de la cámara está más bajo, el borde toca más lejos y
    // la sombra cortada en los tobillos quedaba a la vista.
    const edge = groundEdge(cam.position, fx, fz, a) ?? (eye * Math.cos(a)) / Math.sin(a);
    // Sin pies, pero cerca del tobillo la pierna es fina y su sombra, blanda,
    // se esfuma antes de llegar: con solo el grosor del tobillo (12 cm) la
    // pierna de adelante terminaba a la vista antes del borde.
    const MARGIN = 0.4;
    // Lo que tiene que quedar fuera de cuadro no es el tobillo sino su
    // sombra: con el sol bajo y el pie levantado cae bastante por delante.
    // Se toma la más adelantada (hacia donde se mira).
    let toSunX = 0, toSunZ = 0;
    if (this.sun) {
      _w.subVectors(this.sun.position, this.sun.target.position).normalize();
      const up = Math.max(0.15, _w.y);
      toSunX = _w.x / up;
      toSunZ = _w.z / up;
    }
    const now = Math.max(0, ...this.feetOff.map((o) => {
      const h = Math.max(0, o.y);
      return (o.x - toSunX * h) * fx + (o.z - toSunZ * h) * fz;
    }));
    // Lo más adelantado del paso entero, no lo de este instante: corriendo,
    // el cuerpo iba y venía 12 cm (o más) en cada zancada.
    this.aheadTop = Math.max(now, this.aheadTop + (now - this.aheadTop) * (1 - Math.exp(-dt * 0.5)));
    this.aheadNow += (this.aheadTop - this.aheadNow) * (1 - Math.exp(-dt * 5));
    const ahead = this.aheadNow;
    const feet = (root.x - cam.position.x) * fx + (root.z - cam.position.z) * fz + Math.min(ahead, 1.5);
    const back = Math.min(2.5, feet - (edge - MARGIN));
    if (back <= 0) return;
    root.x -= fx * back;
    root.z -= fz * back;
    root.y = heightAt(root.x, root.z);
  }

  /**
   * La sombra de la piedra en el mapa del sol (~4 cm por punto) salía
   * borrosa y temblaba al moverse ella o la zona de sombras. Cerca del
   * cuerpo la hace este mapa, nítida; en el del sol se aplasta a un punto
   * (si no, su mancha borrosa queda asomando alrededor: se toma la más
   * oscura de las dos). Lejos, la hace el del sol como antes.
   */
  private useRock(rock: THREE.Object3D): void {
    const m = rock as THREE.Mesh;
    if (this.rock === m || !m.isMesh) return;
    this.rock = m;
    m.layers.enable(BODY_LAYER);
    const bodyCam = this.light.shadow.camera;
    m.onBeforeShadow = (_r, _o, _c, shadowCamera) => {
      if (shadowCamera !== bodyCam && this.rockHere) m.modelViewMatrix.makeScale(0, 0, 0);
    };
  }

  /** Si la piedra (y por lo tanto su sombra: es la misma proyección) entra entera en el encuadre. */
  private rockInFrame(feet: THREE.Vector3, toSun: THREE.Vector3): boolean {
    const rock = this.rock;
    if (!rock) return false;
    const g = rock.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const r = g.boundingSphere!.radius * Math.max(rock.scale.x, rock.scale.y, rock.scale.z);
    // Ejes de la cámara de la luz (lookAt con "arriba" = +Y).
    _a.crossVectors(_u.set(0, 1, 0), toSun).normalize();
    _b.crossVectors(toSun, _a);
    rock.getWorldPosition(_t).sub(feet);
    const x = _t.dot(_a), y = _t.dot(_b), z = _t.dot(toSun);
    // Un poco de margen, y más para salir que para entrar: que no salte de
    // un mapa al otro en el borde.
    const m = r + (this.rockHere ? 0.05 : 0.2);
    return Math.abs(x) + m < BODY_FRAME.half && y - m > -BODY_FRAME.below && y + m < BODY_FRAME.above && z + r < BODY_LIGHT_DIST - BODY_NEAR;
  }

  /** La luz del cuerpo copia al sol: dirección, si hay sombra, y lo sigue. */
  private followSun(feet: THREE.Vector3): void {
    if (!this.sun) {
      this.group.parent?.traverse((o) => {
        if (!this.sun && (o as THREE.DirectionalLight).isDirectionalLight && o !== this.light) this.sun = o as THREE.DirectionalLight;
      });
    }
    const sun = this.sun;
    const L = this.light;
    // Prendida solo con la del sol: si quedara sola sería la sombra índice 0.
    L.castShadow = !!sun && sun.castShadow && sun.visible;
    // De noche el sol no redibuja su mapa (scene.ts); el del cuerpo, tampoco.
    L.shadow.autoUpdate = !!sun && sun.shadow.autoUpdate;
    if (!L.castShadow || !sun || !L.shadow.autoUpdate) {
      this.rockHere = false;
      return;
    }
    _v.subVectors(sun.position, sun.target.position).normalize();
    this.rockHere = this.rockInFrame(feet, _v);
    // El mapa se centra en los pies (el shader lo supone). Sin pasos de a un
    // punto del mapa: viaja con el cuerpo y su contorno no tiembla al caminar.
    L.target.position.copy(feet);
    L.position.copy(feet).addScaledVector(_v, BODY_LIGHT_DIST);
    // Para el borde (ver bodyShadow): la tangente de la altura del sol.
    const e = Math.asin(THREE.MathUtils.clamp(_v.y, 0.05, 0.995));
    L.shadow.radius = Math.min(10, Math.tan(e));
  }
}

/**
 * Hasta dónde, adelante (+) o detrás (−) de la cámara y medido en la mirada
 * horizontal (fx, fz), toca el suelo el rayo que baja `a` rad bajo el
 * horizonte. null si no lo toca en 40 m (lejos: no hace falta correr nada).
 */
function groundEdge(eye: THREE.Vector3, fx: number, fz: number, a: number): number | null {
  if (!terrainOrNull()) return null;
  const h = Math.cos(a), dy = -Math.sin(a);
  const above = (t: number) => eye.y + dy * t - heightAt(eye.x + fx * h * t, eye.z + fz * h * t);
  if (above(0) <= 0) return null;
  const STEP = 0.25;
  for (let t = STEP, prev = 0; t <= 40; prev = t, t += STEP) {
    if (above(t) > 0) continue;
    let lo = prev, hi = t;
    for (let i = 0; i < 6; i++) {
      const m = (lo + hi) / 2;
      if (above(m) > 0) lo = m;
      else hi = m;
    }
    return ((lo + hi) / 2) * h;
  }
  return null;
}
