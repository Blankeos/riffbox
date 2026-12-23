import { createEffect, For, Index, Show } from "solid-js";
import { clamp, GUTTER, songLengthBeats, type RiffProject } from "../types";
import { trackShape } from "../lib/trackShape";

interface Props {
  project: RiffProject;
  selectedTrackId: string | null;
  pxPerBeat: number;
  playhead: number;
  scrollLeft: number;
  onScrollLeft: (v: number) => void;
  onSelectTrack: (id: string) => void;
  onSeek: (beat: number) => void;
}

export function Arrangement(props: Props) {
  let scroller!: HTMLDivElement;
  let inner!: HTMLDivElement;

  const beats = () => songLengthBeats(props.project);
  const width = () => beats() * props.pxPerBeat;
  const barPx = () => props.project.beatsPerBar * props.pxPerBeat;

  createEffect(() => {
    scroller.scrollLeft = props.scrollLeft;
  });

  // `inner` moves with the scroll, so its left edge already accounts for it.
  const seekTo = (e: PointerEvent) =>
    props.onSeek(clamp((e.clientX - inner.getBoundingClientRect().left - GUTTER) / props.pxPerBeat, 0, beats()));

  const scrub = (e: PointerEvent & { currentTarget: HTMLElement }) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekTo(e);
  };

  return (
    <div
      class="arrangement"
      ref={scroller}
      role="region"
      aria-label="Arrangement"
      tabindex="0"
      onScroll={(e) => props.onScrollLeft(e.currentTarget.scrollLeft)}
    >
      <div class="arr-inner" ref={inner} style={{ width: `${GUTTER + width() + 24}px`, "--bar": `${barPx()}px` }}>
        <div
          class="arr-ruler"
          onPointerDown={scrub}
          onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && seekTo(e)}
        >
          <For each={Array.from({ length: props.project.bars }, (_, i) => i)}>
            {(bar) => (
              // Thin out the numbers when bars get narrow.
              <Show when={bar % Math.ceil(28 / barPx()) === 0}>
                <span style={{ left: `${GUTTER + bar * barPx()}px` }}>{bar + 1}</span>
              </Show>
            )}
          </For>
        </div>
        <Index each={props.project.tracks}>
          {(track) => (
            <div
              class="arr-lane"
              classList={{ selected: props.selectedTrackId === track().id, muted: track().mute }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                props.onSelectTrack(track().id);
                if (!(e.target as HTMLElement).closest(".arr-label")) seekTo(e);
              }}
            >
              <span class="arr-label" title={track().name}>
                <i class="swatch" style={{ "--track": track().color }} />
              </span>
              <svg
                class="shape"
                viewBox={`0 0 ${beats()} 1`}
                preserveAspectRatio="none"
                style={{ width: `${width()}px`, "--track": track().color }}
                aria-hidden="true"
              >
                <path d={trackShape(track())} />
              </svg>
            </div>
          )}
        </Index>
        <Show when={props.project.tracks.length === 0}>
          <p class="arr-empty">No tracks yet. Add one from the sidebar, or hum a melody.</p>
        </Show>
        <div class="playhead" style={{ transform: `translateX(${GUTTER + props.playhead * props.pxPerBeat}px)` }} />
      </div>
    </div>
  );
}
