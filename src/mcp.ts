/** Minimal MCP (Model Context Protocol) server over stdio — no SDK dependency. */
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { addTrack, analyzeWavFile, importMidi, notesFromInput, trackBrief, updateTrack } from "./core/edit.ts";
import { analyzeProject, analyzeWavBytes } from "./core/earshot.ts";
import { parseRenderModes, renderFiles } from "./core/export.ts";
import { SYNTH_PRESETS } from "./core/instruments.ts";
import {
  acceptDraft,
  addTake,
  audioLoader,
  createDraft,
  deleteDraft,
  findTrack,
  listDrafts,
  loadProject,
  normalizeProject,
  readInputFile,
  saveProject,
  songDir,
} from "./core/project.ts";
import { DRUM_VOICES, type RiffProject, type Track } from "./core/types.ts";
import { VERSION } from "./version.ts";

const PROTOCOL_VERSION = "2024-11-05";

type Json = Record<string, any>;

const PRESET_IDS = SYNTH_PRESETS.map((p) => p.id);
const DRUM_MAP = DRUM_VOICES.map((v) => `${v.pitch} ${v.name.toLowerCase()}`).join(", ");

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
      description: `Add a track. kind: synth (instruments: ${PRESET_IDS.join(", ")}), drums (kit: studio), or audio.`,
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
          color: { type: "string" },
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
        `Append notes to a track. pitch is a MIDI number or name like C4/F#3 (drums use kit pitches: ${DRUM_MAP}). Times are in beats.`,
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
        "Measure the rendered song/draft (or a local WAV file): loudness (LUFS), peaks, stereo, frequency bands, key/tempo estimates, loop seam and per-track levels, with a checklist of fixes.",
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

function requireString(args: Json, key: string): string {
  if (typeof args[key] !== "string" || !args[key].trim()) throw new Error(`${key} is required`);
  return args[key];
}

function optionalNumber(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}

function optionalString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function trackFields(args: Json) {
  return {
    name: optionalString(args.name),
    instrument: optionalString(args.instrument),
    volume: optionalNumber(args.volume),
    pan: optionalNumber(args.pan),
    color: optionalString(args.color),
    mute: typeof args.mute === "boolean" ? args.mute : undefined,
    solo: typeof args.solo === "boolean" ? args.solo : undefined,
  };
}

function callTool(dir: string, name: string, args: Json): string {
  const draft = typeof args.draft === "string" && args.draft !== "main" ? args.draft : null;
  const quantize = optionalNumber(args.quantize) ?? 0.25;
  const text = (value: unknown) => JSON.stringify(value, null, 2);
  /** Load the target song, edit it, save it normalized, and return the saved copy. */
  const edit = <T>(fn: (project: RiffProject) => T): { saved: RiffProject; result: T } => {
    const project = loadProject(dir, draft);
    const result = fn(project);
    const saved = normalizeProject(project);
    saveProject(dir, saved, draft);
    return { saved, result };
  };
  const editTrack = (fn: (track: Track, project: RiffProject) => void) =>
    edit((project) => {
      const track = findTrack(project, requireString(args, "track"));
      fn(track, project);
      return track;
    });
  switch (name) {
    case "riffbox_show":
      return text(loadProject(dir, draft));
    case "riffbox_list_drafts":
      return text(listDrafts(dir));
    case "riffbox_create_draft":
      return text(createDraft(dir, requireString(args, "name"), args.from ?? "main"));
    case "riffbox_accept_draft":
      acceptDraft(dir, requireString(args, "name"));
      return `Accepted draft "${args.name}" into song.json`;
    case "riffbox_delete_draft":
      deleteDraft(dir, requireString(args, "name"));
      return `Deleted draft "${args.name}"`;
    case "riffbox_add_track": {
      const { saved, result } = edit((project) =>
        addTrack(project, String(args.kind), { ...trackFields(args), name: requireString(args, "name") }),
      );
      return text(findTrack(saved, result.id));
    }
    case "riffbox_set_track": {
      const { saved, result } = editTrack((track, project) => updateTrack(project, track, trackFields(args)));
      return text(findTrack(saved, result.id));
    }
    case "riffbox_remove_track": {
      const { result } = editTrack((track, project) => {
        project.tracks = project.tracks.filter((t) => t !== track);
      });
      return `Removed track "${result.name}" (${result.id})`;
    }
    case "riffbox_add_notes": {
      const notes = notesFromInput(args.notes);
      const { result } = editTrack((track) => track.notes.push(...notes));
      return `Added ${notes.length} note(s) to "${result.name}".`;
    }
    case "riffbox_set_notes": {
      const notes = notesFromInput(args.notes);
      const { result } = editTrack((track) => {
        track.notes = notes;
      });
      return `Set ${notes.length} note(s) on "${result.name}".`;
    }
    case "riffbox_clear_notes": {
      const { result } = editTrack((track) => {
        track.notes = [];
      });
      return `Cleared notes on "${result.name}".`;
    }
    case "riffbox_render": {
      const { files, warnings } = renderFiles(dir, loadProject(dir, draft), parseRenderModes([String(args.mode ?? "mix")]));
      return text({ files: files.map(({ kind, path }) => ({ kind, path })), ...(warnings.length ? { warnings } : {}) });
    }
    case "riffbox_analyze_audio": {
      const path = resolve(requireString(args, "file"));
      const bpm = optionalNumber(args.bpm) ?? loadProject(dir, draft).bpm;
      const { durationSec, notes } = analyzeWavFile(path, { bpm, quantize });
      return text({ bpm, durationSec, notes });
    }
    case "riffbox_add_take": {
      const { project: _project, ...take } = addTake(dir, readInputFile(resolve(requireString(args, "file"))), {
        draft,
        name: optionalString(args.name) ?? "Voice",
        quantize,
      });
      return text(take);
    }
    case "riffbox_import_midi": {
      const path = resolve(requireString(args, "file"));
      const { saved, result } = edit((project) => importMidi(project, path, Boolean(args.keepTempo)));
      return text({ ok: true, bpm: saved.bpm, tracks: result.tracks.map(trackBrief) });
    }
    case "riffbox_earshot": {
      const targetLufs = optionalNumber(args.targetLufs) ?? -14;
      if (args.file) {
        const path = resolve(requireString(args, "file"));
        return text(analyzeWavBytes(readInputFile(path), { targetLufs, label: path }));
      }
      const project = loadProject(dir, draft);
      return text(
        analyzeProject(project, audioLoader(dir), { targetLufs, label: draft ? `draft "${draft}"` : project.name }),
      );
    }
    case "riffbox_place_note":
      return text({
        noteNaming: "C4 = middle C (MIDI 60). Sharps with #, flats with b.",
        drums: DRUM_MAP,
        units: "All times in beats (quarter note = 1 beat); 4/4 bar = 4 beats.",
        synthInstruments: PRESET_IDS,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function runMcp(dirArg?: string): Promise<void> {
  const dir = songDir(dirArg);
  const rl = createInterface({ input: process.stdin, terminal: false });
  const write = (obj: unknown) => process.stdout.write(`${JSON.stringify(obj)}\n`);

  rl.on("line", (line) => {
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
              serverInfo: { name: "riffbox", version: VERSION },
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
            const textOut = callTool(dir, name, args);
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
