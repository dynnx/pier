import { CHILD_CANT_PLAY } from "@/lib/debrid/stopped";
import type { SourceError } from "./hooks/use-auto-retry";

export const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  408: "Request Timeout",
  410: "Gone",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

export function describeSourceError(
  error: SourceError,
  /** What the player itself said, when it knows better than the status. */
  reason?: string | null,
  child = false,
): { title: string; detail: string; offline: boolean } {
  if (child) return { title: CHILD_CANT_PLAY, detail: "", offline: error.status === 0 };
  if (reason) return { title: "Pier couldn't play this source", detail: reason, offline: false };
  if (error.home)
    return {
      title: "Pier couldn't play this source",
      detail: "It comes from a device in your home that isn't set up in Pier.",
      offline: false,
    };
  const status = error.status;
  if (error.exhausted)
    return {
      title: "Pier couldn't start any source",
      detail:
        "Every source Pier tried failed to start. Pick a different one, or try again in a moment.",
      offline: false,
    };
  if (status === 0)
    return {
      title: "This source didn't respond",
      detail:
        "The provider's server could not be reached. It may be offline, or you have no connection.",
      offline: true,
    };
  if (status >= 500)
    return {
      title: "This source is down",
      detail:
        "The provider's server returned an error. Nothing on Pier's side can fix this. Pick another source.",
      offline: false,
    };
  if (status >= 400)
    return {
      title: "This source rejected the stream",
      detail:
        "The provider refused the request. The link is likely expired, region locked, or out of quota.",
      offline: false,
    };
  return {
    title: "Pier couldn't play this source",
    detail: "The source responded but the stream would not open. Try a different one.",
    offline: false,
  };
}

/** The server's own answer in one line, or null when there is nothing worth showing. */
export function sourceSaid(
  error: SourceError,
  t: (key: string) => string,
): { label: string; text: string } | null {
  if (error.exhausted || error.home)
    return error.host ? { label: t("Last source tried"), text: error.host } : null;
  const name = STATUS_TEXT[error.status];
  const code = error.status === 0 ? t("No response") : `HTTP ${error.status}`;
  const answer = name ? `${code} ${name}` : code;
  return { label: t("Source said"), text: error.host ? `${answer}, ${error.host}` : answer };
}
