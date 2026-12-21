import { createSignal, For, Show } from "solid-js";
import type { RiffProject } from "../types";
import { renderProjectFile, analyzeEarshot, type RenderFile } from "../lib/api";
import type { EarshotReport } from "../types";
import { Modal } from "./Modal";
import { IconDownload, IconWave, IconKeyboard, IconDrums, IconActivity } from "../icons";

interface Props {
  project: RiffProject;
  draft: string | null;
  onClose: () => void;
}

function fileSize(bytes: number): string {
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function ExportModal(props: Props) {
  const [busy, setBusy] = createSignal<string | null>(null);
  const [files, setFiles] = createSignal<RenderFile[]>([]);
  const [warnings, setWarnings] = createSignal<string[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [listening, setListening] = createSignal(false);
  const [earshot, setEarshot] = createSignal<EarshotReport | null>(null);
  const [earshotError, setEarshotError] = createSignal<string | null>(null);

  const listen = async () => {
    setListening(true);
    setEarshotError(null);
    try {
      const report = await analyzeEarshot({ project: props.project, draft: props.draft });
      setEarshot(report);
    } catch (err) {
      setEarshotError(err instanceof Error ? err.message : String(err));
    } finally {
      setListening(false);
    }
  };

  const render = async (mode: string) => {
    setBusy(mode);
    setError(null);
    try {
      const res = await renderProjectFile({
        draft: props.draft,
        project: props.project,
        modes: [mode],
      });
      setFiles((prev) => {
        const existing = new Set(prev.map((f) => f.path));
        return [...prev, ...res.files.filter((f) => !existing.has(f.path))];
      });
      setWarnings(res.warnings ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const options = [
    {
      mode: "mix",
      icon: <IconWave size={16} />,
      title: "Mixdown",
      desc: "One stereo WAV of the whole song, including master space.",
    },
    {
      mode: "stems",
      icon: <IconDrums size={16} />,
      title: "Stems",
      desc: "A WAV per audible track — drop them into a game engine or a mixer.",
    },
    {
      mode: "midi",
      icon: <IconKeyboard size={16} />,
      title: "MIDI",
      desc: "Notes, tempo and drum hits for any DAW or sequencer.",
    },
  ];

  return (
    <Modal
      wide
      onClose={props.onClose}
      title="Export"
      subtitle={`Writes real files into renders/ next to song.json${props.draft ? ` (from draft “${props.draft}”)` : ""}. Agents can render the same way with the CLI or MCP.`}
    >
      <div class="earshot-card">
        <div class="earshot-head">
          <span class="earshot-icon">
            <IconActivity size={15} />
          </span>
          <div class="earshot-title">
            <strong>Earshot</strong>
            <small>Listen to the mix: loudness, peaks, stereo, balance, key, tempo, loop seam.</small>
          </div>
          <button class="btn small accent-soft" disabled={listening()} onClick={() => void listen()}>
            {listening() ? "Listening…" : earshot() ? "Listen again" : "Listen"}
          </button>
        </div>
        <Show when={earshotError()}>
          <div class="hum-error" style={{ "margin-top": "8px" }}>
            {earshotError()}
          </div>
        </Show>
        <Show when={earshot()}>
          {(report) => (
            <div class="earshot-result">
              <div class="earshot-score-row">
                <span
                  class={`earshot-score${report().score >= 85 ? " good" : report().score >= 65 ? " ok" : " bad"}`}
                >
                  {report().score}
                </span>
                <span class="earshot-metrics mono">
                  {report().integratedLufs === null ? "–" : `${report().integratedLufs!.toFixed(1)} LUFS`} · peak{" "}
                  {report().peakDbfs.toFixed(1)} dB
                  {report().key ? ` · ~${report().key!.name}` : ""}
                  {report().tempo ? ` · ~${report().tempo!.bpm} BPM` : ""}
                </span>
              </div>
              <Show
                when={report().issues.length > 0}
                fallback={<div class="earshot-clean">Clean pass — trust your ears, too.</div>}
              >
                <ul class="earshot-issues">
                  <For each={report().issues}>{(issue) => <li>{issue}</li>}</For>
                </ul>
              </Show>
            </div>
          )}
        </Show>
      </div>

      <div class="export-list">
        <For each={options}>
          {(opt) => (
            <div class="export-option">
              <span class="export-icon">{opt.icon}</span>
              <div class="export-text">
                <strong>{opt.title}</strong>
                <small>{opt.desc}</small>
              </div>
              <button
                class="btn"
                disabled={busy() !== null}
                onClick={() => render(opt.mode)}
                aria-label={`Render ${opt.title}`}
              >
                {busy() === opt.mode ? "Rendering…" : "Render"}
              </button>
            </div>
          )}
        </For>
      </div>

      <Show when={error()}>
        <div class="hum-error" role="alert" style={{ "margin-top": "10px" }}>
          {error()}
        </div>
      </Show>

      <Show when={warnings().length > 0}>
        <div class="hum-error" role="status" style={{ "margin-top": "10px" }}>
          {warnings().join(" · ")}
        </div>
      </Show>

      <Show when={files().length > 0}>
        <div class="export-results">
          <div class="insp-label">Rendered</div>
          <For each={files()}>
            {(f) => (
              <a class="export-file" href={f.url} download={f.name.split("/").pop()}>
                <span class="kind">{f.kind}</span>
                <span class="path">{f.name}</span>
                <span class="mono" style={{ color: "var(--faint)", "font-size": "10px" }}>
                  {fileSize(f.bytes)}
                </span>
                <span class="dl">
                  <IconDownload size={12} /> Download
                </span>
              </a>
            )}
          </For>
        </div>
      </Show>

      <div class="modal-actions">
        <button class="btn" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
