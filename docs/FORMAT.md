# riffbox project format

**Format version 1** · One song = one folder · Everything is plain files.

A riffbox song is a folder on your disk. `song.json` holds the whole arrangement as a single
JSON document; drafts, recorded audio, and renders sit in sibling folders. There is no
database, no server state, and no hidden metadata: if it isn't in these files, it doesn't exist.

Every load goes through `normalizeProject()` in [`src/core/project.ts`](../src/core/project.ts):
missing fields get defaults, out-of-range numbers are clamped, unknown fields are dropped, and
anything structurally broken (bad JSON, unknown instrument, invalid draft name) throws.
Every save writes the normalized document back as 2-space JSON with a trailing newline.

---

## 📁 Folder layout

```
my-song/
├── song.json              # the current song — what "Accept" replaces
├── drafts/
│   └── night.json         # alternate full projects, same schema (name → drafts/<name>.json)
├── audio/
│   └── hum-5d1853.wav     # source audio referenced by clips (WAV)
└── renders/               # disposable output, safe to delete or gitignore
    ├── my-song-mix.wav
    ├── my-song.mid
    └── stems/
        └── my-song-drums.wav
```

| Path | Role |
| --- | --- |
| `song.json` | The main song. Written by `riffbox init`, the studio, CLI/MCP edits without `--draft`, and `riffbox draft accept <name>`. |
| `drafts/<name>.json` | A complete alternate project, not a diff. Created from `song.json` or another draft. Saving a draft never touches `song.json`. |
| `audio/*.wav` | Source audio takes referenced by audio clips (`clip.audio` is just the filename). |
| `renders/**` | Mix WAV, per-track stem WAVs, and MIDI files. Regenerated on every render. |

- **Draft names** must match `^[a-z0-9][a-z0-9._-]{0,47}$` (case-insensitive): 1–48 letters,
  digits, dots, dashes, or underscores, starting with a letter or digit. `night.json` → name `night`.
- **Audio file names** are plain basenames. `clip.audio` has any directory part stripped on
  normalize (`../take.wav` → `take.wav`), and render only looks inside `audio/`.
- `riffbox init` creates `drafts/`, `audio/`, and `renders/` even if they stay empty.

---

## ⏱ Units and timing

- **1 beat = one quarter note.** `start` and `length` on notes and clips are in beats.
- Seconds-per-beat is `60 / bpm`. A bar is `beatsPerBar` beats. A song is
  `max(1, bars × beatsPerBar)` beats long.
- **Pitch is a MIDI note number**, C4 = 60 (A4 = 69 = 440 Hz). In the CLI and MCP tools you can
  also write note names: `C4`, `F#3`, `Bb2` (or `♯` / `♭`), or a number.
- **Swing** (`project.swing`, 0–0.5) delays off-beat 8ths — drum and synth notes whose `start`
  lands at `x.5` beats (within 0.01) — by `swing × 0.5` beats. So `swing: 0.12` pushes them
  0.06 beats late; `swing: 0.5` pushes them a full half-beat. Audio clips are not swung.
