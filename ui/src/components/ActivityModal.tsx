import { For } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { ActivityEvent } from "../types";
import { timeAgo } from "../lib/format";
import { Modal } from "./Modal";
import { IconBranch, IconDownload, IconFolder, IconKeyboard, IconMic } from "../icons";

const ICONS = { song: IconKeyboard, draft: IconBranch, audio: IconMic, render: IconDownload, system: IconFolder };

export function ActivityModal(props: { events: ActivityEvent[]; now: number; onClose: () => void }) {
  return (
    <Modal title="Activity" variant="side" onClose={props.onClose}>
      <ul class="activity" aria-live="polite">
        <For each={props.events} fallback={<li class="empty">Edits from the studio and from agents show up here.</li>}>
          {(event) => (
            <li>
              <Dynamic component={ICONS[event.kind]} size={16} />
              <span>
                {event.text}
                <small>
                  {event.source === "disk" ? "Outside the studio" : "Studio"}, {timeAgo(event.time, props.now)}
                </small>
              </span>
            </li>
          )}
        </For>
      </ul>
    </Modal>
  );
}
