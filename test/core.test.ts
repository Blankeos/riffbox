import { describe, expect, test } from "bun:test";
import {
  clamp,
  DRUM_VOICES,
  drumLabel,
  emptyProject,
  noteName,
  parsePitch,
  PROJECT_VERSION,
  SAMPLE_RATE,
  songLengthBeats,
  TRACK_COLORS,
  type RiffProject,
} from "../src/core/types.ts";
import { buildSampleProject } from "../src/core/sample.ts";
import { normalizeProject } from "../src/core/project.ts";
import { renderProject } from "../src/core/render.ts";
import { projectToMidi } from "../src/core/midi.ts";
import { decodeWav, encodeWav } from "../src/core/wav.ts";

function peak(a: Float32Array): number {
  let p = 0;
  for (let i = 0; i < a.length; i++) {
    const m = Math.abs(a[i]);
    if (m > p) p = m;
  }
  return p;
}

function rms(a: Float32Array, from = 0, to = a.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += a[i] * a[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

function maxDiff(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
}

function containsBytes(haystack: Uint8Array, needle: number[]): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

function countBytes(haystack: Uint8Array, needle: number[]): number {
  let count = 0;
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    count++;
  }
  return count;
}

/** A fast 1-bar, 120 BPM project with two quiet, distinct synth tracks ("a" and "b"). */
function tinyProject(): RiffProject {
  return normalizeProject({
    name: "Tiny",
    bpm: 120,
    beatsPerBar: 4,
    bars: 1,
    master: { volume: 1, space: 0 },
    tracks: [
      {
        id: "a",
        name: "A",
        kind: "synth",
        instrument: "keys",
        volume: 1,
        pan: 0,
        notes: [{ pitch: 60, start: 0, length: 0.5, velocity: 0.9 }],
      },
      {
        id: "b",
        name: "B",
        kind: "synth",
        instrument: "bass",
        volume: 1,
        pan: 0,
        notes: [{ pitch: 36, start: 1, length: 0.5, velocity: 0.9 }],
      },
    ],
  });
}

function audioClipProject(clips: Record<string, unknown>[], track: Record<string, unknown> = {}): RiffProject {
  return normalizeProject({
    name: "Clip",
    bpm: 120,
    beatsPerBar: 4,
    bars: 1,
    master: { volume: 1, space: 0 },
    tracks: [
      {
        id: "aud",
        name: "Audio",
        kind: "audio",
        volume: 1,
        pan: 0,
        notes: [],
        clips,
        ...track,
      },
    ],
  });
}

describe("types & note helpers", () => {
  test("parsePitch accepts note names, accidentals, octaves and MIDI numbers", () => {
    expect(parsePitch("C4")).toBe(60);
    expect(parsePitch("c4")).toBe(60);
    expect(parsePitch("F#3")).toBe(54);
    expect(parsePitch("Bb2")).toBe(46);
    expect(parsePitch("F♯3")).toBe(54);
    expect(parsePitch("B♭2")).toBe(46);
    expect(parsePitch("Cb4")).toBe(59);
    expect(parsePitch("B#3")).toBe(60);
    expect(parsePitch("C-1")).toBe(0);
    expect(parsePitch("G9")).toBe(127);
    expect(parsePitch("60")).toBe(60);
    expect(parsePitch(60)).toBe(60);
    expect(parsePitch("  A4  ")).toBe(69);
  });

  test("parsePitch rejects out-of-range, malformed and non-integer input", () => {
    for (const bad of ["G#9", "C10", "H4", "", "C", "60.5", "128", "-1", "C 4", "do"]) {
      expect(parsePitch(bad)).toBeNull();
    }
    for (const bad of [128, -1, 60.5, NaN, Infinity]) {
      expect(parsePitch(bad)).toBeNull();
    }
  });

  test("noteName, clamp, drumLabel and songLengthBeats behave as documented", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(61)).toBe("C#4");
    expect(noteName(69)).toBe("A4");
    expect(noteName(70)).toBe("A#4");
    expect(noteName(0)).toBe("C-1");
    expect(noteName(127)).toBe("G9");

    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.5, 0, 1)).toBe(0.5);

    expect(drumLabel(36)).toBe("Kick");
    expect(drumLabel(38)).toBe("Snare");
    expect(drumLabel(42)).toBe("Closed hat");
    expect(drumLabel(49)).toBe("Crash");
    expect(drumLabel(60)).toBe("C4");
    expect(drumLabel(61)).toBe("C#4");
    expect(new Set(DRUM_VOICES.map((v) => v.pitch)).size).toBe(DRUM_VOICES.length);
    expect(TRACK_COLORS).toHaveLength(10);

    const base = emptyProject("My Song");
    expect(base).toMatchObject({
      version: PROJECT_VERSION,
      name: "My Song",
      bpm: 110,
      beatsPerBar: 4,
      bars: 8,
      key: "C minor",
      master: { volume: 0.9, space: 0.12 },
      tracks: [],
    });
    expect(songLengthBeats({ ...base, bars: 3, beatsPerBar: 3 })).toBe(9);
    expect(songLengthBeats({ ...base, bars: 0 })).toBe(1);
    expect(SAMPLE_RATE).toBe(44100);
  });
});

