import { useEffect, useRef, useSyncExternalStore } from "react";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { fireWebhook } from "@/lib/calendar";
import { sendSportsAlert } from "@/lib/sports/alert-sink";
import {
  checkReminders,
  startsIn,
  useCloseGameAlerts,
  useLiveAlerts,
  useScoreAlerts,
  useTeamReminders,
} from "./sports-alert-loops";
import { t } from "@/lib/i18n";
import { getUiLanguage } from "@/lib/i18n/store";
import { formatSportsEventDate } from "@/lib/sports/event-date";
import { readSportsReminders, saveSportsReminder } from "@/lib/sports/reminders";
import {
  dueReminderChannels,
  postponedChannels,
  postponedMessage,
  reminderMessage,
  reminderToCheck,
  type SportsReminder,
  type SportsReminderChannel,
} from "@/lib/sports/reminder-state";
import {
  getSportsConsentSnapshot,
  getSportsConsentServerSnapshot,
  subscribeSportsConsent,
} from "@/lib/sports/consent";

/** "Postponed", with the new start once that is known, or "Canceled". */
function postponedLine(reminder: SportsReminder): string {
  if (reminder.canceled) return [t("sports.canceled"), reminder.league].filter(Boolean).join(" · ");
  const start = reminder.awaitingStartTime
    ? ""
    : formatSportsEventDate(reminder.startMs, getUiLanguage());
  return [t("Postponed"), start, reminder.league].filter(Boolean).join(" · ");
}

/** Local reminders intentionally run only while Harbor is open. No credentials are copied
 * into reminder storage, and a successful destination is not retried with a failed peer. */
export function SportsReminderLoop({ scores = false }: { scores?: boolean }) {
  const { settings } = useSettings();
  const current = useRef(settings.webhooks);
  current.current = settings.webhooks;
  const consent = useSyncExternalStore(
    subscribeSportsConsent,
    getSportsConsentSnapshot,
    getSportsConsentServerSnapshot,
  );
  // Teams, channels and reminders are kept per device, so a child would be shown a parent's. What
  // goes to a parent's own Discord or Telegram is still sent.
  const kid = useActiveKid() !== null;
  const kidNow = useRef(kid);
  kidNow.current = kid;
  const shown = consent.status === "accepted" && !kid;
  useTeamReminders(shown);
  useCloseGameAlerts(shown);
  useLiveAlerts(shown);
  useScoreAlerts(scores && shown);
  useEffect(() => {
    if (consent.status !== "accepted") return;
    const controller = new AbortController();
    let busy = false;
    let stopped = false;
    const checked = new Map<string, number>();
    const webhook = (channel: Exclude<SportsReminderChannel, "desktop">) =>
      channel === "discord" ? current.current.discordUrl : current.current.telegramUrl;
    const send = async (
      channel: SportsReminderChannel,
      alert: { title: string; body: string },
      message: string,
    ): Promise<boolean> => {
      if (channel === "desktop") return sendSportsAlert(alert);
      const text = channel === "telegram" ? message.replace(/([_*`[])/g, "\\$1") : message;
      const result = await fireWebhook(
        channel,
        webhook(channel),
        { text, items: [] },
        AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
      );
      return result.ok;
    };
    const sendDue = async () => {
      if (stopped) return;
      const now = Date.now();
      const doubtful = readSportsReminders().filter((reminder) =>
        reminderToCheck(reminder, checked.get(reminder.id) ?? 0, now),
      );
      if (doubtful.length) {
        for (const reminder of doubtful) checked.set(reminder.id, now);
        // Without an answer the reminder keeps the time it knows.
        await checkReminders(
          doubtful,
          AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        ).catch(() => undefined);
        if (stopped) return;
      }
      for (const { id } of readSportsReminders())
        for (const channel of ["desktop", "discord", "telegram"] as const) {
          if (stopped) return;
          if (channel === "desktop" && kidNow.current) continue;
          const latest = readSportsReminders().find((item) => item.id === id);
          if (!latest || !postponedChannels(latest).includes(channel)) continue;
          // Noted before it is sent, so that it isn't told again after a stop halfway.
          const { [channel]: tries = 0, ...others } = latest.postponed ?? {};
          const url = channel === "desktop" || webhook(channel);
          if (!url) {
            saveSportsReminder({ ...latest, postponed: others });
            continue;
          }
          if (!saveSportsReminder({ ...latest, postponed: { ...others, [channel]: tries + 1 } }))
            continue;
          const ok = await send(
            channel,
            { title: latest.name, body: postponedLine(latest) },
            postponedMessage(latest, getUiLanguage()),
          );
          const now = ok && readSportsReminders().find((item) => item.id === id);
          if (
            !now ||
            now.postponedFrom !== latest.postponedFrom ||
            now.canceledFrom !== latest.canceledFrom
          )
            continue;
          const { [channel]: _told, ...left } = now.postponed ?? {};
          saveSportsReminder({ ...now, postponed: left });
        }
      if (stopped) return;
      for (const reminder of readSportsReminders())
        for (const channel of dueReminderChannels(reminder, Date.now())) {
          if (stopped) return;
          if (channel === "desktop" && kidNow.current) continue;
          const latest = readSportsReminders().find((item) => item.id === reminder.id);
          if (!latest || !dueReminderChannels(latest, Date.now()).includes(channel)) continue;
          if (channel !== "desktop" && !webhook(channel)) continue;
          const attempt = { ...latest, attempted: { ...latest.attempted, [channel]: Date.now() } };
          if (!saveSportsReminder(attempt)) continue;
          if (stopped) return;
          const ok = await send(
            channel,
            { title: latest.name, body: `${startsIn(latest.startMs)} · ${latest.league}` },
            reminderMessage(latest, Date.now(), getUiLanguage()),
          );
          if (stopped) return;
          const remaining = readSportsReminders().find((item) => item.id === reminder.id);
          if (!remaining || remaining.startMs !== latest.startMs) continue;
          saveSportsReminder({
            ...remaining,
            sent: ok ? { ...remaining.sent, [channel]: Date.now() } : remaining.sent,
            failed: ok
              ? remaining.failed.filter((item) => item !== channel)
              : [...new Set([...remaining.failed, channel])],
          });
        }
    };
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        if (navigator.locks)
          await navigator.locks.request("harbor-sports-reminders", { ifAvailable: true }, (lock) =>
            lock ? sendDue() : undefined,
          );
        else await sendDue();
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 30_000);
    window.addEventListener("focus", tick);
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [consent.status]);
  return null;
}
