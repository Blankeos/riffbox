import { describe, expect, test } from "bun:test";
import { detectPitch, notesFromAudio } from "../src/core/pitch.ts";
import { decodeWav, encodeWav, toMono } from "../src/core/wav.ts";
import { concatFloat, melodyWav, sine } from "./helpers.ts";

const SR = 44100;

function sorted(values: number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

describe("pitch detection", () => {
  test("detectPitch estimates sine frequencies accurately (A4 then C5)", () => {
    const a4 = detectPitch(sine(440, 0.5, SR, 0.5), SR);
    const voicedA4 = a4.filter((f) => f.midi !== null);
    expect(voicedA4.length).toBeGreaterThan(30);
    expect(a4.every((f) => f.rms > 0 && f.confidence >= 0)).toBe(true);
    const freqsA4 = sorted(voicedA4.map((f) => f.frequency!));
    const medianA4 = freqsA4[Math.floor(freqsA4.length / 2)];
    expect(medianA4).toBeGreaterThan(435);
    expect(medianA4).toBeLessThan(445);
    const midsA4 = sorted(voicedA4.map((f) => f.midi!));
    expect(midsA4[Math.floor(midsA4.length / 2)]).toBeCloseTo(69, 1);

    const c5 = detectPitch(sine(523.2511306, 0.5, SR, 0.5), SR);
    const voicedC5 = c5.filter((f) => f.midi !== null);
    expect(voicedC5.length).toBeGreaterThan(30);
    const freqsC5 = sorted(voicedC5.map((f) => f.frequency!));
    const medianC5 = freqsC5[Math.floor(freqsC5.length / 2)];
    expect(medianC5).toBeGreaterThan(515);
    expect(medianC5).toBeLessThan(532);
    const midsC5 = sorted(voicedC5.map((f) => f.midi!));
    expect(midsC5[Math.floor(midsC5.length / 2)]).toBeCloseTo(72, 1);

    // Pitches are tracked over time: frames are ~10 ms apart and increasing.
    expect(a4[1].timeSec).toBeGreaterThan(0);
    expect(a4[1].timeSec).toBeLessThan(0.02);
  });

  test("notesFromAudio turns a two-note sine melody into quantized notes", () => {
    // 0.5 s A4 + 0.5 s C5 at 120 BPM (one beat = 0.5 s) -> one beat each on beats 0 and 1.
    const melody = concatFloat([sine(440, 0.5, SR), sine(523.2511306, 0.5, SR)]);
    const { notes, frames } = notesFromAudio(melody, SR, { bpm: 120, quantize: 0.25 });

    expect(notes).toHaveLength(2);
    expect(notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [69, 0, 1],
      [72, 1, 1],
    ]);
    expect(notes.every((n) => n.id.startsWith("n-"))).toBe(true);
    expect(notes.every((n) => n.velocity > 0.28 && n.velocity <= 1)).toBe(true);
    expect(notes[0].id).not.toBe(notes[1].id);
    expect(frames.length).toBeGreaterThan(50);
    expect(frames.some((f) => f.midi !== null)).toBe(true);
  });

  test("the WAV decode path (decodeWav -> toMono -> notesFromAudio) recovers the melody", () => {
    const wav = decodeWav(melodyWav());
    expect(wav.sampleRate).toBe(44100);
    expect(wav.channels).toHaveLength(1);

    const mono = toMono(wav, 44100);
    expect(mono.length).toBe(44100);
    const { notes } = notesFromAudio(mono, 44100, { bpm: 120, quantize: 0.25 });
    expect(notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [69, 0, 1],
      [72, 1, 1],
    ]);

    // Same recording encoded at 22.05 kHz is resampled on decode and still detected.
    const lowMono = concatFloat([sine(440, 0.5, 22050), sine(523.2511306, 0.5, 22050)]);
    const lowRate = decodeWav(encodeWav([lowMono], 22050, 16));
    expect(lowRate.sampleRate).toBe(22050);
    const resampled = toMono(lowRate, 44100);
    expect(resampled.length).toBe(44100); // 1 second at 44.1 kHz
    const lowNotes = notesFromAudio(resampled, 44100, { bpm: 120, quantize: 0.25 }).notes;
    expect(lowNotes.map((n) => n.pitch)).toEqual([69, 72]);
    expect(lowNotes.map((n) => n.start)).toEqual([0, 1]);
  });

  test("silence and buffers shorter than the analysis window yield no notes", () => {
    const { notes, frames } = notesFromAudio(new Float32Array(SR), SR, { bpm: 120, quantize: 0.25 });
    expect(notes).toEqual([]);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((f) => f.midi === null && f.frequency === null && f.confidence === 0)).toBe(true);
    expect(frames.every((f) => f.rms === 0)).toBe(true);

    expect(detectPitch(new Float32Array(SR), SR).every((f) => f.midi === null)).toBe(true);

    const tiny = notesFromAudio(new Float32Array(100), SR, { bpm: 120, quantize: 0.25 });
    expect(tiny.frames).toEqual([]);
    expect(tiny.notes).toEqual([]);

    // A steady tone is one sustained note, not a stream of fragments.
    const held = notesFromAudio(sine(440, 1, SR), SR, { bpm: 120, quantize: 0.25 });
    expect(held.notes).toHaveLength(1);
    expect(held.notes[0].pitch).toBe(69);
    expect(held.notes[0].start).toBe(0);
    expect(held.notes[0].length).toBe(2); // one second at 120 BPM = two beats
  });
});
