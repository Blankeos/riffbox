/** Minimal MCP (Model Context Protocol) server over stdio — no SDK dependency. */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  acceptDraft,
  addTakeFromFile,
  assertUniqueTrackName,
  createDraft,
  deleteDraft,
  findTrack,
  listDrafts,
  loadProject,
  normalizeProject,
  saveProject,
  songDir,
  audioPath,
  uniqueTrackName,
} from "./core/project.ts";
import { renderProject } from "./core/render.ts";
import { encodeWav, decodeWav, toMono } from "./core/wav.ts";
import { notesFromAudio } from "./core/pitch.ts";
import { midiToTracks, projectToMidi } from "./core/midi.ts";
import { analyzeProject, analyzeWavBytes } from "./core/earshot.ts";
import { noteName, newId, parsePitch, TRACK_COLORS, type Note, type Track } from "./core/types.ts";

const PROTOCOL_VERSION = "2024-11-05";

type Json = Record<string, any>;

function toolDefs() {
  const draftProp = { type: "string", description: "Draft name (omit to edit song.json)" };
  return [
    {
      name: "riffbox_show",
      description: "Show the song (and optionally a draft): tempo, tracks, note counts. Returns the full project JSON.",
      inputSchema: { type: "object", properties: { draft: draftProp } },
    },
    {
      name: "riffbox_list_drafts",
      description: "List drafts in this song folder with title, bpm, track and note counts.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "riffbox_create_draft",
      description: "Create a new draft by copying the main song or another draft. Use drafts to try ideas without touching song.json.",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string" }, from: { type: "string", description: "main or another draft name" } },
        required: ["name"],
      },
    },
    {
      name: "riffbox_accept_draft",
      description: "Promote a draft to the main song.json (overwrites the main song).",
      inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
    {
      name: "riffbox_delete_draft",
      description: "Delete a draft.",
      inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
    {
      name: "riffbox_add_track",
      description: "Add a track. kind: synth (instruments: keys, bass, lead, pad, pluck, bell, strings), drums (kit: studio), or audio.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          kind: { type: "string", enum: ["synth", "drums", "audio"] },
          instrument: { type: "string" },
          volume: { type: "number" },
          pan: { type: "number" },
          color: { type: "string" },
          draft: draftProp,
        },
        required: ["name", "kind"],
      },
    },
    {
      name: "riffbox_set_track",
      description: "Update a track by id or name: name, instrument, volume (0..1.5), pan (-1..1), mute, solo.",
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string" },
          name: { type: "string" },
          instrument: { type: "string" },
          volume: { type: "number" },
          pan: { type: "number" },
          mute: { type: "boolean" },
          solo: { type: "boolean" },
          draft: draftProp,
        },
        required: ["track"],
      },
    },
    {
      name: "riffbox_remove_track",
      description: "Remove a track by id or name.",
      inputSchema: { type: "object", properties: { track: { type: "string" }, draft: draftProp }, required: ["track"] },
    },
    {
      name: "riffbox_add_notes",
      description:
        "Append notes to a track. pitch is a MIDI number or name like C4/F#3 (drums use kit pitches: 36 kick, 38 snare, 39 clap, 37 rim, 42 hat, 46 open hat, 45/47/50 toms, 49 crash, 51 ride). Times are in beats.",
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string" },
          notes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                pitch: { type: ["number", "string"] },
                start: { type: "number" },
                length: { type: "number" },
                velocity: { type: "number" },
              },
              required: ["pitch", "start", "length"],
            },
          },
          draft: draftProp,
        },
        required: ["track", "notes"],
      },
    },
    {
      name: "riffbox_set_notes",
      description: "Replace all notes on a track with the given notes array.",
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string" },
          notes: { type: "array", items: { type: "object" } },
          draft: draftProp,
        },
        required: ["track", "notes"],
      },
    },
    {
      name: "riffbox_clear_notes",
      description: "Remove all notes from a track.",
      inputSchema: { type: "object", properties: { track: { type: "string" }, draft: draftProp }, required: ["track"] },
    },
    {
      name: "riffbox_render",
      description: "Render audio files on disk from the project: mix (WAV), stems (per-track WAVs), midi, or all. Returns file paths.",
      inputSchema: {
        type: "object",
        properties: { mode: { type: "string", enum: ["mix", "stems", "midi", "all"] }, draft: draftProp },
      },
    },
    {
      name: "riffbox_analyze_audio",
      description: "Pitch-analyze a local WAV file and return editable notes on the song grid (no changes written).",
      inputSchema: {
        type: "object",
        properties: {
          file: { type: "string" },
          bpm: { type: "number" },
          quantize: { type: "number" },
        },
        required: ["file"],
      },
    },
    {
      name: "riffbox_add_take",
      description: "Import a WAV take (for example a hummed melody): copies it into audio/, detects notes, and adds an audio take track plus a melody synth track.",
      inputSchema: {
        type: "object",
        properties: {
          file: { type: "string" },
          name: { type: "string" },
          quantize: { type: "number" },
          draft: draftProp,
        },
        required: ["file"],
      },
    },
    {
      name: "riffbox_import_midi",
      description: "Import tracks from a local Standard MIDI File (.mid) into the song or a draft. Uses the file's tempo unless keepTempo is true.",
      inputSchema: {
        type: "object",
        properties: {
          file: { type: "string" },
          keepTempo: { type: "boolean" },
          draft: draftProp,
        },
        required: ["file"],
      },
    },
    {
      name: "riffbox_earshot",
      description:
        "Listen and critique: analyze the rendered song/draft (or a local WAV file) for loudness (LUFS), peaks/clipping, stereo balance, frequency bands, key/tempo estimates, loop seams, stem balance and a checklist of fixes.",
      inputSchema: {
        type: "object",
        properties: {
          file: { type: "string", description: "Optional local WAV to analyze instead of the song" },
          targetLufs: { type: "number", description: "Target integrated loudness (default -14)" },
          draft: draftProp,
        },
      },
    },
    {
      name: "riffbox_place_note",
      description: "Show note names and drum pitch map used by riffbox.",
      inputSchema: { type: "object", properties: {} },
    },
  ];
}

