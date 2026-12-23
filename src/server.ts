import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import {
  acceptDraft,
  addTake,
  audioLoader,
  audioPath,
  createDraft,
  deleteDraft,
  draftPath,
  ensureSongDir,
  listDrafts,
  loadProject,
  normalizeProject,
  RENDERS_DIR,
  saveProject,
  songDir,
  songPath,
} from "./core/project.ts";
import { analyzeProject } from "./core/earshot.ts";
import { parseRenderModes, renderFiles } from "./core/export.ts";
import { DRUM_KITS, SYNTH_PRESETS } from "./core/instruments.ts";
import { countNotes, DRUM_VOICES, type ProjectInfo, type RiffProject } from "./core/types.ts";
import type { RenderJob, RenderResult } from "./renderWorker.ts";
import { createSongWatcher, fileRev, summariseChange } from "./songWatcher.ts";

export interface ServerOptions {
  dir?: string;
  /** Folder whose immediate subfolders are listed in the project switcher (default: parent of dir). */
  projectsDir?: string;
  port?: number;
  hostname?: string;
}

const MAX_TAKE_BYTES = 60 * 1024 * 1024;
const PLAYBACK_RATE = 32000;
const UI_DIST = resolve(import.meta.dir, "..", "ui", "dist");

const UI_MISSING = `<!doctype html><meta charset=utf-8><title>riffbox</title>
<body style="font:16px system-ui;padding:2rem"><h1>The studio UI isn't built yet</h1>
<p>Run <code>bun run build:ui</code> in the riffbox repo, then refresh.</p></body>`;

/** An error with an HTTP status. Plain `Error`s thrown by core/ are the caller's fault (400). */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wav": "audio/wav",
  ".mid": "audio/midi",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const notFound = () => new Response("Not found", { status: 404 });

function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json({ error: err.message }, err.status);
  if (err instanceof URIError) return json({ error: "Invalid request path" }, 400);
  const message = err instanceof Error ? err.message : String(err);
  const expected = err instanceof Error && err.constructor === Error && !("code" in err);
  return json({ error: message }, expected ? 400 : 500);
}

async function readBody(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
}

/** `main`, empty and missing all mean song.json. */
function draftName(value: unknown): string | null {
  return typeof value === "string" && value && value !== "main" ? value : null;
}

/** Serve `rel` from `root`, refusing anything that resolves outside it. */
function fileResponse(root: string, rel: string, cacheControl = "no-cache"): Response {
  const file = resolve(root, rel);
  if (rel.includes("\0") || !file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
    return notFound();
  }
  return new Response(Bun.file(file), {
    headers: { "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Cache-Control": cacheControl },
  });
}

