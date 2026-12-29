import { useEffect, useRef } from "react";
import { childIsOpen } from "@/lib/child-open";
import { emitListToast } from "@/components/lists/list-toast";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { fetchEpisodeList } from "@/lib/series-episodes";
import {
  fireReminderNotification,
  listReminders,
  markReminderUnseen,
  setReminderSeen,
  type ReminderEntry,
} from "@/lib/reminders";
import { dueEpisodes } from "@/lib/reminders-due";
import type { Meta } from "@/lib/cinemeta";

const FIRST_CHECK_MS = 25_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

type Tfn = ReturnType<typeof useT>;

let running = false;

function fire(entry: ReminderEntry, body: string): void {
  fireReminderNotification(entry, entry.name, body);
  emitListToast(`${entry.name}: ${body}`);
  markReminderUnseen(entry.id);
}

/** A grown-up's reminders are not for a child: they wait, unseen, until the grown-up is back. */
export async function checkOne(entry: ReminderEntry, tmdbKey: string, t: Tfn): Promise<void> {
  if (entry.type === "movie") return;
  const meta: Meta = { id: entry.id, type: "series", name: entry.name };
  const eps = await fetchEpisodeList(meta, { tmdbKey });
  if (!eps.length || childIsOpen()) return;
  const now = Date.now();
  const { fresh, premiere, seenKeys } = dueEpisodes(entry, eps, now);
  if (fresh.length) {
    if (entry.seasons && premiere) {
      fire(entry, t("Season {n} has started", { n: premiere.season }));
    } else if (entry.episodes) {
      const last = fresh[fresh.length - 1];
      const body =
        fresh.length === 1
          ? t("S{s} E{e} is out now", { s: last.season, e: last.episode })
          : t("{n} new episodes are out", { n: fresh.length });
      fire(entry, body);
    }
  }
  setReminderSeen(entry.id, seenKeys, now);
}

export async function checkAll(tmdbKey: string, t: Tfn): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const entry of listReminders()) {
      if (childIsOpen()) return;
      try {
        await checkOne(entry, tmdbKey, t);
      } catch {
        /* keep window; retried next cycle */
      }
    }
  } finally {
    running = false;
  }
}

export function RemindersRunner() {
  const t = useT();
  const { settings } = useSettings();
  const keyRef = useRef(settings.tmdbKey);
  keyRef.current = settings.tmdbKey;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    const run = () => {
      if (listReminders().length === 0) return;
      void checkAll(keyRef.current, tRef.current);
    };
    const first = window.setTimeout(run, FIRST_CHECK_MS);
    const iv = window.setInterval(run, CHECK_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(iv);
    };
  }, []);

  return null;
}
