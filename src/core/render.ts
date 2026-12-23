import { decodeWav, toMono } from "./wav.ts";
import { getPreset, renderDrumHit, renderSynthNote } from "./instruments.ts";
import { SAMPLE_RATE, songLengthBeats, type RiffProject, type Track } from "./types.ts";

/** Extra time after the last bar so releases and echo aren't chopped. */
const TAIL_SEC = 0.65;

export interface RenderOptions {
  sampleRate?: number;
  /** Resolve a clip's `audio` filename to WAV bytes. */
  loadAudio?: (name: string) => Uint8Array | null;
}

export interface RenderedAudio {
  sampleRate: number;
  /** Stereo channels. */
  left: Float32Array;
  right: Float32Array;
  /** Song length, without the release tail. */
  durationSec: number;
  /** Stereo mix per track id. */
  stems: Record<string, { left: Float32Array; right: Float32Array }>;
  warnings: string[];
}

/** Mono clip audio at the render sample rate; null when it could not be read. */
type AudioCache = Map<string, Float32Array | null>;

function addWithPan(
  destL: Float32Array,
  destR: Float32Array,
  src: Float32Array,
  startSample: number,
  gainL: number,
  gainR: number,
): void {
  const n = Math.min(src.length, destL.length - startSample);
  for (let i = 0; i < n; i++) {
    const v = src[i];
    destL[startSample + i] += v * gainL;
    destR[startSample + i] += v * gainR;
  }
}

function panGains(pan: number): { l: number; r: number } {
  const angle = ((pan + 1) * Math.PI) / 4;
  return { l: Math.cos(angle) * Math.SQRT2, r: Math.sin(angle) * Math.SQRT2 };
}

/** Render one track (stereo) without master effects. */
function renderTrack(
  project: RiffProject,
  track: Track,
  lengthSamples: number,
  sampleRate: number,
  loadAudio: (name: string) => Uint8Array | null,
  cache: AudioCache,
  warnings: Set<string>,
): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(lengthSamples);
  const right = new Float32Array(lengthSamples);
  const beatSec = 60 / project.bpm;
  const pan = panGains(track.pan);
  const place = (mono: Float32Array, startBeat: number, gain: number) => {
    addWithPan(left, right, mono, Math.round(startBeat * beatSec * sampleRate), pan.l * gain, pan.r * gain);
  };

  if (track.kind === "audio") {
    for (const clip of track.clips ?? []) {
      if (!clip.audio) continue;
      let mono = cache.get(clip.audio);
      if (mono === undefined) {
        mono = null;
        const bytes = loadAudio(clip.audio);
        if (!bytes) warnings.add(`audio/${clip.audio} is missing`);
        else {
          try {
            mono = toMono(decodeWav(bytes), sampleRate);
          } catch (err) {
            warnings.add(`audio/${clip.audio}: ${(err as Error).message}`);
          }
        }
        cache.set(clip.audio, mono);
      }
      if (!mono) continue;
      const from = Math.round((clip.offset ?? 0) * sampleRate);
      const to = clip.length === undefined ? mono.length : from + Math.round(clip.length * beatSec * sampleRate);
      place(mono.subarray(from, to), clip.start, (clip.gain ?? 1) * track.volume);
    }
    return { left, right };
  }

  const preset = getPreset(track.instrument);
  // Loops repeat the same few notes, and a voice depends only on these three values.
  const voices = new Map<string, Float32Array>();
  for (const note of track.notes) {
    // Swing delays off-beat 8ths.
    const offBeat = Math.abs(note.start - Math.floor(note.start) - 0.5) < 0.01;
    const start = offBeat ? note.start + (project.swing ?? 0) * 0.5 : note.start;
    if (start * beatSec * sampleRate >= lengthSamples) continue;
    const key = `${note.pitch} ${note.length} ${note.velocity}`;
    let voice = voices.get(key);
    if (!voice) {
      voice =
        track.kind === "drums"
          ? renderDrumHit(note.pitch, note.velocity, sampleRate)
          : renderSynthNote(preset, note.pitch, note.length * beatSec, note.velocity, sampleRate);
      voices.set(key, voice);
    }
    place(voice, start, track.volume);
  }
  return { left, right };
}

function applySpace(
  left: Float32Array,
  right: Float32Array,
  project: RiffProject,
  sampleRate: number,
): void {
  const space = project.master.space ?? 0;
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

/** Gentle saturation above 0.85 so hard stacks don't clip harshly. */
function softClip(x: number): number {
  const ax = Math.abs(x);
  if (ax <= 0.85) return x;
  return Math.sign(x) * (0.85 + 0.13 * Math.tanh((ax - 0.85) / 0.15));
}

/** Render a project to stereo audio (used for playback and WAV export). */
export function renderProject(project: RiffProject, opts: RenderOptions = {}): RenderedAudio {
  const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
  const durationSec = songLengthBeats(project) * (60 / project.bpm);
  const lengthSamples = Math.ceil((durationSec + TAIL_SEC) * sampleRate);
  const loadAudio = opts.loadAudio ?? (() => null);
  const cache: AudioCache = new Map();
  const warnings = new Set<string>();

  const left = new Float32Array(lengthSamples);
  const right = new Float32Array(lengthSamples);
  const stems: RenderedAudio["stems"] = {};
  const emptyStem = () => ({ left: new Float32Array(0), right: new Float32Array(0) });

  const anySolo = project.tracks.some((t) => t.solo);
  for (const track of project.tracks) {
    stems[track.id] = emptyStem();
    if (track.mute || (anySolo && !track.solo)) continue;
    const stem = renderTrack(project, track, lengthSamples, sampleRate, loadAudio, cache, warnings);
    if (!stem.left.some((v) => v !== 0) && !stem.right.some((v) => v !== 0)) continue;
    stems[track.id] = stem;
    for (let i = 0; i < lengthSamples; i++) {
      left[i] += stem.left[i];
      right[i] += stem.right[i];
    }
  }

  const masterVol = project.master.volume;
  for (let i = 0; i < lengthSamples; i++) {
    left[i] *= masterVol;
    right[i] *= masterVol;
  }
  applySpace(left, right, project, sampleRate);
  for (let i = 0; i < lengthSamples; i++) {
    left[i] = softClip(left[i]);
    right[i] = softClip(right[i]);
  }

  return { sampleRate, left, right, durationSec, stems, warnings: [...warnings] };
}
