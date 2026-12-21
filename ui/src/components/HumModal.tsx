import { createSignal, For, onCleanup, Show } from "solid-js";
import { Modal } from "./Modal";
import { uploadTake, type TakeResponse } from "../lib/api";
import { concatFloat32, encodeMonoWav, midiName, quickPitch, rmsOf } from "../lib/record";
import { IconCheck, IconMic, IconStop } from "../icons";

interface Props {
  draft: string | null;
  onClose: () => void;
  onSaved: (res: TakeResponse) => void;
}

type Phase = "idle" | "requesting" | "recording" | "processing" | "done" | "error";

const METER_BARS = 18;

export function HumModal(props: Props) {
  const [phase, setPhase] = createSignal<Phase>("idle");
  const [error, setError] = createSignal<string | null>(null);
  const [elapsed, setElapsed] = createSignal(0);
  const [level, setLevel] = createSignal(0);
  const [pitchName, setPitchName] = createSignal<string | null>(null);
  const [result, setResult] = createSignal<TakeResponse | null>(null);

  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let proc: ScriptProcessorNode | null = null;
  let chunks: Float32Array[] = [];
  let timer: number | undefined;
  let pitchCounter = 0;

  const cleanupAudio = () => {
    if (timer) clearInterval(timer);
    timer = undefined;
    if (proc) {
      try {
        proc.onaudioprocess = null;
        proc.disconnect();
      } catch {
        /* ignore */
      }
      proc = null;
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        /* ignore */
      }
      source = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (ctx) {
      void ctx.close();
      ctx = null;
    }
  };

  onCleanup(cleanupAudio);

  const start = async () => {
    setError(null);
    setResult(null);
    setElapsed(0);
    setLevel(0);
    setPitchName(null);
    setPhase("requesting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("This browser can't reach the microphone here. Try localhost in a modern browser.");
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      ctx = new AudioContext();
      await ctx.resume();
      const sr = ctx.sampleRate;
      source = ctx.createMediaStreamSource(stream);
      proc = ctx.createScriptProcessor(2048, 1, 1);
      chunks = [];
      proc.onaudioprocess = (ev) => {
        const data = new Float32Array(ev.inputBuffer.getChannelData(0));
        chunks.push(data);
        const rms = rmsOf(data);
        setLevel(Math.min(1, rms * 9));
        pitchCounter++;
        if (pitchCounter % 3 === 0) {
          const m = quickPitch(data, sr);
          setPitchName(m === null ? null : midiName(m));
        }
      };
      source.connect(proc);
      proc.connect(ctx.destination);
      setPhase("recording");
      const started = performance.now();
      timer = window.setInterval(() => setElapsed((performance.now() - started) / 1000), 100);
    } catch (err) {
      cleanupAudio();
      setPhase("error");
      const msg = err instanceof Error ? err.message : String(err);
      if (/Permission|denied|NotAllowed/i.test(msg)) {
        setError("Microphone access was blocked. Allow it in the browser site settings, then try again.");
      } else if (/Requested device|NotFound|no.*device/i.test(msg)) {
        setError("No microphone was found. Plug one in (or check your system input), then try again.");
      } else if (/not found|NotSupported/i.test(msg)) {
        setError("This browser can't reach the microphone here. Try localhost in a modern browser.");
      } else {
        setError(`Couldn't start the microphone: ${msg}`);
      }
    }
  };

  const stop = async () => {
    if (phase() !== "recording") return;
    setPhase("processing");
    const sr = ctx?.sampleRate ?? 44100;
    const captured = chunks;
    cleanupAudio();
    const samples = concatFloat32(captured);
    const duration = samples.length / sr;
    if (duration < 0.45) {
      setPhase("error");
      setError("That was very short — hum at least a second or two so there's a melody to read.");
      return;
    }
    try {
      const blob = encodeMonoWav(samples, sr);
      const res = await uploadTake(blob, { draft: props.draft, name: "Hum", quantize: 0.25 });
      setResult(res);
      setPhase("done");
      props.onSaved(res);
    } catch (err) {
      setPhase("error");
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const bars = () => {
    const l = level();
    return Array.from({ length: METER_BARS }, (_, i) => {
      const wave = 0.35 + 0.65 * Math.abs(Math.sin((i + 1) * 1.37));
      return Math.max(3, Math.round(l * wave * 40));
    });
  };

  const recorded = () => {
    const r = result();
    if (!r) return "";
    const names = r.notes.slice(0, 9).map((n) => midiName(n.pitch));
    return names.join(" · ") + (r.notes.length > 9 ? " …" : "");
  };

  return (
    <Modal
      onClose={() => {
        cleanupAudio();
        props.onClose();
      }}
      title="Hum a melody"
      subtitle="Sing or hum into your mic. riffbox reads the pitch, snaps it to notes on the grid, and keeps your raw take — both land as tracks you or an agent can polish."
    >
      <div class="hum-stage">
        <Show when={phase() === "idle" || phase() === "error" || phase() === "requesting"}>
          <button
            class="hum-orb"
            disabled={phase() === "requesting"}
            onClick={start}
            aria-label="Start recording"
          >
            <IconMic size={28} />
          </button>
          <span class="hint">{phase() === "requesting" ? "Waiting for the microphone…" : "Click to start"}</span>
        </Show>

        <Show when={phase() === "recording"}>
          <button class="hum-orb recording" onClick={stop} aria-label="Stop recording">
            <IconStop size={24} />
          </button>
          <div class="hum-meter" aria-hidden="true">
            <For each={bars()}>
              {(h, i) => (
                <span
                  class={`bar${level() > 0.02 ? " live" : ""}`}
                  style={{ height: `${h}px`, animation: level() > 0.02 ? `none` : "none" }}
                />
              )}
            </For>
          </div>
          <div class="hum-readout" aria-live="polite">
            <strong>{pitchName() ?? "—"}</strong>
            <span>{pitchName() ? "listening… stop when you're done" : "waiting for a note"}</span>
          </div>
          <div class="hum-timer mono">{elapsed().toFixed(1)}s</div>
        </Show>

        <Show when={phase() === "processing"}>
          <div class="hum-orb" aria-hidden="true">
            <IconMic size={26} />
          </div>
          <div class="hum-result">
            <strong>Reading your melody…</strong>
            <span>Finding notes and snapping them to the grid</span>
          </div>
        </Show>

        <Show when={phase() === "done" && result()}>
          <div class="hum-result">
            <span class="hum-orb" style={{ background: "var(--good-soft)", color: "var(--good)" }}>
              <IconCheck size={28} />
            </span>
            <strong>
              {result()!.notes.length} note{result()!.notes.length === 1 ? "" : "s"} found ·{" "}
              {result()!.durationSec.toFixed(1)}s take
            </strong>
            <span class="mono">{recorded() || "No clear pitch — the take was still saved"}</span>
            <span>
              Added <strong>{result()!.notes.length ? "a melody track" : "the take"}</strong> and a raw audio take to
              your song. Tweak notes in the piano roll, or tell an agent to build around it.
            </span>
          </div>
        </Show>

        <Show when={phase() === "error" && error()}>
          <div class="hum-error" role="alert">
            {error()}
          </div>
        </Show>

        <Show when={phase() === "recording" || phase() === "idle"}>
          <div class="hum-tips">
            <span>🎧 Headphones help</span>
            <span>·</span>
            <span>one note at a time</span>
            <span>·</span>
            <span>close is close enough</span>
          </div>
        </Show>
      </div>

      <div class="modal-actions">
        <Show when={phase() === "done"}>
          <button class="btn primary" onClick={props.onClose}>
            Done
          </button>
        </Show>
        <Show when={phase() === "recording"}>
          <button class="btn" onClick={stop}>
            Stop &amp; read melody
          </button>
        </Show>
        <Show when={phase() !== "done"}>
          <button class="btn ghost" onClick={props.onClose}>
            Cancel
          </button>
        </Show>
      </div>
    </Modal>
  );
}
