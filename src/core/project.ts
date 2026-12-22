import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, readdirSync, statSync, rmSync, copyFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { decodeWav, encodeWav, toMono } from "./wav.ts";
import { notesFromAudio } from "./pitch.ts";
import { defaultInstrument, isKnownInstrument, SYNTH_PRESETS } from "./instruments.ts";
import {
  DRUM_VOICES,
  PROJECT_VERSION,
  TRACK_COLORS,
  clamp,
  emptyProject,
  newId,
  songLengthBeats,
  type Clip,
  type Note,
  type RiffProject,
  type Track,
  type TrackKind,
} from "./types.ts";

export const SONG_FILE = "song.json";
export const DRAFTS_DIR = "drafts";
export const AUDIO_DIR = "audio";
export const RENDERS_DIR = "renders";
export const DRAFT_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/i;

export function songDir(dir?: string): string {
  return resolve(dir ?? process.env.RIFFBOX_DIR ?? process.cwd());
}

export function songPath(dir: string): string {
  return join(dir, SONG_FILE);
}

export function draftPath(dir: string, name: string): string {
  if (!DRAFT_NAME_RE.test(name)) {
    throw new Error("Draft name must be 1-48 letters, digits, dots, dashes or underscores.");
  }
  return join(dir, DRAFTS_DIR, `${name}.json`);
}

export function audioPath(dir: string, file: string): string {
  const safe = basename(file);
  if (!safe || safe !== file || safe.includes("..")) throw new Error("Invalid audio file name");
  return join(dir, AUDIO_DIR, safe);
}

export function ensureSongDir(dir: string): void {
  mkdirSync(join(dir, DRAFTS_DIR), { recursive: true });
  mkdirSync(join(dir, AUDIO_DIR), { recursive: true });
  mkdirSync(join(dir, RENDERS_DIR), { recursive: true });
}

function asNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function normalizeNote(raw: any, fallbackColor: number): Note {
  const pitch = Math.round(asNumber(raw?.pitch, 60));
  const start = Math.max(0, asNumber(raw?.start, 0));
  const length = Math.max(0.02, asNumber(raw?.length, 1));
  const velocity = clamp(asNumber(raw?.velocity, 0.8), 0.01, 1);
  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : newId("n"),
    pitch: clamp(pitch, 0, 127),
    start: Math.round(start * 1000) / 1000,
    length: Math.round(length * 1000) / 1000,
    velocity: Math.round(velocity * 1000) / 1000,
  };
}

