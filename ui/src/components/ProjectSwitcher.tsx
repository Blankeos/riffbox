import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import type { ProjectInfo } from "../types";
import { IconCheck, IconChevron, IconFolder } from "../icons";

interface Props {
  projects: ProjectInfo[];
  root?: string;
  currentDir: string;
  onSwitch: (dir: string) => void;
  onRefresh: () => void;
  busy?: boolean;
}

export function ProjectSwitcher(props: Props) {
  const [open, setOpen] = createSignal(false);
  let wrap: HTMLDivElement | undefined;

  const currentName = () => {
    const match = props.projects.find((p) => p.dir === props.currentDir);
    if (match) return match.name;
    return props.currentDir.split(/[\\/]/).filter(Boolean).pop() ?? "project";
  };

  const onDocDown = (e: PointerEvent) => {
    if (!open()) return;
    if (wrap && !wrap.contains(e.target as Node)) setOpen(false);
  };
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open()) {
      e.stopPropagation();
      setOpen(false);
    }
  };
  onMount(() => {
    document.addEventListener("pointerdown", onDocDown, true);
    document.addEventListener("keydown", onDocKey, true);
  });
  onCleanup(() => {
    document.removeEventListener("pointerdown", onDocDown, true);
    document.removeEventListener("keydown", onDocKey, true);
  });

  const toggle = () => {
    if (!open()) props.onRefresh();
    setOpen(!open());
  };

  return (
    <div class="project-switch" ref={wrap}>
      <button
        class="project-btn"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-label={`Switch project (current: ${currentName()})`}
        title={`Project: ${currentName()} — click to switch`}
        disabled={props.busy}
        onClick={toggle}
      >
        <IconFolder size={14} />
        <span class="project-label">{currentName()}</span>
        <IconChevron size={11} class="project-chevron" />
      </button>
      <Show when={open()}>
        <div class="project-menu" role="menu" aria-label="Projects">
          <div class="project-menu-head">
            <span>Projects</span>
            <button class="project-rescan" type="button" onClick={() => props.onRefresh()}>
              Refresh
            </button>
          </div>
          <For each={props.projects}>
            {(p) => (
              <button
                class={`project-item${p.dir === props.currentDir ? " current" : ""}`}
                type="button"
                role="menuitemradio"
                aria-checked={p.dir === props.currentDir}
                onClick={() => {
                  setOpen(false);
                  if (p.dir !== props.currentDir) props.onSwitch(p.dir);
                }}
              >
                <span class="project-item-main">
                  <strong>{p.name}</strong>
                  <small>
                    {p.title} · {p.bpm} BPM · {p.tracks} track{p.tracks === 1 ? "" : "s"}
                  </small>
                </span>
                <Show when={p.dir === props.currentDir}>
                  <IconCheck size={14} />
                </Show>
              </button>
            )}
          </For>
          <div class="project-menu-foot">
            Songs are sibling folders with a <code>song.json</code>. Run <code>riffbox init</code> beside this one to
            add one.
            <Show when={props.root}>
              <span class="project-root" title={props.root}>
                {props.root}
              </span>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
