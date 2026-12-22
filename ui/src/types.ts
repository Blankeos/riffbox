export interface Note {
  id: string;
  pitch: number;
  start: number;
  length: number;
  velocity: number;
}

export interface Clip {
  id: string;
  audio: string;
  start: number;
  offset?: number;
  length?: number;
  gain?: number;
  name?: string;
}

export type TrackKind = "synth" | "drums" | "audio";

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  instrument?: string;
  color?: string;
  volume: number;
  pan: number;
  mute?: boolean;
  solo?: boolean;
  notes: Note[];
  clips?: Clip[];
}

export interface RiffProject {
  version: number;
  name: string;
  bpm: number;
  beatsPerBar: number;
  bars: number;
  key?: string;
  swing?: number;
  master: { volume: number; space?: number };
  tracks: Track[];
  notes?: string;
}

export interface DraftInfo {
  name: string;
  title: string;
  bpm: number;
  tracks: number;
  notes: number;
  mtimeMs: number;
}

export interface InstrumentInfo {
  id: string;
  name: string;
  blurb: string;
  wave?: string;
}

export interface DrumVoice {
  pitch: number;
  id: string;
  name: string;
  short: string;
}

export interface ActivityEvent {
  id: string;
  time: number;
  kind: "song" | "draft" | "audio" | "render" | "system";
  text: string;
  source: "studio" | "disk";
  draft: string | null;
}

export interface EarshotCheck {
  id: string;
  status: "pass" | "info" | "warn" | "fail";
  title: string;
  detail: string;
}

export interface EarshotReport {
  label: string;
  durationSec: number;
  score: number;
  integratedLufs: number | null;
  peakDbfs: number;
  rmsDbfs: number;
  crestDb: number;
  key: { name: string; confidence: number } | null;
  tempo: { bpm: number; confidence: number } | null;
  checks: EarshotCheck[];
  issues: string[];
  stems?: { id: string; name: string; kind: string; audible: boolean; peakDbfs: number | null; rmsDbfs: number | null }[];
}

export interface ProjectInfo {
  dir: string;
  name: string;
  title: string;
  bpm: number;
  bars: number;
  tracks: number;
  notes: number;
  mtimeMs: number;
}

export interface ProjectList {
  root: string;
  current: string;
  projects: ProjectInfo[];
}

export interface BoardDraft extends DraftInfo {
  project: RiffProject;
}

export interface BoardData {
  songDir: string;
  main: RiffProject;
  mainMtimeMs: number;
  drafts: BoardDraft[];
}

export interface ServerState {
  songDir: string;
  draft: string | null;
  project: RiffProject;
  main: RiffProject;
  drafts: DraftInfo[];
  activity?: ActivityEvent[];
  instruments: {
    synth: InstrumentInfo[];
    drums: { id: string; name: string }[];
    drumVoices: DrumVoice[];
  };
}

export const GUTTER = 58;
export const TRACK_PALETTE = [
  "#EFD873",
  "#79DDB1",
  "#82C9F2",
  "#F29BB8",
  "#B6A4F7",
  "#F5AE7D",
  "#D8F269",
  "#93DB8B",
  "#98B2F5",
  "#E499EA",
];

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function noteName(midi: number): string {
  const p = Math.round(midi);
  return `${NOTE_NAMES[((p % 12) + 12) % 12]}${Math.floor(p / 12) - 1}`;
}

export function isBlackKey(midi: number): boolean {
  return [1, 3, 6, 8, 10].includes(((Math.round(midi) % 12) + 12) % 12);
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function newId(prefix = "n"): string {
  const raw = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  return `${prefix}-${raw}`;
}

export function songBeats(p: RiffProject): number {
  return Math.max(1, p.bars * p.beatsPerBar);
}

/** Unique track name within the song, ignoring case ("Bass" -> "Bass 2"). */
export function uniqueTrackName(tracks: { name: string }[], desired: string, exceptIndex = -1): string {
  const base = desired.trim().slice(0, 80) || "Track";
  const taken = new Set(
    tracks.filter((_, i) => i !== exceptIndex).map((t) => t.name.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  let suffix = ` ${n}`;
  let candidate = `${base.slice(0, 80 - suffix.length)}${suffix}`;
  while (taken.has(candidate.toLowerCase())) {
    n++;
    suffix = ` ${n}`;
    candidate = `${base.slice(0, 80 - suffix.length)}${suffix}`;
  }
  return candidate;
}

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}
