import { createSignal, For, Show } from "solid-js";
import type { RiffProject } from "../types";
import { renderProjectFile, type RenderFile } from "../lib/api";
import { Modal } from "./Modal";
import { IconDownload, IconWave, IconKeyboard, IconDrums } from "../icons";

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
