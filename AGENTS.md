# AGENTS.md

How to make music with riffbox as an agent. A song is a folder with `song.json`, drafts, WAV takes
and renders. People use the studio; you use the CLI, the MCP tools, or the JSON files.

Changing riffbox's own code? Skip to [Working on riffbox](#working-on-riffbox).

## Install

Check `riffbox version` first. If it's missing, install it yourself (Bun 1.3 or later):

```sh
git clone https://github.com/Blankeos/riffbox.git ~/riffbox
cd ~/riffbox && bun link
```

If the shell still can't find it, use `~/.bun/bin/riffbox`. `bunx riffbox` won't work: it isn't on
npm.

Create songs outside the riffbox checkout:

```sh
riffbox init music/battle --name "Battle Theme" --bars 16   # demo song; --empty for a blank one
cd music/battle
riffbox draft new agent-first-pass --from main
```

## Song folder

```
song.json              the song
drafts/<name>.json     full alternate versions; your ideas go here
audio/*.wav            takes used by audio tracks
renders/               mix, stems/ and MIDI; safe to overwrite
```

Look before you change anything:

```sh
riffbox show                        # summary
riffbox show --json                 # the whole project
riffbox draft list --json
riffbox notes ls <track> --json
```

Outside the song folder, add `--dir <song>` or set `RIFFBOX_DIR`. File arguments resolve from your
shell's folder, not `--dir`, so pass absolute paths.

## Rules

1. **Work in your own draft.** Prefix it `agent-` (`agent-groove`). Leave `song.json` and drafts you
   didn't create alone unless asked.
2. **Accept only when asked.** `riffbox draft accept <name>` replaces `song.json`.
3. **Add, don't erase.** Keep the person's tracks, notes and takes. Never delete a raw recording.
4. **Read again right before you write.** Saves replace the whole file, and the person may be
   editing. If the studio has unsaved changes to the same version, it asks them which to keep.
5. **Treat hummed notes as a rough guide.** Expect split, merged and stray notes. The recording is
   the reference.
6. **Check your work.** Run `riffbox show --draft <name>` for note counts and
   `riffbox earshot --draft <name>` for the mix. Fix the worst finding and run it again; the
   [earshot skill](skills/earshot/SKILL.md) explains the report.
7. **Leave no stray solos or mutes.** A soloed track silences the others in renders too.

When you stop, tell the person the draft names, what to listen for in each, where the rendered
files are, and what you need from them.

## Ways to edit

**CLI.** The default. It checks input, assigns IDs and writes safely. Every edit takes
`--draft <name>`; without it you edit `song.json`. Errors exit 1 with a `riffbox: …` line on stderr.
[docs/CLI.md](docs/CLI.md) lists every command.

```sh
riffbox track add Lead --instrument lead --volume 0.8 --pan 0.2 --draft agent-groove
riffbox notes import Lead - --draft agent-groove <<'JSON'
[{"pitch":"D4","start":0,"length":0.5,"velocity":0.8}]
JSON
```

`notes import` appends, so running it twice duplicates notes. `notes set` replaces the track's notes.

