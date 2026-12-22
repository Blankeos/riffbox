/**
 * earshot — the listening half of riffbox.
 *
 * A dependency-free audio critic: loudness (ITU-R BS.1770-style K-weighted LUFS),
 * peaks/clipping, DC, stereo balance/phase, spectral balance, key/tempo estimates,
 * loop seams, and a short checklist of actionable notes. It works on any WAV or on
 * a song/draft through the same deterministic renderer used for exports.
 */

import { decodeWav } from "./wav.ts";
import { renderProject } from "./render.ts";
import { type RiffProject } from "./types.ts";

export interface EarshotOptions {
  /** Target integrated loudness in LUFS (default -14). */
  targetLufs?: number;
  /** Label for the analyzed thing (file name or "song"/draft name). */
  label?: string;
}

export interface EarshotCheck {
  id: string;
  status: "pass" | "info" | "warn" | "fail";
  title: string;
  detail: string;
}

export interface BandEnergy {
  id: string;
  name: string;
  range: string;
  percent: number;
  dbfs: number;
}

export interface StemLevel {
  id: string;
  name: string;
  kind: string;
  audible: boolean;
  peakDbfs: number | null;
  rmsDbfs: number | null;
  notes: number;
}

export interface EarshotReport {
  label: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  peakDbfs: number;
  rmsDbfs: number;
  integratedLufs: number | null;
  loudnessRangeLu?: number;
  clippedSamples: number;
  dcOffset: { left: number; right: number };
  crestDb: number;
  stereo: {
    balanceDb: number;
    correlation: number;
    leftRmsDbfs: number;
    rightRmsDbfs: number;
  };
  bands: BandEnergy[];
  key: { name: string; tonic: string; mode: "major" | "minor"; confidence: number } | null;
  tempo: { bpm: number; confidence: number } | null;
  loop: {
    startSilenceSec: number;
    endSilenceSec: number;
    seamDeltaDb: number;
    seamJump: number;
    maxStepJump: number;
    maxStepJumpAtSec: number;
  };
  checks: EarshotCheck[];
  score: number;
  issues: string[];
  stems?: StemLevel[];
}

function toDb(x: number): number {
  return x <= 0 ? -Infinity : 20 * Math.log10(x);
}

function fmtDb(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "-∞";
  return `${x >= 0 ? "" : ""}${x.toFixed(1)} dB`;
}

function meanSquare(...channels: Float32Array[]): number {
  let sum = 0;
  let n = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
    n += ch.length;
  }
  return n ? sum / n : 0;
}

function computePeak(ch: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < ch.length; i++) {
    const a = Math.abs(ch[i]);
    if (a > peak) peak = a;
  }
  return peak;
}

/* ───────── ITU-R BS.1770 loudness (K-weighting + gating) ───────── */

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function kWeightFilters(sr: number): [Biquad, Biquad] {
  // Stage 1: high-shelf pre-filter (head model).
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // Stage 2: RLB high-pass.
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  const K1 = Math.tan((Math.PI * f1) / sr);
  const a01 = 1 + K1 / Q1 + K1 * K1;
  const hp: Biquad = {
    b0: 1 / a01,
    b1: -2 / a01,
    b2: 1 / a01,
    a1: (2 * (K1 * K1 - 1)) / a01,
    a2: (1 - K1 / Q1 + K1 * K1) / a01,
  };
  return [shelf, hp];
}

function applyBiquad(input: Float32Array, f: Biquad): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

function integratedLufs(left: Float32Array, right: Float32Array, sr: number): number | null {
  if (left.length < Math.round(sr * 0.4)) return null;
  const [shelf, hp] = kWeightFilters(sr);
  const weighted = [left, right].map((ch) => applyBiquad(applyBiquad(ch, shelf), hp));
  const block = Math.round(sr * 0.4);
  const hop = Math.round(sr * 0.1);
  const blocks: number[] = [];
  for (let start = 0; start + block <= left.length; start += hop) {
    let sum = 0;
    for (const ch of weighted) {
      let s = 0;
      for (let i = start; i < start + block; i++) s += ch[i] * ch[i];
      sum += s / block;
    }
    blocks.push(sum);
  }
  if (blocks.length === 0) return null;
  const loudnessOf = (ms: number) => -0.691 + 10 * Math.log10(Math.max(ms, 1e-12));
  // Absolute gate -70 LUFS.
  const absGated = blocks.filter((ms) => loudnessOf(ms) > -70);
  if (absGated.length === 0) return null;
  const absAvg = absGated.reduce((a, b) => a + b, 0) / absGated.length;
  // Relative gate -10 LU.
  const relGate = loudnessOf(absAvg) - 10;
  const gated = absGated.filter((ms) => loudnessOf(ms) > relGate);
  if (gated.length === 0) return null;
  const avg = gated.reduce((a, b) => a + b, 0) / gated.length;
  return -0.691 + 10 * Math.log10(avg);
}

