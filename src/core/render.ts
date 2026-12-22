import { decodeWav, resampleMono } from "./wav.ts";
import { getPreset, renderDrumHit, renderSynthNote } from "./instruments.ts";
import { SAMPLE_RATE, songLengthBeats, type RiffProject, type Track } from "./types.ts";

export interface RenderOptions {
  /** Render only this beat range (defaults to the whole song). */
  fromBeat?: number;
  toBeat?: number;
  sampleRate?: number;
  /** Resolve a clip's `audio` filename to WAV bytes. */
  loadAudio?: (name: string) => Uint8Array | null;
  /** Include master space effect (default true). */
  master?: boolean;
}

export interface RenderedAudio {
  sampleRate: number;
  /** Stereo channels. */
  left: Float32Array;
  right: Float32Array;
  durationSec: number;
  /** Stereo mix per track id. */
  stems: Record<string, { left: Float32Array; right: Float32Array }>;
  warnings: string[];
}

type AudioCache = Map<string, { channels: Float32Array[]; sampleRate: number } | null>;

function addWithPan(
  destL: Float32Array,
  destR: Float32Array,
  src: Float32Array,
  startSample: number,
  gainL: number,
  gainR: number,
): void {
  const n = Math.min(src.length, destL.length - startSample);
  for (let i = Math.max(0, -startSample); i < n; i++) {
    const v = src[i];
    destL[startSample + i] += v * gainL;
    destR[startSample + i] += v * gainR;
  }
}

function panGains(pan: number): { l: number; r: number } {
  const p = Math.max(-1, Math.min(1, pan));
  const angle = ((p + 1) * Math.PI) / 4;
  return { l: Math.cos(angle) * Math.SQRT2, r: Math.sin(angle) * Math.SQRT2 };
}

/** Render one track (stereo) without master effects. */
export function renderTrack(
  project: RiffProject,
  track: Track,
  lengthSamples: number,
  sampleRate: number,
  beatOffset: number,
  loadAudio: (name: string) => Uint8Array | null,
  cache: AudioCache,
): { left: Float32Array; right: Float32Array; warnings: string[] } {
  const left = new Float32Array(lengthSamples);
  const right = new Float32Array(lengthSamples);
  const warnings = new Set<string>();
  const beatSec = 60 / project.bpm;
  const { l: panL, r: panR } = panGains(track.pan ?? 0);
  const vol = Math.max(0, track.volume ?? 1);
  const swing = Math.max(0, Math.min(0.5, project.swing ?? 0));
  const fromSec = beatOffset * beatSec;

  if (track.kind === "synth") {
    const preset = getPreset(track.instrument);
    for (const note of track.notes) {
      let startBeat = note.start;
      // Swing off-beat 8ths a touch.
      const frac = startBeat - Math.floor(startBeat);
      if (swing > 0 && Math.abs(frac - 0.5) < 0.01) startBeat += swing * 0.5;
      const startSec = startBeat * beatSec - fromSec;
      const startSample = Math.round(startSec * sampleRate);
      if (startSample >= lengthSamples || startSample + 200 < 0) continue;
      const durSec = Math.max(0.02, note.length * beatSec);
      const voice = renderSynthNote(preset, note.pitch, durSec, note.velocity, sampleRate);
      addWithPan(left, right, voice, startSample, panL * vol, panR * vol);
    }
  } else if (track.kind === "drums") {
    for (const note of track.notes) {
      let startBeat = note.start;
      const frac = startBeat - Math.floor(startBeat);
      if (swing > 0 && Math.abs(frac - 0.5) < 0.01) startBeat += swing * 0.5;
      const startSec = startBeat * beatSec - fromSec;
      const startSample = Math.round(startSec * sampleRate);
      if (startSample >= lengthSamples || startSample + 100 < 0) continue;
      const hit = renderDrumHit(note.pitch, note.velocity, sampleRate);
      addWithPan(left, right, hit, startSample, panL * vol, panR * vol);
    }
  } else {
    for (const clip of track.clips ?? []) {
      if (!clip.audio) continue;
      let decoded = cache.get(clip.audio);
      if (decoded === undefined) {
        const bytes = loadAudio(clip.audio);
        if (!bytes) {
          warnings.add(`audio/${clip.audio} is missing`);
          decoded = null;
        } else {
          try {
            const wav = decodeWav(bytes);
            decoded = { channels: wav.channels, sampleRate: wav.sampleRate };
          } catch (err) {
            warnings.add(`audio/${clip.audio}: ${(err as Error).message}`);
            decoded = null;
          }
        }
        cache.set(clip.audio, decoded);
      }
      if (!decoded) continue;
      const offsetSamples = Math.round((clip.offset ?? 0) * decoded.sampleRate);
      const available = Math.max(0, decoded.channels[0].length - offsetSamples);
      const timelineSec = clip.length !== undefined
        ? Math.max(0, clip.length * beatSec)
        : available / decoded.sampleRate;
      const frames = Math.max(0, Math.min(available, Math.round(timelineSec * decoded.sampleRate)));
      const startSample = Math.round((clip.start * beatSec - fromSec) * sampleRate);
      const clipGain = (clip.gain ?? 1) * vol;
      const srcL = decoded.channels[0];
      const srcR = decoded.channels[1] ?? decoded.channels[0];
      // Build mono once, resample if needed.
      const mono = new Float32Array(decoded.channels[0].length);
      for (const ch of decoded.channels) {
        const w = 1 / decoded.channels.length;
        for (let i = 0; i < mono.length; i++) mono[i] += ch[i] * w;
      }
      void srcL;
      void srcR;
      void frames;
      const resampled = decoded.sampleRate === sampleRate
        ? mono
        : resampleMono(mono, decoded.sampleRate, sampleRate);
      const startResampled = Math.round(clip.offset ? clip.offset * sampleRate : 0);
      const endResampled = clip.length !== undefined
        ? Math.min(resampled.length, startResampled + Math.round(clip.length * beatSec * sampleRate))
        : resampled.length;
      if (endResampled <= startResampled) continue;
      const slice = resampled.subarray(startResampled, endResampled);
      addWithPan(left, right, slice, startSample, panL * clipGain, panR * clipGain);
    }
  }
  return { left, right, warnings: [...warnings] };
}

