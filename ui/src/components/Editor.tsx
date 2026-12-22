import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import type { Note, RiffProject, Track } from "../types";
import { GUTTER, TRACK_PALETTE, clamp, isBlackKey, newId, noteName, songBeats } from "../types";
import { Waveform } from "./Waveform";
import { IconMic, IconSpark } from "../icons";
import { Range } from "./Range";

interface EditorProps {
  project: RiffProject;
  track: Track | null;
  pxPerBeat: number;
  onZoom: (ppb: number) => void;
  snap: number;
  onSnap: (snap: number) => void;
  playheadBeats: number;
  scrollLeft: number;
  onScrollLeft: (v: number) => void;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onCommit: (label: string, mutator: (p: RiffProject) => void) => void;
  onHum: () => void;
}

const ROW_H = 15;

export function Editor(props: EditorProps) {
  const track = () => props.track;
  const color = () => track()?.color ?? TRACK_PALETTE[0];
  const trackNotes = () => track()?.notes ?? [];

  // Vertical range for the piano roll.
  const range = createMemo(() => {
    const notes = trackNotes();
    if (notes.length === 0) return { lo: 48, hi: 72 };
    let lo = Math.min(...notes.map((n) => n.pitch)) - 3;
    let hi = Math.max(...notes.map((n) => n.pitch)) + 3;
    lo = clamp(lo, 24, 96);
    hi = clamp(hi, 36, 108);
    while (hi - lo < 18) {
      if (hi < 108) hi++;
      else lo--;
    }
    if (hi - lo > 32) {
      const mid = Math.round((hi + lo) / 2);
      lo = mid - 16;
      hi = mid + 16;
    }
    return { lo, hi };
  });

  let rollScroll: HTMLDivElement | undefined;
  let lastTrackId: string | undefined;
  createEffect(() => {
    const id = track()?.id;
    if (!id || id === lastTrackId) return;
    lastTrackId = id;
    untrack(() => {
      if (!rollScroll) return;
      if (track()?.kind !== "synth") {
        rollScroll.scrollTop = 0;
        rollScroll.scrollLeft = props.scrollLeft;
        return;
      }
      const { hi, lo } = range();
      const notes = trackNotes();
      const centerPitch = notes.length ? notes.reduce((s, n) => s + n.pitch, 0) / notes.length : (hi + lo) / 2;
      const target = (hi - centerPitch) * ROW_H - (rollScroll.clientHeight || 260) / 2 + ROW_H;
      rollScroll.scrollTop = Math.max(0, target);
      rollScroll.scrollLeft = props.scrollLeft;
    });
  });

  const syncScroll = (el: HTMLDivElement) => {
    if (Math.abs(el.scrollLeft - props.scrollLeft) > 1) props.onScrollLeft(el.scrollLeft);
  };
  createEffect(() => {
    if (rollScroll && Math.abs(rollScroll.scrollLeft - props.scrollLeft) > 1) {
      rollScroll.scrollLeft = props.scrollLeft;
    }
  });

  const kindLabel = () => {
    const t = track();
    if (!t) return "";
    if (t.kind === "audio") return "audio take";
    if (t.kind === "drums") return "drum kit";
    return t.instrument ?? "synth";
  };

  return (
    <section class="editor" aria-label="Track editor">
      <div class="editor-head">
        <div class="editor-title">
          <Show when={track()}>
            <span class="dot" style={{ background: color() }} />
            <span class="name">{track()!.name}</span>
            <span class="kind">{kindLabel()}</span>
          </Show>
          <Show when={!track()}>
            <span class="name">No track selected</span>
          </Show>
        </div>
        <div class="editor-tools">
          <Show when={track()?.kind === "synth"}>
            <label class="hint" style={{ display: "flex", "align-items": "center", gap: "4px" }}>
              snap
              <select
                class="snap-select"
                aria-label="Note snap grid"
                value={String(props.snap)}
                onChange={(e) => props.onSnap(Number(e.currentTarget.value))}
              >
                <option value="1">1/4</option>
                <option value="0.5">1/8</option>
                <option value="0.25">1/16</option>
                <option value="0.125">1/32</option>
              </select>
            </label>
          </Show>
          <Show when={track()?.kind === "synth"}>
            <span class="hint desktop-only">click add · drag move · double-click remove · arrows edit selected note</span>
          </Show>
          <Show when={track()?.kind === "drums"}>
            <span class="hint desktop-only">click cells to place or remove hits</span>
          </Show>
          <div class="zoom-wrap">
            <span class="hint">zoom</span>
            <Range
              
              min="20"
              max="96"
              step="1"
              value={props.pxPerBeat}
              aria-label="Timeline zoom"
              onInput={(e) => props.onZoom(Number(e.currentTarget.value))}
            />
          </div>
        </div>
      </div>

      <div
        class="editor-body"
        ref={rollScroll}
        onScroll={(e) => syncScroll(e.currentTarget)}
      >
        <Show when={track() && track()!.kind === "synth"}>
          <PianoRoll
            project={props.project}
            track={track()!}
            pxPerBeat={props.pxPerBeat}
            playheadBeats={props.playheadBeats}
            range={range()}
            snap={props.snap}
            selectedNoteId={props.selectedNoteId}
            onSelectNote={props.onSelectNote}
            onCommit={props.onCommit}
          />
        </Show>

        <Show when={track() && track()!.kind === "drums"}>
          <DrumGrid
            project={props.project}
            track={track()!}
            pxPerBeat={props.pxPerBeat}
            playheadBeats={props.playheadBeats}
            onCommit={props.onCommit}
            onHum={props.onHum}
          />
        </Show>

        <Show when={track() && track()!.kind === "audio"}>
          <div class="audio-editor">
            <For each={track()!.clips ?? []}>
              {(clip) => (
                <div class="audio-clip-card">
                  <div class="audio-clip-head">
                    <span>{clip.name ?? clip.audio}</span>
                    <span class="meta">
                      {clip.start} beat · {clip.length ?? "?"} beats
                    </span>
                  </div>
                  <Waveform file={clip.audio} color={color()} height={64} />
                </div>
              )}
            </For>
            <Show when={(track()!.clips ?? []).length === 0}>
              <div class="audio-clip-card">
                <div class="audio-clip-head">
                  <span>No clips yet</span>
                </div>
                <div class="hint">Hum a melody and the take lands here as a playable clip.</div>
              </div>
            </Show>
            <div class="hint-row">
              <button class="btn accent-soft small" onClick={props.onHum}>
                <IconMic size={13} /> Record a take
              </button>
              <span>Takes are WAV files in <code>audio/</code>; agents can analyze them into notes too.</span>
            </div>
          </div>
        </Show>

        <Show when={!track()}>
          <div class="editor-empty">
            <IconSpark size={20} />
            <strong>Pick a track to edit, or add one</strong>
            <span>
              Synth tracks have a piano roll. Drum tracks get a step grid. Audio tracks hold hummed takes.
            </span>
          </div>
        </Show>
      </div>
    </section>
  );
}

