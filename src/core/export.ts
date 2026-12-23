/** Writes mix, stem and MIDI files into a song's renders/ folder. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { projectToMidi } from "./midi.ts";
import { audioLoader, RENDERS_DIR } from "./project.ts";
import { renderProject } from "./render.ts";
import { slugify, type RiffProject } from "./types.ts";
import { encodeWav } from "./wav.ts";

export type RenderMode = "mix" | "stems" | "midi";

export interface RenderedFile {
  kind: "mix" | "stem" | "midi";
  path: string;
  /** Path inside renders/, with forward slashes. */
  name: string;
  bytes: number;
}

export function parseRenderModes(modes: string[]): RenderMode[] {
  if (modes.some((m) => !["mix", "stems", "midi", "all"].includes(m))) {
    throw new Error("mode must be mix, stems, midi or all");
  }
  return modes.includes("all") ? ["mix", "stems", "midi"] : (modes as RenderMode[]);
}

export function renderFiles(
  dir: string,
  project: RiffProject,
  modes: RenderMode[],
  opts: { sampleRate?: number; out?: string } = {},
): { files: RenderedFile[]; warnings: string[] } {
  const rendersDir = join(dir, RENDERS_DIR);
  const base = slugify(project.name, "song");
  const files: RenderedFile[] = [];
  const warnings: string[] = [];
  const write = (kind: RenderedFile["kind"], path: string, bytes: Uint8Array) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    files.push({ kind, path, name: relative(rendersDir, path).split(sep).join("/"), bytes: bytes.byteLength });
  };

  if (modes.includes("mix") || modes.includes("stems")) {
    const audio = renderProject(project, { sampleRate: opts.sampleRate, loadAudio: audioLoader(dir) });
    warnings.push(...audio.warnings);
    if (modes.includes("mix")) {
      write("mix", opts.out ?? join(rendersDir, `${base}-mix.wav`), encodeWav([audio.left, audio.right], audio.sampleRate));
    }
    if (modes.includes("stems")) {
      const used = new Set<string>();
      for (const track of project.tracks) {
        const stem = audio.stems[track.id];
        if (stem.left.length === 0) continue;
        // "Bass!" and "Bass" are different tracks but share a slug; don't let one overwrite the other.
        const slug = slugify(track.name, slugify(track.id, "track"));
        let name = slug;
        for (let n = 2; used.has(name); n++) name = `${slug}-${n}`;
        used.add(name);
        write("stem", join(rendersDir, "stems", `${base}-${name}.wav`), encodeWav([stem.left, stem.right], audio.sampleRate));
      }
    }
  }
  if (modes.includes("midi")) {
    write("midi", opts.out ?? join(rendersDir, `${base}.mid`), projectToMidi(project));
  }
  return { files, warnings };
}
