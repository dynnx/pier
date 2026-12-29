const FINISHED =
  /^(?:FT|AET|PEN|Finished|Match Finished|Final|Finals|After Extra Time|Match Ended|Ended|Complete|Completed|Result|Results)$/i;

export function isFinishedStatus(status: string | null | undefined): boolean {
  return FINISHED.test((status ?? "").trim());
}

const CALLED_OFF =
  /^(?:STATUS_)?(?:PPD|PST|Postponed|Canc|Cancell?ed|Abd|Abandoned|Match (?:Postponed|Cancelled|Abandoned))$/i;

/** Not played, or not to the end. Scoreboards list such a game among the finished ones. */
export function isCalledOff(status: string | null | undefined): boolean {
  return CALLED_OFF.test((status ?? "").trim());
}

/** What a card says of a game that is over; `detail` is the feed's own word. */
export function overWord(
  game: { calledOff?: true; postponed?: true; canceled?: true; detail: string },
  t: (key: string) => string,
): string {
  if (!game.calledOff) return t("Final");
  if (game.postponed) return t("Postponed");
  return game.canceled ? t("Canceled") : game.detail || t("Canceled");
}

/** Still to begin, but not at the time that was planned. */
export const isDelayed = (game: { state: string; detail: string }): boolean =>
  game.state === "pre" && /\bdelay/i.test(game.detail);

const POSTPONED = /^(?:STATUS_)?(?:PPD|PST|(?:Match )?Postponed)$/i;

/** Called off for now, to be played another day. */
export function isPostponed(status: string | null | undefined): boolean {
  return POSTPONED.test((status ?? "").trim());
}

const CANCELED = /^(?:STATUS_)?(?:Canc|(?:Match )?Cancell?ed)$/i;

/** Called off for good. */
export function isCanceled(status: string | null | undefined): boolean {
  return CANCELED.test((status ?? "").trim());
}

export function publishedDateOnly(
  timestamp: string | null | undefined,
  date: string | null | undefined,
  time: string | null | undefined,
): string | undefined {
  if (timestamp) return undefined;
  const clock = (time ?? "").trim();
  if (clock && clock !== "00:00:00" && clock !== "00:00") return undefined;
  const day = (date ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
}

/** Where a game stands by ESPN's status. One that is called off is over, whatever the feed files it under. */
export function espnStanding(type: { name?: string; state?: string } | null | undefined): {
  state: "pre" | "in" | "post";
  calledOff?: true;
  postponed?: true;
  canceled?: true;
} {
  if (isCalledOff(type?.name))
    return {
      state: "post",
      calledOff: true,
      ...(isPostponed(type?.name) ? { postponed: true as const } : {}),
      ...(isCanceled(type?.name) ? { canceled: true as const } : {}),
    };
  return { state: type?.state === "in" || type?.state === "post" ? type.state : "pre" };
}
