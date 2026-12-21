import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeWav } from "../src/core/wav.ts";

/** Absolute path to the CLI entrypoint, independent of the test's cwd. */
export const CLI = join(import.meta.dir, "..", "src", "cli.ts");

/** Create a unique temp folder (caller removes it, e.g. via removeDir). */
export function makeTmpDir(prefix = "test"): string {
  return mkdtempSync(join(tmpdir(), `riffbox-${prefix}-`));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run `bun src/cli.ts ...args` in a child process and collect its output. */
export async function runCli(
  args: string[],
  opts: { cwd?: string; stdin?: string } = {},
): Promise<CliResult> {
  const proc = Bun.spawn([process.execPath, CLI, ...args], {
    cwd: opts.cwd,
    stdin: opts.stdin !== undefined ? new TextEncoder().encode(opts.stdin) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

/** Run the CLI with `--json` appended and parse stdout, failing loudly on errors. */
export async function runCliJson<T = any>(
  args: string[],
  opts: { stdin?: string } = {},
): Promise<T> {
  const res = await runCli([...args, "--json"], opts);
  if (res.code !== 0) {
    throw new Error(
      `riffbox ${args.join(" ")} exited with ${res.code}\nstderr: ${res.stderr}\nstdout: ${res.stdout}`,
    );
  }
  try {
    return JSON.parse(res.stdout) as T;
  } catch {
    throw new Error(
      `Expected JSON from riffbox ${args.join(" ")}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`,
    );
  }
}

/** A clean sine tone with short fades so synthetic notes don't click. */
export function sine(
  freq: number,
  durSec: number,
  sampleRate = 44100,
  amp = 0.35,
): Float32Array {
  const n = Math.round(durSec * sampleRate);
  const out = new Float32Array(n);
  const fade = Math.max(1, Math.round(0.005 * sampleRate));
  for (let i = 0; i < n; i++) {
    let env = 1;
    if (i < fade) env = i / fade;
    else if (i > n - fade) env = (n - i) / fade;
    out[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp * env;
  }
  return out;
}

export function concatFloat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * One second of 16-bit mono WAV at 44.1 kHz: A4 (440 Hz) for 0.5 s, then
 * C5 (523.25 Hz) for 0.5 s. At 120 BPM that is one beat per note: pitches 69, 72.
 */
export function melodyWav(): Uint8Array {
  const sr = 44100;
  const mono = concatFloat([sine(440, 0.5, sr), sine(523.2511306, 0.5, sr)]);
  return encodeWav([mono], sr, 16);
}

/** Reject with a clear message if a promise doesn't settle within `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out after ${ms}ms waiting for ${label}`)),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
