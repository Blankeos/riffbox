import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderFiles } from "../src/core/export.ts";
import {
  acceptDraft,
  addTake,
  audioPath,
  createDraft,
  createSong,
  deleteDraft,
  draftPath,
  freshProject,
  importAudioTrack,
  listDrafts,
  loadProject,
  normalizeProject,
  saveProject,
  storeAudioTake,
} from "../src/core/project.ts";
import { encodeWav } from "../src/core/wav.ts";
import { makeTmpDir, melodyWav, removeDir } from "./helpers.ts";

const dirs: string[] = [];

function newDir(prefix: string): string {
  const dir = makeTmpDir(prefix);
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) removeDir(dirs.pop()!);
});

describe("song files", () => {
  test("createSong writes song.json and folders once; loadProject reads it back", () => {
    const dir = newDir("song");
    const input = freshProject({ name: "First Light", bpm: 124, bars: 4 });
    const path = createSong(dir, input);

    expect(path).toBe(join(dir, "song.json"));
    expect(existsSync(join(dir, "song.json"))).toBe(true);
    for (const sub of ["audio", "drafts", "renders"]) {
      expect(existsSync(join(dir, sub))).toBe(true);
    }
    const raw = readFileSync(path, "utf8");
    expect(raw.endsWith("\n")).toBe(true);
    expect(JSON.parse(raw).version).toBe(1);

    const loaded = loadProject(dir);
    expect(loaded.name).toBe("First Light");
    expect(loaded.bpm).toBe(124);
    expect(loaded.bars).toBe(4);
    expect(loaded.beatsPerBar).toBe(4);
    expect(loaded.tracks.map((t) => [t.kind, t.name, t.instrument])).toEqual([
      ["drums", "Drums", "studio"],
      ["synth", "Keys", "keys"],
    ]);
    expect(loaded.tracks.map((t) => t.id)).toEqual(input.tracks.map((t) => t.id));

    // Never overwrite an existing song silently.
    expect(() => createSong(dir, input)).toThrow("already exists");
    expect(loadProject(dir).name).toBe("First Light");
  });

  test("loadProject reports missing, corrupt and invalid files clearly", () => {
    const empty = newDir("empty");
    expect(() => loadProject(empty)).toThrow(/No song\.json .*riffbox init/);
    expect(() => loadProject(empty, "missing")).toThrow('Draft "missing" does not exist');

    const dir = newDir("corrupt");
    writeFileSync(join(dir, "song.json"), "{ this is not json");
    expect(() => loadProject(dir)).toThrow(/Could not parse .*song\.json/);

    // Valid JSON that fails schema validation surfaces the validation error.
    const bad = normalizeProject({ name: "Bad" });
    writeFileSync(join(dir, "song.json"), JSON.stringify({ ...bad, tracks: [{ name: "X", kind: "synth", instrument: "nope" }] }));
    expect(() => loadProject(dir)).toThrow('Unknown synth instrument "nope"');

    // Saving normalizes whatever object it is given.
    saveProject(dir, normalizeProject({ name: "Fixed", bpm: 999 }));
    expect(loadProject(dir)).toMatchObject({ name: "Fixed", bpm: 300, bars: 8 });
  });

  test("saveProject/loadProject round-trip a full project unchanged", () => {
    const dir = newDir("roundtrip");
    const original = normalizeProject({
      name: "Round Trip",
      bpm: 97.5,
      beatsPerBar: 3,
      bars: 5,
      key: "E minor",
      swing: 0.18,
      notes: "remember the bridge",
      master: { volume: 0.8, space: 0.4 },
      tracks: [
        {
          id: "keys",
          name: "Keys",
          kind: "synth",
          instrument: "keys",
          color: "#ffb454",
          volume: 0.7,
          pan: -0.3,
          mute: true,
          notes: [
            { id: "n1", pitch: 64, start: 0.5, length: 1.25, velocity: 0.7 },
            { id: "n2", pitch: 67, start: 1.75, length: 0.5, velocity: 0.6 },
          ],
        },
        {
          id: "drums",
          name: "Drums",
          kind: "drums",
          instrument: "studio",
          volume: 0.9,
          pan: 0.1,
          solo: true,
          notes: [{ id: "k1", pitch: 36, start: 0, length: 0.25, velocity: 1 }],
        },
        {
          id: "vox",
          name: "Vox",
          kind: "audio",
          volume: 1,
          pan: 0,
          notes: [],
          clips: [{ id: "c1", audio: "vox-take.wav", start: 2, offset: 0.25, length: 3, gain: 0.8, name: "Chorus" }],
        },
      ],
    });
    createSong(dir, original);
    expect(loadProject(dir)).toEqual(original);
    expect(loadProject(dir)).toEqual(normalizeProject(loadProject(dir)));
  });
});

