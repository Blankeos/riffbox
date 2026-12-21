import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { midiToTracks, projectToMidi } from "../src/core/midi.ts";
import { buildSampleProject } from "../src/core/sample.ts";
import { loadProject, saveProject, ensureSongDir } from "../src/core/project.ts";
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
