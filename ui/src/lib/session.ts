import { batch, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { songLengthBeats, type ActivityEvent, type DraftInfo, type ProjectInfo, type RiffProject, type ServerState } from "../types";
import * as api from "./api";
import { errorText, folderName } from "./format";
import type { Player } from "./player";
import { modKeyLabel } from "./keyboard";

export type SaveState = "saved" | "saving" | "error" | "conflict";
export type Toast = (text: string, kind?: "info" | "success" | "error") => void;
export type Edit = (project: RiffProject) => void;

const HISTORY = 60;
const SAVE_DELAY = 380;
/** Repeated arrow-key edits of one note within this window share an undo step. */
const COALESCE_MS = 900;

const undoKey = modKeyLabel(navigator.platform) === "⌘" ? "⌘Z" : "Ctrl+Z";

/** The open song: edits, undo, saving, drafts, and staying in sync with the files on disk. */
export function createSession(player: Player, toast: Toast) {
  const [state, setState] = createSignal<ServerState | null>(null);
  const [project, setProject] = createSignal<RiffProject | null>(null);
  const [draft, setDraft] = createSignal<string | null>(null);
  const [drafts, setDrafts] = createSignal<DraftInfo[]>([]);
  const [projects, setProjects] = createSignal<ProjectInfo[]>([]);
  const [past, setPast] = createSignal<RiffProject[]>([]);
  const [future, setFuture] = createSignal<RiffProject[]>([]);
  const [saveState, setSaveState] = createSignal<SaveState>("saved");
  const [activity, setActivity] = createSignal<ActivityEvent[]>([]);
  const [unread, setUnread] = createSignal(false);
  const [rendering, setRendering] = createSignal(false);
  const [bootError, setBootError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  /** Bumps when a different song or draft opens. */
  const [opened, setOpened] = createSignal(0);
  /** Bumps when anything in the song folder changes. */
  const [diskTick, setDiskTick] = createSignal(0);

  let rev = "";
  let savedJson = "";
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<boolean> | null = null;
  let previewStart: RiffProject | null = null;
  let coalesce = { key: "", at: 0 };

  const song = createMemo(() => (draft() ? (state()?.main ?? null) : project()));
  const dirty = () => previewStart !== null || JSON.stringify(project()) !== savedJson;

  /* Playback: render the latest project, one request at a time. */
  let renderTimer: ReturnType<typeof setTimeout> | undefined;
  let renderAgain = false;

  const renderNow = async () => {
    const p = project();
    if (!p) return;
    if (rendering()) {
      renderAgain = true;
      return;
    }
    setRendering(true);
    try {
      const openedAt = opened();
      const wav = await api.fetchPlaybackWav(p);
      if (openedAt === opened()) await player.load(wav, { beats: songLengthBeats(p), bpm: p.bpm });
    } catch (err) {
      toast(`Couldn't render playback: ${errorText(err)}`, "error");
    } finally {
      setRendering(false);
      if (renderAgain) {
        renderAgain = false;
        void renderNow();
      }
    }
  };
  const scheduleRender = (delay = 200) => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => void renderNow(), delay);
  };

  /* Saving */
  const scheduleSave = () => {
    if (saveState() === "conflict") return;
    setSaveState("saving");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flush(), SAVE_DELAY);
  };

  const saveAll = async (force: boolean): Promise<boolean> => {
    try {
      // Edits can land while a write is in flight, so repeat until the file has the latest.
      while (JSON.stringify(project()) !== savedJson || force) {
        const p = project()!;
        setSaveState("saving");
        const res = await api.save(draft(), p, force ? null : rev);
        rev = res.rev;
        savedJson = JSON.stringify(p);
        force = false;
      }
      setSaveState("saved");
      return true;
    } catch (err) {
      const conflict = err instanceof api.ApiError && err.status === 409;
      setSaveState(conflict ? "conflict" : "error");
      if (!conflict) toast(`Couldn't save: ${errorText(err)}`, "error");
      return false;
    }
  };

  /** Write pending edits. Resolves to false if they couldn't be saved. */
  const flush = async (force = false): Promise<boolean> => {
    clearTimeout(saveTimer);
    if (saving) await saving;
    if (!project()) return true;
    if (saveState() === "conflict" && !force) return false;
    saving = saveAll(force);
    try {
      return await saving;
    } finally {
      saving = null;
    }
  };

  /* Editing */
  const pushPast = (snapshot: RiffProject) => {
    setPast((list) => [...list.slice(1 - HISTORY), snapshot]);
    setFuture([]);
  };
  const breakCoalesce = () => {
    coalesce = { key: "", at: 0 };
  };
  const show = (next: RiffProject, renderDelay?: number) => {
    setProject(next);
    scheduleRender(renderDelay);
  };
  const edited = (edit: Edit) => {
    const next = structuredClone(project()!);
    edit(next);
    return next;
  };

  const commit = (edit: Edit, coalesceKey = "") => {
    const cur = project();
    if (!cur) return;
    const next = edited(edit);
    // Edits that change nothing, like nudging left at beat 0, stay out of history.
    if (JSON.stringify(next) === JSON.stringify(cur)) return;
    const now = Date.now();
    const merge = coalesceKey !== "" && coalesceKey === coalesce.key && now - coalesce.at < COALESCE_MS;
    if (!merge) pushPast(cur);
    coalesce = { key: coalesceKey, at: now };
    show(next);
    scheduleSave();
  };

  /** Live edit while a slider moves. `endPreview` turns the whole drag into one undo step. */
  const preview = (edit: Edit) => {
    previewStart ??= project();
    show(edited(edit), 90);
  };
  const endPreview = () => {
    if (!previewStart) return;
    pushPast(previewStart);
    previewStart = null;
    breakCoalesce();
    scheduleSave();
  };

  const step = (from: typeof past, setFrom: typeof setPast, setTo: typeof setPast) => {
    const next = from().at(-1);
    if (!next) return;
    endPreview();
    const cur = project()!;
    batch(() => {
      setFrom((list) => list.slice(0, -1));
      setTo((list) => [...list, cur]);
      show(next);
    });
    breakCoalesce();
    scheduleSave();
  };
  const undo = () => step(past, setPast, setFuture);
  const redo = () => step(future, setFuture, setPast);

  /* Loading and drafts */
  const open = (st: ServerState, history: RiffProject[] = []) => {
    player.stop();
    clearTimeout(saveTimer);
    previewStart = null;
    breakCoalesce();
    rev = st.rev;
    savedJson = JSON.stringify(st.project);
    batch(() => {
      setState(st);
      setDraft(st.draft);
      setDrafts(st.drafts);
      setActivity(st.activity);
      setPast(history);
      setFuture([]);
      setSaveState("saved");
      setProject(st.project);
      setOpened((n) => n + 1);
    });
    scheduleRender(0);
  };

  /** Save first, then run `action`; failures become a toast. */
  const guarded = async (action: () => Promise<unknown>): Promise<boolean> => {
    if (!(await flush())) {
      if (saveState() === "conflict") toast("Choose which version to keep first", "error");
      return false;
    }
    try {
      await action();
      return true;
    } catch (err) {
      toast(errorText(err), "error");
      return false;
    }
  };

  const openDraft = (name: string | null) =>
    name === draft() ? Promise.resolve(true) : guarded(async () => open(await api.fetchState(name)));

  const newDraft = (rawName: string, from: string | null) =>
    guarded(async () => {
      const name = rawName.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-._]+|[-.]+$/g, "");
      if (!name) throw new Error("Use letters, numbers or dashes in the draft name");
      await api.createDraft(name, from);
      open(await api.fetchState(name));
      toast(`Created draft "${name}"`, "success");
    });

  const acceptDraft = (name: string) =>
    guarded(async () => {
      const { main } = await api.fetchState(null);
      await api.acceptDraft(name);
      open(await api.fetchState(null), [main]);
      toast(`"${name}" is now the song. ${undoKey} brings the old one back.`, "success");
    });

  const deleteDraft = (name: string) =>
    guarded(async () => {
      await api.deleteDraft(name);
      if (draft() === name) open(await api.fetchState(null));
      toast(`Deleted draft "${name}"`);
    });

  const refreshProjects = async () => {
    try {
      setProjects((await api.fetchProjects()).projects);
    } catch {
      /* Keep the list we have. */
    }
  };

  const switchProject = async (dir: string) => {
    if (busy() || dir === state()?.songDir) return;
    setBusy(true);
    await guarded(async () => {
      open(await api.switchProject(dir));
      toast(`Opened ${folderName(dir)}`, "success");
    });
    setBusy(false);
    void refreshProjects();
  };

  /** A recorded take was added on the server; show it as one undoable edit. */
  const applyTake = (take: api.TakeResponse) => {
    pushPast(project()!);
    breakCoalesce();
    rev = take.rev;
    savedJson = JSON.stringify(take.project);
    show(take.project);
  };

  /* Files changed on disk */
  const refresh = async () => {
    if (saving) await saving;
    const name = draft();
    let st: ServerState;
    try {
      st = await api.fetchState(name);
    } catch {
      // The open draft may have been deleted; anything else is a half-written file that will change again.
      const main = name ? await api.fetchState(null).catch(() => null) : null;
      if (!main || main.drafts.some((d) => d.name === name)) return;
      if (dirty()) setSaveState("conflict");
      else {
        open(main);
        toast(`Draft "${name}" was deleted`);
      }
      return;
    }
    // Something else was opened or saved while this was loading; its own refresh follows.
    if (name !== draft() || saving) return;
    setState(st);
    setDrafts(st.drafts);
    if (st.rev === rev || saveState() === "conflict") return;
    if (dirty()) {
      clearTimeout(saveTimer);
      setSaveState("conflict");
      return;
    }
    pushPast(project()!);
    breakCoalesce();
    rev = st.rev;
    savedJson = JSON.stringify(st.project);
    show(st.project);
    toast("Updated from disk");
  };

  const useTheirs = async () => {
    const mine = project()!;
    try {
      open(await api.fetchState(draft()), [mine]);
    } catch {
      open(await api.fetchState(null));
    }
  };
  const keepMine = () => flush(true);

  let events: EventSource | undefined;
  const listen = () => {
    events = new EventSource("/api/events");
    events.onmessage = ({ data }) => {
      const msg = JSON.parse(data) as { type: string; event?: ActivityEvent; songDir?: string };
      if (msg.type === "activity" && msg.event) {
        const event = msg.event;
        setActivity((list) => [event, ...list.filter((e) => e.id !== event.id)]);
        if (event.source === "disk") setUnread(true);
      } else if (msg.type === "change") {
        setDiskTick((n) => n + 1);
        void refresh();
      } else if (msg.type === "project" && !busy() && msg.songDir !== state()?.songDir) {
        // Another tab opened a different project, and the server only serves one at a time.
        void api.fetchState(null).then((st) => open(st));
      }
    };
    // Catch up on anything missed while disconnected.
    let connected = false;
    events.onopen = () => {
      if (connected) void refresh();
      connected = true;
    };
  };

  onMount(async () => {
    try {
      open(await api.fetchState(null));
    } catch (err) {
      setBootError(errorText(err));
      return;
    }
    void refreshProjects();
    listen();
  });

  const warnUnsaved = (e: BeforeUnloadEvent) => {
    if (project() && dirty()) e.preventDefault();
  };
  window.addEventListener("beforeunload", warnUnsaved);
  onCleanup(() => {
    window.removeEventListener("beforeunload", warnUnsaved);
    events?.close();
    clearTimeout(saveTimer);
    clearTimeout(renderTimer);
  });

  return {
    project,
    song,
    draft,
    drafts,
    projects,
    songDir: () => state()?.songDir ?? "",
    instruments: () => state()?.instruments.synth ?? [],
    canUndo: () => past().length > 0,
    canRedo: () => future().length > 0,
    saveState,
    rendering,
    activity,
    unread,
    markRead: () => setUnread(false),
    bootError,
    busy,
    opened,
    diskTick,
    undoKey,
    toast,
    flush,
    commit,
    preview,
    endPreview,
    breakCoalesce,
    undo,
    redo,
    openDraft,
    newDraft,
    acceptDraft,
    deleteDraft,
    refreshProjects,
    switchProject,
    applyTake,
    useTheirs,
    keepMine,
  };
}

export type Session = ReturnType<typeof createSession>;