function noteFromInput(raw: any): Note {
  const pitch =
    typeof raw?.pitch === "string" ? parsePitch(raw.pitch) : parsePitch(Number(raw?.pitch));
  if (pitch === null) throw new Error(`Invalid pitch: ${JSON.stringify(raw?.pitch)}`);
  const start = Number(raw.start ?? 0);
  const length = Number(raw.length ?? 1);
  const velocity = Number(raw.velocity ?? 0.8);
  if (!Number.isFinite(start) || start < 0) throw new Error("start must be a non-negative beat");
  if (!Number.isFinite(length) || length <= 0) throw new Error("length must be a positive number of beats");
  return {
    id: newId("n"),
    pitch,
    start,
    length,
    velocity: Math.max(0.01, Math.min(1, Number.isFinite(velocity) ? velocity : 0.8)),
  };
}

function renderFiles(dir: string, draft: string | null, mode: string): { files: { kind: string; path: string }[]; warnings?: string[] } {
  if (!["mix", "stems", "midi", "all"].includes(mode)) {
    throw new Error("mode must be mix, stems, midi or all");
  }
  const project = loadProject(dir, draft);
  const modes = mode === "all" ? ["mix", "stems", "midi"] : [mode];
  const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "song";
  const rendersDir = join(dir, "renders");
  mkdirSync(rendersDir, { recursive: true });
  const files: { kind: string; path: string }[] = [];
  const warnings: string[] = [];
  const loadAudio = (name: string) => {
    try {
      const p = audioPath(dir, name);
      return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
    } catch {
      return null;
    }
  };
  if (modes.includes("mix") || modes.includes("stems")) {
    const audio = renderProject(project, { loadAudio });
    warnings.push(...audio.warnings);
    if (modes.includes("mix")) {
      const out = join(rendersDir, `${slug}-mix.wav`);
      writeFileSync(out, encodeWav([audio.left, audio.right], audio.sampleRate));
      files.push({ kind: "mix", path: out });
    }
    if (modes.includes("stems")) {
      const stemsDir = join(rendersDir, "stems");
      mkdirSync(stemsDir, { recursive: true });
      for (const track of project.tracks) {
        const stem = audio.stems[track.id];
        if (!stem || stem.left.length === 0) continue;
        const tslug = track.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || track.id;
        const out = join(stemsDir, `${slug}-${tslug}.wav`);
        writeFileSync(out, encodeWav([stem.left, stem.right], audio.sampleRate));
        files.push({ kind: "stem", path: out });
      }
    }
  }
  if (modes.includes("midi")) {
    const out = join(rendersDir, `${slug}.mid`);
    writeFileSync(out, projectToMidi(project));
    files.push({ kind: "midi", path: out });
  }
  return { files, ...(warnings.length ? { warnings } : {}) };
}

function requireString(args: Json, key: string): string {
  if (typeof args[key] !== "string" || !args[key].trim()) throw new Error(`${key} is required`);
  return args[key];
}

function requireNotes(args: Json): Note[] {
  if (!Array.isArray(args.notes)) throw new Error("notes must be an array of {pitch, start, length, velocity}");
  return args.notes.map(noteFromInput);
}

