import { describe, expect, test } from "bun:test";
import { analyzeAudio, analyzeProject, analyzeWavBytes, formatEarshotReport } from "../src/core/earshot.ts";
import { buildSampleProject } from "../src/core/sample.ts";
import { encodeWav } from "../src/core/wav.ts";
import { emptyProject, newId, type RiffProject } from "../src/core/types.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SR = 44100;

function sine(freq: number, sec: number, amp: number, sr = SR): Float32Array {
  const out = new Float32Array(Math.round(sec * sr));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

describe("earshot loudness and levels", () => {
  test("stereo 1 kHz sine at -20 dBFS RMS integrates near -17 LUFS", () => {
    const ch = sine(1000, 4, 0.1414);
    const r = analyzeAudio(ch, ch, SR, { label: "tone" });
    expect(r.integratedLufs).not.toBeNull();
    expect(r.integratedLufs!).toBeGreaterThan(-18.2);
    expect(r.integratedLufs!).toBeLessThan(-16.2);
    expect(r.rmsDbfs).toBeCloseTo(-20, 0);
    expect(r.peakDbfs).toBeCloseTo(-17, 0);
    expect(r.checks.find((c) => c.id === "loudness")?.status).toBe("pass"); // -17 LUFS sits inside the -20..-11 window around -14
    expect(r.bands.find((b) => b.id === "mid")!.percent).toBeGreaterThan(95);
  });

  test("clipping is a fail and DC offset warns", () => {
    const n = SR;
    const left = new Float32Array(n).fill(1);
    const right = new Float32Array(n).fill(1);
    const clipped = analyzeAudio(left, right, SR);
    expect(clipped.clippedSamples).toBe(2 * n);
    expect(clipped.checks.find((c) => c.id === "clipping")?.status).toBe("fail");
    for (let i = 0; i < n; i++) {
      left[i] = 0.05 * Math.sin((2 * Math.PI * 220 * i) / SR) + 0.05;
      right[i] = left[i];
    }
    const dc = analyzeAudio(left, right, SR);
    expect(Math.abs(dc.dcOffset.left)).toBeGreaterThan(0.005);
    expect(dc.checks.find((c) => c.id === "dc")?.status).toBe("warn");
  });

  test("stereo imbalance and anti-phase are detected", () => {
    const left = sine(440, 1.5, 0.5);
    const quiet = sine(440, 1.5, 0.08);
    const imbalanced = analyzeAudio(left, quiet, SR);
    expect(imbalanced.stereo.balanceDb).toBeGreaterThan(10);
    expect(imbalanced.checks.find((c) => c.id === "stereo-balance")?.status).toBe("warn");

    const inverted = left.map((x) => -x);
    const phase = analyzeAudio(left, inverted, SR);
    expect(phase.stereo.correlation).toBeCloseTo(-1, 2);
    expect(phase.checks.find((c) => c.id === "phase")?.status).toBe("warn");
  });

  test("band energy follows the input frequency", () => {
    const bass = sine(80, 1.2, 0.3);
    const low = analyzeAudio(bass, bass, SR);
    const lowPct = low.bands.find((b) => b.id === "bass")!.percent;
    expect(lowPct).toBeGreaterThan(85);

    const hi = sine(8000, 1.2, 0.3);
    const high = analyzeAudio(hi, hi, SR);
    expect(high.bands.find((b) => b.id === "brilliance")!.percent).toBeGreaterThan(80);
  });

  test("loop seam discontinuity warns", () => {
    const ch = sine(220, 1, 0.3);
    const first = ch[0];
    ch[ch.length - 1] = first + 0.55;
    const r = analyzeAudio(ch, ch, SR);
    expect(r.loop.seamJump).toBeGreaterThan(0.25);
    expect(r.checks.find((c) => c.id === "loop-seam")?.status).toBe("warn");

    // A seam click in the left channel alone must not be masked by a smooth right channel.
    const leftOnly = sine(220, 1, 0.3);
    leftOnly[leftOnly.length - 1] = leftOnly[0] + 0.55;
    const rightSmooth = new Float32Array(SR).fill(0.2);
    const lr = analyzeAudio(leftOnly, rightSmooth, SR);
    expect(lr.loop.seamJump).toBeGreaterThan(0.25);
    expect(lr.checks.find((c) => c.id === "loop-seam")?.status).toBe("warn");
  });

  test("silence reports null levels instead of NaN and still formats", () => {
    const r = analyzeProject(emptyProject("Silent"), () => null);
    expect([r.peakDbfs, r.rmsDbfs, r.integratedLufs, r.crestDb]).toEqual([null, null, null, null]);
    expect(JSON.stringify(r)).not.toContain('"balanceDb":null');
    expect(formatEarshotReport(r)).toContain("Silent");
    expect(formatEarshotReport(r)).not.toContain("NaN");
  });

  test("a song's loop seam is measured at the last bar line, not after the release tail", () => {
    const project = emptyProject("Loop");
    project.bars = 1;
    project.master.space = 0;
    const note = { id: "n", pitch: 48, start: 0, length: 4, velocity: 0.8 };
    project.tracks.push({ id: "t", name: "Pad", kind: "synth", instrument: "strings", volume: 1, pan: 0, notes: [note] });
    const { loop } = analyzeProject(project, () => null);
    expect(loop.endSilenceSec).toBe(0);
  });

  test("WAV roundtrip analysis works on bytes and formatEarshotReport is readable", () => {
    const ch = sine(440, 2, 0.2);
    const wav = encodeWav([ch, ch], SR);
    const r = analyzeWavBytes(wav, { label: "bytes.wav" });
    expect(r.label).toBe("bytes.wav");
    expect(r.durationSec).toBeCloseTo(2, 1);
    const text = formatEarshotReport(r);
    expect(text).toContain("earshot — bytes.wav");
    expect(text).toContain("Checklist");
  });
});

describe("earshot musical estimates and project analysis", () => {
  test("estimates C major from a C-E-G pad", () => {
    const n = SR * 3;
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    const freqs = [261.63, 329.63, 392.0];
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (const f of freqs) v += 0.09 * Math.sin((2 * Math.PI * f * i) / SR);
      left[i] = v;
      right[i] = v;
    }
    const r = analyzeAudio(left, right, SR);
    expect(r.key).not.toBeNull();
    expect(r.key!.tonic).toBe("C");
    expect(r.key!.mode).toBe("major");
    expect(r.key!.name).toBe("C major");
  });

  test("estimates ~120 BPM from a click train", () => {
    const n = SR * 4;
    const ch = new Float32Array(n);
    for (let beat = 0; beat < 8; beat++) {
      const start = Math.round(beat * 0.5 * SR);
      for (let i = 0; i < 900 && start + i < n; i++) {
        ch[start + i] += Math.sin((2 * Math.PI * 1000 * i) / SR) * Math.exp(-i / 250);
      }
    }
    const r = analyzeAudio(ch, ch, SR);
    expect(r.tempo).not.toBeNull();
    expect(r.tempo!.bpm).toBeGreaterThan(108);
    expect(r.tempo!.bpm).toBeLessThan(132);
  });

  test("analyzeProject reports stems and checks; tempo mismatch is informational only", () => {
    const { main } = buildSampleProject();
    const r = analyzeProject(main, () => null, { label: "sample" });
    expect(r.durationSec).toBeGreaterThan(15);
    expect(r.stems?.length).toBe(main.tracks.length);
    expect(r.stems!.find((s) => s.kind === "drums")?.rmsDbfs).not.toBeNull();
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.checks.some((c) => c.id === "headroom" || c.id === "peaks")).toBe(true);
    const tempoCheck = r.checks.find((c) => c.id === "tempo");
    expect(tempoCheck?.status === "pass" || tempoCheck?.status === "info").toBe(true);
    expect(r.issues.every((issue) => !issue.startsWith("Tempo:"))).toBe(true);
  });

  test("muted tracks are marked inaudible in stems", () => {
    const p: RiffProject = {
      ...emptyProject("stems"),
      bpm: 120,
      bars: 1,
      tracks: [
        {
          id: newId("t"),
          name: "Lead",
          kind: "synth",
          instrument: "keys",
          volume: 1,
          pan: 0,
          notes: [{ id: newId("n"), pitch: 60, start: 0, length: 1, velocity: 0.8 }],
        },
        {
          id: newId("t"),
          name: "Muted",
          kind: "synth",
          instrument: "keys",
          volume: 1,
          pan: 0,
          mute: true,
          notes: [{ id: newId("n"), pitch: 64, start: 0, length: 1, velocity: 0.8 }],
        },
      ],
    };
    const r = analyzeProject(p, () => null);
    expect(r.stems!.find((s) => s.name === "Muted")!.audible).toBe(false);
    expect(r.stems!.find((s) => s.name === "Muted")!.rmsDbfs).toBeNull();
    expect(r.stems!.find((s) => s.name === "Lead")!.audible).toBe(true);
  });

  test("missing clip audio shows up as a warning check and issue", () => {
    const p: RiffProject = {
      ...emptyProject("missing"),
      bpm: 120,
      bars: 1,
      tracks: [
        {
          id: "aud",
          name: "Audio",
          kind: "audio",
          volume: 1,
          pan: 0,
          notes: [],
          clips: [{ id: "c1", audio: "gone.wav", start: 0, length: 1 }],
        },
        {
          id: "lead",
          name: "Lead",
          kind: "synth",
          instrument: "keys",
          volume: 1,
          pan: 0,
          notes: [{ id: "n1", pitch: 60, start: 0, length: 1, velocity: 0.8 }],
        },
      ],
    };
    const r = analyzeProject(p, () => null);
    const check = r.checks.find((c) => c.id === "render-warnings");
    expect(check?.status).toBe("warn");
    expect(check?.detail).toContain("audio/gone.wav is missing");
    expect(r.issues.some((i) => i.includes("audio/gone.wav is missing"))).toBe(true);
  });

  test("CLI earshot --json works on a song folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riffbox-earshot-"));
    const proc = Bun.spawn([process.execPath, "src/cli.ts", "init", dir, "--empty"], {
      cwd: join(import.meta.dir, ".."),
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await proc.exited).toBe(0);
    const out = Bun.spawn([process.execPath, "src/cli.ts", "--dir", dir, "earshot", "--json"], {
      cwd: join(import.meta.dir, ".."),
      stdout: "pipe",
      stderr: "pipe",
    });
    const code = await out.exited;
    expect(code).toBe(0);
    const report = JSON.parse(await new Response(out.stdout).text());
    expect(report.durationSec).toBeGreaterThan(0);
    expect(Array.isArray(report.checks)).toBe(true);
    expect(Array.isArray(report.stems)).toBe(true);
    writeFileSync(join(dir, "dummy.txt"), "x");
  });
});
