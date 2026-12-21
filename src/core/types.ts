/**
 * riffbox project format — one song is one JSON document on disk.
 *
 * Everything about a song is human-readable JSON so it diffs cleanly, works in git,
 * and can be read or written by a human, a CLI, an MCP client, or a web studio.
 * Times are in beats (a quarter note is 1 beat); 4/4 is the default meter.
 */

export const PROJECT_VERSION = 1;
export const SAMPLE_RATE = 44100;

export type TrackKind = "synth" | "drums" | "audio";

export interface Note {
  id: string;
  /** MIDI note number (60 = C4). Drum tracks use the kit pitch map. */
  pitch: number;
  /** Start position in beats from the beginning of the song. */
  start: number;
  /** Duration in beats. Drum hits are normally 0.25. */
  length: number;
  /** 0..1 */
  velocity: number;
}

export interface Clip {
  id: string;
  /** File name under `audio/` (for example `take-1a2b.wav`). */
  audio: string;
  /** Start position in beats. */
  start: number;
  /** Seconds trimmed from the start of the audio file. */
  offset?: number;
  /** Length on the timeline in beats; defaults to the rest of the file. */
  length?: number;
  /** Linear gain applied to the clip. */
  gain?: number;
  /** Optional display label. */
  name?: string;
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  /** Synth preset id for `synth`, kit id for `drums`, ignored for `audio`. */
  instrument?: string;
  /** Accent color (hex like `#ffb454`); assigned automatically when omitted. */
  color?: string;
  /** Linear mix level, 0..1.5 (1 = unity). */
  volume: number;
  /** -1 (left) .. 1 (right). */
  pan: number;
  mute?: boolean;
  solo?: boolean;
  notes: Note[];
  clips?: Clip[];
}

export interface Master {
  /** Linear master level, 0..1.5. */
  volume: number;
  /** 0..1 amount of stereo space (reverb + echo send). */
  space?: number;
}

export interface RiffProject {
  version: number;
  name: string;
  bpm: number;
  beatsPerBar: number;
  bars: number;
  key?: string;
  /** 0..0.5: delay every second 8th by this fraction of an 8th. */
  swing?: number;
  master: Master;
  tracks: Track[];
  /** Freeform notes for collaborators (optional). */
  notes?: string;
}

export const TRACK_COLORS = [
  "#ffb454",
  "#6ee7b7",
  "#7dd3fc",
  "#f9a8d4",
  "#c4b5fd",
  "#fca5a5",
  "#fde68a",
  "#86efac",
  "#93c5fd",
  "#f0abfc",
];

export const DRUM_VOICES: { pitch: number; id: string; name: string; short: string }[] = [
  { pitch: 36, id: "kick", name: "Kick", short: "KICK" },
  { pitch: 38, id: "snare", name: "Snare", short: "SNR" },
  { pitch: 39, id: "clap", name: "Clap", short: "CLAP" },
  { pitch: 37, id: "rim", name: "Rim", short: "RIM" },
  { pitch: 42, id: "hat", name: "Closed hat", short: "CH" },
  { pitch: 46, id: "openhat", name: "Open hat", short: "OH" },
  { pitch: 45, id: "tom-low", name: "Low tom", short: "TL" },
  { pitch: 47, id: "tom-mid", name: "Mid tom", short: "TM" },
  { pitch: 50, id: "tom-high", name: "High tom", short: "TH" },
  { pitch: 49, id: "crash", name: "Crash", short: "CR" },
  { pitch: 51, id: "ride", name: "Ride", short: "RD" },
];

export function newId(prefix = ""): string {
  const raw = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  return prefix ? `${prefix}-${raw}` : raw;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

const NOTE_OFFSETS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Parse `C4`, `F#3`, `Bb2`, or a numeric MIDI value. Returns null if invalid. */
export function parsePitch(input: string | number): number | null {
  if (typeof input === "number") {
    return Number.isInteger(input) && input >= 0 && input <= 127 ? input : null;
  }
  const s = input.trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n >= 0 && n <= 127 ? n : null;
  }
  const m = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(s);
  if (!m) return null;
  const base = NOTE_OFFSETS[m[1].toUpperCase()];
  let acc = 0;
  if (m[2] === "#" || m[2] === "♯") acc = 1;
  if (m[2] === "b" || m[2] === "♭") acc = -1;
  const octave = Number(m[3]);
  const midi = (octave + 1) * 12 + base + acc;
  return midi >= 0 && midi <= 127 ? midi : null;
}

export function noteName(midi: number): string {
  const p = Math.round(midi);
  const octave = Math.floor(p / 12) - 1;
  return `${NOTE_NAMES[((p % 12) + 12) % 12]}${octave}`;
}

/** Drum name for a drum pitch, falling back to the note name. */
export function drumLabel(pitch: number): string {
  return DRUM_VOICES.find((v) => v.pitch === pitch)?.name ?? noteName(pitch);
}

export function emptyProject(name = "Untitled song"): RiffProject {
  return {
    version: PROJECT_VERSION,
    name,
    bpm: 110,
    beatsPerBar: 4,
    bars: 8,
    key: "C minor",
    master: { volume: 0.9, space: 0.12 },
    tracks: [],
  };
}

export function songLengthBeats(project: RiffProject): number {
  return Math.max(1, project.bars * project.beatsPerBar);
}
