# riffbox

A small DAW that lives in a folder, for people and agents.

![The riffbox studio](docs/screenshots/studio-dark.png)

A song is a folder with a readable `song.json`, WAV takes, and drafts. You edit it in a local
browser studio; an agent edits the same files through the CLI, an MCP server, or plain JSON.
Agents work in drafts, and you choose which draft becomes the song.

Version 0.1.0. The format and commands may still change.

## Quick start

You need [Bun](https://bun.sh) 1.3 or later. riffbox isn't on npm, so run it from a clone:

```sh
git clone https://github.com/Blankeos/riffbox.git
cd riffbox && bun link      # puts `riffbox` on your PATH
cd ..

riffbox init my-song        # a demo song and one draft
cd my-song
riffbox studio              # opens http://127.0.0.1:4173
```

If your shell can't find `riffbox`, open a new one or use `~/.bun/bin/riffbox`. For a blank song,
run `riffbox init my-song --empty --name "My Song" --bpm 112 --bars 8`.

```
my-song/
├── song.json              the song
├── drafts/<name>.json     full alternate versions
├── audio/                 WAV takes
└── renders/               exports, safe to delete
```

## Studio

- **Tracks.** Seven synth presets, a drum kit, and audio tracks. Set volume, pan, mute, solo and
  instrument per track, and tempo, length, key, swing and echo for the song.
- **Piano roll and drum grid.** Click to add, drag to move, double-click to remove. Everything
  also works from the keyboard; press `?` for the shortcuts.
- **Hum.** Press `R` and hum one note at a time. riffbox keeps the recording and adds a synth track
  with the notes it heard. Expect to fix a few.
- **Drafts.** Press `B` to see and play every version. **Use as song** replaces `song.json`; undo
  brings the old one back.
- **Export.** Mix and stems as 16-bit 44.1 kHz WAV, notes as MIDI. **Earshot** checks the mix for
  loudness, clipping, balance and loop clicks.
- **Live files.** Changes made on disk show up while you work, even during playback. If you and an
  agent change the same version at once, the studio asks which to keep.

![Piano roll](docs/screenshots/piano-roll.png)

![Drafts board](docs/screenshots/board.png)

The menu next to the logo opens other songs in the same parent folder (or in
`RIFFBOX_PROJECTS_DIR`). The studio listens on `127.0.0.1` only and has no account or telemetry.

## Agents

Paste this into your agent:

> Read https://github.com/Blankeos/riffbox/blob/main/AGENTS.md, install riffbox if it's missing,
> and write music for my game in `music/`. Work in drafts, check them with earshot, and tell me
> what to listen to.

[AGENTS.md](AGENTS.md) has the rules, a format cheat sheet and worked recipes. The
[earshot skill](skills/earshot/SKILL.md) explains how to read a mix report.

For MCP, add this to your client's config (`.mcp.json` in the song folder for Claude Code):

```json
{
  "mcpServers": {
    "riffbox": { "command": "riffbox", "args": ["mcp"] }
  }
}
```

For Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.riffbox]
command = "riffbox"
args = ["mcp"]
```

The server works on the folder it starts in. To use another, pass
`"args": ["mcp", "--dir", "/path/to/my-song"]`.

## Command line

```sh
riffbox show                                          # tracks and tempo
riffbox draft new slower --from main                  # copy the song into a draft
riffbox track add Lead --instrument lead --draft slower
riffbox notes add Lead --pitch D4 --start 0 --length 1 --draft slower
riffbox earshot --draft slower                        # check the mix
riffbox render --draft slower --mode all              # WAV, stems and MIDI
riffbox draft accept slower                           # make it the song
```

`riffbox --help` lists every command. [docs/CLI.md](docs/CLI.md) covers flags, JSON output and the
local HTTP API; [docs/FORMAT.md](docs/FORMAT.md) covers `song.json`, instruments and rendering.

## Development

```sh
bun install && (cd ui && bun install)
bun run check               # typecheck and tests
bun run build:ui            # rebuild ui/dist; commit it with UI changes
bun run studio --dir ../my-song
```

`src/core` holds the format, synths, renderer, MIDI and pitch detection. `src/cli.ts`, `src/mcp.ts`
and `src/server.ts` are thin layers over it. The studio is a SolidJS app in `ui/`. The core, CLI,
MCP server and studio server have no runtime dependencies.

## License

MIT © 2026 Carlo Taleon ([Blankeos](https://github.com/Blankeos)). See [LICENSE](LICENSE).
