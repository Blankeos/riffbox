import { createSignal } from "solid-js";

interface Loaded {
  audio: AudioBuffer;
  /** Song length; the audio runs a little longer so releases can ring out. */
  beats: number;
  bpm: number;
}

/** Plays the WAV the server renders. Positions are in beats, so they survive tempo and length changes. */
export function createPlayer() {
  let ctx: AudioContext | null = null;
  let loaded: Loaded | null = null;
  let source: AudioBufferSourceNode | null = null;
  let startedAt = 0;
  let startBeat = 0;
  let frame = 0;

  const [playing, setPlaying] = createSignal(false);
  /** Play was pressed before the first render arrived. */
  const [waiting, setWaiting] = createSignal(false);
  const [beat, setBeat] = createSignal(0);
  const [looping, setLooping] = createSignal(false);

  const context = () => (ctx ??= new AudioContext());

  const now = () => {
    if (!source || !ctx || !loaded) return beat();
    const at = startBeat + ((ctx.currentTime - startedAt) * loaded.bpm) / 60;
    return looping() ? at % loaded.beats : Math.min(at, loaded.beats);
  };

  const halt = () => {
    cancelAnimationFrame(frame);
    if (!source) return;
    source.onended = null;
    source.stop();
    source.disconnect();
    source = null;
  };

  const tick = () => {
    setBeat(now());
    frame = requestAnimationFrame(tick);
  };

  const start = (from: number) => {
    if (!loaded) return;
    halt();
    const c = context();
    const at = from >= loaded.beats ? 0 : from;
    const next = c.createBufferSource();
    next.buffer = loaded.audio;
    next.loop = looping();
    next.loopEnd = (loaded.beats * 60) / loaded.bpm;
    next.connect(c.destination);
    next.onended = stop;
    next.start(0, (at * 60) / loaded.bpm);
    source = next;
    startedAt = c.currentTime;
    startBeat = at;
    setPlaying(true);
    tick();
  };

  function stop() {
    halt();
    setWaiting(false);
    setPlaying(false);
    setBeat(0);
  }

  const pause = () => {
    const at = now();
    halt();
    setWaiting(false);
    setPlaying(false);
    setBeat(at);
  };

  const play = async () => {
    setWaiting(!loaded);
    await context().resume();
    if (loaded && !playing()) start(beat());
  };

  const seek = (to: number) => {
    setBeat(Math.max(0, to));
    if (playing()) start(beat());
  };

  return {
    playing,
    waiting,
    beat,
    looping,
    pause,
    stop,
    seek,
    toggle: () => (playing() || waiting() ? pause() : void play()),
    toggleLoop() {
      const at = now();
      setLooping(!looping());
      if (playing()) start(at);
    },
    async load(wav: ArrayBuffer, song: { beats: number; bpm: number }) {
      const audio = await context().decodeAudioData(wav);
      const at = now();
      loaded = { audio, ...song };
      if (playing() || waiting()) {
        setWaiting(false);
        start(at);
      } else {
        setBeat(Math.min(at, song.beats));
      }
    },
    dispose() {
      halt();
      void ctx?.close();
    },
  };
}

export type Player = ReturnType<typeof createPlayer>;