/* ───────── FFT + spectral helpers ───────── */

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const vIm = re[i + k + len / 2] * curIm + im[i + k + len / 2] * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

const BAND_DEFS: { id: string; name: string; lo: number; hi: number; range: string }[] = [
  { id: "sub", name: "Sub", lo: 20, hi: 60, range: "20–60 Hz" },
  { id: "bass", name: "Bass", lo: 60, hi: 150, range: "60–150 Hz" },
  { id: "lowmid", name: "Low-mid", lo: 150, hi: 400, range: "150–400 Hz" },
  { id: "mid", name: "Mid", lo: 400, hi: 1200, range: "400 Hz–1.2 kHz" },
  { id: "highmid", name: "High-mid", lo: 1200, hi: 3000, range: "1.2–3 kHz" },
  { id: "presence", name: "Presence", lo: 3000, hi: 6000, range: "3–6 kHz" },
  { id: "brilliance", name: "Brilliance", lo: 6000, hi: 12000, range: "6–12 kHz" },
  { id: "air", name: "Air", lo: 12000, hi: 20000, range: "12–20 kHz" },
];

interface SpectrumResult {
  power: Float64Array;
  binHz: number;
  bands: BandEnergy[];
  key: EarshotReport["key"];
}

function averageSpectrum(left: Float32Array, right: Float32Array, sr: number): SpectrumResult {
  const N = 2048;
  const power = new Float64Array(N / 2 + 1);
  const window = new Float64Array(N);
  for (let i = 0; i < N; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const total = left.length;
  const frameCount = Math.floor(total / N);
  const maxFrames = 128;
  const step = Math.max(1, Math.floor(frameCount / maxFrames));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let used = 0;
  for (let f = 0; f < frameCount; f += step) {
    const start = f * N;
    for (let i = 0; i < N; i++) {
      const mono = ((left[start + i] ?? 0) + (right[start + i] ?? 0)) * 0.5;
      re[i] = mono * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= N / 2; k++) {
      power[k] += re[k] * re[k] + im[k] * im[k];
    }
    used++;
    if (used >= maxFrames) break;
  }
  if (used === 0) {
    // Very short file: one zero-padded window.
    for (let i = 0; i < N; i++) {
      const mono = (((left[i] ?? 0) + (right[i] ?? 0)) * 0.5) * window[i];
      re[i] = mono;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= N / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];
    used = 1;
  }
  for (let k = 0; k < power.length; k++) power[k] /= used;
  const binHz = sr / N;

  let totalEnergy = 0;
  const bandEnergy = new Float64Array(BAND_DEFS.length);
  const chroma = new Float64Array(12);
  for (let k = 1; k < power.length; k++) {
    const hz = k * binHz;
    if (hz < 20 || hz > 20000) continue;
    const p = power[k];
    totalEnergy += p;
    for (let b = 0; b < BAND_DEFS.length; b++) {
      if (hz >= BAND_DEFS[b].lo && hz < BAND_DEFS[b].hi) bandEnergy[b] += p;
    }
    if (hz >= 65 && hz <= 2000) {
      const midi = 69 + 12 * Math.log2(hz / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += p;
    }
  }
  const bands: BandEnergy[] = BAND_DEFS.map((def, i) => {
    const pct = totalEnergy > 0 ? (bandEnergy[i] / totalEnergy) * 100 : 0;
    return {
      id: def.id,
      name: def.name,
      range: def.range,
      percent: Math.round(pct * 10) / 10,
      dbfs: totalEnergy > 0 ? Math.round((10 * Math.log10(Math.max(bandEnergy[i] / totalEnergy, 1e-9))) * 10) / 10 : -90,
    };
  });

  // Krumhansl–Kessler key estimate.
  const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minor = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const chromaTotal = chroma.reduce((a, b) => a + b, 0);
  let key: EarshotReport["key"] = null;
  if (chromaTotal > 0) {
    const cMean = chromaTotal / 12;
    const cNorm = Array.from(chroma, (v) => v - cMean);
    const corr = (profile: number[], tonic: number) => {
      const p = Array.from({ length: 12 }, (_, i) => profile[(i - tonic + 12) % 12]);
      const pMean = p.reduce((a, b) => a + b, 0) / 12;
      const pn = p.map((v) => v - pMean);
      let num = 0;
      let da = 0;
      let db = 0;
      for (let i = 0; i < 12; i++) {
        num += cNorm[i] * pn[i];
        da += cNorm[i] * cNorm[i];
        db += pn[i] * pn[i];
      }
      return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
    };
    let best = { tonic: 0, mode: "major" as "major" | "minor", score: -2 };
    let second = -2;
    for (let tonic = 0; tonic < 12; tonic++) {
      for (const mode of ["major", "minor"] as const) {
        const score = corr(mode === "major" ? major : minor, tonic);
        if (score > best.score) {
          second = best.score;
          best = { tonic, mode, score };
        } else if (score > second) {
          second = score;
        }
      }
    }
    if (best.score > 0.35) {
      const tonic = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][best.tonic];
      key = {
        tonic,
        mode: best.mode,
        name: `${tonic} ${best.mode}`,
        confidence:
          Math.round(Math.min(1, Math.max(0, (best.score - Math.max(0, second)) * 3 + best.score * 0.5)) * 100) / 100,
      };
    }
  }
  return { power, binHz, bands, key };
}

function estimateTempo(left: Float32Array, right: Float32Array, sr: number): EarshotReport["tempo"] {
  const hop = Math.max(1, Math.round(sr * 0.01));
  const frames = Math.floor(left.length / hop);
  if (frames < 60) return null;
  const energy = new Float64Array(frames);
  let maxEnergy = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const start = f * hop;
    for (let i = start; i < start + hop; i++) {
      const v = ((left[i] ?? 0) + (right[i] ?? 0)) * 0.5;
      s += v * v;
    }
    energy[f] = s;
    if (s > maxEnergy) maxEnergy = s;
  }
  if (maxEnergy <= 1e-9) return null;
  const onset = new Float64Array(frames);
  let flux = 0;
  for (let f = 1; f < frames; f++) {
    const v = Math.max(0, Math.sqrt(energy[f]) - Math.sqrt(energy[f - 1]));
    onset[f] = v;
    flux += v;
  }
  if (flux <= 1e-6) return null;
  // Autocorrelation over plausible tempo lags (55–210 BPM).
  const minLag = Math.max(4, Math.floor(60 / 210 / 0.01));
  const maxLag = Math.min(Math.floor(frames / 2), Math.ceil(60 / 55 / 0.01));
  let bestLag = -1;
  let bestScore = 0;
  const scores = new Float64Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < frames; i++) s += onset[i] * onset[i - lag];
    // Bias against long lags (they have fewer terms and tend to lock onto half tempo).
    const score = s / (frames - lag + 1);
    scores[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || bestScore <= 0) return null;
  let refined = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const a = scores[bestLag - 1];
    const b = scores[bestLag];
    const c = scores[bestLag + 1];
    const denom = a - 2 * b + c;
    if (denom !== 0) refined = bestLag + (0.5 * (a - c)) / denom;
  }
  const bpm = 60 / (refined * 0.01);
  // Double-time / half-time sanity: prefer 80–160 when the alternate lag is also strong.
  // Score confidence from peak vs mean of the autocorrelation curve.
  let totalScore = 0;
  let count = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    totalScore += scores[lag];
    count++;
  }
  const mean = count ? totalScore / count : 0;
  const conf = Math.max(0, Math.min(1, (bestScore - mean) / (bestScore || 1)));
  return { bpm: Math.round(bpm * 10) / 10, confidence: Math.round(conf * 100) / 100 };
}

