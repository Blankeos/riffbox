<div align="center">

# 🎛️ riffbox

### A tiny DAW that lives in a folder — for humans and agents.

One song is one folder: a readable `song.json`, a few WAVs, and drafts you can diff, commit, or zip.

[Quick start](#-quick-start) · [Studio](#-the-studio) · [Agents & MCP](#-working-with-agents) · [CLI](#-cli-at-a-glance) · [Format](docs/FORMAT.md) · [CLI reference](docs/CLI.md)

</div>

![riffbox studio — dark theme](docs/screenshots/studio-desktop.png)

---

## ✨ Why riffbox

- 📁 **Filesystem-first.** A song is a folder: `song.json`, `drafts/`, `audio/`, `renders/`. No database, no cloud, no backend. `git init` your song, diff a chorus, zip it to a friend.
- 🧑‍🤝‍🧑 **Built for humans *and* agents.** Agents sketch ideas in drafts through the CLI, MCP tools, or plain JSON. Nothing reaches `song.json` until you accept it. You audition, hum, scrub, and polish.
- 🎤 **Hum it, get notes back.** Sing or hum a melody into the studio; riffbox keeps the raw take as an audio clip and snaps the pitch to editable notes on the grid.
- 🔊 **What you hear is what exports.** No sample packs: every synth and drum is synthesized in code. Studio playback and exports run through the same deterministic renderer — same JSON and sample rate give the same samples. Output is 16-bit stereo 44.1 kHz WAV, stems, and MIDI.
- 👂 **Earshot listens back.** `riffbox earshot` (CLI, MCP, API, and the Export modal) renders the song in memory and critiques it — LUFS loudness, peaks/clipping, stereo balance, frequency bands, key/tempo hints, loop seams and per-track stem levels — with a checklist you or an agent can act on. See [skills/earshot/SKILL.md](skills/earshot/SKILL.md).
- ⚡ **Builds live while you watch.** It's the Helium loop, local: ask an agent to "make the drums half-time" or "add a warmer pad", and watch the draft appear and update in place. The server watches the folder, hot-swaps playback while it's running, and logs every edit from you and from agents on disk in the **Activity** drawer.
- 🏠 **Yours, locally.** `riffbox studio` serves the UI on `127.0.0.1` only. No accounts, no telemetry, no servers to run.
- 🪶 **Small stack.** Bun + TypeScript, SolidJS + Vite. The core, CLI, and MCP server have zero runtime dependencies, and the whole format fits on one page.

> **Status:** v0.1.0, format v1 — early and opinionated. APIs may still change.

---

## 🚀 Quick start

Requirements: [Bun](https://bun.sh) 1.3+ (tested on 1.4).

```sh
git clone https://github.com/Blankeos/riffbox.git
cd riffbox
bun link            # puts `riffbox` on your PATH; no install step needed (the studio UI is prebuilt in ui/dist)

cd ..               # keep your songs outside the riffbox checkout; sibling songs show up in the project switcher
riffbox init my-song     # demo song "Midnight Circuit" + a "night" draft
cd my-song
riffbox studio           # opens http://127.0.0.1:4173 (add --no-open to skip the browser)
```

No `bun install` is needed to run riffbox — only for tests, typechecking, and UI development.
If `riffbox` isn't found after `bun link`, open a new shell (or use `~/.bun/bin/riffbox` / `bun run /path/to/riffbox/src/cli.ts …`).
`bunx riffbox` does **not** work yet: riffbox isn't published to npm.

You now have a folder called `my-song`:

```
my-song/
├── song.json          # the song
├── drafts/night.json  # an alternate version, waiting to be auditioned
├── audio/             # WAV takes
└── renders/           # exported WAV / stems / MIDI
```

Prefer a blank page? `riffbox init my-song --empty --name "My Song" --bpm 112 --bars 8` gives you
a Drums track and a Keys track and nothing else. Run `riffbox --help` for every command, or
check [docs/CLI.md](docs/CLI.md).

💡 **Using an AI agent?** Point it at this repo and say:

> *Read the riffbox [AGENTS.md](https://github.com/Blankeos/riffbox/blob/main/AGENTS.md), install
> riffbox if it isn't on PATH (`git clone https://github.com/Blankeos/riffbox.git ~/riffbox && cd
> ~/riffbox && bun link`), and make the music for my game in `music/` using drafts. Render a mix,
> run earshot, and tell me what to audition.*

That's the whole setup. The agent installs the CLI, runs `riffbox init`, composes tracks/drums
in named drafts, renders WAV/MIDI, runs earshot critiques, and tells you what to listen to.
You open `riffbox studio` in that song folder, hit **Board** (or press `B`) to audition every
draft side by side, open one to tweak, and accept the one you like. [AGENTS.md](AGENTS.md) has
the rules, the format cheat sheet, and worked recipes.

---

## 🎛 The studio

`riffbox studio` serves a local SolidJS app backed by a tiny Bun server. It reads and writes the
same files you see on disk, so anything an agent (or you, in an editor) changes shows up in the
browser, and vice versa.

![riffbox studio — light theme](docs/screenshots/studio-light.png)

**▶️ Transport & song header.** Edit the song title, `bpm`, `bars`, and `key` in place. Back to
start, play/pause (`Space`), stop, and loop (`L`) sit in the top bar, with a `bar.beat`
readout. Undo / redo (`⌘Z` / `⇧⌘Z` on macOS, `Ctrl+Z` / `Ctrl+Y` elsewhere) cover your edits.
The status bar shows saved/rendering state and the song folder. Press Play and the server
renders a WAV with the same engine that powers exports; the browser just plays it back.

**🗂 Drafts & Board.** The sidebar lists **Song** (`song.json`) and every draft in `drafts/`.
Hover a draft to accept it or delete it; `+` makes a new draft from whatever you're viewing.
The **Board** button in the top bar (or `B`) opens a visual drafts board: every version as a card
with its arrangement preview, track chips and tempo/key info, an **Audition** button to render
and play it on the spot, **Open** to keep tweaking it in the studio, **Accept** to commit it as
the song, and **New draft** to branch one. While you're in a draft, a banner reminds you
*"edits stay here until you accept it"*. Nothing you try in a draft touches the main song until
then.

**📁 Projects.** One song = one folder. Keep songs as sibling folders (each with a
`song.json`); the project switcher next to the riffbox logo lists all of them, shows each title's
BPM/track count, and switches studio between them without restarting the server. The root
defaults to the parent folder of the song you opened (override with `RIFFBOX_PROJECTS_DIR`).

![drafts board](docs/screenshots/board.png)

**🎚 Tracks.** Select a track to mute/solo it, or add a new one: **Studio kit** drums, any
synth preset, or an audio track. The inspector edits the track's name, instrument, volume, and
pan, can duplicate or delete the track, and holds the song's master volume, `space` (the
tape-ish dotted-8th echo), `swing`, and a short **notes for collaborators** field.

**🎼 Arrangement & editor.** The top timeline shows lanes for every track — notes, drum hits,
audio clips with waveforms — and a playhead you can scrub to seek. Pick a track to open its
editor:

![piano roll](docs/screenshots/piano-roll.png)

- **Synth → piano roll.** Click to add a note, drag to move, double-click to remove. Snap
  selector (1/4, 1/8, 1/16, 1/32), zoom slider, `Delete` removes the selected note.
- **Keyboard-fast.** Press `?` (or the keyboard button in the top bar) for the full shortcut
  sheet. `Space` plays — after mouse clicks too; a button focused with `Tab` keeps `Space`/`Enter`
  for itself — `Home` returns to the start, `←`/`→` scrub by beat (`Shift` = bar), `1–9` jump to
  tracks 1–9, `0` jumps to track 10 and `Shift`+`1–9` to tracks 11–19, `↑`/`↓` cycle through all
  tracks, `M`/`S` mute/solo, `R` hums, `E` exports, `L` loops, `T` flips the theme, and `B` opens
  the drafts board (`Esc` takes you back). `⌘S` / `Ctrl+S` saves from anywhere, even while a
  field has focus. Select a note in the piano roll and use `←`/`→` to nudge by snap, `↑`/`↓` to
  transpose (`Shift` = octave), `Shift`+`←`/`→` to resize, `Tab`/`Shift`+`Tab` to move to the
  next/previous note, `D` to duplicate, and `Delete`/`Backspace` to remove; rapid edits of the
  same kind collapse into one undo step, and boundary nudges don't add empty history. `Esc`
  deselects the note, closes the activity drawer or exits a text field.

![keyboard shortcuts](docs/screenshots/shortcuts.png)
- **Drums → step grid.** One row per kit voice (kick, snare, clap, rim, closed/open hat, toms,
  crash, ride). Click cells to place or remove hits.
- **Audio → take cards.** Shows each clip's waveform, start beat, and length, with a shortcut
  to record another take.

**🎤 Hum a melody.** Hit **Hum** (`R`) and sing or hum one note at a time into your mic.

![hum modal](docs/screenshots/hum-modal.png)

The modal shows a live level meter, a rough pitch readout, and a timer. When you stop, riffbox
encodes the take, uploads it to the local server, and appends two tracks to the open song or
draft: **`Hum take`** (the raw recording as an audio clip) and **`Hum melody`** (a `keys` synth
track with the detected notes snapped to 1/16s). Detection is a first pass — see the
[audio takes notes](docs/FORMAT.md#-audio-takes-and-hum-analysis) — so polish the notes in the
piano roll, or tell an agent to clean them up and build around them.

**📤 Export & ears.** The **Export** modal renders real files into `renders/` next to
`song.json` with one click each: **Mixdown** (stereo WAV), **Stems** (a WAV per audible track),
and **MIDI** — then offers them for download. Same renders as `riffbox render`. Its **Earshot**
card listens to the current mix and shows the score, loudness, key/tempo hints and fixes.

![Earshot in the export modal](docs/screenshots/earshot.png)

**📡 Activity.** The pulse button in the top bar opens a live feed of edits — from the studio
and from files changing on disk (your agent). Drafts appear in the sidebar and playback
hot-swaps while it runs, no reload.

![Activity drawer](docs/screenshots/activity.png)

**🌗 Theme.** The sun/moon button flips between dark and light; your choice is remembered per
browser.

---

## 🤝 Working with agents

riffbox's whole reason for existing: agents are good at generating variations, and you're good
at knowing which one is right. So the folder is the shared workspace, and **drafts are the
handshake**.

```
 you  ── hum, audition, accept ──▶  song folder  ◀── draft, render, revise ──  agent
                                      │
                    song.json · drafts/*.json · audio/*.wav · renders/*
```

- **Agent → you.** The agent creates a draft (`riffbox draft new agent-groove --from main`),
  edits it, renders a WAV to check its work, and tells you what to listen for. You open the
  draft in the studio and press play. If you like it, accept it; if not, delete it or ask for a
  tweak.
- **You → agent.** You hum a melody in the studio. The take and detected notes are in the song
  folder a second later. The agent reads `Hum melody`, keeps your raw take, and drafts chords,
  bass, and a groove around it.
- **Nothing lands until you say so.** Agents never need write access to your main song — only
  drafts. The studio reloads from disk automatically, updates drafts live, hot-swaps playback
  while playing, and records each agent edit in the **Activity** drawer.
- **The Helium loop, local.** Talk to your agent the way you'd talk to a co-producer — *"make the
  drums half-time"*, *"add a warmer pad"*, *"try three basslines as drafts"* — and watch the
  studio change while you listen. riffbox supplies the files, live sync, drafts and **earshot**
  listening loop; any harness (Claude Code, Codex, crabcode, …) is the brain. There is no hosted
  AI backend and no account.

### 🔌 MCP setup

`riffbox mcp` is a zero-dependency MCP server over stdio, scoped to one song folder. Point
your client at it from inside the song folder:

**Claude Code** (`.mcp.json` in the song folder) and other JSON-configured clients:

```json
{
  "mcpServers": {
    "riffbox": { "command": "riffbox", "args": ["mcp"] }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.riffbox]
command = "riffbox"
args = ["mcp"]
```

If your client runs the server from somewhere else, pass the song folder explicitly:
`"args": ["mcp", "--dir", "/abs/path/to/my-song"]` (or set `RIFFBOX_DIR`). If you didn't run
`bun link`, launch it with Bun instead: `"command": "bun"`, `"args": ["run",
"/abs/path/to/riffbox/src/cli.ts", "mcp", "--dir", "/abs/path/to/my-song"]`.

The server exposes 17 tools: `riffbox_show`, `riffbox_list_drafts`, `riffbox_create_draft`,
`riffbox_accept_draft`, `riffbox_delete_draft`, `riffbox_add_track`, `riffbox_set_track`,
`riffbox_remove_track`, `riffbox_add_notes`, `riffbox_set_notes`, `riffbox_clear_notes`,
`riffbox_render`, `riffbox_analyze_audio`, `riffbox_add_take`, `riffbox_import_midi`,
`riffbox_earshot` (render + critique), and `riffbox_place_note` (a reference card for note
names, the drum map, and presets). No MCP? Agents can do the same things with the CLI and
`--json`, or by editing the JSON files directly.

### 💬 A sample exchange

> **You:** "Add a half-time drum groove and a round bass line under the verse, in a draft."
>
> **Agent:** *creates `agent-groove` from `night`, adds a Drums track, imports a boom-bap kit
> pattern and a new bass line, renders `renders/midnight-circuit-mix.wav`, and reports back:*
> "Draft `agent-groove` is ready — 88 BPM, swung 16ths with a ghost-note snare, octave-hopping
> bass on Dm–Bb–F–C. Open it in the Drafts list and press play. I kept your `night` draft
> untouched."
>
> **You:** *auditions it, then hits Hum (`R`) and hums an 8-bar melody.* "I hummed an idea over
> the top — the take's in the song now. Can you put chords under it?"
>
> **Agent:** *reads `Hum melody` with `riffbox notes ls "Hum melody" --json`, spots D–F–A and
> Bb–D–F, creates `agent-pad-answer` with a slow `pad` following the hum, and renders it.*
> "Draft `agent-pad-answer` adds a pad: Dm on bar 1, Bb on bar 2, repeating every two bars,
> plus your raw take left intact. The detected melody had a couple of stray grace notes — want
> me to clean them up?"
>
> **You:** "Yes, and lower the pad a touch. Then accept it."
>
> **Agent:** *tidies the melody in `agent-pad-answer`, drops the pad volume, re-renders, and
> runs `riffbox draft accept agent-pad-answer` because you asked.*

The full playbook — rules of the house, format cheat sheet, tool tables, and four tested
recipes (drum + bass groove, answering a hum with chords, three arrangement drafts, and a
loopable 8-bar game cue with stems and MIDI) — lives in **[AGENTS.md](AGENTS.md)**.

---

## ⌨️ CLI at a glance

Every command accepts `--dir <song>` (or `RIFFBOX_DIR`), most accept `--json`, and anything
that edits a song accepts `--draft <name>` to work on a draft instead of `song.json`.

| Command | What it does |
| --- | --- |
| `riffbox init [folder] [--empty] [--name] [--bpm] [--bars]` | Create a song folder (demo song, or an empty two-track skeleton with `--empty`). |
| `riffbox studio [--port 4173] [--no-open]` | Serve the studio on `127.0.0.1`. |
| `riffbox show [--draft <name>] [--json]` | Print the summary or the full normalized project. |
| `riffbox track add <name> [--kind synth\|drums\|audio] [--instrument <id>] [--volume] [--pan] [--color]` | Add a track. |
| `riffbox track set <track> [--name] [--instrument] [--volume] [--pan] [--color] [--mute\|--unmute] [--solo\|--unsolo]` | Change a track. |
| `riffbox track rm <track>` / `riffbox track ls` | Remove / list tracks. |
| `riffbox notes ls <track>` | List notes (`--json` for raw pitches and IDs). |
| `riffbox notes add <track> --pitch C4 --start 0 --length 1 [--velocity 0.8]` | Add one note. |
| `riffbox notes import <track> <file.json\|->` | Append notes from JSON (or stdin). |
| `riffbox notes set <track> <file.json\|->` | Replace all notes on a track. |
| `riffbox notes rm <track> <note-id>` / `notes clear <track>` | Remove a note / all notes. |
| `riffbox draft list` / `draft new <name> [--from main\|<draft>]` / `draft show <name>` | Inspect and create drafts. |
| `riffbox draft accept <name>` / `draft rm <name>` | Promote a draft to `song.json` / delete it. |
| `riffbox render [--draft <name>] [--mode mix\|stems\|midi\|all] [--out <file>]` | Write WAV / stems / MIDI into `renders/`. |
| `riffbox earshot [file.wav] [--draft <name>] [--target-lufs -14] [--json]` | Listen & critique: LUFS, peaks, stereo, bands, key/tempo, loop seam, stems + checklist. |
| `riffbox take add <file.wav> [--name Voice] [--quantize 0.25] [--draft <name>]` | Store a WAV take, detect its melody, add `<Name> take` + `<Name> melody` tracks. (`--name Hum` gives `Hum take` / `Hum melody`.) |
| `riffbox take store <file.wav> [--name take]` | Copy a WAV into `audio/` without editing the song. |
| `riffbox analyze <file.wav> [--bpm 100] [--quantize 0.25]` | Pitch-analyze a WAV without changing the song. |
| `riffbox import <file.wav> [--name Clip]` | Add a WAV as a plain audio clip track. |
| `riffbox import-midi <file.mid> [--keep-tempo] [--draft <name>]` | Append tracks from a Standard MIDI File (uses its tempo unless `--keep-tempo`). |
| `riffbox instruments [--json]` | List presets and drum voices. |
| `riffbox mcp [--dir <folder>]` | MCP server on stdio (17 tools including `riffbox_earshot`). |
| `riffbox version` | Print the version. |

`riffbox --help` prints the built-in summary; **[docs/CLI.md](docs/CLI.md)** documents every
flag, JSON output shape, and edge case.

---

## 📁 The song folder

```
my-song/
├── song.json              # current song (what Accept replaces)
├── drafts/<name>.json     # complete alternate projects (not diffs)
├── audio/<take>.wav       # source audio referenced by clips
└── renders/               # disposable output
    ├── my-song-mix.wav
    ├── my-song.mid
    └── stems/
        └── my-song-drums.wav
```

A project is one JSON document:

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
        { "id": "k-1", "pitch": 36, "start": 0, "length": 0.25, "velocity": 0.95 }
      ]
    }
  ]
}
```

- **Time is in beats** (a quarter note = 1 beat; 4/4 is the default meter).
- **Tracks** are `synth` (notes + a preset), `drums` (notes on the studio kit's pitch map), or
  `audio` (clips pointing at WAVs in `audio/`).
- **Drafts** use the exact same schema. Accepting a draft copies it over `song.json`.
- Everything is normalized on load and save: defaults filled, ranges clamped, IDs ensured.

📖 **[docs/FORMAT.md](docs/FORMAT.md)** is the complete reference: every field and limit, the
drum pitch map, preset recipes, hum analysis, how playback, stems, and MIDI are rendered, how
determinism works, and how to extend the format.

---

## 📤 Exports

`riffbox render --mode all` (or the studio's Export modal) writes three kinds of files:

| Export | Where | What you get |
| --- | --- | --- |
| **Mix** | `renders/<song>-mix.wav` | 44.1 kHz, 16-bit stereo. Whole song plus a 0.65 s tail for releases and echo. Master volume, `space`, and gentle soft-clip included. |
| **Stems** | `renders/stems/<song>-<track>.wav` | One stereo WAV per audible, non-empty track — pre-master (no master volume, `space`, or soft clip), so you can remix or drop them straight into a game engine. |
| **MIDI** | `renders/<song>.mid` | Standard MIDI File, format 1, 480 PPQ: tempo and time signature, one track per note track, drums on channel 10, straight timing (swing isn't baked in). |

- File names come from the song name (and track names), lowercased and dashed; `--out <path>`
  overrides the mix or MIDI path.
- Stems skip muted tracks (and non-soloed tracks while anything is soloed). The renderer is
  deterministic: same JSON + same sample rate → identical audio, every time.
- Studio playback renders the same arrangement at 32 kHz for a faster round-trip; exports are
  always 44.1 kHz.

---

## 🎹 Instruments

Everything is synthesized from math in [`src/core/instruments.ts`](src/core/instruments.ts) —
no samples to download, no plugins to install. Pick a preset per synth track in the inspector
or with `--instrument`:

| Preset | Name | Character |
| --- | --- | --- |
| `keys` | Soft keys | Warm electric piano — the default; good for chords and soft melodies. |
| `bass` | Analog bass | Rounded saw with a sine sub; low and round for roots in octave 1–2. |
| `lead` | Glass lead | Bright square lead with a touch of vibrato. |
| `pad` | Soft pad | Slow detuned saws; made for sustained chords. |
| `pluck` | Nylon pluck | Short, bright picked note for arps and hooks. |
| `bell` | FM bell | Glassy chime for sparse accents. |
| `strings` | Warm strings | Slow bowed ensemble for swells and chord beds. |

🥁 **Drum kit `studio`** — 11 synthesized voices on the `drums` track kind: kick (36), rim
(37), snare (38), clap (39), closed hat (42), low tom (45), open hat (46), mid tom (47), crash
(49), high tom (50), ride (51). The [drum pitch map](docs/FORMAT.md#-drum-pitch-map) has the
details.

---

## 🛠 Development

```sh
bun install             # dev dependencies (typecheck + tests); not needed just to run riffbox
(cd ui && bun install)  # studio UI dependencies (separate package.json + lockfile)
bun test                # core, CLI, MCP, and server tests
bun run typecheck       # tsc over the UI and the server/CLI/core
bun run check           # typecheck + tests
bun run build:ui        # rebuild ui/dist after changing the UI (ui/ has its own bun install)
bun run studio --dir my-song   # run the built studio against ./my-song
```

With a linked CLI, `riffbox studio` inside any song folder does the same. A fresh checkout has
no song at the repo root, so `bun run studio` there will ask you to `riffbox init` first.

**Layout**

```
src/
├── cli.ts            # `riffbox` command
├── server.ts         # local studio server + JSON/SSE API
├── mcp.ts            # MCP server over stdio
└── core/
    ├── types.ts      # project schema, drum voices, pitch helpers
    ├── project.ts    # load / normalize / save, drafts, takes, audio import
    ├── instruments.ts# synth presets + drum voice synthesis
    ├── render.ts     # deterministic mix + stems renderer
    ├── midi.ts       # Standard MIDI File export
    ├── pitch.ts      # YIN pitch tracking → notes
    ├── wav.ts        # WAV decode / encode / resample
    └── sample.ts     # demo song used by `riffbox init`
ui/                   # SolidJS + Vite studio (src/, components/, lib/)
test/                 # bun tests
docs/                 # FORMAT.md, CLI.md, screenshots/
AGENTS.md             # rules, cheat sheet, and recipes for AI agents
scripts/typecheck.ts  # tsc driver for the server/CLI/core side
```

CI runs `bun install`, `bun run typecheck`, `bun test`, and `bun run build:ui` on every push
and pull request ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Contributions are
welcome — keep the format deterministic and filesystem-first, and update docs when commands or
fields change.

---

## 🗺 Roadmap & ideas

Riffbox is small on purpose. Things that fit the folder-first, human-plus-agent spirit:

- More kits and synth presets, and a preset picker with macro controls (cutoff, attack, space per track).
- Per-track effects and automation curves in `song.json`.
- Tempo-aware audio clips (warping) so takes follow BPM changes.
- Smarter hum cleanup: a key-aware quantize pass that removes grace notes and merges splits before you see the melody.
- Chord/key detection and one-command "harmonize this draft" helpers.
- A loop-region export that trims the tail for seamless game loops.
- More export formats (24-bit WAV, FLAC/MP3) and MusicXML.
- MCP resources/prompts for the song format, and draft-diff tools for merging two agents' takes.

Nothing here is a promise — it's a direction. Issues and PRs are welcome.

---

## 📄 License

MIT © 2026 Carlo Taleon ([Blankeos](https://github.com/Blankeos)). See [LICENSE](LICENSE).
