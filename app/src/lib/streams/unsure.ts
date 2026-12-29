import type { Stream } from "./types";

/** An unsure source may be another title: it is offered, last, and only a person starts it. */
export const isSure = (stream: Pick<Stream, "unsure">): boolean => stream.unsure !== true;

export function sureFirst<T extends Pick<Stream, "unsure">>(streams: T[]): T[] {
  return streams.every(isSure)
    ? streams
    : [...streams.filter(isSure), ...streams.filter((stream) => !isSure(stream))];
}
