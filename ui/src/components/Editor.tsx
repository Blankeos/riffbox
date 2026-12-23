import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { type RiffProject, type Track } from "../types";
import type { Edit } from "../lib/session";
import { plural } from "../lib/format";
import { DrumGrid } from "./DrumGrid";
import { PianoRoll, ROW_H, TOP_PITCH } from "./PianoRoll";
import { Range } from "./Slider";
import { Waveform } from "./Waveform";
import { IconMic } from "../icons";

interface Props {
  project: RiffProject;
  track: Track | null;
  pxPerBeat: number;
  onZoom: (pxPerBeat: number) => void;
  snap: number;
  onSnap: (snap: number) => void;
  playhead: number;
  scrollLeft: number;
  onScrollLeft: (v: number) => void;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onCommit: (edit: Edit) => void;
  onHum: () => void;
}

export function Editor(props: Props) {
  let body!: HTMLDivElement;
  const [height, setHeight] = createSignal(0);

  onMount(() => {
    const observer = new ResizeObserver(() => setHeight(body.clientHeight));
    observer.observe(body);
    onCleanup(() => observer.disconnect());
  });

  createEffect(() => {
    body.scrollLeft = props.scrollLeft;
  });

  // Show a newly selected synth track around its notes.
  createEffect(
    on(
      () => props.track?.id,
      () => {
        const track = props.track;
        if (track?.kind !== "synth") return void (body.scrollTop = 0);
        const pitches = track.notes.map((n) => n.pitch);
        const middle = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 60;
        body.scrollTop = (TOP_PITCH - middle + 0.5) * ROW_H - body.clientHeight / 2;
      },
    ),
  );

  const editTrack = (edit: (track: Track) => void) => {
    const id = props.track?.id;
    props.onCommit((p) => {
      const track = p.tracks.find((t) => t.id === id);
      if (track) edit(track);
    });
  };

  const hint = () => {
    if (props.track?.kind === "synth") return "Click to add, drag to move, double-click to delete";
    if (props.track?.kind === "drums") return "Click to add or remove hits";
    return "";
  };

  return (
    <section class="editor" aria-labelledby="editor-heading">
      <header class="editor-head">
        <h2 id="editor-heading">
          <Show when={props.track}>{(track) => <i class="swatch" style={{ "--track": track().color }} />}</Show>
          {props.track?.name ?? "No track selected"}
        </h2>
        <span class="hint">{hint()}</span>
        <Show when={props.track?.kind === "synth"}>
          <label class="setting">
            Snap
            <select value={String(props.snap)} onChange={(e) => props.onSnap(Number(e.currentTarget.value))}>
              <option value="1">1/4</option>
              <option value="0.5">1/8</option>
              <option value="0.25">1/16</option>
              <option value="0.125">1/32</option>
            </select>
          </label>
        </Show>
        <label class="setting zoom">
          Zoom
          <Range min={20} max={96} step={1} value={props.pxPerBeat} onInput={props.onZoom} />
        </label>
      </header>

      <div class="editor-body" ref={body} onScroll={(e) => props.onScrollLeft(e.currentTarget.scrollLeft)}>
        <Show when={props.track} fallback={<p class="empty">Select a track, or add one from the sidebar.</p>}>
          {(track) => (
            <Switch>
              <Match when={track().kind === "synth"}>
                <PianoRoll
                  project={props.project}
                  track={track()}
                  pxPerBeat={props.pxPerBeat}
                  playhead={props.playhead}
                  snap={props.snap}
                  selectedNoteId={props.selectedNoteId}
                  onSelectNote={props.onSelectNote}
                  onEdit={editTrack}
                />
              </Match>
              <Match when={track().kind === "drums"}>
                <DrumGrid
                  project={props.project}
                  track={track()}
                  pxPerBeat={props.pxPerBeat}
                  playhead={props.playhead}
                  height={height()}
                  onEdit={editTrack}
                />
              </Match>
              <Match when={track().kind === "audio"}>
                <div class="clips">
                  <For
                    each={track().clips}
                    fallback={<p class="empty">No clips yet. Record a take, or add a WAV with the CLI.</p>}
                  >
                    {(clip) => (
                      <figure>
                        <figcaption>
                          <strong>{clip.name ?? clip.audio}</strong>
                          <small>
                            Starts at beat {clip.start + 1}
                            {clip.length ? `, ${plural(Math.round(clip.length * 10) / 10, "beat")} long` : ""}
                          </small>
                        </figcaption>
                        <Waveform file={clip.audio} color={track().color} />
                      </figure>
                    )}
                  </For>
                  <button class="btn" onClick={props.onHum}>
                    <IconMic size={16} /> Record a take
                  </button>
                </div>
              </Match>
            </Switch>
          )}
        </Show>
      </div>
    </section>
  );
}
