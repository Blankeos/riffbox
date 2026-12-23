#!/usr/bin/env bun
import { mkdirSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { basename, resolve } from "node:path";
import {
  addTrack,
  analyzeWavFile,
  importMidi,
  noteFromInput,
  notesFromInput,
  trackBrief,
  updateTrack,
} from "./core/edit.ts";
import { analyzeProject, analyzeWavBytes, formatEarshotReport } from "./core/earshot.ts";
import { parseRenderModes, renderFiles } from "./core/export.ts";
import { DRUM_KITS, SYNTH_PRESETS } from "./core/instruments.ts";
import {
  acceptDraft,
  addTake,
  audioLoader,
  createDraft,
  createSong,
  deleteDraft,
  findTrack,
  freshProject,
  importAudioTrack,
  listDrafts,
  loadProject,
  normalizeProject,
  readInputFile,
  saveProject,
  songDir,
  storeAudioTake,
  trackSummary,
} from "./core/project.ts";
import { buildSampleProject } from "./core/sample.ts";
import { DRUM_VOICES, noteName } from "./core/types.ts";
import { VERSION } from "./version.ts";

type Flags = Record<string, string | boolean>;

const BOOL_FLAGS = new Set([
  "json", "help", "version", "no-open", "empty", "mute", "unmute", "solo", "unsolo", "stdin", "keep-tempo",
]);
const VALUE_FLAGS = new Set([
  "dir", "draft", "name", "bpm", "bars", "port", "kind", "instrument", "volume", "pan", "color", "pitch",
  "start", "length", "velocity", "from", "mode", "out", "target-lufs", "quantize",
]);
const SHORT_FLAGS: Record<string, string> = { "-h": "help", "-j": "json" };

/** Unknown or valueless flags are errors: a typo in --draft must not edit song.json. */
function parseArgs(argv: string[]): { cmd: string[]; flags: Flags } {
  const cmd: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      cmd.push(...argv.slice(i + 1));
      break;
    }
    if (SHORT_FLAGS[arg]) {
      flags[SHORT_FLAGS[arg]] = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      cmd.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const key = arg.slice(2, eq < 0 ? undefined : eq);
    if (BOOL_FLAGS.has(key)) {
      flags[key] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(key)) throw new Error(`Unknown flag --${key}. Run \`riffbox --help\`.`);
    const value = eq < 0 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value === "" || (eq < 0 && value.startsWith("--"))) {
      throw new Error(`--${key} needs a value`);
    }
    flags[key] = value;
  }
  return { cmd, flags };
}

function strFlag(flags: Flags, key: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : undefined;
}

