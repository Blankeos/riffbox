import type { ActivityEvent, DraftInfo, ProjectInfo, RiffProject } from "../../src/core/types.ts";

export * from "../../src/core/types.ts";
export type { EarshotReport } from "../../src/core/earshot.ts";

export interface InstrumentInfo {
  id: string;
  name: string;
  blurb: string;
}

export interface ProjectList {
  root: string;
  current: string;
  projects: ProjectInfo[];
}

export interface BoardData {
  songDir: string;
  main: RiffProject;
  mainMtimeMs: number;
  drafts: (DraftInfo & { project: RiffProject })[];
}

export interface ServerState {
  songDir: string;
  draft: string | null;
  project: RiffProject;
  /** Version of the file `project` came from; saves send it back so they can't overwrite a newer one. */
  rev: string;
  main: RiffProject;
  drafts: DraftInfo[];
  activity: ActivityEvent[];
  instruments: { synth: InstrumentInfo[] };
}

/** Width of the sticky label column left of beat 0, shared by the arrangement and the editors. */
export const GUTTER = 80;
