/** Pure keyboard decisions shared by the studio and the unit tests. */

export interface KeyEventLike {
  key: string;
  code?: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

export interface TargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
}

/** Inputs whose keys belong to the control instead of the studio shortcuts. */
const NON_TYPING_INPUT_TYPES = new Set([
  "range",
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "file",
  "color",
]);

/**
 * True when the target is a text field, textarea, select or contenteditable,
 * i.e. keys should be left to it. Range sliders are not typing targets; the
 * caller only has to leave their native navigation keys alone.
 */
export function isTypingTarget(target: TargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (target.type ?? "text").toLowerCase();
  return !NON_TYPING_INPUT_TYPES.has(type);
}

export function isRangeTarget(target: TargetLike | null | undefined): boolean {
  return (target?.tagName ?? "").toUpperCase() === "INPUT" && (target?.type ?? "").toLowerCase() === "range";
}

/** Keys a focused range slider owns natively (arrows, Home/End, PageUp/Down). */
export function isNativeRangeKey(key: string): boolean {
  return (
    key === "ArrowLeft" ||
    key === "ArrowRight" ||
    key === "ArrowUp" ||
    key === "ArrowDown" ||
    key === "Home" ||
    key === "End" ||
    key === "PageUp" ||
    key === "PageDown"
  );
}

const SHIFTED_DIGITS = "!@#$%^&*(";

/**
 * Map a number-row shortcut to a zero-based track index.
 *   1–9  → tracks 1–9   (indices 0–8)
 *   0    → track 10     (index 9)
 *   Shift+1–9 → tracks 11–19 (indices 10–18)
 * Uses `code` so shifted digits work on any layout, with a `key` fallback for
 * synthetic events.
 */
export function trackShortcutIndex(e: Pick<KeyEventLike, "key" | "code" | "shiftKey">): number | null {
  const code = e.code ?? "";
  const digitMatch = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  let digit: number | null = digitMatch ? Number(digitMatch[1]) : null;
  if (digit === null) {
    if (/^[0-9]$/.test(e.key)) digit = Number(e.key);
    else if (e.shiftKey) {
      const idx = SHIFTED_DIGITS.indexOf(e.key);
      if (idx >= 0) digit = idx + 1;
    }
  }
  if (digit === null) return null;
  if (e.shiftKey) return digit === 0 ? null : 9 + digit;
  return digit === 0 ? 9 : digit - 1;
}

export interface NudgeNote {
  start: number;
  length: number;
  pitch: number;
}

export interface NoteEdit {
  kind: "nudge" | "resize" | "transpose";
  dir: -1 | 1;
  octave?: boolean;
}

