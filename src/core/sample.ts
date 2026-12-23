import { emptyProject, PROJECT_VERSION, type Note, type RiffProject, type Track } from "./types.ts";

function note(pitch: number, start: number, length: number, velocity = 0.82, tag = "n"): Note {
  return { id: `${tag}-${pitch}-${start}`, pitch, start, length, velocity };
}

function kick(start: number, velocity = 0.95, tag = "k"): Note {
  return note(36, start, 0.25, velocity, tag);
}
function snare(start: number, velocity = 0.78, tag = "s"): Note {
  return note(38, start, 0.25, velocity, tag);
}
function hat(start: number, velocity = 0.42, tag = "h"): Note {
  return note(42, start, 0.25, velocity, tag);
}
function openHat(start: number, velocity = 0.5, tag = "oh"): Note {
  return note(46, start, 0.25, velocity, tag);
}

/** An 8-bar demo song used by `riffbox init` and tests. */
export function buildSampleProject(): { main: RiffProject; draft: { name: string; project: RiffProject } } {
  const bpm = 100;
  const bars = 8;
  const chords: { root: number; triad: number[] }[] = [
    { root: 38, triad: [62, 65, 69] }, // Dm
    { root: 34, triad: [58, 62, 65] }, // Bb
    { root: 41, triad: [57, 60, 65] }, // F
    { root: 36, triad: [55, 60, 64] }, // C
  ];

  const drums: Note[] = [];
  const bass: Note[] = [];
  const pad: Note[] = [];
  const lead: Note[] = [];

  for (let bar = 0; bar < bars; bar++) {
    const base = bar * 4;
    const chord = chords[bar % 4];
    // Drums: a relaxed head-nod groove with a pickup in the second half.
    drums.push(kick(base), kick(base + 1.5, 0.8), kick(base + 2.75, 0.88));
    if (bar % 2 === 1) drums.push(kick(base + 3.5, 0.65));
    drums.push(snare(base + 1), snare(base + 3));
    if (bar % 4 === 3) drums.push(snare(base + 3.75, 0.55));
    if (bar % 4 === 1 || bar % 4 === 3) drums.push(note(39, base + 3, 0.25, 0.45, "clap"));
    if (bar % 4 === 0) drums.push(note(49, base, 0.25, 0.55, "crash"));
    for (let step = 0; step < 8; step++) {
      const beat = base + step * 0.5;
      if (step === 7 && bar % 2 === 0) {
        drums.push(openHat(beat, 0.46));
      } else {
        drums.push(hat(beat, step % 2 === 0 ? 0.5 : 0.32));
      }
    }
    if (bar % 4 === 3) drums.push(note(37, base + 2.25, 0.25, 0.5, "rim"));

    // Bass: root with an octave pop and fifth lift.
    const r = chord.root;
    bass.push(
      note(r, base, 0.42, 0.9, "b"),
      note(r, base + 0.75, 0.32, 0.72, "b"),
      note(r, base + 1.5, 0.42, 0.82, "b"),
      note(r + 12, base + 2, 0.35, 0.78, "b"),
      note(r, base + 2.75, 0.32, 0.74, "b"),
      note(r + 7, base + 3.25, 0.55, 0.7, "b"),
    );

    // Pad: one warm chord per bar.
    chord.triad.forEach((pitch, idx) => {
      pad.push(note(pitch, base + 0.02 * idx, 3.85, 0.55 + idx * 0.04, "p"));
    });

    // Plucked lead: a simple call-and-response motif.
    const motifByBar: [number, number, number][][] = [
      [[69, 0, 0.9], [65, 1.25, 0.5], [64, 2, 0.6], [62, 2.75, 0.7], [65, 3.5, 0.4]],
      [[67, 0, 0.8], [65, 1, 0.5], [62, 1.75, 0.8], [64, 2.75, 0.5], [65, 3.25, 0.6]],
      [[69, 0, 0.7], [72, 0.75, 0.5], [69, 1.5, 0.6], [65, 2.25, 0.8], [64, 3.25, 0.5]],
      [[67, 0, 0.6], [64, 0.75, 0.5], [65, 1.5, 0.6], [62, 2.25, 0.7], [64, 3, 0.75]],
    ];
    for (const [pitch, start, length] of motifByBar[bar % 4]) {
      lead.push(note(pitch, base + start, length, 0.78, "l"));
    }
  }

  const tracks: Track[] = [
    {
      id: "drums",
      name: "Drums",
      kind: "drums",
      instrument: "studio",
      color: "#EFD873",
      volume: 0.68,
      pan: 0,
      notes: drums,
    },
    {
      id: "bass",
      name: "Bass",
      kind: "synth",
      instrument: "bass",
      color: "#79DDB1",
      volume: 0.42,
      pan: 0,
      notes: bass,
    },
    {
      id: "pad",
      name: "Pad",
      kind: "synth",
      instrument: "pad",
      color: "#B6A4F7",
      volume: 0.82,
      pan: -0.12,
      notes: pad,
    },
    {
      id: "lead",
      name: "Pluck lead",
      kind: "synth",
      instrument: "pluck",
      color: "#82C9F2",
      volume: 1.0,
      pan: 0.16,
      notes: lead,
    },
  ];

  const main: RiffProject = {
    ...emptyProject("Midnight Circuit"),
    version: PROJECT_VERSION,
    bpm,
    beatsPerBar: 4,
    bars,
    key: "D minor",
    swing: 0.12,
    master: { volume: 0.7, space: 0.24 },
    tracks,
    notes: "Demo song. Compare it with the night draft on the drafts board.",
  };

  // A softer alternate draft: no drums, slower, pad-forward, bell countermelody.
  const nightTracks: Track[] = tracks
    .filter((t) => t.kind !== "drums")
    .map((t) => ({ ...t, notes: t.notes.map((n) => ({ ...n })) }));
  const bellNotes: Note[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const base = bar * 4;
    const chord = chords[bar % 4];
    bellNotes.push(
      note(chord.triad[2] + 12, base, 1.5, 0.45, "bell"),
      note(chord.triad[1] + 12, base + 2.5, 1.2, 0.38, "bell"),
    );
  }
  nightTracks.push({
    id: "bells",
    name: "Bell glints",
    kind: "synth",
    instrument: "bell",
    color: "#F29BB8",
    volume: 0.55,
    pan: 0.22,
    notes: bellNotes,
  });
  nightTracks[1] = { ...nightTracks[1], volume: 0.68 }; // pad
  const draftProject: RiffProject = {
    ...main,
    name: "Midnight Circuit",
    bpm: 88,
    swing: 0.2,
    master: { volume: 0.86, space: 0.38 },
    tracks: nightTracks,
    notes: "Night draft: slower, no drums, bell glints on top.",
  };

  return { main, draft: { name: "night", project: draftProject } };
}
