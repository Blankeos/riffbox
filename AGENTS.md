# AGENTS.md — notes for AI agents

You are an AI agent landing in a **riffbox** song folder (or the riffbox repo). riffbox is a
tiny DAW that lives in a folder: one song is `song.json`, plus drafts, WAV takes, and renders.
Humans use the studio UI (including the drafts board and project switcher); you use the CLI, MCP
tools, or the JSON files directly. This file
tells you how to be useful without stepping on the human's work.

## 🚀 Handed this repo? Install first

If you are an agent asked to make music with riffbox and the `riffbox` CLI is not on PATH yet,
do this yourself — don't ask the human to set it up. First check `riffbox version`. If that
fails, run (Bun 1.3+; no `bun install` needed, `ui/dist` is prebuilt):

```sh
git clone https://github.com/Blankeos/riffbox.git ~/riffbox
cd ~/riffbox && bun link
riffbox version
```

Already have a checkout? Just run `bun link` inside it. If `riffbox` still isn't found, `~/.bun/bin`
isn't on PATH: call `~/.bun/bin/riffbox` or `bun run ~/riffbox/src/cli.ts …` instead. Do not try
`bunx riffbox` — it isn't published to npm.

Then create a song folder (outside the riffbox checkout, or beside the project's assets if it
should live in that repo) and work in drafts:

```sh
riffbox init music/<game-or-song> --name "Battle Theme" --bars 16   # or --empty
cd music/<game-or-song>
riffbox draft new agent-first-pass --from main
```

Studio UI is prebuilt in `ui/dist` — only run `bun run build:ui` if you're changing the UI.
The human opens `riffbox studio` in the song folder to audition your drafts. When you're done,
render a mix (`riffbox render --draft <name> --mode mix --json`), run `riffbox earshot`, and
tell the human which drafts to listen to and what to listen for. Keep going; make several drafts
if choices matter.

## 📂 What's in a song folder

```
song.json              the song the human hears and accepts
drafts/<name>.json     complete alternate versions — where your ideas belong
audio/*.wav            source takes referenced by clips
renders/               output: mix WAV, stems/, .mid   (disposable, safe to overwrite)
```

First moves, every time:

```sh
riffbox show                 # human summary of song.json
riffbox show --json          # full normalized project
riffbox draft list --json    # what drafts exist (yours and the human's)
riffbox notes ls <track> --json
```

If you're not in the song folder, add `--dir /path/to/song` to every command (or set
`RIFFBOX_DIR`). File arguments to `take add`, `take store`, `analyze`, `import`, `import-midi`,
and `earshot` resolve from your shell's current directory, not `--dir` — use absolute paths. Full format reference:
[`docs/FORMAT.md`](docs/FORMAT.md); full CLI reference: [`docs/CLI.md`](docs/CLI.md).

## 🧭 Rules of the house

1. **Read before you write.** Load the song and drafts first. Check BPM, `beatsPerBar`, `bars`,
   existing track names and IDs, and the key. Never assume a track called "Drums" exists or is
   the only one.
2. **Work in drafts. Don't touch `song.json` unless the human asked.** Create your own draft
   with a clear name — prefix it `agent-` (`agent-groove`, `agent-pad-answer`,
   `agent-stripped`). Draft names: 1–48 chars, letters/digits/`. _ -`, starting with a letter or
   digit. Don't edit drafts you didn't create (ask, or copy into a new draft).
3. **Accept only when asked.** `riffbox draft accept <name>` overwrites `song.json`. The human
   accepts in the studio, or tells you to. Accepting leaves the draft file behind.
4. **Add, don't erase.** When building on the human's work, preserve their tracks, notes, and
   takes. Add new tracks or new notes; rewrite a human part only when the task says so, and
   then only inside your draft.
5. **Don't add a second track with the same name.** Name lookup is by unique case-insensitive
   name; two "Bass" tracks make `Bass` ambiguous. If a track exists, edit it; if not, pick a
   distinct name.
6. **Verify by rendering.** After meaningful edits run `riffbox render --draft <name> --mode mix
   --json` and confirm a file was produced. Run `riffbox show --draft <name>` to confirm track
   and note counts. You can't listen, so check what you can: notes inside `bars × beatsPerBar`,
   sane velocities, no missing-audio warnings, and BPM played back through your own reasoning.
   Say plainly what you changed and what to listen for.
