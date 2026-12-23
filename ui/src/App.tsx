import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { clamp, GUTTER, newId, songLengthBeats, TRACK_COLORS, uniqueTrackName, type Track, type TrackKind } from "./types";
import type { TakeResponse } from "./lib/api";
import { errorText, plural } from "./lib/format";
import {
  applyNoteEdit,
  cycleNoteId,
  duplicateNoteStart,
  isNativeRangeKey,
  isRangeTarget,
  isTypingTarget,
  keyToNoteEdit,
  trackShortcutIndex,
} from "./lib/keyboard";
import { createPlayer } from "./lib/player";
import { createSession, type SaveState, type Toast } from "./lib/session";
import { ActivityModal } from "./components/ActivityModal";
import { Arrangement } from "./components/Arrangement";
import { Board } from "./components/Board";
import { Editor } from "./components/Editor";
import { ExportModal } from "./components/ExportModal";
import { HumModal } from "./components/HumModal";
import { Inspector } from "./components/Inspector";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { Sidebar } from "./components/Sidebar";
import { Toasts, type ToastItem } from "./components/Toasts";
import { IconKeyboard, IconMoon, IconSun } from "./icons";
import { TopBar } from "./components/TopBar";

const SAVE_LABELS: Record<SaveState, string> = {
  saved: "Saved",
  saving: "Saving…",
  error: "Not saved",
  conflict: "Not saved",
};

const CONTROLS = "button, a, [role='button'], [role^='menuitem']";