/** Validate + normalize a project object (fills defaults, clamps ranges, makes ids). */
export function normalizeProject(raw: any): RiffProject {
  if (!raw || typeof raw !== "object") throw new Error("Project must be a JSON object");
  const bpm = clamp(asNumber(raw.bpm, 110), 30, 300);
  const beatsPerBar = clamp(Math.round(asNumber(raw.beatsPerBar, 4)), 1, 16);
  const bars = clamp(Math.round(asNumber(raw.bars, 8)), 1, 512);
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 120) : "Untitled song";
  const rawTracks = Array.isArray(raw.tracks) ? raw.tracks : [];
  const usedIds = new Set<string>();
  const tracks: Track[] = rawTracks.map((tr: any, index: number) => {
    const kind: TrackKind = tr?.kind === "drums" || tr?.kind === "audio" ? tr.kind : "synth";
    let id = typeof tr?.id === "string" && tr.id ? tr.id : newId("t");
    while (usedIds.has(id)) id = newId("t");
    usedIds.add(id);
    const track: Track = {
      id,
      name: typeof tr?.name === "string" && tr.name.trim() ? tr.name.trim().slice(0, 80) : `Track ${index + 1}`,
      kind,
      color: typeof tr?.color === "string" ? tr.color : TRACK_COLORS[index % TRACK_COLORS.length],
      volume: clamp(asNumber(tr?.volume, 1), 0, 1.5),
      pan: clamp(asNumber(tr?.pan, 0), -1, 1),
      notes: Array.isArray(tr?.notes) ? tr.notes.map((n: any) => normalizeNote(n, index)) : [],
    };
    if (tr?.mute === true) track.mute = true;
    if (tr?.solo === true) track.solo = true;
    if (kind === "synth" || kind === "drums") {
      const instrument = typeof tr?.instrument === "string" ? tr.instrument : defaultInstrument(kind);
      if (!isKnownInstrument(kind, instrument)) {
        throw new Error(
          `Unknown ${kind} instrument "${instrument}". ` +
            (kind === "synth"
              ? `Try one of: ${SYNTH_PRESETS.map((p) => p.id).join(", ")}`
              : `Try: studio`),
        );
      }
      track.instrument = instrument;
    }
    if (kind === "drums") {
      for (const note of track.notes) {
        if (!DRUM_VOICES.some((v) => v.pitch === note.pitch)) {
          // Map stray pitches onto the nearest drum voice so files stay playable.
          const nearest = DRUM_VOICES.reduce((best, v) =>
            Math.abs(v.pitch - note.pitch) < Math.abs(best.pitch - note.pitch) ? v : best,
          );
          note.pitch = nearest.pitch;
        }
      }
    }
    if (kind === "audio") {
      const clips: Clip[] = Array.isArray(tr?.clips)
        ? tr.clips.map((c: any) => ({
            id: typeof c?.id === "string" && c.id ? c.id : newId("c"),
            audio: basename(String(c?.audio ?? "")),
            start: Math.max(0, asNumber(c?.start, 0)),
            ...(c?.offset !== undefined ? { offset: Math.max(0, asNumber(c.offset, 0)) } : {}),
            ...(c?.length !== undefined ? { length: Math.max(0.01, asNumber(c.length, 1)) } : {}),
            ...(c?.gain !== undefined ? { gain: clamp(asNumber(c.gain, 1), 0, 2) } : {}),
            ...(typeof c?.name === "string" && c.name ? { name: c.name.slice(0, 80) } : {}),
          }))
        : [];
      track.clips = clips;
    }
    return track;
  });
  return {
    version: PROJECT_VERSION,
    name,
    bpm: Math.round(bpm * 100) / 100,
    beatsPerBar,
    bars,
    ...(typeof raw.key === "string" && raw.key ? { key: raw.key.slice(0, 40) } : {}),
    ...(raw.swing !== undefined ? { swing: clamp(asNumber(raw.swing, 0), 0, 0.5) } : {}),
    master: {
      volume: clamp(asNumber(raw.master?.volume, 0.9), 0, 1.5),
      space: clamp(asNumber(raw.master?.space, 0.12), 0, 1),
    },
    tracks,
    ...(typeof raw.notes === "string" && raw.notes ? { notes: raw.notes.slice(0, 4000) } : {}),
  };
}

export function serializeProject(project: RiffProject): string {
  return `${JSON.stringify(normalizeProject(project), null, 2)}\n`;
}

