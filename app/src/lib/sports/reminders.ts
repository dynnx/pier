import { useSyncExternalStore } from "react";
import type { SportsGame } from "./espn-types";
import type { SportsReminder } from "./reminder-state";
import { durableSetItem } from "@/lib/durable-store";
export type { SportsReminder } from "./reminder-state";
const KEY = "harbor.sports.reminders.v1";
const subscribers = new Set<() => void>();
function read(): SportsReminder[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(values)
      ? values
          .filter(
            (entry): entry is SportsReminder =>
              entry &&
              typeof entry.id === "string" &&
              typeof entry.name === "string" &&
              Number.isFinite(entry.startMs) &&
              Number.isFinite(entry.leadMinutes) &&
              Array.isArray(entry.channels) &&
              entry.channels.every(
                (c: unknown) => c === "desktop" || c === "discord" || c === "telegram",
              ) &&
              entry.sent &&
              entry.attempted &&
              Array.isArray(entry.failed) &&
              (entry.awaitingStartTime === true || entry.startMs > Date.now() - 7 * 86400_000),
          )
          .slice(-200)
      : [];
  } catch {
    return [];
  }
}
let cache = read();
function emit() {
  for (const fn of subscribers) fn();
}
/** The matches of a tournament and the bouts of a fight night share the number of their event. */
const oneOfMany = (game: SportsGame) => game.id.includes("|");
const eventReminderId = (game: SportsGame) =>
  `${game.source || "espn"}:${game.league}:${game.context?.id || game.id}`;
export function reminderId(game: SportsGame) {
  return oneOfMany(game)
    ? `${game.source || "espn"}:${game.league}:${game.id}`
    : eventReminderId(game);
}
/** What feeds write for a side that isn't known. A team may be called "Unknown Pleasures". */
const OPEN = "(?:tbd|tba|tbc|to be (?:determined|decided|announced|confirmed))";
const GROUP = "(?:group|pool)\\s+\\w{1,2}(?:\\s*/\\s*\\w{1,2})*";
const STAGE = `(?:${GROUP}|(?:qf|sf|quarter-?finals?|semi-?finals?|match|game)\\s*#?\\d*)`;
const FROM = "\\s+(?:(?:of|in|from)\\s+)?";
const LEAGUE = "(?:afc|nfc|al|nl|(?:american|national) league)";
const UNNAMED = new RegExp(
  "^(?:" +
    [
      `${OPEN}(?:[\\s/-]+${OPEN})*(?:\\s+(?:team|player|opponent))?(?:\\s*#?\\d+)?\\.?`,
      "unknown(?:\\s+(?:team|player|opponent)(?:\\s*#?\\d+)?)?",
      "bye",
      "seed\\s*#?\\d+",
      `(?:${LEAGUE}\\s+)?(?:no\\.?\\s*|#)?\\d+\\s+seed`,
      "(?:winner|loser)(?:\\s*[:(#].*|\\s+[-–].*|\\d+|\\s+of\\b.*|\\s.*\\d.*|\\s.*(?:final|group|bracket).*)?",
      ".*(?:\\d|final|group|bracket).*\\s(?:winner|loser|runner-up)(?:\\s*#?\\d+)?",
      `(?:winners?|losers?|runners?[- ]up)${FROM}${STAGE}`,
      "runners?-up(?:\\s*#?\\d+)?",
      `(?:\\d(?:st|nd|rd|th)|first|second|third|fourth)(?:\\s+placed?)?${FROM}${GROUP}`,
      "(?:afc|nfc|al|nl|(?:american|national) league|(?:east|west|north|south)(?:ern)?(?: (?:conference|division))?)\\s+(?:champions?|winners?|runners?-up)",
      "(?:group|pool)\\s+\\w+\\s+(?:\\d\\w*(?:\\s+place)?|runner-up)",
      `(?:team|player|opponent|fighter)\\s+${OPEN}(?:\\s*#?\\d+)?`,
      "(?:[wl]|ru)\\s?\\d{1,3}(?:\\s*/\\s*(?:[wl]|ru)?\\s?\\d{1,3})*",
      "(?:team|player|opponent|fighter)\\s+#?\\d{1,2}",
      "\\d(?:st|nd|rd|th)(?:\\s+placed?)?\\s+[a-l](?:\\s*/\\s*[a-l])*",
      "(?:qualifier|lucky loser|finalist)(?:\\s*#?\\d{1,2})?",
      "[qs]f\\s?#?\\d",
      "[wl]\\s+(?:match|game)\\s*#?\\d{1,3}",
      `(?:winners?|losers?|runners?[- ]up)${FROM}[a-l](?:\\s*/\\s*[a-l])*`,
      "[1-4][a-l](?:\\s*/\\s*\\w{1,2})*",
      "(?:group|pool)\\s+\\w{1,2}\\s+(?:winners?|losers?|runners?-up|(?:first|second|third|fourth)(?:\\s+placed?)?)",
      `(?:winners?|losers?)${FROM}(?:(?:${LEAGUE}\\s+)?wild[- ]?card|play-?(?:in|off)s?|round)\\b.*`,
      // "Wildcard" alone is a team.
      `(?:${LEAGUE}\\s+wild[- ]?card|wild[- ]card|wildcard(?=[\\s#\\d]))(?:\\s+(?:winners?|losers?))?(?:\\s*#?\\d+)?`,
    ].join("|") +
    ")$",
  "i",
);
const isNamed = (name: string) => !!name.trim() && !UNNAMED.test(name.trim());
/** Who plays, or the event and its round while that isn't known. A race or show goes by its event. */
export function reminderName(game: SportsGame): string {
  const { home, away, context } = game;
  if (!game.field?.length && isNamed(home.name) && isNamed(away.name))
    return `${away.name} · ${home.name}`;
  const event = context?.name.trim() ?? "";
  const oneEvent = !!game.field?.length || (!away.name.trim() && home.name.trim() === event);
  const round = oneEvent || /^\d*$/.test(context?.round.trim() ?? "") ? "" : context!.round.trim();
  if (!event && !round && !oneEvent) {
    // One known side says more than the round or the ground.
    const oneKnown = isNamed(home.name) || isNamed(away.name);
    const which = oneKnown ? "" : game.note || context?.venue;
    const place = game.note && context?.venue;
    if (which) return [which, place].filter(Boolean).join(" · ");
  }
  return (
    [event, round].filter(Boolean).join(" · ") ||
    [away.name, home.name].filter((name) => name.trim()).join(" · ")
  );
}
const isOn = (game: SportsGame) =>
  game.state === "pre" &&
  !game.calledOff &&
  game.savedAt === undefined &&
  game.dateOnly === undefined &&
  game.startMs > 0;
