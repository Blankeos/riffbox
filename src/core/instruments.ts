/**
 * Tiny deterministic synth engine — no samples, no Web Audio, just math.
 * The browser never synthesizes: the local server renders WAV with this engine,
 * so what you hear in the studio is exactly what exports sound like.
 */

import { DRUM_VOICES } from "./types.ts";

export type OscWave = "sine" | "triangle" | "saw" | "square";

export interface SynthPreset {
  id: string;
  name: string;
  blurb: string;
  wave: OscWave;
  wave2?: OscWave;
  detune?: number; // cents applied to osc2
  octave2?: number; // -1 / 1 shifts osc2
  sub?: number; // 0..1 sine one octave below osc1
  noise?: number; // 0..1 breath noise
  fmRatio?: number; // FM carrier when set
  fmIndex?: number;
  fmDecay?: number;
  attack: number;
  decay: number;
  sustain: number; // 0..1
  release: number;
  cutoff: number; // Hz
  cutoffEnv: number; // extra cutoff when key first hits (Hz)
  resonance?: number; // 0..1
  vibratoRate?: number; // Hz
  vibratoDepth?: number; // cents
  gain: number;
}

export const SYNTH_PRESETS: SynthPreset[] = [
  {
    id: "keys",
    name: "Soft keys",
    blurb: "Warm electric piano",
    wave: "sine",
    wave2: "triangle",
    octave2: 1,
    detune: 3,
    attack: 0.008,
    decay: 0.35,
    sustain: 0.42,
    release: 0.4,
    cutoff: 2400,
    cutoffEnv: 1400,
    gain: 0.32,
  },
  {
    id: "bass",
    name: "Analog bass",
    blurb: "Rounded saw with sub",
    wave: "saw",
    sub: 0.75,
    attack: 0.004,
    decay: 0.2,
    sustain: 0.55,
    release: 0.12,
    cutoff: 360,
    cutoffEnv: 700,
    resonance: 0.25,
    gain: 0.46,
  },
  {
    id: "lead",
    name: "Glass lead",
    blurb: "Bright square lead",
    wave: "square",
    wave2: "saw",
    detune: 7,
    attack: 0.008,
    decay: 0.18,
    sustain: 0.55,
    release: 0.22,
    cutoff: 2800,
    cutoffEnv: 2200,
    resonance: 0.3,
    vibratoRate: 5.4,
    vibratoDepth: 7,
    gain: 0.27,
  },
  {
    id: "pad",
    name: "Soft pad",
    blurb: "Slow detuned saws",
    wave: "saw",
    wave2: "saw",
    detune: -9,
    attack: 0.35,
    decay: 0.3,
    sustain: 0.78,
    release: 0.85,
    cutoff: 1050,
    cutoffEnv: 450,
    gain: 0.22,
  },
  {
    id: "pluck",
    name: "Nylon pluck",
    blurb: "Short bright picked note",
    wave: "triangle",
    wave2: "saw",
    detune: 4,
    noise: 0.05,
    attack: 0.003,
    decay: 0.22,
    sustain: 0.06,
    release: 0.28,
    cutoff: 2100,
    cutoffEnv: 2600,
    gain: 0.34,
  },
  {
    id: "bell",
    name: "FM bell",
    blurb: "Glassy chime",
    wave: "sine",
    fmRatio: 3.5,
    fmIndex: 2.4,
    fmDecay: 0.25,
    attack: 0.002,
    decay: 0.9,
    sustain: 0.0,
    release: 1.1,
    cutoff: 7200,
    cutoffEnv: 0,
    gain: 0.34,
  },
  {
    id: "strings",
    name: "Warm strings",
    blurb: "Slow bowed ensemble",
    wave: "saw",
    wave2: "saw",
    detune: -6,
    octave2: 1,
    attack: 0.16,
    decay: 0.18,
    sustain: 0.7,
    release: 0.55,
    cutoff: 1700,
    cutoffEnv: 700,
    vibratoRate: 5,
    vibratoDepth: 5,
    gain: 0.22,
  },
];

export const DRUM_KITS = [{ id: "studio", name: "Studio kit" }];

export function getPreset(id: string | undefined): SynthPreset {
  return SYNTH_PRESETS.find((p) => p.id === id) ?? SYNTH_PRESETS[0];
}

export function isKnownInstrument(kind: "synth" | "drums", id: string | undefined): boolean {
  if (kind === "synth") return SYNTH_PRESETS.some((p) => p.id === id);
  return DRUM_KITS.some((k) => k.id === id);
}

export function defaultInstrument(kind: "synth" | "drums"): string {
  return kind === "synth" ? "keys" : "studio";
}

