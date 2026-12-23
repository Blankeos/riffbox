import { createSignal, Match, onCleanup, Show, Switch } from "solid-js";
import { noteName } from "../types";
import { encodeWav } from "../../../src/core/wav.ts";
import { uploadTake, type TakeResponse } from "../lib/api";
import { errorText, plural } from "../lib/format";
import { concatFloat32, quickPitch, rmsOf } from "../lib/record";
import { Modal } from "./Modal";
import { IconMic, IconStop } from "../icons";

interface Props {
  draft: string | null;
  onClose: () => void;
  onSaved: (take: TakeResponse) => void;
}

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: "Microphone access is blocked. Allow it in the browser's site settings, then try again.",
  NotFoundError: "No microphone found. Plug one in or check your system input, then try again.",
};

export function HumModal(props: Props) {
  const [phase, setPhase] = createSignal<"idle" | "requesting" | "recording" | "reading" | "done">("idle");
  const [error, setError] = createSignal<string | null>(null);
  const [elapsed, setElapsed] = createSignal(0);
  const [level, setLevel] = createSignal(0);
  const [pitch, setPitch] = createSignal<string | null>(null);
  const [take, setTake] = createSignal<TakeResponse | null>(null);

  let closed = false;
  let release = () => {};
  let chunks: Float32Array[] = [];
  let sampleRate = 44100;

  onCleanup(() => {
    closed = true;
    release();
  });

  const fail = (message: string) => {
    setError(message);
    setPhase("idle");
  };

  const start = async () => {
    setError(null);
    setPhase("requesting");
    let stream: MediaStream;
    try {
      if (!navigator.mediaDevices) throw new Error("open the studio on localhost or 127.0.0.1");
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (err) {
      fail(MIC_ERRORS[(err as Error).name] ?? `Couldn't use the microphone: ${errorText(err)}`);
      return;
    }
    const stopMic = () => stream.getTracks().forEach((t) => t.stop());
    // The dialog can close while the browser is still asking for permission.
    if (closed) return stopMic();

    const ctx = new AudioContext();
    release = () => {
      release = () => {};
      stopMic();
      void ctx.close();
    };
    sampleRate = ctx.sampleRate;
    chunks = [];
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = ({ inputBuffer }) => {
      const data = inputBuffer.getChannelData(0).slice();
      chunks.push(data);
      setElapsed((chunks.length * data.length) / sampleRate);
      setLevel(Math.min(1, rmsOf(data) * 9));
      if (chunks.length % 3 === 0) {
        const midi = quickPitch(data, sampleRate);
        setPitch(midi === null ? null : noteName(midi));
      }
    };
    ctx.createMediaStreamSource(stream).connect(processor);
    processor.connect(ctx.destination);
    setElapsed(0);
    setPhase("recording");
  };

  const stop = async () => {
    release();
    const samples = concatFloat32(chunks);
    if (samples.length / sampleRate < 0.5) return fail("That was too short. Hum for at least a second.");
    setPhase("reading");
    try {
      const saved = await uploadTake(encodeWav([samples], sampleRate), props.draft);
      setTake(saved);
      setPhase("done");
      props.onSaved(saved);
    } catch (err) {
      fail(errorText(err));
    }
  };

  return (
    <Modal title="Hum a melody" subtitle="Your take and the notes in it are added as two tracks." onClose={props.onClose}>
      <div class="hum">
        <Switch>
          <Match when={phase() === "idle" || phase() === "requesting"}>
            <button class="record" aria-label="Start recording" data-autofocus disabled={phase() === "requesting"} onClick={() => void start()}>
              <IconMic size={28} />
            </button>
            <p>{phase() === "requesting" ? "Waiting for microphone access…" : "Sing one note at a time."}</p>
          </Match>
          <Match when={phase() === "recording"}>
            <button class="record on" aria-label="Stop recording" onClick={() => void stop()}>
              <IconStop size={28} />
            </button>
            <div class="meter" style={{ "--level": level() }} />
            <p>
              <strong>{pitch() ?? "–"}</strong> {elapsed().toFixed(1)} s
            </p>
          </Match>
          <Match when={phase() === "reading"}>
            <p role="status">Finding the notes…</p>
          </Match>
          <Match when={take()}>
            {(t) => (
              <>
                <p role="status">
                  <Show when={t().notes.length} fallback="No clear notes found, but the take was saved.">
                    <strong>{plural(t().notes.length, "note")} added</strong>
                    <br />
                    {t().notes.slice(0, 12).map((n) => noteName(n.pitch)).join(" ")}
                    {t().notes.length > 12 ? " …" : ""}
                  </Show>
                </p>
                <button class="btn primary" onClick={props.onClose}>
                  Done
                </button>
              </>
            )}
          </Match>
        </Switch>
        <Show when={error()}>
          <p class="problem" role="alert">
            {error()}
          </p>
        </Show>
      </div>
    </Modal>
  );
}