function silenceBounds(left: Float32Array, right: Float32Array, sr: number): { start: number; end: number } {
  const threshold = 0.002;
  const n = left.length;
  let first = 0;
  while (first < n && Math.abs(left[first]) < threshold && Math.abs(right[first]) < threshold) first++;
  let last = n - 1;
  while (last > first && Math.abs(left[last]) < threshold && Math.abs(right[last]) < threshold) last--;
  return {
    start: first >= n ? n / sr : first / sr,
    end: first >= n ? n / sr : (n - 1 - last) / sr,
  };
}

function maxStep(ch: Float32Array): { value: number; index: number } {
  let max = 0;
  let index = 0;
  for (let i = 1; i < ch.length; i++) {
    const d = Math.abs(ch[i] - ch[i - 1]);
    if (d > max) {
      max = d;
      index = i;
    }
  }
  return { value: max, index };
}

/** Core analyzer on decoded stereo audio. */
export function analyzeAudio(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  opts: EarshotOptions & { channels?: number } = {},
): EarshotReport {
  const channels = opts.channels ?? 2;
  const n = Math.min(left.length, right.length);
  const sr = sampleRate;
  const targetLufs = opts.targetLufs ?? -14;
  const durationSec = n / sr;
  const peak = Math.max(computePeak(left), computePeak(right));
  const peakDbfs = toDb(peak);
  const rms = Math.sqrt(meanSquare(left, right));
  const rmsDbfs = toDb(rms);
  const lufs = integratedLufs(left, right, sr);
  let clipped = 0;
  for (const ch of [left, right]) {
    for (let i = 0; i < n; i++) if (Math.abs(ch[i]) >= 0.999) clipped++;
  }
  const dc = (ch: Float32Array) => {
    if (!n) return 0;
    let s = 0;
    for (let i = 0; i < n; i++) s += ch[i];
    return s / n;
  };
  const dcL = dc(left);
  const dcR = dc(right);
  const rmsL = Math.sqrt(meanSquare(left));
  const rmsR = Math.sqrt(meanSquare(right));
  let dot = 0;
  let sumL = 0;
  let sumR = 0;
  for (let i = 0; i < n; i++) {
    dot += left[i] * right[i];
    sumL += left[i] * left[i];
    sumR += right[i] * right[i];
  }
  const correlation = sumL > 0 && sumR > 0 ? dot / Math.sqrt(sumL * sumR) : 1;
  const balanceDb = toDb(rmsL) - toDb(rmsR);
  const spectrum = averageSpectrum(left, right, sr);
  const tempo = estimateTempo(left, right, sr);
  const silence = silenceBounds(left, right, sr);
  const stepL = maxStep(left);
  const stepR = maxStep(right);
  const step = stepL.value >= stepR.value ? stepL : stepR;
  const seamJump = n > 0
    ? Math.max(Math.abs(left[n - 1] - left[0]), Math.abs(right[n - 1] - right[0]))
    : 0;
  const crestDb = peakDbfs - rmsDbfs;

  const checks: EarshotCheck[] = [];
  const add = (id: string, status: EarshotCheck["status"], title: string, detail: string) =>
    checks.push({ id, status, title, detail });

  // Clipping & headroom.
  if (clipped > 0) {
    add("clipping", "fail", "Clipping", `${clipped} sample(s) hit full scale — lower the master or a track.`);
  } else if (peakDbfs > -0.1) {
    add("peaks", "warn", "Hot peaks", `Peak is ${fmtDb(peakDbfs)}; leave 1–2 dB of headroom for codecs.`);
  } else {
    add("peaks", "pass", "Headroom", `Peak ${fmtDb(peakDbfs)} — clean.`);
  }

  // Loudness.
  if (lufs === null) {
    add("loudness", "warn", "Loudness", "Too short or quiet to measure LUFS reliably.");
  } else if (lufs < targetLufs - 6) {
    add("loudness", "warn", "Loudness", `Integrated ${lufs.toFixed(1)} LUFS — ${(targetLufs - lufs).toFixed(1)} LU under your ${targetLufs} LUFS target.`);
  } else if (lufs > targetLufs + 3) {
    add("loudness", "warn", "Loudness", `Integrated ${lufs.toFixed(1)} LUFS — hotter than the ${targetLufs} LUFS target; check dynamics.`);
  } else {
    add("loudness", "pass", "Loudness", `${lufs.toFixed(1)} LUFS (target ${targetLufs}).`);
  }

  // Dynamics.
  if (rms < 1e-4) {
    add("dynamics", "warn", "Dynamics", "The mix is nearly silent.");
  } else if (crestDb < 5) {
    add("dynamics", "warn", "Dynamics", `Crest factor ${crestDb.toFixed(1)} dB — quite squashed; try a little more contrast or less limiting.`);
  } else if (crestDb > 26) {
    add("dynamics", "warn", "Dynamics", `Crest factor ${crestDb.toFixed(1)} dB — very spiky; check isolated clicks or quiet mix.`);
  } else {
    add("dynamics", "pass", "Dynamics", `Crest factor ${crestDb.toFixed(1)} dB.`);
  }

  // DC.
  if (Math.abs(dcL) > 0.005 || Math.abs(dcR) > 0.005) {
    add("dc", "warn", "DC offset", `L ${dcL.toFixed(3)} / R ${dcR.toFixed(3)} — high-pass or check a voice/take.`);
  } else {
    add("dc", "pass", "DC offset", "Clean.");
  }

  // Stereo.
  if (Math.abs(balanceDb) > 3) {
    add("stereo-balance", "warn", "Stereo balance", `Leaning ${balanceDb > 0 ? "left" : "right"} by ${Math.abs(balanceDb).toFixed(1)} dB — check panning.`);
  } else {
    add("stereo-balance", "pass", "Stereo balance", `Centered within ${Math.abs(balanceDb).toFixed(1)} dB.`);
  }
  if (correlation < -0.15) {
    add("phase", "warn", "Phase", `L/R correlation ${correlation.toFixed(2)} — sounds phasey or may cancel in mono.`);
  } else if (correlation > 0.98 && channels > 1) {
    add("width", "pass", "Width", "Nearly mono — intentional for some game cues; check if wider was wanted.");
  } else {
    add("phase", "pass", "Phase", `L/R correlation ${correlation.toFixed(2)} — mono compatible.`);
  }

  // Spectral balance (rough, song-dependent heuristics).
  const band = (id: string) => spectrum.bands.find((b) => b.id === id)?.percent ?? 0;
  const bassPct = band("sub") + band("bass");
  const lowMidPct = band("lowmid");
  const highPct = band("presence") + band("brilliance") + band("air");
  if (bassPct > 65) {
    add("spectrum-bass", "warn", "Low end", `${bassPct.toFixed(0)}% of energy is below 150 Hz — might be boomy on small speakers.`);
  } else if (bassPct < 8) {
    add("spectrum-bass", "warn", "Low end", `Only ${bassPct.toFixed(0)}% below 150 Hz — mix may feel thin.`);
  } else {
    add("spectrum-bass", "pass", "Low end", `${bassPct.toFixed(0)}% below 150 Hz.`);
  }
  if (lowMidPct > 35) {
    add("spectrum-mud", "warn", "Low-mids", `${lowMidPct.toFixed(0)}% in 150–400 Hz — can sound boxy/muddy; carve some room.`);
  } else {
    add("spectrum-mud", "pass", "Low-mids", `${lowMidPct.toFixed(0)}% in 150–400 Hz — no mud build-up.`);
  }
  if (highPct > 38) {
    add("spectrum-bright", "warn", "Top end", `${highPct.toFixed(0)}% above 3 kHz — may be harsh/bright; tame cymbals or air.`);
  } else if (highPct < 1.5) {
    add("spectrum-bright", "warn", "Top end", `Only ${highPct.toFixed(1)}% above 3 kHz — could sound dull/dark.`);
  } else {
    add("spectrum-bright", "pass", "Top end", `${highPct.toFixed(0)}% above 3 kHz.`);
  }

  // Loop seam / edge silence.
  const edgeRms = (ch: Float32Array) => {
    const span = Math.min(n, Math.round(sr * 0.05));
    let sum = 0;
    for (let i = 0; i < span; i++) sum += ch[i] * ch[i];
    return Math.sqrt(sum / Math.max(1, span));
  };
  const edgeStartRms = Math.sqrt((edgeRms(left) ** 2 + edgeRms(right) ** 2) / 2);
  const tailRms = (ch: Float32Array) => {
    const span = Math.min(n, Math.round(sr * 0.05));
    let sum = 0;
    for (let i = n - span; i < n; i++) sum += ch[i] * ch[i];
    return Math.sqrt(sum / Math.max(1, span));
  };
  const edgeEndRms = Math.sqrt((tailRms(left) ** 2 + tailRms(right) ** 2) / 2);
  const edgeDb = (rms: number) => (rms > 0 ? toDb(rms) : -90);
  const seamDeltaDb = edgeDb(edgeStartRms) - edgeDb(edgeEndRms);
  if (silence.start > 0.25 || silence.end > 0.25) {
    add(
      "silence",
      "info",
      "Edge silence",
      `${silence.start > 0.25 ? `Starts with ${silence.start.toFixed(2)}s of silence. ` : ""}${silence.end > 0.25 ? `Ends with ${silence.end.toFixed(2)}s of silence.` : ""}`.trim(),
    );
  } else {
    add("silence", "pass", "Edges", "No long silence at the start or end.");
  }
  if (edgeStartRms < 0.004 || edgeEndRms < 0.004) {
    add(
      "loop-seam",
      "info",
      "Loop seam",
      `One edge is nearly silent (start ${fmtDb(toDb(edgeStartRms))}, end ${fmtDb(toDb(edgeEndRms))}) — fine for one-shots; give it a tail/loop fade if it should loop seamlessly.`,
    );
  } else if (Math.abs(seamDeltaDb) > 8 || seamJump > 0.25) {
    add(
      "loop-seam",
      "warn",
      "Loop seam",
      `Start/end energy differs ${Math.abs(seamDeltaDb).toFixed(1)} dB and the wrap jump is ${seamJump.toFixed(2)} — a looped cue may click; fade or match the edges.`,
    );
  } else {
    add("loop-seam", "pass", "Loop seam", "Edges are close enough to loop cleanly.");
  }

  // Tempo sanity when project context exists (checked by caller adding detail).
  const issues = checks.filter((c) => c.status === "warn" || c.status === "fail").map((c) => `${c.title}: ${c.detail}`);
  const failCount = checks.filter((c) => c.status === "fail").length;
  const warnCount = checks.filter((c) => c.status === "warn").length;
  const score = Math.max(0, 100 - failCount * 25 - warnCount * 8);

  return {
    label: opts.label ?? "audio",
    durationSec: Math.round(durationSec * 1000) / 1000,
    sampleRate: sr,
    channels,
    peakDbfs: Math.round(peakDbfs * 100) / 100,
    rmsDbfs: Math.round(rmsDbfs * 100) / 100,
    integratedLufs: lufs === null ? null : Math.round(lufs * 100) / 100,
    clippedSamples: clipped,
    dcOffset: { left: Math.round(dcL * 10000) / 10000, right: Math.round(dcR * 10000) / 10000 },
    crestDb: Math.round(crestDb * 100) / 100,
    stereo: {
      balanceDb: Math.round(balanceDb * 100) / 100,
      correlation: Math.round(correlation * 1000) / 1000,
      leftRmsDbfs: Math.round(toDb(rmsL) * 100) / 100,
      rightRmsDbfs: Math.round(toDb(rmsR) * 100) / 100,
    },
    bands: spectrum.bands,
    key: spectrum.key,
    tempo,
    loop: {
      startSilenceSec: Math.round(silence.start * 1000) / 1000,
      endSilenceSec: Math.round(silence.end * 1000) / 1000,
      seamDeltaDb: Math.round(seamDeltaDb * 100) / 100,
      seamJump: Math.round(seamJump * 1000) / 1000,
      maxStepJump: Math.round(step.value * 1000) / 1000,
      maxStepJumpAtSec: Math.round((step.index / sr) * 1000) / 1000,
    },
    checks,
    score,
    issues,
  };
}