- Notes starting at or after the end of the song are not rendered. Release tails and echo
  spill into a fixed 0.65 s tail after the last bar (see [Rendering](#-rendering--determinism)).

---

## 🎼 `song.json`

All top-level fields of `RiffProject` (`src/core/types.ts`):

| Field | Type | Default if missing | Rules / notes |
| --- | --- | --- | --- |
| `version` | number | — | Always written as `1` (`PROJECT_VERSION`). Incoming values are ignored and normalized to `1`. |
| `name` | string | `"Untitled song"` | Trimmed, max 120 chars. Drives render file names (slugified). |
| `bpm` | number | `110` | Clamped 30–300, rounded to 2 decimals. |
| `beatsPerBar` | integer | `4` | Clamped 1–16. Time signature is `beatsPerBar/4`. |
| `bars` | integer | `8` | Clamped 1–512. Sets song length and loop/export length. |
| `key` | string (optional) | omitted | Max 40 chars. Informational only — the renderer never reads it. `emptyProject()` suggests `"C minor"`. |
| `swing` | number (optional) | omitted (0) | Clamped 0–0.5. See [Units and timing](#-units-and-timing). |
| `master` | object | `{ volume: 0.9, space: 0.12 }` | See [Master](#-master). If `master` is missing, both defaults apply. |
| `tracks` | array of Track | `[]` | Ordered top to bottom. Order does not affect the sound of a track. |
| `notes` | string (optional) | omitted | Freeform message for collaborators, max 4000 chars. Not rendered. |

---

## 🎚 Tracks

```ts
interface Track {
  id: string;
  name: string;
  kind: "synth" | "drums" | "audio";
  instrument?: string;
  color?: string;
  volume: number;   // 0..1.5 linear
  pan: number;      // -1..1
  mute?: boolean;
  solo?: boolean;
  notes: Note[];
  clips?: Clip[];   // audio tracks only
}
```

| Field | Default if missing | Rules / notes |
| --- | --- | --- |
| `id` | `t-xxxxxxxx` | Unique within the song. Missing or duplicate IDs are regenerated on normalize. |
| `name` | `Track <n>` (1-based) | Trimmed, max 80 chars. CLI/MCP can address a track by ID or by unique case-insensitive name. |
| `kind` | `"synth"` | Only `synth`, `drums`, `audio` are recognized; anything else becomes `synth`. |
| `instrument` | synth: `"keys"`, drums: `"studio"` | Synth → must be a preset id (see [Instruments](#-instruments)). Drums → kit id, only `studio`. Audio → ignored. An unknown synth or drum instrument **throws** on normalize. |
| `color` | palette by track index | Any CSS color string; defaults cycle through `TRACK_COLORS` (below). |
| `volume` | `1` | Clamped 0–1.5 linear. |
| `pan` | `0` | Clamped −1 (left) to 1 (right). Equal-power law; centre = unity on both channels. |
| `mute` | omitted | Stored only when `true`. Muted tracks are silent in the mix and get no stem file. |
| `solo` | omitted | Stored only when `true`. If **any** track is soloed, only soloed tracks are audible (solo beats mute on other tracks). |
| `notes` | `[]` | Used by `synth` and `drums`. Normalized on every track, but audio tracks never play notes. |
| `clips` | audio: `[]`; others: omitted | Only read for `kind: "audio"`. Each clip plays audio from `audio/`. |

**Kinds**

- **`synth`** — each note triggers the preset's mono voice at `start` for `length` beats, plus
  the preset's release tail. Overlapping notes (chords) simply sum.
- **`drums`** — each note triggers one synthesized drum voice chosen by `pitch`. Any pitch not
  in the kit map is snapped to the **nearest** drum voice when the project is normalized.
  `length` is stored but ignored; hits have their own fixed duration.
- **`audio`** — plays clips of WAV files in `audio/`. `instrument` is dropped, `notes` unused.

Default track palette (`TRACK_COLORS`, cycled by track index):

`#EFD873` `#79DDB1` `#82C9F2` `#F29BB8` `#B6A4F7` `#F5AE7D` `#D8F269` `#93DB8B` `#98B2F5` `#E499EA`

---

## 🎵 Note

```ts
interface Note {
  id: string;
  pitch: number;     // MIDI note number, C4 = 60 (drums: kit map below)
  start: number;     // beats from the start of the song
  length: number;    // beats
  velocity: number;  // 0..1
}
```

| Field | Default if missing | Rules / notes |
| --- | --- | --- |
| `id` | `n-xxxxxxxx` | Free-form string — keep them unique. CLI/MCP always generate fresh `n-…` IDs. |
| `pitch` | `60` | Rounded, clamped 0–127. Drum tracks snap to the nearest kit pitch. |
| `start` | `0` | Clamped ≥ 0, rounded to 3 decimals. CLI/MCP reject negative starts. |
| `length` | `1` | Clamped ≥ 0.02, rounded to 3 decimals. CLI/MCP reject `≤ 0`. |
| `velocity` | `0.8` | Clamped 0.01–1, rounded to 3 decimals. Synth gain scales with `velocity^1.35`, drums with `velocity^1.25`. |

Notes are independent events — there are no ties, channels, or overlap rules. On synth tracks
overlapping notes are polyphony. Drum notes are conventionally written with `length: 0.25`.

---

## 🎧 Clip (audio tracks)

```ts
interface Clip {
  id: string;
  audio: string;     // file name under audio/
  start: number;     // beats on the timeline
  offset?: number;   // SECONDS trimmed from the start of the file
  length?: number;   // beats on the timeline; default: rest of the file
  gain?: number;     // linear, 0..2
  name?: string;     // optional label
}
```

| Field | Default if missing | Rules / notes |
| --- | --- | --- |
| `id` | `c-xxxxxxxx` | Free-form string. |
| `audio` | — | Basename of a WAV in `audio/`. Directory components are stripped. Empty → clip skipped. Missing file → render warning `audio/<name> is missing` and the clip is silent. |
| `start` | `0` | Clamped ≥ 0, beats. |
| `offset` | `0` (omitted) | **Seconds**, not beats. Trimmed from the start of the file. |
| `length` | rest of file (omitted) | **Beats**, not seconds. Must be ≥ 0.01 if present. |
| `gain` | `1` (omitted) | Clamped 0–2, multiplied with the track volume. |
| `name` | omitted | Max 80 chars, display only. |

At render time each clip's file is mixed to mono, linearly resampled to the render sample
rate, trimmed to `offset` seconds and `length` beats, and placed at `start` beats. There are no
fades and no time-stretching: an audio take keeps its recorded tempo while its `start`/`length`
float with the project BPM, so changing BPM after recording will make the take drift against
the grid.

---

## 🎚 Master

| Field | Default | Rules / notes |
| --- | --- | --- |
| `volume` | `0.9` | Clamped 0–1.5. Applied to the summed mix before `space`. |
| `space` | `0.12` | Clamped 0–1. Stereo space: a tempo-synced dotted-8th ping-pong echo (delay = 0.75 beats, feedback `0.28 + 0.12×space`, wet `0.16 + 0.2×space`, 0.55 one-pole damping, hard-panned L/R cross-feed). `0` = dry. |

In the studio, moving a track volume or the master volume changes the rendered mix directly —
there is no hidden mixing stage beyond these numbers.

---

## 🥁 Drum pitch map

Kind `drums`, kit `studio` (the only kit). Every voice is synthesized in code (`renderDrumHit`
in [`src/core/instruments.ts`](../src/core/instruments.ts)) — no samples.

| Pitch | ID | Name | Short | Hit length | Character |
| ---: | --- | --- | --- | ---: | --- |
| 36 | `kick` | Kick | KICK | 0.55 s | Sine sweep 44 → 164 Hz with a click; tanh-saturated body. |
| 37 | `rim` | Rim | RIM | 0.12 s | Very short 820 Hz blip plus noise. |
| 38 | `snare` | Snare | SNR | 0.32 s | 188/330 Hz body with high-passed noise. |
| 39 | `clap` | Clap | CLAP | 0.36 s | Four noise bursts 12 ms apart with a short tail. |
| 42 | `hat` | Closed hat | CH | 0.09 s | High-passed noise, fast decay. |
| 45 | `tom-low` | Low tom | TL | 0.45 s | Sine sweep around 112 Hz. |
| 46 | `openhat` | Open hat | OH | 0.45 s | High-passed noise, slower decay. |
| 47 | `tom-mid` | Mid tom | TM | 0.40 s | Sine sweep around 150 Hz. |
| 49 | `crash` | Crash | CR | 1.30 s | High-passed noise wash with 3.1/4.7 kHz shimmer. |
| 50 | `tom-high` | High tom | TH | 0.36 s | Sine sweep around 196 Hz. |
| 51 | `ride` | Ride | RD | 0.70 s | 3.3/4.4 kHz ping with a little noise. |

- Hit length is fixed per voice; `note.length` is stored but does not gate drum hits.
- A stray drum pitch in hand-written JSON snaps to the closest voice by semitone distance
  (for example `40` → `39` clap). In the CLI, `notes ls` prints note names (kick `36` prints as
  `C2`); use `--json` to see the real drum pitches.

---

## 🎹 Instruments

Synth presets live in `SYNTH_PRESETS` in [`src/core/instruments.ts`](../src/core/instruments.ts).
They are pure math (oscillators, a Chamberlin state-variable lowpass, envelopes), rendered
offline at the target sample rate.

| Preset ID | Name | Character | How it's made |
| --- | --- | --- | --- |
| `keys` | Soft keys | Warm electric piano | Sine + triangle an octave up, +3 cents; soft attack, sustain 0.42, release 0.40 s. Default synth. |
| `bass` | Analog bass | Rounded saw with sub | Sawtooth + sine sub one octave down; low cutoff (360 Hz) with envelope, slight resonance, fast release 0.12 s. Good for roots in octaves 1–2. |
| `lead` | Glass lead | Bright square lead | Square + saw (+7 cents), add 5.4 Hz vibrato (7 cents, fades in), filter envelope; release 0.22 s. |
| `pad` | Soft pad | Slow detuned saws | Two saws (−9 cents), 0.35 s attack, 0.85 s release, cutoff 1050 Hz. Best for sustained chords. |
| `pluck` | Nylon pluck | Short bright picked note | Triangle + saw (+4 cents), 5% noise, 3 ms attack, fast decay, sustain 0.06, release 0.28 s. Good for arps and melodic hooks. |
| `bell` | FM bell | Glassy chime | Sine carrier, FM ratio 3.5, decaying modulation index; no sustain, 0.9 s decay, 1.1 s release. |
| `strings` | Warm strings | Slow bowed ensemble | Two saws (−6 cents, second +1 octave), 0.16 s attack, 5 Hz vibrato (5 cents, fades in), 0.55 s release. |

- Preset IDs are case-sensitive lowercase strings.
- An unknown synth instrument fails normalize with:
  `Unknown synth instrument "<id>". Try one of: keys, bass, lead, pad, pluck, bell, strings`.
- An unknown drum kit fails with `Unknown drums instrument "<id>". Try: studio`.
- `riffbox instruments [--json]` lists them at runtime.

---

## 🎤 Audio takes and hum analysis

Hummed or sung audio becomes two things: the raw recording (an audio track) and a best-effort
editable melody (a `keys` synth track).

**Accepted input.** RIFF/WAVE files: PCM 8/16/24/32-bit integer or 32/64-bit float, including
`WAVE_FORMAT_EXTENSIBLE`. Files are downmixed to mono at 44,100 Hz for analysis. A take must be
at least **0.1 s** long. The studio upload endpoint accepts up to **60 MB** per take and encodes
16-bit mono WAV in the browser.

**Where files go.** Stored as `audio/<slug>-<6 hex>.wav`, where `<slug>` is the label lowercased,
non-alphanumerics collapsed to `-`, trimmed, max 24 chars (defaults: `take` for raw storage,
`Voice` when adding a take).

**What `take add` / the studio Hum panel does** (`addTake` + `notesFromAudio`):

1. Decode WAV, downmix to mono 44.1 kHz. Store the original bytes in `audio/`.
2. Pitch-track with YIN (input decimated to ~11 kHz, 512-sample window, ~10 ms hop; RMS gate
   0.008; accepted range 55–1050 Hz).
3. Median-smooth pitch over 5 frames; split into segments when pitch moves more than 0.6
   semitone from the segment median or a gap exceeds 140 ms; drop blips under 60 ms; merge
   same-pitch segments separated by ≤ 70 ms.
4. Quantize starts and ends to the grid `quantize` (default **0.25 beat**; `0` disables
   quantization) and enforce a minimum length of one step (or 0.05 beat when unquantized).
5. Clamp detected pitches to MIDI 36–96 (C2–C7); velocity = `clamp(0.35 + rms × 3.2, 0.28, 1)`
   rounded to 2 decimals; trim earlier notes so they end where the next note starts.
6. Append two tracks, leaving every existing track untouched:
   - **`<Name> take`** — `kind: "audio"`, color `#82C9F2`, volume 1, pan 0, one clip at beat 0
     whose length is `max(0.25, durationSec × bpm / 60)` beats, gain 1.
   - **`<Name> melody`** — `kind: "synth"`, `instrument: "keys"`, volume 0.9, pan 0, color from
     the palette, `notes` = detected notes.

**Good to know.** Analysis expects a single voice; chords or dense mixes give approximate
results. Drums are never detected. The analysis assumes the hum starts on beat 1 (beat 0) and
runs at the project's BPM; if the take starts late or the tempo is off, notes quantize to the
nearest 16th. Switch the melody track to another preset, prune notes, or replace them freely —
the raw take stays as the audio track for reference (mute it if you only want the synth).

**Related commands.**

| Command | Writes? | Effect |
| --- | --- | --- |
| `riffbox take add <file.wav> [--name] [--quantize] [--draft]` | yes | Steps above. |
| `riffbox take store <file.wav> [--name]` | audio only | Copies the WAV into `audio/`, no project change. |
| `riffbox import <file.wav> [--name] [--draft]` | yes | Adds a plain audio track with the whole file as one clip. No pitch analysis. |
| `riffbox import-midi <file.mid>` | yes | Appends tracks from a Standard MIDI File (channel 10 → drums, program → synth preset). |
| `riffbox analyze <file.wav> [--bpm] [--quantize]` | no | Returns detected notes for a WAV at a chosen BPM (default 100). |

To add audio by hand: copy `take.wav` into `audio/`, then add a clip to an audio track (see
the snippet at the end of [Example](#-example-song)).

---

## 📤 Rendering & determinism

The same `renderProject()` powers studio playback, WAV export, and stems. There is no Web
Audio synthesis, no sample pack, no clock, and no `Math.random` in the audio path.

**Buffer shape.** `duration = (toBeat − fromBeat) × 60 / bpm`, plus a fixed **0.65 s tail** so
releases and echo aren't chopped. With default range 0 → `bars × beatsPerBar`, an 8-bar 4/4 song
at 124 BPM renders `16.1339 s` (15.4839 s of music + 0.65 s). Output is stereo.

**Signal path.**

1. **Tracks** — rendered independently into stereo buffers:
   - synth: each note becomes one mono voice (`length × beatSec` + preset release, starting at
     its swung `start` beat), panned equal-power, scaled by track volume.
   - drums: each note triggers `renderDrumHit(pitch, velocity, sampleRate)`, same pan/volume.
   - audio: each clip's file → mono → linear resample → slice by `offset` (seconds) and
     `length` (beats) → scale by `gain × track volume` → pan.
   - Muted tracks are skipped. If any track is soloed, only soloed tracks play.
2. **Mix** — audible tracks are summed, then multiplied by `master.volume`.
3. **Space** — optional dotted-8th filtered ping-pong echo per [Master](#-master).
4. **Soft clip** — identity up to |x| = 0.85; above that, `0.85 + 0.13 × tanh((|x| − 0.85)/0.15)`,
   so the output asymptotically approaches ±0.98 instead of clipping hard.
5. **Encode** — 16-bit PCM stereo WAV (`encodeWav` clamps to ±1 at quantization).

**Stems.** `stems[trackId]` is each audible track's stereo buffer from step 1 — **before**
master volume, space, and soft clip. Stems are for remixing, so the sum of stems is not
byte-equal to the mix (space and soft clip are non-linear, and the master volume is not baked
in). Muted tracks, non-soloed tracks when something is soloed, and tracks with no audible
output get an empty stem and no file.

**Sample rates.** `renderProject` defaults to 44,100 Hz; CLI exports, MCP renders, and studio
exports use 44,100 Hz. The studio's interactive playback endpoint renders at **32,000 Hz** for
faster turnarounds — same engine, same arrangement, same mix settings, slightly different
sampling. Every export is 44.1 kHz / 16-bit stereo WAV.

**Determinism.** Same project JSON + same sample rate → identical PCM samples, on any machine.
There are no wall-clock or OS-audio inputs:
- noise comes from a seeded `mulberry32` PRNG. Synth noise seed: `(pitch × 2654435761) ^ round(totalSec × 1000)` where `totalSec = note gate + preset release`; drum noise seed: `(pitch × 977 + 13)`. Hits of the same pitch have identical noise every time.
- the mix depends only on track/note/clip field values, not on track order, timestamps, or file paths.
- files are written atomically (temp file + rename); rendering only reads `song.json` (or the chosen draft) and `audio/`.

**Export files.**

| Output | Path | Notes |
| --- | --- | --- |
| Mix | `renders/<slug>-mix.wav` | 44.1 kHz, 16-bit stereo, includes the 0.65 s tail. |
| Stems | `renders/stems/<slug>-<track-slug>.wav` | One per audible, non-empty track. Not written for muted/silenced tracks. |
| MIDI | `renders/<slug>.mid` | Standard MIDI File, format 1, 480 ticks per quarter note. |

`<slug>` is the project name lowercased, runs of non-alphanumerics turned into `-`, trimmed,
falling back to `song` (the studio server also caps it at 40 chars). `<track-slug>` is the same
transform on the track name, falling back to the track ID.

**MIDI export details** (`projectToMidi` in [`src/core/midi.ts`](../src/core/midi.ts)):

- Track 0 is a conductor track: project name, tempo (`60,000,000 / bpm` µs per quarter),
  time signature (`beatsPerBar/4`).
- One track per track that has notes; audio tracks are skipped. Track name becomes the MIDI
  track name.
- Drums go to MIDI channel 10; melodic tracks are assigned channels 1–16 in order, skipping
  channel 10. Program change: `38` for `bass`, `0` for everything else.
- Note on/off ticks are `round(start × 480)` and `round((start + length) × 480)` (at least 1
  tick); velocity is `round(velocity × 127)` clamped 1–127.
- Mute/solo are ignored (all note tracks are written), and **swing is not baked in** — MIDI
  notes are straight. Apply swing in your DAW or keep it in riffbox.

**CLI `render` flags.** `--mode mix|stems|midi|all` (default `mix`), `--draft <name>`,
`--out <path>`. `--out` replaces the mix path or the MIDI path for single-file modes (`mix` or
`midi`); stems always go to `renders/stems/`. `--out` with `--mode all` is rejected. Missing-audio
warnings are printed to stderr in human mode; the `--json` result is
`{ "ok": true, "files": [{ "kind", "path" }], "warnings"?: [string] }` (the `warnings` key is
present only when something is missing).

---

## ✅ Validation, defaults, limits

**Throws (rejected).**

- File missing or JSON unparseable (`Could not parse <path>: …`).
- Project is not a JSON object.
- Unknown synth preset or drum kit on a synth/drums track.
- Invalid draft name, or creating a draft that already exists / accepting one that doesn't.
- `init` into a folder that already has `song.json`.
- Audio take: not a decodable RIFF/WAVE, or shorter than 0.1 s.
- CLI/MCP note input: unparseable pitch, `start < 0`, `length ≤ 0`, `notes import/set` payload not an array.
- Track reference not found, or an ambiguous track name shared by two tracks.

**Clamped or defaulted (never throws).**

| Value | Default | Allowed range |
| --- | --- | --- |
| `bpm` | 110 | 30–300 (2 decimals) |
| `beatsPerBar` | 4 | 1–16 integer |
| `bars` | 8 | 1–512 integer |
| `swing` | omitted (0) | 0–0.5 |
| `master.volume` | 0.9 | 0–1.5 |
| `master.space` | 0.12 | 0–1 |
| track `volume` | 1 | 0–1.5 |
| track `pan` | 0 | −1–1 |
| note `pitch` | 60 | 0–127 integer (drums: nearest kit pitch) |
| note `start` | 0 | ≥ 0 (3 decimals) |
| note `length` | 1 | ≥ 0.02 (3 decimals) |
| note `velocity` | 0.8 | 0.01–1 (3 decimals) |
| clip `start` | 0 | ≥ 0 |
| clip `offset` | 0 | ≥ 0 seconds |
| clip `length` | rest of file | ≥ 0.01 beats |
| clip `gain` | 1 | 0–2 |
| project `name` | "Untitled song" | ≤ 120 chars |
| track `name` | "Track N" | ≤ 80 chars |
| clip `name` | omitted | ≤ 80 chars |
| `key` | omitted | ≤ 40 chars |
| `notes` | omitted | ≤ 4000 chars |

Notes: `emptyProject()` starts at 110 BPM; `riffbox init --empty` builds its skeleton at
104 BPM by default. New IDs look like `t-3fa9c1d2`, `n-8b1e0a77`, `c-2c4d9e10` (prefix +
8 hex chars).

**Drafts.** A draft is a full project. `draft new` copies the normalized source (main or
another draft); `draft accept` copies the draft into `song.json` and leaves the draft file in
place; `draft rm` deletes the draft file. There is no merge: whole-file saves, last writer wins.
Every mutation through the CLI, MCP, or studio re-reads the file first, so a quick
read-modify-write is safe, but don't hold a stale copy across other edits.

---

## 🧾 Example song

A complete, valid 2-bar project (renders cleanly to 5.45 s of audio):

```json
{
  "version": 1,
  "name": "Two Bar Sketch",
  "bpm": 100,
  "beatsPerBar": 4,
  "bars": 2,
  "key": "C minor",
  "swing": 0.12,
  "master": { "volume": 0.9, "space": 0.15 },
  "tracks": [
    {
      "id": "drums",
      "name": "Drums",
      "kind": "drums",
      "instrument": "studio",
      "volume": 0.9,
      "pan": 0,
      "notes": [
        { "id": "k-1", "pitch": 36, "start": 0, "length": 0.25, "velocity": 0.95 },
        { "id": "k-2", "pitch": 36, "start": 1.5, "length": 0.25, "velocity": 0.8 },
        { "id": "k-3", "pitch": 36, "start": 2.75, "length": 0.25, "velocity": 0.85 },
        { "id": "s-1", "pitch": 38, "start": 1, "length": 0.25, "velocity": 0.78 },
        { "id": "s-2", "pitch": 38, "start": 3, "length": 0.25, "velocity": 0.78 },
        { "id": "h-1", "pitch": 42, "start": 0.5, "length": 0.25, "velocity": 0.5 }
      ]
    },
    {
      "id": "bass",
      "name": "Bass",
      "kind": "synth",
      "instrument": "bass",
      "color": "#79DDB1",
      "volume": 0.95,
      "pan": 0,
      "notes": [
        { "id": "b-1", "pitch": 36, "start": 0, "length": 0.9, "velocity": 0.9 },
        { "id": "b-2", "pitch": 36, "start": 2, "length": 0.9, "velocity": 0.85 }
      ]
    },
    {
      "id": "pad",
      "name": "Pad",
      "kind": "synth",
      "instrument": "pad",
      "volume": 0.75,
      "pan": -0.1,
      "notes": [
        { "id": "p-1", "pitch": 60, "start": 0, "length": 3.8, "velocity": 0.55 },
        { "id": "p-2", "pitch": 63, "start": 0, "length": 3.8, "velocity": 0.58 },
        { "id": "p-3", "pitch": 67, "start": 0, "length": 3.8, "velocity": 0.6 }
      ]
    }
  ],
  "notes": "Demo sketch for docs/FORMAT.md."
}
```

An audio track for a hummed take stored as `audio/hum-5d1853.wav` (18.4 beats ≈ 9.2 s at
120 BPM):

```json
{
  "id": "t-9dab8f5d",
  "name": "Hum take",
  "kind": "audio",
  "color": "#82C9F2",
  "volume": 1,
  "pan": 0,
  "notes": [],
  "clips": [
    { "id": "c-1a2b3c4d", "audio": "hum-5d1853.wav", "start": 0, "length": 18.4, "gain": 1 }
  ]
}
```

Save either fragment into `song.json` (or `drafts/<name>.json`) and run `riffbox show` to
validate and normalize it, or `riffbox render` to hear it.

---

## 🧩 Extending the format

The format is deliberately small so it can grow without breaking old songs.

**Add a synth preset**

1. Add an entry to `SYNTH_PRESETS` in `src/core/instruments.ts` (id, name, blurb, oscillator
   and envelope fields). `normalizeProject` accepts any id present there.
2. New sound-shaping fields (beyond what `renderSynthNote` reads today) need a branch in
   `renderSynthNote`; keeping them optional with sensible defaults keeps old files sounding the
   same.
3. Update the hard-coded preset lists in `src/cli.ts` help text, `src/mcp.ts` tool
   descriptions, the README instrument table, and add a test.

**Add a drum voice**

1. Add `{ pitch, id, name, short }` to `DRUM_VOICES` in `src/core/types.ts` (choose an unused
   MIDI pitch).
2. Add its synthesis `case` and tail length in `renderDrumHit` in `src/core/instruments.ts`.
3. Nothing else needs to change: normalize's nearest-voice snapping, the CLI/MCP drum map, MIDI
   channel 10, and the studio grid all read `DRUM_VOICES`.

**Add a track kind**

Touch points: `TrackKind` and `Track` in `types.ts` → the `kind` normalize + defaults in
`project.ts` → a branch in `renderTrack` (`render.ts`) → `projectToMidi` (`midi.ts`) → the
`track add` validators and help in `cli.ts` / `mcp.ts` → `server.ts` if the studio needs new
fields → the UI. Unknown kinds in existing files currently coerce to `synth`, so pick a new
name carefully.

**Add a project or track field**

Add it to the interfaces in `types.ts`, default/clamp it in `normalizeProject`, and make it
optional with a default so older files keep loading. If the meaning of an existing field
changes, bump `PROJECT_VERSION` (currently `1`) and add a migration step in `normalizeProject`
— the loader currently ignores the incoming `version` and always writes the current one.

**House rules**

- Keep the JSON human-readable and git-diffable: no binary blobs, no absolute paths, no
  external IDs.
- Keep audio deterministic: seeded noise only, no clocks, no unseeded randomness.
- Every new capability should have a CLI path, an MCP tool (if it changes a song), and a test.
- Audio files are referenced by basename inside the song folder, so a song folder stays
  portable when moved or committed.
