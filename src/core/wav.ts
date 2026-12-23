/** Minimal WAV codec (PCM 8/16/24/32-bit + 32-bit float) with no dependencies. */

export interface DecodedWav {
  sampleRate: number;
  /** One Float32Array per channel. */
  channels: Float32Array[];
}

export function decodeWav(bytes: Uint8Array): DecodedWav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number) =>
    String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
  if (bytes.byteLength < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") {
    throw new Error("Not a RIFF/WAVE file");
  }
  let pos = 12;
  let fmt: {
    audioFormat: number;
    channels: number;
    sampleRate: number;
    bitsPerSample: number;
    blockAlign: number;
  } | null = null;
  let dataStart = -1;
  let dataLen = 0;
  while (pos + 8 <= bytes.byteLength) {
    const id = tag(pos);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === "fmt ") {
      let audioFormat = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const sampleRate = view.getUint32(body + 4, true);
      const blockAlign = view.getUint16(body + 12, true);
      const bitsPerSample = view.getUint16(body + 14, true);
      if (audioFormat === 0xfffe && size >= 26) {
        // WAVE_FORMAT_EXTENSIBLE: subformat GUID starts at byte 24, first 2 bytes hold the format.
        audioFormat = view.getUint16(body + 24, true);
      }
      fmt = { audioFormat, channels, sampleRate, bitsPerSample, blockAlign };
    } else if (id === "data") {
      dataStart = body;
      dataLen = Math.min(size, bytes.byteLength - body);
      break;
    }
    pos = body + size + (size % 2);
  }
  if (!fmt) throw new Error("WAV is missing its fmt chunk");
  if (dataStart < 0) throw new Error("WAV is missing its data chunk");
  const { audioFormat, channels, sampleRate, bitsPerSample } = fmt;
  const bytesPerSample = bitsPerSample / 8;
  if (channels < 1 || sampleRate < 1) throw new Error("WAV has no channels or no sample rate");
  if (bytesPerSample < 1 || bytesPerSample !== Math.floor(bytesPerSample)) {
    throw new Error(`Unsupported bit depth: ${bitsPerSample}`);
  }
  const frames = Math.floor(dataLen / (bytesPerSample * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  const read = (off: number): number => {
    if (audioFormat === 3) {
      if (bitsPerSample === 32) return view.getFloat32(off, true);
      if (bitsPerSample === 64) return view.getFloat64(off, true);
      throw new Error(`Unsupported float WAV depth: ${bitsPerSample}`);
    }
    if (audioFormat !== 1) throw new Error(`Unsupported WAV format: ${audioFormat}`);
    if (bitsPerSample === 8) return (bytes[off] - 128) / 128;
    if (bitsPerSample === 16) return view.getInt16(off, true) / 32768;
    if (bitsPerSample === 24) {
      const v = bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16);
      const signed = v & 0x800000 ? v | 0xff000000 : v;
      return signed / 8388608;
    }
    if (bitsPerSample === 32) return view.getInt32(off, true) / 2147483648;
    throw new Error(`Unsupported PCM depth: ${bitsPerSample}`);
  };
  let off = dataStart;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++) {
      out[c][f] = read(off);
      off += bytesPerSample;
    }
  }
  return { sampleRate, channels: out };
}

export function encodeWav(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: 16 | 24 = 16,
): Uint8Array<ArrayBuffer> {
  const numChannels = channels.length;
  if (numChannels === 0) throw new Error("encodeWav needs at least one channel");
  const frames = channels[0].length;
  const bytesPerSample = bitDepth / 8;
  const dataLen = frames * numChannels * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const writeTag = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };
  writeTag(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeTag(8, "WAVE");
  writeTag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  writeTag(36, "data");
  view.setUint32(40, dataLen, true);
  let off = 44;
  const limit = (v: number) => (v > 1 ? 1 : v < -1 ? -1 : v);
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < numChannels; c++) {
      const v = limit(channels[c][f] ?? 0);
      if (bitDepth === 16) {
        view.setInt16(off, Math.round(v * 32767), true);
        off += 2;
      } else {
        const s = Math.round(v * 8388607) & 0xffffff;
        bytes[off] = s & 0xff;
        bytes[off + 1] = (s >> 8) & 0xff;
        bytes[off + 2] = (s >> 16) & 0xff;
        off += 3;
      }
    }
  }
  return bytes;
}

/** Linear-interpolation resample of one channel. */
export function resampleMono(source: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return source;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(source.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const frac = x - i0;
    const a = source[i0] ?? 0;
    const b = source[i0 + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Downmix decoded audio to mono at the target rate. */
export function toMono(wav: DecodedWav, targetRate: number): Float32Array {
  const len = wav.channels[0]?.length ?? 0;
  const mixed = new Float32Array(len);
  for (const ch of wav.channels) {
    for (let i = 0; i < len; i++) mixed[i] += ch[i] / wav.channels.length;
  }
  return resampleMono(mixed, wav.sampleRate, targetRate);
}
