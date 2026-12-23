import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildSampleProject } from "../src/core/sample.ts";
import { ensureSongDir, serializeProject, songPath } from "../src/core/project.ts";

/** Regenerate the bundled example song (examples/midnight-circuit). */
const dir = resolve(import.meta.dir, "..", "examples", "midnight-circuit");
ensureSongDir(dir);
const { main, draft } = buildSampleProject();
writeFileSync(songPath(dir), serializeProject(main));
writeFileSync(join(dir, "drafts", `${draft.name}.json`), serializeProject(draft.project));
writeFileSync(join(dir, ".gitignore"), "renders/\n");
console.log(`Wrote example song to ${dir}`);
