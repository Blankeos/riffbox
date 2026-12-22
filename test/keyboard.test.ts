import { describe, expect, test } from "bun:test";
import {
  applyNoteEdit,
  cycleNoteId,
  duplicateNoteStart,
  isNativeRangeKey,
  isRangeTarget,
  isTypingTarget,
  keyToNoteEdit,
  modKeyLabel,
  shortcutGroups,
  trackShortcutIndex,
} from "../ui/src/lib/keyboard.ts";

describe("track shortcuts", () => {
  test("1–9 jump to the first nine tracks", () => {
    for (let n = 1; n <= 9; n++) {
      expect(trackShortcutIndex({ key: String(n), code: `Digit${n}` })).toBe(n - 1);
    }
  });

  test("0 jumps to track 10", () => {
    expect(trackShortcutIndex({ key: "0", code: "Digit0" })).toBe(9);
    expect(trackShortcutIndex({ key: ")", code: "Digit0", shiftKey: true })).toBeNull();
  });

  test("Shift+1–9 jump to tracks 11–19 on any layout", () => {
    for (let n = 1; n <= 9; n++) {
      expect(trackShortcutIndex({ key: `!@#$%^&*(`[n - 1], code: `Digit${n}`, shiftKey: true })).toBe(9 + n);
    }
  });

  test("numpad digits work too", () => {
    expect(trackShortcutIndex({ key: "3", code: "Numpad3" })).toBe(2);
    expect(trackShortcutIndex({ key: "3", code: "Numpad3", shiftKey: true })).toBe(12);
  });

  test("falls back to key when code is missing", () => {
    expect(trackShortcutIndex({ key: "4" })).toBe(3);
    expect(trackShortcutIndex({ key: "$", shiftKey: true })).toBe(13);
    expect(trackShortcutIndex({ key: "m", code: "KeyM" })).toBeNull();
    expect(trackShortcutIndex({ key: "ArrowLeft", code: "ArrowLeft" })).toBeNull();
  });
});

