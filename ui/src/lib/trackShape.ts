import { DRUM_VOICES, type Track } from "../types";

const round = (n: number) => Math.round(n * 1000) / 1000;
const DRUM_LANES = new Map(DRUM_VOICES.map((v, i) => [v.pitch, i / (DRUM_VOICES.length - 1)]));

/** A track's notes, hits or clips as one SVG path: x in beats, y from 0 to 1. */
export function trackShape(track: Track): string {
  const bar = (x: number, w: number, y: number, h: number) =>
    `M${round(x)} ${round(y)}h${round(w)}v${round(h)}h${round(-w)}z`;
  if (track.kind === "audio") {
    return (track.clips ?? []).map((c) => bar(c.start, c.length ?? 4, 0.15, 0.7)).join("");
  }
  if (track.kind === "drums") {
    return track.notes.map((n) => bar(n.start, 0.12, 0.12 + (DRUM_LANES.get(n.pitch) ?? 0) * 0.64, 0.12)).join("");
  }
  const pitches = track.notes.map((n) => n.pitch);
  const top = Math.max(...pitches);
  const span = Math.max(4, top - Math.min(...pitches));
  return track.notes.map((n) => bar(n.start, Math.max(0.06, n.length - 0.04), 0.12 + ((top - n.pitch) / span) * 0.64, 0.12)).join("");
}