describe("normalizeProject", () => {
  test("fills defaults for an empty or partial project", () => {
    const p = normalizeProject({});
    expect(p).toEqual({
      version: PROJECT_VERSION,
      name: "Untitled song",
      bpm: 110,
      beatsPerBar: 4,
      bars: 8,
      master: { volume: 0.9, space: 0.12 },
      tracks: [],
    });
    expect(p.swing).toBeUndefined();
    expect(p.key).toBeUndefined();
    expect(p.notes).toBeUndefined();

    expect(normalizeProject({ tracks: "not-an-array" }).tracks).toEqual([]);
    expect(normalizeProject({ name: "  Spacey  " }).name).toBe("Spacey");
    expect(normalizeProject({ name: "   " }).name).toBe("Untitled song");
  });

  test("clamps out-of-range numbers and rounds fractional values", () => {
    const low = normalizeProject({
      bpm: 5,
      beatsPerBar: 0,
      bars: 0,
      master: { volume: -3, space: -1 },
      swing: -2,
      key: 42,
      notes: 42,
    });
    expect(low.bpm).toBe(30);
    expect(low.beatsPerBar).toBe(1);
    expect(low.bars).toBe(1);
    expect(low.master).toEqual({ volume: 0, space: 0 });
    expect(low.swing).toBe(0);
    expect(low.key).toBeUndefined();
    expect(low.notes).toBeUndefined();

    const high = normalizeProject({
      bpm: 999,
      beatsPerBar: 99,
      bars: 9999,
      master: { volume: 9, space: 9 },
      swing: 3,
      key: "D minor",
      notes: "hello",
      name: "x".repeat(200),
    });
    expect(high.bpm).toBe(300);
    expect(high.beatsPerBar).toBe(16);
    expect(high.bars).toBe(512);
    expect(high.master).toEqual({ volume: 1.5, space: 1 });
    expect(high.swing).toBe(0.5);
    expect(high.key).toBe("D minor");
    expect(high.notes).toBe("hello");
    expect(high.name).toHaveLength(120);

    // Non-finite or non-numeric values fall back to defaults; floats are snapped.
    const fallback = normalizeProject({ bpm: NaN, bars: Infinity, beatsPerBar: "4" });
    expect(fallback.bpm).toBe(110);
    expect(fallback.bars).toBe(8);
    expect(fallback.beatsPerBar).toBe(4);
    const rounded = normalizeProject({ bpm: 127.456, beatsPerBar: 3.6, bars: 2.4 });
    expect(rounded.bpm).toBe(127.46);
    expect(rounded.beatsPerBar).toBe(4);
    expect(rounded.bars).toBe(2);
  });

  test("validates instruments, sanitizes tracks/notes/clips and rejects non-objects", () => {
    expect(() => normalizeProject(null)).toThrow("Project must be a JSON object");
    expect(() => normalizeProject("song")).toThrow("Project must be a JSON object");
    expect(() =>
      normalizeProject({ tracks: [{ name: "Bad", kind: "synth", instrument: "kazoo" }] }),
    ).toThrow(/Unknown synth instrument "kazoo".*keys/);
    expect(() =>
      normalizeProject({ tracks: [{ name: "Bad", kind: "drums", instrument: "jazz" }] }),
    ).toThrow(/Unknown drums instrument "jazz"/);

    const p = normalizeProject({
      tracks: [
        {
          id: "dup",
          name: "  Alpha  ",
          kind: "bogus",
          instrument: "keys",
          volume: 5,
          pan: -9,
          mute: true,
          solo: "yes",
          notes: [
            { id: "n1", pitch: 999, start: -4, length: 0, velocity: 5 },
            { id: "n2", pitch: -3, start: 1.23456, length: 0.5, velocity: 0.12345 },
          ],
        },
        {
          id: "dup",
          name: "Drums",
          kind: "drums",
          notes: [
            { pitch: 60, start: 0, length: 0.25, velocity: 0.8 },
            { pitch: 41, start: 0, length: 0.25, velocity: 0.8 },
            { pitch: 36, start: 1, length: 0.25, velocity: 0.8 },
          ],
        },
        {
          id: "aud",
          name: "Audio",
          kind: "audio",
          instrument: "ignored-for-audio",
          clips: [
            { audio: "../evil/../x.wav", start: -1, offset: -2, length: 0, gain: 9 },
            { audio: "ok.wav", start: 1, offset: 0.5, length: 2, gain: 0.25, name: "Clip" },
          ],
        },
      ],
    });
    const [first, second, audio] = p.tracks;

    // Unknown kinds fall back to synth; ids are always present and unique.
    expect(first.kind).toBe("synth");
    expect(first.instrument).toBe("keys");
    expect(first.name).toBe("Alpha");
    expect(first.volume).toBe(1.5);
    expect(first.pan).toBe(-1);
    expect(first.mute).toBe(true);
    expect(first.solo).toBeUndefined();
    expect(first.notes[0]).toEqual({ id: "n1", pitch: 127, start: 0, length: 0.02, velocity: 1 });
    expect(first.notes[1]).toEqual({ id: "n2", pitch: 0, start: 1.235, length: 0.5, velocity: 0.123 });

    expect(second.id).not.toBe("dup");
    expect(second.id).toMatch(/^t-[0-9a-f]{8}$/);
    expect(second.instrument).toBe("studio");
    expect(second.notes.every((n) => n.id.startsWith("n-"))).toBe(true);
    // Stray drum pitches snap to the nearest kit voice: 60 -> 51 (ride), 41 -> 42 (hat).
    expect(second.notes.map((n) => n.pitch)).toEqual([51, 42, 36]);

    expect(audio.instrument).toBeUndefined();
    expect(audio.notes).toEqual([]);
    expect(audio.clips).toHaveLength(2);
    expect(audio.clips![0]).toMatchObject({ audio: "x.wav", start: 0, offset: 0, length: 0.01, gain: 2 });
    expect(audio.clips![0].id).toMatch(/^c-[0-9a-f]{8}$/);
    expect(audio.clips![1]).toMatchObject({
      audio: "ok.wav",
      start: 1,
      offset: 0.5,
      length: 2,
      gain: 0.25,
      name: "Clip",
    });
    expect(audio.clips![1].id).toMatch(/^c-[0-9a-f]{8}$/);
  });
});

