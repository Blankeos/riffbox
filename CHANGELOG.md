# Changelog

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
- **Bundled example**: `examples/midnight-circuit` (plus a `night` draft) and `riffbox init`.