7. **Refresh before writing.** Saves are whole-file. The human may be editing in the studio at
   the same time (the studio auto-reloads files you write, and its saves can land after your
   read). Re-read right before you write, keep read→write short, and don't hold a draft across
   long pauses.
8. **Humility about hums.** Detected melody notes from a hummed take are a rough first pass —
   expect split or merged notes, stray grace notes, and velocities near 1. Treat the human's
   recording as the reference, clean or rewrite the melody track only when asked, and never
   delete the raw audio take.
9. **Keep it portable.** Only relative audio basenames in `audio/`, no absolute paths, no
   secrets or machine-specific junk in song files.

## 🛠 Three ways to edit

### CLI with `--json` (recommended)

The CLI validates inputs, normalizes the project, and writes atomically. Add `--draft <name>`
to target a draft; omit it for `song.json`. `--json` gives you the result (errors always exit 1
with a plain-text `riffbox: …` line on stderr).

```sh
riffbox draft new agent-groove --from main
riffbox track add Lead --instrument lead --volume 0.8 --pan 0.2 --draft agent-groove
riffbox notes import Lead - --draft agent-groove <<'JSON'
[{"pitch":"D4","start":0,"length":0.5,"velocity":0.8}]
JSON
riffbox render --draft agent-groove --mode mix --json
```

`notes import` **appends** notes; `notes set` **replaces** all notes on a track. Both assign
fresh IDs and ignore any IDs in the input. `notes add` appends a single note.

### MCP tools

`riffbox mcp` (add `--dir <song>`), configured in your client — see the README for the JSON.
Tools take a `draft` argument; omit it to edit `song.json`. They are convenient for structured
edits, but they don't cover everything: no individual note delete, no BPM/swing/master edits,
no `--out` path. Use the CLI or direct JSON for those.

### Direct JSON edits

Sometimes the simplest path — especially for `bpm`, `swing`, `master`, `bars`, pruning notes,
or generating parts programmatically. Read `song.json` or `drafts/<name>.json`, change it, write
it back, then validate with `riffbox show --draft <name>`. The normalizer fills defaults, clamps
ranges, drops unknown fields, and rejects unknown instruments on the next load/save.

```sh
# patch any top-level fields (bpm, swing, bars, key, master, name, notes)
bun -e '
const fs = require("node:fs");
const [file, patch] = process.argv.slice(1);
const p = JSON.parse(fs.readFileSync(file, "utf8"));
Object.assign(p, JSON.parse(patch));
fs.writeFileSync(file, JSON.stringify(p, null, 2) + "\n");
' drafts/agent-groove.json '{"bpm":96,"swing":0.16,"master":{"volume":0.9,"space":0.3}}'
riffbox show --draft agent-groove
```

Prefer the CLI for adding tracks/notes (IDs, validation, normalization are handled for you).

## 🎼 Format cheat sheet

Everything is in **beats**; a quarter note is 1 beat; a 4/4 bar is 4 beats. Song length is
`bars × beatsPerBar`, render buffer adds a 0.65 s tail. Read the [full format](docs/FORMAT.md)
before doing anything unusual.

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

| Preset | Character | Reach for it for |
| --- | --- | --- |
| `keys` | Warm electric piano (default) | Chord beds, soft stabs, rounded melody |
| `bass` | Rounded saw with sub | Roots in octave 1–2 (MIDI 28–45) |
| `lead` | Bright square, gentle vibrato | Hooks and solos above C4 |
| `pad` | Slow detuned saws, long attack/release | Whole-bar chords; start it right on the bar |
| `pluck` | Short bright picked note | Arps, ostinatos, plucky hooks |
| `bell` | Glassy FM chime | Sparse high accents and countermelodies |
| `strings` | Slow bowed ensemble | Swells and warm sustained chords |

**Quantize and groove idiom.**

- 16th grid = `0.25` beats, 8th = `0.5`, quarter = `1`, bar (4/4) = `4`. Triplets: use multiples
  of `0.333` / `0.667` (values round to 3 decimals). The studio snap menu offers 1/4, 1/8, 1/16,
  1/32 for synth notes.
- Put kick/snare on the grid; leave swing to `project.swing` rather than hand-nudging off-beat
  8ths. Only off-beat 8ths (`x.5`) are swung.
- Humanize gently when asked for feel: nudge starts by ±0.01–0.03 beats, vary velocities by
  ±0.05–0.1. Keep the downbeat and snare on the grid so the groove still reads.
