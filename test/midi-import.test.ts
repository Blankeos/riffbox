import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { midiToTracks, projectToMidi } from "../src/core/midi.ts";
import { buildSampleProject } from "../src/core/sample.ts";
import { loadProject, saveProject, ensureSongDir, normalizeProject } from "../src/core/project.ts";
import { emptyProject } from "../src/core/types.ts";

describe("MIDI import", () => {
  test("round-trips the sample song: tempo, tracks, instruments and notes", () => {
    const { main } = buildSampleProject();
    const parsed = midiToTracks(projectToMidi(main));
    expect(parsed.bpm).toBe(100);
    expect(parsed.tracks.map((t) => [t.kind, t.instrument, t.notes.length])).toEqual(
      main.tracks.map((t) => [t.kind, t.instrument, t.notes.length]),
    );
    const originalFirst = main.tracks[0].notes[0];
    const gotFirst = parsed.tracks[0].notes[0];
    expect(gotFirst.pitch).toBe(originalFirst.pitch);
    expect(gotFirst.start).toBe(originalFirst.start);
    expect(gotFirst.length).toBe(originalFirst.length);
    expect(Math.abs(gotFirst.velocity - originalFirst.velocity)).toBeLessThan(0.01);
  });

  test("round-trips non-ASCII song and track names as UTF-8", () => {
    const project = normalizeProject({
      name: "Café ♪ 曲",
      bpm: 120,
      bars: 1,
      tracks: [
        {
          id: "flute",
          name: "Flöte 曲",
          kind: "synth",
          instrument: "keys",
          notes: [{ pitch: 60, start: 0, length: 1, velocity: 0.8 }],
        },
      ],
    });
    const parsed = midiToTracks(projectToMidi(project));
    expect(parsed.tracks.map((t) => t.name)).toEqual(["Flöte 曲"]);
    expect(new TextDecoder().decode(projectToMidi(project))).toContain("Café ♪ 曲");
  });

  test("skips audio tracks even if they carry stray notes", () => {
    const project = normalizeProject({
      name: "Audio Only",
      bpm: 120,
      bars: 1,
      tracks: [
        {
          id: "vox",
          name: "Vox",
          kind: "audio",
          notes: [{ pitch: 60, start: 0, length: 1, velocity: 0.8 }],
          clips: [],
        },
      ],
    });
    const bytes = projectToMidi(project);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint16(10, false)).toBe(1); // conductor only
    expect(midiToTracks(bytes).tracks).toEqual([]);
  });

  test("format 0 multi-channel files keep per-channel programs, order and unique names", () => {
    const vlq = (v: number): number[] => {
      const out = [v & 0x7f];
      v >>= 7;
      while (v > 0) {
        out.unshift((v & 0x7f) | 0x80);
        v >>= 7;
      }
      return out;
    };
    const ev: number[] = [];
    const push = (delta: number, ...bytes: number[]) => ev.push(...vlq(delta), ...bytes);
    push(0, 0xff, 0x03, 4, ...new TextEncoder().encode("Song"));
    push(0, 0xc0, 0); // ch 1: keys
    push(0, 0xc1, 38); // ch 2: bass
    push(0, 0x99, 36, 100); // ch 10: kick
    push(0, 0x90, 60, 100);
    push(0, 0x91, 36, 90);
    push(480, 0x99, 36, 0);
    push(0, 0x80, 60, 0);
    push(0, 0x81, 36, 0);
    push(0, 0xff, 0x2f, 0);
    const body = Uint8Array.from(ev);
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96];
    const chunk = [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255];
    const parsed = midiToTracks(Uint8Array.from([...header, ...chunk, ...body]));
    expect(parsed.tracks.map((t) => [t.kind, t.instrument, t.name])).toEqual([
      ["synth", "keys", "Song (ch 1)"],
      ["synth", "bass", "Song (ch 2)"],
      ["drums", "studio", "Song (ch 10)"],
    ]);
    expect(new Set(parsed.tracks.map((t) => t.name)).size).toBe(3);
    expect(parsed.tracks[0].notes[0].pitch).toBe(60);
    expect(parsed.tracks[1].notes[0].pitch).toBe(36);
    expect(parsed.tracks[2].notes[0].pitch).toBe(36);
  });

  test("rejects files that are not MIDI", () => {
    expect(() => midiToTracks(new TextEncoder().encode("hello world, not midi"))).toThrow(/Not a Standard MIDI/);
  });

  test("CLI import-midi adds tracks and adopts the file tempo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riffbox-midi-"));
    ensureSongDir(dir);
    const song = emptyProject("MIDI test");
    song.tracks = [];
    saveProject(dir, song);
    const { main } = buildSampleProject();
    const midPath = join(dir, "sample.mid");
    writeFileSync(midPath, projectToMidi({ ...main, bpm: 123 }));
    const proc = Bun.spawn(
      [process.execPath, "src/cli.ts", "--dir", dir, "import-midi", midPath, "--json"],
      { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" },
    );
    const code = await proc.exited;
    expect(code).toBe(0);
    const json = JSON.parse(await new Response(proc.stdout).text());
    expect(json.bpm).toBe(123);
    expect(json.tracks.length).toBe(4);
    const loaded = loadProject(dir);
    expect(loaded.bpm).toBe(123);
    expect(loaded.tracks.length).toBe(4);
    expect(loaded.tracks.reduce((sum, t) => sum + t.notes.length, 0)).toBe(230);
  });
});
