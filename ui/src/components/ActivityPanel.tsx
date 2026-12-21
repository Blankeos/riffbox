import { For, Show } from "solid-js";
import type { ActivityEvent } from "../types";
import { IconActivity, IconClose, IconDownload, IconDrums, IconMic, IconSpark } from "../icons";

function timeAgo(t: number, now: number): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 4) return "now";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
}

function kindIcon(kind: ActivityEvent["kind"]) {
  switch (kind) {
    case "draft":
      return <IconSpark size={13} />;
    case "audio":
      return <IconMic size={13} />;
    case "render":
      return <IconDownload size={13} />;
    case "song":
      return <IconDrums size={13} />;
    default:
      return <IconActivity size={13} />;
  }
}

export function ActivityPanel(props: {
  events: ActivityEvent[];
  onClose: () => void;
  now: number;
}) {
  return (
    <>
      <div class="activity-scrim" onClick={props.onClose} />
      <aside class="activity-panel" aria-label="Activity log">
        <div class="activity-head">
          <div class="activity-title">
            <IconActivity size={15} />
            <span>Activity</span>
          </div>
          <button class="icon-btn small" aria-label="Close activity" onClick={props.onClose}>
            <IconClose size={14} />
          </button>
        </div>
        <div class="activity-sub">Live edits from you and from agents on disk.</div>
        <div class="activity-list" aria-live="polite">
          <Show
            when={props.events.length > 0}
            fallback={
              <div class="activity-empty">
                Nothing yet. Edit something — or ask an agent to change a draft — and it appears here live.
              </div>
            }
          >
            <For each={props.events}>
              {(ev, i) => (
                <div class={`activity-row${i() === 0 ? " fresh" : ""}`}>
                  <span class={`activity-kind kind-${ev.kind}`}>{kindIcon(ev.kind)}</span>
                  <div class="activity-body">
                    <div class="activity-text">{ev.text}</div>
                    <div class="activity-meta">
                      <span class={`source-pill ${ev.source}`}>{ev.source === "disk" ? "agent / file" : "studio"}</span>
                      <span>{timeAgo(ev.time, props.now)}</span>
                    </div>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>
      </aside>
    </>
  );
}