**MCP.** `riffbox mcp` offers the same edits as tools ([list](docs/CLI.md#mcp)). It can't delete a
single note or change tempo, swing, length or master; use the CLI or JSON for those.

**JSON.** Best for `bpm`, `swing`, `bars` and `master`, or for generated parts. Edit the file, then run
`riffbox show --draft <name>` to validate it. Out-of-range numbers are clamped, unknown fields are
dropped, and unknown instruments are an error.

```sh
bun -e '
const fs = require("node:fs");
const [file, patch] = process.argv.slice(1);
const p = JSON.parse(fs.readFileSync(file, "utf8"));
Object.assign(p, JSON.parse(patch));
fs.writeFileSync(file, JSON.stringify(p, null, 2) + "\n");
' drafts/agent-groove.json '{"bpm":96,"swing":0.16,"master":{"volume":0.9,"space":0.3}}'
```

## Format cheat sheet

Times are in **beats**: a quarter note is 1, a 4/4 bar is 4. The song is `bars × beatsPerBar` beats
long, and renders add a 0.65 s tail. [docs/FORMAT.md](docs/FORMAT.md) has the details.

| Thing | Field | Range / default |
| --- | --- | --- |
| Tempo | `bpm` | 30–300 (default 110; `init --empty` uses 104) |
| Meter | `beatsPerBar` | 1–16, integer (default 4) |
| Length | `bars` | 1–512 (default 8) |
| Swing | `swing` | 0–0.5; delays off-beat 8ths (starts at `x.5`) by `swing × 0.5` beats |
| Master | `master.volume`, `master.space` | volume 0–1.5 (default 0.9); space 0–1 (default 0.12), dotted-8th echo |
| Track | `kind`, `instrument`, `volume`, `pan`, `mute`, `solo` | kinds `synth` \| `drums` \| `audio`; volume 0–1.5 (default 1); pan −1..1 (default 0) |
| Note | `pitch`, `start`, `length`, `velocity` | pitch MIDI 0–127 (C4 = 60); start ≥ 0; length ≥ 0.02; velocity 0.01–1 (default 0.8) |
| Clip (audio) | `audio`, `start`, `offset`, `length`, `gain` | `start`/`length` in beats; **`offset` in seconds**; gain 0–2; file lives in `audio/` |

**Drum pitch map** (kit `studio`; note `length` is ignored, use `0.25`):

| Pitch | Voice | Pitch | Voice |
| ---: | --- | ---: | --- |
| 36 | Kick | 45 | Low tom |
| 37 | Rim | 46 | Open hat |
| 38 | Snare | 47 | Mid tom |
| 39 | Clap | 49 | Crash |
| 42 | Closed hat | 50 | High tom |
|  |  | 51 | Ride |

A non-kit pitch on a drum track snaps to the nearest voice when saved. `notes ls` shows drum
pitches as note names (`36` → `C2`); use `--json` to see numbers.

**Synth presets** (the `instrument` on `kind: "synth"`):

| Preset | Sound | Good for |
| --- | --- | --- |
| `keys` | Warm electric piano (default) | Chord beds, soft stabs, rounded melody |
| `bass` | Rounded saw with sub | Roots in octave 1–2 (MIDI 28–45) |
| `lead` | Bright square, gentle vibrato | Hooks and solos above C4 |
| `pad` | Slow detuned saws, long attack/release | Whole-bar chords; start it right on the bar |
| `pluck` | Short bright picked note | Arps, ostinatos, plucky hooks |
| `bell` | Glassy FM chime | Sparse high accents and countermelodies |
| `strings` | Slow bowed ensemble | Swells and warm sustained chords |

**Timing and groove**

- 16th grid = `0.25` beats, 8th = `0.5`, quarter = `1`, bar (4/4) = `4`. Triplets: use multiples
  of `0.333` / `0.667` (values round to 3 decimals). The studio snap menu offers 1/4, 1/8, 1/16,
  1/32 for synth notes.
- Put kick/snare on the grid; leave swing to `project.swing` rather than hand-nudging off-beat
  8ths. Only off-beat 8ths (`x.5`) are swung.
- Humanize gently when asked for feel: nudge starts by ±0.01–0.03 beats, vary velocities by
  ±0.05–0.1. Keep the downbeat and snare on the grid so the groove still reads.
- Leave room: notes that overlap the next chord tone on a pad are fine; bass lines sound
  cleaner with 0.05–0.15 beat gaps before the next strong beat.

**Starting levels**

- Kick .85–.95 · snare/clap .72–.85 · closed hats .28–.38 on off-beats and .42–.52 on beats ·
  open hat .40–.48 · ghosts .25–.4
- Bass .72–.90 · chords/pad .48–.62 per note · lead/pluck .65–.85 · bell .40–.55
- Track volumes: drums .65–.75, bass .40–.50, pad .75–.85, lead .85–1, bell .55–.65
- Pan: kick/bass/snare centre; pad −0.10..−0.15; lead +0.15..+0.25; bells +0.2
- Master: volume .65–.80, space .15–.30 (more only for sparse pad and bell parts)

Demo song reference: `Midnight Circuit` is D minor at 100 BPM, 8 bars, chords **Dm – Bb – F –
C** (roots D2 = 38, Bb1 = 34, F2 = 41, C2 = 36). Its `night` draft is 88 BPM with the same
chords and no drums.

## Recipes

All recipes assume you're inside the song folder. The demo commands work on a song created
with `riffbox init demo` (the 8-bar, 100 BPM "Midnight Circuit" with its `night` draft).

### 1. Add a drum and bass groove to an existing draft

*The person's draft `night` is pad, keys, plucks, and bells with no drums and a plain bass. Add
a swung boom-bap groove and a rounder bass line — in your own copy.*

```sh
riffbox show --draft night                      # 88 BPM, 4/4, 8 bars, tracks: Bass, Pad, Pluck lead, Bell glints
riffbox draft new agent-groove --from night     # your copy; the person's draft stays untouched
riffbox track add Drums --kind drums --volume 0.7 --draft agent-groove
```

`night` has no Drums track, so adding one is safe. (If the source already had a Drums track,
skip the add and import into the existing track — never create a second track with the same
name.) Generate the kit pattern for all 8 bars and pipe it straight into the import:

```sh
bun -e '
const bars = 8, bpb = 4, out = [];
const hit = (pitch, beat, velocity = 0.8) => out.push({ pitch, start: beat, length: 0.25, velocity });
for (let bar = 0; bar < bars; bar++) {
  const b = bar * bpb;
  hit(36, b, 0.92); hit(36, b + 1.5, 0.78); hit(36, b + 2.75, 0.84);
  hit(38, b + 1, 0.78); hit(38, b + 3, 0.82);
  if (bar % 2 === 1) hit(38, b + 3.75, 0.34);
  if (bar % 4 === 0) hit(49, b, 0.5);
  if (bar % 4 === 3) hit(37, b + 2.25, 0.4);
  for (let s = 0; s < 8; s++) {
    if (s === 7 && bar % 2 === 0) hit(46, b + 3.5, 0.44);
    else hit(42, b + s * 0.5, s % 2 === 0 ? 0.5 : 0.34);
  }
}
console.log(JSON.stringify(out));
' | riffbox notes import Drums - --draft agent-groove
```

Then swap the bass line in your draft for one that follows the Dm – Bb – F – C roots with an
octave pop and a fifth lift (`notes set` replaces the track's notes in this draft only):

```sh
bun -e '
const roots = [38, 34, 41, 36], out = [];
for (let bar = 0; bar < 8; bar++) {
  const b = bar * 4, r = roots[bar % 4];
  out.push({ pitch: r, start: b, length: 1.0, velocity: 0.9 });
  out.push({ pitch: r, start: b + 1.75, length: 0.35, velocity: 0.7 });
  out.push({ pitch: r + 12, start: b + 2.5, length: 0.5, velocity: 0.76 });
  out.push({ pitch: r + 7, start: b + 3.25, length: 0.6, velocity: 0.72 });
}
console.log(JSON.stringify(out));
' | riffbox notes set Bass - --draft agent-groove
```

Check and render:

```sh
riffbox show --draft agent-groove        # Drums 112 notes, Bass 32 notes, plus the person's Pad/Pluck/Bell
riffbox render --draft agent-groove --mode mix --json
```

Then tell the person what's in `agent-groove` and what to listen for: the ghost notes, the open-hat
lifts, and the shuffle from the song's own swing.

### 2. Answer a hummed melody with chords

*The person hummed in the studio (or you ran `riffbox take add hum.wav --name Hum`). There are
two new tracks: `Hum take` (raw audio, their performance — leave it alone) and `Hum melody`
(synth `keys` with detected notes). You add harmony.*

```sh
riffbox show                              # find "Hum take" and "Hum melody" (add --draft <name> if they hummed in a draft)
riffbox notes ls "Hum melody" --json
```

Read the pitches and timings in the JSON. The melody is a rough first pass — check it against
the musical intent rather than trusting every grace note:

- Bucket note starts into bars (`Math.floor(start / 4)` in 4/4) and find the strong (longest,
  downbeat) pitches in each bar.
- Guess the key from the pitch set (for example D, F, A, C, G → D minor / F major) and confirm
  with the person's `key` field if present.
- Choose one diatonic triad per bar or half-bar (or where the strong melody notes change), and
  put the melody's strong note inside the chord if you can.

Create your draft from whatever holds the take, add a pad, and write the chord tones:

```sh
riffbox draft new agent-pad-answer --from main   # if the person hummed inside a draft, use --from <that draft>
riffbox track add "Answer Pad" --instrument pad --volume 0.72 --pan -0.1 --draft agent-pad-answer
riffbox notes import "Answer Pad" - --draft agent-pad-answer <<'JSON'
[
  { "pitch": 50, "start": 0, "length": 3.8, "velocity": 0.52 },
  { "pitch": 53, "start": 0.02, "length": 3.8, "velocity": 0.55 },
  { "pitch": 57, "start": 0.04, "length": 3.8, "velocity": 0.56 },
  { "pitch": 46, "start": 4, "length": 3.8, "velocity": 0.54 },
  { "pitch": 50, "start": 4.02, "length": 3.8, "velocity": 0.56 },
  { "pitch": 53, "start": 4.04, "length": 3.8, "velocity": 0.58 }
]
JSON
riffbox render --draft agent-pad-answer --mode mix --json
```

That example is Dm (D3 F3 A3 = 50, 53, 57) for bar 1 and Bb (Bb2 D3 F3 = 46, 50, 53) for bar 2,
with a 0.02-beat strum and a 3.8-beat hold so the pad's slow attack and release breathe between
chords. Reference voicings in D minor:

| Chord | Pad voicing (MIDI) | Bass root |
| --- | --- | --- |
| Dm | 50, 53, 57 | 38 (D2) |
| Bb | 46, 50, 53 | 34 (Bb1) |
| F | 53, 57, 60 | 41 (F2) |
| C | 48, 52, 55 | 36 (C2) |
| Gm | 43, 46, 50 | 31 (G1) |
| Am | 45, 48, 52 | 33 (A1) |

If the detected melody is tangled and gets in the way, clean it in your draft (not in the
person's project) — for instance replace it with the intended melody via `riffbox notes set "Hum
melody" - --draft agent-pad-answer` — and always keep the raw `Hum take` track. Rendering the
mix overwrites `renders/<slug>-mix.wav`; if you want to keep the before-state, render the
untouched song first with `--out renders/before-answer.wav`.

Report the chord chart per bar (chord names + where the changes land) and the draft name. Ask
the person to audition it against their hum.

### 3. Create three named arrangement drafts and render them

*Give the person three directions to choose from, each a full copy of the main song with one
clear idea.*

```sh
riffbox draft new agent-stripped --from main
riffbox draft new agent-lifted --from main
riffbox draft new agent-cinematic --from main
```

CLI edits cover tracks and notes; `bpm`, `swing`, and `master` need a JSON patch. Define this
helper once in your shell:

```sh
patch() {
  bun -e '
const fs = require("node:fs");
const [file, patch] = process.argv.slice(1);
const p = JSON.parse(fs.readFileSync(file, "utf8"));
Object.assign(p, JSON.parse(patch));
fs.writeFileSync(file, JSON.stringify(p, null, 2) + "\n");
' "$1" "$2"
}
```

**`agent-stripped`** — no drums, 92 BPM, keys carrying the lead, more air:

```sh
riffbox track set Drums --mute --draft agent-stripped
riffbox track set Pad --volume 0.72 --draft agent-stripped
riffbox track set "Pluck lead" --instrument keys --volume 0.72 --pan 0.1 --draft agent-stripped
patch drafts/agent-stripped.json '{"bpm":92,"swing":0.08,"master":{"volume":0.88,"space":0.28}}'
```

**`agent-lifted`** — pushed tempo, brighter lead, tighter room:

```sh
riffbox track set Drums --volume 1 --draft agent-lifted
riffbox track set "Pluck lead" --instrument lead --volume 0.75 --draft agent-lifted
patch drafts/agent-lifted.json '{"bpm":112,"swing":0.18,"master":{"volume":0.9,"space":0.18}}'
```

**`agent-cinematic`** — slow, drumless, strings doubling the changes:

```sh
riffbox track set Drums --mute --draft agent-cinematic
riffbox track set Bass --mute --draft agent-cinematic
riffbox track add Strings --instrument strings --volume 0.7 --pan -0.15 --draft agent-cinematic
bun -e '
const chords = [[62, 65, 69], [58, 62, 65], [57, 60, 65], [55, 60, 64]];
const out = [];
for (let bar = 0; bar < 8; bar++) chords[bar % 4].forEach((pitch, i) => out.push({ pitch, start: bar * 4 + i * 0.02, length: 3.85, velocity: 0.5 + i * 0.03 }));
console.log(JSON.stringify(out));
' | riffbox notes import Strings - --draft agent-cinematic
patch drafts/agent-cinematic.json '{"bpm":84,"swing":0.1,"master":{"volume":0.86,"space":0.4}}'
```

Render each to its own file — all three drafts share the project name, so plain `render` would
overwrite the same `midnight-circuit-mix.wav` every time:

```sh
for d in agent-stripped agent-lifted agent-cinematic; do
  riffbox render --draft "$d" --mode mix --out "renders/$d-mix.wav" --json
done
riffbox show --draft agent-stripped
riffbox show --draft agent-lifted
riffbox show --draft agent-cinematic
```

In your hand-off, compare them in one or two lines each: tempo, what plays, length
(8 bars at 92 / 112 / 84 BPM ≈ 20.9 / 17.1 / 22.9 s plus tail), and what to listen for. Let the
human pick; accept only the one they choose.

### 4. Make a loopable 8-bar game cue and render stems + MIDI

*Build a complete cue from an empty folder: drums, bass, arpeggio, pad, at 124 BPM in C minor,
then export mix, stems, and MIDI in one pass.*

```sh
riffbox init level-one --empty --name "Level One" --bpm 124 --bars 8
cd level-one
riffbox track set Drums --volume 0.7
riffbox track set Keys --name Bass --instrument bass --volume 0.35
riffbox track add Arp --instrument pluck --volume 1 --pan 0.15
riffbox track add Pad --instrument pad --volume 0.8 --pan -0.12
```

Drums — a driving pulse with 16th hats, off-beat open hats, and a snare pickup in every fourth
bar (174 hits):

```sh
bun -e '
const out = [];
const hit = (pitch, beat, velocity = 0.8) => out.push({ pitch, start: beat, length: 0.25, velocity });
for (let bar = 0; bar < 8; bar++) {
  const b = bar * 4;
  hit(36, b, 0.95); hit(36, b + 1.5, 0.78); hit(36, b + 2.5, 0.88);
  hit(38, b + 1, 0.82); hit(38, b + 3, 0.85);
  if (bar % 4 === 3) { hit(38, b + 3.5, 0.5); hit(38, b + 3.75, 0.62); }
  if (bar % 4 === 0) hit(49, b, 0.55);
  for (let s = 0; s < 16; s++) {
    if (s === 14 && bar % 2 === 1) hit(46, b + s * 0.25, 0.42);
    else hit(42, b + s * 0.25, s % 4 === 0 ? 0.48 : s % 2 === 0 ? 0.36 : 0.26);
  }
}
console.log(JSON.stringify(out));
' | riffbox notes import Drums -
```

Bass — Cm, Ab, Eb, Bb roots (C2, Ab1, Eb2, Bb1 = 36, 32, 39, 34) in driving 8ths, octave pops
on the last 8th of each half-bar (64 notes):

```sh
bun -e '
const roots = [36, 32, 39, 34], out = [];
for (let bar = 0; bar < 8; bar++) {
  const b = bar * 4, r = roots[bar % 4];
  for (let s = 0; s < 8; s++) out.push({ pitch: r + (s === 3 || s === 7 ? 12 : 0), start: b + s * 0.5, length: 0.4, velocity: s % 2 === 0 ? 0.88 : 0.7 });
}
console.log(JSON.stringify(out));
' | riffbox notes import Bass -
```

Arp — 16th-note `pluck` ostinato over Cm (60 63 67 72), Ab (56 60 63 68), Eb (58 63 67 70),
Bb (58 62 65 70) (128 notes):

```sh
bun -e '
const chords = [[60, 63, 67, 72], [56, 60, 63, 68], [58, 63, 67, 70], [58, 62, 65, 70]];
const pattern = [0, 1, 2, 3, 2, 1, 2, 1];
const out = [];
for (let bar = 0; bar < 8; bar++) {
  const b = bar * 4, c = chords[bar % 4];
  for (let s = 0; s < 16; s++) out.push({ pitch: c[pattern[s % 8]], start: b + s * 0.25, length: 0.2, velocity: s % 4 === 0 ? 0.72 : 0.55 });
}
console.log(JSON.stringify(out));
' | riffbox notes import Arp -
```

Pad — one chord per bar, low voicings (24 notes):

```sh
bun -e '
const chords = [[48, 51, 55], [44, 48, 51], [51, 55, 58], [46, 50, 53]];
const out = [];
for (let bar = 0; bar < 8; bar++) chords[bar % 4].forEach((pitch, i) => out.push({ pitch, start: bar * 4 + i * 0.02, length: 3.8, velocity: 0.5 + i * 0.03 }));
console.log(JSON.stringify(out));
' | riffbox notes import Pad -
```

Export everything:

```sh
riffbox show
riffbox render --mode all --json
find renders -type f | sort
```

You should get 6 files:

```
renders/level-one-mix.wav              stereo 44.1 kHz / 16-bit, ~16.134 s (15.484 s of music + 0.65 s tail)
renders/level-one.mid                  format 1, 480 PPQ, drums on channel 10
renders/stems/level-one-drums.wav      pre-master stems, same length as the mix
renders/stems/level-one-bass.wav
renders/stems/level-one-arp.wav
renders/stems/level-one-pad.wav
```

Loop notes for the hand-off: the music is exactly 32 beats (15.484 s at 124 BPM), but the WAV
keeps a 0.65 s tail so releases and echo ring out — trim at 15.484 s (or crossfade) if the game
engine needs a sample-exact loop, or sequence the MIDI/stems and loop them in-engine. Stems
are pre-master (no master volume, space, or soft clip), so they sum to the mix only
approximately; re-apply your own glue when remixing. MIDI notes are straight — swing is not
baked in. Tell the person where the files are and that `renders/` is disposable.

## Working on riffbox

- `bun install && (cd ui && bun install)` once, then `bun run check` (typecheck and tests) before
  you commit.
- `ui/dist` is committed so a fresh clone runs without a build. After changing `ui/`, run
  `bun run build:ui` and commit the result with it. Never commit `renders/`.
- Put song logic in `src/core`. `cli.ts`, `mcp.ts` and `server.ts` should stay thin.
- Rendering must stay deterministic: no clocks, no unseeded randomness.
- Update [docs/CLI.md](docs/CLI.md) and [docs/FORMAT.md](docs/FORMAT.md) when commands, tools or
  fields change. FORMAT.md also explains how to add a preset, drum voice or field.
