import { createEffect, For, Show } from "solid-js";
import type { RiffProject } from "../types";
import { GUTTER, TRACK_PALETTE, clamp, songBeats } from "../types";

interface Props {
  project: RiffProject;
  selectedTrackId: string | null;
  pxPerBeat: number;
  playheadBeats: number;
  scrollLeft: number;
  onScrollLeft: (v: number) => void;
  onSelectTrack: (id: string) => void;
  onSeekBeat: (beat: number) => void;
}

export function Arrangement(props: Props) {
  let scroller!: HTMLDivElement;

  const totalBeats = () => songBeats(props.project);
  const totalWidth = () => GUTTER + totalBeats() * props.pxPerBeat + 24;

  createEffect(() => {
    const target = props.scrollLeft;
    if (scroller && Math.abs(scroller.scrollLeft - target) > 1) {
      scroller.scrollLeft = target;
    }
  });

  const beatFromEvent = (e: PointerEvent | MouseEvent, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left + (scroller?.scrollLeft ?? 0) - GUTTER;
    return clamp(x / props.pxPerBeat, 0, totalBeats());
  };

  const startScrub = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    props.onSeekBeat(beatFromEvent(e, target));
    const move = (ev: PointerEvent) => props.onSeekBeat(beatFromEvent(ev, target));
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };

  const bars = () => Array.from({ length: props.project.bars + 1 }, (_, i) => i);
  const gridStyle = () => {
    const pp = props.pxPerBeat;
    const barPx = pp * (props.project.beatsPerBar || 4);
    return {
      width: `${totalWidth()}px`,
      backgroundSize: `${pp}px 100%, ${barPx}px 100%`,
    };
  };

  return (
    <div
      class="arrangement"
      ref={scroller}
      onScroll={(e) => props.onScrollLeft(e.currentTarget.scrollLeft)}
      aria-label="Arrangement timeline"
    >
      <div class="arr-inner" style={{ width: `${totalWidth()}px` }}>
        <div class="arr-ruler" onPointerDown={startScrub}>
          <div class="arr-ruler-inner" style={{ width: `${totalWidth()}px`, position: "relative", height: "26px" }}>
            <For each={bars()}>
              {(bar) => (
                <div
                  class={`arr-ruler-label${bar === 0 ? " first" : ""}`}
                  style={{ left: `${GUTTER + bar * (props.project.beatsPerBar || 4) * props.pxPerBeat}px` }}
                >
                  <Show when={bar < props.project.bars}>
                    <strong>{bar + 1}</strong>
                  </Show>
                </div>
              )}
            </For>
          </div>
          <div class="arr-ruler-gutter" aria-hidden="true">
            bars
          </div>
        </div>

        <div class="arr-body" style={{ "min-height": "80px" }}>
          <For each={props.project.tracks}>
            {(track) => {
              const color = () => track.color ?? TRACK_PALETTE[0];
              const notes = track.notes;
              const pitches = notes.map((n) => n.pitch);
              const minP = pitches.length ? Math.min(...pitches) : 48;
              const maxP = pitches.length ? Math.max(...pitches) : 72;
              const span = Math.max(4, maxP - minP + 2);
              const drumVoices = ["kick", "snare", "clap", "rim", "hat", "openhat", "tom-low", "tom-mid", "tom-high", "crash", "ride"];
              const drumIdx: Record<number, number> = {
                36: 0,
                38: 1,
                39: 2,
                37: 3,
                42: 4,
                46: 5,
                45: 6,
                47: 7,
                50: 8,
                49: 9,
                51: 10,
              };
              return (
                <div
                  class={`arr-lane${props.selectedTrackId === track.id ? " selected" : ""}`}
                  style={gridStyle()}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    props.onSelectTrack(track.id);
                    if (!(e.target as HTMLElement).closest(".arr-lane-gutter")) {
                      props.onSeekBeat(beatFromEvent(e, e.currentTarget));
                    }
                  }}
                >
                  <div class="arr-lane-gutter" title={track.name}>
                    <span class="arr-lane-dot" style={{ background: color() }} />
                  </div>
                  <Show when={track.kind === "synth"}>
                    <For each={notes}>
                      {(n) => (
                        <div
                          class="arr-note"
                          style={{
                            left: `${GUTTER + n.start * props.pxPerBeat}px`,
                            width: `${Math.max(3, n.length * props.pxPerBeat - 1)}px`,
                            top: `${5 + ((maxP + 1 - n.pitch) / span) * 26}px`,
                            height: "5px",
                            background: color(),
                            opacity: 0.45 + n.velocity * 0.5,
                          }}
                        />
                      )}
                    </For>
                  </Show>
                  <Show when={track.kind === "drums"}>
                    <For each={notes}>
                      {(n) => (
                        <div
                          class="arr-drum-hit"
                          style={{
                            left: `${GUTTER + n.start * props.pxPerBeat}px`,
                            top: `${6 + ((drumIdx[n.pitch] ?? 0) / (drumVoices.length - 1)) * 25}px`,
                            background: color(),
                            opacity: 0.5 + n.velocity * 0.5,
                          }}
                        />
                      )}
                    </For>
                  </Show>
                  <Show when={track.kind === "audio"}>
                    <For each={track.clips ?? []}>
                      {(clip) => (
                        <div
                          class="arr-clip"
                          style={{
                            left: `${GUTTER + clip.start * props.pxPerBeat}px`,
                            width: `${Math.max(14, (clip.length ?? 4) * props.pxPerBeat)}px`,
                            background: `color-mix(in srgb, ${color()} 20%, transparent)`,
                            "border-color": color(),
                            color: color(),
                          }}
                        >
                          <span>{clip.name ?? clip.audio}</span>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              );
            }}
          </For>
          <Show when={props.project.tracks.length === 0}>
            <div class="arr-empty">No tracks yet — add a drum kit or synth from the sidebar, or hum a melody.</div>
          </Show>
          <div
            class="arr-playhead"
            style={{ left: `${GUTTER + props.playheadBeats * props.pxPerBeat}px` }}
            aria-hidden="true"
          />
        </div>
      </div>
    </div>
  );
}