describe("sample project", () => {
  test("buildSampleProject returns the demo song and a night draft with the expected shape", () => {
    const { main, draft } = buildSampleProject();

    expect(main).toMatchObject({
      name: "Midnight Circuit",
      version: PROJECT_VERSION,
      bpm: 100,
      beatsPerBar: 4,
      bars: 8,
      key: "D minor",
      swing: 0.12,
      master: { volume: 0.7, space: 0.24 },
    });
    expect(main.tracks.map((t) => [t.id, t.kind, t.instrument, t.notes.length])).toEqual([
      ["drums", "drums", "studio", 118],
      ["bass", "synth", "bass", 48],
      ["pad", "synth", "pad", 24],
      ["lead", "synth", "pluck", 40],
    ]);
    expect(
      main.tracks.every((t) =>
        t.notes.every(
          (n) =>
            Number.isInteger(n.pitch) &&
            n.pitch >= 0 &&
            n.pitch <= 127 &&
            n.start >= 0 &&
            n.start < 32 &&
            n.length > 0 &&
            n.velocity > 0 &&
            n.velocity <= 1,
        ),
      ),
    ).toBe(true);

    expect(draft.name).toBe("night");
    const night = draft.project;
    expect(night).toMatchObject({
      name: "Midnight Circuit",
      bpm: 88,
      bars: 8,
      swing: 0.2,
      master: { volume: 0.86, space: 0.38 },
    });
    expect(night.tracks.map((t) => [t.id, t.kind, t.instrument, t.notes.length])).toEqual([
      ["bass", "synth", "bass", 48],
      ["pad", "synth", "pad", 24],
      ["lead", "synth", "pluck", 40],
      ["bells", "synth", "bell", 16],
    ]);
    expect(night.tracks.some((t) => t.kind === "drums")).toBe(false);
    expect(night.tracks[1].volume).toBe(0.68);
    // The draft is independent from the main song.
    expect(main.tracks.map((t) => t.id)).not.toContain("bells");

    // Normalization is idempotent and preserves the musical content.
    const once = normalizeProject(main);
    expect(normalizeProject(once)).toEqual(once);
    expect(once.tracks.map((t) => t.notes.map((n) => [n.pitch, n.start, n.length]))).toEqual(
      main.tracks.map((t) => t.notes.map((n) => [n.pitch, n.start, n.length])),
    );
  });
});

