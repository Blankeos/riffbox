import { newId, type Note, type RiffProject, type Track } from "./types.ts";

function vlq(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const out = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return out;
}

function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function u16(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

function str(s: string): number[] {
  return [...new TextEncoder().encode(s)];
}

function meta(type: number, data: number[]): number[] {
  return [0xff, type, ...vlq(data.length), ...data];
}

interface TimedEvent {
  tick: number;
  order: number;
  bytes: number[];
}

/** Build a Standard MIDI File (format 1, 480 ticks per beat). */
export function projectToMidi(project: RiffProject, beatsPerBar = project.beatsPerBar || 4): Uint8Array {
  const ppq = 480;
  const tracks: number[][] = [];

  // Tempo + time signature track.
  const tempo = Math.round(60_000_000 / project.bpm);
  const conductor: number[] = [];
  conductor.push(...vlq(0), ...meta(0x03, str(project.name)));
  conductor.push(...vlq(0), ...meta(0x51, [(tempo >>> 16) & 0xff, (tempo >>> 8) & 0xff, tempo & 0xff]));
  conductor.push(...vlq(0), ...meta(0x58, [beatsPerBar, 2, 24, 8]));
  conductor.push(...vlq(0), ...meta(0x2f, []));
  tracks.push([0x4d, 0x54, 0x72, 0x6b, ...u32(conductor.length), ...conductor]);

  let melodicChannel = 0;
  for (const track of project.tracks) {
    if (track.kind === "audio") continue;
    if (!track.notes || track.notes.length === 0) continue;
    const isDrum = track.kind === "drums";
    let channel = isDrum ? 9 : melodicChannel;
    if (!isDrum) {
      melodicChannel++;
      if (melodicChannel === 9) melodicChannel = 10;
    }
    const events: TimedEvent[] = [];
    let order = 0;
    for (const note of track.notes) {
      const startTick = Math.max(0, Math.round(note.start * ppq));
      const endTick = Math.max(startTick + 1, Math.round((note.start + note.length) * ppq));
      const vel = Math.max(1, Math.min(127, Math.round(note.velocity * 127)));
      const pitch = Math.max(0, Math.min(127, Math.round(note.pitch)));
      events.push({ tick: endTick, order: order++, bytes: [0x80 | channel, pitch, 0] });
      events.push({ tick: startTick, order: order++, bytes: [0x90 | channel, pitch, vel] });
    }
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const body: number[] = [];
    body.push(...vlq(0), ...meta(0x03, str(track.name)));
    const programs: Record<string, number> = {
      keys: 0,
      bell: 14,
      bass: 38,
      pluck: 45,
      strings: 48,
      lead: 81,
      pad: 89,
    };
    const program = isDrum ? 0 : (programs[track.instrument ?? "keys"] ?? 0);
    body.push(...vlq(0), 0xc0 | channel, program);
    let prevTick = 0;
    for (const ev of events) {
      body.push(...vlq(ev.tick - prevTick), ...ev.bytes);
      prevTick = ev.tick;
    }
    body.push(...vlq(0), ...meta(0x2f, []));
    const chunk = [0x4d, 0x54, 0x72, 0x6b, ...u32(body.length), ...body];
    tracks.push(chunk);
  }

  const header = [
    0x4d, 0x54, 0x68, 0x64,
    ...u32(6),
    ...u16(1),
    ...u16(tracks.length),
    ...u16(ppq),
  ];
  const total = [...header, ...tracks.flat()];
  return Uint8Array.from(total);
}

export interface MidiImport {
  /** First tempo found in the file (microseconds per quarter converted to BPM), if any. */
  bpm: number | null;
  tracks: Track[];
}

function readU32(bytes: Uint8Array, pos: number): number {
  return ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0;
}

function readU16(bytes: Uint8Array, pos: number): number {
  return (bytes[pos] << 8) | bytes[pos + 1];
}

function readVlq(bytes: Uint8Array, start: number): { value: number; next: number } {
  let value = 0;
  let pos = start;
  for (let i = 0; i < 4; i++) {
    if (pos >= bytes.length) break;
    const b = bytes[pos++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return { value, next: pos };
}

function instrumentForProgram(program: number): string {
  if (program >= 32 && program <= 39) return "bass";
  if (program >= 80 && program <= 87) return "lead";
  if (program >= 88 && program <= 95) return "pad";
  if (program >= 8 && program <= 15) return "bell";
  if (program >= 40 && program <= 47) return "pluck";
  if (program >= 48 && program <= 55) return "strings";
  return "keys";
}

/**
 * Parse a Standard MIDI File (format 0/1) into riffbox tracks.
 * Tempo from the first tempo meta event sets `bpm`; drum channel 10 stays drums.
 */
export function midiToTracks(input: Uint8Array): MidiImport {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input as ArrayBuffer);
  const tag = (p: number) => String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
  if (bytes.length < 14 || tag(0) !== "MThd") throw new Error("Not a Standard MIDI File");
  const headerLen = readU32(bytes, 4);
  const ntrks = readU16(bytes, 10);
  const division = readU16(bytes, 12);
  if ((division & 0x8000) !== 0) throw new Error("SMPTE MIDI timing is not supported");
  const ppq = division || 480;
  let pos = 8 + headerLen;
  let bpm: number | null = null;
  const outTracks: Track[] = [];
  let colorIndex = 0;

  for (let t = 0; t < ntrks && pos + 8 <= bytes.length; t++) {
    if (tag(pos) !== "MTrk") break;
    const len = readU32(bytes, pos + 4);
    const end = Math.min(bytes.length, pos + 8 + len);
    let p = pos + 8;
    let tick = 0;
    let running = 0;
    let name = "";
    const programs = new Map<number, number>();
    const notesByChannel = new Map<number, Note[]>();
    const active = new Map<string, { start: number; pitch: number; vel: number }>();
    let tempo = 0;

    const consume = (n: number) => {
      p += n;
    };

    while (p < end) {
      const delta = readVlq(bytes, p);
      tick += delta.value;
      p = delta.next;
      if (p >= end) break;
      let status = bytes[p];
      if (status < 0x80) {
        status = running;
      } else {
        p++;
        if (status < 0xf0) running = status;
      }
      if (status === 0xff) {
        if (p >= end) break;
        const type = bytes[p++];
        const v = readVlq(bytes, p);
        const dataStart = v.next;
        if (type === 0x03 && !name) {
          name = new TextDecoder().decode(bytes.subarray(dataStart, dataStart + v.value));
        } else if (type === 0x51 && v.value === 3) {
          const us = (bytes[dataStart] << 16) | (bytes[dataStart + 1] << 8) | bytes[dataStart + 2];
          if (!tempo && us > 0) tempo = us;
        }
        p = dataStart + v.value;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const v = readVlq(bytes, p);
        p = v.next + v.value;
        continue;
      }
      if (status < 0x80) break;
      const kind = status & 0xf0;
      const ch = status & 0x0f;
      if (kind === 0xc0 || kind === 0xd0) {
        if (p >= end) break;
        if (kind === 0xc0) programs.set(ch, bytes[p]);
        p += 1;
        continue;
      }
      if (p + 1 >= end) break;
      const a = bytes[p];
      const b = bytes[p + 1];
      p += 2;
      if (kind === 0x90 && b > 0) {
        active.set(`${ch}:${a}`, { start: tick, pitch: a, vel: b });
      } else if (kind === 0x80 || (kind === 0x90 && b === 0)) {
        const key = `${ch}:${a}`;
        const held = active.get(key);
        if (held) {
          active.delete(key);
          const list = notesByChannel.get(ch) ?? [];
          list.push({
            id: newId("n"),
            pitch: held.pitch,
            start: Math.round((held.start / ppq) * 1000) / 1000,
            length: Math.max(0.02, Math.round(((tick - held.start) / ppq) * 1000) / 1000),
            velocity: Math.round(Math.max(0.05, Math.min(1, held.vel / 127)) * 1000) / 1000,
          });
          notesByChannel.set(ch, list);
        }
      }
      // Ignore aftertouch, pitch bend, control change, program already handled.
    }

    if (tempo && bpm === null) bpm = Math.round((60_000_000 / tempo) * 100) / 100;
    const channels = [...notesByChannel.keys()].sort((a, b) => a - b);
    const multiChannel = channels.length > 1;
    for (const ch of channels) {
      const notes = notesByChannel.get(ch)!;
      if (notes.length === 0) continue;
      notes.sort((x, y) => x.start - y.start);
      const isDrums = ch === 9;
      const baseName = (name || (isDrums ? "Drums" : `Track ${outTracks.length + 1}`)).trim().slice(0, 60);
      const cleanName = multiChannel ? `${baseName} (ch ${ch + 1})`.slice(0, 60) : baseName;
      outTracks.push({
        id: newId("t"),
        name: cleanName,
        kind: isDrums ? "drums" : "synth",
        instrument: isDrums ? "studio" : instrumentForProgram(programs.get(ch) ?? 0),
        color: ["#EFD873", "#79DDB1", "#82C9F2", "#F29BB8", "#B6A4F7", "#F5AE7D"][colorIndex++ % 6],
        volume: 1,
        pan: 0,
        notes,
      });
    }
    pos = end;
  }
  return { bpm, tracks: outTracks };
}
