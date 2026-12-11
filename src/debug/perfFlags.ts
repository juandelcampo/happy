// Interruptores de las optimizaciones, para medirlas prendidas y apagadas en
// la misma corrida (tools/perf-ab.mjs). Todo prendido es como juega el público.

export const PERF_FLAGS = {
  /** Rayos contra la piedra con grilla (world/fastRaycast.ts). */
  fastRaycast: true,
  /** Las lajas en bloques que se descartan fuera de cuadro (world/scene.ts). */
  outcropCulling: true,
  /** Los bloques lejanos del suelo en una malla por cuadrado (world/terrainMesh.ts). */
  terrainMerge: true,
  /** Las luces a intensidad 0 no se calculan en los sombreadores (render/darkLights.ts). Se lee al cargar. */
  skipDarkLights: true,
  /** El suelo se dibuja al final, y el desierto después: lo que tapa la piedra no se calcula (world/terrainMesh.ts). */
  groundLast: true,
};

// Para medir lo que se decide al cargar: ?perfoff=skipDarkLights,terrainMerge
if (import.meta.env?.DEV && typeof location !== 'undefined') {
  const off = new URLSearchParams(location.search).get('perfoff');
  for (const k of off ? off.split(',') : []) if (k in PERF_FLAGS) (PERF_FLAGS as Record<string, boolean>)[k] = false;
}
