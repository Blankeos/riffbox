import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import {
  acceptDraft,
  addTake,
  createDraft,
  deleteDraft,
  draftPath,
  ensureSongDir,
  listDrafts,
  loadProject,
  normalizeProject,
  saveProject,
  songDir,
  songPath,
  audioPath,
} from "./core/project.ts";
import { renderProject } from "./core/render.ts";
import { encodeWav } from "./core/wav.ts";
import { projectToMidi } from "./core/midi.ts";
import { analyzeProject } from "./core/earshot.ts";
import { DRUM_KITS, SYNTH_PRESETS } from "./core/instruments.ts";
import { DRUM_VOICES, type RiffProject } from "./core/types.ts";

export interface ServerOptions {
  dir?: string;
  /** Folder whose immediate subfolders are listed in the project switcher (default: parent of dir). */
  projectsDir?: string;
  port?: number;
  hostname?: string;
  quiet?: boolean;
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

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

function uiDistDir(): string {
  return resolve(import.meta.dir, "..", "ui", "dist");
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "song"
  );
}

function loadAudioFrom(dir: string, name: string): Uint8Array | null {
  try {
    const p = audioPath(dir, name);
    if (!existsSync(p)) return null;
    return new Uint8Array(readFileSync(p));
  } catch {
    return null;
  }
}

function renderToWav(dir: string, project: RiffProject, sampleRate: number): Uint8Array {
  const audio = renderProject(project, {
    sampleRate,
    loadAudio: (name) => loadAudioFrom(dir, name),
  });
  return encodeWav([audio.left, audio.right], audio.sampleRate);
}


export interface ActivityEvent {
  id: string;
  time: number;
  kind: "song" | "draft" | "audio" | "render" | "system";
  text: string;
  source: "studio" | "disk";
  draft: string | null;
}

function summariseChange(prev: RiffProject | null, next: RiffProject | null): string {
  if (!prev && next) return "created";
  if (prev && !next) return "removed";
  if (!prev || !next) return "changed";
  const parts: string[] = [];
  if (prev.name !== next.name) parts.push(`title → "${next.name}"`);
  if (prev.bpm !== next.bpm) parts.push(`tempo ${prev.bpm} → ${next.bpm} BPM`);
  if (prev.bars !== next.bars) parts.push(`bars ${prev.bars} → ${next.bars}`);
  if ((prev.key ?? "") !== (next.key ?? "")) parts.push(`key → ${next.key ?? "—"}`);
  const prevTracks = new Map(prev.tracks.map((t) => [t.id, t]));
  const nextTracks = new Map(next.tracks.map((t) => [t.id, t]));
  for (const t of next.tracks) {
    const p = prevTracks.get(t.id);
    if (!p) {
      parts.push(`+ ${t.kind} "${t.name}"`);
      continue;
    }
    if (p.name !== t.name) parts.push(`renamed "${p.name}" → "${t.name}"`);
    const dn = t.notes.length - p.notes.length;
    if (dn !== 0) parts.push(`${dn > 0 ? "+" : ""}${dn} note${Math.abs(dn) === 1 ? "" : "s"} on ${t.name}`);
    else if (JSON.stringify(p.notes) !== JSON.stringify(t.notes)) parts.push(`edited notes on ${t.name}`);
    if (p.instrument !== t.instrument) parts.push(`${t.name} → ${t.instrument}`);
    else if (p.volume !== t.volume || p.pan !== t.pan) parts.push(`${t.name} level/pan`);
    if (Boolean(p.mute) !== Boolean(t.mute)) parts.push(`${t.mute ? "muted" : "unmuted"} ${t.name}`);
    if (Boolean(p.solo) !== Boolean(t.solo)) parts.push(`${t.solo ? "solo" : "unsolo"} ${t.name}`);
  }
  for (const t of prev.tracks) {
    if (!nextTracks.has(t.id)) parts.push(`− track "${t.name}"`);
  }
  if (prev.master.volume !== next.master.volume || (prev.master.space ?? 0) !== (next.master.space ?? 0)) {
    parts.push("master tweak");
  }
  if ((prev.notes ?? "") !== (next.notes ?? "")) parts.push("song notes");
  return parts.slice(0, 4).join(", ") || "saved";
}

