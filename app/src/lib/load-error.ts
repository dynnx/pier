import { useEffect, useRef } from "react";
import { t } from "@/lib/i18n";

/** How browsers, macOS, Windows, Linux and the Rust side say that there was no way through. */
const NO_CONNECTION = new RegExp(
  [
    "failed to fetch|load failed|^(?:typeerror: )?fetch failed$|error sending request",
    "network ?error|network request failed|network (?:connection was lost|is unreachable)",
    "did not respond|exceeded (?:its )?(?:deadline|attempt)|timed? ?out",
    "connection (?:refused|reset|aborted)|actively refused|forcibly closed",
    "(?:internet )?connection appears to be offline|could not connect to the server",
    "hostname could not be found|no such host|failed to lookup address|no route to host",
    String.raw`\bdns\b|\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ENETUNREACH)\b`,
    "err_(?:internet_disconnected|name_not_resolved|network_changed|connection_)",
  ].join("|"),
  "i",
);

/** Why something could not load, in words a person can use: a lost connection says what to do. */
export function loadErrorText(reason: unknown, otherwise: string): string {
  const text = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
  if (NO_CONNECTION.test(text)) return t("Check your connection and try again.");
  return text || otherwise;
}

/** Tries again by itself when the connection is back, for as long as something could not load. */
export function useRetryOnline(failed: boolean, retry: () => void): void {
  const latest = useRef(retry);
  latest.current = retry;
  useEffect(() => {
    if (!failed) return;
    const again = () => latest.current();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [failed]);
}
