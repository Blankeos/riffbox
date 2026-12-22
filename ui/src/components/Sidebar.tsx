import { createSignal, For, Index, onCleanup, onMount, Show } from "solid-js";
import type { DraftInfo, InstrumentInfo, RiffProject, Track, TrackKind } from "../types";
import { TRACK_PALETTE } from "../types";
import { IconCheck, IconClose, IconDrums, IconKeyboard, IconMic, IconPlus, IconTrash, IconWave } from "../icons";

interface Props {
  project: RiffProject;
  mainProject: RiffProject;
  drafts: DraftInfo[];
  draft: string | null;
  selectedTrackId: string | null;
  instruments: InstrumentInfo[];
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenDraft: (name: string | null) => void;
  onNewDraft: (name: string) => void;
  onAcceptDraft: (name: string) => void;
  onDeleteDraft: (name: string) => void;
  onSelectTrack: (id: string) => void;
  onAddTrack: (kind: TrackKind, instrument?: string) => void;
  onToggleMute: (id: string) => void;
  onToggleSolo: (id: string) => void;
}

export function Sidebar(props: Props) {
  const [adding, setAdding] = createSignal(false);
  const [creatingDraft, setCreatingDraft] = createSignal(false);
  const [draftName, setDraftName] = createSignal("");
  const [confirmDelete, setConfirmDelete] = createSignal<string | null>(null);
  let addWrap!: HTMLDivElement;
  let draftInput: HTMLInputElement | undefined;

  const onDocDown = (e: MouseEvent) => {
    if (adding() && addWrap && !addWrap.contains(e.target as Node)) setAdding(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      setAdding(false);
      setCreatingDraft(false);
    }
  };
  onMount(() => {
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
  });
  onCleanup(() => {
    document.removeEventListener("mousedown", onDocDown);
    document.removeEventListener("keydown", onKey);
  });

  const mainNotes = () => props.project.tracks.reduce((sum, t) => sum + t.notes.length, 0);
  const instrumentLabel = (t: Track) => {
    if (t.kind === "audio") return "audio take";
    if (t.kind === "drums") return "drums";
    return props.instruments.find((i) => i.id === t.instrument)?.name ?? t.instrument ?? "synth";
  };

  const submitDraft = () => {
    const name = draftName().trim();
    if (!name) return;
    props.onNewDraft(name);
    setDraftName("");
    setCreatingDraft(false);
  };

  const notesForDraft = (d: DraftInfo) => `${d.bpm} BPM · ${d.tracks} tracks`;

  return (
    <>
      <Show when={props.mobileOpen}>
        <div class="sidebar-backdrop" onClick={props.onCloseMobile} />
      </Show>
      <aside class={`sidebar${props.mobileOpen ? " open" : ""}`} aria-label="Drafts and tracks">
      <div class="side-scroll">
        <section class="side-section" aria-label="Drafts">
          <div class="section-head">
            <span class="section-label">Drafts</span>
            <button
              class="icon-btn small"
              title="New draft from current song"
              aria-label="New draft"
              onClick={() => {
                setCreatingDraft(true);
                setDraftName("");
                queueMicrotask(() => draftInput?.focus());
              }}
            >
              <IconPlus size={13} />
            </button>
          </div>

          <Show when={creatingDraft()}>
            <div class="new-draft-form">
              <input
                ref={draftInput}
                value={draftName()}
                placeholder="draft name"
                aria-label="New draft name"
                spellcheck={false}
                onInput={(e) => setDraftName(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitDraft();
                  if (e.key === "Escape") setCreatingDraft(false);
                }}
              />
              <button class="icon-btn small" aria-label="Create draft" onClick={submitDraft}>
                <IconCheck size={13} />
              </button>
              <button class="icon-btn small" aria-label="Cancel" onClick={() => setCreatingDraft(false)}>
                <IconClose size={13} />
              </button>
            </div>
          </Show>

          <div
            class={`draft-row${props.draft === null ? " active" : ""}`}
            role="button"
            tabindex="0"
            onClick={() => props.onOpenDraft(null)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                props.onOpenDraft(null);
              }
            }}
          >
            <span class="draft-dot" />
            <div class="draft-info">
              <div class="draft-name">Song</div>
              <div class="draft-sub">
                {props.mainProject.name} · {props.mainProject.bpm} BPM
              </div>
            </div>
          </div>

          <For each={props.drafts}>
            {(d) => (
              <div
                class={`draft-row${props.draft === d.name ? " active" : ""}${
                  confirmDelete() === d.name ? " confirming" : ""
                }`}
                role="button"
                tabindex="0"
                onClick={() => {
                  if (confirmDelete() !== d.name) props.onOpenDraft(d.name);
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    props.onOpenDraft(d.name);
                  }
                }}
              >
                <span class="draft-dot" />
                <div class="draft-info">
                  <div class="draft-name">{d.name}</div>
                  <div class="draft-sub">{notesForDraft(d)}</div>
                </div>
                <div class="draft-actions">
                  <Show
                    when={confirmDelete() === d.name}
                    fallback={
                      <>
                        <Show when={props.draft === d.name}>
                          <button
                            class="icon-btn small"
                            title="Accept draft as song"
                            aria-label={`Accept draft ${d.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onAcceptDraft(d.name);
                            }}
                          >
                            <IconCheck size={13} />
                          </button>
                        </Show>
                        <button
                          class="icon-btn small danger"
                          title="Delete draft"
                          aria-label={`Delete draft ${d.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDelete(d.name);
                          }}
                        >
                          <IconTrash size={13} />
                        </button>
                      </>
                    }
                  >
                    <button
                      class="btn small danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDelete(null);
                        props.onDeleteDraft(d.name);
                      }}
                    >
                      Delete?
                    </button>
                    <button
                      class="icon-btn small"
                      aria-label="Cancel delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDelete(null);
                      }}
                    >
                      <IconClose size={12} />
                    </button>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </section>

        <section class="side-section" aria-label="Tracks">
          <div class="section-head">
            <span class="section-label">
              Tracks <span class="section-count">{props.project.tracks.length}</span>
            </span>
          </div>
          <Index each={props.project.tracks}>
            {(track) => (
              <div
                class={`track-row${props.selectedTrackId === track().id ? " active" : ""}`}
                role="button"
                tabindex="0"
                onClick={() => props.onSelectTrack(track().id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    props.onSelectTrack(track().id);
                  }
                }}
              >
                <span class="track-swatch" style={{ background: track().color ?? TRACK_PALETTE[0] }} />
                <div class="track-text">
                  <div class="track-name">{track().name}</div>
                  <div class="track-kind">{instrumentLabel(track())}</div>
                </div>
                <div class="track-buttons" onClick={(e) => e.stopPropagation()}>
                  <button
                    class={`ms-btn${track().mute ? " mute-on" : ""}`}
                    aria-label={`Mute ${track().name}`}
                    aria-pressed={!!track().mute}
                    title="Mute"
                    onClick={() => props.onToggleMute(track().id)}
                  >
                    M
                  </button>
                  <button
                    class={`ms-btn${track().solo ? " solo-on" : ""}`}
                    aria-label={`Solo ${track().name}`}
                    aria-pressed={!!track().solo}
                    title="Solo"
                    onClick={() => props.onToggleSolo(track().id)}
                  >
                    S
                  </button>
                </div>
              </div>
            )}
          </Index>

          <div class="add-track-wrap" ref={addWrap}>
            <button
              class="add-track-btn"
              aria-expanded={adding()}
              aria-haspopup="menu"
              onClick={() => setAdding(!adding())}
            >
              <IconPlus size={13} /> Add track
            </button>
            <Show when={adding()}>
              <div class="add-menu" role="menu">
                <div class="add-menu-label">Drums</div>
                <button
                  class="add-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setAdding(false);
                    props.onAddTrack("drums", "studio");
                  }}
                >
                  <span class="add-menu-icon">
                    <IconDrums size={14} />
                  </span>
                  <span>
                    <strong>Studio kit</strong>
                    <small>Kick, snare, hats, claps, toms</small>
                  </span>
                </button>
                <div class="add-menu-label">Synth</div>
                <For each={props.instruments}>
                  {(inst) => (
                    <button
                      class="add-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setAdding(false);
                        props.onAddTrack("synth", inst.id);
                      }}
                    >
                      <span class="add-menu-icon">
                        <IconKeyboard size={14} />
                      </span>
                      <span>
                        <strong>{inst.name}</strong>
                        <small>{inst.blurb}</small>
                      </span>
                    </button>
                  )}
                </For>
                <div class="add-menu-label">Voice / audio</div>
                <button
                  class="add-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setAdding(false);
                    props.onAddTrack("audio");
                  }}
                >
                  <span class="add-menu-icon">
                    <IconMic size={14} />
                  </span>
                  <span>
                    <strong>Audio track</strong>
                    <small>Hold recorded takes and clips</small>
                  </span>
                </button>
              </div>
            </Show>
          </div>
        </section>
      </div>
      </aside>
    </>
  );
}