function uiResponse(path: string): Response {
  if (!existsSync(join(UI_DIST, "index.html"))) {
    return new Response(UI_MISSING, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  const rel = path.replace(/^\/+/, "");
  // Client paths have no extension and all load the app.
  return extname(rel) ? fileResponse(UI_DIST, rel, "public, max-age=3600") : fileResponse(UI_DIST, "index.html");
}

function projectInfo(folder: string): ProjectInfo | null {
  try {
    const project = loadProject(folder);
    return {
      dir: resolve(folder),
      name: basename(folder),
      title: project.name,
      bpm: project.bpm,
      bars: project.bars,
      tracks: project.tracks.length,
      notes: countNotes(project),
      mtimeMs: statSync(songPath(folder)).mtimeMs,
    };
  } catch {
    return null;
  }
}

function createRenderer() {
  const worker = new Worker(new URL("./renderWorker.ts", import.meta.url));
  const jobs = new Map<number, PromiseWithResolvers<Uint8Array<ArrayBuffer>>>();
  let seq = 0;
  worker.onmessage = ({ data }: MessageEvent<RenderResult>) => {
    const job = jobs.get(data.id);
    jobs.delete(data.id);
    if ("error" in data) job?.reject(new HttpError(500, data.error));
    else job?.resolve(data.wav);
  };
  return {
    render(job: Omit<RenderJob, "id">): Promise<Uint8Array<ArrayBuffer>> {
      const pending = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
      jobs.set(++seq, pending);
      worker.postMessage({ ...job, id: seq } satisfies RenderJob);
      return pending.promise;
    },
    stop: () => worker.terminate(),
  };
}

export function startServer(opts: ServerOptions = {}) {
  let dir = songDir(opts.dir);
  if (!existsSync(songPath(dir))) {
    throw new Error(`No song.json in ${dir}. Run \`riffbox init\` first, or pass \`--dir <song-folder>\`.`);
  }
  ensureSongDir(dir);
  const projectsRoot = resolve(opts.projectsDir ?? process.env.RIFFBOX_PROJECTS_DIR ?? dirname(dir));
  const hostname = opts.hostname ?? "127.0.0.1";

  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  const send = (chunk: string) => {
    const bytes = encoder.encode(chunk);
    for (const client of clients) {
      try {
        client.enqueue(bytes);
      } catch {
        clients.delete(client);
      }
    }
  };
  const broadcast = (event: unknown) => send(`data: ${JSON.stringify(event)}\n\n`);
  const heartbeat = setInterval(() => send(": ping\n\n"), 15000);
  const watcher = createSongWatcher(dir, broadcast);
  const renderer = createRenderer();

  // The studio has no login, so only pages it served (or the local dev server) may use it.
  // Checking Host stops DNS rebinding; checking Origin stops other sites from posting to it.
  const allowedHosts = new Set(["localhost", "127.0.0.1", "[::1]", hostname]);
  const hostOf = (value: string) => {
    try {
      return new URL(value).hostname;
    } catch {
      return "";
    }
  };
  const isLocal = (req: Request) => {
    const origin = req.headers.get("origin");
    return (
      allowedHosts.has(hostOf(`http://${req.headers.get("host")}`)) &&
      (origin === null || allowedHosts.has(hostOf(origin)))
    );
  };

  const listProjects = (): ProjectInfo[] => {
    const folders = new Set([dir]);
    try {
      for (const entry of readdirSync(projectsRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) folders.add(join(projectsRoot, entry.name));
      }
    } catch {
      /* The projects folder may be unreadable; the open project still shows. */
    }
    return [...folders]
      .map(projectInfo)
      .filter((info) => info !== null)
      .sort((a, b) => Number(b.dir === dir) - Number(a.dir === dir) || b.mtimeMs - a.mtimeMs);
  };

  const pathFor = (draft: string | null) => (draft ? draftPath(dir, draft) : songPath(dir));

  const tryLoad = (draft: string | null) => {
    try {
      return loadProject(dir, draft);
    } catch {
      return null;
    }
  };

  const stateFor = (draft: string | null) => {
    const main = loadProject(dir);
    return {
      songDir: dir,
      draft,
      project: draft ? loadProject(dir, draft) : main,
      rev: fileRev(pathFor(draft)),
      main,
      drafts: listDrafts(dir),
      activity: watcher.events().slice(0, 40),
      instruments: {
        synth: SYNTH_PRESETS.map(({ id, name, blurb, wave }) => ({ id, name, blurb, wave })),
        drums: DRUM_KITS,
        drumVoices: DRUM_VOICES,
      },
    };
  };

  /**
   * Save the studio's copy. `?base=<rev>` is the version it was editing: if the file has changed
   * since, answer 409 instead of overwriting someone else's edit.
   */
  const save = async (req: Request, url: URL, draft: string | null) => {
    const path = pathFor(draft);
    const project = normalizeProject(await readBody(req));
    const base = url.searchParams.get("base");
    if (base !== null && base !== fileRev(path)) {
      watcher.check();
      throw new HttpError(409, `${draft ? `Draft "${draft}"` : "song.json"} changed on disk`);
    }
    const change = watcher.own(() => {
      const before = tryLoad(draft);
      saveProject(dir, project, draft);
      return summariseChange(before, project);
    });
    watcher.log(draft ? "draft" : "song", draft ? `Edited draft "${draft}": ${change}` : `Edited song: ${change}`, draft);
    return json({ ok: true, project, rev: fileRev(path), savedAt: Date.now() });
  };

  const openProject = async (req: Request) => {
    const body = await readBody(req);
    if (typeof body?.dir !== "string" || !body.dir.trim()) throw new HttpError(400, "Project folder is required");
    const target = resolve(projectsRoot, body.dir);
    if (target !== dir && dirname(target) !== projectsRoot) {
      throw new HttpError(400, "Project must be a folder inside the projects folder");
    }
    if (!existsSync(songPath(target))) throw new HttpError(400, "No song.json in that project folder");
    if (target !== dir) {
      // Load it before switching: a broken song.json must not strand the server on it.
      try {
        loadProject(target);
      } catch (err) {
        throw new HttpError(400, `Invalid project: ${(err as Error).message}`);
      }
      dir = target;
      ensureSongDir(dir);
      watcher.switchTo(dir);
      watcher.log("system", `Opened project "${basename(dir)}"`);
      broadcast({ type: "project", songDir: dir });
    }
    return json(stateFor(null));
  };

  const events = () => {
    let client: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        client = controller;
        clients.add(client);
        client.enqueue(encoder.encode(": connected\n\n"));
      },
      cancel() {
        clients.delete(client);
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
    });
  };

  const board = () => {
    const drafts = listDrafts(dir).map((info) => ({ ...info, project: loadProject(dir, info.name) }));
    return json({ songDir: dir, main: loadProject(dir), mainMtimeMs: statSync(songPath(dir)).mtimeMs, drafts });
  };

  const newDraft = async (req: Request, url: URL) => {
    const body = await readBody(req);
    if (typeof body?.name !== "string" || !body.name.trim()) throw new HttpError(400, "Draft name is required");
    if (body.from !== undefined && body.from !== null && typeof body.from !== "string") {
      throw new HttpError(400, "Draft source must be a draft name or main");
    }
    const name = body.name.trim();
    const from = draftName(body.from);
    watcher.own(() => createDraft(dir, name, from));
    watcher.log("draft", `Created draft "${name}" from ${from ? `"${from}"` : "the song"}`, name);
    return json(stateFor(draftName(url.searchParams.get("draft"))));
  };

  const takeFrom = async (req: Request, url: URL) => {
    if (!/wav|octet-stream/.test(req.headers.get("content-type") ?? "")) {
      throw new HttpError(400, "Upload raw WAV with Content-Type: audio/wav");
    }
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.byteLength > MAX_TAKE_BYTES) throw new HttpError(413, "Recording is too large (max 60 MB)");
    const draft = draftName(url.searchParams.get("draft"));
    const name = url.searchParams.get("name") ?? "Voice";
    const quantize = Number(url.searchParams.get("quantize") ?? 0.25);
    const take = watcher.own(() =>
      addTake(dir, bytes, { draft, name, quantize: Number.isFinite(quantize) ? Math.max(0, quantize) : 0.25 }),
    );
    const count = take.notes.length;
    watcher.log("audio", `Added take "${name}": ${count} note${count === 1 ? "" : "s"} detected`, draft);
    return json({ ok: true, ...take, rev: fileRev(pathFor(draft)) });
  };

  const playback = async (req: Request) => {
    const project = normalizeProject(await readBody(req));
    return new Response(await renderer.render({ dir, project, sampleRate: PLAYBACK_RATE }), {
      headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
    });
  };

  /** The project in the body, or the named draft (or song) from disk. */
  const projectFromBody = (body: any): { project: RiffProject; draft: string | null } => {
    const draft = draftName(body?.draft);
    return { draft, project: body?.project ? normalizeProject(body.project) : loadProject(dir, draft) };
  };

  const render = async (req: Request) => {
    const body = await readBody(req);
    const { project, draft } = projectFromBody(body);
    const modes = parseRenderModes(Array.isArray(body?.modes) && body.modes.length ? body.modes : ["mix"]);
    const result = renderFiles(dir, project, modes, { sampleRate: body?.sampleRate });
    const files = result.files.map((f) => ({
      ...f,
      url: `/api/renders/${f.name.split("/").map(encodeURIComponent).join("/")}`,
    }));
    watcher.log("render", `Rendered ${files.map((f) => f.name).join(", ")}`, draft);
    return json({ ok: true, files, ...(result.warnings.length ? { warnings: result.warnings } : {}) });
  };

  const earshot = async (req: Request) => {
    const body = await readBody(req);
    const { project, draft } = projectFromBody(body);
    return json(
      analyzeProject(project, audioLoader(dir), {
        targetLufs: typeof body?.targetLufs === "number" ? body.targetLufs : -14,
        label: draft ? `draft "${draft}"` : project.name,
      }),
    );
  };

  const handleApi = async (req: Request, url: URL): Promise<Response> => {
    const path = url.pathname.slice("/api".length);
    switch (`${req.method} ${path}`) {
      case "GET /health":
        return json({ ok: true, name: "riffbox", dir });
      case "GET /activity":
        return json({ activity: watcher.events() });
      case "GET /state":
        return json(stateFor(draftName(url.searchParams.get("draft"))));
      case "GET /projects":
        return json({ root: projectsRoot, current: dir, projects: listProjects() });
      case "GET /board":
        return board();
      case "GET /events":
        return events();
      case "POST /project":
        return openProject(req);
      case "PUT /song":
        return save(req, url, null);
      case "POST /draft":
        return newDraft(req, url);
      case "POST /take":
        return takeFrom(req, url);
      case "POST /playback":
        return playback(req);
      case "POST /render":
        return render(req);
      case "POST /earshot":
        return earshot(req);
    }

    const [, group, rest] = path.match(/^\/(draft|audio|renders)\/(.+)$/) ?? [];
    if (group === "audio" && req.method === "GET") return fileResponse(dir, audioPath(dir, decodeURIComponent(rest)));
    if (group === "renders" && req.method === "GET") return fileResponse(join(dir, RENDERS_DIR), decodeURIComponent(rest));
    if (group === "draft" && req.method === "PUT") return save(req, url, decodeURIComponent(rest));
    if (group === "draft" && req.method === "DELETE") {
      const name = decodeURIComponent(rest);
      watcher.own(() => deleteDraft(dir, name));
      watcher.log("draft", `Deleted draft "${name}"`);
      return json({ ok: true, drafts: listDrafts(dir) });
    }
    if (group === "draft" && req.method === "POST" && rest.endsWith("/accept")) {
      const name = decodeURIComponent(rest.slice(0, -"/accept".length));
      const project = watcher.own(() => acceptDraft(dir, name));
      watcher.log("draft", `Accepted draft "${name}" as the song`);
      return json({ ok: true, project, drafts: listDrafts(dir) });
    }
    return json({ error: "Not found" }, 404);
  };

  const server = Bun.serve({
    port: opts.port ?? 4173,
    hostname,
    idleTimeout: 120,
    async fetch(req) {
      if (!isLocal(req)) return json({ error: "Only this computer can use the studio" }, 403);
      const url = new URL(req.url);
      try {
        return url.pathname.startsWith("/api/") ? await handleApi(req, url) : uiResponse(url.pathname);
      } catch (err) {
        return errorResponse(err);
      }
    },
  });

  return {
    port: server.port,
    url: `http://${hostname}:${server.port}`,
    stop: () => {
      watcher.stop();
      renderer.stop();
      clearInterval(heartbeat);
      server.stop(true);
    },
  };
}
