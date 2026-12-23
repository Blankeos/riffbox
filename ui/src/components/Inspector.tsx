import { For, Show } from "solid-js";
import { newId, uniqueTrackName, type RiffProject, type Track } from "../types";
import type { Edit, Session } from "../lib/session";
import { Slider } from "./Slider";

interface Props {
  project: RiffProject;
  track: Track | null;
  session: Session;
  onSelectTrack: (id: string) => void;
  onDeleteTrack: () => void;
}

const percent = (v: number) => `${Math.round(v * 100)}%`;
const panLabel = (pan: number) => {
  const v = Math.round(pan * 100);
  return v === 0 ? "Center" : `${Math.abs(v)}% ${v < 0 ? "left" : "right"}`;
};

export function Inspector(props: Props) {
  const s = () => props.session;
  const onTrack = (edit: (track: Track) => void): Edit => {
    const id = props.track?.id;
    return (p) => {
      const track = p.tracks.find((t) => t.id === id);
      if (track) edit(track);
    };
  };

  const rename = (input: HTMLInputElement, track: Track) => {
    const name = input.value.trim();
    const taken = props.project.tracks.some((t) => t.id !== track.id && t.name.toLowerCase() === name.toLowerCase());
    if (name && !taken) return s().commit(onTrack((t) => (t.name = name)));
    input.value = track.name;
    if (taken) props.session.toast(`There's already a track called "${name}"`, "error");
  };

  const duplicate = () => {
    const id = newId("t");
    s().commit((p) => {
      const at = p.tracks.findIndex((t) => t.id === props.track?.id);
      const source = p.tracks[at];
      p.tracks.splice(at + 1, 0, { ...structuredClone(source), id, name: uniqueTrackName(p.tracks, `${source.name} copy`) });
    });
    props.onSelectTrack(id);
  };

  return (
    <aside class="inspector" aria-label="Track and song settings">
      <Show when={props.track}>
        {(track) => (
          <section aria-labelledby="track-heading" style={{ "--track": track().color }}>
            <h2 id="track-heading">Track</h2>
            <label class="stack">
              Name
              <input
                class="field"
                value={track().name}
                maxlength="80"
                spellcheck={false}
                onChange={(e) => rename(e.currentTarget, track())}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </label>
            <Show when={track().kind === "synth"}>
              <label class="stack">
                Instrument
                <select
                  class="field"
                  value={track().instrument}
                  onChange={(e) => {
                    const id = e.currentTarget.value;
                    s().commit(onTrack((t) => (t.instrument = id)));
                  }}
                >
                  <For each={s().instruments()}>
                    {(inst) => (
                      <option value={inst.id} selected={inst.id === track().instrument}>
                        {inst.name}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </Show>
            <Slider
              label="Volume"
              display={percent(track().volume)}
              min={0}
              max={1.5}
              value={track().volume}
              onInput={(v) => s().preview(onTrack((t) => (t.volume = v)))}
              onChange={s().endPreview}
            />
            <Slider
              label="Pan"
              display={panLabel(track().pan)}
              min={-1}
              max={1}
              step={0.05}
              origin={0}
              value={track().pan}
              onInput={(v) => s().preview(onTrack((t) => (t.pan = v)))}
              onChange={s().endPreview}
            />
            <div class="pair">
              <button class="btn" onClick={duplicate}>
                Duplicate
              </button>
              <button class="btn" onClick={props.onDeleteTrack}>
                Delete
              </button>
            </div>
          </section>
        )}
      </Show>

      <section aria-labelledby="song-heading">
        <h2 id="song-heading">Song</h2>
        <Slider
          label="Master"
          display={percent(props.project.master.volume)}
          min={0}
          max={1.5}
          value={props.project.master.volume}
          onInput={(v) => s().preview((p) => (p.master.volume = v))}
          onChange={s().endPreview}
        />
        <Slider
          label="Space"
          display={percent(props.project.master.space ?? 0)}
          min={0}
          max={1}
          value={props.project.master.space ?? 0}
          onInput={(v) => s().preview((p) => (p.master.space = v))}
          onChange={s().endPreview}
        />
        <Slider
          label="Swing"
          display={percent(props.project.swing ?? 0)}
          min={0}
          max={0.5}
          value={props.project.swing ?? 0}
          onInput={(v) => s().preview((p) => (p.swing = v))}
          onChange={s().endPreview}
        />
        <label class="stack">
          Notes
          <textarea
            class="field"
            rows="3"
            maxlength="4000"
            placeholder="Anything the next person or agent should know"
            value={props.project.notes ?? ""}
            onChange={(e) => {
              const notes = e.currentTarget.value;
              s().commit((p) => {
                if (notes.trim()) p.notes = notes;
                else delete p.notes;
              });
            }}
          />
        </label>
      </section>
    </aside>
  );
}
