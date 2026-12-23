---
name: earshot
description: Check a riffbox song, draft or WAV with `riffbox earshot` or the `riffbox_earshot` MCP tool (loudness, peaks, stereo, frequency balance, loop seam, stems, key and tempo), then fix what it finds.
---

# Earshot

`riffbox earshot` renders a song in memory and measures it, so you can check a mix you can't hear.

## Loop

1. Change the music in a draft.
2. Run `riffbox earshot --draft <name>` (add `--json` to parse it, or call `riffbox_earshot` with
   `{ "draft": "<name>" }`). To check a WAV, run `riffbox earshot file.wav`.
3. Fix the one or two worst findings and run it again.
4. Stop when the remaining findings are intentional, and tell the person which ones and why. They
   decide whether to accept the draft.

The default loudness target is -14 LUFS. Change it with `--target-lufs` (`-16` suits game loops).

## Report

dB and LUFS values are `null` when there is only silence.

| Field | Meaning |
| --- | --- |
| `score` | 100, minus 25 per fail and 8 per warning. |
| `checks` | `{ id, status, title, detail }`, where status is `pass`, `info`, `warn` or `fail`. `issues` lists the warnings and fails. |
| `integratedLufs` | Loudness, measured the BS.1770 way (K-weighted and gated). |
| `peakDbfs`, `clippedSamples` | Sample peak and samples at full scale. Leave 1–2 dB of headroom. |
| `rmsDbfs`, `crestDb` | Average level, and peak minus average. Under about 5 dB sounds squashed. |
| `dcOffset` | Average per channel. Should be close to 0. |
| `stereo` | `balanceDb` is left against right. Negative `correlation` means the mix loses sound in mono. |
| `bands` | Share of energy in 8 bands, from 20 Hz to 20 kHz. |
| `key`, `tempo` | Estimates, or `null`. Relative keys and half or double tempo are common mistakes, so trust the notes over these. |
| `loop` | Silence at the edges, and the level and waveform jump where the song wraps. |
| `stems` | Peak and RMS per track, before the master. Songs and drafts only. |

## Fixes

| Finding | Try |
| --- | --- |
| Too much low end | Lower the bass or kick, move the bass up an octave, or use fewer kicks. |
| Thin | Add or raise a `bass` track, or add pad root notes. |
| Muddy low mids | Voice the pad higher or lower its volume. |
| Dull | Add `pluck`, `lead` or `bell`, or closed hats. |
| Harsh | Lower hat and crash velocity, or swap `lead` for `keys`. |
| Quiet | Raise the master or track volumes. |
| Clipping | Lower the master, or the loudest stem. |
| Lopsided | Move the loudest panned track toward the centre. |
| Loop click | End notes before the last beat, and start the loop on a clean downbeat. |

The checks are rules of thumb. A dark pad or a heavy sub can be the point.