/**
 * A postponed game can be there twice: at the start that was given up and at its new one. An
 * earlier start that the reminder had before comes from an older list.
 */
function currentGame(
  own: SportsGame[],
  { startMs, before = [] }: Pick<SportsReminder, "startMs" | "before">,
): SportsGame {
  const off = own.find((game) => game.postponed);
  if (!off) return own[0];
  const placed = own.find(
    (game) =>
      isOn(game) &&
      (game.startMs > off.startMs ||
        (game.startMs < off.startMs &&
          (game.startMs === startMs || !before.includes(game.startMs)))),
  );
  // Off at the new start too: that is the news, not the start that was given up before.
  return (
    placed ??
    own.find((game) => game.canceled) ??
    own.find((game) => game.startMs === startMs && !isOn(game)) ??
    own.find((game) => !isOn(game)) ??
    off
  );
}
/**
 * The game a reminder is for. An older one names only the event; its start tells which match, as
 * long as no other match has the same one.
 */
export function remindedGame(
  reminder: Pick<SportsReminder, "id" | "startMs" | "before">,
  games: SportsGame[],
): SportsGame | undefined {
  const own = games.filter((game) => reminderId(game) === reminder.id);
  if (own.length) return currentGame(own, reminder);
  const same = games.filter(
    (game) =>
      oneOfMany(game) && eventReminderId(game) === reminder.id && game.startMs === reminder.startMs,
  );
  return same.every((game) => game.id === same[0].id) ? same[0] : undefined;
}
export function reminderFor(
  game: SportsGame,
  reminders: SportsReminder[],
): SportsReminder | undefined {
  const id = reminderId(game);
  return (
    reminders.find((reminder) => reminder.id === id) ??
    reminders.find((reminder) => remindedGame(reminder, [game]))
  );
}
export function readSportsReminders() {
  return read();
}
export function saveSportsReminder(entry: SportsReminder | null, id = entry?.id): boolean {
  if (!id) return false;
  const next = read().filter((item) => item.id !== id);
  if (entry) next.push(entry);
  try {
    durableSetItem(KEY, JSON.stringify(next.slice(-200)));
    cache = next.slice(-200);
    emit();
    return true;
  } catch {
    return false;
  }
}
function subscribe(fn: () => void) {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key === KEY) {
      cache = read();
      emit();
    }
  });
