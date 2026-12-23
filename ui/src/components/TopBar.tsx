import { For, Show } from "solid-js";
import { clamp, type RiffProject } from "../types";
import type { Player } from "../lib/player";
import type { Session } from "../lib/session";
import { folderName, formatTime, plural } from "../lib/format";
import { Menu } from "./Menu";
import {
  IconActivity,
  IconBoard,
  IconCheck,
  IconChevron,
  IconDownload,
  IconFolder,
  IconKeyboard,
  IconLoop,
  IconMenu,
  IconMic,
  IconMoon,
  IconPause,
  IconPlay,
  IconRedo,
  IconRewind,
  IconStop,
  IconSun,
  IconUndo,
} from "../icons";

interface Props {
  project: RiffProject;
  session: Session;
  player: Player;
  theme: "dark" | "light";
  board: boolean;
  sidebarOpen: boolean;
  onTheme: () => void;
  onBoard: () => void;
  onSidebar: () => void;
  onHum: () => void;
  onExport: () => void;
  onKeys: () => void;
  onActivity: () => void;
}

export function TopBar(props: Props) {
  const s = () => props.session;
  const beat = () => props.player.beat();
  const seconds = (beats: number) => (beats * 60) / props.project.bpm;
  const position = () => `${Math.floor(beat() / props.project.beatsPerBar) + 1}.${Math.floor(beat() % props.project.beatsPerBar) + 1}`;
  const active = () => props.player.playing() || props.player.waiting();

  return (
    <header class="topbar">
      <h1 class="sr-only">{props.project.name}</h1>
      <div class="topbar-song">
        <button
          class="icon-btn only-narrow"
          aria-label="Drafts and tracks"
          aria-expanded={props.sidebarOpen}
          onClick={props.onSidebar}
        >
          <IconMenu size={18} />
        </button>
        <svg class="logo" viewBox="0 0 64 64" role="img" aria-label="riffbox">
          <rect width="64" height="64" rx="14" fill="var(--brand)" />
          <path d="M17 26v12M27 16v32M37 22v20M47 28v8" stroke="var(--on-accent)" stroke-width="6" stroke-linecap="round" />
        </svg>
        <ProjectMenu session={s()} />
        <input
          class="field quiet title-input"
          aria-label="Song title"
          spellcheck={false}
          value={props.project.name}
          onChange={(e) => {
            const name = e.currentTarget.value.trim();
            if (name) s().commit((p) => (p.name = name));
            else e.currentTarget.value = props.project.name;
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        <div class="song-settings" role="group" aria-label="Song settings">
          <NumberField
            label="BPM"
            min={30}
            max={300}
            decimals={2}
            value={props.project.bpm}
            onChange={(v) => s().commit((p) => (p.bpm = v))}
          />
          <NumberField
            label="Bars"
            min={1}
            max={512}
            value={props.project.bars}
            onChange={(v) => s().commit((p) => (p.bars = v))}
          />
          <label class="setting">
            Key
            <input
              class="key"
              placeholder="none"
              maxlength="40"
              spellcheck={false}
              value={props.project.key ?? ""}
              onChange={(e) => {
                const key = e.currentTarget.value.trim();
                s().commit((p) => {
                  if (key) p.key = key;
                  else delete p.key;
                });
              }}
            />
          </label>
        </div>
      </div>

      <div class="transport" role="group" aria-label="Transport">
        <button class="icon-btn" aria-label="Back to start" title="Back to start (Home)" onClick={() => props.player.seek(0)}>
          <IconRewind size={16} />
        </button>
        <button
          class="icon-btn play"
          aria-label={active() ? "Pause" : "Play"}
          title={`${active() ? "Pause" : "Play"} (Space)`}
          onClick={() => props.player.toggle()}
        >
          {active() ? <IconPause size={18} /> : <IconPlay size={18} />}
        </button>
        <button class="icon-btn" aria-label="Stop" title="Stop" onClick={() => props.player.stop()}>
          <IconStop size={16} />
        </button>
        <button
          class="icon-btn"
          aria-label="Loop song"
          aria-pressed={props.player.looping()}
          title="Loop (L)"
          onClick={() => props.player.toggleLoop()}
        >
          <IconLoop size={16} />
        </button>
        <div class="time">
          <strong title="Bar.beat">{position()}</strong>
          <span>
            {formatTime(seconds(beat()))} / {formatTime(seconds(props.project.bars * props.project.beatsPerBar))}
          </span>
        </div>
      </div>

      <div class="topbar-actions">
        <button class="icon-btn" aria-label="Undo" title={`Undo (${s().undoKey})`} disabled={!s().canUndo()} onClick={() => s().undo()}>
          <IconUndo size={16} />
        </button>
        <button
          class="icon-btn"
          aria-label="Redo"
          title={`Redo (Shift+${s().undoKey})`}
          disabled={!s().canRedo()}
          onClick={() => s().redo()}
        >
          <IconRedo size={16} />
        </button>
        <button class="btn ghost" aria-label="Drafts board" aria-pressed={props.board} title="Drafts board (B)" onClick={props.onBoard}>
          <IconBoard size={16} />
          <span class="wide-label">Board</span>
        </button>
        <button class="btn ghost" aria-label="Hum a melody" title="Hum a melody (R)" onClick={props.onHum}>
          <IconMic size={16} />
          <span class="wide-label">Hum</span>
        </button>
        <button class="btn primary" aria-label="Export" title="Export (E)" onClick={props.onExport}>
          <IconDownload size={16} />
          <span class="wide-label">Export</span>
        </button>
        <button
          class="icon-btn"
          aria-label={s().unread() ? "Activity, new changes" : "Activity"}
          title="Activity"
          onClick={props.onActivity}
        >
          <IconActivity size={16} />
          <Show when={s().unread()}>
            <span class="unread" />
          </Show>
        </button>
        <button class="icon-btn only-wide" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={props.onKeys}>
          <IconKeyboard size={16} />
        </button>
        <button
          class="icon-btn"
          aria-label={`Use ${props.theme === "dark" ? "light" : "dark"} theme`}
          title="Theme (T)"
          onClick={props.onTheme}
        >
          {props.theme === "dark" ? <IconSun size={16} /> : <IconMoon size={16} />}
        </button>
      </div>
    </header>
  );
}

interface NumberFieldProps {
  label: string;
  min: number;
  max: number;
  decimals?: number;
  value: number;
  onChange: (value: number) => void;
}

function NumberField(props: NumberFieldProps) {
  const apply = (input: HTMLInputElement) => {
    const scale = 10 ** (props.decimals ?? 0);
    const typed = input.valueAsNumber;
    // An empty or invalid entry keeps the current value.
    const next = Number.isFinite(typed) ? clamp(Math.round(typed * scale) / scale, props.min, props.max) : props.value;
    input.value = String(next);
    if (next !== props.value) props.onChange(next);
  };
  return (
    <label class="setting">
      {props.label}
      <input
        type="number"
        min={props.min}
        max={props.max}
        step="any"
        value={props.value}
        onChange={(e) => apply(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          e.currentTarget.value = String((e.currentTarget.valueAsNumber || props.value) + (e.key === "ArrowUp" ? 1 : -1));
          apply(e.currentTarget);
        }}
      />
    </label>
  );
}

function ProjectMenu(props: { session: Session }) {
  const current = () => props.session.songDir();
  return (
    <Menu
      label="Projects"
      triggerClass="btn ghost project-btn"
      triggerLabel={`Project: ${folderName(current())}`}
      title={current()}
      disabled={props.session.busy()}
      onOpen={() => void props.session.refreshProjects()}
      trigger={
        <>
          <IconFolder size={16} />
          <span>{folderName(current())}</span>
          <IconChevron size={12} />
        </>
      }
    >
      <For each={props.session.projects()}>
        {(p) => (
          <button
            class="menu-item"
            type="button"
            role="menuitemradio"
            tabindex="-1"
            aria-checked={p.dir === current()}
            onClick={() => void props.session.switchProject(p.dir)}
          >
            <span>
              <strong>{p.name}</strong>
              <small>
                {p.title}, {p.bpm} BPM, {plural(p.tracks, "track")}
              </small>
            </span>
            <Show when={p.dir === current()}>
              <IconCheck size={16} />
            </Show>
          </button>
        )}
      </For>
      <p class="menu-note" role="none">
        Song folders next to this one appear here.
      </p>
    </Menu>
  );
}
