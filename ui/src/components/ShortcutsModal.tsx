import { For } from "solid-js";
import { Modal } from "./Modal";
import { modKeyLabel, shortcutGroups } from "../lib/keyboard";

function platformName(): string {
  if (typeof navigator === "undefined") return "";
  return navigator.platform || navigator.userAgent || "";
}

export function ShortcutsModal(props: { onClose: () => void }) {
  const mod = modKeyLabel(platformName());
  const groups = shortcutGroups(mod);
  return (
    <Modal
      onClose={props.onClose}
      title="Keyboard shortcuts"
      subtitle="Hands on the keys, eyes on the song. Click a note in the piano roll to edit it with the keyboard."
      wide
    >
      <div class="keys-grid">
        <For each={groups}>
          {(group) => (
            <section class="keys-group" aria-label={group.title}>
              <h3 class="keys-title">{group.title}</h3>
              <div class="keys-rows">
                <For each={group.rows}>
                  {(row) => (
                    <div class="key-row">
                      <span class="key-combo">
                        <For each={row.keys}>
                          {(key, i) => (
                            <>
                              {i() > 0 && <span class="key-plus">+</span>}
                              <kbd class="kbd">{key}</kbd>
                            </>
                          )}
                        </For>
                      </span>
                      <span class="key-label">{row.label}</span>
                    </div>
                  )}
                </For>
              </div>
            </section>
          )}
        </For>
      </div>
      <p
        class="hint"
        style={{
          "margin-top": "14px",
          "line-height": "1.55",
          "white-space": "normal",
          overflow: "visible",
          "text-overflow": "clip",
        }}
      >
        Typing in a field or choosing from a menu keeps its own keys. Tab to a button and Space or Enter
        activates it; after a mouse click, Space plays. While a note is selected, Tab and Shift+Tab cycle
        notes on that track.
      </p>
    </Modal>
  );
}