export function useSportsReminders() {
  return useSyncExternalStore(subscribe, () => cache);
}
/** A start this much later is another day, not a late one. */
const ANOTHER_DAY_MS = 12 * 3600_000;
function notePostponed(reminder: SportsReminder): SportsReminder {
  if (reminder.postponedFrom === reminder.startMs) return reminder;
  return {
    ...reminder,
    postponed: Object.fromEntries(reminder.channels.map((channel) => [channel, 0])),
    postponedFrom: reminder.startMs,
    canceled: undefined,
  };
}
function noteCanceled(reminder: SportsReminder): SportsReminder {
  if (reminder.canceledFrom === reminder.startMs) return reminder;
  return {
    ...reminder,
    postponed: Object.fromEntries(reminder.channels.map((channel) => [channel, 0])),
    canceled: true,
    canceledFrom: reminder.startMs,
  };
}
export function syncSportsReminders(games: SportsGame[]) {
  for (const saved of read()) {
    const game = remindedGame(saved, games);
    if (!game) continue;
    // The players of a final are only known later. An older reminder keeps the name of its event.
    const exact = reminderId(game) === saved.id;
    const reminder = { ...saved, name: (exact && reminderName(game)) || saved.name };
    if (reminder.name !== saved.name) saveSportsReminder(reminder);
    // Called off: the reminder waits for a new date.
    const off = game.calledOff && game.savedAt === undefined;
    if (game.state !== "pre" && !off) {
      // Moved forward and begun, or over, before anyone looked: it doesn't start at the old time.
      // One that was told stays, or an older list with the old time would have it told again.
      if (
        !reminder.awaitingStartTime &&
        !reminder.channels.some((channel) => reminder.sent[channel]) &&
        game.savedAt === undefined &&
        game.dateOnly === undefined &&
        game.startMs > 0 &&
        game.startMs < reminder.startMs
      )
        saveSportsReminder({ ...reminder, startMs: game.startMs });
      continue;
    }
    // An older list: this start was told as called off, and the new one is known by now.
    const toldFrom = game.canceled ? saved.canceledFrom : saved.postponedFrom;
    if (off && game.startMs === toldFrom && game.startMs !== saved.startMs) continue;
    if (off && game.canceled) {
      if (!reminder.awaitingStartTime || reminder.canceledFrom !== reminder.startMs)
        saveSportsReminder({ ...noteCanceled(reminder), awaitingStartTime: true });
      continue;
    }
    if (off || game.dateOnly !== undefined) {
      if (!reminder.awaitingStartTime)
        saveSportsReminder({
          ...(game.postponed ? notePostponed(reminder) : reminder),
          awaitingStartTime: true,
        });
      continue;
    }
    if (game.savedAt !== undefined || !Number.isFinite(game.startMs) || game.startMs <= 0) continue;
    const gaveUp = games.find((one) => one.postponed && reminderId(one) === saved.id);
    const moved = game.startMs !== reminder.startMs;
    if (reminder.awaitingStartTime || moved) {
      saveSportsReminder({
        ...(!reminder.awaitingStartTime && game.startMs - reminder.startMs >= ANOTHER_DAY_MS
          ? notePostponed(reminder)
          : reminder),
        ...(moved && { before: [...new Set([...(reminder.before ?? []), reminder.startMs])].slice(-8) }),
        // A list with only the postponed one is old from now on.
        ...(gaveUp && { postponedFrom: gaveUp.startMs }),
        startMs: game.startMs,
        // Played after all, on another day: that is what is left to tell then.
        canceled: game.startMs === reminder.startMs ? reminder.canceled : undefined,
        awaitingStartTime: undefined,
        sent: {},
        attempted: {},
        failed: [],
      });
    } else if (gaveUp && reminder.postponedFrom !== gaveUp.startMs)
      saveSportsReminder({ ...reminder, postponedFrom: gaveUp.startMs });
  }
}
