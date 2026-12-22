#!/usr/bin/env bun
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import {
  acceptDraft,
  addTakeFromFile,
  assertUniqueTrackName,
  createDraft,
  createSong,
  deleteDraft,
  ensureSongDir,
  findTrack,
  freshProject,
  importAudioTrack,
  listDrafts,
  loadProject,
  normalizeProject,
  saveProject,
  songDir,
  storeAudioTake,
  trackSummary,
  audioPath,
  uniqueTrackName,
} from "./core/project.ts";
import { buildSampleProject } from "./core/sample.ts";
import { renderProject } from "./core/render.ts";
import { encodeWav, decodeWav, toMono } from "./core/wav.ts";
import { notesFromAudio } from "./core/pitch.ts";
import { midiToTracks, projectToMidi } from "./core/midi.ts";
import { analyzeProject, analyzeWavBytes, formatEarshotReport } from "./core/earshot.ts";
import { basename } from "node:path";
import { SYNTH_PRESETS, getPreset } from "./core/instruments.ts";
import { DRUM_VOICES, TRACK_COLORS, parsePitch, newId, noteName, type Note, type Track } from "./core/types.ts";

interface Parsed {
  cmd: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): Parsed {
  const cmd: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const boolFlags = new Set(["json", "help", "no-open", "empty", "mute", "unmute", "solo", "unsolo", "stdin", "verbose", "keep-tempo"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      cmd.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
        continue;
      }
      const key = a.slice(2);
      if (boolFlags.has(key)) {
        flags[key] = true;
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i++;
        }
      }
    } else if (a === "-h") {
      flags.help = true;
    } else if (a === "-j") {
      flags.json = true;
    } else {
      cmd.push(a);
    }
  }
  return { cmd, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : undefined;
}

