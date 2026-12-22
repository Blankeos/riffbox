# riffbox CLI reference

Complete reference for the `riffbox` command (v0.1.0). New here? Start with the
[README quick start](../README.md#-quick-start). For the project format, see
[docs/FORMAT.md](FORMAT.md); for agent workflows and worked recipes, see
[AGENTS.md](../AGENTS.md).

```sh
riffbox <command> [subcommand] [args] [flags]
```

Install the command with `bun link` from a clone of this repo, or replace `riffbox` with
`bun run /path/to/riffbox/src/cli.ts` in any example. `riffbox --help` prints a summary.

---

## 🌐 Global flags and conventions

Flags can appear anywhere after `riffbox` (before or after the command), as `--flag value` or
`--flag=value`. `--` ends flag parsing; everything after it is positional.

| Flag | Applies to | Meaning |
| --- | --- | --- |
| `--dir <folder>` | all commands | Song folder. Default: `$RIFFBOX_DIR`, else the current directory. (`init` with no folder argument uses the current directory.) |
| `--draft <name>` | `show`, `track *`, `notes *`, `render`, `earshot`, `take add`, `import`, `import-midi` | Read/write `drafts/<name>.json` instead of `song.json`. |
| `--json`, `-j` | most commands | Print machine-readable JSON instead of the human summary. |
| `--help`, `-h` | all | Print help (same as running `riffbox` with no arguments). |
| `--stdin` | `notes import`, `notes set` | Read the JSON payload from stdin. The positional form `-` does the same. |
| `--no-open` | `studio` | Don't open a browser. |

Boolean-only flags (no value): `--json`, `--help`, `--no-open`, `--empty`, `--mute`,
`--unmute`, `--solo`, `--unsolo`, `--stdin`. Any other flag takes a value; if the next argument
is missing or starts with `--`, the flag is set to `true`.

**Output and errors.** Success prints to stdout, either human text or JSON with `--json`.
Failures always print one plain-text line to stderr prefixed with `riffbox:` (for example
`riffbox: No track "foo". Tracks: …`) and exit with status `1` — even when `--json` is set, so
check the exit code rather than trying to parse stderr as JSON. `studio` has no JSON mode.

**Track references.** Anywhere a command takes `<track>`, you can pass the track ID or its
name. Names match case-insensitively and must be unique; if two tracks share a name, use the ID.
The error message lists the available tracks.

**Note inputs.** In `--pitch` and JSON note arrays, pitch can be a MIDI number (`60`), a note
name (`C4`, `F#3`, `Bb2`, `E♭3`), or a numeric string. C4 = 60. `velocity` is clamped to
0.01–1; values default to `start: 0`, `length: 1`, `velocity: 0.8`.

**Song folder resolution.** `--dir` beats `$RIFFBOX_DIR` beats the current directory. File
arguments to `take add`, `take store`, `analyze`, `import`, `import-midi`, and `earshot` are
resolved relative to your shell's current directory, *not* `--dir` — pass absolute paths if you
are not standing in the song folder. Render result paths are absolute unless you pass a relative
`--out`.

---

## 🎬 Song lifecycle

### `riffbox init [folder]` (alias: `new`)

Create a new song folder with `song.json`, `drafts/`, `audio/`, and `renders/`.

```sh
riffbox init my-song                          # demo song "Midnight Circuit" + drafts/night.json
riffbox init my-song --name "Sketch" --bpm 112 --bars 8
riffbox init my-song --empty                  # empty 2-track skeleton
riffbox init my-song --empty --name "Sketch" --bpm 112 --bars 8
```

| Flag / arg | Meaning |
| --- | --- |
| `[folder]` | Target folder (created if missing). Default: `--dir`, else the current directory. |
| `--empty` | Skip the demo song. Creates a skeleton at `104` BPM with `bars` 8, key `C minor`, `master { volume: 0.9, space: 0.12 }` and two empty tracks: **Drums** (`drums/studio`, color `#EFD873`, volume 0.95) and **Keys** (`synth/keys`, color `#79DDB1`, volume 0.9). |
| `--name <title>` | Song name (default `"Untitled song"` with `--empty`; overrides the demo name otherwise). |
| `--bpm <n>` | Tempo; clamped to 30–300 when saved. |
| `--bars <n>` | Length in bars; clamped to 1–512 when saved. |

Without `--empty` it writes the 8-bar, 100 BPM demo **Midnight Circuit** (D minor, swing 0.12;
Drums, Bass, Pad, Pluck lead) plus a softer alternate draft `night` (88 BPM, no drums, bell
glints, more space).

Refuses to run if the folder already has `song.json` (`riffbox: <path> already exists…`).
`--json` prints `{ "ok": true, "dir": "<abs folder>", "project": { …project… } }`.

```sh
riffbox init my-song --empty --name "Night Drive" --bpm 118 --json
```

### `riffbox studio [--port 4173] [--no-open]`

Serve the studio UI and local API for the song folder on `http://127.0.0.1:<port>`.

- Requires `song.json` in the song folder; otherwise exits with `riffbox: No song.json in <dir>. Run \`riffbox init\` first, or pass \`--dir <song-folder>\`.`
- If the port is taken, tries `port + 1` (once).
- Opens your default browser unless `--no-open` is passed or `CI` is set.
- Prints the URL and song folder, then stays in the foreground until `Ctrl-C`.
- UI is prebuilt in `ui/dist/` (committed). After changing anything under `ui/src/`, run `bun run build:ui` (needs `bun install` in `ui/` once) and commit the new `ui/dist/`.
- The server watches `song.json`, `drafts/`, and `audio/` and pushes changes to open browsers (see [Extending](#-http-api-for-tinkerers) below for the API surface).

```sh
riffbox init my-song && cd my-song
riffbox studio --port 4173 --no-open     # → riffbox studio  →  http://127.0.0.1:4173
```

### `riffbox show [--draft <name>] [--json]`

Print a song summary (name, BPM, meter, bars/beats, then one line per track) or, with `--json`,
the full normalized project.

```sh
riffbox show --json
riffbox show --draft night --json
```

### `riffbox version`

Prints `riffbox <version>` from `package.json` (currently `riffbox 0.1.0`). Ignores `--json`.

---

## 🎛 Tracks

### `riffbox track ls` (aliases: `riffbox tracks`, `riffbox track`)

List tracks. Human output is the same summary as `show`; `--json` prints the tracks array.

### `riffbox track add <name> [flags]`

Append a track. Flags: `--kind synth|drums|audio` (default `synth`), `--instrument <id>`
(default `keys` for synth, `studio` for drums), `--volume <n>` (default 1; saved clamped
0–1.5), `--pan <n>` (default 0; saved clamped −1–1), `--color <css>` (default: next palette
color), `--draft <name>`. Unknown synth presets are rejected immediately.

`--json` prints the new track.

```sh
riffbox track add Lead --instrument lead --volume 0.8 --pan 0.2
riffbox track add "Bell Top" --instrument bell --draft agent-bells
```

### `riffbox track set <track> [flags]`

Edit an existing track. Flags: `--name <name>`, `--instrument <id>`, `--volume <n>`,
`--pan <n>`, `--color <css>`, `--mute`, `--unmute`, `--solo`, `--unsolo`, `--draft <name>`.
Values are normalized on save (volume 0–1.5, pan −1–1). For `synth` tracks the preset is
validated before saving; for `drums` tracks anything other than `studio` fails on save. `--json`
prints the updated track.

```sh
riffbox track set "Pluck lead" --volume 0.7 --pan 0.25
riffbox track set Drums --mute
riffbox track set Drums --unmute
riffbox track set Bass --instrument keys --draft softer
```

### `riffbox track rm <track>` (alias: `remove`)

Remove a track and its notes/clips from the project. Audio files in `audio/` are left alone.
`--json` prints `{ "ok": true, "removed": "<track id>" }`.

---

## 🎵 Notes

### `riffbox notes ls <track>` (aliases: `list`, command alias `note`)

List a track's notes. Human output: `<id>  <note-name>  start <beat>  len <beats>  vel <v>`.
Drum tracks show note names for their MIDI numbers (kick `36` prints `C2`) — use `--json` for
the raw notes array.

### `riffbox notes add <track> --pitch <pitch> [--start <beat>] [--length <beats>] [--velocity <0..1>]`

Append one note. `--pitch` is required; defaults are `--start 0`, `--length 1`,
`--velocity 0.8`. Invalid pitch, negative start, or non-positive length are errors. On drum
tracks, a pitch outside the kit is snapped to the nearest kit voice when the file is saved
(for example `--pitch 40` saves and reports `D#2` / pitch `39`). Both human and `--json` output
show the saved, snapped note.

```sh
riffbox notes add Keys --pitch C4 --start 0 --length 1 --velocity 0.8
riffbox notes add Drums --pitch 36 --start 0 --length 0.25 --velocity 0.95
riffbox notes add "Hum melody" --pitch F#3 --start 2.5 --length 0.5 --draft agent-chords
```

### `riffbox notes import <track> <file.json|-> [--stdin]`

Append notes from a JSON array of `{ "pitch", "start", "length", "velocity" }`. `pitch` may be a
name or MIDI number. Any `id` in the input is ignored — every imported note gets a fresh
`n-…` ID. The payload must be a JSON array; invalid notes fail the whole command. `--json`
prints the track's full notes array after import.

```sh
riffbox notes import Bass - --draft agent-groove <<'JSON'
[{"pitch":"D2","start":0,"length":0.9,"velocity":0.9}]
JSON

riffbox notes import Lead patterns/hook.json            # file form
```

### `riffbox notes set <track> <file.json|->`

Replace **all** notes on a track with the JSON array (same input format, fresh IDs). Useful for
rewriting a melody or clamping a whole part. `--json` prints the new notes array.

### `riffbox notes rm <track> <note-id>`

Delete one note by ID. Errors if that ID is not on the track. `--json` prints `{ "ok": true }`.

### `riffbox notes clear <track>`

Remove every note from a track. `--json` prints `{ "ok": true }`.

---

## 🗂 Drafts

Drafts are complete project files in `drafts/<name>.json`. Draft names must match
`^[a-z0-9][a-z0-9._-]{0,47}$` (letters, digits, `.`, `_`, `-`; up to 48 chars; start with a
letter or digit).

### `riffbox draft list` (aliases: `ls`, command alias `drafts`)

List drafts, newest first. `--json` prints:

```json
[{ "name": "night", "title": "Midnight Circuit", "bpm": 88, "tracks": 4, "notes": 128, "mtimeMs": 1797888347013 }]
```

### `riffbox draft new <name> [--from main|<draft>]`

Copy `song.json` (default, `--from main`) or another draft (`--from night`) to
`drafts/<name>.json`. Errors if the name is invalid or the draft already exists. The copy is
the normalized project at that moment; later edits to the source do not affect it. `--json`
prints the new draft's `DraftInfo` (same shape as `draft list` entries).

### `riffbox draft show <name>`

Print the draft summary, or the full normalized project with `--json`. Does not accept
`--draft`.

### `riffbox draft accept <name>`

Promote a draft to the main song: copies `drafts/<name>.json` over `song.json` (overwrites the
current main song). The draft file stays in `drafts/` until you remove it. `--json` prints the
accepted project. Ask the human before running this during collaborative work.

### `riffbox draft rm <name>` (alias: `remove`)

Delete `drafts/<name>.json`. Errors if it doesn't exist. `--json` prints `{ "ok": true }`.

---

## 📤 Rendering

### `riffbox render [--draft <name>] [--mode mix|stems|midi|all] [--out <path>] [--json]`

Render the song (or a draft) to `renders/` inside the song folder. Default mode: `mix`.

| Mode | Writes | Format |
| --- | --- | --- |
| `mix` | `renders/<slug>-mix.wav` | 44.1 kHz, 16-bit stereo WAV. Full song + 0.65 s tail. Includes master volume, space echo, soft clip. |
| `stems` | `renders/stems/<slug>-<track-slug>.wav` | 44.1 kHz, 16-bit stereo WAV per audible, non-empty track. Pre-master (no master volume/space/soft clip). |
| `midi` | `renders/<slug>.mid` | Standard MIDI File, format 1, 480 PPQ. Straight timing (swing not baked in). Audio tracks skipped. |
| `all` | all of the above | — |

`<slug>` comes from the song name (lowercase; non-alphanumerics → `-`; fallback `song`);
`<track-slug>` from the track name (fallback: track ID). Missing audio clips don't fail the
render: human mode prints `warning: audio/<file> is missing` to stderr, and `--json` adds a
top-level `warnings: ["audio/<file> is missing", …]` array when any are present.

`--out <path>` overrides the output path for the single-file modes (`mix` or `midi`). Stems
always go under `renders/stems/` (a `--out` with `--mode stems` is ignored). `--out` with
`--mode all` is rejected with an error (`--out works with a single mode …`).

`--json` prints:

```json
{
  "ok": true,
  "files": [{ "kind": "mix", "path": "/abs/song/renders/my-song-mix.wav" }],
  "warnings": ["audio/missing.wav is missing"]
}
```

`kind` is `"mix"`, `"stem"`, or `"midi"`. `warnings` is omitted when every referenced audio file
exists.

```sh
riffbox render
riffbox render --draft night --mode mix
riffbox render --mode stems --json
riffbox render --mode all
riffbox render --draft agent-bells --mode mix --out /tmp/agent-bells.wav
```

---

## 🎤 Audio, takes, and analysis

### `riffbox take add <file.wav> [--name Voice] [--quantize 0.25] [--draft <name>]`

The hum-to-notes pipeline. Decodes the WAV, stores it in `audio/`, pitch-analyzes it against
the song's BPM, and appends two tracks: `<Name> take` (audio, with the raw recording as one
clip at beat 0) and `<Name> melody` (synth `keys` with the detected notes). Existing tracks
are untouched. `--quantize` is the grid in beats (`0.25` = 16ths, `0` disables quantization).
`--draft` targets a draft instead of `song.json`. The file must be a WAV of at least 0.1 s.

`--json` prints:

```json
{
  "audioFile": "hum-5d1853.wav",
  "durationSec": 8.65,
  "notes": [{ "id": "n-…", "pitch": 54, "start": 2, "length": 1.5, "velocity": 0.51 }],
  "audioTrackId": "t-…",
  "melodyTrackId": "t-…"
}
```

```sh
riffbox take add ~/Desktop/hum.wav --name Hum --quantize 0.25
riffbox take add hum.wav --name Hum --draft agent-chords
```

### `riffbox take store <file.wav> [--name take]`

Copy a WAV into `audio/<slug>-<6 hex>.wav` without touching `song.json`. `--json` prints
`{ "file": "<stored filename>" }`. Handy for staging a file before referencing it from a clip.

### `riffbox analyze <file.wav> [--bpm 100] [--quantize 0.25] [--json]`

Read-only pitch analysis. Unlike `take add`, the default BPM is **100** (pass `--bpm` for your
song's tempo) and nothing is written to the song folder. Human output lists detected notes;
`--json` prints:

```json
{ "durationSec": 8.65, "bpm": 100, "quantize": 0.25, "notes": [ … ], "voicedFrames": 77, "totalFrames": 861 }
```

### `riffbox earshot [file.wav] [--draft <name>] [--target-lufs -14] [--json]`

Listen and critique. Without a file it renders the song (or `--draft`) in memory with the studio
renderer (including stems) and returns an `EarshotReport`; with a file it analyzes that WAV (or
any PCM WAV that `decodeWav` reads). Checks: headroom/clipping, LUFS loudness vs target, crest,
DC, stereo balance/phase, four spectral-balance heuristics, loop seam/edge silence, tempo sanity
(informational when the estimator disagrees) and per-stem peak/RMS. `--json` prints the full
report; human mode prints a readable summary, checklist and "fix first" line. See
[`skills/earshot/SKILL.md`](../skills/earshot/SKILL.md) for the listening workflow and fixes.

---

### `riffbox import <file.wav> [--name Clip] [--draft <name>]`

Add a plain audio track: decodes the WAV to measure its length, copies it into `audio/`, and
appends an audio track with one clip at beat 0 covering the whole file. No pitch analysis, no
editing of existing tracks. `--name` defaults to the filename without its extension. `--json`
prints `{ "trackId": "t-…", "file": "<stored filename>" }`.

### `riffbox import-midi <file.mid> [--keep-tempo] [--draft <name>]`

Parse a Standard MIDI File (format 0/1, PPQ timing) and append its note tracks. Channel 10
becomes a `studio` drum track; other channels become synth tracks with an instrument picked
from the MIDI program, and the first tempo event sets the song BPM unless `--keep-tempo` is
passed. Note timings are converted to beats. `--json` prints the added tracks and BPM.

---

## 🤖 MCP

### `riffbox mcp [--dir <folder>]`

Run a Model Context Protocol server on stdin/stdout (newline-delimited JSON-RPC 2.0) scoped to
one song folder (`--dir`, `$RIFFBOX_DIR`, or the current directory). No output other than
protocol messages is written to stdout, so it is safe to launch from an MCP client.

- Protocol version: `2024-11-05`.
- Methods: `initialize`, `notifications/initialized`, `notifications/cancelled`, `ping`,
  `tools/list`, `tools/call`. Unknown requests return JSON-RPC error `-32601`.
- Tool failures come back as a normal tool result with `isError: true` and the message text.
- `draft` arguments: omit (or pass `"main"`) to edit `song.json`; pass a draft name to edit
  `drafts/<name>.json`. `riffbox_create_draft`'s `from` defaults to `"main"`.
- Tools that take `file` (`riffbox_add_take`, `riffbox_analyze_audio`, `riffbox_import_midi`)
  resolve it against the server process's current directory — use absolute paths.

| Tool | Arguments | What it does | Returns |
| --- | --- | --- | --- |
| `riffbox_show` | `draft?` | Load and normalize a project. | Full project JSON. |
| `riffbox_list_drafts` | — | List drafts, newest first. | `DraftInfo[]` JSON. |
| `riffbox_create_draft` | `name`, `from?` ("main" or draft) | Copy main or a draft into a new draft. | `DraftInfo` JSON. |
| `riffbox_accept_draft` | `name` | Overwrite `song.json` with the draft. | Message text. |
| `riffbox_delete_draft` | `name` | Delete a draft file. | Message text. |
| `riffbox_add_track` | `name`, `kind` (`synth`\|`drums`\|`audio`), `instrument?`, `volume?`, `pan?`, `color?`, `draft?` | Append a track (`instrument` defaults to `keys` / `studio`). | New track JSON. |
| `riffbox_set_track` | `track`, `name?`, `instrument?`, `volume?`, `pan?`, `mute?`, `solo?`, `draft?` | Update fields by ID or name. `mute: false` / `solo: false` clears the flag. | Updated track JSON. |
| `riffbox_remove_track` | `track`, `draft?` | Remove a track. | Message text. |
| `riffbox_add_notes` | `track`, `notes: [{pitch, start, length, velocity?}]`, `draft?` | Append notes (fresh IDs; **no dedupe** — don't call twice with the same array). | Message with count. |
| `riffbox_set_notes` | `track`, `notes: […]`, `draft?` | Replace all notes on a track. | Message with count. |
| `riffbox_clear_notes` | `track`, `draft?` | Remove all notes from a track. | Message text. |
| `riffbox_render` | `mode?` (`mix`\|`stems`\|`midi`\|`all`), `draft?` | Render files into `renders/` (always 44.1 kHz; no `--out` equivalent). | `{ files: [{ kind, path }] }` JSON. |
| `riffbox_analyze_audio` | `file`, `bpm?`, `quantize?` | Pitch-analyze a WAV against the project BPM (unless `bpm` given). Read-only. | `{ bpm, durationSec, notes }` JSON. |
| `riffbox_earshot` | `file?`, `targetLufs?`, `draft?` | Render & critique the song/draft (or analyze a local WAV). | `EarshotReport` JSON. |
| `riffbox_add_take` | `file`, `name?`, `quantize?`, `draft?` | Store WAV, detect melody, append `<Name> take` + `<Name> melody` tracks. | `{ audioFile, durationSec, notes, audioTrackId, melodyTrackId }` JSON. |
| `riffbox_import_midi` | `file`, `keepTempo?`, `draft?` | Append tracks from a local `.mid` file (adopts its tempo unless `keepTempo: true`). | `{ ok, bpm, tracks: [{ id, name, kind, notes }] }` JSON. |
| `riffbox_place_note` | — | Reference lookup only (despite the name, it does **not** place a note). | JSON with note naming, units, synth presets, and the drum pitch map. |

There is no MCP tool to delete a single note, or to edit project-level fields like `bpm`,
`swing`, `bars`, or `master`. Use `riffbox_set_notes` to rewrite a track's notes, and the CLI
or direct JSON edits for the rest.

---

## 🔧 Other commands

### `riffbox instruments [--json]`

List the sound bank. Human output is one line per synth preset (`id  Name — blurb`). `--json`
prints:

```json
{
  "synth": [{ "id": "keys", "name": "Soft keys", "blurb": "Warm electric piano" }],
  "drums": [{ "id": "studio", "name": "Studio kit" }],
  "drumVoices": [{ "pitch": 36, "id": "kick", "name": "Kick", "short": "KICK" }]
}
```

### `riffbox help` / `riffbox --help` / `riffbox -h`

Print the command overview and exit. The help text lists the main commands; this document also
covers aliases and conveniences not shown in help (`tracks`, `drafts`, `note`, `new`, `remove`,
`ls`/`remove` subcommand aliases, `-j`, `--version`).

---

## 🌍 Environment variables

| Variable | Effect |
| --- | --- |
| `RIFFBOX_DIR` | Default song folder for commands that don't pass `--dir` or a folder argument (not used by `init` with no argument — it targets the current directory). |
| `RIFFBOX_PROJECTS_DIR` | Folder whose immediate subfolders the studio lists in the project switcher. Default: the parent folder of the song folder. |
| `CI` | When set, `riffbox studio` doesn't try to open a browser. |

---

## 🧪 Exit codes

| Code | Meaning |
| ---: | --- |
| `0` | Command succeeded. |
| `1` | Any error (bad flag value, missing song/draft/track, validation failure, unwritable path, etc.). Message on stderr as `riffbox: …`. |

`riffbox studio` runs until interrupted (`Ctrl-C` / SIGTERM), then stops cleanly.

---

## 🧰 Cheat sheet

```sh
# start
riffbox init my-song && cd my-song
riffbox studio --no-open

# inspect
riffbox show
riffbox show --json
riffbox draft list --json

# sketch in a draft (never touches song.json)
riffbox draft new agent-idea --from main
riffbox notes import Drums - --draft agent-idea <<'JSON'
[{"pitch":36,"start":0,"length":0.25,"velocity":0.95}]
JSON
riffbox render --draft agent-idea --mode mix --json

# promote when the human says so
riffbox draft accept agent-idea

# hum → notes
riffbox take add hum.wav --name Hum --draft agent-idea

# export
riffbox render --mode all
```

---

## 🔌 HTTP API for tinkerers

`riffbox studio` also exposes the local API the UI uses (bound to `127.0.0.1` only):

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok: true, name: "riffbox", dir }`. |
| `GET /api/state?draft=<name>` | `{ songDir, draft, project, main, drafts, activity, instruments }` for the studio. |
| `GET /api/board` | `{ songDir, main, mainMtimeMs, drafts }` where each draft includes its full `project`. |
| `GET /api/projects` | `{ root, current, projects }` — sibling song folders for the project switcher. |
| `POST /api/project` (body `{ dir }`) | Switch the server to another song folder inside the projects root. |
| `GET /api/events` | Server-Sent Events stream; pushes `change` (disk edits), `changed` (studio saves), `rendered`, `activity`, and `project` events. |
| `PUT /api/song` | Save a project to `song.json` (body = project JSON). |
| `PUT /api/draft/<name>` | Save a project to `drafts/<name>.json`. |
| `POST /api/draft` | Create a draft: `{ name, from }`. |
| `POST /api/draft/<name>/accept` | Promote a draft to `song.json`. |
| `DELETE /api/draft/<name>` | Delete a draft. |
| `POST /api/take?draft=&name=&quantize=` | Upload raw WAV bytes (`Content-Type: audio/wav`, max 60 MB) as a hummed take. |
| `POST /api/playback` | Render a project body to WAV at 32 kHz for in-browser playback. |
| `POST /api/render` | Render a project or draft to `renders/`: `{ draft?, project?, modes?: ["mix"\|"stems"\|"midi"\|"all"], sampleRate? }`. |
| `POST /api/earshot` | Listen & critique: `{ draft?, project?, targetLufs? }` → `EarshotReport`. |
| `GET /api/activity` | Recent activity events (studio edits + external file changes). SSE sends `{type:"activity", event}` live. |
| `GET /api/audio/<file>` | Serve a file from `audio/`. |
| `GET /api/renders/<path>` | Serve a file from `renders/`. |

The CLI and MCP server don't need this API; it exists for the studio and for scripts that want
live previews. See [src/server.ts](../src/server.ts).