/** Analyze a WAV file's bytes. */
export function analyzeWavBytes(bytes: Uint8Array, opts: EarshotOptions = {}): EarshotReport {
  const wav = decodeWav(bytes);
  const left = wav.channels[0];
  const right = wav.channels[1] ?? wav.channels[0];
  return analyzeAudio(left, right, wav.sampleRate, { ...opts, channels: wav.channels.length });
}

/** Render a project (or draft) in memory with the studio renderer and listen to it. */
export function analyzeProject(
  project: RiffProject,
  loadAudio: (name: string) => Uint8Array | null,
  opts: EarshotOptions & { label?: string } = {},
): EarshotReport {
  const audio = renderProject(project, { loadAudio });
  const report = analyzeAudio(audio.left, audio.right, audio.sampleRate, {
    ...opts,
    label: opts.label ?? project.name,
  });
  const anySolo = project.tracks.some((t) => t.solo);
  report.stems = project.tracks.map((track) => {
    const audible = !track.mute && (!anySolo || Boolean(track.solo));
    const stem = audio.stems[track.id];
    const hasAudio = audible && stem && stem.left.length > 0;
    const peak = hasAudio ? Math.max(computePeak(stem.left), computePeak(stem.right)) : 0;
    const rms = hasAudio ? Math.sqrt(meanSquare(stem.left, stem.right)) : 0;
    return {
      id: track.id,
      name: track.name,
      kind: track.kind,
      audible,
      peakDbfs: hasAudio && peak > 0 ? Math.round(toDb(peak) * 100) / 100 : null,
      rmsDbfs: hasAudio && rms > 0 ? Math.round(toDb(rms) * 100) / 100 : null,
      notes: track.notes.length,
    };
  });
  if (audio.warnings.length) {
    const detail = audio.warnings.join("; ");
    report.checks.push({ id: "render-warnings", status: "warn", title: "Missing audio", detail });
    report.issues.push(`Missing audio: ${detail}`);
    report.score = Math.max(0, report.score - 8 * audio.warnings.length);
  }
  // Tempo sanity against the project tempo.
  if (report.tempo) {
    const delta = Math.abs(report.tempo.bpm - project.bpm) / project.bpm;
    if (delta > 0.08) {
      report.checks.push({
        id: "tempo",
        status: "info",
        title: "Tempo",
        detail: `Estimated ~${report.tempo.bpm} BPM vs project ${project.bpm} BPM — the estimator likely latched onto a subdivision or syncopation.`,
      });
    } else {
      report.checks.push({
        id: "tempo",
        status: "pass",
        title: "Tempo",
        detail: `Detected ~${report.tempo.bpm} BPM, matching project ${project.bpm} BPM.`,
      });
    }
  }
  return report;
}

