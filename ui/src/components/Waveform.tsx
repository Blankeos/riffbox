import { createResource, Show } from "solid-js";
import { fetchAudio } from "../lib/api";

const BUCKETS = 160;
/** Takes never change once stored, so their shapes can be kept. */
const cache = new Map<string, string>();

async function loadShape(file: string): Promise<string> {
  const known = cache.get(file);
  if (known) return known;
  const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await fetchAudio(file));
  const data = audio.getChannelData(0);
  const size = Math.max(1, Math.floor(data.length / BUCKETS));
  let path = "";
  for (let i = 0; i < BUCKETS; i++) {
    let peak = 0.02;
    for (const v of data.subarray(i * size, (i + 1) * size)) peak = Math.max(peak, Math.abs(v));
    path += `M${i + 0.5} ${1 - peak}V${1 + peak}`;
  }
  cache.set(file, path);
  return path;
}

export function Waveform(props: { file: string; color?: string }) {
  const [shape] = createResource(() => props.file, loadShape);
  return (
    <Show when={!shape.error} fallback={<p class="empty">Couldn't read audio/{props.file}</p>}>
      <svg class="waveform" viewBox={`0 0 ${BUCKETS} 2`} preserveAspectRatio="none" role="img" aria-label={`Waveform of ${props.file}`} style={{ "--track": props.color }}>
        <path d={shape()} stroke-width="0.6" />
      </svg>
    </Show>
  );
}