/** Tiny deterministic PRNG for noise, seeded per note. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

function oscSample(wave: OscWave, phase: number, dt: number): number {
  switch (wave) {
    case "sine":
      return Math.sin(phase * Math.PI * 2);
    case "triangle":
      return (2 / Math.PI) * Math.asin(Math.sin(phase * Math.PI * 2));
    case "saw":
      return 2 * phase - 1 - polyBlep(phase, dt);
    case "square": {
      const naive = phase < 0.5 ? 1 : -1;
      return naive + polyBlep(phase, dt) - polyBlep((phase + 0.5) % 1, dt);
    }
  }
}

/**
 * Render one synth note into a fresh mono buffer (includes release tail).
 * Deterministic for the same inputs.
 */
export function renderSynthNote(
  preset: SynthPreset,
  pitch: number,
  durationSec: number,
  velocity: number,
  sampleRate: number,
): Float32Array {
  const attack = Math.max(0.001, preset.attack);
  const decay = Math.max(0.001, preset.decay);
  const release = Math.max(0.01, preset.release);
  const hold = Math.max(0.02, durationSec);
  const total = hold + release;
  const n = Math.max(1, Math.ceil(total * sampleRate));
  const out = new Float32Array(n);

  const baseFreq = 440 * Math.pow(2, (pitch - 69) / 12);
  const freq2 = preset.wave2 ? baseFreq * Math.pow(2, ((preset.detune ?? 0) / 100 + (preset.octave2 ?? 0) * 12) / 12) : 0;
  const subFreq = baseFreq / 2;
  const nyquistSafe = sampleRate * 0.45;
  const f1 = Math.min(baseFreq, nyquistSafe);
  const f2 = Math.min(freq2 || 1, nyquistSafe);
  const fsub = Math.min(subFreq, nyquistSafe);
  const dt1 = f1 / sampleRate;
  const dt2 = f2 / sampleRate;
  const dtsub = fsub / sampleRate;

  const rand = mulberry32((pitch * 2654435761) ^ Math.round(total * 1000));
  const velScale = Math.pow(Math.max(0, Math.min(1, velocity)), 1.35);
  const amp = preset.gain * (0.35 + 0.65 * velScale);

  let ph1 = 0;
  let ph2 = 0.25;
  let phSub = 0;
  let fmPh = 0;

  // State-variable lowpass.
  let low = 0;
  let band = 0;
  const damp = 0.5 + (preset.resonance ?? 0) * 0.35;

  // Envelope at release start.
  let releaseFrom = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let env: number;
    if (t < attack) env = t / attack;
    else if (t < attack + decay) env = 1 - (1 - preset.sustain) * ((t - attack) / decay);
    else if (t <= hold) env = preset.sustain;
    else {
      if (releaseFrom === 0) {
        const atHold = Math.min(1, preset.sustain + (1 - preset.sustain) * Math.max(0, 1 - Math.max(0, hold - attack) / decay));
        releaseFrom = Math.max(0.0001, atHold);
      }
      const rt = (t - hold) / release;
      env = releaseFrom * Math.pow(1 - Math.min(1, rt), 2.2);
    }

    // Vibrato fades in after the attack so starts stay in tune.
    let f1v = f1;
    let f2v = f2;
    if (preset.vibratoDepth && preset.vibratoRate) {
      const depth = (preset.vibratoDepth / 1200) * Math.min(1, Math.max(0, (t - 0.1) / 0.25));
      const mult = Math.pow(2, depth * Math.sin(t * preset.vibratoRate * Math.PI * 2));
      f1v *= mult;
      f2v *= mult;
    }
    const dt1v = f1v / sampleRate;
    const dt2v = f2v / sampleRate;

    let s: number;
    if (preset.fmRatio) {
      const fmEnv = Math.exp(-t / Math.max(0.01, preset.fmDecay ?? 0.3));
      fmPh += f1v / sampleRate;
      s = Math.sin(ph1 * Math.PI * 2 + (preset.fmIndex ?? 1) * fmEnv * Math.sin(fmPh * preset.fmRatio * Math.PI * 2));
      ph1 = (ph1 + dt1v) % 1;
    } else {
      s = oscSample(preset.wave, ph1, dt1v);
      ph1 = (ph1 + dt1v) % 1;
      if (preset.wave2) {
        const s2 = oscSample(preset.wave2, ph2, dt2v);
        s = s * 0.62 + s2 * 0.38;
        ph2 = (ph2 + dt2v) % 1;
      }
    }
    if (preset.sub) {
      s += Math.sin(phSub * Math.PI * 2) * preset.sub;
      phSub = (phSub + dtsub) % 1;
    }
    if (preset.noise) {
      s += (rand() * 2 - 1) * preset.noise;
    }

    // Filter with envelope on cutoff.
    const cutoff = Math.min(
      sampleRate * 0.42,
      Math.max(60, preset.cutoff + preset.cutoffEnv * env * env),
    );
    const f = 2 * Math.sin((Math.PI * cutoff) / sampleRate);
    // SVF (Chamberlin), safe for f < 1.
    const fc = Math.min(1.2, f);
    low += fc * band;
    const high = s - low - damp * band;
    band += fc * high;
    out[i] = low * env * amp;
  }
  return out;
}

