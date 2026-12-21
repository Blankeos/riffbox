import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildSampleProject } from "../src/core/sample.ts";
import { normalizeProject, serializeProject, songPath } from "../src/core/project.ts";

/** Regenerate the bundled example song (examples/midnight-circuit). */
const dir = resolve(import.meta.dir, "..", "examples", "midnight-circuit");
mkdirSync(join(dir, "drafts"), { recursive: true });
mkdirSync(join(dir, "audio"), { recursive: true });
mkdirSync(join(dir, "renders"), { recursive: true });
const { main, draft } = buildSampleProject();
if (existsSync(songPath(dir))) {
  // Overwrite intentionally: this script is the source of truth for the example.
}
writeFileSync(songPath(dir), serializeProject(normalizeProject(main)));
writeFileSync(join(dir, "drafts", `${draft.name}.json`), serializeProject(normalizeProject(draft.project)));
writeFileSync(join(dir, ".gitignore"), "renders/\n");
console.log(`Wrote example song to ${dir}`);
