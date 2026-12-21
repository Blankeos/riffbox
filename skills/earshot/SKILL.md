---
name: earshot
description: Listen to and critique a riffbox song, draft or WAV with `riffbox earshot` / MCP `riffbox_earshot` — loudness, peaks, stereo, frequency balance, loop seam, stems, key/tempo — then revise and repeat.
---

# Earshot — the listening loop

Composing is half the job; **listening back** is the other half. `earshot` is riffbox's built-in,
dependency-free audio critic. It runs the same deterministic renderer used for playback and
exports, then reports what a careful mix engineer would notice first — and turns it into a
short checklist you can act on.

## The loop

1. Make or change the music (prefer a **draft** so the main song stays untouched):
   - CLI: `riffbox draft new brighter`, `riffbox notes add ...`, `riffbox track set ...`
   - MCP: `riffbox_create_draft`, `riffbox_add_notes`, `riffbox_set_track`, ...
2. Render & listen:
   - `riffbox earshot --draft brighter` (human-friendly report)
   - `riffbox earshot --draft brighter --json` (machine-readable report)
   - MCP: `riffbox_earshot { "draft": "brighter" }`
   - A file: `riffbox earshot renders/my-song-mix.wav`
   - Target loudness: `--target-lufs -14` (default; try `-16` for game loops, `-23` for broadcast-ish).
3. Read the **Checklist** and **issues**, fix the biggest one or two things, and go back to 1.
4. When the report and your ears agree, `riffbox draft accept brighter` (or the studio's
   **Accept as song** button), then `riffbox render --mode all`.

You do not need to render files first to use earshot on a song or draft: it renders in memory
with the studio engine, including stems.

## Reading the report

Top-level fields (also in `--json`):

| Field | Meaning |
| --- | --- |
| `score` | 0–100 quick health: fails cost 25, warnings cost 8. Not a substitute for taste. |
| `integratedLufs` | ITU-R BS.1770-style K-weighted loudness with -70 LUFS absolute and -10 LU relative gates. Aim near `targetLufs` (-14 default). |
| `peakDbfs`, `clippedSamples` | Sample peak and full-scale sample count. Leave 1–2 dB headroom; clipping is a fail. |
| `rmsDbfs`, `crestDb` | RMS level and peak-to-RMS contrast. Crest under ~5 dB sounds squashed; over ~26 dB is very spiky. |
| `dcOffset` | Per-channel average. Above ~0.005 warns (check voice takes or synth bias). |
| `stereo.balanceDb`, `stereo.correlation` | Left/right RMS difference and mono compatibility. Balance > 3 dB leans; correlation < -0.15 is phasey. |
| `bands` | Energy share for 8 bands from sub (20–60 Hz) to air (12–20 kHz). |
| `key` | Krumhansl–Kessler estimate from chroma (`D minor`, etc.; relative major/minor ambiguity is normal). |
| `tempo` | Onset-autocorrelation BPM estimate; a rough estimate — can lock onto half/double time or a subdivision. For project analysis a mismatch is informational only. |
| `loop.startSilenceSec`, `endSilenceSec`, `seamDeltaDb`, `seamJump` | Edge silence and start/end wrap discontinuity for loops. |
| `stems` | Per-track peak/RMS (pre-master) and availability, so you can see which track dominates or is buried. |
| `checks` | `{ id, status: pass \| info \| warn \| fail, title, detail }` items. `issues` lists warn/fail only. |

### Critique checklist (what to ask yourself)

- **Levels:** Is the integrated loudness near the target? Any clipped samples? Is the peak
  leaving headroom? Is the crest factor giving the mix some life?
- **Balance:** Which stem is loudest/quietest? Does the spectral balance match the intent
  (bass-heavy for a club cue, light and airy for a menu loop)?
- **Space:** Is the stereo image centered or intentionally lopsided? Does it survive mono
  (correlation not negative)?
- **Edges & loops:** Does it start/end cleanly? If it loops, do the last and first 50 ms match in
  level and waveform without a click? Trim silence or add a tail/fade if needed.
- **Harmony & tempo:** Do the estimated key and tempo match the brief? (Treat estimates as hints,
  and check the actual notes/tracks.)
- **Taste:** The checklist is a smoke detector, not a judge. A dark pad or 70% sub energy can be
  exactly the point — say why in your reply/notes and move on.

### Turning findings into edits

| Finding | Try |
| --- | --- |
| Low end > ~65% / boomy | Lower bass/drum track volume, change bass preset (`bass` → keys/pluck for lightness), octave up, reduce kick density. |
| Thin / little low end | Add or boost a `bass` track, low tom/kick, or pad root notes. |
| Low-mids muddy (150–400 Hz too high) | Lighten pad voicings (higher inversions), drop pad volume, add a higher pluck/lead. |
| Dull / too little above 3 kHz | Use `pluck`/`lead`/`bell` on a lead line, add closed hats/ride, raise lead velocity. |
| Harsh / too bright | Lower hats/crash velocity or replace `lead` with `keys`/`pad`, drop high notes. |
| Quiet | Raise master/track volumes, add layers, or set `--target-lufs` appropriately. |
| Hot / clipped | Lower master volume, reduce bass/drums, check stems for the culprit. |
| Phase / lopsided | Re-center pan, reduce hard-panned duplicates, avoid inverted layers. |
| Loop seam click | Match edges (fade the tail, start on a clean downbeat) or render with a short tail for one-shots. |

## In the studio

The **Export** modal has an **Earshot → Listen** button that runs the same analysis on the
current project and shows the score, loudness, key/tempo and top issues without leaving the UI.
The **Activity** drawer in the top bar shows a live log of edits from you (`studio`) and from
agents changing files on disk (`agent / file`) — compose in a loop with your agent and watch
drafts appear and change in real time.

## Other tools considered

The JS ecosystem has good audio-analysis building blocks — `essentia.js` (WASM MIR toolkit),
`meyda` (real-time features), `ebur128`, `pitchfinder`, `aubiojs`, `web-audio-beat-detector`.
riffbox ships its own small deterministic analyzer instead so the whole tool stays dependency-free,
works identically headless and in the studio, and uses the exact rendered mix (not a browser audio
graph approximation). If you need deep MIR (chords, onsets, genre tagging), run Essentia.js or
aubio on the exported WAV in addition to earshot.

## HTTP API

`POST /api/earshot` with `{ "draft"?: "name", "project"?: <project>, "targetLufs"?: -14 }` returns the same report JSON.
