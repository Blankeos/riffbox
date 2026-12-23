import { createEffect, createSignal, For, on, Show } from "solid-js";
import { clamp, GUTTER, newId, noteName, songLengthBeats, type Note, type RiffProject, type Track } from "../types";

interface Props {
  project: RiffProject;
  track: Track;
  pxPerBeat: number;
  playhead: number;
  snap: number;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onEdit: (edit: (track: Track) => void) => void;
}

export const ROW_H = 16;
export const TOP_PITCH = 127;

const OCTAVES = Array.from({ length: 11 }, (_, i) => i * 12);
const BLACK_KEYS = [1, 3, 6, 8, 10];

/** One octave of row shading, starting from the top row and repeated down the roll. */
const ROWS = `repeating-linear-gradient(${Array.from({ length: 12 }, (_, row) => {
  const black = BLACK_KEYS.includes((TOP_PITCH - row) % 12);
  return `${black ? "var(--row-black)" : "transparent"} ${row * ROW_H}px ${(row + 1) * ROW_H}px`;
}).join(", ")})`;

/** The same octave as a strip of piano keys. Black keys are shorter, so white keys meet behind them. */
const KEYS = (() => {
  let svg = "";
  for (let row = 0; row < 12; row++) {
    const pitch = (TOP_PITCH - row) % 12;
    const y = row * ROW_H;
    if (BLACK_KEYS.includes(pitch)) {
      svg += `<path d="M46 ${y + 8.5}H80" stroke="#8d8982"/><path d="M0 ${y + 1}h45a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H0z" fill="#1b1a18"/><path d="M0 ${y + 2.5}H44" stroke="#5a5751"/>`;
    } else if (pitch === 0 || pitch === 5) {
      svg += `<path d="M0 ${y + 15.5}H80" stroke="#8d8982"/>`;
    }
  }
  const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="${12 * ROW_H}">${svg}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(tile)}")`;
})();

const round = (n: number) => Math.round(n * 1000) / 1000;

export function PianoRoll(props: Props) {
  let inner!: HTMLDivElement;
  const [drag, setDrag] = createSignal<Note | null>(null);

  const beats = () => songLengthBeats(props.project);
  const snapped = (beat: number) => Math.round(beat / props.snap) * props.snap;

  // Follow the selected note when the keyboard moves it out of view.
  createEffect(
    on(
      () => {
        const n = props.track.notes.find((x) => x.id === props.selectedNoteId);
        return n && `${n.id} ${n.pitch} ${n.start}`;
      },
      (key) => {
        if (key) inner.querySelector(".note.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      },
      { defer: true },
    ),
  );

  const addNote = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const rect = inner.getBoundingClientRect();
    const x = e.clientX - rect.left - GUTTER;
    if (x < 0 || x > beats() * props.pxPerBeat) return;
    const note: Note = {
      id: newId("n"),
      pitch: clamp(TOP_PITCH - Math.floor((e.clientY - rect.top) / ROW_H), 0, TOP_PITCH),
      start: round(clamp(Math.floor(x / props.pxPerBeat / props.snap) * props.snap, 0, Math.max(0, beats() - props.snap))),
      length: clamp(props.snap * 2, 0.25, 1),
      velocity: 0.8,
    };
    props.onEdit((t) => t.notes.push(note));
    props.onSelectNote(note.id);
  };

  const removeNote = (id: string) => {
    props.onSelectNote(null);
    props.onEdit((t) => {
      t.notes = t.notes.filter((n) => n.id !== id);
    });
  };

  const startDrag = (e: PointerEvent & { currentTarget: HTMLElement }, note: Note) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    props.onSelectNote(note.id);
    const el = e.currentTarget;
    const { right, width } = el.getBoundingClientRect();
    // Only a slim right edge resizes, so short notes can still be moved.
    const resize = e.clientX > right - clamp(width * 0.2, 2, 9);
    el.setPointerCapture(e.pointerId);

    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - e.clientX) / props.pxPerBeat;
      const dy = ev.clientY - e.clientY;
      if (!drag() && Math.abs(ev.clientX - e.clientX) < 3 && Math.abs(dy) < 3) return;
      setDrag(
        resize
          ? { ...note, length: round(Math.max(props.snap, snapped(note.length + dx))) }
          : {
              ...note,
              start: round(clamp(snapped(note.start + dx), 0, Math.max(0, beats() - note.length))),
              pitch: clamp(note.pitch - Math.round(dy / ROW_H), 0, TOP_PITCH),
            },
      );
    };
    const end = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      const moved = drag();
      setDrag(null);
      if (moved && ev.type === "pointerup") {
        props.onEdit((t) => {
          t.notes = t.notes.map((n) => (n.id === note.id ? moved : n));
        });
      }
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  return (
    <div
      class="roll"
      ref={inner}
      role="group"
      aria-label={`${props.track.name} notes`}
      style={{
        width: `${GUTTER + beats() * props.pxPerBeat}px`,
        height: `${(TOP_PITCH + 1) * ROW_H}px`,
        "--beat": `${props.pxPerBeat}px`,
        "--bar": `${props.pxPerBeat * props.project.beatsPerBar}px`,
      }}
      onPointerDown={addNote}
    >
      <div class="grid-lines" style={{ "--rows": ROWS }} />
      <div class="keys piano" style={{ "--keys": KEYS }}>
        <For each={OCTAVES}>
          {(pitch) => <span style={{ top: `${(TOP_PITCH - pitch) * ROW_H}px` }}>{noteName(pitch)}</span>}
        </For>
      </div>
      <Show when={props.track.notes.length === 0}>
        <p class="roll-empty">Click the grid to add a note.</p>
      </Show>
      <For each={props.track.notes}>
        {(note) => {
          const shown = () => (drag()?.id === note.id ? drag()! : note);
          const width = () => Math.max(6, shown().length * props.pxPerBeat - 1);
          return (
            <div
              class="note"
              classList={{ selected: props.selectedNoteId === note.id }}
              role="button"
              tabindex="-1"
              aria-pressed={props.selectedNoteId === note.id}
              aria-label={`${noteName(shown().pitch)} at beat ${shown().start + 1}, ${shown().length} beats`}
              style={{
                transform: `translate(${GUTTER + shown().start * props.pxPerBeat}px, ${(TOP_PITCH - shown().pitch) * ROW_H + 1}px)`,
                width: `${width()}px`,
                "--track": props.track.color,
                "--velocity": `${60 + note.velocity * 40}%`,
              }}
              onPointerDown={(e) => startDrag(e, note)}
              onDblClick={() => removeNote(note.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                removeNote(note.id);
              }}
            >
              {width() > 28 ? noteName(shown().pitch) : ""}
            </div>
          );
        }}
      </For>
      <div class="playhead" style={{ transform: `translateX(${GUTTER + props.playhead * props.pxPerBeat}px)` }} />
    </div>
  );
}
