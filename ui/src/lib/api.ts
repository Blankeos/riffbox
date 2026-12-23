import type { BoardData, EarshotReport, Note, ProjectList, RiffProject, ServerState } from "../types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function send(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new ApiError(res.status, typeof body?.error === "string" ? body.error : `${res.status} ${res.statusText}`);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  return (await send(url, init)).json() as Promise<T>;
}

const withJson = (method: string, body: unknown, signal?: AbortSignal): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  signal,
});

const draftUrl = (name: string) => `/api/draft/${encodeURIComponent(name)}`;

export const fetchState = (draft: string | null) =>
  request<ServerState>(`/api/state${draft ? `?draft=${encodeURIComponent(draft)}` : ""}`);

export const fetchProjects = () => request<ProjectList>("/api/projects");
export const fetchBoard = () => request<BoardData>("/api/board");
export const switchProject = (dir: string) => request<ServerState>("/api/project", withJson("POST", { dir }));

/** Save the song or a draft. With a `base` version, throws a 409 if the file has changed since. */
export const save = (draft: string | null, project: RiffProject, base: string | null) =>
  request<{ rev: string }>(
    `${draft ? draftUrl(draft) : "/api/song"}${base ? `?base=${encodeURIComponent(base)}` : ""}`,
    withJson("PUT", project),
  );

export const createDraft = (name: string, from: string | null) =>
  request<ServerState>("/api/draft", withJson("POST", { name, from: from ?? "main" }));
export const acceptDraft = (name: string) => request(`${draftUrl(name)}/accept`, { method: "POST" });
export const deleteDraft = (name: string) => request(draftUrl(name), { method: "DELETE" });

export interface RenderFile {
  kind: string;
  name: string;
  path: string;
  url: string;
  bytes: number;
}

export const render = (opts: { draft: string | null; project: RiffProject; modes: string[] }) =>
  request<{ files: RenderFile[]; warnings?: string[] }>("/api/render", withJson("POST", opts));

export const earshot = (opts: { draft: string | null; project: RiffProject }) =>
  request<EarshotReport>("/api/earshot", withJson("POST", opts));

export const fetchPlaybackWav = async (project: RiffProject, signal?: AbortSignal) =>
  (await send("/api/playback", withJson("POST", project, signal))).arrayBuffer();

export const fetchAudio = async (file: string) =>
  (await send(`/api/audio/${encodeURIComponent(file)}`)).arrayBuffer();

export interface TakeResponse {
  durationSec: number;
  notes: Note[];
  audioTrackId: string;
  melodyTrackId: string;
  project: RiffProject;
  rev: string;
}

export function uploadTake(wav: Uint8Array<ArrayBuffer>, draft: string | null): Promise<TakeResponse> {
  const params = new URLSearchParams({ name: "Hum", quantize: "0.25", ...(draft ? { draft } : {}) });
  return request(`/api/take?${params}`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav });
}
