import { createEffect, createSignal, For, Show } from "solid-js";
import type { InstrumentInfo, RiffProject, Track } from "../types";
import { TRACK_PALETTE, newId, uniqueTrackName } from "../types";
import { Range } from "./Range";

interface Props {
  project: RiffProject;
  track: Track | null;
  instruments: InstrumentInfo[];
  onLive: (mutator: (p: RiffProject) => void) => void;
  onCommit: (label: string, mutator: (p: RiffProject) => void) => void;
  onFinishPreview: () => void;
  onDeleteTrack: () => void;
}

export function Inspector(props: Props) {
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  createEffect(() => {
    props.track?.id;
    setConfirmDelete(false);
  });

  const patchTrack = (fn: (t: Track) => void) => {
    const id = props.track?.id;
    if (!id) return;
    props.onCommit("Edit track", (p) => {
      const t = p.tracks.find((tr) => tr.id === id);
      if (t) fn(t);
    });
  };
  const liveTrack = (fn: (t: Track) => void) => {
    const id = props.track?.id;
    if (!id) return;
    props.onLive((p) => {
      const t = p.tracks.find((tr) => tr.id === id);
      if (t) fn(t);
    });
  };

  const panLabel = (pan: number) => {
    const p = Math.round(pan * 100);
    if (p === 0) return "C";
    return p < 0 ? `L${Math.abs(p)}` : `R${p}`;
  };

  return (
    <aside class="inspector" aria-label="Inspector">
      <Show
        when={props.track}
        fallback={
          <div class="insp-section">
            <div class="insp-label">Track</div>
            <div class="insp-empty">Select a track to tweak its sound, level and pan.</div>
          </div>
        }
      >
        {(track) => (
          <>
            <div class="insp-section">
              <div class="insp-label">Track</div>
              <div class="insp-field">
                <label for="insp-name">Name</label>
                <input
                  id="insp-name"
                  class="text-input"
                  value={track().name}
                  spellcheck={false}
                  onChange={(e) => {
                    const name = e.currentTarget.value.trim();
                    const current = track().name;
                    const clash =
                      name &&
                      props.project.tracks.some(
                        (t) => t.id !== track().id && t.name.toLowerCase() === name.toLowerCase(),
                      );
                    if (!name || clash) {
                      e.currentTarget.value = current;
                      return;
                    }
                    patchTrack((t) => {
                      t.name = name;
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
              </div>

              <Show when={track().kind === "synth"}>
                <div class="insp-field">
                  <label for="insp-inst">Instrument</label>
                  <select
                    id="insp-inst"
                    class="select-input"
                    value={track().instrument ?? "keys"}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      patchTrack((t) => {
                        t.instrument = v;
                      });
                    }}
                  >
                    <For each={props.instruments}>
                      {(inst) => <option value={inst.id}>{inst.name}</option>}
                    </For>
                  </select>
                </div>
              </Show>
              <Show when={track().kind === "drums"}>
                <div class="insp-field">
                  <label for="insp-kit">Kit</label>
                  <select id="insp-kit" class="select-input" value={track().instrument ?? "studio"}>
                    <option value="studio">Studio kit</option>
                  </select>
                </div>
              </Show>

              <div class="insp-field">
                <div class="slider-row">
                  <span class="insp-row-label" style={{ flex: 1 }}>
                    Volume
                  </span>
                  <span class="slider-val">{Math.round(track().volume * 100)}%</span>
                </div>
                <Range
                  
                  min="0"
                  max="1.5"
                  step="0.01"
                  value={track().volume}
                  aria-label="Track volume"
                  onInput={(e) => {
                    const v = Number(e.currentTarget.value);
                    liveTrack((t) => {
                      t.volume = v;
                    });
                  }}
                  onChange={props.onFinishPreview}
                />
              </div>

              <div class="insp-field">
                <div class="slider-row">
                  <span class="insp-row-label" style={{ flex: 1 }}>
                    Pan
                  </span>
                  <span class="slider-val">{panLabel(track().pan)}</span>
                </div>
                <Range
                  
                  min="-1"
                  max="1"
                  step="0.05"
                  value={track().pan}
                  aria-label="Track pan"
                  onInput={(e) => {
                    const v = Number(e.currentTarget.value);
                    liveTrack((t) => {
                      t.pan = v;
                    });
                  }}
                  onChange={props.onFinishPreview}
                />
              </div>

              <div class="toggle-row">
                <button
                  class={`toggle-btn${track().mute ? " on-mute" : ""}`}
                  aria-pressed={!!track().mute}
                  onClick={() =>
                    patchTrack((t) => {
                      t.mute = !t.mute;
                    })
                  }
                >
                  Mute
                </button>
                <button
                  class={`toggle-btn${track().solo ? " on-solo" : ""}`}
                  aria-pressed={!!track().solo}
                  onClick={() =>
                    patchTrack((t) => {
                      t.solo = !t.solo;
                    })
                  }
                >
                  Solo
                </button>
              </div>

              <div class="toggle-row">
                <button
                  class="toggle-btn"
                  title="Duplicate this track"
                  onClick={() => {
                    const id = props.track?.id;
                    if (!id) return;
                    props.onCommit("Duplicate track", (p) => {
                      const src = p.tracks.find((tr) => tr.id === id);
                      if (!src) return;
                      const copy = structuredClone(src);
                      copy.id = newId("t");
                      copy.name = uniqueTrackName(p.tracks, `${src.name} copy`);
                      copy.notes = copy.notes.map((n) => ({ ...n, id: newId("n") }));
                      copy.clips = (copy.clips ?? []).map((c) => ({ ...c, id: newId("c") }));
                      const idx = p.tracks.findIndex((tr) => tr.id === id);
                      p.tracks.splice(idx + 1, 0, copy);
                    });
                  }}
                >
                  Duplicate
                </button>
                <button
                  class={`toggle-btn${confirmDelete() ? " on-mute" : ""}`}
                  onClick={() => {
                    if (confirmDelete()) props.onDeleteTrack();
                    else setConfirmDelete(true);
                  }}
                >
                  {confirmDelete() ? "Click again to delete" : "Delete track"}
                </button>
              </div>
            </div>

            <div class="insp-divider" />
          </>
        )}
      </Show>

      <div class="insp-section">
        <div class="insp-label">Song</div>
        <div class="insp-field">
          <div class="slider-row">
            <span class="insp-row-label" style={{ flex: 1 }}>
              Master
            </span>
            <span class="slider-val">{Math.round(props.project.master.volume * 100)}%</span>
          </div>
          <Range
            
            min="0"
            max="1.5"
            step="0.01"
            value={props.project.master.volume}
            aria-label="Master volume"
            onInput={(e) => {
              const v = Number(e.currentTarget.value);
              props.onLive((p) => {
                p.master.volume = v;
              });
            }}
            onChange={props.onFinishPreview}
          />
        </div>
        <div class="insp-field">
          <div class="slider-row">
            <span class="insp-row-label" style={{ flex: 1 }}>
              Space
            </span>
            <span class="slider-val">{Math.round((props.project.master.space ?? 0) * 100)}%</span>
          </div>
          <Range
            
            min="0"
            max="1"
            step="0.01"
            value={props.project.master.space ?? 0}
            aria-label="Reverb and delay space"
            onInput={(e) => {
              const v = Number(e.currentTarget.value);
              props.onLive((p) => {
                p.master.space = v;
              });
            }}
            onChange={props.onFinishPreview}
          />
        </div>
        <div class="insp-field">
          <div class="slider-row">
            <span class="insp-row-label" style={{ flex: 1 }}>
              Swing
            </span>
            <span class="slider-val">{Math.round((props.project.swing ?? 0) * 100)}%</span>
          </div>
          <Range
            
            min="0"
            max="0.5"
            step="0.01"
            value={props.project.swing ?? 0}
            aria-label="Swing amount"
            onInput={(e) => {
              const v = Number(e.currentTarget.value);
              props.onLive((p) => {
                p.swing = v;
              });
            }}
            onChange={props.onFinishPreview}
          />
        </div>
        <div class="insp-field">
          <label for="insp-notes">Notes for collaborators</label>
          <textarea
            id="insp-notes"
            class="text-input"
            rows="2"
            style={{ height: "auto", padding: "6px 8px", resize: "vertical", "min-height": "48px" }}
            placeholder="Hints for whoever picks this up next…"
            value={props.project.notes ?? ""}
            spellcheck={false}
            onChange={(e) => {
              const v = e.currentTarget.value;
              props.onCommit("Edit notes", (p) => {
                if (v.trim()) p.notes = v;
                else delete p.notes;
              });
            }}
          />
        </div>
      </div>

      <Show when={props.track}>
        <div class="insp-divider" />
        <div class="insp-section">
          <div class="insp-label">How it works</div>
          <div class="insp-blurb">
            Saves to <code>song.json</code> as you edit. Agents can edit the same files with the CLI or MCP.
          </div>
        </div>
      </Show>
    </aside>
  );
}
