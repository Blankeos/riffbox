# Changelog

## Unreleased

- **Drafts board** (`B` or the top-bar Board button): all versions as cards with arrangement
  previews, track chips, tempo/key info, one-click audition, open-in-studio, accept and delete,
  plus inline new-draft creation.
- **Project switcher**: pick sibling song folders straight from the top bar; the studio reopens
  that folder without restarting the server.
- **Agent quickstart**: `AGENTS.md` now starts with self-serve install (`bun install && bun link`)
  and project-creation steps; `CLAUDE.md` points to it and the README has a copy-paste prompt.
- **Studio visual refresh**: Instrument Sans + DM Mono bundled locally, a warmer
  botanical ink palette with a volt-lime signal accent in dark and olive in light, custom pill-track
  range sliders, restyled selects and inputs, grain overlay, refreshed track palette, logo and favicon.
- **Keyboard-fast editing**: `?` (or the top-bar keyboard button) opens a shortcut sheet. Nudge,
  transpose (Shift = octave), resize, duplicate (`D`) and delete selected notes from the keyboard;
  `1–9` jump to tracks, `↑`/`↓` cycle tracks, `←`/`→` scrub (`Shift` = bar), `M`/`S` mute/solo,
  `R` hum, `E` export, `L` loop, `T` theme, `Home` rewind.
- **Reliability sweep**: project switches validate the target before changing the active folder
  and reject malformed bodies cleanly; board load/error/retry, cancelable audition, focusable
  project menu; save-failure guards and draft-delete save races fixed; render/MCP args validated;
  MIDI unicode/format-0/audio-track fixes; earshot key/seam/warnings fixes; empty stems skipped;
  unique track names, `import-midi --keep-tempo`, 512-bar UI cap and loop re-enable fixed.
- **Keyboard audit**: `0` and `Shift`+`1–9` now reach tracks 10–19; `Tab`/`Shift`+`Tab` hop
  between notes while one is selected; `Esc` leaves the board, exits a focused text field, or
  closes panels; `⌘S`/`Ctrl+S` saves even inside a field. Mouse clicks no longer park focus on
  buttons/rows (so `Space` keeps playing), while keyboard-focused controls keep their native
  keys and sliders keep only their own navigation keys. Rapid arrow-key edits of the same note
  merge into one undo step, boundary nudges skip empty history, and resizing stops at the song
  end instead of pushing the note earlier. Shortcut sheet, status hints and README are updated
  and platform-aware.


## 0.1.0 — 2026-12-22

First public release. A local-first music studio that lives in a folder — for humans and agents.

- **Songs are folders**: readable `song.json`, `drafts/`, `audio/` takes, `renders/`. No backend,
  no database, no account.
- **Studio UI** (SolidJS + Vite, served locally by Bun): minimalist DAW with arrangement timeline,
  drag-to-edit piano roll, drum step grid, take cards with waveforms, transport with loop and
  scrub, inspector for instrument/volume/pan/mix, dark + light themes, undo/redo, keyboard shortcuts.
- **Hum-to-notes**: record a melody in the browser; YIN pitch detection turns it into editable notes
  snapped to the 1/16 grid, and the trimmed take is kept as an audio clip.
- **Deterministic synth engine**: seven synth presets + a synthesized studio drum kit, stereo render,
  ping-pong space effect, soft limiter. What you hear is what exports.
- **Exports**: 16-bit 44.1 kHz stereo WAV mixdown, per-track stems, Standard MIDI file.
- **Drafts for collaboration**: agents sketch ideas in named drafts; the human auditions, tweaks,
  and accepts into `song.json`. Files are watched live with SSE sync.
- **Agent-native**: zero-dependency CLI, stdio MCP server (16 tools), REST API and documented JSON
  format; `AGENTS.md` has recipes for common musical tasks.
- **Import**: WAV clips, hummed takes (CLI/MCP), Standard MIDI files (tracks, channels, programs,
  tempo).
- **Earshot listening loop**: `riffbox earshot` / `riffbox_earshot` / `POST /api/earshot` /
  Export modal — dependency-free audio critique (BS.1770-style LUFS, peaks/clipping, DC, stereo
  balance/phase, 8-band spectrum, key/tempo hints, loop seam, stem levels + checklist) and an
  `earshot` agent skill for compose → listen → revise loops.
- **Helium-style live collaboration**: SSE file watching with hot-swapped playback, drafts
  appearing live, automatic change summaries in an **Activity** drawer written by both the
  studio and external file edits, plus a built-in change log API.
- **Bundled example**: `examples/midnight-circuit` (plus a `night` draft) and `riffbox init`.
