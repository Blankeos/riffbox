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
  let trigger: HTMLButtonElement | undefined;
  let menu: HTMLDivElement | undefined;

  const currentName = () => {
    const match = props.projects.find((p) => p.dir === props.currentDir);
    if (match) return match.name;
    return props.currentDir.split(/[\\/]/).filter(Boolean).pop() ?? "project";
  };

  const menuItems = () =>
    Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? []).filter(
      (el) => !el.hasAttribute("disabled"),
    );
  const focusItem = (index: number) => {
    const items = menuItems();
    if (!items.length) return;
    items[(index + items.length) % items.length]?.focus();
  };

  const openMenu = (focusFirst = false) => {
    if (open()) return;
    props.onRefresh();
    setOpen(true);
    if (focusFirst) queueMicrotask(() => focusItem(0));
  };
  const closeMenu = (restoreFocus = false) => {
    if (!open()) return;
    setOpen(false);
    if (restoreFocus) queueMicrotask(() => trigger?.focus());
  };

  const onDocDown = (e: PointerEvent) => {
    if (!open()) return;
    if (wrap && !wrap.contains(e.target as Node)) closeMenu(false);
  };
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open()) {
      e.stopPropagation();
      const inside = !!wrap && wrap.contains(document.activeElement);
      closeMenu(inside);
    }
  };
  const onDocFocus = (e: FocusEvent) => {
    if (!open()) return;
    if (wrap && !wrap.contains(e.target as Node)) closeMenu(false);
  };
  onMount(() => {
    document.addEventListener("pointerdown", onDocDown, true);
    document.addEventListener("keydown", onDocKey, true);
    document.addEventListener("focusin", onDocFocus, true);
  });
  onCleanup(() => {
    document.removeEventListener("pointerdown", onDocDown, true);
    document.removeEventListener("keydown", onDocKey, true);
    document.removeEventListener("focusin", onDocFocus, true);
  });

  const onMenuKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeMenu(true);
      return;
    }
    const items = menuItems();
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(idx < 0 ? 0 : idx + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusItem(idx < 0 ? items.length - 1 : idx - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusItem(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusItem(items.length - 1);
    }
  };

  return (
    <div class="project-switch" ref={wrap}>
      <button
        ref={trigger}
        class="project-btn"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-controls="project-menu"
        aria-label={`Switch project (current: ${currentName()})`}
        title={`Project: ${currentName()} — click to switch`}
        disabled={props.busy}
        onClick={(e) => {
          if (open()) closeMenu(false);
          else openMenu(e.detail === 0);
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          if (!open()) {
            props.onRefresh();
            setOpen(true);
          }
          queueMicrotask(() => {
            if (e.key === "ArrowDown") focusItem(0);
            else focusItem(menuItems().length - 1);
          });
        }}
      >
        <IconFolder size={14} />
        <span class="project-label">{currentName()}</span>
        <IconChevron size={11} class="project-chevron" />
      </button>
      <Show when={open()}>
        <div
          ref={menu}
          id="project-menu"
          class="project-menu"
          role="menu"
          aria-label="Projects"
          onKeyDown={onMenuKeyDown}
        >
          <div class="project-menu-head">
            <span>Projects</span>
            <button class="project-rescan" type="button" role="menuitem" onClick={() => props.onRefresh()}>
              Refresh
            </button>
          </div>
          <Show
            when={props.projects.length > 0}
            fallback={<div class="project-menu-empty">No song folders found in this folder yet.</div>}
          >
            <For each={props.projects}>
              {(p) => (
                <button
                  class={`project-item${p.dir === props.currentDir ? " current" : ""}`}
                  type="button"
                  role="menuitemradio"
                  aria-checked={p.dir === props.currentDir}
                  onClick={() => {
                    closeMenu(false);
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
          </Show>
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
