import { For } from "solid-js";
import { Modal } from "./Modal";

interface Shortcut {
  keys: string[];
  label: string;
}
interface Group {
  title: string;
  rows: Shortcut[];
}

const GROUPS: Group[] = [
  {
    title: "Transport",
    rows: [
      { keys: ["Space"], label: "Play / pause" },
      { keys: ["Home"], label: "Back to start" },
      { keys: ["←", "→"], label: "Scrub one beat" },
      { keys: ["Shift", "←", "→"], label: "Scrub one bar" },
      { keys: ["L"], label: "Loop song" },
      { keys: ["R"], label: "Hum or sing a melody" },
      { keys: ["E"], label: "Export audio / MIDI" },
      { keys: ["B"], label: "Toggle drafts board" },
    ],
  },
  {
    title: "Tracks",
    rows: [
      { keys: ["1"], label: "Jump to track 1–9" },
      { keys: ["↑", "↓"], label: "Previous / next track" },
      { keys: ["M"], label: "Mute selected track" },
      { keys: ["S"], label: "Solo selected track" },
    ],
  },
  {
    title: "Notes",
    rows: [
      { keys: ["←", "→"], label: "Nudge note by snap" },
      { keys: ["↑", "↓"], label: "Transpose one semitone" },
      { keys: ["Shift", "↑", "↓"], label: "Transpose one octave" },
      { keys: ["Shift", "←", "→"], label: "Shorten / lengthen note" },
      { keys: ["D"], label: "Duplicate selected note" },
      { keys: ["Delete"], label: "Remove selected note" },
      { keys: ["Esc"], label: "Deselect note" },
    ],
  },
  {
    title: "Studio",
    rows: [
      { keys: ["⌘", "Z"], label: "Undo" },
      { keys: ["⇧", "⌘", "Z"], label: "Redo" },
      { keys: ["⌘", "S"], label: "Save now" },
      { keys: ["T"], label: "Toggle light / dark" },
      { keys: ["?"], label: "This shortcut sheet" },
    ],
  },
];

export function ShortcutsModal(props: { onClose: () => void }) {
  return (
    <Modal
      onClose={props.onClose}
      title="Keyboard shortcuts"
      subtitle="Hands on the keys, eyes on the song. Click a note in the piano roll to edit it with the keyboard."
      wide
    >
      <div class="keys-grid">
        <For each={GROUPS}>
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
    </Modal>
  );
}