function numFlag(flags: Record<string, string | boolean>, key: string): number | undefined {
  const v = strFlag(flags, key);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${key} must be a number, got "${v}"`);
  return n;
}

const HELP = `riffbox — a tiny DAW that lives in a folder, for humans and agents.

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
  riffbox notes import <track> <file.json|-->      # [{pitch,start,length,velocity}] (--stdin reads stdin)
  riffbox notes set <track> <file.json|-->         # replace all notes in the track
  riffbox notes rm <track> <note-id>
  riffbox notes clear <track>
  riffbox draft list [--json]
  riffbox draft new <name> [--from main|<draft>]
  riffbox draft show <name>
  riffbox draft accept <name>                      # promote a draft to song.json
  riffbox draft rm <name>
  riffbox render [--draft <name>] [--mode mix|stems|midi|all] [--out file.wav] [--json]
  riffbox earshot [file.wav] [--draft <name>] [--target-lufs -14] [--json]   # listen + critique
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

function out(flags: Record<string, string | boolean>, data: unknown, human: () => string): void {
  if (flags.json) console.log(JSON.stringify(data, null, 2));
  else console.log(human());
}

function readNoteSpec(raw: any): Omit<Note, "id"> {
  if (!raw || typeof raw !== "object") {
    throw new Error("Each note must be an object with pitch, start, length and velocity");
  }
  let pitch: number | null;
  if (typeof raw?.pitch === "string") pitch = parsePitch(raw.pitch);
  else pitch = parsePitch(Number(raw?.pitch ?? 60));
  if (pitch === null) throw new Error(`Invalid pitch: ${JSON.stringify(raw?.pitch)}`);
  const start = Number(raw.start ?? 0);
  const length = Number(raw.length ?? 1);
  const velocity = Number(raw.velocity ?? 0.8);
  if (!Number.isFinite(start) || start < 0) throw new Error(`Invalid start beat: ${raw.start}`);
  if (!Number.isFinite(length) || length <= 0) throw new Error(`Invalid length: ${raw.length}`);
  return {
    pitch,
    start,
    length,
    velocity: Number.isFinite(velocity) ? Math.max(0.01, Math.min(1, velocity)) : 0.8,
  };
}

function readJsonInput(flags: Record<string, string | boolean>, positional: string | undefined): any {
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

async function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  const dirArg = strFlag(flags, "dir");
  const dir = songDir(dirArg);
  const draft = strFlag(flags, "draft") ?? null;
  const command = cmd[0];

  if (!command || flags.help || command === "help") {
    console.log(HELP);
    return;
  }
  if (command === "version" || command === "--version") {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8"));
    console.log(`riffbox ${pkg.version}`);
    return;
  }

  if (command === "init" || command === "new") {
    const target = songDir(cmd[1] || dirArg || process.cwd());
    const sample = buildSampleProject();
    let project = flags.empty
      ? freshProject({ name: strFlag(flags, "name") ?? "Untitled song" })
      : sample.main;
    if (flags.empty) {
      if (numFlag(flags, "bpm")) project.bpm = numFlag(flags, "bpm")!;
      if (numFlag(flags, "bars")) project.bars = numFlag(flags, "bars")!;
    } else {
      if (strFlag(flags, "name")) project.name = strFlag(flags, "name")!;
      if (numFlag(flags, "bpm")) project.bpm = numFlag(flags, "bpm")!;
      if (numFlag(flags, "bars")) project.bars = numFlag(flags, "bars")!;
    }
    project = normalizeProject(project);
    mkdirSync(target, { recursive: true });
    createSong(target, project);
    if (!flags.empty) {
      // Include the alternate draft with the sample so the studio has something to audition.
      try {
        const draftProject = { ...sample.draft.project, name: project.name };
        saveProject(target, draftProject, sample.draft.name);
      } catch {
        /* ignore */
      }
    }
    out(flags, { ok: true, dir: target, project }, () =>
      `Created ${project.name} in ${target}\n  start the studio: cd ${target} && riffbox studio`,
    );
    return;
  }

  if (command === "studio") {
    const { startServer } = await import("./server.ts");
    const port = numFlag(flags, "port") ?? 4173;
    let srv: ReturnType<typeof startServer>;
    try {
      srv = startServer({ dir, port, quiet: Boolean(flags.json) });
    } catch (err) {
      if (String(err).includes("EADDRINUSE") || String(err).toLowerCase().includes("in use")) {
        srv = startServer({ dir, port: port + 1, quiet: Boolean(flags.json) });
      } else throw err;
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
      const name = cmd[2] ?? strFlag(flags, "name") ?? "Track";
      const kindRaw = strFlag(flags, "kind") ?? "synth";
      if (!["synth", "drums", "audio"].includes(kindRaw)) cliError("--kind must be synth, drums or audio");
      const kind = kindRaw as Track["kind"];
      const project = loadProject(dir, draft);
      const trackName = name.trim().slice(0, 80) || name;
      assertUniqueTrackName(project, trackName);
      const instrument = strFlag(flags, "instrument");
      if (instrument && kind === "synth" && !SYNTH_PRESETS.some((p) => p.id === instrument)) {
        cliError(`Unknown synth instrument "${instrument}". Try: ${SYNTH_PRESETS.map((p) => p.id).join(", ")}`);
      }
      const track: Track = {
        id: newId("t"),
        name: trackName,
        kind,
        color: strFlag(flags, "color") ?? TRACK_COLORS[project.tracks.length % TRACK_COLORS.length],
        volume: numFlag(flags, "volume") ?? 1,
        pan: numFlag(flags, "pan") ?? 0,
        notes: [],
        ...(kind === "synth" ? { instrument: instrument ?? "keys" } : {}),
        ...(kind === "drums" ? { instrument: instrument ?? "studio" } : {}),
        ...(kind === "audio" ? { clips: [] } : {}),
      };
      project.tracks.push(track);
      saveProject(dir, project, draft);
      out(flags, track, () => `Added ${kind} track "${track.name}" (${track.id})`);
      return;
    }
    if (sub === "set") {
      const ref = cmd[2];
      if (!ref) cliError("Usage: riffbox track set <track> [flags]");
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      if (strFlag(flags, "name") !== undefined) {
        const nextName = strFlag(flags, "name")!.trim().slice(0, 80) || track.name;
        assertUniqueTrackName(project, nextName, track.id);
        track.name = nextName;
      }
      if (strFlag(flags, "instrument") !== undefined) {
        const inst = strFlag(flags, "instrument")!;
        if (track.kind === "synth" && !SYNTH_PRESETS.some((p) => p.id === inst)) cliError(`Unknown instrument "${inst}"`);
        track.instrument = inst;
      }
      if (numFlag(flags, "volume") !== undefined) track.volume = numFlag(flags, "volume")!;
      if (numFlag(flags, "pan") !== undefined) track.pan = numFlag(flags, "pan")!;
      if (strFlag(flags, "color") !== undefined) track.color = strFlag(flags, "color")!;
      if (flags.mute) track.mute = true;
      if (flags.unmute) delete track.mute;
      if (flags.solo) track.solo = true;
      if (flags.unsolo) delete track.solo;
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
      const spec = readNoteSpec({
        pitch: pitchRaw,
        start: numFlag(flags, "start") ?? 0,
        length: numFlag(flags, "length") ?? 1,
        velocity: numFlag(flags, "velocity") ?? 0.8,
      });
      const note: Note = { id: newId("n"), ...spec };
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
      if (!ref) cliError(`Usage: riffbox notes ${sub} <track> <file.json|-->`);
      const project = loadProject(dir, draft);
      const track = findTrack(project, ref);
      const raw = readJsonInput(flags, cmd[3]);
      if (!Array.isArray(raw)) cliError("Expected a JSON array of {pitch, start, length, velocity}");
      const notes = raw.map((r) => ({ id: newId("n"), ...readNoteSpec(r) }));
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
    let report: ReturnType<typeof analyzeProject>;
    if (file) {
      const path = resolve(file);
      if (!existsSync(path)) cliError(`No file at ${path}`);
      try {
        report = analyzeWavBytes(new Uint8Array(readFileSync(path)), { targetLufs, label: basename(path) });
      } catch (err) {
        cliError(`Could not listen to ${path}: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      const project = loadProject(dir, draft);
      const loadAudio = (name: string) => {
        try {
          const p = audioPath(dir, name);
          return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
        } catch {
          return null;
        }
      };
      report = analyzeProject(project, loadAudio, {
        targetLufs,
        label: draft ? `draft "${draft}"` : project.name,
      });
    }
    out(flags, report, () => formatEarshotReport(report));
    return;
  }

  if (command === "render") {
    const project = loadProject(dir, draft);
    const mode = strFlag(flags, "mode") ?? "mix";
    if (!["mix", "stems", "midi", "all"].includes(mode)) cliError("--mode must be mix, stems, midi or all");
    if (mode === "all" && strFlag(flags, "out")) cliError("--out works with a single mode (mix, stems or midi), not --mode all");
    const modes = mode === "all" ? ["mix", "stems", "midi"] : [mode];
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "song";
    const rendersDir = join(dir, "renders");
    mkdirSync(rendersDir, { recursive: true });
    const written: { kind: string; path: string }[] = [];
    const warnings: string[] = [];
    const audioFiles = (name: string) => {
      try {
        const p = audioPath(dir, name);
        return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
      } catch {
        return null;
      }
    };
    if (modes.includes("mix") || modes.includes("stems")) {
      const audio = renderProject(project, { loadAudio: audioFiles });
      if (modes.includes("mix")) {
        const wav = encodeWav([audio.left, audio.right], audio.sampleRate);
        const outPath = strFlag(flags, "out") ?? join(rendersDir, `${slug}-mix.wav`);
        writeFileSync(outPath, wav);
        written.push({ kind: "mix", path: outPath });
      }
      if (modes.includes("stems")) {
        const stemsDir = join(rendersDir, "stems");
        mkdirSync(stemsDir, { recursive: true });
        for (const track of project.tracks) {
          const stem = audio.stems[track.id];
          if (!stem || stem.left.length === 0) continue;
          const wav = encodeWav([stem.left, stem.right], audio.sampleRate);
          const tslug = track.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || track.id;
          const p = join(stemsDir, `${slug}-${tslug}.wav`);
          writeFileSync(p, wav);
          written.push({ kind: "stem", path: p });
        }
      }
      if (audio.warnings.length) {
        warnings.push(...audio.warnings);
        if (!flags.json) {
          for (const w of audio.warnings) console.error(`warning: ${w}`);
        }
      }
    }
    if (modes.includes("midi")) {
      const outPath = strFlag(flags, "out") ?? join(rendersDir, `${slug}.mid`);
      writeFileSync(outPath, projectToMidi(project));
      written.push({ kind: "midi", path: outPath });
    }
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
      const res = addTakeFromFile(dir, resolve(file), {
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
      const f = storeAudioTake(dir, new Uint8Array(readFileSync(resolve(file))), strFlag(flags, "name") ?? "take");
      out(flags, { file: f }, () => `Stored audio/${f}`);
      return;
    }
    cliError("Usage: riffbox take add <file.wav>");
  }

  if (command === "analyze") {
    const file = cmd[1];
    if (!file) cliError("Usage: riffbox analyze <file.wav> [--bpm 100] [--quantize 0.25]");
    const wav = decodeWav(new Uint8Array(readFileSync(resolve(file))));
    const mono = toMono(wav, 44100);
    const bpm = numFlag(flags, "bpm") ?? 100;
    const quantize = numFlag(flags, "quantize") ?? 0.25;
    const { notes, frames } = notesFromAudio(mono, 44100, { bpm, quantize });
    out(flags, { durationSec: mono.length / 44100, bpm, quantize, notes, voicedFrames: frames.filter((f) => f.midi !== null).length, totalFrames: frames.length }, () =>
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
    const path = resolve(file);
    if (!existsSync(path)) cliError(`No file at ${path}`);
    let parsed: ReturnType<typeof midiToTracks>;
    try {
      parsed = midiToTracks(new Uint8Array(readFileSync(path)));
    } catch (err) {
      cliError(`Could not read MIDI: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (parsed.tracks.length === 0) cliError("No notes found in that MIDI file");
    const project = loadProject(dir, draft);
    for (const tr of parsed.tracks) {
      tr.name = uniqueTrackName(project, tr.name);
      project.tracks.push(tr);
    }
    const tempoUsed = parsed.bpm !== null && !flags["keep-tempo"];
    if (tempoUsed) project.bpm = parsed.bpm!;
    const saved = normalizeProject(project);
    saveProject(dir, saved, draft);
    const noteCount = parsed.tracks.reduce((sum, t) => sum + t.notes.length, 0);
    out(
      flags,
      { ok: true, tracks: parsed.tracks.map((t) => ({ id: t.id, name: t.name, kind: t.kind, notes: t.notes.length })), bpm: saved.bpm, notes: noteCount },
      () =>
        `Imported ${parsed.tracks.length} track(s), ${noteCount} notes${tempoUsed ? ` at ${saved.bpm} BPM` : ""}: ` +
        parsed.tracks.map((t) => `${t.name} (${t.kind}, ${t.notes.length})`).join(", "),
    );
    return;
  }

  if (command === "instruments") {
    const data = SYNTH_PRESETS.map((p) => ({ id: p.id, name: p.name, blurb: p.blurb }));
    out(flags, { synth: data, drums: [{ id: "studio", name: "Studio kit" }], drumVoices: DRUM_VOICES }, () =>
      SYNTH_PRESETS.map((p) => `${p.id.padEnd(10)} ${p.name} — ${p.blurb}`).join("\n"),
    );
    return;
  }

  cliError(`Unknown command "${command}". Run \`riffbox --help\`.`);
}

main().catch((err) => {
  console.error(`riffbox: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
