import { Show } from "solid-js";
import type { ProjectInfo, RiffProject } from "../types";
import { formatTime } from "../types";
import { ProjectSwitcher } from "./ProjectSwitcher";
import {
  IconActivity,
  IconBoard,
  IconDownload,
  IconLoop,
  IconKeyboard,
  IconMic,
  IconMoon,
  IconPause,
  IconPlay,
  IconRedo,
  IconRewind,
  IconStop,
  IconSun,
  IconUndo,
  IconWave,
} from "../icons";

interface Props {
  project: RiffProject;
  draft: string | null;
  saveState: "saved" | "saving" | "error";
  playing: boolean;
  looping: boolean;
  positionSec: number;
  durationSec: number;
  theme: "dark" | "light";
  canUndo: boolean;
  canRedo: boolean;
  onPlayToggle: () => void;
  onStop: () => void;
  onRewind: () => void;
  onLoopToggle: () => void;
  onTitle: (v: string) => void;
  onBpm: (v: number) => void;
  onBars: (v: number) => void;
  onKey: (v: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onHum: () => void;
  onExport: () => void;
  onThemeToggle: () => void;
  onKeys: () => void;
  onToggleSidebar: () => void;
  onActivity: () => void;
  activityUnread: boolean;
  projects: ProjectInfo[];
  projectsRoot?: string;
  projectDir: string;
  onSwitchProject: (dir: string) => void;
  onRefreshProjects: () => void;
  projectBusy: boolean;
  view: "studio" | "board";
  onToggleBoard: () => void;
  draftsCount: number;
}

export function TopBar(props: Props) {
  const beatInfo = () => {
    const beat = Math.max(0, props.positionSec * (props.project.bpm / 60));
    const bpb = props.project.beatsPerBar || 4;
    const bar = Math.floor(beat / bpb) + 1;
    const inBar = Math.floor(beat % bpb) + 1;
    return `${bar}.${inBar}`;
  };

  const commitBpm = (el: HTMLInputElement) => {
    const v = Number(el.value);
    if (Number.isFinite(v)) props.onBpm(Math.max(30, Math.min(300, Math.round(v * 100) / 100)));
    else el.value = String(props.project.bpm);
  };
  const commitBars = (el: HTMLInputElement) => {
    const v = Number(el.value);
    if (Number.isFinite(v)) props.onBars(Math.max(1, Math.min(128, Math.round(v))));
    else el.value = String(props.project.bars);
  };

  return (
    <header class="topbar">
      <div class="brand" title="riffbox — a tiny DAW that lives in a folder">
        <span class="brand-mark" aria-hidden="true">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="9" width="3.4" height="6" rx="1.7" fill="currentColor" />
            <rect x="8.2" y="4" width="3.4" height="16" rx="1.7" fill="currentColor" />
            <rect x="13.4" y="7" width="3.4" height="10" rx="1.7" fill="currentColor" fill-opacity="0.72" />
            <rect x="18.6" y="10" width="3.4" height="4" rx="1.7" fill="currentColor" fill-opacity="0.45" />
          </svg>
        </span>
        <span class="brand-name">
          riff<span>box</span>
        </span>
      </div>

      <ProjectSwitcher
        projects={props.projects}
        root={props.projectsRoot}
        currentDir={props.projectDir}
        busy={props.projectBusy}
        onSwitch={props.onSwitchProject}
        onRefresh={props.onRefreshProjects}
      />

      <button
        class="icon-btn mobile-tracks-btn"
        aria-label="Open drafts and tracks"
        onClick={props.onToggleSidebar}
      >
        <IconWave size={17} />
      </button>

      <input
        class="title-input"
        aria-label="Song title"
        value={props.project.name}
        spellcheck={false}
        onChange={(e) => props.onTitle(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />

      <div class="meta-group" aria-label="Song settings">
        <label class="meta-input" title="Tempo (BPM)">
          bpm
          <input
            type="number"
            min="30"
            max="300"
            step="1"
            value={props.project.bpm}
            aria-label="Tempo in BPM"
            onChange={(e) => commitBpm(e.currentTarget)}
          />
        </label>
        <label class="meta-input" title="Bars">
          bars
          <input
            type="number"
            min="1"
            max="128"
            step="1"
            value={props.project.bars}
            aria-label="Song length in bars"
            onChange={(e) => commitBars(e.currentTarget)}
          />
        </label>
        <label class="meta-input" title="Key (notes only)">
          key
          <input
            class="wide"
            value={props.project.key ?? ""}
            placeholder="—"
            aria-label="Key"
            spellcheck={false}
            onChange={(e) => props.onKey(e.currentTarget.value)}
          />
        </label>
      </div>

      <div class="spacer" />

      <div class="transport" role="group" aria-label="Transport">
        <button class="tbtn" onClick={props.onRewind} aria-label="Back to start" title="Back to start">
          <IconRewind size={15} />
        </button>
        <button
          class="tbtn play"
          onClick={props.onPlayToggle}
          aria-label={props.playing ? "Pause" : "Play"}
          title={`${props.playing ? "Pause" : "Play"} (Space)`}
        >
          {props.playing ? <IconPause size={16} /> : <IconPlay size={16} />}
        </button>
        <button class="tbtn" onClick={props.onStop} aria-label="Stop" title="Stop">
          <IconStop size={14} />
        </button>
        <button
          class={`tbtn${props.looping ? " on" : ""}`}
          onClick={props.onLoopToggle}
          aria-label="Loop song"
          aria-pressed={props.looping}
          title="Loop (L)"
        >
          <IconLoop size={15} />
        </button>
        <div class="transport-time" aria-live="off">
          <strong>{beatInfo()}</strong>
          {formatTime(props.positionSec)} / {formatTime(props.durationSec)}
        </div>
      </div>

      <div class="spacer" />

      <div class="actions">
        <button class="icon-btn" onClick={props.onUndo} disabled={!props.canUndo} aria-label="Undo" title="Undo (⌘Z)">
          <IconUndo size={15} />
        </button>
        <button
          class="icon-btn"
          onClick={props.onRedo}
          disabled={!props.canRedo}
          aria-label="Redo"
          title="Redo (⇧⌘Z)"
        >
          <IconRedo size={15} />
        </button>
        <button
          class={`btn board-btn${props.view === "board" ? " is-active" : ""}`}
          onClick={props.onToggleBoard}
          aria-pressed={props.view === "board"}
          title="Drafts board — compare and accept versions"
        >
          <IconBoard size={14} />
          <span class="hide-mobile">Board</span>
          <Show when={props.draftsCount > 0}>
            <span class="board-count">{props.draftsCount}</span>
          </Show>
        </button>
        <button class="btn accent-soft" onClick={props.onHum} title="Hum or sing a melody (R)">
          <IconMic size={14} />
          <span class="hide-mobile">Hum</span>
        </button>
        <button class="btn primary" onClick={props.onExport} title="Export audio and MIDI">
          <IconDownload size={14} />
          <span class="hide-mobile">Export</span>
        </button>
        <button
          class="icon-btn activity-btn"
          onClick={props.onActivity}
          aria-label="Activity log"
          title="Activity — live edits from you and agents"
        >
          <IconActivity size={16} />
          {props.activityUnread && <span class="activity-badge" aria-label="New activity" />}
        </button>
        <button
          class="icon-btn"
          onClick={props.onKeys}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
        >
          <IconKeyboard size={15} />
        </button>
        <button
          class="icon-btn"
          onClick={props.onThemeToggle}
          aria-label="Toggle light or dark theme"
          title="Toggle theme (T)"
        >
          {props.theme === "dark" ? <IconSun size={15} /> : <IconMoon size={15} />}
        </button>
      </div>
    </header>
  );
}