- Leave room: notes that overlap the next chord tone on a pad are fine; bass lines sound
  cleaner with 0.05–0.15 beat gaps before the next strong beat.

**Level guides** (from the demo and the renderer's headroom):

- Kick .85–.95 · snare/clap .72–.85 · closed hats .28–.38 on off-beats and .42–.52 on beats ·
  open hat .40–.48 · ghosts .25–.4
- Bass .72–.90 · chords/pad .48–.62 per note · lead/pluck .65–.85 · bell .40–.55
- Track volumes: drums .90–.95, bass .90–.95, pad .70–.80, lead .80–.85, bell .55–.65
- Pan: kick/bass/snare centre; pad −0.10..−0.15; lead +0.15..+0.25; bells +0.2
- Master: volume .86–.92, space .15–.30 (more only for sparse pad/bell arrangements)
- Watch solos: a soloed track silences every non-soloed track in render and stems. Clear
  `solo` when you're done; don't leave a track muted unless that's the point of the draft.

Demo song reference: `Midnight Circuit` is D minor at 100 BPM, 8 bars, chords **Dm – Bb – F –
C** (roots D2 = 38, Bb1 = 34, F2 = 41, C2 = 36). Its `night` draft is 88 BPM with the same
chords and no drums.

## 🧰 CLI quick reference

Add `--draft <name>` to edit a draft, `--json` for machine output, `--dir <song>` if not in the
song folder. Run `riffbox --help` for the built-in summary; [`docs/CLI.md`](docs/CLI.md) has
flags, output shapes, and edge cases. `riffbox` below means the linked binary (or
`bun run /path/to/riffbox/src/cli.ts`).

| Command | Does |
| --- | --- |
| `init [folder] [--empty] [--name] [--bpm] [--bars]` | New song folder. Default = 8-bar demo + `night` draft; `--empty` = Drums + Keys skeleton at 104 BPM. |
| `studio [--port 4173] [--no-open]` | Local studio at `127.0.0.1:4173`. |
| `show [--draft] [--json]` | Summary, or full project JSON. |
| `track ls` / `track add <name> [--kind] [--instrument] [--volume] [--pan] [--color]` | List / append a track. |
| `track set <track> [--name] [--instrument] [--volume] [--pan] [--color] [--mute\|--unmute] [--solo\|--unsolo]` | Update a track. |
| `track rm <track>` | Remove a track (audio files stay). |
| `notes ls <track>` | List notes. |
| `notes add <track> --pitch P [--start] [--length] [--velocity]` | Append one note (pitch name or MIDI number). |
| `notes import <track> <file\|->` | Append notes from a JSON array (fresh IDs). |
| `notes set <track> <file\|->` | Replace all notes on a track. |
| `notes rm <track> <note-id>` / `notes clear <track>` | Delete one note / all notes. |
| `draft list` / `draft new <name> [--from main\|<draft>]` / `draft show <name>` / `draft accept <name>` / `draft rm <name>` | Draft lifecycle. |
| `render [--draft] [--mode mix\|stems\|midi\|all] [--out <path>] [--json]` | Write `renders/<slug>-mix.wav`, `renders/stems/<slug>-<track>.wav`, `renders/<slug>.mid`. |
| `earshot [file.wav] [--draft] [--target-lufs -14] [--json]` | Listen & critique: LUFS, peaks, stereo, bands, key/tempo, loop seam, stems + checklist. |
| `take add <file.wav> [--name Voice] [--quantize 0.25] [--draft]` | Store WAV, detect melody, append `<Name> take` + `<Name> melody`. |
| `take store <file.wav> [--name take]` | Copy WAV into `audio/` only. |
| `analyze <file.wav> [--bpm 100] [--quantize 0.25] [--json]` | Read-only pitch analysis. |
| `import <file.wav> [--name Clip] [--draft]` | Add a plain audio clip track (no pitch analysis). |
| `import-midi <file.mid> [--keep-tempo] [--draft]` | Append tracks from a Standard MIDI File. |
| `instruments [--json]` | List presets, kit, drum voices. |
| `mcp [--dir]` | MCP server over stdio. |
| `version` | Print version. |

Gotchas worth remembering: `track` accepts an ID or a unique case-insensitive name; `notes
import/set` always mint new IDs; `--out` only works with single-file modes (`mix` or `midi`) —
`--mode all` rejects it; the CLI's `render --json` includes `warnings: [...]` when audio files
are missing (human mode prints them to stderr); `analyze` defaults to 100 BPM, not the song's BPM
(MCP `riffbox_analyze_audio` defaults to the song's BPM).

## 🔧 MCP tools

`riffbox mcp` speaks MCP over stdio (protocol `2024-11-05`). Arguments marked `?` are optional;
`draft` means "edit a draft instead of `song.json`". `file` arguments should be absolute paths.

| Tool | Arguments | Notes |
| --- | --- | --- |
| `riffbox_show` | `draft?` | Full normalized project JSON. |
| `riffbox_list_drafts` | — | `[{ name, title, bpm, tracks, notes, mtimeMs }]`, newest first. |
| `riffbox_create_draft` | `name`, `from?` | Copy `main` (default) or a draft into a new draft. |
| `riffbox_accept_draft` | `name` | Overwrite `song.json` with the draft. Only when asked. |
| `riffbox_delete_draft` | `name` | Delete a draft file. |
| `riffbox_add_track` | `name`, `kind` (`synth`\|`drums`\|`audio`), `instrument?`, `volume?`, `pan?`, `color?`, `draft?` | Appends a track; defaults `keys` / `studio`. |
| `riffbox_set_track` | `track`, `name?`, `instrument?`, `volume?`, `pan?`, `mute?`, `solo?`, `draft?` | `mute: false` / `solo: false` clears the flag. |
| `riffbox_remove_track` | `track`, `draft?` | Removes a track. |
| `riffbox_add_notes` | `track`, `notes: [{pitch, start, length, velocity?}]`, `draft?` | **Appends** — calling twice with the same array duplicates notes. |
| `riffbox_set_notes` | `track`, `notes: [...]`, `draft?` | Replaces all notes on the track. |
| `riffbox_clear_notes` | `track`, `draft?` | Empties a track. |
| `riffbox_render` | `mode?` (`mix`\|`stems`\|`midi`\|`all`), `draft?` | Renders into `renders/` at 44.1 kHz; returns `{ files: [{ kind, path }] }`. |
| `riffbox_analyze_audio` | `file`, `bpm?`, `quantize?` | Read-only analysis (defaults to the song BPM). |
| `riffbox_add_take` | `file`, `name?`, `quantize?`, `draft?` | Stores take, detects melody, appends `<Name> take` + `<Name> melody`. |
| `riffbox_import_midi` | `file`, `keepTempo?`, `draft?` | Appends tracks from a local `.mid` file (uses file tempo unless `keepTempo`). |
| `riffbox_earshot` | `file?`, `targetLufs?`, `draft?` | Render in memory and critique: loudness/peaks/stereo/bands/key/tempo/loop/stems + checklist. |
| `riffbox_place_note` | — | Reference only: note naming, units, presets, drum map. It does **not** place a note. |

## 🍳 Recipes

All recipes assume you're inside the song folder. The demo commands work on a song created
with `riffbox init demo` (the 8-bar, 100 BPM "Midnight Circuit" with its `night` draft).

### 1. Add a drum and bass groove to an existing draft

*The human's draft `night` is pad, keys, plucks, and bells with no drums and a plain bass. Add
a swung boom-bap groove and a rounder bass line — in your own copy.*

```sh
riffbox show --draft night                      # 88 BPM, 4/4, 8 bars, tracks: Bass, Pad, Pluck lead, Bell glints
riffbox draft new agent-groove --from night     # your copy; the human's draft stays untouched
riffbox track add Drums --kind drums --volume 0.9 --draft agent-groove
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
riffbox show --draft agent-groove        # Drums 112 notes, Bass 32 notes, plus the human's Pad/Pluck/Bell
riffbox render --draft agent-groove --mode mix --json
```

Tell the human: draft `agent-groove` is ready — boom-bap kit, kick-kick-snare with ghost notes
and open-hat lifts, octave-jumping bass in D minor, and the project's `swing: 0.2` doing the
shuffle automatically. Ask them to open `agent-groove` in the studio's Drafts list and press
play; they accept it themselves (or ask you to run `riffbox draft accept agent-groove`).

### 2. Answer a hummed melody with chords

*The human hummed in the studio (or you ran `riffbox take add hum.wav --name Hum`). There are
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
  with the human's `key` field if present.
- Choose one diatonic triad per bar or half-bar (or where the strong melody notes change), and
  put the melody's strong note inside the chord if you can.

Create your draft from whatever holds the take, add a pad, and write the chord tones:

```sh
riffbox draft new agent-pad-answer --from main   # if the human hummed inside a draft, use --from <that draft>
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
human's project) — for instance replace it with the intended melody via `riffbox notes set "Hum
melody" - --draft agent-pad-answer` — and always keep the raw `Hum take` track. Rendering the
mix overwrites `renders/<slug>-mix.wav`; if you want to keep the before-state, render the
untouched song first with `--out renders/before-answer.wav`.

Report the chord chart per bar (chord names + where the changes land) and the draft name. Ask
the human to audition it against their hum.

### 3. Create three named arrangement drafts and render them

*Give the human three directions to choose from, each a full copy of the main song with one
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
riffbox track set Keys --name Bass --instrument bass --volume 0.9
riffbox track add Arp --instrument pluck --volume 0.8 --pan 0.15
riffbox track add Pad --instrument pad --volume 0.7 --pan -0.12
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
' | riffbox notes import Drums - --json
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
' | riffbox notes import Bass - --json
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
' | riffbox notes import Arp - --json
```

Pad — one chord per bar, low voicings (24 notes):

```sh
bun -e '
const chords = [[48, 51, 55], [44, 48, 51], [51, 55, 58], [46, 50, 53]];
const out = [];
for (let bar = 0; bar < 8; bar++) chords[bar % 4].forEach((pitch, i) => out.push({ pitch, start: bar * 4 + i * 0.02, length: 3.8, velocity: 0.5 + i * 0.03 }));
console.log(JSON.stringify(out));
' | riffbox notes import Pad - --json
```

(The `--json` on those imports prints the track's whole notes array; drop it or pipe to
`/dev/null` if you don't need it.) Export everything and verify:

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
baked in. Tell the human where the files are and that `renders/` is disposable.

## 🤝 Hand-off checklist

When you stop, leave a short note for the human:

- **What you did** — draft name(s), tracks added or changed, tempo/key/meter, sections.
- **What to listen for** — the idea in one sentence per draft.
- **Where the files are** — `drafts/<name>.json`, rendered WAV paths.
- **What you need from them** — audition and accept (`riffbox draft accept <name>` or the
  Accept button in the studio's Drafts list), or a direction to iterate.

Don't accept your own drafts, don't delete the human's drafts or tracks, and don't leave solos
or mutes behind in `song.json`.


## 👂 Listen back with earshot (do this in a loop)

Don't stop after writing notes — listen. Run `riffbox earshot [--draft <name>] --json` (or MCP
`riffbox_earshot`) to render the current mix in memory and critique it: LUFS loudness, peak/headroom,
crest/dynamics, DC offset, stereo balance & mono correlation, frequency-band energy, key/tempo
hints, loop seam/edge silence, per-track stem levels and a pass/warn/fail checklist. The full
guide and a fixes cheat-sheet live in **`skills/earshot/SKILL.md`**.

Loop: **draft idea → render/earshot → fix the worst warning → listen again → accept only the
best take**. Typical fixes: boomy/low-end heavy → lower bass/drums, move bass up an octave or
switch to pluck; dull → add pluck/lead/bell or hats; quiet → raise master/layer; clipping → lower
the loudest stem/master; loop clicks → match edges or fade the tail. Also trust taste: a dark pad
or heavy sub can be the intent — say so.

While the studio is open, your CLI/MCP/file edits appear live in the **Activity** drawer (source
`agent / file`), drafts update in the sidebar, and playback hot-swaps in place — no reload. Use
small, clearly-named drafts (`warmer-pad`, `halftime-drums`) so the human can audition and accept
them easily.

## 🛠 Working on riffbox itself

If you're changing the riffbox code instead of a song: read [README.md](README.md) (Development)
and [docs/FORMAT.md](docs/FORMAT.md) (Extending the format). Run `bun run check` (typecheck +
tests) and `bun run build:ui` after UI changes; never commit generated `renders/`. The built
`ui/dist/` IS committed so a fresh clone's `riffbox studio` works without a build step — rebuild it
(`bun run build:ui`) and include it in the same commit whenever `ui/` changes. Keep the format
deterministic and filesystem-first, update docs when the CLI, MCP
tools, or format change, and follow the existing style in `src/` and `ui/src/`.
