import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { loadProject } from "../src/core/project.ts";
import { decodeWav } from "../src/core/wav.ts";
import { makeTmpDir, melodyWav, removeDir } from "./helpers.ts";

let dir: string;
let srv: ReturnType<typeof startServer>;

const JSON_HEADERS = { "Content-Type": "application/json" };

/** Minimal valid project used as the starting point for most tests. */
const baseSong = {
  name: "Server Song",
  bpm: 120,
  beatsPerBar: 4,
  bars: 1,
  master: { volume: 1, space: 0 },
  tracks: [
    {
      id: "lead",
      name: "Lead",
      kind: "synth",
      instrument: "lead",
      volume: 1,
      pan: 0,
      notes: [{ pitch: 64, start: 0, length: 1, velocity: 0.8 }],
    },
  ],
};

/** Parse a JSON response body (Bun types Response.json() as unknown). */
async function readJson(res: Response): Promise<any> {
  return res.json();
}

function api(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${srv.url}${path}`, init);
}

function postJson(path: string, body: unknown): Promise<Response> {
  return api(path, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
}

function putJson(path: string, body: unknown): Promise<Response> {
  return api(path, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) });
}

/** Replace song.json with the base project through the public API. */
async function resetSong(overrides: Record<string, unknown> = {}): Promise<any> {
  const res = await putJson("/api/song", { ...baseSong, ...overrides });
  expect(res.status).toBe(200);
  return res.json();
}

function peak(a: Float32Array): number {
  let p = 0;
  for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
}

beforeAll(() => {
  dir = makeTmpDir("server");
  writeFileSync(join(dir, "song.json"), JSON.stringify(baseSong, null, 2));
  srv = startServer({ dir, port: 0 });
});

afterAll(() => {
  srv?.stop();
  removeDir(dir);
});

describe("riffbox server API", () => {
  test("listens on an ephemeral port and serves /api/health and /api/state", async () => {
    expect(srv.port).toBeGreaterThan(0);
    expect(srv.url).toBe(`http://127.0.0.1:${srv.port}`);

    const healthRes = await api("/api/health");
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, name: "riffbox", dir });

    const stateRes = await api("/api/state");
    expect(stateRes.status).toBe(200);
    const state = await readJson(stateRes);
    expect(state.songDir).toBe(dir);
    expect(state.draft).toBeNull();
    expect(state.project.name).toBe("Server Song");
    expect(state.project.tracks).toHaveLength(1);
    expect(state.project.tracks[0]).toMatchObject({ id: "lead", name: "Lead", kind: "synth", instrument: "lead" });
    expect(state.main).toEqual(state.project);
    expect(state.drafts).toEqual([]);
    expect(state.instruments.synth.map((p: any) => p.id)).toContain("lead");
    expect(state.instruments.synth).toHaveLength(7);
    expect(state.instruments.drums.map((k: any) => k.id)).toEqual(["studio"]);
    expect(state.instruments.drumVoices.length).toBeGreaterThan(5);

    const missing = await api("/api/does-not-exist");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Not found" });
  });

  test("PUT /api/song normalizes and persists; PUT /api/draft edits only the draft", async () => {
    await resetSong();
    const savedRes = await putJson("/api/song", {
      ...baseSong,
      name: "Edited Song",
      bpm: 100,
      extra: "ignored",
      tracks: [{ ...baseSong.tracks[0], volume: 5, pan: -9 }],
    });
    expect(savedRes.status).toBe(200);
    const saved = await readJson(savedRes);
    expect(saved.ok).toBe(true);
    expect(typeof saved.savedAt).toBe("number");
    expect(saved.project).toMatchObject({ version: 1, name: "Edited Song", bpm: 100, bars: 1 });
    expect(saved.project.tracks[0]).toMatchObject({ id: "lead", volume: 1.5, pan: -1 });
    expect(loadProject(dir)).toMatchObject({ name: "Edited Song", bpm: 100 });

    // Create a draft from main.
    const createdRes = await postJson("/api/draft", { name: "alt", from: "main" });
    expect(createdRes.status).toBe(200);
    const created = await readJson(createdRes);
    expect(created.drafts.map((d: any) => d.name)).toEqual(["alt"]);
    expect(created.project.bpm).toBe(100);

    // Edit the draft through PUT /api/draft/<name>.
    const draftEdit = {
      ...created.project,
      name: "Alt Song",
      bpm: 90,
      tracks: [
        {
          ...created.project.tracks[0],
          notes: [{ pitch: 67, start: 1, length: 2, velocity: 0.5 }],
        },
      ],
    };
    const putDraftRes = await putJson("/api/draft/alt", draftEdit);
    expect(putDraftRes.status).toBe(200);
    const putDraft = await readJson(putDraftRes);
    expect(putDraft).toMatchObject({ ok: true, project: { name: "Alt Song", bpm: 90 } });
    expect(putDraft.project.tracks[0].notes[0]).toMatchObject({ pitch: 67, start: 1, length: 2, velocity: 0.5 });
    expect(loadProject(dir)).toMatchObject({ name: "Edited Song", bpm: 100 });
    expect(loadProject(dir, "alt")).toMatchObject({ name: "Alt Song", bpm: 90 });

    // State can be requested for a specific draft; main is reported alongside.
    const altState = await readJson(await api("/api/state?draft=alt"));
    expect(altState.draft).toBe("alt");
    expect(altState.project.name).toBe("Alt Song");
    expect(altState.main.name).toBe("Edited Song");

    // A draft POST without a name is a 400.
    const bad = await postJson("/api/draft", {});
    expect(bad.status).toBe(400);
    expect((await readJson(bad)).error).toContain("Draft name is required");

    // Clean up the draft for the next test.
    const del = await api("/api/draft/alt", { method: "DELETE" });
    expect(del.status).toBe(200);
  });

  test("draft routes: accept promotes a draft, DELETE removes it", async () => {
    await resetSong();
    const created = await readJson(await postJson("/api/draft", { name: "alt" }));
    const editRes = await putJson("/api/draft/alt", { ...created.project, name: "Accepted Alt", bpm: 95 });
    expect(editRes.status).toBe(200);

    const accRes = await api("/api/draft/alt/accept", { method: "POST" });
    expect(accRes.status).toBe(200);
    const acc = await readJson(accRes);
    expect(acc.ok).toBe(true);
    expect(acc.project).toMatchObject({ name: "Accepted Alt", bpm: 95 });
    expect(loadProject(dir)).toMatchObject({ name: "Accepted Alt", bpm: 95 });
    expect(acc.drafts.map((d: any) => d.name)).toEqual(["alt"]); // draft file still exists

    const delRes = await api("/api/draft/alt", { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const del = await readJson(delRes);
    expect(del.ok).toBe(true);
    expect(del.drafts.map((d: any) => d.name)).not.toContain("alt");
    expect(existsSync(join(dir, "drafts", "alt.json"))).toBe(false);

    // Accepting a draft that doesn't exist is a client error, not a crash.
    const missing = await api("/api/draft/ghost/accept", { method: "POST" });
    expect(missing.status).toBe(400);
    expect((await readJson(missing)).error).toContain('Draft "ghost" does not exist');
  });

  test("POST /api/playback returns WAV bytes for the posted project", async () => {
    const res = await postJson("/api/playback", { ...baseSong, master: { volume: 0.9, space: 0.1 } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/wav");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(res.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe("WAVE");

    const decoded = decodeWav(bytes);
    expect(decoded.sampleRate).toBe(32000); // playback renders at 32 kHz for speed
    expect(decoded.channels).toHaveLength(2);
    expect(decoded.channels[0].length).toBeGreaterThan(32000);
    expect(peak(decoded.channels[0])).toBeGreaterThan(0.02);
    expect(peak(decoded.channels[1])).toBeGreaterThan(0.02);

    // A project with no tracks still yields a valid, fully silent WAV.
    const silentRes = await postJson("/api/playback", { name: "Silent", bpm: 120, bars: 1, tracks: [] });
    expect(silentRes.status).toBe(200);
    const silent = decodeWav(new Uint8Array(await silentRes.arrayBuffer()));
    expect(silent.channels[0].length).toBeGreaterThan(0);
    expect(peak(silent.channels[0])).toBe(0);
    expect(peak(silent.channels[1])).toBe(0);
  });

  test("POST /api/render writes mix, stems and MIDI files that are served back", async () => {
    await resetSong();
    const res = await postJson("/api/render", { modes: ["mix", "stems", "midi"], sampleRate: 22050 });
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body.ok).toBe(true);
    expect(body.warnings).toBeUndefined();

    const byKind = (kind: string) => body.files.filter((f: any) => f.kind === kind);
    expect(byKind("mix")).toHaveLength(1);
    expect(byKind("stem")).toHaveLength(1);
    expect(byKind("midi")).toHaveLength(1);

    const mix = byKind("mix")[0];
    expect(mix.name).toBe("server-song-mix.wav");
    expect(mix.path).toBe(join(dir, "renders", "server-song-mix.wav"));
    expect(mix.url).toBe("/api/renders/server-song-mix.wav");
    expect(mix.bytes).toBeGreaterThan(44);
    expect(existsSync(mix.path)).toBe(true);

    const stem = byKind("stem")[0];
    expect(stem.name).toBe("stems/server-song-lead.wav");
    expect(stem.path).toBe(join(dir, "renders", "stems", "server-song-lead.wav"));
    expect(stem.url).toBe("/api/renders/stems/server-song-lead.wav");
    expect(existsSync(stem.path)).toBe(true);

    const midi = byKind("midi")[0];
    expect(midi.name).toBe("server-song.mid");
    expect(midi.path).toBe(join(dir, "renders", "server-song.mid"));
    expect(readFileSync(midi.path).subarray(0, 4).toString("ascii")).toBe("MThd");

    // Mix download.
    const mixRes = await api(mix.url);
    expect(mixRes.status).toBe(200);
    expect(mixRes.headers.get("content-type")).toBe("audio/wav");
    const mixBytes = new Uint8Array(await mixRes.arrayBuffer());
    expect(mixBytes.byteLength).toBe(mix.bytes);
    const mixWav = decodeWav(mixBytes);
    expect(mixWav.sampleRate).toBe(22050);
    expect(mixWav.channels).toHaveLength(2);
    expect(peak(mixWav.channels[0])).toBeGreaterThan(0.02);

    // Stem download matches the mix length and is audible on its own.
    const stemRes = await api(stem.url);
    expect(stemRes.status).toBe(200);
    expect(stemRes.headers.get("content-type")).toBe("audio/wav");
    const stemWav = decodeWav(new Uint8Array(await stemRes.arrayBuffer()));
    expect(stemWav.sampleRate).toBe(22050);
    expect(stemWav.channels[0].length).toBe(mixWav.channels[0].length);
    expect(peak(stemWav.channels[0])).toBeGreaterThan(0.02);

    // MIDI download is byte-identical to the file on disk.
    const midiRes = await api(midi.url);
    expect(midiRes.status).toBe(200);
    expect(midiRes.headers.get("content-type")).toBe("audio/midi");
    expect(Buffer.from(await midiRes.arrayBuffer()).equals(readFileSync(midi.path))).toBe(true);

    // Renders outside renders/ are unreachable, missing files are 404.
    expect((await api("/api/renders/..%2fsong.json")).status).toBe(404);
    expect((await api("/api/renders/nope.wav")).status).toBe(404);
  });

  test("POST /api/render keeps going when audio is missing and reports warnings with all modes", async () => {
    await resetSong();
    const project = {
      ...baseSong,
      name: "Warn Song",
      tracks: [
        ...baseSong.tracks,
        {
          id: "aud",
          name: "Audio",
          kind: "audio",
          volume: 1,
          pan: 0,
          notes: [],
          clips: [{ id: "c1", audio: "gone.wav", start: 0, length: 1 }],
        },
      ],
    };
    const res = await postJson("/api/render", { project, modes: ["mix", "stems", "midi"] });
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body.ok).toBe(true);
    expect(body.warnings).toEqual(["audio/gone.wav is missing"]);
    expect(body.files.filter((f: any) => f.kind === "mix")).toHaveLength(1);
    expect(body.files.filter((f: any) => f.kind === "stem")).toHaveLength(1);
    expect(body.files.filter((f: any) => f.kind === "midi")).toHaveLength(1);
    const midi = body.files.find((f: any) => f.kind === "midi");
    expect(existsSync(midi.path)).toBe(true);

    const activity = await readJson(await api("/api/activity"));
    expect(activity.activity.some((e: any) => e.kind === "render" && e.text.includes("warn-song"))).toBe(true);

    const bad = await postJson("/api/render", { modes: ["karaoke"] });
    expect(bad.status).toBe(400);
    expect((await readJson(bad)).error).toContain("mode must be mix, stems, midi or all");
  });

  test("POST /api/take stores an uploaded WAV and GET /api/audio serves it", async () => {
    await resetSong();
    const takeBody = Buffer.from(melodyWav());
    const takeRes = await api("/api/take?name=Hum&quantize=0.25", {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: takeBody,
    });
    expect(takeRes.status).toBe(200);
    const take = await readJson(takeRes);
    expect(take.ok).toBe(true);
    expect(take.audioFile).toMatch(/^hum-[0-9a-f]{6}\.wav$/);
    expect(take.durationSec).toBe(1);
    expect(take.notes.map((n: any) => [n.pitch, n.start])).toEqual([
      [69, 0],
      [72, 1],
    ]);
    const ids = take.project.tracks.map((t: any) => t.id);
    expect(ids).toContain(take.audioTrackId);
    expect(ids).toContain(take.melodyTrackId);
    expect(take.project.tracks.map((t: any) => t.kind)).toEqual(["synth", "audio", "synth"]);
    expect(loadProject(dir).tracks).toHaveLength(3);

    // The stored audio downloads byte-for-byte.
    const audioRes = await api(`/api/audio/${take.audioFile}`);
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers.get("content-type")).toBe("audio/wav");
    const audioBytes = Buffer.from(await audioRes.arrayBuffer());
    expect(audioBytes.equals(takeBody)).toBe(true);

    // Missing files are 404; traversal names never escape audio/ or leak song.json.
    expect((await api("/api/audio/nope.wav")).status).toBe(404);
    const traversal = await api("/api/audio/..%2fsong.json");
    expect(traversal.status).toBeGreaterThanOrEqual(400);
    expect(traversal.status).not.toBe(200);
    expect(await traversal.text()).not.toContain("Server Song");

    // Non-WAV uploads are rejected with a 400.
    expect((await api("/api/take", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: "not wav" })).status).toBe(400);
    expect((await api("/api/take", { method: "POST", headers: { "Content-Type": "text/plain" }, body: takeBody })).status).toBe(400);
  });

  test("switching to a broken or missing project fails cleanly without leaving the current one", async () => {
    const parent = makeTmpDir("studio-broken");
    const good = join(parent, "good");
    const corrupt = join(parent, "corrupt");
    const invalid = join(parent, "invalid");
    const empty = join(parent, "empty");
    mkdirSync(good, { recursive: true });
    mkdirSync(corrupt, { recursive: true });
    mkdirSync(invalid, { recursive: true });
    mkdirSync(empty, { recursive: true });
    writeFileSync(join(good, "song.json"), JSON.stringify({ ...baseSong, name: "Good Song" }, null, 2));
    writeFileSync(join(corrupt, "song.json"), "{not json");
    writeFileSync(
      join(invalid, "song.json"),
      JSON.stringify({ ...baseSong, tracks: [{ ...baseSong.tracks[0], instrument: "nope" }] }),
    );
    const srv2 = startServer({ dir: good, projectsDir: parent, port: 0 });
    try {
      const call = (path: string, init?: RequestInit) => fetch(`${srv2.url}${path}`, init);
      const post = (path: string, body: unknown) =>
        call(path, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });

      // Corrupt and schema-invalid sibling projects are rejected...
      const badCorrupt = await post("/api/project", { dir: corrupt });
      expect(badCorrupt.status).toBe(400);
      expect((await readJson(badCorrupt)).error).toContain("Invalid project");
      const badInvalid = await post("/api/project", { dir: invalid });
      expect(badInvalid.status).toBe(400);
      expect((await readJson(badInvalid)).error).toContain("Invalid project");
      const missing = await post("/api/project", { dir: empty });
      expect(missing.status).toBe(400);
      expect((await readJson(missing)).error).toContain("No song.json");
      const notDir = await post("/api/project", { dir: join(parent, "nope") });
      expect(notDir.status).toBe(400);

      // ...and none of them stranded the server on a broken folder.
      const health = await readJson(await call("/api/health"));
      expect(health.dir).toBe(good);
      const state = await readJson(await call("/api/state"));
      expect(state.songDir).toBe(good);
      expect(state.project.name).toBe("Good Song");
      const projects = await readJson(await call("/api/projects"));
      expect(projects.current).toBe(good);
      expect(projects.projects.map((p: any) => p.name)).toEqual(["good"]);
      const board = await call("/api/board");
      expect(board.status).toBe(200);
      expect((await readJson(board)).main.name).toBe("Good Song");

      // Malformed request bodies are client errors, not 500s.
      const malformed = await call("/api/project", {
        method: "POST",
        headers: JSON_HEADERS,
        body: "{bad",
      });
      expect(malformed.status).toBe(400);
      const noDir = await post("/api/project", { dir: 5 });
      expect(noDir.status).toBe(400);
      const badDraft = await post("/api/draft", { name: 123 });
      expect(badDraft.status).toBe(400);
      expect((await readJson(badDraft)).error).toContain("Draft name is required");
      const badFrom = await post("/api/draft", { name: "alt", from: 7 });
      expect(badFrom.status).toBe(400);
      const badPath = await call("/api/draft/%E0%A4%A", { method: "DELETE" });
      expect(badPath.status).toBe(400);

      // Drafts created by agents show up on the board, and unreadable drafts are skipped.
      const created = await post("/api/draft", { name: "alt" });
      expect(created.status).toBe(200);
      writeFileSync(join(good, "drafts", "broken.json"), "{not json");
      const fullBoard = await readJson(await call("/api/board"));
      expect(fullBoard.drafts.map((d: any) => d.name)).toEqual(["alt"]);
      expect(fullBoard.drafts[0].project.name).toBe("Good Song");
      expect(typeof fullBoard.mainMtimeMs).toBe("number");

      // Switching by relative folder name or absolute path works for valid siblings.
      const betaDir = join(parent, "beta");
      mkdirSync(betaDir, { recursive: true });
      writeFileSync(join(betaDir, "song.json"), JSON.stringify({ ...baseSong, name: "Beta Song" }, null, 2));
      const rel = await post("/api/project", { dir: "beta" });
      expect(rel.status).toBe(200);
      expect((await readJson(rel)).songDir).toBe(betaDir);
      const back = await post("/api/project", { dir: good });
      expect(back.status).toBe(200);
      expect((await readJson(back)).project.name).toBe("Good Song");
    } finally {
      srv2.stop();
      removeDir(parent);
    }
  });

  test("projects list, drafts board, and switching projects stay inside the projects folder", async () => {
    const parent = makeTmpDir("studio");
    const alpha = join(parent, "alpha");
    const beta = join(parent, "beta");
    mkdirSync(alpha, { recursive: true });
    mkdirSync(beta, { recursive: true });
    writeFileSync(join(alpha, "song.json"), JSON.stringify({ ...baseSong, name: "Alpha Song" }, null, 2));
    writeFileSync(join(beta, "song.json"), JSON.stringify({ ...baseSong, name: "Beta Song", bpm: 96 }, null, 2));
    const srv2 = startServer({ dir: alpha, projectsDir: parent, port: 0 });
    try {
      const call = (path: string, init?: RequestInit) => fetch(`${srv2.url}${path}`, init);
      const listRes = await call("/api/projects");
      expect(listRes.status).toBe(200);
      const list = await readJson(listRes);
      expect(list.current).toBe(alpha);
      expect(list.root).toBe(parent);
      expect(list.projects.map((p: any) => p.name).sort()).toEqual(["alpha", "beta"]);
      expect(list.projects.find((p: any) => p.name === "beta")).toMatchObject({
        title: "Beta Song",
        bpm: 96,
        tracks: 1,
        dir: beta,
      });

      // No drafts initially; creating one shows up with its full project on the board.
      let board = await readJson(await call("/api/board"));
      expect(board.main.name).toBe("Alpha Song");
      expect(board.drafts).toEqual([]);
      const draftRes = await call("/api/draft", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ name: "agent-warmer", from: "main" }),
      });
      expect(draftRes.status).toBe(200);
      board = await readJson(await call("/api/board"));
      expect(board.drafts).toHaveLength(1);
      expect(board.drafts[0].name).toBe("agent-warmer");
      expect(board.drafts[0].project.name).toBe("Alpha Song");

      // Reject a folder outside the projects root, then switch to the sibling project.
      const outside = makeTmpDir("outside");
      writeFileSync(join(outside, "song.json"), JSON.stringify(baseSong, null, 2));
      const badRes = await call("/api/project", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ dir: outside }),
      });
      expect(badRes.status).toBe(400);
      const switchRes = await call("/api/project", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ dir: beta }),
      });
      expect(switchRes.status).toBe(200);
      const st = await readJson(switchRes);
      expect(st.songDir).toBe(beta);
      expect(st.project.name).toBe("Beta Song");
      const after = await readJson(await call("/api/state"));
      expect(after.songDir).toBe(beta);
      expect(after.project.name).toBe("Beta Song");
      const list2 = await readJson(await call("/api/projects"));
      expect(list2.current).toBe(beta);
      removeDir(outside);
    } finally {
      srv2.stop();
      removeDir(parent);
    }
  });

  test("a save based on an outdated version is refused, so an agent's edit survives", async () => {
    const saved = await resetSong();
    // The agent writes straight after the studio's own save.
    const agentCopy = { ...saved.project, name: "Agent Song" };
    writeFileSync(join(dir, "song.json"), JSON.stringify(agentCopy, null, 2));

    const stale = await putJson(`/api/song?base=${saved.rev}`, { ...saved.project, bpm: 99 });
    expect(stale.status).toBe(409);
    expect(loadProject(dir).name).toBe("Agent Song");
    const { activity } = await readJson(await api("/api/activity"));
    expect(activity[0]).toMatchObject({ source: "disk", kind: "song" });
    expect(activity[0].text).toContain("Agent Song");

    // From the current version, it saves and returns the next one.
    const { rev } = await readJson(await api("/api/state"));
    const ok = await readJson(await putJson(`/api/song?base=${rev}`, { ...agentCopy, bpm: 99 }));
    expect(ok.rev).not.toBe(rev);
    expect(loadProject(dir)).toMatchObject({ name: "Agent Song", bpm: 99 });
  });

  test("requests from other sites and foreign hostnames are refused", async () => {
    const get = (headers: Record<string, string>) => api("/api/state", { headers });
    expect((await get({ Host: "evil.example" })).status).toBe(403);
    expect((await get({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await get({ Origin: "null" })).status).toBe(403);
    expect((await get({ Host: `localhost:${srv.port}`, Origin: "http://localhost:5173" })).status).toBe(200);
  });
});
