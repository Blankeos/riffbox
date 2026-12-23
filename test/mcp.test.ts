import { VERSION } from "../src/version.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createSong, freshProject } from "../src/core/project.ts";
import { decodeWav } from "../src/core/wav.ts";
import { CLI, makeTmpDir, removeDir, withTimeout } from "./helpers.ts";

let dir: string;
let proc: any;
let reader: ReadableStreamDefaultReader<Uint8Array>;
let buf = "";
const decoder = new TextDecoder();
let nextId = 1;

async function send(msg: unknown): Promise<void> {
  proc.stdin.write(`${JSON.stringify(msg)}\n`);
  await proc.stdin.flush();
}

async function readMessage(): Promise<any> {
  while (true) {
    const newline = buf.indexOf("\n");
    if (newline >= 0) {
      const line = buf.slice(0, newline).trim();
      buf = buf.slice(newline + 1);
      if (!line) continue;
      return JSON.parse(line);
    }
    const { value, done } = await withTimeout(reader.read(), 5000, "MCP response line");
    if (done) throw new Error(`MCP server closed stdout before replying. Leftover buffer: ${buf}`);
    buf += decoder.decode(value, { stream: true });
  }
}

async function request(method: string, params?: unknown): Promise<any> {
  const id = nextId++;
  await send({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
  const msg = await readMessage();
  expect(msg.jsonrpc).toBe("2.0");
  expect(msg.id).toBe(id);
  return msg;
}

async function callTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; text: string }> {
  const msg = await request("tools/call", { name, arguments: args });
  expect(msg.error).toBeUndefined();
  expect(Array.isArray(msg.result?.content)).toBe(true);
  return {
    isError: msg.result.isError === true,
    text: msg.result.content.map((c: any) => c.text).join("\n"),
  };
}

function peak(a: Float32Array): number {
  let p = 0;
  for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
}

beforeAll(() => {
  dir = makeTmpDir("mcp");
  createSong(dir, freshProject({ name: "MCP Song", bpm: 120, bars: 2 }));
  proc = Bun.spawn([process.execPath, CLI, "mcp", "--dir", dir], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  reader = proc.stdout.getReader();
});

afterAll(async () => {
  try {
    proc?.stdin?.end();
  } catch {
    /* already closed */
  }
  try {
    await withTimeout(proc.exited, 3000, "MCP server exit");
  } catch {
    proc?.kill();
  }
  removeDir(dir);
});

describe("riffbox MCP server (stdio, newline-delimited JSON-RPC)", () => {
  test("initialize and tools/list describe the server and its tools", async () => {
    const init = await request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "riffbox-tests", version: "1.0.0" },
    });
    expect(init.result.protocolVersion).toBe("2024-11-05");
    expect(init.result.serverInfo).toEqual({ name: "riffbox", version: VERSION });
    expect(init.result.capabilities).toEqual({ tools: {} });
    expect(typeof init.result.instructions).toBe("string");
    expect(init.result.instructions.length).toBeGreaterThan(20);

    // Notifications get no reply; the next request still resolves in order.
    await send({ jsonrpc: "2.0", method: "notifications/initialized" });

    const list = await request("tools/list");
    const tools: any[] = list.result.tools;
    const names = tools.map((t) => t.name);
    for (const expected of [
      "riffbox_show",
      "riffbox_list_drafts",
      "riffbox_create_draft",
      "riffbox_accept_draft",
      "riffbox_delete_draft",
      "riffbox_add_track",
      "riffbox_set_track",
      "riffbox_remove_track",
      "riffbox_add_notes",
      "riffbox_set_notes",
      "riffbox_clear_notes",
      "riffbox_render",
      "riffbox_analyze_audio",
      "riffbox_add_take",
      "riffbox_place_note",
    ]) {
      expect(names).toContain(expected);
    }
    expect(new Set(names).size).toBe(names.length);
    expect(tools.every((t) => t.inputSchema?.type === "object" && typeof t.description === "string")).toBe(true);
    const addNotes = tools.find((t) => t.name === "riffbox_add_notes");
    expect(addNotes.inputSchema.required).toEqual(["track", "notes"]);
  });

  test("riffbox_show, riffbox_add_track and riffbox_add_notes read and edit the song", async () => {
    const shown = await callTool("riffbox_show");
    expect(shown.isError).toBe(false);
    const before = JSON.parse(shown.text);
    expect(before.name).toBe("MCP Song");
    expect(before.bpm).toBe(120);
    expect(before.bars).toBe(2);
    expect(before.tracks.map((t: any) => t.name)).toEqual(["Drums", "Keys"]);

    // Add a synth track; the response is the saved track JSON.
    const added = await callTool("riffbox_add_track", {
      name: "MCP Lead",
      kind: "synth",
      instrument: "lead",
      volume: 0.8,
      pan: 0.25,
    });
    expect(added.isError).toBe(false);
    const track = JSON.parse(added.text);
    expect(track.id).toMatch(/^t-[0-9a-f]{8}$/);
    expect(track).toMatchObject({
      name: "MCP Lead",
      kind: "synth",
      instrument: "lead",
      volume: 0.8,
      pan: 0.25,
      notes: [],
    });

    // Add notes with a mix of pitch names and MIDI numbers.
    const addedNotes = await callTool("riffbox_add_notes", {
      track: track.id,
      notes: [
        { pitch: "C4", start: 0, length: 1, velocity: 0.8 },
        { pitch: 67, start: 1, length: 0.5, velocity: 0.6 },
      ],
    });
    expect(addedNotes.isError).toBe(false);
    expect(addedNotes.text).toBe('Added 2 note(s) to "MCP Lead".');

    const after = JSON.parse((await callTool("riffbox_show")).text);
    expect(after.tracks).toHaveLength(3);
    const saved = after.tracks.find((t: any) => t.id === track.id);
    expect(saved.notes.map((n: any) => [n.pitch, n.start, n.length, n.velocity])).toEqual([
      [60, 0, 1, 0.8],
      [67, 1, 0.5, 0.6],
    ]);
    expect(saved.notes.every((n: any) => n.id.startsWith("n-"))).toBe(true);

    // Invalid notes and unknown tools come back as tool errors, not crashes.
    const badNote = await callTool("riffbox_add_notes", {
      track: track.id,
      notes: [{ pitch: "H9", start: 0, length: 1 }],
    });
    expect(badNote.isError).toBe(true);
    expect(badNote.text).toContain('Invalid pitch: "H9"');

    const badTrack = await callTool("riffbox_add_notes", {
      track: "no-such-track",
      notes: [{ pitch: "C4", start: 0, length: 1 }],
    });
    expect(badTrack.isError).toBe(true);
    expect(badTrack.text).toContain('No track "no-such-track"');

    const badTool = await callTool("riffbox_not_a_tool");
    expect(badTool.isError).toBe(true);
    expect(badTool.text).toContain("Unknown tool: riffbox_not_a_tool");

    // None of the failed calls changed the song.
    const unchanged = JSON.parse((await callTool("riffbox_show")).text);
    expect(unchanged.tracks.find((t: any) => t.id === track.id).notes).toHaveLength(2);
  });

  test("riffbox_render with mode 'all' writes mix, stems and MIDI files on disk", async () => {
    const rendered = await callTool("riffbox_render", { mode: "all" });
    expect(rendered.isError).toBe(false);
    const { files } = JSON.parse(rendered.text) as { files: { kind: string; path: string }[] };
    const kinds = files.map((f) => f.kind);
    expect(kinds).toContain("mix");
    expect(kinds).toContain("stem");
    expect(kinds).toContain("midi");

    const mix = files.find((f) => f.kind === "mix")!;
    expect(mix.path).toBe(join(dir, "renders", "mcp-song-mix.wav"));
    expect(existsSync(mix.path)).toBe(true);
    expect(statSync(mix.path).size).toBeGreaterThan(40000); // 2 bars @ 120 BPM at 44.1 kHz stereo
    const bytes = new Uint8Array(readFileSync(mix.path));
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe("WAVE");
    const wav = decodeWav(bytes);
    expect(wav.sampleRate).toBe(44100);
    expect(wav.channels).toHaveLength(2);
    expect(peak(wav.channels[0])).toBeGreaterThan(0.02);

    // The lead track has its own audible stem.
    const leadStem = files.find((f) => f.kind === "stem" && f.path.includes("mcp-lead"));
    expect(leadStem).toBeDefined();
    expect(existsSync(leadStem!.path)).toBe(true);
    const stemWav = decodeWav(new Uint8Array(readFileSync(leadStem!.path)));
    expect(peak(stemWav.channels[0])).toBeGreaterThan(0.02);

    const midi = files.find((f) => f.kind === "midi")!;
    expect(midi.path).toBe(join(dir, "renders", "mcp-song.mid"));
    expect(existsSync(midi.path)).toBe(true);
    const midiBytes = readFileSync(midi.path);
    expect(midiBytes.subarray(0, 4).toString("ascii")).toBe("MThd");
    expect(midiBytes.byteLength).toBeGreaterThan(30);
  });

  test("riffbox_set_notes and riffbox_add_notes reject a missing notes array, and drafts require a name", async () => {
    const added = await callTool("riffbox_add_notes", {
      track: "Keys",
      notes: [{ pitch: "C4", start: 0, length: 1 }],
    });
    expect(added.isError).toBe(false);
    const before = JSON.parse((await callTool("riffbox_show")).text);
    const keysBefore = before.tracks.find((t: any) => t.name === "Keys").notes.length;

    const badSet = await callTool("riffbox_set_notes", { track: "Keys" });
    expect(badSet.isError).toBe(true);
    expect(badSet.text).toContain("notes must be an array");
    const badAdd = await callTool("riffbox_add_notes", { track: "Keys" });
    expect(badAdd.isError).toBe(true);
    expect(badAdd.text).toContain("notes must be an array");
    const after = JSON.parse((await callTool("riffbox_show")).text);
    expect(after.tracks.find((t: any) => t.name === "Keys").notes.length).toBe(keysBefore);

    const badDraft = await callTool("riffbox_create_draft", {});
    expect(badDraft.isError).toBe(true);
    expect(badDraft.text).toContain("name is required");
    expect(existsSync(join(dir, "drafts", "undefined.json"))).toBe(false);

    const dupTrack = await callTool("riffbox_add_track", { name: "keys", kind: "synth" });
    expect(dupTrack.isError).toBe(true);
    expect(dupTrack.text).toContain("already exists");
    const missingName = await callTool("riffbox_add_track", { kind: "synth" });
    expect(missingName.isError).toBe(true);
    expect(missingName.text).toContain("name is required");
  });

  test("riffbox_render validates mode and reports missing audio warnings", async () => {
    const bad = await callTool("riffbox_render", { mode: "karaoke" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("mode must be mix, stems, midi or all");

    // Add an audio track with a missing clip through the show/edit tools, then render all modes.
    const shown = JSON.parse((await callTool("riffbox_show")).text);
    shown.tracks.push({
      id: "aud",
      name: "Audio",
      kind: "audio",
      volume: 1,
      pan: 0,
      notes: [],
      clips: [{ id: "c1", audio: "gone.wav", start: 0, length: 1 }],
    });
    // Use the studio-independent save path: riffbox has no raw project setter, so write via draft file.
    const { saveProject } = await import("../src/core/project.ts");
    saveProject(dir, shown);
    const rendered = await callTool("riffbox_render", { mode: "all" });
    expect(rendered.isError).toBe(false);
    const parsed = JSON.parse(rendered.text);
    expect(parsed.warnings).toEqual(["audio/gone.wav is missing"]);
    const kinds = parsed.files.map((f: any) => f.kind);
    expect(kinds).toContain("midi");
    expect(kinds).toContain("mix");
    expect(kinds).toContain("stem");
  });

  test("protocol errors: parse error, unknown method, ping, and clean exit on stdin close", async () => {
    const ping = await request("ping");
    expect(ping.result).toEqual({});

    const bogus = await request("does/not/exist");
    expect(bogus.error).toEqual({ code: -32601, message: "Method not found: does/not/exist" });

    // A malformed line gets the JSON-RPC parse error with a null id.
    proc.stdin.write("{ this is not json\n");
    await proc.stdin.flush();
    const parseError = await readMessage();
    expect(parseError).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });

    // The server is still healthy and answering requests afterwards.
    const shown = await callTool("riffbox_show");
    expect(shown.isError).toBe(false);
    expect(JSON.parse(shown.text).name).toBe("MCP Song");

    // Closing stdin ends the session cleanly.
    proc.stdin.end();
    const code = await withTimeout(proc.exited, 3000, "MCP server exit after stdin close");
    expect(code).toBe(0);
  });
});
