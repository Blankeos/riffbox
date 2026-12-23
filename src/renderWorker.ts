/** Renders playback audio off the server's thread, so saves and file watching don't wait for it. */
import { audioLoader } from "./core/project.ts";
import { renderProject } from "./core/render.ts";
import type { RiffProject } from "./core/types.ts";
import { encodeWav } from "./core/wav.ts";

export interface RenderJob {
  id: number;
  dir: string;
  project: RiffProject;
  sampleRate: number;
}
export type RenderResult = { id: number; wav: Uint8Array<ArrayBuffer> } | { id: number; error: string };

declare const self: Worker;

self.onmessage = ({ data }: MessageEvent<RenderJob>) => {
  let result: RenderResult;
  try {
    const audio = renderProject(data.project, { sampleRate: data.sampleRate, loadAudio: audioLoader(data.dir) });
    result = { id: data.id, wav: encodeWav([audio.left, audio.right], audio.sampleRate) };
  } catch (err) {
    result = { id: data.id, error: (err as Error).message };
  }
  self.postMessage(result, "wav" in result ? [result.wav.buffer] : []);
};
