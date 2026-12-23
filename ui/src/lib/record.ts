/** Helpers for voice capture. */

export function concatFloat32(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function rmsOf(frame: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / Math.max(1, frame.length));
}

/** Quick autocorrelation pitch readout for the live meter (not the saved analysis). */
export function quickPitch(frame: Float32Array, sampleRate: number): number | null {
  const rms = rmsOf(frame);
  if (rms < 0.012) return null;
  const minLag = Math.floor(sampleRate / 900);
  const maxLag = Math.min(Math.floor(sampleRate / 70), Math.floor(frame.length / 2));
  let bestLag = -1;
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const n = frame.length - lag;
    for (let i = 0; i < n; i += 2) corr += frame[i] * frame[i + lag];
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (bestLag < 0) return null;
  const freq = sampleRate / bestLag;
  if (freq < 55 || freq > 1000) return null;
  return 69 + 12 * Math.log2(freq / 440);
}