interface PianoRollProps {
  project: RiffProject;
  track: Track;
  pxPerBeat: number;
  playheadBeats: number;
  range: { lo: number; hi: number };
  snap: number;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onCommit: (label: string, mutator: (p: RiffProject) => void) => void;
}

interface DragState {
  id: string;
  mode: "move" | "resize";
  start: number;
  length: number;
  pitch: number;
}

function PianoRoll(props: PianoRollProps) {
  const [drag, setDrag] = createSignal<DragState | null>(null);
  const totalBeats = () => songBeats(props.project);
  const totalWidth = () => GUTTER + totalBeats() * props.pxPerBeat + 40;
  const rows = () => {
    const out: number[] = [];
    for (let p = props.range.hi; p >= props.range.lo; p--) out.push(p);
    return out;
  };
  const rowIndex = (pitch: number) => props.range.hi - pitch;
  const gridStyle = () => {
    const pp = props.pxPerBeat;
    return {
      left: `${GUTTER}px`,
      width: `${totalBeats() * pp + 40}px`,
      backgroundSize: `${pp}px 100%, ${pp * (props.project.beatsPerBar || 4)}px 100%`,
    };
  };
  const snapBeat = (b: number) => Math.round(b / props.snap) * props.snap;

  const onBackgroundDown = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest(".piano-note")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const x = e.clientX - rect.left - GUTTER;
    const pitch = props.range.hi - Math.floor(y / ROW_H);
    if (pitch < props.range.lo || pitch > props.range.hi) return;
    let start = snapBeat(x / props.pxPerBeat);
    start = clamp(start, 0, Math.max(0, totalBeats() - props.snap));
    const defaultLen = Math.max(0.25, Math.min(1, props.snap * 2));
    const note: Note = {
      id: newId("n"),
      pitch,
      start: Math.round(start * 1000) / 1000,
      length: defaultLen,
      velocity: 0.82,
    };
    props.onSelectNote(note.id);
    props.onCommit("Add note", (p) => {
      const t = p.tracks.find((tr) => tr.id === props.track.id);
      if (t) t.notes.push(note);
    });
  };

  const startDrag = (
    e: PointerEvent & { currentTarget: HTMLElement },
    note: Note,
    mode: "move" | "resize",
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    props.onSelectNote(note.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { start: note.start, length: note.length, pitch: note.pitch };
    let moved = false;
    let current: DragState = { id: note.id, mode, ...orig };
    setDrag(current);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) moved = true;
      if (!moved) return;
      if (mode === "resize") {
        const next = Math.max(props.snap, snapBeat(orig.length + dx / props.pxPerBeat));
        current = { ...current, length: Math.round(next * 1000) / 1000 };
      } else {
        let nextStart = snapBeat(orig.start + dx / props.pxPerBeat);
        nextStart = clamp(nextStart, 0, Math.max(0, totalBeats() - orig.length));
        const nextPitch = clamp(
          orig.pitch - Math.round(dy / ROW_H),
          props.range.lo,
          props.range.hi,
        );
        current = {
          ...current,
          start: Math.round(nextStart * 1000) / 1000,
          pitch: nextPitch,
        };
      }
      setDrag(current);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };

    const onUp = () => {
      cleanup();
      setDrag(null);
      if (!moved) return;
      const final = current;
      props.onCommit(mode === "resize" ? "Resize note" : "Move note", (p) => {
        const t = p.tracks.find((tr) => tr.id === props.track.id);
        const n = t?.notes.find((x) => x.id === note.id);
        if (!n) return;
        n.start = final.start;
        n.length = final.length;
        n.pitch = final.pitch;
      });
    };

    const onCancel = () => {
      cleanup();
      setDrag(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const deleteNote = (noteId: string) => {
    props.onSelectNote(null);
    props.onCommit("Delete note", (p) => {
      const t = p.tracks.find((tr) => tr.id === props.track.id);
      if (t) t.notes = t.notes.filter((n) => n.id !== noteId);
    });
  };

  return (
    <div
      class="roll-inner"
      style={{ width: `${totalWidth()}px`, height: `${rows().length * ROW_H + 16}px`, position: "relative" }}
      onPointerDown={onBackgroundDown}
    >
      <div class="roll-grid-lines" style={gridStyle()} />
      <div class="roll-rows" style={{ position: "relative", "z-index": 1 }}>
        <For each={rows()}>
          {(pitch) => (
            <div
              class={`roll-row${isBlackKey(pitch) ? " black-row" : ""}${pitch % 12 === 0 ? " c-row" : ""}`}
              style={{ top: `${rowIndex(pitch) * ROW_H}px` }}
            >
              <span class="roll-key">{pitch % 12 === 0 || pitch === props.range.lo ? noteName(pitch) : ""}</span>
            </div>
          )}
        </For>
      </div>

      <Show when={props.track.notes.length === 0}>
        <div class="roll-empty-hint" style={{ position: "sticky", top: "45%", "margin-left": `${GUTTER + 12}px` }}>
          Click the grid to write a note — or hum one in.
        </div>
      </Show>

      <For each={props.track.notes}>
        {(note) => {
          const view = () => {
            const d = drag();
            if (d && d.id === note.id) {
              return { start: d.start, length: d.length, pitch: d.pitch };
            }
            return { start: note.start, length: note.length, pitch: note.pitch };
          };
          const visible = () => view().pitch >= props.range.lo && view().pitch <= props.range.hi;
          const width = () => Math.max(8, view().length * props.pxPerBeat - 1);
          return (
            <Show when={visible()}>
              <div
                class={`piano-note${props.selectedNoteId === note.id ? " selected" : ""}`}
                role="button"
                tabindex="-1"
                aria-label={`${noteName(view().pitch)} at beat ${view().start}, ${view().length} beats`}
                style={{
                  left: `${GUTTER + view().start * props.pxPerBeat}px`,
                  top: `${rowIndex(view().pitch) * ROW_H + 1}px`,
                  width: `${width()}px`,
                  height: `${ROW_H - 2}px`,
                  background: props.track.color ?? TRACK_PALETTE[0],
                  opacity: 0.55 + note.velocity * 0.45,
                }}
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  // Short notes keep most of their body draggable; only a slim right edge resizes.
                  const zone = Math.min(9, Math.max(2, rect.width * 0.2));
                  const mode = e.clientX >= rect.right - zone ? "resize" : "move";
                  startDrag(e, note, mode);
                }}
                onDblClick={(e) => {
                  e.stopPropagation();
                  deleteNote(note.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  deleteNote(note.id);
                }}
              >
                {width() > 30 ? noteName(view().pitch) : ""}
                <Show when={width() > 16}>
                  <span class="resize-handle" aria-hidden="true" />
                </Show>
              </div>
            </Show>
          );
        }}
      </For>

      <div
        class="roll-playhead"
        style={{ left: `${GUTTER + props.playheadBeats * props.pxPerBeat}px` }}
        aria-hidden="true"
      />
    </div>
  );
}

