import { createSignal } from "solid-js";

/**
 * Transport backed by Web Audio. The server renders a WAV for the current project
 * (the same renderer that powers exports), we decode it and play it.
 */
export function createPlayer() {
  let ctx: AudioContext | null = null;
  let buffer: AudioBuffer | null = null;
  let source: AudioBufferSourceNode | null = null;
  let gainNode: GainNode | null = null;
  let startedAtCtx = 0;
  let offsetSec = 0;
  let raf = 0;
  let stopping = false;

  const [playing, setPlaying] = createSignal(false);
  const [position, setPosition] = createSignal(0);
  const [duration, setDuration] = createSignal(0);
  const [looping, setLooping] = createSignal(false);
  const [ready, setReady] = createSignal(false);
  let loop = false;

  function ensureCtx(): AudioContext {
    if (!ctx) {
      ctx = new AudioContext();
      gainNode = ctx.createGain();
      gainNode.gain.value = 1;
      gainNode.connect(ctx.destination);
    }
    return ctx;
  }

  function stopSource() {
    stopping = true;
    if (source) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        /* already stopped */
      }
      try {
        source.disconnect();
      } catch {
        /* ignore */
      }
      source = null;
    }
    stopping = false;
  }

  function tick() {
    if (!playing() || !ctx || !buffer) return;
    const elapsed = ctx.currentTime - startedAtCtx;
    const total = buffer.duration;
    let pos = offsetSec + elapsed;
    if (loop) {
      pos = total > 0 ? pos % total : 0;
    } else if (pos >= total) {
      stop();
      return;
    }
    setPosition(Math.min(pos, total));
    raf = requestAnimationFrame(tick);
  }

  async function loadWav(data: ArrayBuffer, opts: { keepPosition?: boolean } = {}) {
    const c = ensureCtx();
    const decoded = await c.decodeAudioData(data.slice(0));
    const wasPlaying = playing();
    const oldDuration = buffer?.duration ?? 0;
    const oldPos = position();
    const ratio = oldDuration > 0 && opts.keepPosition ? oldPos / oldDuration : 0;
    stopSource();
    cancelAnimationFrame(raf);
    buffer = decoded;
    setDuration(decoded.duration);
    setReady(true);
    if (opts.keepPosition && oldDuration > 0) {
      offsetSec = ratio * decoded.duration;
    } else {
      offsetSec = Math.min(offsetSec, decoded.duration);
    }
    setPosition(offsetSec);
    if (wasPlaying) {
      startSource(offsetSec);
    }
  }

  function startSource(fromSec: number) {
    if (!ctx || !buffer) return;
    stopSource();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = loop;
    if (loop) {
      src.loopStart = 0;
      src.loopEnd = buffer.duration;
    }
    src.connect(gainNode!);
    src.onended = () => {
      if (stopping) return;
      // Natural end (non-loop).
      if (!loop) {
        setPlaying(false);
        offsetSec = 0;
        setPosition(0);
        source = null;
      }
    };
    offsetSec = Math.max(0, Math.min(fromSec, buffer.duration));
    startedAtCtx = ctx.currentTime;
    src.start(0, offsetSec);
    source = src;
    setPlaying(true);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  async function play(fromSec?: number) {
    const c = ensureCtx();
    if (c.state === "suspended") await c.resume();
    if (!buffer) return;
    let start = fromSec ?? offsetSec;
    if (!loop && start >= buffer.duration - 0.02) start = 0;
    startSource(start);
  }

  function pause() {
    if (!playing() || !ctx || !buffer) return;
    const elapsed = ctx.currentTime - startedAtCtx;
    const total = buffer.duration;
    let pos = offsetSec + elapsed;
    if (loop) pos = total > 0 ? pos % total : 0;
    pos = Math.min(pos, total);
    stopSource();
    cancelAnimationFrame(raf);
    offsetSec = pos;
    setPosition(pos);
    setPlaying(false);
  }

  function stop() {
    stopSource();
    cancelAnimationFrame(raf);
    offsetSec = 0;
    setPosition(0);
    setPlaying(false);
  }

  function seek(sec: number) {
    const total = buffer?.duration ?? duration();
    const pos = Math.max(0, Math.min(sec, total));
    offsetSec = pos;
    setPosition(pos);
    if (playing()) startSource(pos);
  }

  function setLoop(on: boolean) {
    if (on === loop) return;
    const wasPlaying = playing();
    const pos = wasPlaying ? currentPosition() : offsetSec;
    loop = on;
    setLooping(on);
    if (wasPlaying) startSource(pos);
  }

  function currentPosition(): number {
    if (!ctx || !buffer) return offsetSec;
    const total = buffer.duration;
    let pos = offsetSec + (ctx.currentTime - startedAtCtx);
    if (loop) pos = total > 0 ? pos % total : 0;
    return Math.min(pos, total);
  }

  function dispose() {
    stop();
    if (ctx) {
      void ctx.close();
      ctx = null;
    }
  }

  return {
    playing,
    position,
    duration,
    looping,
    ready,
    loadWav,
    play,
    pause,
    stop,
    seek,
    setLoop,
    dispose,
    toggle: () => (playing() ? pause() : void play()),
  };
}