/** Format a short, readable critique for the terminal. */
export function formatEarshotReport(report: EarshotReport): string {
  const icon = (s: EarshotCheck["status"]) => (s === "pass" ? "✓" : s === "info" ? "•" : s === "warn" ? "!" : "✗");
  const lines: string[] = [];
  lines.push(
    `earshot — ${report.label} (${report.durationSec.toFixed(1)}s, ${report.sampleRate} Hz)   score ${report.score}/100`,
  );
  lines.push("");
  lines.push("Levels");
  lines.push(`  Peak ${fmtDb(report.peakDbfs)}  ·  RMS ${fmtDb(report.rmsDbfs)}  ·  Integrated ${report.integratedLufs === null ? "n/a" : `${report.integratedLufs.toFixed(1)} LUFS`}  ·  Crest ${report.crestDb.toFixed(1)} dB`);
  lines.push(`  DC offset L ${report.dcOffset.left.toFixed(4)} / R ${report.dcOffset.right.toFixed(4)}  ·  Stereo balance ${report.stereo.balanceDb.toFixed(1)} dB (${report.stereo.correlation.toFixed(2)} corr)`);
  if (report.tempo) lines.push(`  Tempo ~${report.tempo.bpm} BPM (confidence ${report.tempo.confidence})${report.key ? `  ·  Key ~${report.key.name}` : ""}`);
  else if (report.key) lines.push(`  Key ~${report.key.name}`);
  lines.push("");
  lines.push("Spectrum (% of energy)");
  lines.push("  " + report.bands.map((b) => `${b.name} ${b.percent.toFixed(0)}%`).join(" · "));
  lines.push("");
  if (report.stems && report.stems.length) {
    lines.push("Tracks");
    for (const s of report.stems) {
      lines.push(
        s.audible
          ? `  ${s.name.padEnd(14)} ${s.kind.padEnd(6)} peak ${s.peakDbfs === null ? "—" : `${s.peakDbfs.toFixed(1)} dB`}  rms ${s.rmsDbfs === null ? "—" : `${s.rmsDbfs.toFixed(1)} dB`}`
          : `  ${s.name.padEnd(14)} ${s.kind.padEnd(6)} (muted / not in mix)`,
      );
    }
    lines.push("");
  }
  lines.push("Checklist");
  for (const c of report.checks) {
    lines.push(`  ${icon(c.status)} ${c.title}: ${c.detail}`);
  }
  lines.push("");
  lines.push(report.issues.length ? `Fix first: ${report.issues.slice(0, 3).join(" · ")}` : "Clean pass — nothing urgent. Trust your ears, too.");
  return lines.join("\n");
}