interface DrumGridProps {
  project: RiffProject;
  track: Track;
  pxPerBeat: number;
  playheadBeats: number;
  onCommit: (label: string, mutator: (p: RiffProject) => void) => void;
  onHum: () => void;
}

const DRUM_ROWS = [
  { pitch: 36, label: "Kick" },
  { pitch: 38, label: "Snare" },
  { pitch: 39, label: "Clap" },
  { pitch: 37, label: "Rim" },
  { pitch: 42, label: "C.Hat" },
  { pitch: 46, label: "O.Hat" },
  { pitch: 45, label: "L.Tom" },
  { pitch: 47, label: "M.Tom" },
  { pitch: 50, label: "H.Tom" },
  { pitch: 49, label: "Crash" },
  { pitch: 51, label: "Ride" },
];

function DrumGrid(props: DrumGridProps) {
  const STEP = 0.25;
  const totalBeats = () => songBeats(props.project);
  const steps = () => Math.round(totalBeats() / STEP);
  const cellW = () => props.pxPerBeat * STEP;
  const totalWidth = () => GUTTER + steps() * cellW() + 40;
  const color = () => props.track.color ?? TRACK_PALETTE[0];
  const bpb = () => props.project.beatsPerBar || 4;

  const hitAt = (pitch: number, step: number) =>
    props.track.notes.find(
      (n) => n.pitch === pitch && Math.abs(n.start - step * STEP) < 0.001,
    );

  const toggle = (pitch: number, step: number) => {
    const existing = hitAt(pitch, step);
    if (existing) {
      props.onCommit("Remove hit", (p) => {
        const t = p.tracks.find((tr) => tr.id === props.track.id);
        if (t) t.notes = t.notes.filter((n) => n.id !== existing.id);
      });
    } else {
      const note: Note = {
        id: newId("n"),
        pitch,
        start: Math.round(step * STEP * 1000) / 1000,
        length: STEP,
        velocity: 0.82,
      };
      props.onCommit("Add hit", (p) => {
        const t = p.tracks.find((tr) => tr.id === props.track.id);
        if (t) t.notes.push(note);
      });
    }
  };

  return (
    <div class="drum-grid" style={{ width: `${totalWidth()}px`, position: "relative" }}>
      <For each={DRUM_ROWS}>
        {(row) => (
          <div class="drum-row">
            <div class="drum-key" title={row.label}>
              {row.label}
            </div>
            <div class="drum-cells" style={{ width: `${steps() * cellW()}px` }}>
              <For each={Array.from({ length: steps() }, (_, i) => i)}>
                {(step) => {
                  const notesPerBar = bpb() / STEP;
                  const beatStart = step % 4 === 0;
                  const barStart = step % notesPerBar === 0;
                  const hit = () => hitAt(row.pitch, step);
                  return (
                    <button
                      class={`drum-cell${barStart ? " bar-start" : beatStart ? " beat-start" : ""}`}
                      style={{ width: `${cellW()}px` }}
                      aria-label={`${row.label} step ${step + 1}${hit() ? " (on)" : ""}`}
                      aria-pressed={!!hit()}
                      onClick={() => toggle(row.pitch, step)}
                    >
                      <Show when={hit()}>
                        <span
                          class="hit"
                          style={{
                            background: color(),
                            opacity: 0.5 + (hit()?.velocity ?? 0.8) * 0.5,
                          }}
                        />
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        )}
      </For>
      <div
        class="drum-lane-playhead"
        style={{ left: `${GUTTER + props.playheadBeats * props.pxPerBeat}px` }}
        aria-hidden="true"
      />
    </div>
  );
}
