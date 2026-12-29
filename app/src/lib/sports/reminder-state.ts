export type SportsReminderChannel = "desktop" | "discord" | "telegram";
export type SportsReminder = {
  id: string;
  name: string;
  league: string;
  startMs: number;
  /** The starts it had before. A list that has one of them is an older one. */
  before?: number[];
  leadMinutes: number;
  /** Keep the user's choices while the provider has no published start time. */
  awaitingStartTime?: boolean;
  /** Where it is still to be told that the game was postponed or canceled, with the tries so far. */
  postponed?: Partial<Record<SportsReminderChannel, number>>;
  /** The start that was called off when that was last noted, so that it is told once. */
  postponedFrom?: number;
  /** What is still to be told there is that the game was canceled. */
  canceled?: true;
  /** Like postponedFrom, for a canceled game: one that was postponed first is told again. */
  canceledFrom?: number;
  channels: SportsReminderChannel[];
  sent: Partial<Record<SportsReminderChannel, number>>;
  attempted: Partial<Record<SportsReminderChannel, number>>;
  failed: SportsReminderChannel[];
};
export function dueReminderChannels(reminder: SportsReminder, now: number) {
  if (reminder.awaitingStartTime) return [];
  if (
    now < reminder.startMs - reminder.leadMinutes * 60_000 ||
    now > reminder.startMs + 10 * 60_000
  )
    return [];
  return reminder.channels.filter(
    (channel) => !reminder.sent[channel] && now - (reminder.attempted[channel] ?? 0) >= 60_000,
  );
}
const MOST_TRIES = 5;
export function postponedChannels(reminder: SportsReminder) {
  const tries = reminder.postponed ?? {};
  return reminder.channels.filter((channel) => (tries[channel] ?? MOST_TRIES) < MOST_TRIES);
}
const MINUTE = 60_000;
/** Whether the start should be looked up again: just before it, and now and then on its last day. Also once it was told: the
 * game may still be postponed or canceled. */
export function reminderToCheck(reminder: SportsReminder, checkedAt: number, now: number): boolean {
  const age = now - checkedAt;
  if (reminder.awaitingStartTime)
    return age >= 60 * MINUTE && reminder.startMs > now - 7 * 1440 * MINUTE;
  const wait = reminder.startMs - now;
  if (dueReminderChannels(reminder, now).length || (wait > 0 && wait <= 10 * MINUTE))
    return age >= 2 * MINUTE;
  return (
    age >= 15 * MINUTE && wait > 0 && wait - reminder.leadMinutes * MINUTE < 1440 * MINUTE
  );
}
export function reminderMessage(reminder: SportsReminder, now: number, locale?: string) {
  const minutes = Math.max(0, Math.ceil((reminder.startMs - now) / 60_000));
  return `Pier Sports · ${reminder.league}\n${reminder.name}\n${minutes ? `Starts in ${minutes} minutes` : "Starting now"}\n${new Date(reminder.startMs).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}\nWatch through your authorized provider or connected sources.`;
}
export function postponedMessage(reminder: SportsReminder, locale?: string) {
  if (reminder.canceled) return `Pier Sports · ${reminder.league}\n${reminder.name}\nCanceled`;
  const start = reminder.awaitingStartTime
    ? ""
    : `\nNew start: ${new Date(reminder.startMs).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}`;
  return `Pier Sports · ${reminder.league}\n${reminder.name}\nPostponed${start}`;
}
