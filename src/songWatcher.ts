/** Notices edits made to a song folder outside the studio and keeps the activity log. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { AUDIO_DIR, DRAFTS_DIR, loadProject, songPath } from "./core/project.ts";
import type { ActivityEvent, RiffProject } from "./core/types.ts";

const MAX_EVENTS = 80;
/** Studio saves of the same file within this window share one log line. */
const COALESCE_MS = 3200;

/** Key for song.json; drafts use their name, which can't contain a slash. */
const MAIN = "/";

interface Snapshot {
  signature: string;
  songs: Map<string, RiffProject | null>;
  audio: string[];
}

const plural = (n: number, word: string) => `${n} ${word}${Math.abs(n) === 1 ? "" : "s"}`;

export function summariseChange(prev: RiffProject | null, next: RiffProject | null): string {
  if (!prev) return "created";
  if (!next) return "removed";
  const parts: string[] = [];
  if (prev.name !== next.name) parts.push(`title → "${next.name}"`);
  if (prev.bpm !== next.bpm) parts.push(`tempo ${prev.bpm} → ${next.bpm} BPM`);
  if (prev.bars !== next.bars) parts.push(`bars ${prev.bars} → ${next.bars}`);
  if ((prev.key ?? "") !== (next.key ?? "")) parts.push(`key → ${next.key || "none"}`);
  const before = new Map(prev.tracks.map((t) => [t.id, t]));
  for (const t of next.tracks) {
    const p = before.get(t.id);
    before.delete(t.id);
    if (!p) {
      parts.push(`+ ${t.kind} "${t.name}"`);
      continue;
    }
    if (p.name !== t.name) parts.push(`renamed "${p.name}" → "${t.name}"`);
    const added = t.notes.length - p.notes.length;
    if (added !== 0) parts.push(`${added > 0 ? "+" : ""}${plural(added, "note")} on ${t.name}`);
    else if (JSON.stringify(p.notes) !== JSON.stringify(t.notes)) parts.push(`edited notes on ${t.name}`);
    if (p.instrument !== t.instrument) parts.push(`${t.name} → ${t.instrument}`);
    if (p.volume !== t.volume || p.pan !== t.pan) parts.push(`${t.name} level/pan`);
    if (Boolean(p.mute) !== Boolean(t.mute)) parts.push(`${t.mute ? "muted" : "unmuted"} ${t.name}`);
    if (Boolean(p.solo) !== Boolean(t.solo)) parts.push(`${t.solo ? "soloed" : "unsoloed"} ${t.name}`);
  }
  for (const t of before.values()) parts.push(`− track "${t.name}"`);
  if (prev.master.volume !== next.master.volume || (prev.master.space ?? 0) !== (next.master.space ?? 0)) {
    parts.push("master");
  }
  if ((prev.notes ?? "") !== (next.notes ?? "")) parts.push("song notes");
  return parts.slice(0, 4).join(", ") || "saved";
}

function listFiles(dir: string, ext: string): string[] {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(ext)).sort();
  } catch {
    return [];
  }
}

function signatureOf(files: string[]): string {
  return files
    .map((path) => {
      try {
        const s = statSync(path);
        return `${path}:${s.mtimeMs}:${s.size}:${s.ino}`;
      } catch {
        return `${path}:missing`;
      }
    })
    .join("|");
}

export function createSongWatcher(initialDir: string, emit: (event: unknown) => void) {
  let dir = initialDir;
  let seq = 0;
  let events: ActivityEvent[] = [];

  const draftNames = () => listFiles(join(dir, DRAFTS_DIR), ".json").map((f) => f.slice(0, -".json".length));

  const signature = () =>
    signatureOf([
      songPath(dir),
      ...draftNames().map((name) => join(dir, DRAFTS_DIR, `${name}.json`)),
      ...listFiles(join(dir, AUDIO_DIR), ".wav").map((f) => join(dir, AUDIO_DIR, f)),
    ]);

  const read = (name: string): RiffProject | null => {
    try {
      return loadProject(dir, name === MAIN ? null : name);
    } catch {
      return null;
    }
  };

  const snapshot = (): Snapshot => ({
    // Taken before the files are read, so a write that lands in between is seen on the next check.
    signature: signature(),
    songs: new Map([MAIN, ...draftNames()].map((name) => [name, read(name)])),
    audio: listFiles(join(dir, AUDIO_DIR), ".wav"),
  });

  let seen = snapshot();

  const log = (
    kind: ActivityEvent["kind"],
    text: string,
    draft: string | null = null,
    source: ActivityEvent["source"] = "studio",
  ) => {
    const time = Date.now();
    const last = events[0];
    const merge =
      source === "studio" &&
      last?.source === "studio" &&
      last.kind === kind &&
      last.draft === draft &&
      time - last.time < COALESCE_MS;
    const event = { id: merge ? last.id : `a-${++seq}-${time.toString(36)}`, time, kind, text, source, draft };
    events = [event, ...(merge ? events.slice(1) : events)].slice(0, MAX_EVENTS);
    emit({ type: "activity", event });
  };

  /** Log and announce anything that changed on disk since the last look. */
  const check = () => {
    if (signature() === seen.signature) return;
    const prev = seen;
    seen = snapshot();
    for (const name of new Set([...prev.songs.keys(), ...seen.songs.keys()])) {
      const before = prev.songs.get(name) ?? null;
      const after = seen.songs.get(name) ?? null;
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      const what =
        !after && seen.songs.has(name)
          ? "can't be read"
          : !before && prev.songs.has(name)
            ? "readable again"
            : summariseChange(before, after);
      if (name === MAIN) log("song", `Song: ${what}`, null, "disk");
      else log("draft", `Draft "${name}": ${what}`, name, "disk");
    }
    for (const f of seen.audio) {
      if (!prev.audio.includes(f)) log("audio", `Take added: ${f}`, null, "disk");
    }
    emit({ type: "change" });
  };

  const timer = setInterval(check, 420);

  return {
    log,
    check,
    events: () => events,
    /** Run a studio write. Outside edits are logged first, so the write can't hide them. */
    own<T>(write: () => T): T {
      check();
      try {
        return write();
      } finally {
        seen = snapshot();
        emit({ type: "change" });
      }
    },
    switchTo(nextDir: string) {
      dir = nextDir;
      events = [];
      seen = snapshot();
    },
    stop: () => clearInterval(timer),
  };
}

/** Identifies a song file's exact contents, so a save can tell whether someone else wrote it. */
export function fileRev(path: string): string | null {
  try {
    return Bun.hash(readFileSync(path)).toString(36);
  } catch {
    return null;
  }
}
