import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeWav } from "../src/core/wav.ts";
import { projectToMidi } from "../src/core/midi.ts";
import { buildSampleProject } from "../src/core/sample.ts";
import { loadProject } from "../src/core/project.ts";
import { makeTmpDir, melodyWav, removeDir, runCli, runCliJson } from "./helpers.ts";

const dirs: string[] = [];

function newDir(prefix: string): string {
  const dir = makeTmpDir(prefix);
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) removeDir(dirs.pop()!);
});

function peak(a: Float32Array): number {
  let p = 0;
  for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
}

describe("riffbox CLI", () => {
  test("init --empty creates a song folder and show --json returns it", async () => {
    const dir = newDir("cli-init");
    const init = await runCliJson<any>([
      "init",
      "--dir",
      dir,
      "--empty",
      "--name",
      "CLI Song",
      "--bpm",
      "120",
      "--bars",
      "2",
    ]);
    expect(init.ok).toBe(true);
    expect(init.dir).toBe(dir);
    expect(init.project).toMatchObject({ name: "CLI Song", bpm: 120, bars: 2, beatsPerBar: 4 });
    expect(init.project.tracks.map((t: any) => [t.kind, t.name])).toEqual([
      ["drums", "Drums"],
      ["synth", "Keys"],
    ]);
    expect(JSON.parse(readFileSync(join(dir, "song.json"), "utf8")).name).toBe("CLI Song");
    for (const sub of ["audio", "drafts", "renders"]) expect(existsSync(join(dir, sub))).toBe(true);

    const shown = await runCliJson<any>(["show", "--dir", dir]);
    expect(shown).toEqual(init.project);

    const human = await runCli(["show", "--dir", dir]);
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("CLI Song — 120 BPM, 4/4, 2 bars (8 beats)");
    expect(human.stdout).toContain("Drums");
    expect(human.stdout).toContain("Keys");

    const version = await runCli(["version"]);
    expect(version.code).toBe(0);
    expect(version.stdout.trim()).toMatch(/^riffbox \d+\.\d+\.\d+$/);
  });

  test("track add and notes add/import/set edit the song", async () => {
    const dir = newDir("cli-notes");
    await runCliJson(["init", "--dir", dir, "--empty", "--name", "Notes", "--bpm", "120", "--bars", "2"]);

    const track = await runCliJson<any>([
      "track",
      "add",
      "Lead",
      "--kind",
      "synth",
      "--instrument",
      "lead",
      "--dir",
      dir,
    ]);
    expect(track).toMatchObject({ name: "Lead", kind: "synth", instrument: "lead", volume: 1, pan: 0, notes: [] });
    expect(track.id).toMatch(/^t-[0-9a-f]{8}$/);

    // Add a single note by pitch name, referring to the track by id.
    const added = await runCliJson<any>([
      "notes",
      "add",
      track.id,
      "--pitch",
      "C4",
      "--start",
      "0",
      "--length",
      "1",
      "--velocity",
      "0.75",
      "--dir",
      dir,
    ]);
    expect(added).toMatchObject({ pitch: 60, start: 0, length: 1, velocity: 0.75 });
    expect(added.id).toMatch(/^n-[0-9a-f]{8}$/);

    // Import several notes from a JSON file; pitch may be a name or a MIDI number.
    const notesFile = join(dir, "notes.json");
    writeFileSync(
      notesFile,
      JSON.stringify([
        { pitch: "E4", start: 1, length: 0.5, velocity: 0.6 },
        { pitch: 67, start: 1.5, length: 0.5 },
      ]),
    );
    const imported = await runCliJson<any[]>(["notes", "import", "Lead", notesFile, "--dir", dir]);
    expect(imported.map((n: any) => [n.pitch, n.start, n.length, n.velocity])).toEqual([
      [60, 0, 1, 0.75],
      [64, 1, 0.5, 0.6],
      [67, 1.5, 0.5, 0.8],
    ]);

    // "notes set" replaces the whole list, reading from stdin when the file is "-".
    const replaced = await runCliJson<any[]>(["notes", "set", "Lead", "-", "--dir", dir], {
      stdin: JSON.stringify([{ pitch: "G4", start: 0, length: 2, velocity: 0.9 }]),
    });
    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toMatchObject({ pitch: 67, start: 0, length: 2, velocity: 0.9 });

    const shown = await runCliJson<any>(["show", "--dir", dir]);
    const lead = shown.tracks.find((t: any) => t.id === track.id);
    expect(lead.notes).toHaveLength(1);
    expect(lead.notes[0].pitch).toBe(67);

    // Bad input exits non-zero with a readable error and leaves the song unchanged.
    const badNote = await runCli(["notes", "add", "Lead", "--pitch", "Z9", "--dir", dir]);
    expect(badNote.code).toBe(1);
    expect(badNote.stderr).toContain('Invalid pitch: "Z9"');
    const badTrack = await runCli(["track", "add", "X", "--kind", "synth", "--instrument", "kazoo", "--dir", dir]);
    expect(badTrack.code).toBe(1);
    expect(badTrack.stderr).toContain('Unknown synth instrument "kazoo"');
    const finalState = await runCliJson<any>(["show", "--dir", dir]);
    expect(finalState.tracks).toHaveLength(3);
    expect(finalState.tracks[2].notes).toHaveLength(1);
  });

  test("draft new/list/show/accept/rm manage drafts through the CLI", async () => {
    const dir = newDir("cli-drafts");
    await runCliJson(["init", "--dir", dir, "--empty", "--name", "Drafting", "--bpm", "120", "--bars", "2"]);

    const draft = await runCliJson<any>(["draft", "new", "idea", "--dir", dir]);
    expect(draft).toMatchObject({ name: "idea", title: "Drafting", bpm: 120, tracks: 2, notes: 0 });
    expect(existsSync(join(dir, "drafts", "idea.json"))).toBe(true);

    // Edit only the draft.
    const note = await runCliJson<any>([
      "notes",
      "add",
      "Keys",
      "--pitch",
      "A4",
      "--start",
      "0",
      "--length",
      "1",
      "--draft",
      "idea",
      "--dir",
      dir,
    ]);
    expect(note.pitch).toBe(69);
    await runCliJson([
      "track",
      "set",
      "Keys",
      "--volume",
      "0.5",
      "--pan",
      "-0.25",
      "--mute",
      "--draft",
      "idea",
      "--dir",
      dir,
    ]);

    const listed = await runCliJson<any[]>(["draft", "list", "--dir", dir]);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: "idea", title: "Drafting", bpm: 120, tracks: 2, notes: 1 });

    // The main song is untouched.
    const main = await runCliJson<any>(["show", "--dir", dir]);
    expect(main.tracks[1].notes).toEqual([]);
    expect(main.tracks[1]).toMatchObject({ volume: 0.9, pan: 0 });

    const draftSong = await runCliJson<any>(["draft", "show", "idea", "--dir", dir]);
    expect(draftSong.tracks[1]).toMatchObject({ name: "Keys", volume: 0.5, pan: -0.25, mute: true });
    expect(draftSong.tracks[1].notes.map((n: any) => n.pitch)).toEqual([69]);

    // Accept promotes the draft's content into song.json.
    const accepted = await runCliJson<any>(["draft", "accept", "idea", "--dir", dir]);
    expect(accepted.tracks[1].volume).toBe(0.5);
    const afterAccept = await runCliJson<any>(["show", "--dir", dir]);
    expect(afterAccept.tracks[1]).toMatchObject({ volume: 0.5, pan: -0.25, mute: true });
    expect(afterAccept.tracks[1].notes.map((n: any) => n.pitch)).toEqual([69]);

    // rm deletes the draft file.
    await runCliJson(["draft", "rm", "idea", "--dir", dir]);
    expect(existsSync(join(dir, "drafts", "idea.json"))).toBe(false);
    expect(await runCliJson<any[]>(["draft", "list", "--dir", dir])).toEqual([]);
  });

  test("render writes a real WAV, stems and MIDI, and analyze detects the melody", async () => {
    const dir = newDir("cli-render");
    await runCliJson(["init", "--dir", dir, "--empty", "--name", "Render Me", "--bpm", "120", "--bars", "1"]);
    await runCliJson(["track", "add", "Lead", "--kind", "synth", "--instrument", "lead", "--dir", dir]);
    await runCliJson([
      "notes",
      "add",
      "Lead",
      "--pitch",
      "E4",
      "--start",
      "0",
      "--length",
      "1",
      "--velocity",
      "0.8",
      "--dir",
      dir,
    ]);

    const rendered = await runCliJson<any>(["render", "--dir", dir, "--mode", "all"]);
    expect(rendered.ok).toBe(true);
    expect(rendered.files.filter((f: any) => f.kind === "mix")).toHaveLength(1);
    expect(rendered.files.filter((f: any) => f.kind === "midi")).toHaveLength(1);
    expect(rendered.files.some((f: any) => f.kind === "stem")).toBe(true);

    const mix = rendered.files.find((f: any) => f.kind === "mix");
    expect(mix.path).toBe(join(dir, "renders", "render-me-mix.wav"));
    const wavBytes = readFileSync(mix.path);
    expect(wavBytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wavBytes.subarray(8, 12).toString("ascii")).toBe("WAVE");
    const decoded = decodeWav(new Uint8Array(wavBytes));
    expect(decoded.channels).toHaveLength(2);
    expect(decoded.sampleRate).toBe(44100);
    expect(decoded.channels[0].length).toBeGreaterThan(44100); // 1 bar = 2 s at 120 BPM, plus tail
    expect(peak(decoded.channels[0])).toBeGreaterThan(0.02);

    const leadStem = rendered.files.find((f: any) => f.kind === "stem" && f.path.includes("lead"));
    expect(leadStem).toBeDefined();
    expect(existsSync(leadStem.path)).toBe(true);
    const stemWav = decodeWav(new Uint8Array(readFileSync(leadStem.path)));
    expect(peak(stemWav.channels[0])).toBeGreaterThan(0.02);

    const midi = rendered.files.find((f: any) => f.kind === "midi");
    expect(midi.path).toBe(join(dir, "renders", "render-me.mid"));
    expect(readFileSync(midi.path).subarray(0, 4).toString("ascii")).toBe("MThd");

    // --out writes the default (mix-only) render to an explicit path.
    const custom = join(dir, "bounce.wav");
    const one = await runCliJson<any>(["render", "--dir", dir, "--out", custom]);
    expect(one.files).toHaveLength(1);
    expect(one.files[0]).toMatchObject({ kind: "mix", path: custom });
    expect(readFileSync(custom).subarray(0, 4).toString("ascii")).toBe("RIFF");

    // analyze on a recorded WAV reports quantized notes without touching the song.
    const rec = join(dir, "hum.wav");
    writeFileSync(rec, melodyWav());
    const analysis = await runCliJson<any>(["analyze", rec, "--bpm", "120", "--quantize", "0.25"]);
    expect(analysis.bpm).toBe(120);
    expect(analysis.durationSec).toBeCloseTo(1, 2);
    expect(analysis.notes.map((n: any) => [n.pitch, n.start, n.length])).toEqual([
      [69, 0, 1],
      [72, 1, 1],
    ]);
    expect(analysis.voicedFrames).toBeGreaterThan(50);
    expect(analysis.totalFrames).toBeGreaterThanOrEqual(analysis.voicedFrames);
  });

  test("init on the sample song, draft list and take add work end to end", async () => {
    const dir = newDir("cli-sample");
    const init = await runCliJson<any>(["init", "--dir", dir, "--name", "My Demo", "--bpm", "120"]);
    expect(init.project).toMatchObject({ name: "My Demo", bpm: 120, bars: 8 });
    expect(init.project.tracks.map((t: any) => t.kind)).toEqual(["drums", "synth", "synth", "synth"]);

    const drafts = await runCliJson<any[]>(["draft", "list", "--dir", dir]);
    expect(drafts.map((d) => d.name)).toEqual(["night"]);
    expect(drafts[0]).toMatchObject({ bpm: 88, tracks: 4 });

    const wavPath = join(dir, "melody.wav");
    writeFileSync(wavPath, melodyWav());
    const take = await runCliJson<any>(["take", "add", wavPath, "--name", "Hum", "--dir", dir]);
    expect(take.durationSec).toBe(1);
    expect(take.audioFile).toMatch(/^hum-[0-9a-f]{6}\.wav$/);
    expect(take.notes.map((n: any) => [n.pitch, n.start])).toEqual([
      [69, 0],
      [72, 1],
    ]);
    expect(existsSync(join(dir, "audio", take.audioFile))).toBe(true);

    const shown = await runCliJson<any>(["show", "--dir", dir]);
    expect(shown.tracks).toHaveLength(6);
    expect(shown.tracks.slice(-2).map((t: any) => [t.name, t.kind])).toEqual([
      ["Hum take", "audio"],
      ["Hum melody", "synth"],
    ]);
    expect(shown.tracks.at(-2).clips[0]).toMatchObject({ audio: take.audioFile, start: 0 });
    expect(shown.tracks.at(-1).notes.map((n: any) => n.pitch)).toEqual([69, 72]);
    // The sample draft was not modified by adding a take to the main song.
    expect((await runCliJson<any>(["show", "--draft", "night", "--dir", dir])).tracks).toHaveLength(4);
  });

  test("track names stay unique and --keep-tempo works before the file argument", async () => {
    const dir = newDir("cli-unique");
    await runCliJson(["init", "--dir", dir, "--empty", "--name", "Unique", "--bpm", "120", "--bars", "2"]);

    const added = await runCli(["track", "add", "Bass", "--dir", dir]);
    expect(added.code).toBe(0);
    const dupAdd = await runCli(["track", "add", "bass", "--dir", dir]);
    expect(dupAdd.code).toBe(1);
    expect(dupAdd.stderr).toContain('A track named "bass" already exists');
    const dupSet = await runCli(["track", "set", "Keys", "--name", "BASS", "--dir", dir]);
    expect(dupSet.code).toBe(1);
    expect(dupSet.stderr).toContain("already exists");

    // Re-casing a track's own name is fine.
    const recase = await runCliJson<any>(["track", "set", "Bass", "--name", "BASS", "--dir", dir]);
    expect(recase.name).toBe("BASS");

    const midPath = join(dir, "sample.mid");
    writeFileSync(midPath, projectToMidi({ ...buildSampleProject().main, bpm: 123 }));
    const imported = await runCliJson<any>(["import-midi", "--keep-tempo", midPath, "--dir", dir]);
    expect(imported.bpm).toBe(120);
    expect(imported.tracks.length).toBe(4);
    expect(loadProject(dir).bpm).toBe(120);
  });

  test("notes import rejects non-object entries without changing the song", async () => {
    const dir = newDir("cli-null-note");
    await runCliJson(["init", "--dir", dir, "--empty", "--name", "Notes", "--bpm", "120", "--bars", "2"]);
    const badFile = join(dir, "bad.json");
    writeFileSync(badFile, JSON.stringify([null]));
    const res = await runCli(["notes", "import", "Keys", badFile, "--dir", dir]);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Each note must be an object");
    const shown = await runCliJson<any>(["show", "--dir", dir]);
    expect(shown.tracks.find((t: any) => t.name === "Keys").notes).toEqual([]);
  });

  test("errors exit non-zero with a readable message on stderr", async () => {
    const empty = newDir("cli-empty");
    const noSong = await runCli(["show", "--dir", empty]);
    expect(noSong.code).toBe(1);
    expect(noSong.stderr).toContain("No song.json");
    expect(noSong.stderr).toContain("riffbox init");
    expect(noSong.stdout).toBe("");

    const unknown = await runCli(["frobnicate", "--dir", empty]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('Unknown command "frobnicate"');

    const dir = newDir("cli-errors");
    await runCliJson(["init", "--dir", dir, "--empty"]);
    const noTrack = await runCli(["notes", "add", "Ghost", "--pitch", "C4", "--dir", dir]);
    expect(noTrack.code).toBe(1);
    expect(noTrack.stderr).toContain('No track "Ghost"');

    const badMode = await runCli(["render", "--dir", dir, "--mode", "karaoke"]);
    expect(badMode.code).toBe(1);
    expect(badMode.stderr).toContain("mode must be mix, stems, midi or all");
  });

  test("a mistyped or valueless flag fails instead of editing the song", async () => {
    const dir = newDir("cli-flags");
    await runCliJson(["init", "--dir", dir, "--empty"]);
    const before = readFileSync(join(dir, "song.json"), "utf8");

    const add = ["notes", "add", "Keys", "--pitch", "C4", "--dir", dir];
    const noValue = await runCli([...add, "--draft"]);
    expect(noValue.code).toBe(1);
    expect(noValue.stderr).toContain("--draft needs a value");
    const typo = await runCli([...add, "--darft", "alt"]);
    expect(typo.code).toBe(1);
    expect(typo.stderr).toContain("Unknown flag --darft");

    expect(readFileSync(join(dir, "song.json"), "utf8")).toBe(before);
  });
});