export function App() {
  const [toasts, setToasts] = createSignal<ToastItem[]>([]);
  let toastId = 0;
  const toast: Toast = (text, kind = "info") => {
    const id = ++toastId;
    setToasts((list) => [...list.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), kind === "error" ? 7000 : 4000);
  };

  const player = createPlayer();
  const session = createSession(player, toast);
  const { project, draft, commit } = session;
  onCleanup(player.dispose);

  const [trackId, setTrackId] = createSignal<string | null>(null);
  const [noteId, setNoteId] = createSignal<string | null>(null);
  const [view, setView] = createSignal<"studio" | "board">("studio");
  const [modal, setModal] = createSignal<"hum" | "export" | "keys" | "activity" | null>(null);
  const [sidebarOpen, setSidebarOpen] = createSignal(false);
  const [pxPerBeat, setPxPerBeat] = createSignal(64);
  const [snap, setSnap] = createSignal(0.25);
  const [scrollLeft, setScrollLeft] = createSignal(0);
  const [theme, setTheme] = createSignal(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  const [now, setNow] = createSignal(Date.now());
  let stage!: HTMLElement;

  const clock = setInterval(() => setNow(Date.now()), 10_000);
  onCleanup(() => clearInterval(clock));

  const track = () => project()?.tracks.find((t) => t.id === trackId()) ?? project()?.tracks[0] ?? null;
  const note = () => (track()?.kind === "synth" ? track()!.notes.find((n) => n.id === noteId()) : undefined) ?? null;

  createEffect(() => {
    if (project()) document.title = `${project()!.name} · riffbox`;
  });
  createEffect(() => {
    if (modal() === "activity") {
      session.activity();
      setNow(Date.now());
      session.markRead();
    }
  });

  // Fit a newly opened song to the window.
  createEffect(
    on(
      session.opened,
      () => {
        setNoteId(null);
        setScrollLeft(0);
        const room = stage.clientWidth - GUTTER - 24;
        setPxPerBeat(clamp(Math.floor(room / songLengthBeats(project()!)), 20, 64));
      },
      { defer: true },
    ),
  );

  const selectNote = (id: string | null) => {
    if (id !== noteId()) session.breakCoalesce();
    setNoteId(id);
  };
  const selectTrack = (id: string) => {
    setTrackId(id);
    selectNote(null);
    setSidebarOpen(false);
  };

  const addTrack = (kind: TrackKind, instrument?: string) => {
    const tracks = project()!.tracks;
    const label = { synth: session.instruments().find((i) => i.id === instrument)?.name ?? "Synth", drums: "Drums", audio: "Audio" }[kind];
    const added: Track = {
      id: newId("t"),
      name: uniqueTrackName(tracks, label),
      kind,
      color: TRACK_COLORS[tracks.length % TRACK_COLORS.length],
      volume: 1,
      pan: 0,
      notes: [],
      ...(kind === "audio" ? { clips: [] } : { instrument: kind === "drums" ? "studio" : (instrument ?? "keys") }),
    };
    commit((p) => p.tracks.push(added));
    selectTrack(added.id);
  };

  const deleteTrack = () => {
    const gone = track();
    if (!gone) return;
    commit((p) => {
      p.tracks = p.tracks.filter((t) => t.id !== gone.id);
    });
    selectNote(null);
    toast(`Deleted "${gone.name}". ${session.undoKey} brings it back.`);
  };

  const toggle = (id: string, what: "mute" | "solo") =>
    commit((p) => {
      const t = p.tracks.find((x) => x.id === id);
      if (t) t[what] = !t[what];
    });

  /** Edit the selected note's track. */
  const editTrack = (edit: (t: Track) => void, coalesceKey?: string) => {
    const id = track()?.id;
    commit((p) => {
      const t = p.tracks.find((x) => x.id === id);
      if (t) edit(t);
    }, coalesceKey);
  };

  const seek = (beat: number) => player.seek(clamp(beat, 0, songLengthBeats(project()!)));

  const openStudio = (name: string | null) => {
    setView("studio");
    setSidebarOpen(false);
    void session.openDraft(name);
  };
  const openHum = async () => {
    if (await session.flush()) setModal("hum");
  };
  const onTake = (take: TakeResponse) => {
    session.applyTake(take);
    setView("studio");
    selectTrack(take.notes.length ? take.melodyTrackId : take.audioTrackId);
    toast(`Added the take and ${plural(take.notes.length, "note")}`, "success");
  };

  const toggleTheme = () => {
    const next = theme() === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem("riffbox-theme", next);
  };
  const toggleBoard = () => setView((v) => (v === "board" ? "studio" : "board"));

  /** Shortcuts that work in both views. */
  const globalKeys: Record<string, () => void> = {
    "?": () => setModal("keys"),
    home: () => seek(0),
    l: player.toggleLoop,
    t: toggleTheme,
    b: toggleBoard,
    e: () => setModal("export"),
    r: () => void openHum(),
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    const key = e.key.toLowerCase();
    const p = project();
    if (!p) return;
    const handle = (action: () => void) => {
      e.preventDefault();
      action();
    };

    if (e.metaKey || e.ctrlKey) {
      // Saving works everywhere, including in fields and dialogs. The rest leaves text fields alone.
      if (key === "s") return handle(() => void session.flush().then((ok) => ok && toast("Saved", "success")));
      if (modal() || isTypingTarget(target)) return;
      if (key === "z") return handle(e.shiftKey ? session.redo : session.undo);
      if (key === "y") return handle(session.redo);
      return;
    }
    if (modal() || e.altKey) return;
    if (isTypingTarget(target)) {
      if (e.key === "Escape") target!.blur();
      return;
    }
    if (isRangeTarget(target) && isNativeRangeKey(e.key)) return;

    if (e.code === "Space") {
      if (!target?.closest(CONTROLS) || target.closest(".note")) handle(player.toggle);
      return;
    }
    if (Object.hasOwn(globalKeys, key)) return handle(globalKeys[key]);
    if (view() === "board") {
      if (e.key === "Escape") handle(toggleBoard);
      return;
    }

    const index = trackShortcutIndex(e);
    if (index !== null) {
      if (p.tracks[index]) handle(() => selectTrack(p.tracks[index].id));
      return;
    }

    const t = track();
    if (key === "m" && t) return handle(() => toggle(t.id, "mute"));
    if (key === "s" && t) return handle(() => toggle(t.id, "solo"));
    if (key === "n" && t?.kind === "synth") return handle(() => selectNote(cycleNoteId(t.notes, noteId(), 1)));

    const n = note();
    if (n && t) {
      const edit = keyToNoteEdit(e);
      if (edit) {
        return handle(() =>
          editTrack((tr) => {
            const own = tr.notes.find((x) => x.id === n.id);
            if (own) applyNoteEdit(own, edit, { snap: snap(), totalBeats: songLengthBeats(p) });
          }, `${n.id}:${edit.kind}`),
        );
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        return handle(() => {
          editTrack((tr) => (tr.notes = tr.notes.filter((x) => x.id !== n.id)));
          selectNote(null);
        });
      }
      if (key === "d") {
        return handle(() => {
          const copy = { ...n, id: newId("n"), start: duplicateNoteStart(n.start, n.length, songLengthBeats(p)) };
          editTrack((tr) => tr.notes.push(copy));
          selectNote(copy.id);
        });
      }
      // Tab still moves focus normally when a control has it.
      if (e.key === "Tab" && (!target || target === document.body || target.closest(".note"))) {
        return handle(() => selectNote(cycleNoteId(t.notes, n.id, e.shiftKey ? -1 : 1)));
      }
    }

    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!t) return;
      const next = p.tracks.indexOf(t) + (e.key === "ArrowUp" ? -1 : 1);
      return handle(() => selectTrack(p.tracks.at(next % p.tracks.length)!.id));
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const by = (e.shiftKey ? p.beatsPerBar : 1) * (e.key === "ArrowLeft" ? -1 : 1);
      return handle(() => seek(Math.round(player.beat()) + by));
    }
    if (e.key === "Escape") {
      setSidebarOpen(false);
      selectNote(null);
    }
  };

  // After a mouse click, don't leave focus on the button: Space should play, not press it again.
  const onPointerUp = (e: PointerEvent) => {
    const control = (e.target as Element | null)?.closest?.(CONTROLS);
    if (control && control === document.activeElement) (control as HTMLElement).blur();
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("pointerup", onPointerUp, true);
  onCleanup(() => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pointerup", onPointerUp, true);
  });

  return (
    <Show
      when={project()}
      fallback={
        <div class="boot" role="status">
          <Show when={session.bootError()} fallback="Opening…">
            {(message) => (
              <>
                <h1>Couldn't open this song</h1>
                <p>{message()}</p>
              </>
            )}
          </Show>
        </div>
      }
    >
      {(p) => (
        <div class="app" style={{ "--gutter": `${GUTTER}px` }}>
          <TopBar
            project={p()}
            session={session}
            player={player}
            board={view() === "board"}
            sidebarOpen={sidebarOpen()}
            onBoard={toggleBoard}
            onSidebar={() => setSidebarOpen(!sidebarOpen())}
            onHum={() => void openHum()}
            onExport={() => setModal("export")}
            onActivity={() => setModal("activity")}
          />

          <Show when={session.saveState() === "conflict"}>
            <div class="banner warn" role="alert">
              <span>
                <strong>{draft() ? `Draft "${draft()}"` : "The song"} changed outside the studio</strong> while you had
                unsaved edits.
              </span>
              <button class="btn" onClick={() => void session.useTheirs().catch((err) => toast(errorText(err), "error"))}>
                Load that version
              </button>
              <button class="btn" onClick={() => void session.keepMine()}>
                Keep mine
              </button>
            </div>
          </Show>
          <Show when={view() === "studio" && draft()}>
            {(name) => (
              <div class="banner">
                <span>
                  Editing draft <strong>{name()}</strong>. The song stays as it is.
                </span>
                <button class="btn" onClick={() => openStudio(null)}>
                  Back to song
                </button>
                <button class="btn" onClick={() => void session.acceptDraft(name())}>
                  Use as song
                </button>
              </div>
            )}
          </Show>

          <div class="workspace">
            <Sidebar
              project={p()}
              session={session}
              selectedTrackId={track()?.id ?? null}
              open={sidebarOpen()}
              onClose={() => setSidebarOpen(false)}
              onOpenDraft={openStudio}
              onSelectTrack={(id) => {
                setView("studio");
                selectTrack(id);
              }}
              onAddTrack={addTrack}
              onToggle={toggle}
            />
            <main class="stage" classList={{ well: view() === "studio" }} ref={stage}>
              <Show
                when={view() === "studio"}
                fallback={<Board session={session} player={player} now={now()} onOpen={openStudio} />}
              >
                <Arrangement
                  project={p()}
                  selectedTrackId={track()?.id ?? null}
                  pxPerBeat={pxPerBeat()}
                  playhead={player.beat()}
                  scrollLeft={scrollLeft()}
                  onScrollLeft={setScrollLeft}
                  onSelectTrack={selectTrack}
                  onSeek={seek}
                />
                <Editor
                  project={p()}
                  track={track()}
                  pxPerBeat={pxPerBeat()}
                  onZoom={setPxPerBeat}
                  snap={snap()}
                  onSnap={setSnap}
                  playhead={player.beat()}
                  scrollLeft={scrollLeft()}
                  onScrollLeft={setScrollLeft}
                  selectedNoteId={noteId()}
                  onSelectNote={selectNote}
                  onCommit={commit}
                  onHum={() => void openHum()}
                />
              </Show>
            </main>
            <Show when={view() === "studio"}>
              <Inspector project={p()} track={track()} session={session} onSelectTrack={selectTrack} onDeleteTrack={deleteTrack} />
            </Show>
          </div>

          <footer class="statusbar">
            <span class={`save ${session.saveState()}`}>{SAVE_LABELS[session.saveState()]}</span>
            <Show when={session.rendering()}>
              <span>Rendering audio…</span>
            </Show>
            <span class="keys-hint">
              <Show
                when={note()}
                fallback={
                  <>
                    <kbd>Space</kbd> play <kbd>?</kbd> all shortcuts
                  </>
                }
              >
                <kbd>←</kbd>
                <kbd>→</kbd> move <kbd>↑</kbd>
                <kbd>↓</kbd> pitch <kbd>Tab</kbd> next note <kbd>Del</kbd> delete
              </Show>
            </span>
            <span class="path" title={session.songDir()}>
              {session.songDir()}
            </span>
            <span class="status-tools">
              <button class="icon-btn small" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setModal("keys")}>
                <IconKeyboard size={16} />
              </button>
              <button
                class="icon-btn small"
                aria-label={`Use ${theme() === "dark" ? "light" : "dark"} theme`}
                title="Theme (T)"
                onClick={toggleTheme}
              >
                {theme() === "dark" ? <IconSun size={16} /> : <IconMoon size={16} />}
              </button>
            </span>
          </footer>

          <Show when={modal() === "hum"}>
            <HumModal draft={draft()} onClose={() => setModal(null)} onSaved={onTake} />
          </Show>
          <Show when={modal() === "export"}>
            <ExportModal project={p()} draft={draft()} onClose={() => setModal(null)} />
          </Show>
          <Show when={modal() === "keys"}>
            <ShortcutsModal onClose={() => setModal(null)} />
          </Show>
          <Show when={modal() === "activity"}>
            <ActivityModal events={session.activity()} now={now()} onClose={() => setModal(null)} />
          </Show>
          <Toasts items={toasts()} />
        </div>
      )}
    </Show>
  );
}
