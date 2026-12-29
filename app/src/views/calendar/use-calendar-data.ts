import { useCallback, useEffect, useRef, useState } from "react";
import { mergeComingUp } from "@/lib/calendar-coming-up";
import { monthRangeISO, type CalendarItem } from "@/lib/calendar-core";
import type { Settings } from "@/lib/settings";

type Args = {
  source: Settings["calendarSource"];
  authKey: string | null;
  traktConnected: boolean;
  simklConnected: boolean;
  settings: Settings;
  year: number;
  month: number;
  animeDub: boolean;
};

export function useCalendarData({
  source,
  authKey,
  traktConnected,
  simklConnected,
  settings,
  year,
  month,
  animeDub,
}: Args) {
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const prevSourceRef = useRef(source);

  if (prevSourceRef.current !== source) {
    prevSourceRef.current = source;
    setItems([]);
    setLoading(true);
    setFailed(false);
    setProgress(null);
  }

  // Settings are read again as a whole after each change, so the filters are compared as text.
  const customFilters = source === "custom" ? JSON.stringify(settings.customCalendar) : "";

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setProgress(null);
    // Until this load brings something, the rows on screen are of the month before it.
    let arrived = false;
    const onProgress = (rows: CalendarItem[]) => {
      if (cancelled) return;
      arrived = true;
      setItems(rows);
    };
    const onCount = (done: number, total: number) => {
      if (!cancelled && total > 0) setProgress({ done, total });
    };
    const run = (p: Promise<CalendarItem[]>) => {
      setLoading(true);
      p.then((rows) => {
        if (!cancelled) setItems(rows);
      })
        .catch((error) => {
          if (cancelled) return;
          console.warn("[calendar] could not load", error);
          if (!arrived) setItems([]);
          setFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    const stop = () => {
      setItems([]);
      setLoading(false);
    };

    const dispatch = () => {
      if (source === "games") return stop();
      if (source === "library") {
        if (!authKey) return stop();
        return run(
          import("@/lib/calendar-library").then(({ fetchLibraryCalendar }) =>
            fetchLibraryCalendar(authKey, year, month, {
              tmdbKey: settings.tmdbKey,
              includeTrakt: traktConnected,
              onProgress,
              onCount,
            }),
          ),
        );
      }
      if (source === "coming-up") {
        const lists: CalendarItem[][] = [];
        const jobs: Promise<void>[] = [];
        const add = (at: number, load: () => Promise<CalendarItem[]>) =>
          jobs.push(
            load().then((rows) => {
              lists[at] = rows;
              onProgress(mergeComingUp(lists.filter(Boolean)));
            }),
          );
        if (authKey)
          add(0, async () =>
            (await import("@/lib/calendar-library")).fetchLibraryCalendar(authKey, year, month, {
              tmdbKey: settings.tmdbKey,
              includeTrakt: traktConnected,
              onCount,
            }),
          );
        if (traktConnected)
          add(1, async () =>
            (await import("@/lib/calendar-sources")).fetchTraktCalendar(year, month),
          );
        if (simklConnected)
          add(2, async () =>
            (await import("@/lib/calendar-sources")).fetchSimklCalendar(year, month, {
              tmdbKey: settings.tmdbKey,
            }),
          );
        if (jobs.length === 0) return stop();
        return run(
          Promise.allSettled(jobs).then((done) => {
            // One list being down is fine; all of them down is worth saying.
            const failed = done.filter((job) => job.status === "rejected");
            if (failed.length === done.length) throw failed[0].reason;
            return mergeComingUp(lists.filter(Boolean));
          }),
        );
      }
      if (source === "trakt") {
        if (!traktConnected) return stop();
        return run(
          import("@/lib/calendar-sources").then(({ fetchTraktCalendar }) =>
            fetchTraktCalendar(year, month),
          ),
        );
      }
      if (source === "simkl") {
        if (!simklConnected) return stop();
        return run(
          import("@/lib/calendar-sources").then(({ fetchSimklCalendar }) =>
            fetchSimklCalendar(year, month, { tmdbKey: settings.tmdbKey, onProgress, onCount }),
          ),
        );
      }
      if (source === "simkl-anticipated") {
        return run(
          import("@/lib/calendar-sources").then(({ fetchSimklPremieresCalendar }) =>
            fetchSimklPremieresCalendar(year, month),
          ),
        );
      }
      if (source === "anime") {
        return run(
          import("@/lib/calendar-sources").then((sources) =>
            animeDub
              ? sources.fetchAnimeDubCalendar(year, month)
              : sources.fetchAniListAiringCalendar(year, month),
          ),
        );
      }
      if (source === "anticipated") {
        return run(
          import("@/lib/calendar-sources").then(({ fetchAnticipatedCalendar }) =>
            fetchAnticipatedCalendar(year, month),
          ),
        );
      }
      if (source === "custom") {
        if (!settings.tmdbKey) return stop();
        const { start, end } = monthRangeISO(year, month);
        const extras: Promise<CalendarItem[]>[] = [];
        if (settings.customCalendar.includeTraktAnticipated) {
          extras.push(
            import("@/lib/calendar-sources")
              .then(({ fetchAnticipatedCalendar }) => fetchAnticipatedCalendar(year, month))
              .catch(() => []),
          );
        }
        if (settings.customCalendar.includeTraktWatchlist && traktConnected) {
          extras.push(
            import("@/lib/calendar-sources")
              .then(({ fetchTraktCalendar }) => fetchTraktCalendar(year, month))
              .catch(() => []),
          );
        }
        return run(
          Promise.all(extras)
            .then((batches) => batches.flat())
            .then((extra) =>
              import("@/lib/calendar").then(({ fetchCustomCalendar }) =>
                fetchCustomCalendar({
                  apiKey: settings.tmdbKey,
                  region: settings.region,
                  filters: {
                    trackedPeople: settings.customCalendar.trackedPeople,
                    genres: settings.customCalendar.genres,
                    watchProviders: settings.customCalendar.watchProviders,
                    originCountries: settings.customCalendar.originCountries,
                    mediaTypes: settings.customCalendar.mediaTypes,
                  },
                  start,
                  end,
                  extra,
                }),
              ),
            ),
        );
      }
      if (!settings.tmdbKey) return stop();
      const { start, end } = monthRangeISO(year, month);
      return run(
        import("@/lib/calendar").then(({ fetchCalendarRange }) =>
          fetchCalendarRange(settings.tmdbKey, start, end, settings.region),
        ),
      );
    };

    dispatch();
    return () => {
      cancelled = true;
    };
  }, [
    source,
    authKey,
    traktConnected,
    simklConnected,
    settings.tmdbKey,
    settings.region,
    customFilters,
    year,
    month,
    animeDub,
    attempt,
  ]);

  useEffect(() => {
    if (!simklConnected || source === "games" || source === "simkl-anticipated" || loading) return;
    const timer = window.setTimeout(() => {
      void import("@/lib/calendar-sources")
        .then(({ fetchSimklPremieresCalendar }) => fetchSimklPremieresCalendar(year, month))
        .catch(() => {});
    }, 250);
    return () => window.clearTimeout(timer);
  }, [simklConnected, year, month, source, loading]);

  return { items, loading, failed, retry, progress };
}