export function startServer(opts: ServerOptions = {}) {
  let dir = songDir(opts.dir);
  if (!existsSync(songPath(dir))) {
    throw new Error(`No song.json in ${dir}. Run \`riffbox init\` first, or pass \`--dir <song-folder>\`.`);
  }
  ensureSongDir(dir);
  const projectsRoot = resolve(opts.projectsDir ?? process.env.RIFFBOX_PROJECTS_DIR ?? dirname(dir));

  const projectInfo = (folder: string): ProjectInfo | null => {
    const p = join(folder, "song.json");
    if (!existsSync(p)) return null;
    try {
      const project = loadProject(folder);
      const stat = statSync(p);
      return {
        dir: resolve(folder),
        name: basename(folder),
        title: project.name,
        bpm: project.bpm,
        bars: project.bars,
        tracks: project.tracks.length,
        notes: project.tracks.reduce((sum, t) => sum + t.notes.length, 0),
        mtimeMs: stat.mtimeMs,
      };
    } catch {
      return null;
    }
  };

  const listProjects = (): ProjectInfo[] => {
    const found = new Map<string, ProjectInfo>();
    const add = (folder: string) => {
      const info = projectInfo(folder);
      if (info) found.set(info.dir, info);
    };
    add(dir);
    try {
      for (const entry of readdirSync(projectsRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) add(join(projectsRoot, entry.name));
      }
    } catch {
      /* projects root may not be readable; the current project still shows */
    }
    return [...found.values()].sort((a, b) => {
      if (a.dir === resolve(dir)) return -1;
      if (b.dir === resolve(dir)) return 1;
      return b.mtimeMs - a.mtimeMs;
    });
  };

  const basePort = opts.port ?? 4173;
  const hostname = opts.hostname ?? "127.0.0.1";
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  const activity: ActivityEvent[] = [];
  let activitySeq = 0;

  const pushActivity = (
    kind: ActivityEvent["kind"],
    text: string,
    source: ActivityEvent["source"] = "studio",
    draftName: string | null = null,
  ) => {
    const now = Date.now();
    const last = activity[0];
    if (
      last &&
      source === "studio" &&
      last.source === "studio" &&
      last.kind === kind &&
      last.draft === draftName &&
      now - last.time < 3200
    ) {
      last.text = text;
      last.time = now;
      broadcast({ type: "activity", event: { ...last } });
      return;
    }
    const ev: ActivityEvent = {
      id: `a-${++activitySeq}-${now.toString(36)}`,
      time: now,
      kind,
      text,
      source,
      draft: draftName,
    };
    activity.unshift(ev);
    if (activity.length > 80) activity.length = 80;
    broadcast({ type: "activity", event: { ...ev } });
  };

  const readSnap = (draftName: string | null): RiffProject | null => {
    try {
      return loadProject(dir, draftName);
    } catch {
      return null;
    }
  };

  const snapshotAll = (): Map<string, RiffProject | null> => {
    const map = new Map<string, RiffProject | null>();
    map.set("__main__", readSnap(null));
    const ddir = join(dir, "drafts");
    if (existsSync(ddir)) {
      for (const f of readdirSync(ddir)) {
        if (!f.endsWith(".json")) continue;
        const name = f.replace(/\.json$/, "");
        map.set(name, readSnap(name));
      }
    }
    return map;
  };

  const audioFileList = (): string[] => {
    const adir = join(dir, "audio");
    if (!existsSync(adir)) return [];
    return readdirSync(adir).filter((f) => f.endsWith(".wav")).sort();
  };

  const broadcast = (event: unknown) => {
    const payload = encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
    for (const client of clients) {
      try {
        client.enqueue(payload);
      } catch {
        clients.delete(client);
      }
    }
  };

  // Watch project files with a cheap signature poll.
  const signature = () => {
    const parts: string[] = [];
    const add = (p: string) => {
      try {
        const s = statSync(p);
        parts.push(`${p}:${s.mtimeMs}:${s.size}`);
      } catch {
        /* missing */
      }
    };
    add(songPath(dir));
    const drafts = join(dir, "drafts");
    if (existsSync(drafts)) {
      for (const f of readdirSync(drafts).sort()) if (f.endsWith(".json")) add(join(drafts, f));
    }
    const audio = join(dir, "audio");
    if (existsSync(audio)) {
      for (const f of readdirSync(audio).sort()) add(join(audio, f));
    }
    return parts.join("|");
  };
  let lastSignature = signature();
  let lastSelfWrite = 0;
  let lastSnaps = snapshotAll();
  let lastAudioFiles = audioFileList();
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      try {
        client.enqueue(encoder.encode(": ping\n\n"));
      } catch {
        clients.delete(client);
      }
    }
  }, 15000);
  const watcher = setInterval(() => {
    const sig = signature();
    if (sig !== lastSignature) {
      lastSignature = sig;
      const isSelf = Date.now() - lastSelfWrite <= 800;
      const snaps = snapshotAll();
      const audioFiles = audioFileList();
      if (!isSelf) {
        // Describe what changed on disk so the activity log reads like agent actions.
        const prevMain = lastSnaps.get("__main__") ?? null;
        const nextMain = snaps.get("__main__") ?? null;
        if (JSON.stringify(prevMain) !== JSON.stringify(nextMain)) {
          pushActivity(
            "song",
            nextMain
              ? prevMain
                ? `Agent updated song: ${summariseChange(prevMain, nextMain)}`
                : "Song created"
              : "Song removed",
            "disk",
            null,
          );
        }
        for (const [name, next] of snaps) {
          if (name === "__main__") continue;
          const prev = lastSnaps.get(name) ?? null;
          if (JSON.stringify(prev) === JSON.stringify(next)) continue;
          pushActivity(
            "draft",
            !prev
              ? `New draft "${name}" appeared`
              : next
                ? `Draft "${name}": ${summariseChange(prev, next)}`
                : `Draft "${name}" removed`,
            "disk",
            name,
          );
        }
        for (const name of lastSnaps.keys()) {
          if (name === "__main__") continue;
          if (!snaps.has(name)) pushActivity("draft", `Draft "${name}" removed`, "disk", name);
        }
        const addedAudio = audioFiles.filter((f) => !lastAudioFiles.includes(f));
        for (const f of addedAudio) pushActivity("audio", `Audio take added: ${f}`, "disk", null);
        broadcast({ type: "change", at: Date.now() });
      } else {
        broadcast({ type: "change", self: true, at: Date.now() });
      }
      lastSnaps = snaps;
      lastAudioFiles = audioFiles;
    }
  }, 420);

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });

  const errorResponse = (err: unknown) => {
    if (err instanceof URIError) return json({ error: "Invalid request path" }, 400);
    const message = err instanceof Error ? err.message : String(err);
    const status =
      /does not exist|No song\.json|No track|Unknown .*instrument|already exists|Invalid|must be|Expected|not a WAV|too short|too quiet|too large|requires|Draft name/i.test(
        message,
      )
        ? 400
        : 500;
    return json({ error: message }, status);
  };

  const readBody = async (req: Request): Promise<any> => {
    try {
      return await req.json();
    } catch {
      throw new Error("Invalid JSON body");
    }
  };

  const stateFor = (draft?: string | null) => {
    const main = loadProject(dir);
    let draftName: string | null = null;
    let project = main;
    if (draft && draft !== "main") {
      draftName = draft;
      project = loadProject(dir, draft);
    }
    return {
      songDir: dir,
      draft: draftName,
      project,
      main,
      drafts: listDrafts(dir),
      activity: activity.slice(0, 40),
      instruments: {
        synth: SYNTH_PRESETS.map((p) => ({
          id: p.id,
          name: p.name,
          blurb: p.blurb,
          wave: p.wave,
        })),
        drums: DRUM_KITS,
        drumVoices: DRUM_VOICES,
      },
    };
  };

  const server = Bun.serve({
    port: basePort,
    hostname,
    idleTimeout: 120,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      try {
        if (path.startsWith("/api/")) {
          return await handleApi(req, url);
        }
        // Static UI.
        const dist = uiDistDir();
        if (!existsSync(join(dist, "index.html"))) {
          return new Response(
            "<!doctype html><meta charset=utf-8><title>riffbox</title><body style=\"font:16px system-ui;padding:2rem\"><h1>riffbox studio UI isn't built yet</h1><p>Run <code>bun run build:ui</code> in the riffbox repo, then refresh.</p></body>",
            { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        }
        let rel = path === "/" ? "index.html" : path.replace(/^\/+/, "");
        if (rel.includes("..")) return new Response("Not found", { status: 404 });
        let filePath = resolve(dist, rel);
        if (!filePath.startsWith(dist + sep) && filePath !== dist) {
          return new Response("Not found", { status: 404 });
        }
        if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
          // SPA fallback for unknown non-asset paths.
          if (rel.startsWith("assets/") || rel.includes(".")) {
            return new Response("Not found", { status: 404 });
          }
          filePath = join(dist, "index.html");
        }
        const ext = filePath.slice(filePath.lastIndexOf("."));
        const headers: Record<string, string> = {
          "Content-Type": MIME[ext] ?? "application/octet-stream",
          "Cache-Control": rel === "index.html" ? "no-cache" : "public, max-age=3600",
        };
        return new Response(Bun.file(filePath), { headers });
      } catch (err) {
        return errorResponse(err);
      }
    },
  });

  async function handleApi(req: Request, url: URL): Promise<Response> {
    const path = url.pathname;
    const method = req.method.toUpperCase();

    try {
      if (method === "GET" && path === "/api/health") {
        return json({ ok: true, name: "riffbox", dir });
      }

      if (method === "GET" && path === "/api/activity") {
        return json({ activity: activity.slice(0, 60) });
      }

      if (method === "GET" && path === "/api/state") {
        const draft = url.searchParams.get("draft");
        return json(stateFor(draft));
      }

      if (method === "GET" && path === "/api/projects") {
        return json({ root: projectsRoot, current: resolve(dir), projects: listProjects() });
      }

      if (method === "GET" && path === "/api/board") {
        const main = loadProject(dir);
        const drafts = listDrafts(dir).flatMap((info) => {
          try {
            return [{ ...info, project: loadProject(dir, info.name) }];
          } catch {
            return [];
          }
        });
        let mainMtimeMs = Date.now();
        try {
          mainMtimeMs = statSync(songPath(dir)).mtimeMs;
        } catch {
          /* keep fallback */
        }
        return json({ songDir: dir, main, mainMtimeMs, drafts });
      }

      if (method === "POST" && path === "/api/project") {
        const body = (await readBody(req)) as { dir?: unknown };
        if (typeof body?.dir !== "string" || !body.dir.trim()) {
          return json({ error: "Project folder is required" }, 400);
        }
        const candidate = resolve(projectsRoot, body.dir);
        const current = resolve(dir);
        const rel = relative(projectsRoot, candidate);
        const inRoot = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
        if (candidate !== current && (!inRoot || dirname(candidate) !== projectsRoot)) {
          return json({ error: "Project must be a folder inside the projects folder" }, 400);
        }
        if (!existsSync(songPath(candidate))) {
          return json({ error: "No song.json in that project folder" }, 400);
        }
        // Validate before mutating: a broken song.json must not strand the server on it.
        let project: RiffProject;
        try {
          project = loadProject(candidate);
        } catch (err) {
          return json(
            { error: `Invalid project: ${err instanceof Error ? err.message : String(err)}` },
            400,
          );
        }
        if (candidate !== current) {
          dir = candidate;
          ensureSongDir(dir);
          activity.length = 0;
          lastSignature = signature();
          lastSnaps = snapshotAll();
          lastAudioFiles = audioFileList();
          lastSelfWrite = 0;
          pushActivity("system", `Switched to project "${basename(dir)}"`, "studio", null);
          broadcast({ type: "project", songDir: dir });
        }
        const state = stateFor(null);
        return json({ ...state, project });
      }

      if (method === "GET" && path === "/api/events") {
        let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controllerRef = controller;
            clients.add(controller);
            controller.enqueue(encoder.encode(": connected\n\n"));
          },
          cancel() {
            if (controllerRef) clients.delete(controllerRef);
          },
        });
        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          },
        });
      }

      if (method === "PUT" && path === "/api/song") {
        const body = await readBody(req);
        const project = normalizeProject(body);
        const prev = readSnap(null);
        lastSelfWrite = Date.now();
        saveProject(dir, project, null);
        pushActivity("song", `Studio: ${summariseChange(prev, project)}`, "studio", null);
        broadcast({ type: "changed", scope: "main" });
        return json({ ok: true, project, savedAt: Date.now() });
      }

      if (method === "PUT" && path.startsWith("/api/draft/")) {
        const name = decodeURIComponent(path.slice("/api/draft/".length));
        draftPath(dir, name);
        const body = await readBody(req);
        const project = normalizeProject(body);
        const prev = readSnap(name);
        lastSelfWrite = Date.now();
        saveProject(dir, project, name);
        pushActivity("draft", `Studio edited draft "${name}": ${summariseChange(prev, project)}`, "studio", name);
        broadcast({ type: "changed", scope: name });
        return json({ ok: true, project, savedAt: Date.now() });
      }

      if (method === "POST" && path === "/api/draft") {
        const body = (await readBody(req)) as { name?: unknown; from?: unknown };
        if (typeof body?.name !== "string" || !body.name.trim()) {
          return json({ error: "Draft name is required" }, 400);
        }
        if (body.from !== undefined && body.from !== null && typeof body.from !== "string") {
          return json({ error: "Draft source must be a draft name or main" }, 400);
        }
        const from = typeof body.from === "string" && body.from !== "main" ? body.from : null;
        createDraft(dir, body.name.trim(), from);
        lastSelfWrite = Date.now();
        pushActivity("draft", `Created draft "${body.name.trim()}" from ${from ?? "song"}`, "studio", body.name.trim());
        broadcast({ type: "changed", scope: "drafts" });
        return json(stateFor(url.searchParams.get("draft")));
      }

      if (method === "POST" && path.match(/^\/api\/draft\/.+\/accept$/)) {
        const name = decodeURIComponent(path.slice("/api/draft/".length, -"/accept".length));
        const project = acceptDraft(dir, name);
        lastSelfWrite = Date.now();
        pushActivity("draft", `Accepted draft "${name}" as the song`, "studio", null);
        broadcast({ type: "changed", scope: "main" });
        return json({ ok: true, project, drafts: listDrafts(dir) });
      }

      if (method === "DELETE" && path.startsWith("/api/draft/")) {
        const name = decodeURIComponent(path.slice("/api/draft/".length));
        deleteDraft(dir, name);
        lastSelfWrite = Date.now();
        pushActivity("draft", `Deleted draft "${name}"`, "studio", null);
        broadcast({ type: "changed", scope: "drafts" });
        return json({ ok: true, drafts: listDrafts(dir) });
      }

      if (method === "POST" && path === "/api/take") {
        const contentType = req.headers.get("content-type") ?? "";
        if (!contentType.includes("wav") && !contentType.includes("octet-stream")) {
          return json({ error: "Upload raw WAV with Content-Type: audio/wav" }, 400);
        }
        const buf = new Uint8Array(await req.arrayBuffer());
        if (buf.byteLength > 60 * 1024 * 1024) return json({ error: "Recording is too large (max 60 MB)" }, 413);
        const text = new TextDecoder().decode(buf.subarray(0, 12));
        if (!text.startsWith("RIFF") || !text.includes("WAVE")) {
          return json({ error: "Uploaded bytes are not a WAV file" }, 400);
        }
        const draft = url.searchParams.get("draft");
        const name = url.searchParams.get("name") ?? "Voice";
        const quantize = Number(url.searchParams.get("quantize") ?? "0.25");
        const result = addTake(dir, buf, {
          draft: draft && draft !== "main" ? draft : null,
          name,
          quantize: Number.isFinite(quantize) ? Math.max(0, quantize) : 0.25,
        });
        lastSelfWrite = Date.now();
        pushActivity(
          "audio",
          `Added take "${name}" — ${result.notes.length} note${result.notes.length === 1 ? "" : "s"} detected`,
          "studio",
          draft && draft !== "main" ? draft : null,
        );
        broadcast({ type: "changed", scope: draft || "main" });
        return json({
          ok: true,
          audioFile: result.audioFile,
          durationSec: result.durationSec,
          notes: result.notes,
          audioTrackId: result.audioTrackId,
          melodyTrackId: result.melodyTrackId,
          project: result.project,
        });
      }

      if (method === "POST" && path === "/api/playback") {
        const body = await readBody(req);
        const project = normalizeProject(body);
        const wav = renderToWav(dir, project, 32000);
        return new Response(wav, {
          headers: {
            "Content-Type": "audio/wav",
            "Content-Length": String(wav.byteLength),
            "Cache-Control": "no-store",
          },
        });
      }

      if (method === "POST" && path === "/api/render") {
        const body = (await readBody(req)) as {
          draft?: string | null;
          project?: unknown;
          modes?: string[];
          sampleRate?: number;
        };
        const project = body.project
          ? normalizeProject(body.project)
          : loadProject(dir, body.draft && body.draft !== "main" ? body.draft : null);
        const requested = Array.isArray(body.modes) && body.modes.length ? body.modes : ["mix"];
        if (requested.some((m) => !["mix", "stems", "midi", "all"].includes(m))) {
          return json({ error: "modes must be mix, stems, midi or all" }, 400);
        }
        const modes = requested.flatMap((m) => (m === "all" ? ["mix", "stems", "midi"] : [m]));
        const rendersDir = join(dir, "renders");
        mkdirSync(rendersDir, { recursive: true });
        const base = slugify(project.name);
        const files: { kind: string; name: string; path: string; url: string; bytes: number }[] = [];
        const warnings: string[] = [];

        if (modes.includes("mix") || modes.includes("stems")) {
          const audio = renderProject(project, {
            sampleRate: body.sampleRate ?? 44100,
            loadAudio: (name) => loadAudioFrom(dir, name),
          });
          warnings.push(...audio.warnings);
          if (modes.includes("mix")) {
            const wav = encodeWav([audio.left, audio.right], audio.sampleRate);
            const name = `${base}-mix.wav`;
            writeFileSync(join(rendersDir, name), wav);
            files.push({ kind: "mix", name, path: join(rendersDir, name), url: `/api/renders/${encodeURIComponent(name)}`, bytes: wav.byteLength });
          }
          if (modes.includes("stems")) {
            const stemsDir = join(rendersDir, "stems");
            mkdirSync(stemsDir, { recursive: true });
            for (const track of project.tracks) {
              const stem = audio.stems[track.id];
              if (!stem || stem.left.length === 0) continue;
              const wav = encodeWav([stem.left, stem.right], audio.sampleRate);
              const name = `${base}-${slugify(track.name || track.id)}.wav`;
              writeFileSync(join(stemsDir, name), wav);
              files.push({
                kind: "stem",
                name: `stems/${name}`,
                path: join(stemsDir, name),
                url: `/api/renders/stems/${encodeURIComponent(name)}`,
                bytes: wav.byteLength,
              });
            }
          }
        }
        if (modes.includes("midi")) {
          const midi = projectToMidi(project);
          const name = `${base}.mid`;
          writeFileSync(join(rendersDir, name), midi);
          files.push({ kind: "midi", name, path: join(rendersDir, name), url: `/api/renders/${encodeURIComponent(name)}`, bytes: midi.byteLength });
        }
        pushActivity(
          "render",
          `Rendered ${files.map((f) => f.name).join(", ")}${body.draft && body.draft !== "main" ? ` from draft "${body.draft}"` : ""}`,
          "studio",
          body.draft && body.draft !== "main" ? body.draft : null,
        );
        broadcast({ type: "rendered" });
        return json({ ok: true, files, ...(warnings.length ? { warnings } : {}) });
      }

      if (method === "POST" && path === "/api/earshot") {
        const body = (await readBody(req)) as {
          draft?: string | null;
          project?: unknown;
          targetLufs?: number;
        };
        const project = body.project
          ? normalizeProject(body.project)
          : loadProject(dir, body.draft && body.draft !== "main" ? body.draft : null);
        const report = analyzeProject(project, (name) => loadAudioFrom(dir, name), {
          targetLufs: typeof body.targetLufs === "number" ? body.targetLufs : -14,
          label: body.draft && body.draft !== "main" ? `draft "${body.draft}"` : project.name,
        });
        return json(report);
      }

      if (method === "GET" && path.startsWith("/api/audio/")) {
        const name = decodeURIComponent(path.slice("/api/audio/".length));
        const file = audioPath(dir, name);
        if (!existsSync(file)) return new Response("Not found", { status: 404 });
        return new Response(Bun.file(file), {
          headers: { "Content-Type": "audio/wav", "Cache-Control": "no-cache" },
        });
      }

      if (method === "GET" && path.startsWith("/api/renders/")) {
        const rel = decodeURIComponent(path.slice("/api/renders/".length));
        const clean = normalize(rel);
        if (clean.startsWith("..") || clean.includes("\0")) return new Response("Not found", { status: 404 });
        const rendersDir = join(dir, "renders");
        const file = resolve(rendersDir, clean);
        if (!file.startsWith(rendersDir + sep)) return new Response("Not found", { status: 404 });
        if (!existsSync(file)) return new Response("Not found", { status: 404 });
        const ext = file.slice(file.lastIndexOf("."));
        const type = ext === ".wav" ? "audio/wav" : ext === ".mid" ? "audio/midi" : "application/octet-stream";
        return new Response(Bun.file(file), { headers: { "Content-Type": type } });
      }

      return json({ error: "Not found" }, 404);
    } catch (err) {
      return errorResponse(err);
    }
  }

  return {
    server,
    dir,
    port: server.port,
    url: `http://${hostname}:${server.port}`,
    stop: () => {
      clearInterval(watcher);
      clearInterval(heartbeat);
      server.stop(true);
    },
  };
}
