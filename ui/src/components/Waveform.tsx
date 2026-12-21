import { createResource, onCleanup } from "solid-js";
import { fetchAudioBytes } from "../lib/api";

const cache = new Map<string, Promise<Float32Array>>();

async function loadPeaks(file: string): Promise<Float32Array> {
  let p = cache.get(file);
  if (!p) {
    p = (async () => {
      const bytes = await fetchAudioBytes(file);
      const ctx = new AudioContext();
      try {
        const buf = await ctx.decodeAudioData(bytes.slice(0));
        const data = buf.getChannelData(0);
        const buckets = 72;
        const peaks = new Float32Array(buckets);
        const size = Math.max(1, Math.floor(data.length / buckets));
        for (let b = 0; b < buckets; b++) {
          let max = 0;
          const start = b * size;
          const end = Math.min(data.length, start + size);
          for (let i = start; i < end; i += 2) {
            const v = Math.abs(data[i]);
            if (v > max) max = v;
          }
          peaks[b] = max;
        }
        return peaks;
      } finally {
        void ctx.close();
      }
    })();
    cache.set(file, p);
  }
  return p;
}

/** Decoded waveform preview for audio clips. */
export function Waveform(props: { file: string; color: string; height?: number }) {
  const [peaks] = createResource(() => props.file, loadPeaks);
  const h = () => props.height ?? 60;
  const barW = 4;
  const gap = 2;
  return (
    <svg
      class="waveform"
      viewBox={`0 0 ${72 * (barW + gap)} ${h()}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Waveform for ${props.file}`}
      style={{ height: `${h()}px` }}
    >
      {peaks.error ? (
        <text x="8" y={h() / 2} fill="var(--faint)" font-size="11" font-family="var(--font-mono)">
          Could not draw waveform
        </text>
      ) : (
        Array.from({ length: 72 }).map((_, i) => {
          const peak = peaks() ? Math.max(0.04, peaks()![i] ?? 0) : 0.08;
          const bh = Math.max(3, peak * (h() - 10));
          return (
            <rect
              x={i * (barW + gap) + 1}
              y={(h() - bh) / 2}
              width={barW}
              height={bh}
              rx={1.5}
              fill={props.color}
              opacity={peaks() ? 0.8 : 0.25}
            />
          );
        })
      )}
    </svg>
  );
}
