import { For } from "solid-js";
import { modKeyLabel, shortcutGroups } from "../lib/keyboard";
import { Modal } from "./Modal";

export function ShortcutsModal(props: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" variant="wide" onClose={props.onClose}>
      <div class="shortcuts">
        <For each={shortcutGroups(modKeyLabel(navigator.platform))}>
          {(group) => (
            <section>
              <h3>{group.title}</h3>
              <dl>
                <For each={group.rows}>
                  {(row) => (
                    <div>
                      <dt>{row.label}</dt>
                      <dd>
                        <For each={row.keys}>{(key) => <kbd>{key}</kbd>}</For>
                      </dd>
                    </div>
                  )}
                </For>
              </dl>
            </section>
          )}
        </For>
      </div>
    </Modal>
  );
}
