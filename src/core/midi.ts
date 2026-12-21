import type { RiffProject } from "./types.ts";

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
  return [...s].map((ch) => ch.charCodeAt(0) & 0x7f);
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
    const program = isDrum ? 0 : track.kind === "synth" && track.instrument === "bass" ? 38 : 0;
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
