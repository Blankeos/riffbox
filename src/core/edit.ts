/** Song edits shared by the CLI and the MCP server. */
import { defaultInstrument } from "./instruments.ts";
import { midiToTracks } from "./midi.ts";
import { notesFromAudio, type PitchFrame } from "./pitch.ts";
import { assertUniqueTrackName, readInputFile } from "./project.ts";
import {
  TRACK_COLORS,
  clamp,
  newId,
  parsePitch,
  uniqueTrackName,
  type Note,
  type RiffProject,
  type Track,
  type TrackKind,
} from "./types.ts";
import { decodeWav, toMono } from "./wav.ts";

/** Validate one `{ pitch, start, length, velocity }` and give it a fresh id. */
export function noteFromInput(raw: any): Note {
  if (!raw || typeof raw !== "object") {
    throw new Error("Each note must be an object with pitch, start, length and velocity");
  }
  const pitch = typeof raw.pitch === "string" ? parsePitch(raw.pitch) : parsePitch(Number(raw.pitch ?? NaN));
  if (pitch === null) throw new Error(`Invalid pitch: ${JSON.stringify(raw.pitch)}`);
  const start = Number(raw.start ?? 0);
  const length = Number(raw.length ?? 1);
  const velocity = Number(raw.velocity ?? 0.8);
  if (!Number.isFinite(start) || start < 0) throw new Error(`Invalid start beat: ${raw.start}`);
  if (!Number.isFinite(length) || length <= 0) throw new Error(`Invalid length: ${raw.length}`);
  return {
    id: newId("n"),
    pitch,
    start,
    length,
    velocity: Number.isFinite(velocity) ? clamp(velocity, 0.01, 1) : 0.8,
  };
}

export function notesFromInput(raw: unknown): Note[] {
  if (!Array.isArray(raw)) throw new Error("notes must be an array of {pitch, start, length, velocity}");
  return raw.map(noteFromInput);
}

export interface TrackFields {
  name?: string;
  instrument?: string;
  volume?: number;
  pan?: number;
  color?: string;
  mute?: boolean;
  solo?: boolean;
}

export function addTrack(project: RiffProject, kind: string, fields: TrackFields & { name: string }): Track {
  if (kind !== "synth" && kind !== "drums" && kind !== "audio") {
    throw new Error("kind must be synth, drums or audio");
  }
  const name = fields.name.trim().slice(0, 80) || "Track";
  assertUniqueTrackName(project, name);
  const track: Track = {
    id: newId("t"),
    name,
    kind: kind as TrackKind,
    color: fields.color ?? TRACK_COLORS[project.tracks.length % TRACK_COLORS.length],
    volume: fields.volume ?? 1,
    pan: fields.pan ?? 0,
    notes: [],
    ...(kind === "audio" ? { clips: [] } : { instrument: fields.instrument ?? defaultInstrument(kind) }),
  };
  project.tracks.push(track);
  return track;
}

export function updateTrack(project: RiffProject, track: Track, fields: TrackFields): void {
  if (fields.name !== undefined) {
    const name = fields.name.trim().slice(0, 80) || track.name;
    assertUniqueTrackName(project, name, track.id);
    track.name = name;
  }
  if (fields.instrument !== undefined) track.instrument = fields.instrument;
  if (fields.volume !== undefined) track.volume = fields.volume;
  if (fields.pan !== undefined) track.pan = fields.pan;
  if (fields.color !== undefined) track.color = fields.color;
  if (fields.mute !== undefined) track.mute = fields.mute;
  if (fields.solo !== undefined) track.solo = fields.solo;
}

/** Append a MIDI file's tracks. Its tempo replaces the song's unless `keepTempo` is set. */
export function importMidi(
  project: RiffProject,
  path: string,
  keepTempo: boolean,
): { tracks: Track[]; tempoUsed: boolean } {
  const { bpm, tracks } = midiToTracks(readInputFile(path));
  if (tracks.length === 0) throw new Error("No notes found in that MIDI file");
  for (const track of tracks) {
    track.name = uniqueTrackName(project.tracks, track.name);
    project.tracks.push(track);
  }
  const tempoUsed = bpm !== null && !keepTempo;
  if (tempoUsed) project.bpm = bpm;
  return { tracks, tempoUsed };
}

export function trackBrief(t: Track): { id: string; name: string; kind: TrackKind; notes: number } {
  return { id: t.id, name: t.name, kind: t.kind, notes: t.notes.length };
}

/** Pitch-analyze a WAV file without touching the song. */
export function analyzeWavFile(
  path: string,
  opts: { bpm: number; quantize: number },
): { durationSec: number; notes: Note[]; frames: PitchFrame[] } {
  const mono = toMono(decodeWav(readInputFile(path)), 44100);
  return { durationSec: mono.length / 44100, ...notesFromAudio(mono, 44100, opts) };
}