/** Render one drum hit, deterministic per pitch. */
export function renderDrumHit(pitch: number, velocity: number, sampleRate: number): Float32Array {
  const voice = DRUM_VOICES.find((v) => v.pitch === pitch);
  const vel = Math.pow(Math.max(0, Math.min(1, velocity)), 1.25);
  const rand = mulberry32((pitch * 977 + 13) >>> 0);
  const noise = () => rand() * 2 - 1;

  const id = voice?.id ?? "hat";
  const lengths: Record<string, number> = {
    kick: 0.55,
    snare: 0.32,
    clap: 0.36,
    rim: 0.12,
    hat: 0.09,
    openhat: 0.45,
    "tom-low": 0.45,
    "tom-mid": 0.4,
    "tom-high": 0.36,
    crash: 1.3,
    ride: 0.7,
  };
  const len = lengths[id] ?? 0.25;
  const n = Math.ceil(len * sampleRate);
  const out = new Float32Array(n);

  let phase = 0;
  let phase2 = 0;
  let prevNoise = 0;
  let hp = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let s = 0;
    switch (id) {
      case "kick": {
        const f = 44 + 120 * Math.exp(-t / 0.032);
        phase += f / sampleRate;
        const body = Math.sin(phase * Math.PI * 2) * Math.exp(-t / 0.24);
        const click = noise() * Math.exp(-t / 0.003) * 0.35;
        s = Math.tanh((body + click) * 1.6) * 0.85;
        break;
      }
      case "snare": {
        const nz = noise();
        const hpN = nz - prevNoise;
        prevNoise = nz;
        phase += 188 / sampleRate;
        phase2 += 330 / sampleRate;
        const tone = Math.sin(phase * Math.PI * 2) * 0.5 + Math.sin(phase2 * Math.PI * 2) * 0.2;
        s = tone * Math.exp(-t / 0.07) * 0.65 + hpN * Math.exp(-t / 0.115) * 0.5;
        break;
      }
      case "clap": {
        const bursts = [
          Math.exp(-Math.max(0, t - 0.0) / 0.012),
          Math.exp(-Math.max(0, t - 0.012) / 0.012),
          Math.exp(-Math.max(0, t - 0.024) / 0.012),
          Math.exp(-Math.max(0, t - 0.036) / 0.12),
        ];
        const env = Math.max(...bursts, 0);
        const nz = noise();
        const bp = nz - prevNoise * 0.7;
        prevNoise = nz;
        s = bp * env * 0.55;
        break;
      }
      case "rim": {
        phase += 820 / sampleRate;
        const nz = noise();
        s = (Math.sin(phase * Math.PI * 2) * 0.6 + nz * 0.4) * Math.exp(-t / 0.018) * 0.75;
        break;
      }
      case "hat":
      case "openhat": {
        const decay = id === "hat" ? 0.032 : 0.22;
        const nz = noise();
        // Chebyshev-ish high-pass: difference + current.
        hp = (nz - prevNoise) * 0.5 + hp * 0.25;
        prevNoise = nz;
        s = hp * Math.exp(-t / decay) * (id === "hat" ? 0.38 : 0.32);
        break;
      }
      case "tom-low":
      case "tom-mid":
      case "tom-high": {
        const base = id === "tom-low" ? 112 : id === "tom-mid" ? 150 : 196;
        const f = base * 0.55 + base * 0.6 * Math.exp(-t / 0.08);
        phase += f / sampleRate;
        s = Math.sin(phase * Math.PI * 2) * Math.exp(-t / 0.2) * 0.7;
        break;
      }
      case "crash": {
        const nz = noise();
        hp = (nz - prevNoise) * 0.55 + hp * 0.2;
        prevNoise = nz;
        const shimmer = Math.sin(t * Math.PI * 2 * 3100) * 0.08 + Math.sin(t * Math.PI * 2 * 4700) * 0.05;
        s = (hp * 0.9 + shimmer) * Math.exp(-t / 0.55) * 0.3;
        break;
      }
      case "ride": {
        const nz = noise();
        const ping = Math.sin(t * Math.PI * 2 * 3300) * 0.5 + Math.sin(t * Math.PI * 2 * 4410) * 0.25;
        s = (ping + nz * 0.15) * Math.exp(-t / 0.33) * 0.26;
        break;
      }
    }
    const fade = i > n - 200 ? (n - i) / 200 : 1;
    out[i] = s * vel * fade;
  }
  return out;
}