describe("drafts", () => {
  test("create, list, edit, accept and delete drafts without touching the main song", () => {
    const dir = newDir("drafts");
    createSong(dir, freshProject({ name: "Main Song", bpm: 120, bars: 2 }));

    const info = createDraft(dir, "idea", "main");
    expect(info).toMatchObject({ name: "idea", title: "Main Song", bpm: 120, tracks: 2, notes: 0 });
    expect(typeof info.mtimeMs).toBe("number");
    expect(existsSync(join(dir, "drafts", "idea.json"))).toBe(true);
    expect(listDrafts(dir).map((d) => d.name)).toEqual(["idea"]);

    // Duplicate names, invalid names and unknown source drafts are rejected.
    expect(() => createDraft(dir, "idea")).toThrow('Draft "idea" already exists');
    expect(() => createDraft(dir, "../escape")).toThrow("Draft name must be");
    expect(() => createDraft(dir, "copy", "ghost")).toThrow('Draft "ghost" does not exist');

    // Editing a draft leaves song.json alone.
    const draft = loadProject(dir, "idea");
    draft.name = "Idea Draft";
    draft.bpm = 96;
    draft.tracks[1].notes.push({ id: "n-test", pitch: 60, start: 0, length: 1, velocity: 0.8 });
    saveProject(dir, draft, "idea");
    expect(loadProject(dir)).toMatchObject({ name: "Main Song", bpm: 120 });
    expect(loadProject(dir).tracks[1].notes).toEqual([]);
    expect(listDrafts(dir)[0]).toMatchObject({ name: "idea", title: "Idea Draft", bpm: 96, tracks: 2, notes: 1 });

    // A draft can be branched from another draft.
    const second = createDraft(dir, "second", "idea");
    expect(second).toMatchObject({ name: "second", title: "Idea Draft", bpm: 96, tracks: 2, notes: 1 });

    // Accept promotes the draft's content to song.json.
    const accepted = acceptDraft(dir, "idea");
    expect(accepted.name).toBe("Idea Draft");
    expect(loadProject(dir)).toMatchObject({ name: "Idea Draft", bpm: 96 });
    expect(loadProject(dir).tracks[1].notes.map((n) => n.id)).toEqual(["n-test"]);
    expect(listDrafts(dir).map((d) => d.name).sort()).toEqual(["idea", "second"]);

    // Deleting a draft removes only that draft file.
    deleteDraft(dir, "idea");
    expect(listDrafts(dir).map((d) => d.name)).toEqual(["second"]);
    expect(existsSync(join(dir, "drafts", "idea.json"))).toBe(false);
    expect(() => deleteDraft(dir, "idea")).toThrow('Draft "idea" does not exist');
    expect(() => deleteDraft(dir, "..")).toThrow("Draft name must be");
    expect(() => loadProject(dir, "idea")).toThrow('Draft "idea" does not exist');

    // Corrupt or non-JSON files in drafts/ are ignored by listDrafts.
    writeFileSync(join(dir, "drafts", "broken.json"), "{ not json");
    writeFileSync(join(dir, "drafts", "notes.txt"), "ignored");
    expect(listDrafts(dir).map((d) => d.name)).toEqual(["second"]);
  });

  test("draftPath and audioPath validate names and stay inside the song folder", () => {
    const dir = newDir("paths");
    expect(draftPath(dir, "idea")).toBe(join(dir, "drafts", "idea.json"));
    expect(draftPath(dir, "Main_2.v2-final")).toBe(join(dir, "drafts", "Main_2.v2-final.json"));
    for (const bad of ["../evil", "a/b", "", "name with space", "x".repeat(49)]) {
      expect(() => draftPath(dir, bad)).toThrow("Draft name must be");
    }

    expect(audioPath(dir, "take-1.wav")).toBe(join(dir, "audio", "take-1.wav"));
    for (const bad of ["../song.json", "sub/take.wav", "a..b.wav", "", ".."]) {
      expect(() => audioPath(dir, bad)).toThrow("Invalid audio file name");
    }
  });
});

