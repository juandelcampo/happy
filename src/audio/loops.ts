// Utilidades para grabaciones de ambiente: bucles sin costura y nivel parejo.

/**
 * Un bucle sin salto: los últimos `fade` s se funden (igual potencia) con los
 * primeros, y el resultado es más corto en `fade`. Repetido, el final entra
 * en el comienzo sin clic ni cambio brusco de fondo.
 */
export function seamless(ctx: BaseAudioContext, src: AudioBuffer, fade = 1.5): AudioBuffer {
  const sr = src.sampleRate;
  const F = Math.min(Math.floor(fade * sr), Math.floor(src.length / 3));
  const N = src.length - F;
  const out = ctx.createBuffer(src.numberOfChannels, N, sr);
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const s = src.getChannelData(ch), d = out.getChannelData(ch);
    d.set(s.subarray(0, N));
    for (let i = 0; i < F; i++) {
      const a = (i / F) * Math.PI * 0.5;
      // Empieza con la cola de la grabación y termina en su comienzo.
      d[i] = s[N + i] * Math.cos(a) + s[i] * Math.sin(a);
    }
  }
  return out;
}

/** Ganancia que lleva el nivel medio (RMS) de la grabación a `db` dBFS. */
export function levelTo(buf: AudioBuffer, db: number): number {
  let sum = 0, n = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i += 4) {
      sum += d[i] * d[i];
      n++;
    }
  }
  const rms = Math.sqrt(sum / Math.max(1, n));
  return rms > 1e-6 ? 10 ** (db / 20) / rms : 0;
}
