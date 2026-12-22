import { batch, createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js";
import type { DraftInfo, Note, ProjectInfo, RiffProject, ServerState, Track, TrackKind } from "./types";
import { clamp, newId, songBeats, TRACK_PALETTE, uniqueTrackName } from "./types";
import * as api from "./lib/api";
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
import { TopBar } from "./components/TopBar";
import { Sidebar } from "./components/Sidebar";
import { Arrangement } from "./components/Arrangement";
import { Editor } from "./components/Editor";
import { Inspector } from "./components/Inspector";
import { HumModal } from "./components/HumModal";
import { ExportModal } from "./components/ExportModal";
import { Toasts, type ToastItem } from "./components/Toasts";
import { ActivityPanel } from "./components/ActivityPanel";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { Board } from "./components/Board";
import type { ActivityEvent } from "./types";

type ModalKind = null | "hum" | "export" | "keys";

let toastSeq = 0;

export function App() {
  const player = createPlayer();

  const [state, setState] = createSignal<ServerState | null>(null);
  const [project, setProject] = createSignal<RiffProject | null>(null);
  const [draft, setDraft] = createSignal<string | null>(null);
  const [drafts, setDrafts] = createSignal<DraftInfo[]>([]);
  const [selectedTrackId, setSelectedTrackId] = createSignal<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = createSignal<string | null>(null);
  const [pxPerBeat, setPxPerBeat] = createSignal(64);
  const [snap, setSnap] = createSignal(0.25);
  const [timelineScroll, setTimelineScroll] = createSignal(0);
  const [theme, setTheme] = createSignal<"dark" | "light">(
    (document.documentElement.dataset.theme as "light" | "dark") || "dark",
  );
  const [modal, setModal] = createSignal<ModalKind>(null);
  const [toasts, setToasts] = createSignal<ToastItem[]>([]);
  const [saveState, setSaveState] = createSignal<"saved" | "saving" | "error">("saved");
  const [sidebarOpen, setSidebarOpen] = createSignal(false);
  const [bootError, setBootError] = createSignal<string | null>(null);
  const [past, setPast] = createSignal<RiffProject[]>([]);
  const [future, setFuture] = createSignal<RiffProject[]>([]);
  const [renderPending, setRenderPending] = createSignal(false);
  const [reloadOffer, setReloadOffer] = createSignal(false);
  const [activity, setActivity] = createSignal<ActivityEvent[]>([]);
  const [activityOpen, setActivityOpen] = createSignal(false);
  const [activityUnread, setActivityUnread] = createSignal(false);
  const [clockNow, setClockNow] = createSignal(Date.now());
  const [view, setView] = createSignal<"studio" | "board">("studio");
  const [projects, setProjects] = createSignal<ProjectInfo[]>([]);
  const [projectsRoot, setProjectsRoot] = createSignal<string | undefined>(undefined);
  const [projectBusy, setProjectBusy] = createSignal(false);
  const [boardTick, setBoardTick] = createSignal(0);

  // Preview baseline for draggy edits (sliders / dragging notes).
  let previewBaseline: RiffProject | null = null;
  let lastSavedJson = "";
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let playTimer: ReturnType<typeof setTimeout> | undefined;
  let playGen = 0;
  let playbackBusy = false;
  let playbackQueued = false;
  let eventSource: EventSource | null = null;
  let pointerSelect: HTMLSelectElement | null = null;

  const selectedTrack = createMemo<Track | null>(() => {
    const p = project();
    if (!p) return null;
    return p.tracks.find((t) => t.id === selectedTrackId()) ?? null;
  });

  const selectedNote = createMemo<Note | null>(() => {
    const track = selectedTrack();
    const id = selectedNoteId();
    if (!track || track.kind !== "synth" || !id) return null;
    return track.notes.find((n) => n.id === id) ?? null;
  });

  const toast = (text: string, kind: ToastItem["kind"] = "info") => {
    const id = ++toastSeq;
    setToasts((list) => [...list.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 3600);
  };

  /* ───────── Saving ───────── */
  const scheduleSave = () => {
    setSaveState("saving");
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flushSave(), 380);
  };

  const flushSave = async (): Promise<boolean> => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = undefined;
    for (;;) {
      const p = project();
      if (!p) return true;
      const json = JSON.stringify(p);
      const activeDraft = draft();
      if (json === lastSavedJson) {
        if (saveState() !== "error") setSaveState("saved");
        return true;
      }
      setSaveState("saving");
      try {
        if (activeDraft) await api.saveDraft(activeDraft, p);
        else await api.saveSong(p);
      } catch (err) {
        setSaveState("error");
        toast(`Couldn't save: ${err instanceof Error ? err.message : String(err)}`, "error");
        return false;
      }
      if (draft() === activeDraft) lastSavedJson = json;
      if (JSON.stringify(project()) === json) {
        setSaveState("saved");
        setReloadOffer(false);
        return true;
      }
      // Edits landed while the write was in flight — persist the latest snapshot too.
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = undefined;
    }
  };

  /* ───────── Playback rendering ───────── */
  const refreshPlayback = async () => {
    const p = project();
    if (!p) return;
    if (playbackBusy) {
      playbackQueued = true;
      return;
    }
    playbackBusy = true;
    const gen = ++playGen;
    setRenderPending(true);
    try {
      const buf = await api.fetchPlaybackWav(p);
      if (gen === playGen) await player.loadWav(buf, { keepPosition: true });
    } catch (err) {
      console.warn("playback render failed", err);
    } finally {
      playbackBusy = false;
      setRenderPending(false);
      if (playbackQueued) {
        playbackQueued = false;
        schedulePlayback(20);
      }
    }
  };

  const schedulePlayback = (delay = 200) => {
    if (playTimer) clearTimeout(playTimer);
    playTimer = setTimeout(() => void refreshPlayback(), delay);
  };

  /* ───────── Project edits ───────── */
  const clone = <T,>(v: T): T => structuredClone(v);

  const pushPast = (snapshot: RiffProject) => {
    setPast((list) => [...list.slice(-59), snapshot]);
    setFuture([]);
  };

  // Rapid arrow-key edits of the same note attribute collapse into one undo step.
  const COALESCE_MS = 900;
  let coalesceKey: string | null = null;
  let coalesceAt = 0;
  const resetCoalesce = () => {
    coalesceKey = null;
    coalesceAt = 0;
  };

  const mutate = (fn: (p: RiffProject) => void): RiffProject | null => {
    const cur = project();
    if (!cur) return null;
    const next = clone(cur);
    fn(next);
    return next;
  };

  /** Commit an edit; concurrent edits with the same coalesce key share one undo step. */
  const commit = (fn: (p: RiffProject) => void, coalesce?: string) => {
    const cur = project();
    if (!cur) return;
    const next = mutate(fn);
    if (!next) return;
    // Boundary no-ops (nudging left at beat 0, etc.) shouldn't pollute history or save.
    if (JSON.stringify(next) === JSON.stringify(cur)) return;
    const now = Date.now();
    const merge = !!coalesce && coalesceKey === coalesce && now - coalesceAt < COALESCE_MS;
    if (merge) {
      coalesceAt = now;
    } else {
      pushPast(clone(cur));
      coalesceKey = coalesce ?? null;
      coalesceAt = coalesce ? now : 0;
    }
    previewBaseline = null;
    setProject(next);
    schedulePlayback();
    scheduleSave();
  };

  /** Transient edit (drag/slider): no history/save until finishPreview. */
  const previewEdit = (fn: (p: RiffProject) => void) => {
    const cur = project();
    if (!cur) return;
    if (!previewBaseline) previewBaseline = clone(cur);
    const next = clone(cur);
    fn(next);
    setProject(next);
    schedulePlayback(90);
  };

  const finishPreview = () => {
    if (!previewBaseline) return;
    pushPast(previewBaseline);
    resetCoalesce();
    previewBaseline = null;
    schedulePlayback();
    scheduleSave();
  };

  const cancelPreview = () => {
    if (!previewBaseline) return;
    setProject(previewBaseline);
    resetCoalesce();
    previewBaseline = null;
    schedulePlayback();
  };

  const undo = () => {
    const cur = project();
    const list = past();
    if (!cur || list.length === 0) return;
    const prev = list[list.length - 1];
    previewBaseline = null;
    resetCoalesce();
    setPast(list.slice(0, -1));
    setFuture((f) => [clone(cur), ...f].slice(0, 60));
    setProject(prev);
    schedulePlayback();
    scheduleSave();
  };

  const redo = () => {
    const cur = project();
    const list = future();
    if (!cur || list.length === 0) return;
    const next = list[0];
    previewBaseline = null;
    resetCoalesce();
    setFuture(list.slice(1));
    setPast((p) => [...p.slice(-59), clone(cur)]);
    setProject(next);
    schedulePlayback();
    scheduleSave();
  };

  /* ───────── Loading / drafts ───────── */
  const fitZoomFor = (p: RiffProject) => {
    const wide = window.innerWidth;
    const sidebar = wide > 1180 ? 224 : wide > 860 ? 212 : 0;
    const inspector = wide > 1180 ? 214 : 0;
    const avail = Math.max(320, window.innerWidth - sidebar - inspector);
    const beats = songBeats(p);
    return clamp(Math.floor((avail - 102) / beats), 20, 64);
  };

  const applyServerState = (st: ServerState, opts: { keepPlayback?: boolean; fitZoom?: boolean } = {}) => {
    if (opts.fitZoom) setPxPerBeat(fitZoomFor(st.project));
    batch(() => {
      setState(st);
      setProject(st.project);
      setDraft(st.draft);
      setDrafts(st.drafts);
      setActivity(st.activity ?? []);
      setActivityUnread(false);
      setPast([]);
      setFuture([]);
      previewBaseline = null;
      resetCoalesce();
      lastSavedJson = JSON.stringify(st.project);
      setSaveState("saved");
      setReloadOffer(false);
      setSelectedNoteId(null);
      const existing = st.project.tracks.find((t) => t.id === selectedTrackId());
      setSelectedTrackId(existing ? existing.id : (st.project.tracks[0]?.id ?? null));
    });
    if (!opts.keepPlayback) player.stop();
    schedulePlayback(20);
  };

  const loadAll = async (openDraft: string | null) => {
    try {
      const st = await api.fetchState(openDraft);
      applyServerState(st, { fitZoom: true });
    } catch (err) {
      if (openDraft) {
        toast(`Draft "${openDraft}" could not be opened — showing song`, "error");
        const st = await api.fetchState(null);
        applyServerState(st, { fitZoom: true });
      } else {
        throw err;
      }
    }
  };

  const openDraft = async (name: string | null) => {
    if (name === draft()) {
      setSidebarOpen(false);
      return;
    }
    if (!(await flushSave())) return;
    player.stop();
    await loadAll(name);
    setSidebarOpen(false);
  };

  const newDraft = async (rawName: string, from: string | null = draft()): Promise<boolean> => {
    if (!(await flushSave())) return false;
    const name = rawName.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
    if (!name) {
      toast("Draft needs a name (letters, numbers, dashes)", "error");
      return false;
    }
    try {
      await api.createDraft(name, from);
      await loadAll(name);
      setBoardTick((n) => n + 1);
      toast(`Draft "${name}" created`, "success");
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
      return false;
    }
  };

  const acceptDraft = async (name: string): Promise<boolean> => {
    if (!(await flushSave())) return false;
    try {
      await api.acceptDraft(name);
      await loadAll(null);
      setBoardTick((n) => n + 1);
      toast(`Accepted "${name}" as the song`, "success");
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
      return false;
    }
  };

  const deleteDraft = async (name: string): Promise<boolean> => {
    if (!(await flushSave())) return false;
    try {
      await flushSave();
      await api.deleteDraft(name);
      const st = await api.fetchState(draft() === name ? null : draft());
      applyServerState(st, { keepPlayback: draft() !== name });
      setBoardTick((n) => n + 1);
      toast(`Deleted draft "${name}"`, "info");
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
      return false;
    }
  };

  const refreshProjects = async () => {
    try {
      const data = await api.fetchProjects();
      setProjects(data.projects);
      setProjectsRoot(data.root);
    } catch {
      /* switcher is optional; keep the current list */
    }
  };

  const switchProject = async (targetDir: string) => {
    if (projectBusy() || targetDir === state()?.songDir) return;
    setProjectBusy(true);
    try {
      if (!(await flushSave())) return;
      player.stop();
      const st = await api.switchProject(targetDir);
      applyServerState(st, { fitZoom: true });
      setView("studio");
      setBoardTick((n) => n + 1);
      await refreshProjects();
      setSidebarOpen(false);
      toast(`Switched to ${targetDir.split(/[\\/]/).filter(Boolean).pop() ?? "project"}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setProjectBusy(false);
    }
  };

  /* ───────── File watching ───────── */
  const onExternalChange = async () => {
    const cur = project();
    if (!cur || bootError()) return;
    if (previewBaseline || saveState() === "saving") return;
    try {
      const st = await api.fetchState(draft());
      setDrafts(st.drafts);
      const remote = JSON.stringify(st.project);
      const local = JSON.stringify(project());
      if (remote !== local) {
        if (saveTimer) {
          setReloadOffer(true);
          return;
        }
        previewBaseline = null;
        resetCoalesce();
        setProject(st.project);
        lastSavedJson = remote;
        setSaveState("saved");
        setPast([]);
        setFuture([]);
        setBoardTick((n) => n + 1);
        if (!st.project.tracks.some((t) => t.id === selectedTrackId())) {
          setSelectedTrackId(st.project.tracks[0]?.id ?? null);
        }
        setSelectedNoteId(null);
        schedulePlayback(80);
        toast("Updated from disk", "info");
      }
    } catch {
      /* file may be mid-write; next event will pick it up */
    }
  };

  const reloadFromDisk = async () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = undefined;
    await loadAll(draft());
    toast("Reloaded from disk", "success");
  };

  /* ───────── Boot ───────── */
  onMount(async () => {
    try {
      const st = await api.fetchState(null);
      applyServerState(st, { fitZoom: true });
      void refreshProjects();
    } catch (err) {
      setBootError(err instanceof Error ? err.message : String(err));
    }
    if (typeof EventSource !== "undefined") {
      eventSource = new EventSource("/api/events");
      eventSource.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data?.type === "activity" && data.event) {
            const incoming = data.event as ActivityEvent;
            setActivity((prev) => {
              const rest = prev.filter((e) => e.id !== incoming.id);
              return [incoming, ...rest].sort((a, b) => b.time - a.time).slice(0, 80);
            });
            setClockNow(Date.now());
            if (incoming.source === "disk" && !activityOpen()) setActivityUnread(true);
            return;
          }
          if (data?.type === "project") {
            void (async () => {
              try {
                const st = await api.fetchState(null);
                applyServerState(st, { fitZoom: true });
                setBoardTick((n) => n + 1);
                await refreshProjects();
              } catch {
                /* ignore */
              }
            })();
            return;
          }
          if (data?.self) return;
          if (data?.type === "change" || data?.type === "changed") {
            setBoardTick((n) => n + 1);
            void onExternalChange();
          }
        } catch {
          /* ignore malformed */
        }
      };
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerUp, true);
    document.addEventListener("change", onChangeCapture, true);
    const clock = window.setInterval(() => setClockNow(Date.now()), 10000);
    onCleanup(() => clearInterval(clock));
  });

  onCleanup(() => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerUp, true);
    document.removeEventListener("change", onChangeCapture, true);
    eventSource?.close();
    if (saveTimer) clearTimeout(saveTimer);
    if (playTimer) clearTimeout(playTimer);
    player.dispose();
  });

  /* ───────── Actions ───────── */
  const selectNote = (id: string | null) => {
    if (id !== selectedNoteId()) resetCoalesce();
    setSelectedNoteId(id);
  };

  const selectTrack = (id: string) => {
    resetCoalesce();
    setSelectedTrackId(id);
    selectNote(null);
    setSidebarOpen(false);
  };

  const addTrack = (kind: TrackKind, instrument?: string) => {
    const p = project();
    if (!p) return;
    const color = TRACK_PALETTE[p.tracks.length % TRACK_PALETTE.length];
    let name = "Synth";
    if (kind === "drums") name = "Drums";
    else if (kind === "audio") name = "Audio";
    else {
      const label = state()?.instruments.synth.find((i) => i.id === instrument)?.name;
      name = label ?? "Synth";
    }
    // Ensure unique name (case-insensitive, matching CLI/MCP lookup).
    name = uniqueTrackName(p.tracks, name);
    const id = newId("t");
    const track: Track = {
      id,
      name,
      kind,
      color,
      volume: 1,
      pan: 0,
      notes: [],
      ...(kind === "synth" ? { instrument: instrument ?? "keys" } : {}),
      ...(kind === "drums" ? { instrument: instrument ?? "studio" } : {}),
      ...(kind === "audio" ? { clips: [] } : {}),
    };
    commit((proj) => {
      proj.tracks.push(track);
    });
    setSelectedTrackId(id);
    setSelectedNoteId(null);
    setSidebarOpen(false);
  };

  const deleteSelectedTrack = () => {
    const track = selectedTrack();
    if (!track) return;
    commit((p) => {
      p.tracks = p.tracks.filter((t) => t.id !== track.id);
    });
    const remaining = project()?.tracks ?? [];
    setSelectedTrackId(remaining[0]?.id ?? null);
    selectNote(null);
    toast(`Deleted "${track.name}"`, "info");
  };

  const toggleMute = (id: string) => {
    const t = project()?.tracks.find((x) => x.id === id);
    if (!t) return;
    commit((p) => {
      const tr = p.tracks.find((x) => x.id === id);
      if (tr) tr.mute = !tr.mute;
    });
  };

  const toggleSolo = (id: string) => {
    const t = project()?.tracks.find((x) => x.id === id);
    if (!t) return;
    commit((p) => {
      const tr = p.tracks.find((x) => x.id === id);
      if (tr) tr.solo = !tr.solo;
    });
  };

  const deleteSelectedNote = () => {
    const track = selectedTrack();
    const noteId = selectedNoteId();
    if (!track || !noteId || track.kind !== "synth") return;
    commit((p) => {
      const tr = p.tracks.find((x) => x.id === track.id);
      if (tr) tr.notes = tr.notes.filter((n) => n.id !== noteId);
    });
    selectNote(null);
  };

  const openHum = async () => {
    if (!(await flushSave())) return;
    if (view() === "board") setView("studio");
    setModal("hum");
  };

  const openExport = async () => {
    if (!(await flushSave())) return;
    setModal("export");
  };

  const toggleLoop = () => player.setLoop(!player.looping());

  const seekBeat = (beat: number) => {
    const p = project();
    if (!p) return;
    const sec = clamp(beat, 0, songBeats(p)) * (60 / p.bpm);
    player.seek(sec);
  };

  const onHumSaved = async (res: api.TakeResponse) => {
    const prev = project();
    if (prev) pushPast(clone(prev));
    previewBaseline = null;
    resetCoalesce();
    setProject(res.project);
    lastSavedJson = JSON.stringify(res.project);
    setSaveState("saved");
    setSelectedTrackId(res.notes.length ? res.melodyTrackId : res.audioTrackId);
    selectNote(null);
    schedulePlayback(80);
    try {
      const st = await api.fetchState(draft());
      setDrafts(st.drafts);
    } catch {
      /* non-critical */
    }
    toast(`Added ${res.notes.length} note${res.notes.length === 1 ? "" : "s"} + take`, "success");
  };

  const toggleTheme = () => {
    const next = theme() === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("riffbox-theme", next);
    } catch {
      /* ignore */
    }
  };

  // Pointer clicks shouldn't leave focus parked on a button/row (which would
  // make Space re-trigger it instead of play/pause). Keyboard focus is kept.
  const onPointerDown = (e: PointerEvent) => {
    const t = e.target instanceof Element ? e.target : null;
    pointerSelect = (t?.closest("select") as HTMLSelectElement | null) ?? null;
  };

  const onPointerUp = (e: PointerEvent) => {
    const t = e.target instanceof Element ? e.target : null;
    const control = t?.closest("button, a, [role='button'], [role='tab'], [role='menuitem']");
    if (!control) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      (active === control || control.contains(active))
    ) {
      active.blur();
    }
  };

  const onChangeCapture = (e: Event) => {
    if (pointerSelect && e.target === pointerSelect) {
      pointerSelect.blur();
      pointerSelect = null;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    pointerSelect = null;
    const target = e.target instanceof HTMLElement ? e.target : null;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();

    // Save works everywhere, including while typing or with a dialog open.
    if (mod && key === "s") {
      e.preventDefault();
      void flushSave().then((ok) => {
        if (ok) toast("Saved", "success");
      });
      return;
    }
    if (modal()) return;

    // Esc leaves a text field; inputs keep their own editing keys.
    if (
      e.key === "Escape" &&
      !mod &&
      target &&
      target !== document.body &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) &&
      !isRangeTarget(target)
    ) {
      target.blur();
      return;
    }
    if (isTypingTarget(target)) return;

    if (mod && key === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && key === "y") {
      e.preventDefault();
      redo();
      return;
    }

    if (mod || e.altKey) return;

    const p = project();
    if (!p) return;

    // A focused range slider owns arrows/Home/End; other shortcuts still work.
    if (isRangeTarget(target) && isNativeRangeKey(e.key)) return;

    if (e.key === "?") {
      e.preventDefault();
      setModal("keys");
      return;
    }
    if (e.code === "Space") {
      // Keep focused buttons/sidebar rows keyboard-operable with Space.
      if (target?.closest("button, a, [role='button'], [role='tab'], [role='menuitem']")) return;
      e.preventDefault();
      player.toggle();
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      player.seek(0);
      return;
    }
    if (key === "l") {
      e.preventDefault();
      toggleLoop();
      return;
    }
    if (key === "t") {
      e.preventDefault();
      toggleTheme();
      return;
    }
    if (key === "b") {
      e.preventDefault();
      setView(view() === "board" ? "studio" : "board");
      return;
    }
    if (key === "e") {
      e.preventDefault();
      void openExport();
      return;
    }
    if (key === "r") {
      e.preventDefault();
      void openHum();
      return;
    }

    // On the drafts board only the transport/document keys above apply.
    if (view() === "board") {
      if (e.key === "Escape") {
        e.preventDefault();
        setView("studio");
      }
      return;
    }

    // 1–9 jump to tracks 1–9, 0 to track 10, Shift+1–9 to tracks 11–19.
    const jumpIdx = trackShortcutIndex(e);
    if (jumpIdx !== null) {
      const tr = p.tracks[jumpIdx];
      if (tr) {
        e.preventDefault();
        selectTrack(tr.id);
      }
      return;
    }

    const track = selectedTrack();
    if (key === "m" && track) {
      e.preventDefault();
      toggleMute(track.id);
      return;
    }
    if (key === "s" && track) {
      e.preventDefault();
      toggleSolo(track.id);
      return;
    }

    const note = selectedNote();
    if (note && track) {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelectedNote();
        return;
      }
      if (key === "d") {
        e.preventDefault();
        const source = { ...note };
        const id = newId("n");
        commit((proj) => {
          const tr = proj.tracks.find((t) => t.id === track.id);
          if (!tr) return;
          tr.notes.push({
            ...source,
            id,
            start: duplicateNoteStart(source.start, source.length, songBeats(proj)),
          });
        });
        selectNote(id);
        return;
      }
      if (e.key === "Tab") {
        const onNoteOrBody =
          !target || target === document.body || target.closest(".piano-note") !== null;
        if (onNoteOrBody) {
          e.preventDefault();
          selectNote(cycleNoteId(track.notes, note.id, e.shiftKey ? -1 : 1));
          return;
        }
      }
      const edit = keyToNoteEdit(e);
      if (edit) {
        e.preventDefault();
        commit(
          (proj) => {
            const tr = proj.tracks.find((t) => t.id === track.id);
            const n = tr?.notes.find((x) => x.id === note.id);
            if (n) applyNoteEdit(n, edit, { snap: snap(), totalBeats: songBeats(proj) });
          },
          `${note.id}:${edit.kind}`,
        );
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        selectNote(null);
        return;
      }
    }

    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!p.tracks.length) return;
      e.preventDefault();
      const idx = Math.max(0, p.tracks.findIndex((t) => t.id === selectedTrackId()));
      const delta = e.key === "ArrowUp" ? -1 : 1;
      const next = p.tracks[(idx + delta + p.tracks.length) % p.tracks.length];
      selectTrack(next.id);
      return;
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const cur = Math.round(player.position() * (p.bpm / 60));
      const delta = (e.shiftKey ? p.beatsPerBar || 4 : 1) * (e.key === "ArrowLeft" ? -1 : 1);
      seekBeat(cur + delta);
      return;
    }
    if (e.key === "Escape") {
      if (activityOpen()) {
        e.preventDefault();
        setActivityOpen(false);
        selectNote(null);
      } else if (sidebarOpen()) {
        e.preventDefault();
        setSidebarOpen(false);
      } else if (selectedNoteId() !== null) {
        e.preventDefault();
        selectNote(null);
      }
    }
  };

  const playheadBeats = createMemo(() => {
    const p = project();
    if (!p) return 0;
    return clamp(player.position() * (p.bpm / 60), 0, songBeats(p));
  });

  return (
    <>
      <Show when={bootError()}>
        {(err) => (
          <div class="boot">
            <div class="boot-card">
              <strong>Couldn't open this song</strong>
              <span>{err()}</span>
              <pre>riffbox init my-song</pre>
            </div>
          </div>
        )}
      </Show>
      <Show when={!bootError() && !project()}>
        <div class="boot">
          <div class="boot-card">
            <span>Opening studio…</span>
          </div>
        </div>
      </Show>
      <Show when={!bootError() ? project() : null}>
        {(p) => (
          <div class="app">
            <TopBar
              project={p()}
              draft={draft()}
              saveState={saveState()}
              playing={player.playing()}
              looping={player.looping()}
              positionSec={player.position()}
              durationSec={player.duration()}
              theme={theme()}
              canUndo={past().length > 0}
              canRedo={future().length > 0}
              onPlayToggle={() => player.toggle()}
              onStop={() => player.stop()}
              onRewind={() => player.seek(0)}
              onLoopToggle={toggleLoop}
              onTitle={(v) =>
                commit((proj) => {
                  proj.name = v.trim() || proj.name;
                })
              }
              onBpm={(v) =>
                commit((proj) => {
                  proj.bpm = v;
                })
              }
              onBars={(v) =>
                commit((proj) => {
                  proj.bars = v;
                })
              }
              onKey={(v) =>
                commit((proj) => {
                  proj.key = v;
                })
              }
              onUndo={undo}
              onRedo={redo}
              onHum={() => void openHum()}
              onExport={() => void openExport()}
              onThemeToggle={toggleTheme}
              onKeys={() => setModal("keys")}
              onToggleSidebar={() => setSidebarOpen(!sidebarOpen())}
              onActivity={() => {
                setActivityOpen(!activityOpen());
                setActivityUnread(false);
                setClockNow(Date.now());
              }}
              activityUnread={activityUnread()}
              projects={projects()}
              projectsRoot={projectsRoot()}
              projectDir={state()?.songDir ?? ""}
              onSwitchProject={(dir) => void switchProject(dir)}
              onRefreshProjects={() => void refreshProjects()}
              projectBusy={projectBusy()}
              view={view()}
              onToggleBoard={() => setView(view() === "studio" ? "board" : "studio")}
              draftsCount={drafts().length}
            />

            <div class={`workspace${view() === "board" ? " board-mode" : ""}`}>
              <Sidebar
                project={p()}
                mainProject={state()?.main ?? p()}
                drafts={drafts()}
                draft={draft()}
                selectedTrackId={selectedTrackId()}
                instruments={state()?.instruments.synth ?? []}
                mobileOpen={sidebarOpen()}
                onCloseMobile={() => setSidebarOpen(false)}
                onOpenDraft={(name) => {
                  setView("studio");
                  void openDraft(name);
                }}
                onNewDraft={(name) => void newDraft(name)}
                onAcceptDraft={(name) => void acceptDraft(name)}
                onDeleteDraft={(name) => void deleteDraft(name)}
                onSelectTrack={selectTrack}
                onAddTrack={addTrack}
                onToggleMute={toggleMute}
                onToggleSolo={toggleSolo}
              />

              <main class="stage">
                <Show when={view() === "board"}>
                  <Board
                    refreshKey={boardTick()}
                    onBack={() => setView("studio")}
                    onOpenSong={() => {
                      setView("studio");
                      if (draft()) void openDraft(null);
                    }}
                    onOpenDraft={(name) => {
                      setView("studio");
                      void openDraft(name);
                    }}
                    onAcceptDraft={(name) => acceptDraft(name)}
                    onDeleteDraft={(name) => deleteDraft(name)}
                    onCreateDraft={(name) => newDraft(name, null)}
                    onError={(message) => toast(message, "error")}
                  />
                </Show>
                <Show when={view() === "studio"}>
                  <Show when={draft()}>
                    {(name) => (
                      <div class="draft-banner" role="status">
                        <span>
                          Viewing draft <strong>{name()}</strong> — edits stay here until you accept it.
                        </span>
                        <span class="grow" />
                        <Show when={reloadOffer()}>
                          <button class="btn small accent-soft" onClick={() => void reloadFromDisk()}>
                            Reload from disk
                          </button>
                        </Show>
                        <button class="btn small" onClick={() => void openDraft(null)}>
                          Back to song
                        </button>
                        <button class="btn small primary" onClick={() => void acceptDraft(name())}>
                          Accept as song
                        </button>
                      </div>
                    )}
                  </Show>

                  <div class="stage-body">
                    <Arrangement
                      project={p()}
                      selectedTrackId={selectedTrackId()}
                      pxPerBeat={pxPerBeat()}
                      playheadBeats={playheadBeats()}
                      scrollLeft={timelineScroll()}
                      onScrollLeft={setTimelineScroll}
                      onSelectTrack={selectTrack}
                      onSeekBeat={seekBeat}
                    />
                    <Editor
                      project={p()}
                      track={selectedTrack()}
                      pxPerBeat={pxPerBeat()}
                      onZoom={(v) => setPxPerBeat(clamp(v, 20, 96))}
                      snap={snap()}
                      onSnap={setSnap}
                      playheadBeats={playheadBeats()}
                      scrollLeft={timelineScroll()}
                      onScrollLeft={setTimelineScroll}
                      selectedNoteId={selectedNoteId()}
                      onSelectNote={selectNote}
                      onCommit={(_label, fn) => commit(fn)}
                      onHum={() => void openHum()}
                    />
                  </div>
                </Show>
              </main>

              <Show when={view() === "studio"}>
                <Inspector
                  project={p()}
                  track={selectedTrack()}
                  instruments={state()?.instruments.synth ?? []}
                  onLive={previewEdit}
                  onCommit={(_label, fn) => commit(fn)}
                  onFinishPreview={finishPreview}
                  onDeleteTrack={deleteSelectedTrack}
                />
              </Show>
            </div>

            <footer class="statusbar">
              <span>
                <span
                  class={`status-dot${saveState() === "saving" ? " saving" : saveState() === "error" ? " error" : ""}`}
                />
                {saveState() === "saving"
                  ? "saving…"
                  : saveState() === "error"
                    ? "save failed"
                    : `${renderPending() ? "rendering…" : "saved"}`}
              </span>
              <Show when={view() === "board"}>
                <span class="hide-mobile status-hint">
                  <span class="kbd">Space</span> play · <span class="kbd">Esc</span> back to studio ·{" "}
                  <span class="kbd">?</span> all keys
                </span>
              </Show>
              <Show when={view() === "studio"}>
                <Show
                  when={selectedNote()}
                  fallback={
                    <span class="hide-mobile status-hint">
                      <span class="kbd">Space</span> play · <span class="kbd">R</span> hum ·{" "}
                      <span class="kbd">1–0</span> tracks · <span class="kbd">?</span> all keys
                    </span>
                  }
                >
                  <span class="hide-mobile status-hint">
                    <span class="kbd">←/→</span> nudge · <span class="kbd">↑/↓</span> transpose ·{" "}
                    <span class="kbd">⇧←/→</span> resize · <span class="kbd">Tab</span> next note ·{" "}
                    <span class="kbd">D</span> duplicate · <span class="kbd">Del</span> remove ·{" "}
                    <span class="kbd">Esc</span> deselect
                  </span>
                </Show>
              </Show>
              <span class="grow" />
              <span class="hide-mobile">{state()?.songDir}</span>
            </footer>

            <Show when={modal() === "hum"}>
              <HumModal draft={draft()} onClose={() => setModal(null)} onSaved={(res) => void onHumSaved(res)} />
            </Show>
            <Show when={modal() === "export"}>
              <ExportModal project={p()} draft={draft()} onClose={() => setModal(null)} />
            </Show>
            <Show when={modal() === "keys"}>
              <ShortcutsModal onClose={() => setModal(null)} />
            </Show>

            <Show when={activityOpen()}>
              <ActivityPanel events={activity()} now={clockNow()} onClose={() => setActivityOpen(false)} />
            </Show>

            <Toasts items={toasts()} />
          </div>
        )}
      </Show>
    </>
  );
}