describe("takes and audio files", () => {
  test("addTake stores the WAV, detects notes and adds an audio + melody track", () => {
    const dir = newDir("take");
    createSong(dir, freshProject({ name: "Take Song", bpm: 120, bars: 2 }));

    const wav = melodyWav(); // 1 s: A4 (beat 0) then C5 (beat 1) at 120 BPM
    const res = addTake(dir, wav, { name: "Hum" });

    expect(res.audioFile).toMatch(/^hum-[0-9a-f]{6}\.wav$/);
    expect(res.durationSec).toBe(1);
    expect(existsSync(join(dir, "audio", res.audioFile))).toBe(true);
    expect(existsSync(join(dir, "song.json"))).toBe(true);
    expect(Buffer.from(readFileSync(join(dir, "audio", res.audioFile))).equals(Buffer.from(wav))).toBe(true);
    expect(res.notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [69, 0, 1],
      [72, 1, 1],
    ]);

    const saved = loadProject(dir);
    expect(saved.tracks).toHaveLength(4); // the 2 starter tracks + take + melody
    const [audio, melody] = saved.tracks.slice(-2);
    expect(audio.id).toBe(res.audioTrackId);
    expect(audio).toMatchObject({ name: "Hum take", kind: "audio", volume: 1, pan: 0, notes: [] });
    expect(audio.clips).toHaveLength(1);
    expect(audio.clips![0]).toMatchObject({ audio: res.audioFile, start: 0, gain: 1 });
    expect(audio.clips![0].length).toBe(2); // 1 second at 120 BPM = 2 beats
    expect(audio.clips![0].id).toMatch(/^c-/);
    expect(melody.id).toBe(res.melodyTrackId);
    expect(melody).toMatchObject({ name: "Hum melody", kind: "synth", instrument: "keys" });
    expect(melody.notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [69, 0, 1],
      [72, 1, 1],
    ]);

    // Bad input is rejected before anything is stored or changed.
    expect(() => addTake(dir, encodeWav([new Float32Array(1000)], 44100, 16))).toThrow("too short");
    expect(() => addTake(dir, new Uint8Array(64))).toThrow("Not a RIFF/WAVE file");
    expect(loadProject(dir).tracks).toHaveLength(4);
    expect(readdirSync(join(dir, "audio"))).toEqual([res.audioFile]);
  });

  test("addTake with a draft option writes only to that draft", () => {
    const dir = newDir("take-draft");
    createSong(dir, freshProject({ name: "Draft Take", bpm: 120, bars: 2 }));
    createDraft(dir, "alt");

    const res = addTake(dir, melodyWav(), { draft: "alt", name: "AltHum" });
    expect(res.audioFile).toMatch(/^althum-[0-9a-f]{6}\.wav$/);
    expect(existsSync(join(dir, "audio", res.audioFile))).toBe(true);
    expect(loadProject(dir, "alt").tracks).toHaveLength(4);
    expect(loadProject(dir).tracks).toHaveLength(2); // main song untouched
    expect(listDrafts(dir)[0]).toMatchObject({ name: "alt", tracks: 4, notes: 2 });
  });

  test("importAudioTrack and storeAudioTake copy WAVs into audio/", () => {
    const dir = newDir("audio-helpers");
    createSong(dir, normalizeProject({ name: "Audio Helpers", bpm: 120, bars: 1 }));
    const srcDir = newDir("audio-src");
    const src = join(srcDir, "My Cool Loop!.wav");
    const wav = melodyWav();
    writeFileSync(src, wav);

    const imported = importAudioTrack(dir, src, { name: "Loop" });
    expect(imported.file).toMatch(/^loop-[0-9a-f]{6}\.wav$/);
    expect(Buffer.from(readFileSync(join(dir, "audio", imported.file))).equals(Buffer.from(wav))).toBe(true);
    const project = loadProject(dir);
    expect(project.tracks).toHaveLength(1);
    const track = project.tracks[0];
    expect(track).toMatchObject({ id: imported.trackId, name: "Loop", kind: "audio", notes: [], volume: 1, pan: 0 });
    expect(track.clips).toHaveLength(1);
    expect(track.clips![0]).toMatchObject({ audio: imported.file, start: 0, gain: 1 });
    expect(track.clips![0].length).toBe(2);
    expect(track.clips![0].id).toMatch(/^c-/);

    // storeAudioTake slugifies labels and always picks a fresh filename.
    const a = storeAudioTake(dir, wav, "  My  Take!! ");
    const b = storeAudioTake(dir, wav, "  My  Take!! ");
    expect(a).toMatch(/^my-take-[0-9a-f]{6}\.wav$/);
    expect(b).toMatch(/^my-take-[0-9a-f]{6}\.wav$/);
    expect(a).not.toBe(b);

    // Importing the same WAV twice keeps track names unique so name lookup stays unambiguous.
    const again = importAudioTrack(dir, src, { name: "Loop" });
    expect(loadProject(dir).tracks.map((t) => t.name)).toEqual(["Loop", "Loop 2"]);
    expect(again.trackId).not.toBe(imported.trackId);

    expect(() => importAudioTrack(dir, join(srcDir, "nope.wav"))).toThrow(/no such file|No file at/i);
    expect(() => importAudioTrack(dir, src, { draft: "ghost" })).toThrow('Draft "ghost" does not exist');
  });

  test("stems of tracks whose names share a slug don't overwrite each other", () => {
    const dir = newDir("stem-names");
    const notes = [{ pitch: 60, start: 0, length: 1, velocity: 0.8 }];
    const project = normalizeProject({
      name: "Stems",
      bars: 1,
      tracks: ["Bass", "Bass!", "低音"].map((name) => ({ name, kind: "synth", instrument: "bass", notes })),
    });
    createSong(dir, project);
    const { files } = renderFiles(dir, project, ["stems"], { sampleRate: 8000 });
    expect(files.map((f) => f.name)).toEqual([
      "stems/stems-bass.wav",
      "stems/stems-bass-2.wav",
      "stems/stems-t-3.wav",
    ]);
    for (const f of files) expect(existsSync(f.path)).toBe(true);
  });

  test("a file without ids loads the same way every time", () => {
    const raw = { tracks: [{ kind: "synth", notes: [{ pitch: 60 }, { pitch: 62 }] }, { kind: "audio", clips: [{ audio: "a.wav" }] }] };
    expect(normalizeProject(raw)).toEqual(normalizeProject(raw));
  });

  test("repeated takes with the same name get unique track names", () => {
    const dir = newDir("take-names");
    createSong(dir, freshProject({ name: "Take Names", bpm: 120, bars: 2 }));
    addTake(dir, melodyWav(), { name: "Hum" });
    const second = addTake(dir, melodyWav(), { name: "Hum" });
    const names = loadProject(dir).tracks.map((t) => t.name);
    expect(names).toEqual(["Drums", "Keys", "Hum take", "Hum melody", "Hum take 2", "Hum melody 2"]);
    expect(loadProject(dir).tracks.find((t) => t.id === second.audioTrackId)?.name).toBe("Hum take 2");
  });
});