describe("renderProject", () => {
  test("is deterministic and produces audible, finite, non-clipping audio", () => {
    const tiny = tinyProject();
    const first = renderProject(tiny);
    const second = renderProject(tiny);

    expect(first.sampleRate).toBe(SAMPLE_RATE);
    expect(first.durationSec).toBe(2); // 1 bar * 4 beats at 120 BPM
    expect(first.left.length).toBe(Math.ceil((2 + 0.65) * SAMPLE_RATE));
    expect(first.right.length).toBe(first.left.length);
    expect(first.warnings).toEqual([]);
    expect(Object.keys(first.stems)).toEqual(["a", "b"]);
    expect(maxDiff(first.left, second.left)).toBe(0);
    expect(maxDiff(first.right, second.right)).toBe(0);
    expect(first.left.every(Number.isFinite)).toBe(true);
    expect(peak(first.left)).toBeGreaterThan(0.1);
    expect(rms(first.left, 0, SAMPLE_RATE)).toBeGreaterThan(0.005);
    expect(peak(first.left)).toBeLessThanOrEqual(0.9801); // soft-clipped ceiling

    const sample = buildSampleProject();
    const full = renderProject(sample.main, { sampleRate: 22050 });
    expect(full.warnings).toEqual([]);
    expect(full.sampleRate).toBe(22050);
    expect(full.durationSec).toBeCloseTo(19.2, 5); // 8 bars * 4 beats at 100 BPM
    expect(Object.keys(full.stems)).toEqual(["drums", "bass", "pad", "lead"]);
    expect(peak(full.left)).toBeGreaterThan(0.1);
    expect(peak(full.right)).toBeGreaterThan(0.1);
    expect(peak(full.left)).toBeLessThanOrEqual(0.9801);
    expect(maxDiff(full.left, full.right)).toBeGreaterThan(0.001); // panned mix is truly stereo
  });

  test("mute and solo decide which tracks are audible", () => {
    const tiny = tinyProject();
    const [a, b] = tiny.tracks;
    const onlyA = renderProject({ ...tiny, tracks: [a] });
    const onlyB = renderProject({ ...tiny, tracks: [b] });
    expect(peak(onlyA.left)).toBeGreaterThan(0.01);
    expect(peak(onlyB.left)).toBeGreaterThan(0.01);

    const soloA = renderProject({ ...tiny, tracks: [{ ...a, solo: true }, b] });
    expect(maxDiff(soloA.left, onlyA.left)).toBe(0);
    expect(maxDiff(soloA.right, onlyA.right)).toBe(0);
    expect(soloA.stems.a.left.length).toBe(onlyA.left.length);
    expect(soloA.stems.b.left.length).toBe(0); // silenced track gets an empty stem

    const muteA = renderProject({ ...tiny, tracks: [{ ...a, mute: true }, b] });
    expect(maxDiff(muteA.left, onlyB.left)).toBe(0);
    expect(muteA.stems.a.left.length).toBe(0);
    expect(muteA.stems.b.left.length).toBe(onlyB.left.length);

    // A track that is both muted and soloed stays silent; the other solo still plays.
    const mutedSolo = renderProject({
      ...tiny,
      tracks: [{ ...a, solo: true, mute: true }, { ...b, solo: true }],
    });
    expect(maxDiff(mutedSolo.left, onlyB.left)).toBe(0);
    expect(peak(mutedSolo.stems.a.left)).toBe(0);
  });

  test("empty or silent tracks get empty stems so no silent stem files are exported", () => {
    const tiny = tinyProject();
    const withEmpty: RiffProject = {
      ...tiny,
      tracks: [
        ...tiny.tracks,
        { id: "empty", name: "Empty", kind: "synth", instrument: "keys", volume: 1, pan: 0, notes: [] },
        {
          id: "missing",
          name: "Missing",
          kind: "audio",
          volume: 1,
          pan: 0,
          notes: [],
          clips: [{ id: "c1", audio: "gone.wav", start: 0, length: 1 }],
        },
      ],
    };
    const r = renderProject(withEmpty, { loadAudio: () => null });
    expect(r.warnings).toEqual(["audio/gone.wav is missing"]);
    expect(r.stems.empty.left.length).toBe(0);
    expect(r.stems.empty.right.length).toBe(0);
    expect(r.stems.missing.left.length).toBe(0);
    expect(r.stems.a.left.length).toBe(r.left.length);
    // The mix is still exactly the sum of the audible tracks.
    expect(maxDiff(r.left, renderProject(tiny, { master: false }).left)).toBeLessThan(1e-6);
  });

  test("stems sum back to the mix and master volume scales the mix only", () => {
    const tiny = tinyProject();
    const mix = renderProject(tiny, { master: false });
    const { a, b } = mix.stems;
    expect(a.left.length).toBe(mix.left.length);
    expect(b.left.length).toBe(mix.left.length);
    expect(peak(a.left)).toBeGreaterThan(0.01);
    expect(peak(b.left)).toBeGreaterThan(0.01);

    let worst = 0;
    for (let i = 0; i < mix.left.length; i++) {
      worst = Math.max(
        worst,
        Math.abs(mix.left[i] - (a.left[i] + b.left[i])),
        Math.abs(mix.right[i] - (a.right[i] + b.right[i])),
      );
    }
    expect(worst).toBeLessThan(1e-6);

    const quiet = renderProject({ ...tiny, master: { volume: 0.5, space: 0 } }, { master: false });
    expect(maxDiff(quiet.stems.a.left, a.left)).toBe(0); // stems are pre-master
    let gainError = 0;
    for (let i = 0; i < mix.left.length; i++) {
      gainError = Math.max(gainError, Math.abs(quiet.left[i] - mix.left[i] * 0.5));
    }
    expect(gainError).toBeLessThan(1e-6);
    expect(peak(quiet.left)).toBeCloseTo(peak(mix.left) * 0.5, 3);
  });

  test("mixes audio clips onto the timeline with gain, pan, offset and truncation", () => {
    const oneSecondDc = encodeWav([new Float32Array(44100).fill(0.25)], 44100, 16);
    const project = audioClipProject([
      { id: "c1", audio: "tone.wav", start: 0, length: 1, gain: 1 },
    ]);
    const base = renderProject(project, { loadAudio: (name) => (name === "tone.wav" ? oneSecondDc : null) });
    expect(base.warnings).toEqual([]);
    // 1 beat at 120 BPM = 0.5 s = 22050 samples, centered pan -> unity on both channels.
    expect(base.left[100]).toBeCloseTo(0.25, 4);
    expect(base.right[100]).toBeCloseTo(0.25, 4);
    expect(base.left[22049]).toBeCloseTo(0.25, 4);
    expect(base.left[22050]).toBe(0); // clip length truncated the file
    expect(base.left[30000]).toBe(0);
    expect(peak(base.left)).toBeCloseTo(0.25, 4);

    // gain 0.5 and a start on beat 2 (= sample 44100)
    const shifted = renderProject(
      audioClipProject([{ id: "c1", audio: "tone.wav", start: 2, length: 1, gain: 0.5 }]),
      { loadAudio: () => oneSecondDc },
    );
    expect(shifted.left[44099]).toBe(0);
    expect(shifted.left[44100]).toBeCloseTo(0.125, 4);
    expect(shifted.left[44100 + 22049]).toBeCloseTo(0.125, 4);
    expect(shifted.left[44100 + 22050]).toBe(0);

    // hard-left pan uses constant-power gains (sqrt(2) on the left, silence on the right)
    const panned = renderProject(audioClipProject([{ id: "c1", audio: "tone.wav", start: 0, length: 1 }], { pan: -1 }), {
      loadAudio: () => oneSecondDc,
    });
    expect(panned.left[100]).toBeCloseTo(0.25 * Math.SQRT2, 3);
    expect(panned.right[100]).toBe(0);

    // stereo 22.05 kHz file: downmixed to mono (0.1+0.3)/2 = 0.2, then resampled to 44.1 kHz
    const stereoLowRate = encodeWav(
      [new Float32Array(22050).fill(0.1), new Float32Array(22050).fill(0.3)],
      22050,
      16,
    );
    const resampled = renderProject(project, { loadAudio: () => stereoLowRate });
    expect(resampled.warnings).toEqual([]);
    expect(resampled.left[100]).toBeCloseTo(0.2, 3);
    expect(resampled.right[100]).toBeCloseTo(0.2, 3);
    expect(resampled.left[22049]).toBeCloseTo(0.2, 3);
    expect(resampled.left[22050]).toBe(0);

    // offset trims into the file: a half-loud, half-quiet file read from 0.5 s plays only 0.3
    const twoLevels = new Float32Array(44100);
    twoLevels.fill(0.1, 0, 22050);
    twoLevels.fill(0.3, 22050);
    const twoLevelWav = encodeWav([twoLevels], 44100, 16);
    const trimmed = renderProject(
      audioClipProject([{ id: "c1", audio: "tone.wav", start: 0, offset: 0.5, length: 0.5 }]),
      { loadAudio: () => twoLevelWav },
    );
    // 0.5 beats = 0.25 s = 11025 samples
    expect(trimmed.left[0]).toBeCloseTo(0.3, 3);
    expect(trimmed.left[11024]).toBeCloseTo(0.3, 3);
    expect(trimmed.left[11025]).toBe(0);
  });

  test("warns about missing or corrupt clip audio and renders silence for it", () => {
    const project = audioClipProject([{ id: "c1", audio: "tone.wav", start: 0, length: 1 }]);

    const missing = renderProject(project, { loadAudio: () => null });
    expect(missing.warnings).toEqual(["audio/tone.wav is missing"]);
    expect(peak(missing.left)).toBe(0);

    const corrupt = renderProject(project, { loadAudio: () => new Uint8Array(64) });
    expect(corrupt.warnings).toHaveLength(1);
    expect(corrupt.warnings[0]).toContain("audio/tone.wav: Not a RIFF/WAVE file");
    expect(peak(corrupt.left)).toBe(0);

    // A clip with no audio name is skipped without a warning.
    const unnamed = renderProject(audioClipProject([{ id: "c1", audio: "", start: 0 }]), {
      loadAudio: () => null,
    });
    expect(unnamed.warnings).toEqual([]);
    expect(peak(unnamed.left)).toBe(0);
  });

  test("master space adds a stereo echo tail, while master:false keeps the mix dry", () => {
    const dryProject = normalizeProject({
      name: "Dry",
      bpm: 120,
      bars: 1,
      master: { volume: 1, space: 0 },
      tracks: [
        {
          id: "pluck",
          name: "Pluck",
          kind: "synth",
          instrument: "pluck",
          volume: 1,
          pan: 0.4,
          notes: [{ pitch: 64, start: 0, length: 0.25, velocity: 0.9 }],
        },
      ],
    });
    const wetProject: RiffProject = { ...dryProject, master: { volume: 1, space: 0.8 } };

    const dry = renderProject(dryProject);
    const wet = renderProject(wetProject);
    const bypassed = renderProject(wetProject, { master: false });
    const from = 44100; // the dry note (0.125 s + 0.28 s release) is long over by 1 s
    const to = 88200;

    expect(peak(dry.left)).toBeGreaterThan(0.1);
    expect(rms(dry.left, from, to)).toBe(0); // dry tail is true silence
    expect(rms(wet.left, from, to)).toBeGreaterThan(1e-3); // space leaves an audible echo tail
    expect(rms(wet.right, from, to)).toBeGreaterThan(1e-3);
    expect(maxDiff(wet.left, dry.left)).toBeGreaterThan(0.001);
    // The panned dry signal means the ping-pong echo tail differs between channels.
    expect(maxDiff(wet.left.subarray(from, to), wet.right.subarray(from, to))).toBeGreaterThan(1e-4);
    expect(maxDiff(bypassed.left, dry.left)).toBe(0);
    // Before the first echo arrives (0.75 beat = 0.375 s), the dry transient is untouched.
    expect(wet.left[1000]).toBe(dry.left[1000]);
  });
});