/** Map arrow keys (with Shift as modifier) to a note edit. */
export function keyToNoteEdit(e: Pick<KeyEventLike, "key" | "shiftKey">): NoteEdit | null {
  switch (e.key) {
    case "ArrowLeft":
      return { kind: e.shiftKey ? "resize" : "nudge", dir: -1 };
    case "ArrowRight":
      return { kind: e.shiftKey ? "resize" : "nudge", dir: 1 };
    case "ArrowUp":
      return { kind: "transpose", dir: 1, octave: !!e.shiftKey };
    case "ArrowDown":
      return { kind: "transpose", dir: -1, octave: !!e.shiftKey };
    default:
      return null;
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Apply an arrow-key edit to a note in place, clamped to the song and MIDI
 * range. Returns false when the edit is a no-op (at a boundary), so callers
 * can skip history and saves.
 */
export function applyNoteEdit(
  note: NudgeNote,
  edit: NoteEdit,
  opts: { snap: number; totalBeats: number },
): boolean {
  const step = opts.snap > 0 ? opts.snap : 0.25;
  if (edit.kind === "transpose") {
    const next = Math.max(0, Math.min(127, note.pitch + edit.dir * (edit.octave ? 12 : 1)));
    if (next === note.pitch) return false;
    note.pitch = next;
    return true;
  }
  if (edit.kind === "nudge") {
    const maxStart = Math.max(0, round3(opts.totalBeats - note.length));
    const next = round3(Math.max(0, Math.min(maxStart, note.start + edit.dir * step)));
    if (Math.abs(next - note.start) < 1e-9) return false;
    note.start = next;
    return true;
  }
  // Resize: snap to whole steps, stay at least one step long, and stop at the
  // song end without pushing the note earlier.
  const room = round3(opts.totalBeats - note.start);
  const maxLen = Math.max(step, round3(Math.floor(room / step) * step));
  const snapped = round3(Math.round((note.length + edit.dir * step) / step) * step);
  const next = round3(Math.max(step, Math.min(maxLen, snapped)));
  if (Math.abs(next - note.length) < 1e-9) return false;
  note.length = next;
  return true;
}

/** Where a duplicated note should land: after the original, else before it. */
export function duplicateNoteStart(start: number, length: number, totalBeats: number): number {
  const maxStart = Math.max(0, round3(totalBeats - length));
  const after = round3(start + length);
  if (after <= maxStart + 1e-9) return Math.min(maxStart, after);
  const before = round3(start - length);
  if (before >= 0) return Math.min(maxStart, before);
  return Math.max(0, Math.min(maxStart, start));
}

/** Next/previous note id ordered by start, then pitch, then id. Wraps around. */
export function cycleNoteId(
  notes: ReadonlyArray<NudgeNote & { id: string }>,
  currentId: string | null,
  dir: 1 | -1,
): string | null {
  if (notes.length === 0) return null;
  const sorted = [...notes].sort(
    (a, b) => a.start - b.start || a.pitch - b.pitch || a.id.localeCompare(b.id),
  );
  const idx = sorted.findIndex((n) => n.id === currentId);
  if (idx < 0) return dir > 0 ? sorted[0].id : sorted[sorted.length - 1].id;
  return sorted[(idx + dir + sorted.length) % sorted.length].id;
}

/** Show ⌘ on Apple platforms and Ctrl elsewhere in shortcut docs. */
export function modKeyLabel(platform: string | undefined): string {
  return /mac|iphone|ipad|ipod/i.test(platform ?? "") ? "⌘" : "Ctrl";
}

export interface ShortcutRow {
  keys: string[];
  label: string;
}

export interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

/** Single source of truth for the shortcut sheet (and its tests). */
export function shortcutGroups(mod: string): ShortcutGroup[] {
  const redoKeys = mod === "⌘" ? ["⇧", "⌘", "Z"] : ["Ctrl", "Shift", "Z"];
  return [
    {
      title: "Transport",
      rows: [
        { keys: ["Space"], label: "Play / pause" },
        { keys: ["Home"], label: "Back to start" },
        { keys: ["← / →"], label: "Scrub one beat" },
        { keys: ["Shift", "← / →"], label: "Scrub one bar" },
        { keys: ["L"], label: "Loop song" },
        { keys: ["R"], label: "Hum or sing a melody" },
        { keys: ["E"], label: "Export audio / MIDI" },
        { keys: ["B"], label: "Toggle drafts board" },
      ],
    },
    {
      title: "Tracks",
      rows: [
        { keys: ["1–9"], label: "Jump to track 1–9" },
        { keys: ["0"], label: "Jump to track 10" },
        { keys: ["Shift", "1–9"], label: "Jump to tracks 11–19" },
        { keys: ["↑ / ↓"], label: "Previous / next track" },
        { keys: ["M"], label: "Mute selected track" },
        { keys: ["S"], label: "Solo selected track" },
      ],
    },
    {
      title: "Notes",
      rows: [
        { keys: ["← / →"], label: "Nudge note by snap" },
        { keys: ["↑ / ↓"], label: "Transpose one semitone" },
        { keys: ["Shift", "↑ / ↓"], label: "Transpose one octave" },
        { keys: ["Shift", "← / →"], label: "Shorten / lengthen by snap" },
        { keys: ["Tab"], label: "Select next note" },
        { keys: ["Shift", "Tab"], label: "Select previous note" },
        { keys: ["D"], label: "Duplicate selected note" },
        { keys: ["Delete"], label: "Remove selected note (also ⌫)" },
        { keys: ["Esc"], label: "Deselect note" },
      ],
    },
    {
      title: "Studio",
      rows: [
        { keys: [mod, "Z"], label: "Undo" },
        { keys: redoKeys, label: "Redo" },
        { keys: [mod, "S"], label: "Save now" },
        { keys: ["T"], label: "Toggle light / dark" },
        { keys: ["?"], label: "This shortcut sheet" },
        { keys: ["Esc"], label: "Close dialog or leave board" },
      ],
    },
  ];
}
