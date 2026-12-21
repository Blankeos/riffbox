import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, normalize, resolve, sep } from "node:path";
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
import { DRUM_KITS, SYNTH_PRESETS } from "./core/instruments.ts";
import { DRUM_VOICES, type RiffProject } from "./core/types.ts";

export interface ServerOptions {
  dir?: string;
  port?: number;
  hostname?: string;
  quiet?: boolean;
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

function renderToWav(project: RiffProject, sampleRate: number): Uint8Array {
  const dir = currentDir;
  const audio = renderProject(project, {
    sampleRate,
    loadAudio: (name) => loadAudioFrom(dir, name),
  });
  return encodeWav([audio.left, audio.right], audio.sampleRate);
}

// The server instance serves one song directory; set on startup.
let currentDir = process.cwd();

export function startServer(opts: ServerOptions = {}) {
  const dir = songDir(opts.dir);
  currentDir = dir;
  if (!existsSync(songPath(dir))) {
    throw new Error(`No song.json in ${dir}. Run \`riffbox init\` first.`);
  }
  ensureSongDir(dir);

  const basePort = opts.port ?? 4173;
  const hostname = opts.hostname ?? "127.0.0.1";
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();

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
      // Writes from our own API trigger a quick echo; the UI ignores echoes while saving.
      if (Date.now() - lastSelfWrite > 200) broadcast({ type: "change", at: Date.now() });
      else broadcast({ type: "change", self: true, at: Date.now() });
    }
  }, 450);

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });

  const errorResponse = (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const status =
      /does not exist|No song\.json|No track|Unknown .*instrument|already exists|Invalid|must be|Expected|not a WAV|too short|too quiet|too large|requires|Draft name/i.test(
        message,
      )
        ? 400
        : 500;
    return json({ error: message }, status);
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

      if (method === "GET" && path === "/api/state") {
        const draft = url.searchParams.get("draft");
        return json(stateFor(draft));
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
        const body = await req.json();
        const project = normalizeProject(body);
        lastSelfWrite = Date.now();
        saveProject(dir, project, null);
        broadcast({ type: "changed", scope: "main" });
        return json({ ok: true, project, savedAt: Date.now() });
      }

      if (method === "PUT" && path.startsWith("/api/draft/")) {
        const name = decodeURIComponent(path.slice("/api/draft/".length));
        draftPath(dir, name);
        const body = await req.json();
        const project = normalizeProject(body);
        lastSelfWrite = Date.now();
        saveProject(dir, project, name);
        broadcast({ type: "changed", scope: name });
        return json({ ok: true, project, savedAt: Date.now() });
      }

      if (method === "POST" && path === "/api/draft") {
        const body = (await req.json()) as { name?: string; from?: string | null };
        if (!body.name) return json({ error: "Draft name is required" }, 400);
        createDraft(dir, body.name.trim(), body.from && body.from !== "main" ? body.from : null);
        lastSelfWrite = Date.now();
        broadcast({ type: "changed", scope: "drafts" });
        return json(stateFor(url.searchParams.get("draft")));
      }

      if (method === "POST" && path.match(/^\/api\/draft\/.+\/accept$/)) {
        const name = decodeURIComponent(path.slice("/api/draft/".length, -"/accept".length));
        const project = acceptDraft(dir, name);
        lastSelfWrite = Date.now();
        broadcast({ type: "changed", scope: "main" });
        return json({ ok: true, project, drafts: listDrafts(dir) });
      }

      if (method === "DELETE" && path.startsWith("/api/draft/")) {
        const name = decodeURIComponent(path.slice("/api/draft/".length));
        deleteDraft(dir, name);
        lastSelfWrite = Date.now();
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
        const body = await req.json();
        const project = normalizeProject(body);
        const wav = renderToWav(project, 32000);
        return new Response(wav, {
          headers: {
            "Content-Type": "audio/wav",
            "Content-Length": String(wav.byteLength),
            "Cache-Control": "no-store",
          },
        });
      }

      if (method === "POST" && path === "/api/render") {
        const body = (await req.json()) as {
          draft?: string | null;
          project?: unknown;
          modes?: string[];
          sampleRate?: number;
        };
        const project = body.project
          ? normalizeProject(body.project)
          : loadProject(dir, body.draft && body.draft !== "main" ? body.draft : null);
        const modes = (body.modes?.length ? body.modes : ["mix"]).flatMap((m) =>
          m === "all" ? ["mix", "stems", "midi"] : [m],
        );
        const rendersDir = join(dir, "renders");
        mkdirSync(rendersDir, { recursive: true });
        const base = slugify(project.name);
        const files: { kind: string; name: string; path: string; url: string; bytes: number }[] = [];

        if (modes.includes("mix") || modes.includes("stems")) {
          const audio = renderProject(project, {
            sampleRate: body.sampleRate ?? 44100,
            loadAudio: (name) => loadAudioFrom(dir, name),
          });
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
          if (audio.warnings.length) {
            return json({ ok: true, files, warnings: audio.warnings });
          }
        }
        if (modes.includes("midi")) {
          const midi = projectToMidi(project);
          const name = `${base}.mid`;
          writeFileSync(join(rendersDir, name), midi);
          files.push({ kind: "midi", name, path: join(rendersDir, name), url: `/api/renders/${encodeURIComponent(name)}`, bytes: midi.byteLength });
        }
        broadcast({ type: "rendered" });
        return json({ ok: true, files });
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
