import { createSignal, For, Index, Show, type JSX } from "solid-js";
import type { RiffProject, Track, TrackKind } from "../types";
import type { Session } from "../lib/session";
import { plural } from "../lib/format";
import { ConfirmButton } from "./ConfirmButton";
import { Menu } from "./Menu";
import { NewDraftForm } from "./NewDraftForm";
import { IconDrums, IconKeyboard, IconMic, IconPlus, IconTrash } from "../icons";

interface Props {
  project: RiffProject;
  session: Session;
  selectedTrackId: string | null;
  open: boolean;
  onClose: () => void;
  onOpenDraft: (name: string | null) => void;
  onSelectTrack: (id: string) => void;
  onAddTrack: (kind: TrackKind, instrument?: string) => void;
  onToggle: (id: string, what: "mute" | "solo") => void;
}

export function Sidebar(props: Props) {
  const [creating, setCreating] = createSignal(false);
  const s = () => props.session;

  const sound = (t: Track) => {
    if (t.kind === "audio") return "Audio";
    if (t.kind === "drums") return "Drum kit";
    return s().instruments().find((i) => i.id === t.instrument)?.name ?? t.instrument;
  };

  return (
    <>
      <Show when={props.open}>
        <div class="scrim" onClick={props.onClose} />
      </Show>
      <aside class="sidebar" classList={{ open: props.open }} aria-label="Drafts and tracks">
        <section aria-labelledby="drafts-heading">
          <div class="section-head">
            <h2 id="drafts-heading">Drafts</h2>
            <button
              class="icon-btn small"
              aria-label="New draft"
              title={`New draft from ${s().draft() ? `"${s().draft()}"` : "the song"}`}
              onClick={() => setCreating(true)}
            >
              <IconPlus size={16} />
            </button>
          </div>
          <Show when={creating()}>
            <NewDraftForm onCreate={(name) => s().newDraft(name, s().draft())} onClose={() => setCreating(false)} />
          </Show>
          <div class="row">
            <button class="row-main" aria-current={s().draft() === null} onClick={() => props.onOpenDraft(null)}>
              <strong>Song</strong>
              <small>
                {s().song()?.bpm} BPM, {plural(s().song()?.tracks.length ?? 0, "track")}
              </small>
            </button>
          </div>
          <For each={s().drafts()}>
            {(d) => (
              <div class="row">
                <button class="row-main" aria-current={s().draft() === d.name} onClick={() => props.onOpenDraft(d.name)}>
                  <strong>{d.name}</strong>
                  <small>
                    {d.bpm} BPM, {plural(d.tracks, "track")}
                  </small>
                </button>
                <ConfirmButton
                  class="icon-btn small reveal"
                  label={`Delete draft ${d.name}`}
                  confirmLabel="Delete?"
                  onConfirm={() => void s().deleteDraft(d.name)}
                >
                  <IconTrash size={14} />
                </ConfirmButton>
              </div>
            )}
          </For>
        </section>

        <section aria-labelledby="tracks-heading">
          <div class="section-head">
            <h2 id="tracks-heading">Tracks</h2>
          </div>
          <Index each={props.project.tracks}>
            {(track) => (
              <div class="row" classList={{ muted: track().mute }}>
                <button
                  class="row-main has-swatch"
                  aria-current={props.selectedTrackId === track().id}
                  onClick={() => props.onSelectTrack(track().id)}
                >
                  <i class="swatch" style={{ "--track": track().color }} />
                  <strong>{track().name}</strong>
                  <small>{sound(track())}</small>
                </button>
                <button
                  class="ms-btn mute"
                  aria-label={`Mute ${track().name}`}
                  aria-pressed={!!track().mute}
                  title="Mute"
                  onClick={() => props.onToggle(track().id, "mute")}
                >
                  M
                </button>
                <button
                  class="ms-btn solo"
                  aria-label={`Solo ${track().name}`}
                  aria-pressed={!!track().solo}
                  title="Solo"
                  onClick={() => props.onToggle(track().id, "solo")}
                >
                  S
                </button>
              </div>
            )}
          </Index>

          <Menu
            label="Add track"
            triggerClass="btn add-track"
            trigger={
              <>
                <IconPlus size={14} /> Add track
              </>
            }
          >
            <AddItem name="Studio kit" hint="Kick, snare, hats, claps, toms" icon={<IconDrums size={16} />} onClick={() => props.onAddTrack("drums")} />
            <For each={s().instruments()}>
              {(inst) => (
                <AddItem name={inst.name} hint={inst.blurb} icon={<IconKeyboard size={16} />} onClick={() => props.onAddTrack("synth", inst.id)} />
              )}
            </For>
            <AddItem name="Audio" hint="Recorded takes and WAV clips" icon={<IconMic size={16} />} onClick={() => props.onAddTrack("audio")} />
          </Menu>
        </section>
      </aside>
    </>
  );
}

function AddItem(props: { name: string; hint: string; icon: JSX.Element; onClick: () => void }) {
  return (
    <button class="menu-item" type="button" role="menuitem" tabindex="-1" onClick={() => props.onClick()}>
      {props.icon}
      <span>
        <strong>{props.name}</strong>
        <small>{props.hint}</small>
      </span>
    </button>
  );
}
