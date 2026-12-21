import { describe, expect, test } from "bun:test";
import { decodeWav, encodeWav, resampleMono, toMono } from "../src/core/wav.ts";

function ascii(bytes: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + len));
}

function maxError(a: Float32Array, b: Float32Array): number {
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
}

/** Build a RIFF/WAVE container from raw chunks (used to craft malformed files). */
function riffFile(chunks: { id: string; body: Uint8Array }[]): Uint8Array {
  const size = 4 + chunks.reduce((s, c) => s + 8 + c.body.length + (c.body.length % 2), 0);
  const out = new Uint8Array(8 + size);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, size, true);
  out.set(new TextEncoder().encode("WAVE"), 8);
  let pos = 12;
  for (const chunk of chunks) {
    out.set(new TextEncoder().encode(chunk.id), pos);
    view.setUint32(pos + 4, chunk.body.length, true);
    out.set(chunk.body, pos + 8);
    pos += 8 + chunk.body.length + (chunk.body.length % 2);
  }
  return out;
}

function fmtChunk(format: number, channels: number, sampleRate: number, bits: number): Uint8Array {
  const body = new Uint8Array(16);
  const view = new DataView(body.buffer);
  const blockAlign = (channels * bits) / 8;
  view.setUint16(0, format, true);
  view.setUint16(2, channels, true);
  view.setUint32(4, sampleRate, true);
  view.setUint32(8, sampleRate * blockAlign, true);
  view.setUint16(12, blockAlign, true);
  view.setUint16(14, bits, true);
  return body;
}

