# Changelog

## Unreleased

**Studio**

- New design, in dark and light: keys you can press, faders, and one screen for position, tempo and
  key. Anything raised can be pressed; anything lit is on. Every control has a name for screen
  readers, and motion stops when the system asks for less.
- Drum rows grow to fill the window, and louder hits stand taller. The piano roll has piano keys.
- Drafts board (`B`): see, play, open and accept every version in one place.
- Song menu: open sibling songs without restarting.
- Full keyboard control, including the piano roll and drum grid. Press `?` for the list.
- Changes made on disk no longer get overwritten. If you and an agent edit the same version, the
  studio asks which to keep. Loading the other version can be undone.
- Accepting a draft and deleting a track take one click and can be undone.
- Playback renders in the background, so the studio stays responsive, and repeated notes are reused.
- Fixed: clearing the tempo or length field no longer sets it to the minimum, scrubbing works when the
  timeline is scrolled, and the microphone is released when the Hum dialog closes.

**CLI, MCP and API**

- Unknown flags and missing flag values are errors. Notes without a pitch are too.
- `import-midi --keep-tempo` and `--version`.
- The studio tries 10 ports before giving up, and refuses requests from other sites.
- `PUT /api/song` and `PUT /api/draft/<name>` take `?base=<rev>` and answer `409` if the file changed.
- Two tracks with similar names no longer overwrite each other's stem.
- MIDI files with unicode names, format 0 or several programs import correctly.

**Earshot**

- Silent songs no longer crash it. Their dB values are `null`.
- The loop check measures where the song wraps, not the end of the echo tail.

## 0.1.0 — 2026-12-22

First public release. A small DAW that lives in a folder, for people and agents.

- Songs are folders: `song.json`, `drafts/`, `audio/`, `renders/`.
- Studio with a timeline, piano roll, drum grid, mixer controls, undo, and dark and light themes.
- Hum a melody and get editable notes.
- Seven synth presets and a drum kit, all synthesized in code.
- Export WAV mixes, stems and MIDI. Import WAV and MIDI.
- Earshot checks loudness, clipping, balance, key, tempo and loop seams.
- CLI and MCP server for agents, with drafts and live updates in the studio.
