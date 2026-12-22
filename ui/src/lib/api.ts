import type { BoardData, ProjectList, RiffProject, ServerState } from "../types";

async function parseError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === "string") return data.error;
  } catch {
    /* ignore */
  }
  return `${res.status} ${res.statusText}`;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as T;
}

export async function fetchState(draft?: string | null): Promise<ServerState> {
  const q = draft ? `?draft=${encodeURIComponent(draft)}` : "";
  return request<ServerState>(`/api/state${q}`);
}

export async function fetchProjects(): Promise<ProjectList> {
  return request<ProjectList>("/api/projects");
}

export async function switchProject(dir: string): Promise<ServerState> {
  return request<ServerState>("/api/project", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dir }),
  });
}

export async function fetchBoard(): Promise<BoardData> {
  return request<BoardData>("/api/board");
}

export async function saveSong(project: RiffProject): Promise<void> {
  await request("/api/song", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(project),
  });
}

export async function saveDraft(name: string, project: RiffProject): Promise<void> {
  await request(`/api/draft/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(project),
  });
}

export async function createDraft(name: string, from: string | null): Promise<ServerState> {
  return request<ServerState>("/api/draft", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, from: from ?? "main" }),
  });
}

export async function acceptDraft(name: string): Promise<void> {
  await request(`/api/draft/${encodeURIComponent(name)}/accept`, { method: "POST" });
}

export async function deleteDraft(name: string): Promise<void> {
  await request(`/api/draft/${encodeURIComponent(name)}`, { method: "DELETE" });
}

export interface RenderFile {
  kind: string;
  name: string;
  path: string;
  url: string;
  bytes: number;
}

export async function renderProjectFile(opts: {
  draft: string | null;
  project: RiffProject;
  modes: string[];
}): Promise<{ files: RenderFile[]; warnings?: string[] }> {
  return request("/api/render", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draft: opts.draft, project: opts.project, modes: opts.modes }),
  });
}

export async function fetchPlaybackWav(project: RiffProject, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch("/api/playback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(project),
    signal,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return await res.arrayBuffer();
}

export async function analyzeEarshot(opts: {
  project: RiffProject;
  draft: string | null;
  targetLufs?: number;
}): Promise<import("../types").EarshotReport> {
  return request("/api/earshot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
}

export interface TakeResponse {
  ok: true;
  audioFile: string;
  durationSec: number;
  notes: { id: string; pitch: number; start: number; length: number; velocity: number }[];
  audioTrackId: string;
  melodyTrackId: string;
  project: RiffProject;
}

export async function uploadTake(wav: Blob, opts: { draft: string | null; name?: string; quantize?: number }): Promise<TakeResponse> {
  const params = new URLSearchParams();
  params.set("name", opts.name ?? "Voice");
  params.set("quantize", String(opts.quantize ?? 0.25));
  if (opts.draft) params.set("draft", opts.draft);
  const res = await fetch(`/api/take?${params.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: wav,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as TakeResponse;
}

export async function fetchAudioBytes(file: string): Promise<ArrayBuffer> {
  const res = await fetch(`/api/audio/${encodeURIComponent(file)}`);
  if (!res.ok) throw new Error(await parseError(res));
  return await res.arrayBuffer();
}
