import { createEffect, createSignal, For, Index, on, onCleanup, Show } from "solid-js";
import { songLengthBeats, type BoardData, type RiffProject } from "../types";
import * as api from "../lib/api";
import { errorText, plural, timeAgo } from "../lib/format";
import type { Player } from "../lib/player";
import type { Session } from "../lib/session";
import { trackShape } from "../lib/trackShape";
import { ConfirmButton } from "./ConfirmButton";
import { NewDraftForm } from "./NewDraftForm";
import { IconPlay, IconPlus, IconStop, IconTrash } from "../icons";

interface Props {
  session: Session;
  player: Player;
  now: number;
  onOpen: (draft: string | null) => void;
}

interface Version {
  /** null is the song itself. */
  draft: string | null;
  project: RiffProject;
  mtimeMs: number;
}

export function Board(props: Props) {
  const [board, setBoard] = createSignal<BoardData | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [creating, setCreating] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const audition = createAudition((err) => props.session.toast(errorText(err), "error"));

  const load = async () => {
    try {
      setBoard(await api.fetchBoard());
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  };
  createEffect(on([props.session.diskTick, props.session.opened], () => void load()));

  // Only one thing plays at a time.
  createEffect(() => {
    if (props.player.playing()) audition.stop();
  });

  const versions = (): Version[] => {
    const data = board();
    if (!data) return [];
    return [
      { draft: null, project: data.main, mtimeMs: data.mainMtimeMs },
      ...data.drafts.map((d) => ({ draft: d.name, project: d.project, mtimeMs: d.mtimeMs })),
    ];
  };

  const act = async (action: () => Promise<unknown>) => {
    audition.stop();
    setBusy(true);
    await action();
    setBusy(false);
  };

  return (
    <section class="board" aria-labelledby="board-heading">
      <header>
        <h2 id="board-heading">Drafts board</h2>
        <button class="btn" type="button" onClick={() => setCreating(true)}>
          <IconPlus size={16} /> New draft
        </button>
      </header>
      <Show when={creating()}>
        <NewDraftForm onCreate={(name) => props.session.newDraft(name, null)} onClose={() => setCreating(false)} />
      </Show>
      <Show when={error()}>
        <p class="problem" role="alert">
          Couldn't load the drafts: {error()}
        </p>
      </Show>

      <div class="board-grid">
        <Index each={versions()}>
          {(v) => {
            const name = () => v().draft ?? "Song";
            // Draft names are never empty, so "" is free for the song.
            const key = () => v().draft ?? "";
            const state = () => audition.stateOf(key());
            return (
              <article class="card" classList={{ main: v().draft === null }}>
                <header>
                  <h3>{name()}</h3>
                  <small>{timeAgo(v().mtimeMs, props.now)}</small>
                </header>
                <p>
                  <Show when={v().project.name !== board()?.main.name}>
                    {v().project.name}
                    <br />
                  </Show>
                  {[`${v().project.bpm} BPM`, v().project.key, plural(v().project.bars, "bar"), plural(v().project.tracks.length, "track")]
                    .filter(Boolean)
                    .join(", ")}
                </p>
                <Overview project={v().project} />
                <footer>
                  <button
                    class="btn"
                    classList={{ primary: v().draft === null }}
                    type="button"
                    aria-label={`${state() ? "Stop" : "Play"} ${name()}`}
                    aria-busy={state() === "loading"}
                    onClick={() => {
                      props.player.pause();
                      audition.toggle(key(), v().project);
                    }}
                  >
                    {state() ? <IconStop size={14} /> : <IconPlay size={14} />}
                    {state() === "loading" ? "Rendering…" : state() ? "Stop" : "Play"}
                  </button>
                  <button class="btn" type="button" aria-label={`Open ${name()}`} onClick={() => props.onOpen(v().draft)}>
                    Open
                  </button>
                  <Show when={v().draft}>
                    {(draft) => (
                      <>
                        <button
                          class="btn"
                          type="button"
                          aria-label={`Use ${draft()} as the song`}
                          disabled={busy()}
                          onClick={() => void act(() => props.session.acceptDraft(draft()))}
                        >
                          Use as song
                        </button>
                        <ConfirmButton
                          class="icon-btn"
                          label={`Delete draft ${draft()}`}
                          confirmLabel="Delete?"
                          disabled={busy()}
                          onConfirm={() => void act(() => props.session.deleteDraft(draft()))}
                        >
                          <IconTrash size={16} />
                        </ConfirmButton>
                      </>
                    )}
                  </Show>
                </footer>
              </article>
            );
          }}
        </Index>
        <Show when={!board() && !error()}>
          <p class="empty">Loading…</p>
        </Show>
        <Show when={board()?.drafts.length === 0}>
          <p class="empty">
            No drafts yet. Start one here, or have an agent run <code>riffbox draft new &lt;name&gt;</code>.
          </p>
        </Show>
      </div>
    </section>
  );
}

function Overview(props: { project: RiffProject }) {
  return (
    <div class="overview" aria-hidden="true">
      <For each={props.project.tracks}>
        {(track) => (
          <svg class="shape" viewBox={`0 0 ${songLengthBeats(props.project)} 1`} preserveAspectRatio="none" style={{ "--track": track.color }}>
            <path d={trackShape(track)} />
          </svg>
        )}
      </For>
    </div>
  );
}

/** Plays one version at a time without touching the open song. */
function createAudition(onError: (err: unknown) => void) {
  const [current, setCurrent] = createSignal<{ key: string; state: "loading" | "playing" } | null>(null);
  let end = () => {};

  const stop = () => {
    end();
    end = () => {};
    setCurrent(null);
  };

  const play = async (key: string, project: RiffProject) => {
    stop();
    const abort = new AbortController();
    const audio = new Audio();
    end = () => {
      abort.abort();
      audio.pause();
      URL.revokeObjectURL(audio.src);
    };
    setCurrent({ key, state: "loading" });
    try {
      const wav = await api.fetchPlaybackWav(project, abort.signal);
      if (abort.signal.aborted) return;
      audio.src = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      audio.onended = stop;
      await audio.play();
      if (!abort.signal.aborted) setCurrent({ key, state: "playing" });
    } catch (err) {
      if (abort.signal.aborted) return;
      stop();
      onError(err);
    }
  };

  onCleanup(stop);
  return {
    stop,
    stateOf: (key: string) => (current()?.key === key ? current()!.state : null),
    toggle: (key: string, project: RiffProject) => (current()?.key === key ? stop() : void play(key, project)),
  };
}
