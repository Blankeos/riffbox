import { createSignal, For, Show } from "solid-js";
import type { EarshotReport, RiffProject } from "../types";
import * as api from "../lib/api";
import { errorText, fileSize } from "../lib/format";
import { Modal } from "./Modal";
import { IconDownload } from "../icons";

interface Props {
  project: RiffProject;
  draft: string | null;
  onClose: () => void;
}

const FORMATS = [
  { mode: "mix", title: "Mix", desc: "The whole song as one stereo WAV" },
  { mode: "stems", title: "Stems", desc: "One WAV per audible track" },
  { mode: "midi", title: "MIDI", desc: "Notes, tempo and drums for another DAW" },
];

export function ExportModal(props: Props) {
  const [busy, setBusy] = createSignal<string | null>(null);
  const [files, setFiles] = createSignal<Record<string, api.RenderFile[]>>({});
  const [problem, setProblem] = createSignal<string | null>(null);
  const [report, setReport] = createSignal<EarshotReport | null>(null);

  const run = async (what: string, action: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    try {
      await action();
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const check = () =>
    run("check", async () => {
      setReport(await api.earshot({ project: props.project, draft: props.draft }));
    });
  const render = (mode: string) =>
    run(mode, async () => {
      const res = await api.render({ project: props.project, draft: props.draft, modes: [mode] });
      setFiles((prev) => ({ ...prev, [mode]: res.files }));
      if (res.warnings) setProblem(res.warnings.join(". "));
    });

  const measurements = (r: EarshotReport) =>
    [
      r.integratedLufs === null ? "Silent" : `${r.integratedLufs.toFixed(1)} LUFS`,
      r.peakDbfs !== null && `peak ${r.peakDbfs.toFixed(1)} dB`,
      r.key && `sounds like ${r.key.name}`,
      r.tempo && `around ${r.tempo.bpm} BPM`,
    ]
      .filter(Boolean)
      .join(", ");

  return (
    <Modal
      title={props.draft ? `Export "${props.draft}"` : "Export"}
      subtitle="Files are also saved in the song's renders folder."
      onClose={props.onClose}
    >
      <ul class="option-list">
        <For each={FORMATS}>
          {(f) => (
            <li>
              <div class="option">
                <span>
                  <strong>{f.title}</strong>
                  <small>{f.desc}</small>
                </span>
                <button class="btn" aria-label={`Render ${f.title}`} disabled={busy() !== null} onClick={() => void render(f.mode)}>
                  {busy() === f.mode ? "Rendering…" : files()[f.mode] ? "Render again" : "Render"}
                </button>
              </div>
              <For each={files()[f.mode]}>
                {(file) => (
                  <a class="download" href={file.url} download={file.name.split("/").pop()}>
                    <IconDownload size={16} />
                    <span>{file.name.split("/").pop()}</span>
                    <small>{fileSize(file.bytes)}</small>
                  </a>
                )}
              </For>
            </li>
          )}
        </For>
        <li class="earshot">
          <div class="option">
            <span>
              <strong>Mix check</strong>
              <small>Loudness, peaks, stereo balance and loop point</small>
            </span>
            <button class="btn" aria-label="Check the mix" disabled={busy() !== null} onClick={() => void check()}>
              {busy() === "check" ? "Checking…" : report() ? "Check again" : "Check"}
            </button>
          </div>
          <Show when={report()}>
            {(r) => (
              <div class="earshot-result" role="status">
                <p>
                  <strong>{r().score}/100</strong> {measurements(r())}
                </p>
                <ul>
                  <For each={r().issues} fallback={<li>Nothing to fix.</li>}>
                    {(issue) => <li>{issue}</li>}
                  </For>
                </ul>
              </div>
            )}
          </Show>
        </li>
      </ul>
      <Show when={problem()}>
        <p class="problem" role="alert">
          {problem()}
        </p>
      </Show>
    </Modal>
  );
}