function numFlag(flags: Flags, key: string): number | undefined {
  const v = strFlag(flags, key);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${key} must be a number, got "${v}"`);
  return n;
}

const HELP = `riffbox — a small DAW that lives in a folder

USAGE
  riffbox init [folder] [--name "Song"] [--bpm 100] [--bars 8] [--empty]
  riffbox studio [--port 4173] [--no-open]
  riffbox show [--draft <name>] [--json]
  riffbox track ls [--json]
  riffbox track add <name> [--kind synth|drums|audio] [--instrument <id>] [--volume 1] [--pan 0] [--color css] [--draft <name>]
  riffbox track set <track> [--name] [--instrument] [--volume 1] [--pan 0] [--color css] [--mute|--unmute] [--solo|--unsolo] [--draft <name>]
  riffbox track rm <track> [--draft <name>]
  riffbox notes ls <track>
  riffbox notes add <track> --pitch C4 --start 0 --length 1 [--velocity 0.8]
  riffbox notes import <track> <file.json|->       # append [{pitch,start,length,velocity}] (- reads stdin)
  riffbox notes set <track> <file.json|->          # replace all notes in the track
  riffbox notes rm <track> <note-id>
  riffbox notes clear <track>
  riffbox draft list [--json]
  riffbox draft new <name> [--from main|<draft>]
  riffbox draft show <name>
  riffbox draft accept <name>                      # promote a draft to song.json
  riffbox draft rm <name>
  riffbox render [--draft <name>] [--mode mix|stems|midi|all] [--out file.wav] [--json]
  riffbox earshot [file.wav] [--draft <name>] [--target-lufs -14] [--json]   # check a mix
  riffbox take add <file.wav> [--name Voice] [--quantize 0.25] [--draft <name>]
  riffbox take store <file.wav> [--name take]      # copy a WAV into audio/ only
  riffbox analyze <file.wav> [--bpm 100] [--quantize 0.25] [--json]
  riffbox import <file.wav> [--name <name>] [--draft <name>]   # add a plain audio clip track
  riffbox import-midi <file.mid> [--keep-tempo] [--draft <name>]  # add MIDI tracks (and use the file tempo)
  riffbox instruments [--json]                     # list synth presets and drum voices
  riffbox mcp [--dir <folder>]                     # MCP server on stdio (for agents)
  riffbox version

GLOBAL FLAGS
  --dir <folder>   song folder (default: current folder or RIFFBOX_DIR)
  --draft <name>   edit/render a draft instead of song.json (where supported)
  --json, -j       machine-readable output
  --no-open        studio: don't open the browser

Everything lives in plain files: song.json, drafts/<name>.json, audio/*.wav, renders/*.
Tracks: synth (keys, bass, lead, pad, pluck, bell, strings), drums (studio), audio.`;

function out(flags: Flags, data: unknown, human: () => string): void {
  if (flags.json) console.log(JSON.stringify(data, null, 2));
  else console.log(human());
}

function readJsonInput(flags: Flags, positional: string | undefined): unknown {
  let text: string;
  if (flags.stdin || positional === "-") {
    text = readFileSync(0, "utf8");
  } else if (positional) {
    text = readFileSync(positional, "utf8");
  } else {
    throw new Error("Pass a JSON file path or --stdin");
  }
  return JSON.parse(text);
}

function cliError(message: string): never {
  console.error(`riffbox: ${message}`);
  process.exit(1);
}

function trackFlags(flags: Flags) {
  return {
    name: strFlag(flags, "name"),
    instrument: strFlag(flags, "instrument"),
    volume: numFlag(flags, "volume"),
    pan: numFlag(flags, "pan"),
    color: strFlag(flags, "color"),
    mute: flags.mute ? true : flags.unmute ? false : undefined,
    solo: flags.solo ? true : flags.unsolo ? false : undefined,
  };
}

async function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  const dir = songDir(strFlag(flags, "dir"));
  const draft = strFlag(flags, "draft") ?? null;
  const command = cmd[0];

  if (command === "version" || flags.version) {
    console.log(`riffbox ${VERSION}`);
    return;
  }
  if (!command || flags.help || command === "help") {
    console.log(HELP);
    return;
  }

  if (command === "init" || command === "new") {
    const target = songDir(cmd[1] ?? strFlag(flags, "dir") ?? process.cwd());
    const sample = buildSampleProject();
    const base = flags.empty ? freshProject() : sample.main;
    const project = normalizeProject({
      ...base,
      name: strFlag(flags, "name") ?? base.name,
      bpm: numFlag(flags, "bpm") ?? base.bpm,
      bars: numFlag(flags, "bars") ?? base.bars,
    });
    mkdirSync(target, { recursive: true });
    createSong(target, project);
    if (!flags.empty) {
      // The sample ships with a draft so there is something to audition.
      saveProject(target, { ...sample.draft.project, name: project.name }, sample.draft.name);
    }
    out(flags, { ok: true, dir: target, project }, () =>
      `Created ${project.name} in ${target}\n  start the studio: cd ${target} && riffbox studio`,
    );
    return;
  }

  if (command === "studio") {
    const { startServer } = await import("./server.ts");
    let port = numFlag(flags, "port") ?? 4173;
    const lastPort = port + 9;
    let srv: ReturnType<typeof startServer>;
    for (;;) {
      try {
        srv = startServer({ dir, port });
        break;
      } catch (err) {
        if (!/EADDRINUSE|in use/i.test(String(err)) || port >= lastPort) throw err;
        port++;
      }
    }
    console.log(`riffbox studio  →  ${srv.url}`);
    console.log(`song: ${dir}`);
    if (!flags["no-open"] && !process.env.CI) {
      try {
        const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
        const args = process.platform === "win32" ? ["/c", "start", "", srv.url] : [srv.url];
        const child = spawn(opener, args, { stdio: "ignore", detached: true });
        child.unref();
      } catch {
        /* no browser available */
      }
    }
    process.on("SIGINT", () => {
      srv.stop();
      process.exit(0);
    });
    process.on("SIGTERM", () => {
      srv.stop();
      process.exit(0);
    });
    await new Promise(() => {});
    return;
  }

  if (command === "mcp") {
    const { runMcp } = await import("./mcp.ts");
    await runMcp(dir);
    return;
  }

  if (command === "show") {
    const project = loadProject(dir, draft);
    out(flags, project, () => trackSummary(project));
    return;
  }

  if (command === "track" || command === "tracks") {
    const sub = command === "tracks" ? "ls" : cmd[1];
    if (!sub || sub === "ls" || sub === "list") {
      const project = loadProject(dir, draft);
      out(flags, project.tracks, () => trackSummary(project));
      return;
    }
    if (sub === "add") {
      const name = cmd[2] ?? strFlag(flags, "name");
      if (!name) cliError("Usage: riffbox track add <name> [--kind synth|drums|audio] [--instrument <id>]");
      const kind = strFlag(flags, "kind") ?? "synth";
      const draftProject = loadProject(dir, draft);
      const { id } = addTrack(draftProject, kind, { ...trackFlags(flags), name });
      const project = normalizeProject(draftProject);
      const track = findTrack(project, id);
      saveProject(dir, project, draft);
      out(flags, track, () => `Added ${kind} track "${track.name}" (${track.id})`);
      return;
    }
    if (sub === "set") {
      const ref = cmd[2];
      if (!ref) cliError("Usage: riffbox track set <track> [flags]");
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      updateTrack(project, track, trackFlags(flags));
      const saved = normalizeProject(project);
      saveProject(dir, saved, draft);
      const updated = findTrack(saved, track.id);
      out(flags, updated, () => `Updated "${updated.name}"`);
      return;
    }
    if (sub === "rm" || sub === "remove") {
      const ref = cmd[2];
      if (!ref) cliError("Usage: riffbox track rm <track>");
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      project.tracks = project.tracks.filter((t) => t.id !== track.id);
      saveProject(dir, project, draft);
      out(flags, { ok: true, removed: track.id }, () => `Removed track "${track.name}"`);
      return;
    }
    cliError(`Unknown track command "${sub}". Try: ls, add, set, rm`);
  }

  if (command === "notes" || command === "note") {
    const sub = cmd[1];
    if (sub === "ls" || sub === "list") {
      const ref = cmd[2];
      if (!ref) cliError("Usage: riffbox notes ls <track>");
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      out(flags, track.notes, () =>
        track.notes.length
          ? track.notes.map((n) => `${n.id}  ${noteName(n.pitch).padEnd(4)} start ${n.start}  len ${n.length}  vel ${n.velocity}`).join("\n")
          : "(no notes)",
      );
      return;
    }
    if (sub === "add") {
      const ref = cmd[2];
      if (!ref) cliError("Usage: riffbox notes add <track> --pitch C4 --start 0 --length 1 [--velocity 0.8]");
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      const pitchRaw = strFlag(flags, "pitch");
      if (pitchRaw === undefined) cliError("--pitch is required (e.g. C4 or 60)");
      const note = noteFromInput({
        pitch: pitchRaw,
        start: numFlag(flags, "start"),
        length: numFlag(flags, "length"),
        velocity: numFlag(flags, "velocity"),
      });
      track.notes.push(note);
      const saved = normalizeProject(project);
      saveProject(dir, saved, draft);
      const savedNote = findTrack(saved, track.id).notes.find((n) => n.id === note.id) ?? note;
      out(flags, savedNote, () =>
        `Added ${noteName(savedNote.pitch)} at beat ${savedNote.start} (${savedNote.id}) on "${track.name}"`,
      );
      return;
    }
    if (sub === "import" || sub === "set") {
      const ref = cmd[2];
      if (!ref) cliError(`Usage: riffbox notes ${sub} <track> <file.json|->`);
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      const notes = notesFromInput(readJsonInput(flags, cmd[3]));
      track.notes = sub === "set" ? notes : [...track.notes, ...notes];
      saveProject(dir, project, draft);
      out(flags, track.notes, () => `${sub === "set" ? "Set" : "Added"} ${notes.length} note(s) on "${track.name}" (${track.notes.length} total)`);
      return;
    }
    if (sub === "rm" || sub === "remove") {
      const [ref, noteId] = [cmd[2], cmd[3]];
      if (!ref || !noteId) cliError("Usage: riffbox notes rm <track> <note-id>");
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      const before = track.notes.length;
      track.notes = track.notes.filter((n) => n.id !== noteId);
      if (track.notes.length === before) cliError(`No note "${noteId}" on "${track.name}"`);
      saveProject(dir, project, draft);
      out(flags, { ok: true }, () => `Removed note ${noteId}`);
      return;
    }
    if (sub === "clear") {
      const ref = cmd[2];
      if (!ref) cliError("Usage: riffbox notes clear <track>");
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      track.notes = [];
      saveProject(dir, project, draft);
      out(flags, { ok: true }, () => `Cleared notes on "${track.name}"`);
      return;
    }
    cliError(`Unknown notes command "${sub}". Try: ls, add, import, set, rm, clear`);
  }

  if (command === "draft" || command === "drafts") {
    const sub = command === "drafts" ? "list" : cmd[1];
    if (!sub || sub === "ls" || sub === "list") {
      const drafts = listDrafts(dir);
      out(flags, drafts, () =>
        drafts.length
          ? drafts.map((d) => `${d.name.padEnd(16)} ${d.title} · ${d.bpm} BPM · ${d.tracks} tracks · ${d.notes} notes`).join("\n")
          : "(no drafts)",
      );
      return;
    }
    if (sub === "new") {
      const name = cmd[2];
      if (!name) cliError("Usage: riffbox draft new <name> [--from main|<draft>]");
      const from = strFlag(flags, "from") ?? "main";
      const info = createDraft(dir, name, from);
      out(flags, info, () => `Created draft "${info.name}" from ${from}`);
      return;
    }
    if (sub === "show") {
      const name = cmd[2];
      if (!name) cliError("Usage: riffbox draft show <name>");
      const project = loadProject(dir, name);
      out(flags, project, () => trackSummary(project));
      return;
    }
    if (sub === "accept") {
      const name = cmd[2];
      if (!name) cliError("Usage: riffbox draft accept <name>");
      const project = acceptDraft(dir, name);
      out(flags, project, () => `Accepted draft "${name}" → song.json`);
      return;
    }
    if (sub === "rm" || sub === "remove") {
      const name = cmd[2];
      if (!name) cliError("Usage: riffbox draft rm <name>");
      deleteDraft(dir, name);
      out(flags, { ok: true }, () => `Removed draft "${name}"`);
      return;
    }
    cliError(`Unknown draft command "${sub}". Try: list, new, show, accept, rm`);
  }

  if (command === "earshot") {
    const targetLufs = numFlag(flags, "target-lufs") ?? -14;
    const file = cmd[1];
    const project = file ? null : loadProject(dir, draft);
    const report = project
      ? analyzeProject(project, audioLoader(dir), { targetLufs, label: draft ? `draft "${draft}"` : project.name })
      : analyzeWavBytes(readInputFile(resolve(file)), { targetLufs, label: basename(file) });
    out(flags, report, () => formatEarshotReport(report));
    return;
  }

  if (command === "render") {
    const mode = strFlag(flags, "mode") ?? "mix";
    const outPath = strFlag(flags, "out");
    if (outPath && mode !== "mix" && mode !== "midi") cliError("--out works with --mode mix or --mode midi");
    const { files, warnings } = renderFiles(dir, loadProject(dir, draft), parseRenderModes([mode]), { out: outPath });
    if (!flags.json) for (const w of warnings) console.error(`warning: ${w}`);
    const written = files.map(({ kind, path }) => ({ kind, path }));
    out(flags, { ok: true, files: written, ...(warnings.length ? { warnings } : {}) }, () =>
      written.map((w) => `${w.kind}: ${w.path}`).join("\n"),
    );
    return;
  }

  if (command === "take") {
    const sub = cmd[1];
    if (sub === "add") {
      const file = cmd[2];
      if (!file) cliError("Usage: riffbox take add <file.wav> [--name Hum] [--quantize 0.25]");
      const res = addTake(dir, readInputFile(resolve(file)), {
        draft,
        name: strFlag(flags, "name") ?? "Voice",
        quantize: numFlag(flags, "quantize") ?? 0.25,
      });
      out(flags, { audioFile: res.audioFile, durationSec: res.durationSec, notes: res.notes, audioTrackId: res.audioTrackId, melodyTrackId: res.melodyTrackId }, () =>
        `Stored take audio/${res.audioFile} (${res.durationSec}s), detected ${res.notes.length} note(s) and added two tracks.`,
      );
      return;
    }
    if (sub === "store") {
      const file = cmd[2];
      if (!file) cliError("Usage: riffbox take store <file.wav>");
      const f = storeAudioTake(dir, readInputFile(resolve(file)), strFlag(flags, "name") ?? "take");
      out(flags, { file: f }, () => `Stored audio/${f}`);
      return;
    }
    cliError("Usage: riffbox take add <file.wav>");
  }

  if (command === "analyze") {
    const file = cmd[1];
    if (!file) cliError("Usage: riffbox analyze <file.wav> [--bpm 100] [--quantize 0.25]");
    const bpm = numFlag(flags, "bpm") ?? 100;
    const quantize = numFlag(flags, "quantize") ?? 0.25;
    const { durationSec, notes, frames } = analyzeWavFile(resolve(file), { bpm, quantize });
    out(flags, { durationSec, bpm, quantize, notes, voicedFrames: frames.filter((f) => f.midi !== null).length, totalFrames: frames.length }, () =>
      notes.map((n) => `${noteName(n.pitch)} start ${n.start} len ${n.length} vel ${n.velocity}`).join("\n") || "(no melody detected)",
    );
    return;
  }

  if (command === "import") {
    const file = cmd[1];
    if (!file) cliError("Usage: riffbox import <file.wav> [--name Clip]");
    const res = importAudioTrack(dir, resolve(file), { draft, name: strFlag(flags, "name") });
    out(flags, res, () => `Imported audio/${res.file} on track ${res.trackId}`);
    return;
  }

  if (command === "import-midi") {
    const file = cmd[1];
    if (!file) cliError("Usage: riffbox import-midi <file.mid> [--keep-tempo] [--draft <name>]");
    const project = loadProject(dir, draft);
    const { tracks, tempoUsed } = importMidi(project, resolve(file), Boolean(flags["keep-tempo"]));
    const saved = normalizeProject(project);
    saveProject(dir, saved, draft);
    const noteCount = tracks.reduce((sum, t) => sum + t.notes.length, 0);
    out(
      flags,
      { ok: true, tracks: tracks.map(trackBrief), bpm: saved.bpm, notes: noteCount },
      () =>
        `Imported ${tracks.length} track(s), ${noteCount} notes${tempoUsed ? ` at ${saved.bpm} BPM` : ""}: ` +
        tracks.map((t) => `${t.name} (${t.kind}, ${t.notes.length})`).join(", "),
    );
    return;
  }

  if (command === "instruments") {
    const data = SYNTH_PRESETS.map((p) => ({ id: p.id, name: p.name, blurb: p.blurb }));
    out(flags, { synth: data, drums: DRUM_KITS, drumVoices: DRUM_VOICES }, () =>
      SYNTH_PRESETS.map((p) => `${p.id.padEnd(10)} ${p.name} — ${p.blurb}`).join("\n"),
    );
    return;
  }

  cliError(`Unknown command "${command}". Run \`riffbox --help\`.`);
}

main().catch((err) => cliError(err instanceof Error ? err.message : String(err)));