function midiFixture(): RiffProject {
  return normalizeProject({
    name: "Midi Test",
    bpm: 120,
    bars: 1,
    tracks: [
      {
        id: "s1",
        name: "Keys",
        kind: "synth",
        instrument: "keys",
        notes: [{ pitch: 60, start: 0, length: 1, velocity: 0.9 }],
      },
      {
        id: "d",
        name: "Drums",
        kind: "drums",
        notes: [{ pitch: 36, start: 0, length: 0.25, velocity: 1 }],
      },
      {
        id: "s2",
        name: "Bass",
        kind: "synth",
        instrument: "bass",
        notes: [{ pitch: 36, start: 0.5, length: 0.5, velocity: 0.5 }],
      },
      { id: "empty", name: "Empty", kind: "synth", instrument: "keys", notes: [] },
    ],
  });
}

describe("projectToMidi", () => {
  test("writes a format-1 SMF header with tempo, time signature and channelized events", () => {
    const bytes = projectToMidi(midiFixture());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("MThd");
    expect(view.getUint32(4, false)).toBe(6); // header length
    expect(view.getUint16(8, false)).toBe(1); // format 1
    expect(view.getUint16(10, false)).toBe(4); // conductor + Keys + Drums + Bass (Empty skipped)
    expect(view.getUint16(12, false)).toBe(480); // ticks per quarter note

    // Conductor track: name, tempo (120 BPM = 500000 us/beat), 4/4 time signature, end of track.
    expect(containsBytes(bytes, [...new TextEncoder().encode("Midi Test")])).toBe(true);
    expect(containsBytes(bytes, [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20])).toBe(true);
    expect(containsBytes(bytes, [0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08])).toBe(true);

    // Keys -> melodic channel 0: note-on C4 velocity round(0.9*127)=114, then note-off.
    expect(containsBytes(bytes, [0x90, 0x3c, 114])).toBe(true);
    expect(containsBytes(bytes, [0x80, 0x3c, 0x00])).toBe(true);
    // Drums -> channel 9, even though they sit between two melodic tracks.
    expect(containsBytes(bytes, [0x99, 0x24, 127])).toBe(true);
    expect(containsBytes(bytes, [0x89, 0x24, 0x00])).toBe(true);
    // Bass -> next melodic channel (1), velocity round(0.5*127)=64.
    expect(containsBytes(bytes, [0x91, 0x24, 64])).toBe(true);
    expect(containsBytes(bytes, [0x81, 0x24, 0x00])).toBe(true);
    // Track names are embedded; tracks without notes are not.
    expect(containsBytes(bytes, [...new TextEncoder().encode("Keys")])).toBe(true);
    expect(containsBytes(bytes, [...new TextEncoder().encode("Drums")])).toBe(true);
    expect(containsBytes(bytes, [...new TextEncoder().encode("Bass")])).toBe(true);
    expect(containsBytes(bytes, [...new TextEncoder().encode("Empty")])).toBe(false);

    // An empty project still yields a valid header with just the conductor track.
    const bare = projectToMidi(normalizeProject({ name: "Bare", tracks: [] }));
    const bareView = new DataView(bare.buffer, bare.byteOffset, bare.byteLength);
    expect(String.fromCharCode(...bare.subarray(0, 4))).toBe("MThd");
    expect(bareView.getUint16(8, false)).toBe(1);
    expect(bareView.getUint16(10, false)).toBe(1);
  });

  test("every track, including the conductor, is wrapped in a well-formed MTrk chunk", () => {
    const bytes = projectToMidi(midiFixture());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const declaredTracks = view.getUint16(10, false);

    // The first track chunk right after the 14-byte header must be a conductor MTrk.
    expect(String.fromCharCode(...bytes.subarray(14, 18))).toBe("MTrk");

    // Walk the chunks the way a MIDI reader does.
    const chunks: { pos: number; tag: string; len: number }[] = [];
    let pos = 14;
    while (pos + 8 <= bytes.length) {
      const tag = String.fromCharCode(...bytes.subarray(pos, pos + 4));
      const len = view.getUint32(pos + 4, false);
      chunks.push({ pos, tag, len });
      pos += 8 + len;
    }
    expect(chunks.map((c) => c.tag)).toEqual(Array(declaredTracks).fill("MTrk"));
    expect(chunks).toHaveLength(declaredTracks);
    expect(pos).toBe(bytes.length);
    // One MTrk chunk per declared track (conductor + each non-empty track).
    expect(countBytes(bytes, [0x4d, 0x54, 0x72, 0x6b])).toBe(declaredTracks);
  });
});
