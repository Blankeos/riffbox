import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import type { BoardData, BoardDraft, RiffProject } from "../types";
import { songBeats, TRACK_PALETTE } from "../types";
import * as api from "../lib/api";
import { IconCheck, IconPause, IconPlay, IconPlus, IconTrash } from "../icons";

interface Props {
  refreshKey: number;
  onBack: () => void;
  onOpenSong: () => void;
  onOpenDraft: (name: string) => void;
  onAcceptDraft: (name: string) => void | Promise<unknown>;
  onDeleteDraft: (name: string) => void | Promise<unknown>;
  onCreateDraft: (name: string) => void | boolean | Promise<void | boolean>;
  onError: (message: string) => void;
}

function relativeTime(ms: number, now = Date.now()): string {
  const sec = Math.max(0, Math.round((now - ms) / 1000));
  if (sec < 50) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  return `${day}d ago`;
}

function countNotes(p: RiffProject): number {
  return p.tracks.reduce((sum, t) => sum + t.notes.length, 0);
}

function MiniArrangement(props: { project: RiffProject }) {
  const W = 264;
  const H = 76;
  const tracks = () => props.project.tracks.slice(0, 6);
  const totalBeats = () => Math.max(1, songBeats(props.project));
  const rowH = () => (H - 8) / Math.max(1, tracks().length);
  return (
    <svg class="board-mini" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Arrangement preview: ${props.project.tracks.length} tracks`}>
      <line x1="0" y1="0" x2="0" y2={H} class="board-mini-edge" />
      <For each={tracks()}>
        {(track, i) => {
          const y = () => 4 + i() * rowH();
          const h = () => rowH();
          const color = () => track.color ?? TRACK_PALETTE[i() % TRACK_PALETTE.length];
          return (
            <g>
              <For each={track.notes}>
                {(n) => (
                  <rect
                    x={(n.start / totalBeats()) * W}
                    y={y() + h() * 0.18}
                    width={Math.max(1.2, (n.length / totalBeats()) * W)}
                    height={Math.max(2, h() * 0.64)}
                    rx="1"
                    fill={color()}
                    opacity={0.42 + (n.velocity ?? 0.8) * 0.5}
                  />
                )}
              </For>
              <For each={track.clips ?? []}>
                {(c) => (
                  <rect
                    x={(c.start / totalBeats()) * W}
                    y={y() + h() * 0.24}
                    width={Math.max(2, ((c.length ?? 0) / totalBeats()) * W)}
                    height={Math.max(2, h() * 0.52)}
                    rx="2"
                    fill={color()}
                    opacity="0.72"
                  />
                )}
              </For>
            </g>
          );
        }}
      </For>
    </svg>
  );
}

export function Board(props: Props) {
  const [board, setBoard] = createSignal<BoardData | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [newOpen, setNewOpen] = createSignal(false);
  const [newName, setNewName] = createSignal("");
  const [creating, setCreating] = createSignal(false);
  const [confirm, setConfirm] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal<string | null>(null);
  const [playing, setPlaying] = createSignal<string | null>(null);
  const [playingLoading, setPlayingLoading] = createSignal<string | null>(null);
  const [now, setNow] = createSignal(Date.now());
  let previewAudio: HTMLAudioElement | null = null;
  let previewUrl: string | null = null;
  let previewAbort: AbortController | null = null;
  let previewGen = 0;
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  let loadSeq = 0;
  let disposed = false;
  let newNameInput: HTMLInputElement | undefined;
  let newDraftBtn: HTMLButtonElement | undefined;

  const clockTimer = setInterval(() => setNow(Date.now()), 30000);

  const stopPreview = () => {
    previewGen++;
    previewAbort?.abort();
    previewAbort = null;
    if (previewAudio) {
      previewAudio.onended = null;
      previewAudio.pause();
      previewAudio = null;
    }
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    setPlaying(null);
    setPlayingLoading(null);
  };

  const load = async () => {
    const seq = ++loadSeq;
    try {
      const data = await api.fetchBoard();
      if (disposed || seq !== loadSeq) return;
      setBoard(data);
      setLoadError(null);
    } catch (err) {
      if (disposed || seq !== loadSeq) return;
      const message = err instanceof Error ? err.message : String(err);
      setLoadError(message);
      props.onError(message);
    } finally {
      if (!disposed && seq === loadSeq) setLoading(false);
    }
  };

  const retry = () => {
    setLoading(true);
    setLoadError(null);
    void load();
  };

  createEffect(() => {
    props.refreshKey;
    stopPreview();
    void load();
  });
  onCleanup(() => {
    disposed = true;
    stopPreview();
    clearInterval(clockTimer);
    if (confirmTimer) clearTimeout(confirmTimer);
  });

  createEffect(() => {
    if (!newOpen()) return;
    queueMicrotask(() => {
      if (!newNameInput || disposed) return;
      newNameInput.focus();
      newNameInput.select();
    });
  });

  const focusWhenReady = (selector: string, attempts = 8) => {
    const tryFocus = (left: number) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el) {
        el.focus();
        return;
      }
      if (left > 0) setTimeout(() => tryFocus(left - 1), 40);
    };
    setTimeout(() => tryFocus(attempts), 0);
  };
  const focusNewTrigger = () => focusWhenReady(".board .board-actions .accent-soft");

  const closeNew = (restoreFocus = true) => {
    setNewOpen(false);
    setNewName("");
    if (restoreFocus) focusNewTrigger();
  };

  const flashConfirm = (key: string) => {
    if (confirmTimer) clearTimeout(confirmTimer);
    setConfirm(key);
    confirmTimer = setTimeout(() => setConfirm(null), 3000);
  };

  const runAction = async (key: string, fn: () => void | Promise<unknown>) => {
    if (pending()) return;
    setPending(key);
    try {
      await fn();
    } finally {
      if (!disposed) setPending(null);
    }
  };

  const togglePreview = async (key: string, project: RiffProject) => {
    if (playingLoading() === key) {
      stopPreview();
      return;
    }
    if (playing() === key) {
      stopPreview();
      return;
    }
    stopPreview();
    const gen = previewGen;
    setPlayingLoading(key);
    const ac = new AbortController();
    previewAbort = ac;
    try {
      const buf = await api.fetchPlaybackWav(project, ac.signal);
      if (disposed || gen !== previewGen) return;
      previewAbort = null;
      const blob = new Blob([buf], { type: "audio/wav" });
      previewUrl = URL.createObjectURL(blob);
      const audio = new Audio(previewUrl);
      previewAudio = audio;
      audio.onended = () => {
        if (previewAudio === audio && gen === previewGen) stopPreview();
      };
      await audio.play();
      if (disposed || gen !== previewGen) {
        audio.pause();
        return;
      }
      setPlaying(key);
      setPlayingLoading(null);
    } catch (err) {
      if (disposed || gen !== previewGen || ac.signal.aborted) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      stopPreview();
      props.onError(err instanceof Error ? err.message : String(err));
    } finally {
      if (gen === previewGen) setPlayingLoading(null);
    }
  };

  const submitNewDraft = async () => {
    const name = newName().trim();
    if (!name || creating()) return;
    setCreating(true);
    try {
      const result = await props.onCreateDraft(name);
      if (result !== false) {
        if (!disposed) {
          setNewOpen(false);
          setNewName("");
        }
        focusNewTrigger();
      } else if (disposed) {
        // The board was re-rendered while the request failed; keep the form open in the new instance.
      }
    } catch (err) {
      if (!disposed) props.onError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!disposed) setCreating(false);
    }
  };

  const timestampOf = (d: BoardDraft) => relativeTime(d.mtimeMs, now());

  const previewLabel = (key: string) =>
    playingLoading() === key ? "Rendering…" : playing() === key ? "Stop" : "Audition";

  return (
    <section class="board" aria-label="Drafts board">
      <header class="board-head">
        <div class="board-intro">
          <div class="board-kicker">Review · compare · commit</div>
          <h1 class="board-title">Drafts board</h1>
          <p class="board-sub">
            Every version in one place. Audition each one, open it to keep shaping, or accept it as the song.
          </p>
        </div>
        <div class="board-actions">
          <button class="btn" type="button" onClick={() => props.onBack()}>
            Back to studio
          </button>
          <button
            ref={newDraftBtn}
            class="btn accent-soft"
            type="button"
            aria-expanded={newOpen()}
            onClick={() => {
              if (newOpen()) {
                queueMicrotask(() => {
                  newNameInput?.focus();
                  newNameInput?.select();
                });
              } else {
                setNewName("");
                setNewOpen(true);
              }
            }}
          >
            <IconPlus size={13} />
            New draft
          </button>
        </div>
      </header>

      <Show when={newOpen()}>
        <form
          class="board-new"
          onSubmit={(e) => {
            e.preventDefault();
            void submitNewDraft();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (!creating()) closeNew();
            }
          }}
        >
          <label for="board-new-name">Branch a new draft from the song</label>
          <div class="board-new-row">
            <input
              ref={newNameInput}
              id="board-new-name"
              class="text-input"
              value={newName()}
              placeholder="e.g. agent-warmer, bridge-idea, stripped"
              maxlength="48"
              spellcheck={false}
              autocomplete="off"
              autocapitalize="none"
              aria-describedby="board-new-hint"
              onInput={(e) => setNewName(e.currentTarget.value)}
            />
            <button class="btn primary" type="submit" disabled={creating() || !newName().trim()}>
              {creating() ? "Creating…" : "Create draft"}
            </button>
            <button class="btn ghost" type="button" disabled={creating()} onClick={() => closeNew()}>
              Cancel
            </button>
          </div>
          <small class="board-new-hint" id="board-new-hint">
            Drafts live in <code>drafts/&lt;name&gt;.json</code> and never touch the song until accepted.
          </small>
        </form>
      </Show>

      <Show
        when={board()}
        fallback={
          <Show
            when={loadError() && !loading()}
            fallback={
              <div class="board-empty" role="status">
                <strong>Loading board…</strong>
              </div>
            }
          >
            <div class="board-empty-card board-error" role="alert">
              <strong>Couldn't load drafts</strong>
              <p>{loadError()}</p>
              <button class="btn small accent-soft" type="button" onClick={retry}>
                Try again
              </button>
            </div>
          </Show>
        }
      >
        {(data) => (
          <div class="board-grid">
            <article class="board-card song-card">
              <div class="board-card-top">
                <span class="board-badge song">Song</span>
                <span class="board-time">now</span>
              </div>
              <h2 class="board-card-title">{data().main.name}</h2>
              <div class="board-card-meta">
                <span>{data().main.bpm} BPM</span>
                <span>{data().main.bars} bars</span>
                <Show when={(data().main.key ?? "").trim()}>
                  <span>{data().main.key}</span>
                </Show>
                <span>
                  {data().main.tracks.length} track{data().main.tracks.length === 1 ? "" : "s"}
                </span>
              </div>
              <MiniArrangement project={data().main} />
              <div class="board-tracks">
                <For each={data().main.tracks.slice(0, 5)}>
                  {(t, i) => (
                    <span class="board-track-chip">
                      <i style={{ background: t.color ?? TRACK_PALETTE[i() % TRACK_PALETTE.length] }} />
                      {t.name}
                    </span>
                  )}
                </For>
                <Show when={data().main.tracks.length > 5}>
                  <span class="board-more">+{data().main.tracks.length - 5}</span>
                </Show>
              </div>
              <div class="board-card-actions">
                <button
                  class="btn small"
                  type="button"
                  aria-busy={playingLoading() === "song"}
                  title={playingLoading() === "song" ? "Cancel audition" : "Audition the song"}
                  onClick={() => void togglePreview("song", data().main)}
                >
                  <Show when={playing() === "song"} fallback={<IconPlay size={12} />}>
                    <IconPause size={12} />
                  </Show>
                  {previewLabel("song")}
                </button>
                <span class="board-spacer" />
                <button class="btn small primary" type="button" onClick={() => props.onOpenSong()}>
                  Open studio
                </button>
              </div>
            </article>

            <For each={data().drafts}>
              {(d) => (
                <article class="board-card draft-card">
                  <div class="board-card-top">
                    <span class="board-badge draft" title={d.name}>
                      Draft · {d.name}
                    </span>
                    <span class="board-time">{timestampOf(d)}</span>
                  </div>
                  <h2 class="board-card-title">{d.project.name}</h2>
                  <div class="board-card-meta">
                    <span>{d.project.bpm} BPM</span>
                    <span>{d.project.bars} bars</span>
                    <Show when={(d.project.key ?? "").trim()}>
                      <span>{d.project.key}</span>
                    </Show>
                    <span>
                      {d.project.tracks.length} track{d.project.tracks.length === 1 ? "" : "s"} ·{" "}
                      {countNotes(d.project)} notes
                    </span>
                  </div>
                  <MiniArrangement project={d.project} />
                  <div class="board-tracks">
                    <For each={d.project.tracks.slice(0, 5)}>
                      {(t, i) => (
                        <span class="board-track-chip">
                          <i style={{ background: t.color ?? TRACK_PALETTE[i() % TRACK_PALETTE.length] }} />
                          {t.name}
                        </span>
                      )}
                    </For>
                    <Show when={d.project.tracks.length > 5}>
                      <span class="board-more">+{d.project.tracks.length - 5}</span>
                    </Show>
                  </div>
                  <div class="board-card-actions">
                    <button
                      class="btn small"
                      type="button"
                      aria-busy={playingLoading() === `draft:${d.name}`}
                      title={playingLoading() === `draft:${d.name}` ? "Cancel audition" : "Audition this draft"}
                      onClick={() => void togglePreview(`draft:${d.name}`, d.project)}
                    >
                      <Show when={playing() === `draft:${d.name}`} fallback={<IconPlay size={12} />}>
                        <IconPause size={12} />
                      </Show>
                      {previewLabel(`draft:${d.name}`)}
                    </button>
                    <span class="board-spacer" />
                    <button
                      class="btn small primary"
                      type="button"
                      disabled={!!pending()}
                      onClick={() => props.onOpenDraft(d.name)}
                      title={`Open draft "${d.name}" in the studio`}
                    >
                      Open
                    </button>
                    <button
                      class="btn small"
                      type="button"
                      disabled={!!pending()}
                      title="Accept this draft as the song"
                      onClick={() => {
                        const key = `accept:${d.name}`;
                        if (confirm() === key) {
                          setConfirm(null);
                          stopPreview();
                          void runAction(key, async () => {
                            await props.onAcceptDraft(d.name);
                            focusWhenReady(".song-card .board-card-actions .btn.primary");
                          });
                        } else {
                          flashConfirm(key);
                        }
                      }}
                    >
                      <IconCheck size={12} />
                      {confirm() === `accept:${d.name}` ? "Accept as song?" : "Accept"}
                    </button>
                    <button
                      class={`icon-btn small danger${confirm() === `delete:${d.name}` ? " confirming" : ""}`}
                      type="button"
                      disabled={!!pending()}
                      aria-label={
                        confirm() === `delete:${d.name}`
                          ? `Confirm delete draft ${d.name}`
                          : `Delete draft ${d.name}`
                      }
                      title={confirm() === `delete:${d.name}` ? "Click again to delete" : "Delete draft"}
                      onClick={() => {
                        const key = `delete:${d.name}`;
                        if (confirm() === key) {
                          setConfirm(null);
                          stopPreview();
                          void runAction(key, async () => {
                            await props.onDeleteDraft(d.name);
                            focusNewTrigger();
                          });
                        } else {
                          flashConfirm(key);
                        }
                      }}
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>
                </article>
              )}
            </For>

            <Show when={data().drafts.length === 0}>
              <div class="board-empty-card">
                <span class="board-empty-icon">
                  <IconPlus size={16} />
                </span>
                <strong>No drafts yet</strong>
                <p>
                  Ask your agent for versions — <code>riffbox draft new agent-warmer --from main</code> — then
                  audition them side by side here and keep the best.
                </p>
                <button
                  class="btn small accent-soft"
                  type="button"
                  onClick={() => {
                    setNewName("");
                    setNewOpen(true);
                  }}
                >
                  Start a draft
                </button>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </section>
  );
}