export function loadProject(dir: string, draft?: string | null): RiffProject {
  const path = draft ? draftPath(dir, draft) : songPath(dir);
  if (!existsSync(path)) {
    throw new Error(
      draft ? `Draft "${draft}" does not exist in ${join(dir, DRAFTS_DIR)}` : `No song.json in ${dir}. Run \`riffbox init\` first, or pass \`--dir <song-folder>\`.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`Could not parse ${path}: ${(err as Error).message}`);
  }
  return normalizeProject(parsed);
}

export function saveProject(dir: string, project: RiffProject, draft?: string | null): string {
  ensureSongDir(dir);
  const path = draft ? draftPath(dir, draft) : songPath(dir);
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, serializeProject(project));
  renameSync(tmp, path);
  return path;
}

export function createSong(dir: string, project: RiffProject): string {
  if (existsSync(songPath(dir))) {
    throw new Error(`${songPath(dir)} already exists. Use another folder or delete it first.`);
  }
  ensureSongDir(dir);
  return saveProject(dir, project);
}

export interface DraftInfo {
  name: string;
  title: string;
  bpm: number;
  tracks: number;
  notes: number;
  mtimeMs: number;
}

export function listDrafts(dir: string): DraftInfo[] {
  const ddir = join(dir, DRAFTS_DIR);
  if (!existsSync(ddir)) return [];
  const out: DraftInfo[] = [];
  for (const file of readdirSync(ddir)) {
    if (!file.endsWith(".json")) continue;
    const full = join(ddir, file);
    try {
      const stat = statSync(full);
      const p = normalizeProject(JSON.parse(readFileSync(full, "utf8")));
      out.push({
        name: file.replace(/\.json$/, ""),
        title: p.name,
        bpm: p.bpm,
        tracks: p.tracks.length,
        notes: p.tracks.reduce((sum, t) => sum + t.notes.length, 0),
        mtimeMs: stat.mtimeMs,
      });
    } catch {
      // Skip unreadable drafts rather than taking the studio down.
    }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function createDraft(dir: string, name: string, from?: string | null): DraftInfo {
  const target = draftPath(dir, name);
  if (existsSync(target)) throw new Error(`Draft "${name}" already exists.`);
  const project = loadProject(dir, from && from !== "main" ? from : null);
  saveProject(dir, project, name);
  return listDrafts(dir).find((d) => d.name === name)!;
}

export function acceptDraft(dir: string, name: string): RiffProject {
  const project = loadProject(dir, name);
  saveProject(dir, project, null);
  return project;
}

export function deleteDraft(dir: string, name: string): void {
  const path = draftPath(dir, name);
  if (!existsSync(path)) throw new Error(`Draft "${name}" does not exist.`);
  rmSync(path);
}

/** Throw if another track already uses this name (case-insensitive). */
export function assertUniqueTrackName(project: RiffProject, desired: string, exceptId?: string): void {
  const name = desired.trim().toLowerCase();
  if (!name) return;
  if (project.tracks.some((t) => t.id !== exceptId && t.name.toLowerCase() === name)) {
    throw new Error(`A track named "${desired.trim()}" already exists — pick a different name.`);
  }
}

/** Pick a unique track name, appending " 2", " 3", ... on case-insensitive collisions. */
export function uniqueTrackName(project: RiffProject, desired: string, exceptId?: string): string {
  const base = desired.trim().slice(0, 80) || "Track";
  const taken = new Set(
    project.tracks.filter((t) => t.id !== exceptId).map((t) => t.name.toLowerCase()),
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

export function findTrack(project: RiffProject, ref: string): Track {
  const exact = project.tracks.find((t) => t.id === ref);
  if (exact) return exact;
  const byName = project.tracks.filter((t) => t.name.toLowerCase() === ref.toLowerCase());
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new Error(`More than one track is named "${ref}" — use its id.`);
  throw new Error(`No track "${ref}". Tracks: ${project.tracks.map((t) => `${t.id} (${t.name})`).join(", ") || "none"}`);
}

export function trackSummary(project: RiffProject): string {
  const lines = [
    `${project.name} — ${project.bpm} BPM, ${project.beatsPerBar}/4, ${project.bars} bars (${songLengthBeats(project)} beats)`,
  ];
  for (const t of project.tracks) {
    const extra = t.kind === "audio"
      ? `${(t.clips ?? []).length} clip(s)`
      : `${t.notes.length} notes`;
    lines.push(`  ${t.id}  ${t.name} [${t.kind}${t.instrument ? `/${t.instrument}` : ""}] ${extra}${t.mute ? " (muted)" : ""}`);
  }
  if (project.tracks.length === 0) lines.push("  (no tracks yet)");
  return lines.join("\n");
}

/** Copy audio bytes into the project's audio/ folder under a fresh safe name. */
export function storeAudioTake(dir: string, bytes: Uint8Array, label = "take"): string {
  ensureSongDir(dir);
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "take";
  const file = `${slug}-${newId().slice(0, 6)}.wav`;
  writeFileSync(audioPath(dir, file), bytes);
  return file;
}

function trimSilence(mono: Float32Array, sampleRate: number): Float32Array {
  const threshold = 0.008;
  let first = 0;
  while (first < mono.length && Math.abs(mono[first]) < threshold) first++;
  if (first >= mono.length) return mono;
  let last = mono.length - 1;
  while (last > first && Math.abs(mono[last]) < threshold) last--;
  const pad = Math.round(sampleRate * 0.04);
  const start = Math.max(0, first - pad);
  const end = Math.min(mono.length, last + pad + 1);
  return mono.subarray(start, end);
}

export interface TakeResult {
  audioFile: string;
  durationSec: number;
  notes: Note[];
  audioTrackId: string;
  melodyTrackId: string;
  project: RiffProject;
}

/** Save a recorded WAV, pitch-analyze it, and add a take track + editable melody track. */
export function addTake(
  dir: string,
  wavBytes: Uint8Array,
  opts: { draft?: string | null; name?: string; quantize?: number; insert?: boolean } = {},
): TakeResult {
  const project = loadProject(dir, opts.draft);
  const wav = decodeWav(wavBytes);
  const rawMono = toMono(wav, 44100);
  if (rawMono.length / 44100 < 0.1) throw new Error("That recording is too short.");
  const mono = trimSilence(rawMono, 44100);
  const durationSec = mono.length / 44100;
  if (durationSec < 0.08) throw new Error("That recording is too quiet — try humming a little louder.");
  // Store the trimmed mono take so audio clips line up with the detected notes.
  const file = storeAudioTake(dir, encodeWav([mono], 44100), opts.name ?? "take");
  const { notes } = notesFromAudio(mono, 44100, {
    bpm: project.bpm,
    quantize: opts.quantize ?? 0.25,
  });
  const base = (opts.name ?? "Voice").trim().slice(0, 60) || "Voice";
  const clipBeats = Math.max(0.25, durationSec * (project.bpm / 60));
  const colorA = TRACK_COLORS[project.tracks.length % TRACK_COLORS.length];
  const audioTrack: Track = {
    id: newId("t"),
    name: uniqueTrackName(project, `${base} take`),
    kind: "audio",
    color: "#82C9F2",
    volume: 1,
    pan: 0,
    notes: [],
    clips: [{ id: newId("c"), audio: file, start: 0, length: Math.round(clipBeats * 1000) / 1000, gain: 1 }],
  };
  const melodyTrack: Track = {
    id: newId("t"),
    name: uniqueTrackName(
      { ...project, tracks: [...project.tracks, { ...audioTrack, id: "__pending_take" }] },
      `${base} melody`,
    ),
    kind: "synth",
    instrument: "keys",
    color: colorA,
    volume: 0.9,
    pan: 0,
    notes,
  };
  if (opts.insert !== false) {
    project.tracks.push(audioTrack, melodyTrack);
    saveProject(dir, project, opts.draft);
  }
  return {
    audioFile: file,
    durationSec: Math.round(durationSec * 1000) / 1000,
    notes,
    audioTrackId: audioTrack.id,
    melodyTrackId: melodyTrack.id,
    project,
  };
}

export function copyAudioIntoProject(dir: string, sourcePath: string, label = "audio"): string {
  if (!existsSync(sourcePath)) throw new Error(`No audio file at ${sourcePath}`);
  const bytes = new Uint8Array(readFileSync(sourcePath));
  return storeAudioTake(dir, bytes, label);
}

export function freshProject(opts: { name?: string; bpm?: number; bars?: number } = {}): RiffProject {
  const p = emptyProject(opts.name ?? "Untitled song");
  p.bpm = clamp(opts.bpm ?? 104, 30, 300);
  p.bars = clamp(Math.round(opts.bars ?? 8), 1, 512);
  p.key = "C minor";
  p.tracks = [
    {
      id: newId("t"),
      name: "Drums",
      kind: "drums",
      instrument: "studio",
      color: "#EFD873",
      volume: 0.95,
      pan: 0,
      notes: [],
    },
    {
      id: newId("t"),
      name: "Keys",
      kind: "synth",
      instrument: "keys",
      color: "#79DDB1",
      volume: 0.9,
      pan: 0,
      notes: [],
    },
  ];
  return p;
}

/** Import a recorded/created WAV file as a take (for CLI/MCP convenience). */
export function addTakeFromFile(
  dir: string,
  filePath: string,
  opts: { draft?: string | null; name?: string; quantize?: number; insert?: boolean } = {},
): TakeResult {
  if (!existsSync(filePath)) throw new Error(`No file at ${filePath}`);
  return addTake(dir, new Uint8Array(readFileSync(filePath)), opts);
}

/** Move/convert an audio file without pitch analysis, as a plain audio track clip. */
export function importAudioTrack(dir: string, filePath: string, opts: { draft?: string | null; name?: string } = {}): { trackId: string; file: string } {
  const project = loadProject(dir, opts.draft);
  if (!existsSync(filePath)) throw new Error(`No file at ${filePath}`);
  const wav = decodeWav(new Uint8Array(readFileSync(filePath)));
  const mono = toMono(wav, 44100);
  const durBeats = (mono.length / 44100) * (project.bpm / 60);
  const label = opts.name ?? basename(filePath).replace(/\.[^.]+$/, "");
  const name = uniqueTrackName(project, label);
  const file = copyAudioIntoProject(dir, filePath, label);
  const track: Track = {
    id: newId("t"),
    name,
    kind: "audio",
    color: TRACK_COLORS[project.tracks.length % TRACK_COLORS.length],
    volume: 1,
    pan: 0,
    notes: [],
    clips: [{ id: newId("c"), audio: file, start: 0, length: Math.round(durBeats * 1000) / 1000, gain: 1 }],
  };
  project.tracks.push(track);
  saveProject(dir, project, opts.draft);
  return { trackId: track.id, file };
}

export { copyFileSync };
