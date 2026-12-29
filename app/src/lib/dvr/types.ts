export type DvrSession = {
  id: string;
  outputPath: string;
  channelName: string;
  /** The channel's address. Only a TV says it, and not for older recordings. */
  url?: string | null;
  programTitle: string | null;
  startedAtMs: number;
  plannedDurationSec: number;
  bytesWritten: number;
  elapsedSec: number;
  state: "recording" | "done" | "error";
  error: string | null;
  /** On a TV: nothing came, and its plan tries again by itself. */
  again?: boolean;
};

export type DvrStartArgs = {
  url: string;
  outputDir: string;
  filename: string;
  durationSec: number;
  channelName: string;
  programTitle: string | null;
  /** What the channel wants to be asked with. Pier Server and the TV read these. */
  headers?: Record<string, string>;
  /** Only Pier Server reads these: it fetches the channel itself. */
  channelId?: string;
  poster?: string;
  later?: { startsAtMs: number; endsAtMs: number };
};

/** A recording Pier Server starts by itself. */
export type PlannedRecording = {
  id: string;
  channelName: string;
  programTitle: string | null;
  startsAtMs: number;
  endsAtMs: number;
  state: "waiting" | "recording" | "missed";
  note: string | null;
};

/** A show that will be recorded when it starts. Only on a TV. */
export type DvrPlan = {
  id: string;
  startMs: number;
  endMs: number;
  show: DvrStartArgs;
  /** Why it was not recorded, once that is certain. */
  missed?: string | null;
};
