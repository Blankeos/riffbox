import { createMemo, createSignal, For } from "solid-js";
import { clamp, DRUM_VOICES, GUTTER, newId, songLengthBeats, type RiffProject, type Track } from "../types";

interface Props {
  project: RiffProject;
  track: Track;
  pxPerBeat: number;
  playhead: number;
  /** Space to fill; rows grow to use it. */
  height: number;
  onEdit: (edit: (track: Track) => void) => void;
}

const STEP = 0.25;
const MIN_ROW = 24;
const MAX_ROW = 72;

/**
 * Step grid. The cells are drawn, not built: a long song has thousands. One real button acts as
 * the keyboard cursor; arrows move it and Space or Enter toggles the hit under it.
 */
export function DrumGrid(props: Props) {
  const [cursor, setCursor] = createSignal({ row: 0, step: 0 });

  const rowH = () => clamp(Math.floor(props.height / DRUM_VOICES.length), MIN_ROW, MAX_ROW);
  const used = createMemo(() => new Set(props.track.notes.map((n) => n.pitch)));
  const steps = () => Math.ceil(songLengthBeats(props.project) / STEP);
  const stepsPerBar = () => props.project.beatsPerBar / STEP;
  const hitsAt = (row: number, step: number) =>
    props.track.notes.filter(
      (n) => n.pitch === DRUM_VOICES[row].pitch && n.start >= step * STEP - 0.001 && n.start < (step + 1) * STEP - 0.001,
    );

  const toggle = (row: number, step: number) => {
    setCursor({ row, step });
    const ids = hitsAt(row, step).map((n) => n.id);
    props.onEdit((t) => {
      if (ids.length) t.notes = t.notes.filter((n) => !ids.includes(n.id));
      else t.notes.push({ id: newId("n"), pitch: DRUM_VOICES[row].pitch, start: step * STEP, length: STEP, velocity: 0.8 });
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const { row, step } = cursor();
    const jump = e.shiftKey ? stepsPerBar() : 1;
    const go = (r: number, s: number) =>
      setCursor({ row: clamp(r, 0, DRUM_VOICES.length - 1), step: clamp(s, 0, steps() - 1) });
    if (e.key === "ArrowLeft") go(row, step - jump);
    else if (e.key === "ArrowRight") go(row, step + jump);
    else if (e.key === "ArrowUp") go(row - 1, step);
    else if (e.key === "ArrowDown") go(row + 1, step);
    else if (e.key === " " || e.key === "Enter") toggle(row, step);
    else return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const cursorLabel = () => {
    const { row, step } = cursor();
    const bar = Math.floor(step / stepsPerBar()) + 1;
    return `${DRUM_VOICES[row].name}, bar ${bar}, step ${(step % stepsPerBar()) + 1}`;
  };

  const place = (row: number, beat: number) =>
    `translate(${GUTTER + beat * props.pxPerBeat}px, ${row * rowH()}px)`;

  return (
    <div
      class="drums"
      role="group"
      aria-label={`${props.track.name} steps`}
      style={{
        width: `${GUTTER + songLengthBeats(props.project) * props.pxPerBeat}px`,
        height: `${DRUM_VOICES.length * rowH()}px`,
        "--step": `${STEP * props.pxPerBeat}px`,
        "--beat": `${props.pxPerBeat}px`,
        "--bar": `${props.pxPerBeat * props.project.beatsPerBar}px`,
        "--row": `${rowH()}px`,
      }}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const step = Math.floor((e.clientX - rect.left - GUTTER) / (STEP * props.pxPerBeat));
        const row = Math.floor((e.clientY - rect.top) / rowH());
        // detail is 0 for the cursor button's own keyboard clicks, which onKeyDown handles.
        if (e.detail > 0 && step >= 0 && step < steps() && DRUM_VOICES[row]) toggle(row, step);
      }}
    >
      <div class="grid-lines steps" classList={{ dense: STEP * props.pxPerBeat < 14 }} />
      <div class="keys">
        <For each={DRUM_VOICES}>
          {(v, i) => (
            <span classList={{ unused: !used().has(v.pitch) }} style={{ top: `${i() * rowH()}px` }}>
              {v.name}
            </span>
          )}
        </For>
      </div>
      <For each={props.track.notes}>
        {(n) => (
          <i
            class="hit"
            style={{
              transform: place(DRUM_VOICES.findIndex((v) => v.pitch === n.pitch), n.start),
              "--track": props.track.color,
              "--velocity": n.velocity,
            }}
          />
        )}
      </For>
      <div class="playhead" style={{ transform: `translateX(${GUTTER + props.playhead * props.pxPerBeat}px)` }} />
      <button
        class="drum-cursor"
        type="button"
        aria-label={cursorLabel()}
        aria-pressed={hitsAt(cursor().row, cursor().step).length > 0}
        style={{ transform: place(cursor().row, cursor().step * STEP) }}
        on:keydown={onKeyDown}
      />
    </div>
  );
}