describe("wav codec", () => {
  test("16-bit stereo PCM round-trips through encodeWav/decodeWav", () => {
    const left = new Float32Array([0, 0.5, -0.5, 0.25, -0.25, 0.999, -0.999, 1, -1]);
    const right = new Float32Array([0.1, -0.2, 0.3, -0.4, 0.5, -0.6, 0.7, -0.8, 0.9]);
    const bytes = encodeWav([left, right], 44100, 16);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    expect(ascii(bytes, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(bytes.byteLength - 8);
    expect(ascii(bytes, 8, 4)).toBe("WAVE");
    expect(ascii(bytes, 12, 4)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(2); // stereo
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint32(28, true)).toBe(44100 * 2 * 2); // byte rate
    expect(view.getUint16(32, true)).toBe(4); // block align
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(ascii(bytes, 36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(9 * 2 * 2);
    expect(bytes.byteLength).toBe(44 + 9 * 2 * 2);

    const decoded = decodeWav(bytes);
    expect(decoded.sampleRate).toBe(44100);
    expect(decoded.channels).toHaveLength(2);
    expect(decoded.channels[0]).toHaveLength(9);
    expect(decoded.channels[1]).toHaveLength(9);
    // 16-bit quantization error: half a step plus the /32768 scaling (worst case < 5e-5).
    expect(maxError(decoded.channels[0], left)).toBeLessThan(5e-5);
    expect(maxError(decoded.channels[1], right)).toBeLessThan(5e-5);

    // Samples outside [-1, 1] are clamped instead of wrapping around.
    const clipped = decodeWav(encodeWav([new Float32Array([2.5, -2.5])], 44100, 16));
    expect(clipped.channels[0][0]).toBeCloseTo(1, 4);
    expect(clipped.channels[0][1]).toBeCloseTo(-1, 4);
  });

  test("24-bit stereo PCM round-trips with higher precision", () => {
    const left = new Float32Array([0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 0.999999, -0.999999, 1, -1, 0.123456]);
    const right = new Float32Array([-0.123456, 0.333333, -0.666667, 0.1, -0.1, 0.9, -0.9, 0.001, -0.001, 0.999, -0.999, 0]);
    const bytes = encodeWav([left, right], 48000, 24);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(48000 * 2 * 3);
    expect(view.getUint16(32, true)).toBe(6);
    expect(view.getUint16(34, true)).toBe(24);
    expect(view.getUint32(40, true)).toBe(12 * 2 * 3);
    expect(bytes.byteLength).toBe(44 + 12 * 2 * 3);

    const decoded = decodeWav(bytes);
    expect(decoded.sampleRate).toBe(48000);
    expect(decoded.channels).toHaveLength(2);
    expect(decoded.channels[0]).toHaveLength(12);
    expect(decoded.channels[1]).toHaveLength(12);
    // 24-bit error is ~256x smaller than 16-bit.
    expect(maxError(decoded.channels[0], left)).toBeLessThan(1e-6);
    expect(maxError(decoded.channels[1], right)).toBeLessThan(1e-6);

    expect(() => encodeWav([], 44100)).toThrow("at least one channel");
  });

  test("decodeWav also reads 8-bit PCM and 32-bit float WAVs", () => {
    const eightBit = decodeWav(
      riffFile([
        { id: "fmt ", body: fmtChunk(1, 1, 8000, 8) },
        { id: "data", body: new Uint8Array([128, 192, 64]) },
      ]),
    );
    expect(eightBit.sampleRate).toBe(8000);
    expect(eightBit.channels[0]).toHaveLength(3);
    expect(eightBit.channels[0][0]).toBe(0);
    expect(eightBit.channels[0][1]).toBeCloseTo(0.5, 6);
    expect(eightBit.channels[0][2]).toBeCloseTo(-0.5, 6);

    const floatData = new Uint8Array(3 * 4);
    const fv = new DataView(floatData.buffer);
    fv.setFloat32(0, 0.5, true);
    fv.setFloat32(4, -0.25, true);
    fv.setFloat32(8, 1.25, true); // float audio isn't clamped on decode
    const floatWav = decodeWav(
      riffFile([
        { id: "fmt ", body: fmtChunk(3, 1, 48000, 32) },
        { id: "data", body: floatData },
      ]),
    );
    expect(floatWav.sampleRate).toBe(48000);
    expect(Array.from(floatWav.channels[0])).toEqual([0.5, -0.25, 1.25]);
  });

  test("decodeWav rejects malformed and unsupported files", () => {
    expect(() => decodeWav(new Uint8Array(0))).toThrow("Not a RIFF/WAVE file");
    expect(() => decodeWav(new TextEncoder().encode("clearly not a wav file, just some text padding to be long enough"))).toThrow(
      "Not a RIFF/WAVE file",
    );

    // Valid header, no fmt chunk (padded past 44 bytes so it is a plausible file size).
    expect(() =>
      decodeWav(riffFile([{ id: "data", body: new Uint8Array(16) }, { id: "JUNK", body: new Uint8Array(8) }])),
    ).toThrow("WAV is missing its fmt chunk");
    // Valid fmt chunk, no data chunk (padded so the file is >= 44 bytes).
    expect(() =>
      decodeWav(riffFile([{ id: "fmt ", body: fmtChunk(1, 2, 44100, 16) }, { id: "JUNK", body: new Uint8Array(8) }])),
    ).toThrow("WAV is missing its data chunk");
    // fmt chunk present, but the file is too short / truncated before data.
    expect(() => decodeWav(encodeWav([new Float32Array(8)], 44100, 16).slice(0, 40))).toThrow(
      "Not a RIFF/WAVE file",
    );

    const good = encodeWav([new Float32Array([0.1, 0.2, 0.3, 0.4])], 44100, 16);
    const patch = (offset: number, value: number, size: 16 | 32) => {
      const copy = good.slice();
      const view = new DataView(copy.buffer);
      if (size === 16) view.setUint16(offset, value, true);
      else view.setUint32(offset, value, true);
      return copy;
    };
    // Compression format 2 (ADPCM) isn't supported.
    expect(() => decodeWav(patch(20, 2, 16))).toThrow("Unsupported WAV format: 2");
    // Float format with a non-32/64-bit depth.
    expect(() => decodeWav(patch(20, 3, 16))).toThrow("Unsupported float WAV depth: 16");
    // Non-byte-aligned bit depth (12 bits = 1.5 bytes per sample).
    expect(() => decodeWav(patch(34, 12, 16))).toThrow("Unsupported bit depth: 12");
    // Byte-aligned but unsupported PCM depth (48 bits = 6 bytes per sample).
    expect(() => decodeWav(patch(34, 48, 16))).toThrow("Unsupported PCM depth: 48");

    // A data chunk that claims more bytes than the file holds still decodes whole frames.
    const truncated = good.slice(0, 44 + 5); // 5 bytes = 2 whole 16-bit frames + 1 stray byte
    const partial = decodeWav(truncated);
    expect(partial.channels[0]).toHaveLength(2);
    expect(partial.channels[0][0]).toBeCloseTo(0.1, 4);
    expect(partial.channels[0][1]).toBeCloseTo(0.2, 4);
  });

  test("resampleMono downsamples and upsamples with linear interpolation", () => {
    const ramp = new Float32Array(440);
    for (let i = 0; i < ramp.length; i++) ramp[i] = i / 440;

    // Same rate: values unchanged.
    const same = resampleMono(ramp, 44100, 44100);
    expect(Array.from(same)).toEqual(Array.from(ramp));

    // 44.1 kHz -> 22.05 kHz halves the length and picks every second sample.
    const down = resampleMono(ramp, 44100, 22050);
    expect(down.length).toBe(220);
    expect(down[0]).toBeCloseTo(0, 6);
    expect(down[100]).toBeCloseTo(200 / 440, 6);
    expect(down[219]).toBeCloseTo(438 / 440, 6);

    // 22.05 kHz -> 44.1 kHz doubles the length and fills gaps with the midpoint.
    const up = resampleMono(ramp, 22050, 44100);
    expect(up.length).toBe(880);
    expect(up[10]).toBeCloseTo(5 / 440, 6);
    expect(up[11]).toBeCloseTo(5.5 / 440, 6);
    expect(up[100]).toBeCloseTo(50 / 440, 6);
    expect(up[101]).toBeCloseTo(50.5 / 440, 6);
    // Past the end of the source the last sample is held.
    expect(up[878]).toBeCloseTo(439 / 440, 6);
    expect(up[879]).toBeCloseTo(439 / 440, 6);
  });

  test("toMono averages channels and resamples to the target rate", () => {
    const left = new Float32Array(440).fill(0.4);
    const right = new Float32Array(440).fill(0.2);

    const same = toMono({ sampleRate: 44100, channels: [left, right] }, 44100);
    expect(same.length).toBe(440);
    expect(same[0]).toBeCloseTo(0.3, 5);
    expect(same[439]).toBeCloseTo(0.3, 5);

    const monoOnly = toMono({ sampleRate: 44100, channels: [left] }, 44100);
    expect(monoOnly.length).toBe(440);
    expect(monoOnly[10]).toBeCloseTo(0.4, 6);

    const half = toMono({ sampleRate: 44100, channels: [left, right] }, 22050);
    expect(half.length).toBe(220);
    expect(half[0]).toBeCloseTo(0.3, 5);
    expect(half[219]).toBeCloseTo(0.3, 5);

    // End-to-end from encoded stereo bytes at a lower rate: 3 frames @ 22.05 kHz -> 6 @ 44.1 kHz.
    const stereo = encodeWav(
      [new Float32Array([0.25, 0.25, 0.25]), new Float32Array([0.25, 0.25, 0.25])],
      22050,
      16,
    );
    const up = toMono(decodeWav(stereo), 44100);
    expect(up.length).toBe(6);
    for (const sample of up) expect(sample).toBeCloseTo(0.25, 4);
  });
});