function applySpace(
  left: Float32Array,
  right: Float32Array,
  project: RiffProject,
  sampleRate: number,
): void {
  const space = Math.max(0, Math.min(1, project.master.space ?? 0));
  if (space <= 0.001) return;
  const delaySamples = Math.max(1, Math.round((60 / project.bpm) * 0.75 * sampleRate));
  const feedback = 0.28 + space * 0.12;
  const wet = 0.16 + space * 0.2;
  // Ping-pong delay into the opposite channel, filtered once.
  const bufL = new Float32Array(left.length);
  const bufR = new Float32Array(right.length);
  let dampL = 0;
  let dampR = 0;
  for (let i = 0; i < left.length; i++) {
    const dl = i >= delaySamples ? bufR[i - delaySamples] : 0;
    const dr = i >= delaySamples ? bufL[i - delaySamples] : 0;
    dampL += 0.55 * (dl - dampL);
    dampR += 0.55 * (dr - dampR);
    bufL[i] = left[i] + dampL * feedback;
    bufR[i] = right[i] + dampR * feedback;
    left[i] += dampR * wet;
    right[i] += dampL * wet;
  }
}

/** Render a project to stereo audio (used for playback and WAV export). */
export function renderProject(project: RiffProject, opts: RenderOptions = {}): RenderedAudio {
  const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
  const beatSec = 60 / project.bpm;
  const fromBeat = opts.fromBeat ?? 0;
  const toBeat = opts.toBeat ?? songLengthBeats(project);
  const durationSec = Math.max(0.05, (toBeat - fromBeat) * beatSec);
  // A little tail so releases and reverb don't get chopped abruptly.
  const tailSec = 0.65;
  const lengthSamples = Math.ceil((durationSec + tailSec) * sampleRate);
  const loadAudio = opts.loadAudio ?? (() => null);
  const cache: AudioCache = new Map();
  const warnings = new Set<string>();

  const left = new Float32Array(lengthSamples);
  const right = new Float32Array(lengthSamples);
  const stems: RenderedAudio["stems"] = {};

  const anySolo = project.tracks.some((t) => t.solo);
  for (const track of project.tracks) {
    const audible = !track.mute && (!anySolo || track.solo);
    if (!audible) {
      stems[track.id] = { left: new Float32Array(0), right: new Float32Array(0) };
      continue;
    }
    const r = renderTrack(
      project,
      track,
      lengthSamples,
      sampleRate,
      fromBeat,
      loadAudio,
      cache,
    );
    r.warnings.forEach((w) => warnings.add(w));
    let audibleOutput = false;
    for (let i = 0; i < lengthSamples; i++) {
      if (r.left[i] !== 0 || r.right[i] !== 0) {
        audibleOutput = true;
        break;
      }
    }
    if (!audibleOutput) {
      stems[track.id] = { left: new Float32Array(0), right: new Float32Array(0) };
      continue;
    }
    stems[track.id] = { left: r.left, right: r.right };
    for (let i = 0; i < lengthSamples; i++) {
      left[i] += r.left[i];
      right[i] += r.right[i];
    }
  }

  const masterVol = Math.max(0, project.master.volume ?? 1);
  for (let i = 0; i < lengthSamples; i++) {
    left[i] *= masterVol;
    right[i] *= masterVol;
  }
  if (opts.master !== false) applySpace(left, right, project, sampleRate);

  // Gentle safety saturation around 0.9 so hard stacks don't clip harshly.
  const soft = (x: number) => {
    const ax = Math.abs(x);
    if (ax <= 0.85) return x;
    const over = (ax - 0.85) / 0.15;
    const mapped = 0.85 + 0.13 * Math.tanh(over);
    return Math.sign(x) * mapped;
  };
  for (let i = 0; i < lengthSamples; i++) {
    left[i] = soft(left[i]);
    right[i] = soft(right[i]);
  }

  return { sampleRate, left, right, durationSec, stems, warnings: [...warnings] };
}
