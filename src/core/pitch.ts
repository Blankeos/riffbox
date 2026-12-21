import { newId, type Note } from "./types.ts";

export interface PitchFrame {
  timeSec: number;
  midi: number | null;
  frequency: number | null;
  confidence: number;
  rms: number;
}

export interface PitchAnalysisOptions {
  /** Song tempo; used to turn seconds into beats. */
  bpm: number;
  /** Beat position of the start of the audio (default 0). */
  startBeat?: number;
  /** Quantize note starts/lengths to this many beats. 0 disables quantization. */
  quantize?: number;
  maxNotes?: number;
}

function decimate(input: Float32Array, factor: number): Float32Array {
  const outLen = Math.floor(input.length / factor);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    for (let j = 0; j < factor; j++) sum += input[i * factor + j];
    out[i] = sum / factor;
  }
  return out;
}

/** YIN pitch tracker. Returns one frame roughly every 10 ms. */
export function detectPitch(mono: Float32Array, sampleRate: number): PitchFrame[] {
  const factor = Math.max(1, Math.floor(sampleRate / 11025));
  const sr = sampleRate / factor;
  const x = decimate(mono, factor);
  const W = 512;
  const hop = Math.max(1, Math.round(sr * 0.01));
  const minTau = Math.max(2, Math.floor(sr / 1000));
  const maxTau = Math.min(Math.floor(sr / 60), Math.floor(x.length / 3));
  if (maxTau <= minTau) return [];

  const d = new Float32Array(maxTau + 2);
  const cmnd = new Float32Array(maxTau + 2);
  const frames: PitchFrame[] = [];

  for (let start = 0; start + W + maxTau < x.length; start += hop) {
    let sum = 0;
    for (let i = 0; i < W; i++) sum += x[start + i] * x[start + i];
    const rms = Math.sqrt(sum / W);
    const timeSec = start / sr;
    if (rms < 0.008) {
      frames.push({ timeSec, midi: null, frequency: null, confidence: 0, rms });
      continue;
    }
    let running = 0;
    cmnd[0] = 1;
    d[0] = 0;
    for (let tau = 1; tau <= maxTau; tau++) {
      let diff = 0;
      for (let j = 0; j < W; j++) {
        const delta = x[start + j] - x[start + j + tau];
        diff += delta * delta;
      }
      d[tau] = diff;
      running += diff;
      cmnd[tau] = running > 1e-9 ? (diff * tau) / running : 1;
    }
    let tau = -1;
    let confidence = 0;
    const threshold = 0.16;
    for (let t = minTau; t < maxTau; t++) {
      if (cmnd[t] < threshold) {
        while (t + 1 < maxTau && cmnd[t + 1] < cmnd[t]) t++;
        tau = t;
        confidence = 1 - cmnd[t];
        break;
      }
    }
    if (tau < 0) {
      // Fall back to the best local minimum if it is strong enough.
      let best = minTau;
      for (let t = minTau + 1; t < maxTau; t++) if (cmnd[t] < cmnd[best]) best = t;
      if (cmnd[best] < 0.32 && best > minTau && best < maxTau) {
        tau = best;
        confidence = 1 - cmnd[best];
      }
    }
    if (tau < 0) {
      frames.push({ timeSec, midi: null, frequency: null, confidence: 0, rms });
      continue;
    }
    // Parabolic interpolation around tau.
    const y0 = cmnd[tau - 1];
    const y1 = cmnd[tau];
    const y2 = cmnd[tau + 1];
    const denom = y0 - 2 * y1 + y2;
    const shift = denom !== 0 ? (0.5 * (y0 - y2)) / denom : 0;
    const refined = tau + Math.max(-0.5, Math.min(0.5, shift));
    const freq = sr / refined;
    if (freq < 55 || freq > 1050) {
      frames.push({ timeSec, midi: null, frequency: null, confidence: 0, rms });
      continue;
    }
    const midi = 69 + 12 * Math.log2(freq / 440);
    frames.push({ timeSec, midi, frequency: freq, confidence, rms });
  }
  return frames;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

/**
 * Turn a hummed/sung recording into editable notes on the song grid.
 * Notes with the same pitch separated by tiny gaps are merged; blips are dropped.
 */
export function notesFromAudio(
  mono: Float32Array,
  sampleRate: number,
  opts: PitchAnalysisOptions,
): { notes: Note[]; frames: PitchFrame[] } {
  const frames = detectPitch(mono, sampleRate);
  const step = Math.max(0, opts.quantize ?? 0.25);
  const bpm = opts.bpm;
  const startBeat = opts.startBeat ?? 0;
  const beatSec = 60 / bpm;
  const hopSec = frames.length > 1 ? frames[1].timeSec - frames[0].timeSec : 0.01;

  // Smooth pitch: median over a 5-frame window, then round.
  const smoothed: (number | null)[] = frames.map((f, i) => {
    if (f.midi === null) return null;
    const window: number[] = [];
    for (let k = Math.max(0, i - 2); k <= Math.min(frames.length - 1, i + 2); k++) {
      const m = frames[k].midi;
      if (m !== null) window.push(m);
    }
    return window.length >= 2 ? median(window) : f.midi;
  });

  interface RawSeg {
    start: number;
    end: number;
    pitch: number;
    rmsSum: number;
    rmsCount: number;
  }
  const segments: RawSeg[] = [];
  let current: { start: number; end: number; pitches: number[]; rmsSum: number; rmsCount: number; lastFrame: number } | null = null;
  const close = () => {
    if (!current) return;
    const dur = current.end - current.start;
    if (dur >= 0.06) {
      const pitch = Math.round(median(current.pitches));
      segments.push({
        start: current.start,
        end: current.end,
        pitch,
        rmsSum: current.rmsSum,
        rmsCount: current.rmsCount,
      });
    }
    current = null;
  };

  for (let i = 0; i < frames.length; i++) {
    const m = smoothed[i];
    const frame = frames[i];
    if (m === null) {
      if (current && (i - current.lastFrame) * hopSec > 0.04) close();
      continue;
    }
    const rounded = Math.round(m);
    if (current) {
      const dominant = Math.round(median(current.pitches));
      const gap = (i - current.lastFrame) * hopSec;
      if (Math.abs(rounded - dominant) > 0.6 || gap > 0.14) {
        close();
      }
    }
    if (!current) {
      current = {
        start: frame.timeSec,
        end: frame.timeSec + hopSec,
        pitches: [m],
        rmsSum: 0,
        rmsCount: 0,
        lastFrame: i,
      };
    }
    current.end = frame.timeSec + hopSec;
    current.pitches.push(m);
    current.rmsSum += frame.rms;
    current.rmsCount += 1;
    current.lastFrame = i;
  }
  close();

  // Merge adjacent segments of the same pitch (center gap <= 60ms).
  const merged: RawSeg[] = [];
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (prev && prev.pitch === seg.pitch && seg.start - prev.end <= 0.07) {
      prev.end = seg.end;
      prev.rmsSum += seg.rmsSum;
      prev.rmsCount += seg.rmsCount;
    } else {
      merged.push({ ...seg });
    }
  }

  const notes: Note[] = [];
  for (const seg of merged) {
    const rawStart = startBeat + seg.start / beatSec;
    const rawEnd = startBeat + seg.end / beatSec;
    const rawLen = Math.max(0.05, rawEnd - rawStart);
    let start = rawStart;
    let length = rawLen;
    if (step > 0) {
      start = Math.round(rawStart / step) * step;
      const endQ = Math.round(rawEnd / step) * step;
      length = Math.max(step, endQ - start);
      if (length < step * 0.5) length = step;
    }
    const rms = seg.rmsCount ? seg.rmsSum / seg.rmsCount : 0.1;
    const velocity = Math.max(0.28, Math.min(1, 0.35 + rms * 3.2));
    notes.push({
      id: newId("n"),
      pitch: Math.max(36, Math.min(96, seg.pitch)),
      start: Math.max(0, Math.round(start * 1000) / 1000),
      length: Math.round(length * 1000) / 1000,
      velocity: Math.round(velocity * 100) / 100,
    });
    if (opts.maxNotes && notes.length >= opts.maxNotes) break;
  }
  // Resolve overlaps after quantization by trimming earlier notes.
  notes.sort((a, b) => a.start - b.start);
  for (let i = 0; i < notes.length - 1; i++) {
    const a = notes[i];
    const b = notes[i + 1];
    const maxLen = b.start - a.start;
    if (a.start + a.length > b.start && maxLen >= step) {
      a.length = Math.round(maxLen * 1000) / 1000;
    }
  }
  return { notes, frames };
}
