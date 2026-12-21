import { spawnSync } from "bun";

// Typecheck the server/cli/core TypeScript with tsc (bun itself strips types without checking).
const r = spawnSync(["bunx", "tsc", "--noEmit", "-p", "tsconfig.json"], {
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(r.exitCode ?? 1);