describe("typing vs range targets", () => {
  test("text fields, textareas, selects and contenteditable keep their keys", () => {
    expect(isTypingTarget({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", type: "number" })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", type: "" })).toBe(true);
    expect(isTypingTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTypingTarget({ tagName: "SELECT" })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  test("range sliders are not typing targets but own navigation keys", () => {
    const range = { tagName: "INPUT", type: "range" };
    expect(isTypingTarget(range)).toBe(false);
    expect(isRangeTarget(range)).toBe(true);
    expect(isRangeTarget({ tagName: "INPUT", type: "text" })).toBe(false);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]) {
      expect(isNativeRangeKey(key)).toBe(true);
    }
    expect(isNativeRangeKey(" ")).toBe(false);
    expect(isNativeRangeKey("m")).toBe(false);
  });

  test("buttons and body are not typing targets", () => {
    expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTypingTarget({ tagName: "BODY" })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("note keyboard edits", () => {
  test("maps arrows to nudge, resize and transpose variants", () => {
    expect(keyToNoteEdit({ key: "ArrowLeft" })).toEqual({ kind: "nudge", dir: -1 });
    expect(keyToNoteEdit({ key: "ArrowRight", shiftKey: true })).toEqual({ kind: "resize", dir: 1 });
    expect(keyToNoteEdit({ key: "ArrowUp" })).toEqual({ kind: "transpose", dir: 1, octave: false });
    expect(keyToNoteEdit({ key: "ArrowDown", shiftKey: true })).toEqual({
      kind: "transpose",
      dir: -1,
      octave: true,
    });
    expect(keyToNoteEdit({ key: "Enter" })).toBeNull();
  });

  test("nudge snaps by step and clamps to song bounds", () => {
    const totalBeats = 32;
    const note = { start: 4, length: 1, pitch: 60 };
    expect(applyNoteEdit(note, { kind: "nudge", dir: 1 }, { snap: 0.25, totalBeats })).toBe(true);
    expect(note.start).toBe(4.25);
    expect(applyNoteEdit(note, { kind: "nudge", dir: -1 }, { snap: 0.25, totalBeats })).toBe(true);
    expect(note.start).toBe(4);

    const atStart = { start: 0, length: 1, pitch: 60 };
    expect(applyNoteEdit(atStart, { kind: "nudge", dir: -1 }, { snap: 0.25, totalBeats })).toBe(false);
    expect(atStart.start).toBe(0);

    const atEnd = { start: 31, length: 1, pitch: 60 };
    expect(applyNoteEdit(atEnd, { kind: "nudge", dir: 1 }, { snap: 0.25, totalBeats })).toBe(false);
    expect(atEnd.start).toBe(31);
    expect(applyNoteEdit(atEnd, { kind: "nudge", dir: -1 }, { snap: 0.25, totalBeats })).toBe(true);
    expect(atEnd.start).toBe(30.75);
  });

  test("transpose moves a semitone or octave and clamps to MIDI 0–127", () => {
    const note = { start: 0, length: 0.5, pitch: 60 };
    expect(applyNoteEdit(note, { kind: "transpose", dir: 1 }, { snap: 0.25, totalBeats: 8 })).toBe(true);
    expect(note.pitch).toBe(61);
    expect(applyNoteEdit(note, { kind: "transpose", dir: -1, octave: true }, { snap: 0.25, totalBeats: 8 })).toBe(true);
    expect(note.pitch).toBe(49);
    expect(applyNoteEdit(note, { kind: "transpose", dir: 1, octave: true }, { snap: 0.25, totalBeats: 8 })).toBe(true);
    expect(note.pitch).toBe(61);

    const high = { start: 0, length: 0.5, pitch: 127 };
    expect(applyNoteEdit(high, { kind: "transpose", dir: 1 }, { snap: 0.25, totalBeats: 8 })).toBe(false);
    const low = { start: 0, length: 0.5, pitch: 3 };
    expect(applyNoteEdit(low, { kind: "transpose", dir: -1, octave: true }, { snap: 0.25, totalBeats: 8 })).toBe(true);
    expect(low.pitch).toBe(0);
    expect(applyNoteEdit(low, { kind: "transpose", dir: -1 }, { snap: 0.25, totalBeats: 8 })).toBe(false);
  });

  test("resize snaps length, keeps at least one step, and stops at the song end", () => {
    const totalBeats = 8;
    const note = { start: 2, length: 0.42, pitch: 60 };
    expect(applyNoteEdit(note, { kind: "resize", dir: -1 }, { snap: 0.25, totalBeats })).toBe(true);
    expect(note.length).toBe(0.25);
    // Already at minimum: no-op, so no history entry is created.
    expect(applyNoteEdit(note, { kind: "resize", dir: -1 }, { snap: 0.25, totalBeats })).toBe(false);
    expect(applyNoteEdit(note, { kind: "resize", dir: 1 }, { snap: 0.25, totalBeats })).toBe(true);
    expect(note.length).toBe(0.5);

    const nearEnd = { start: 7, length: 0.5, pitch: 60 };
    expect(applyNoteEdit(nearEnd, { kind: "resize", dir: 1 }, { snap: 0.25, totalBeats })).toBe(true);
    expect(nearEnd.length).toBe(0.75);
    expect(applyNoteEdit(nearEnd, { kind: "resize", dir: 1 }, { snap: 0.25, totalBeats })).toBe(true);
    expect(nearEnd.length).toBe(1);
    expect(nearEnd.start).toBe(7);
    // Can't grow past the song end, and the note doesn't jump backwards.
    expect(applyNoteEdit(nearEnd, { kind: "resize", dir: 1 }, { snap: 0.25, totalBeats })).toBe(false);
    expect(nearEnd.length).toBe(1);
    expect(nearEnd.start).toBe(7);
  });

  test("duplicate lands after the note, or before it when there's no room", () => {
    expect(duplicateNoteStart(2, 1, 8)).toBe(3);
    expect(duplicateNoteStart(7, 1, 8)).toBe(6);
    expect(duplicateNoteStart(0, 8, 8)).toBe(0);
    expect(duplicateNoteStart(4.3, 0.25, 8)).toBe(4.55);
  });

  test("cycles notes in time order with wrap-around", () => {
    const notes = [
      { id: "c", start: 4, pitch: 60, length: 1 },
      { id: "a", start: 0, pitch: 72, length: 1 },
      { id: "b", start: 0, pitch: 60, length: 1 },
    ];
    expect(cycleNoteId(notes, null, 1)).toBe("b");
    expect(cycleNoteId(notes, "b", 1)).toBe("a");
    expect(cycleNoteId(notes, "a", 1)).toBe("c");
    expect(cycleNoteId(notes, "c", 1)).toBe("b");
    expect(cycleNoteId(notes, "b", -1)).toBe("c");
    expect(cycleNoteId(notes, "missing", -1)).toBe("c");
    expect(cycleNoteId([], "b", 1)).toBeNull();
  });
});

describe("shortcut documentation", () => {
  test("uses platform modifier labels", () => {
    expect(modKeyLabel("MacIntel")).toBe("⌘");
    expect(modKeyLabel("iPhone")).toBe("⌘");
    expect(modKeyLabel("Win32")).toBe("Ctrl");
    expect(modKeyLabel("Linux x86_64")).toBe("Ctrl");
    expect(modKeyLabel(undefined)).toBe("Ctrl");
  });

  test("sheet covers tracks 10+, note cycling, and platform undo/redo", () => {
    const mac = shortcutGroups("⌘").flatMap((g) => g.rows.map((r) => `${r.keys.join("+")} ${r.label}`));
    expect(mac.some((r) => r.startsWith("0 ") && r.includes("track 10"))).toBe(true);
    expect(mac.some((r) => r.startsWith("Shift+1–9") && r.includes("11–19"))).toBe(true);
    expect(mac.some((r) => r.startsWith("Tab ") && r.includes("next note"))).toBe(true);
    expect(mac.some((r) => r.startsWith("Shift+Tab") && r.includes("previous note"))).toBe(true);
    expect(mac.some((r) => r.startsWith("⌘+Z") && r.includes("Undo"))).toBe(true);
    expect(mac.some((r) => r.startsWith("⇧+⌘+Z") && r.includes("Redo"))).toBe(true);
    expect(mac.some((r) => r.startsWith("⌘+S") && r.includes("Save"))).toBe(true);

    const win = shortcutGroups("Ctrl").flatMap((g) => g.rows.map((r) => `${r.keys.join("+")} ${r.label}`));
    expect(win.some((r) => r.startsWith("Ctrl+Z") && r.includes("Undo"))).toBe(true);
    expect(win.some((r) => r.startsWith("Ctrl+Shift+Z") && r.includes("Redo"))).toBe(true);
    expect(win.every((r) => !r.includes("⌘"))).toBe(true);
  });
});