async function callTool(dir: string, name: string, args: Json): Promise<string> {
  const draft = typeof args.draft === "string" && args.draft !== "main" ? args.draft : null;
  switch (name) {
    case "riffbox_show": {
      return JSON.stringify(loadProject(dir, draft), null, 2);
    }
    case "riffbox_list_drafts": {
      return JSON.stringify(listDrafts(dir), null, 2);
    }
    case "riffbox_create_draft": {
      return JSON.stringify(createDraft(dir, requireString(args, "name"), args.from ?? "main"), null, 2);
    }
    case "riffbox_accept_draft": {
      const draftName = requireString(args, "name");
      acceptDraft(dir, draftName);
      return `Accepted draft "${draftName}" into song.json`;
    }
    case "riffbox_delete_draft": {
      const draftName = requireString(args, "name");
      deleteDraft(dir, draftName);
      return `Deleted draft "${draftName}"`;
    }
    case "riffbox_add_track": {
      const project = loadProject(dir, draft);
      const kind = args.kind;
      if (!["synth", "drums", "audio"].includes(kind)) throw new Error("kind must be synth, drums or audio");
      const trackName = requireString(args, "name").trim().slice(0, 80);
      assertUniqueTrackName(project, trackName);
      const track: Track = {
        id: newId("t"),
        name: trackName,
        kind,
        color: args.color ?? TRACK_COLORS[project.tracks.length % TRACK_COLORS.length],
        volume: typeof args.volume === "number" ? args.volume : 1,
        pan: typeof args.pan === "number" ? args.pan : 0,
        notes: [],
        ...(kind === "synth" ? { instrument: args.instrument ?? "keys" } : {}),
        ...(kind === "drums" ? { instrument: args.instrument ?? "studio" } : {}),
        ...(kind === "audio" ? { clips: [] } : {}),
      };
      project.tracks.push(track);
      const saved = normalizeProject(project);
      saveProject(dir, saved, draft);
      return JSON.stringify(findTrack(saved, track.id), null, 2);
    }
    case "riffbox_set_track": {
      const project = loadProject(dir, draft);
      const track = findTrack(project, requireString(args, "track"));
      if (typeof args.name === "string") {
        const nextName = args.name.trim().slice(0, 80) || track.name;
        assertUniqueTrackName(project, nextName, track.id);
        track.name = nextName;
      }
      if (typeof args.instrument === "string") track.instrument = args.instrument;
      if (typeof args.volume === "number") track.volume = args.volume;
      if (typeof args.pan === "number") track.pan = args.pan;
      if (typeof args.mute === "boolean") track.mute = args.mute || undefined;
      if (typeof args.solo === "boolean") track.solo = args.solo || undefined;
      const saved = normalizeProject(project);
      saveProject(dir, saved, draft);
      return JSON.stringify(findTrack(saved, track.id), null, 2);
    }
    case "riffbox_remove_track": {
      const project = loadProject(dir, draft);
      const track = findTrack(project, requireString(args, "track"));
      project.tracks = project.tracks.filter((t) => t.id !== track.id);
      saveProject(dir, project, draft);
      return `Removed track "${track.name}" (${track.id})`;
    }
    case "riffbox_add_notes": {
      const project = loadProject(dir, draft);
      const track = findTrack(project, requireString(args, "track"));
      const notes = requireNotes(args);
      track.notes.push(...notes);
      saveProject(dir, project, draft);
      return `Added ${notes.length} note(s) to "${track.name}".`;
    }
    case "riffbox_set_notes": {
      const project = loadProject(dir, draft);
      const track = findTrack(project, requireString(args, "track"));
      track.notes = requireNotes(args);
      saveProject(dir, project, draft);
      return `Set ${track.notes.length} note(s) on "${track.name}".`;
    }
    case "riffbox_clear_notes": {
      const project = loadProject(dir, draft);
      const track = findTrack(project, requireString(args, "track"));
      track.notes = [];
      saveProject(dir, project, draft);
      return `Cleared notes on "${track.name}".`;
    }
    case "riffbox_render": {
      const files = renderFiles(dir, draft, String(args.mode ?? "mix"));
      return JSON.stringify(files, null, 2);
    }
    case "riffbox_analyze_audio": {
      const project = loadProject(dir, draft);
      const file = requireString(args, "file");
      const path = resolve(file);
      if (!existsSync(path)) throw new Error(`No file at ${path}`);
      const wav = decodeWav(new Uint8Array(readFileSync(path)));
      const mono = toMono(wav, 44100);
      const bpm = typeof args.bpm === "number" ? args.bpm : project.bpm;
      const { notes } = notesFromAudio(mono, 44100, { bpm, quantize: typeof args.quantize === "number" ? args.quantize : 0.25 });
      return JSON.stringify({ bpm, durationSec: mono.length / 44100, notes }, null, 2);
    }
    case "riffbox_add_take": {
      const res = addTakeFromFile(dir, resolve(String(args.file)), {
        draft,
        name: args.name ?? "Voice",
        quantize: typeof args.quantize === "number" ? args.quantize : 0.25,
      });
      return JSON.stringify(
        { audioFile: res.audioFile, durationSec: res.durationSec, notes: res.notes, audioTrackId: res.audioTrackId, melodyTrackId: res.melodyTrackId },
        null,
        2,
      );
    }
    case "riffbox_import_midi": {
      const path = resolve(String(args.file));
      if (!existsSync(path)) throw new Error(`No file at ${path}`);
      const parsed = midiToTracks(new Uint8Array(readFileSync(path)));
      if (parsed.tracks.length === 0) throw new Error("No notes found in that MIDI file");
      const project = loadProject(dir, draft);
      for (const tr of parsed.tracks) {
        tr.name = uniqueTrackName(project, tr.name);
        project.tracks.push(tr);
      }
      if (parsed.bpm !== null && !args.keepTempo) project.bpm = parsed.bpm;
      const saved = normalizeProject(project);
      saveProject(dir, saved, draft);
      return JSON.stringify(
        {
          ok: true,
          bpm: saved.bpm,
          tracks: parsed.tracks.map((t) => ({ id: t.id, name: t.name, kind: t.kind, notes: t.notes.length })),
        },
        null,
        2,
      );
    }
    case "riffbox_earshot": {
      const targetLufs = typeof args.targetLufs === "number" ? args.targetLufs : -14;
      if (typeof args.file === "string" && args.file) {
        const path = resolve(args.file);
        if (!existsSync(path)) throw new Error(`No file at ${path}`);
        return JSON.stringify(analyzeWavBytes(new Uint8Array(readFileSync(path)), { targetLufs, label: path }), null, 2);
      }
      const project = loadProject(dir, draft);
      const loadAudio = (name: string) => {
        try {
          const p = audioPath(dir, name);
          return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
        } catch {
          return null;
        }
      };
      return JSON.stringify(
        analyzeProject(project, loadAudio, { targetLufs, label: draft ? `draft "${draft}"` : project.name }),
        null,
        2,
      );
    }
    case "riffbox_place_note": {
      return JSON.stringify(
        {
          noteNaming: "C4 = middle C (MIDI 60). Sharps with #, flats with b.",
          drums: "36 kick, 38 snare, 39 clap, 37 rim, 42 closed hat, 46 open hat, 45 low tom, 47 mid tom, 50 high tom, 49 crash, 51 ride",
          units: "All times in beats (quarter note = 1 beat); 4/4 bar = 4 beats.",
          synthInstruments: ["keys", "bass", "lead", "pad", "pluck", "bell", "strings"],
        },
        null,
        2,
      );
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function runMcp(dirArg?: string): Promise<void> {
  const dir = songDir(dirArg);
  const rl = createInterface({ input: process.stdin, terminal: false });
  const write = (obj: unknown) => process.stdout.write(`${JSON.stringify(obj)}\n`);

  rl.on("line", async (line) => {
    const text = line.trim();
    if (!text) return;
    let req: Json;
    try {
      req = JSON.parse(text);
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (!req || typeof req !== "object" || typeof req.method !== "string") return;
    const isNotification = req.id === undefined || req.id === null;
    const reply = (payload: Json) => {
      if (!isNotification) write({ jsonrpc: "2.0", id: req.id, ...payload });
    };
    try {
      switch (req.method) {
        case "initialize": {
          reply({
            result: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: { name: "riffbox", version: "0.1.0" },
              instructions:
                "This is a riffbox song folder. Use riffbox_list_drafts / riffbox_show to read the song, try ideas in drafts (riffbox_create_draft) and render WAVs to audition them. Prefer small musical edits and render after changes.",
            },
          });
          break;
        }
        case "notifications/initialized":
        case "notifications/cancelled":
          break;
        case "ping":
          reply({ result: {} });
          break;
        case "tools/list":
          reply({ result: { tools: toolDefs() } });
          break;
        case "tools/call": {
          const name = req.params?.name;
          const args = req.params?.arguments ?? {};
          try {
            const textOut = await callTool(dir, name, args);
            reply({ result: { content: [{ type: "text", text: textOut }] } });
          } catch (err) {
            reply({ result: { isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] } });
          }
          break;
        }
        default:
          if (req.method.startsWith("notifications/")) break;
          reply({ error: { code: -32601, message: `Method not found: ${req.method}` } });
      }
    } catch (err) {
      reply({ error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
    }
  });
  await new Promise<void>((resolvePromise) => rl.on("close", () => resolvePromise()));
}
