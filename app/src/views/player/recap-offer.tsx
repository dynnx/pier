import { X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { episodeLabel, RecapDialog } from "@/components/recap/recap-dialog";
import { useRecap } from "@/components/recap/use-recap";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { PlayerBridge } from "@/lib/player/bridge";
import { agoLong, longBreak, PLAYER_BREAK_DAYS, type Recap } from "@/lib/recap/build";
import { lastSeenAt } from "@/lib/recap/load";
import { animeSeriesFromStreamId, isAnimeId } from "@/lib/series-episodes";
import { useSettings } from "@/lib/settings";
import { libraryGetOne } from "@/lib/stremio";
import type { PlayerSrc } from "@/lib/view";

const SHOWN_MS = 25_000;

/** Shows that were asked about since Pier opened. */
const asked = new Set<string>();

/** When the account last saw this show played: undefined until it answers, 0 when it cannot say. */
function useAccountSeenAt(authKey: string | null, id: string): number | undefined {
  const key = authKey ? `${authKey}|${id}` : null;
  const [answer, setAnswer] = useState<{ key: string; at: number } | null>(null);
  useEffect(() => {
    if (!authKey || !key) return;
    let gone = false;
    const asked = Date.now();
    const done = (at: number) => {
      // What this very episode has just written there is not the last time.
      if (!gone) setAnswer({ key, at: at > 0 && at < asked - 60_000 ? at : 0 });
    };
    const late = window.setTimeout(() => done(0), 8000);
    libraryGetOne(authKey, id)
      .then((item) => done(Date.parse(item?.state?.lastWatched ?? "") || 0))
      .catch(() => done(0))
      .finally(() => window.clearTimeout(late));
    return () => {
      gone = true;
      window.clearTimeout(late);
    };
  }, [authKey, id, key]);
  if (!key) return 0;
  return answer?.key === key ? answer.at : undefined;
}

/**
 * Going on with a show after a long break: one small card while the episode starts, which goes by
 * itself. The recap ends before the episode that plays.
 */
export const RecapOffer = memo(function RecapOffer({
  src,
  imdbId,
  authKey,
  playing,
  paused,
  blocked,
  bridgeRef,
}: {
  src: PlayerSrc;
  imdbId: string | null;
  authKey: string | null;
  playing: boolean;
  /** Paused by the person, not just loading. */
  paused: boolean;
  /** Not here: a room, live, a child, a screen across the room, or another question. */
  blocked: boolean;
  bridgeRef: RefObject<PlayerBridge | null>;
}) {
  const t = useT();
  const lang = useUiLanguage();
  const studio = useIsStudio();
  const on = useSettings().settings.recapOffers;
  const { meta, episode } = src;
  const id = animeSeriesFromStreamId(episode?.kitsuStreamId) ?? meta.id;
  // Read once for every episode, before it writes its own place.
  const before = useMemo(
    () => lastSeenAt([meta.id, id, imdbId]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meta.id, id, episode?.season, episode?.episode],
  );
  const [card, setCard] = useState(false);
  const [open, setOpen] = useState<Recap | null>(null);
  const wasPlaying = useRef(false);

  const special = !episode || episode.season < 1 || episode.imdbSeason === 0;
  const shown = card || !!open;
  const away = longBreak(before, PLAYER_BREAK_DAYS);
  // Another device may have played this show yesterday: the account knows.
  const account = useAccountSeenAt(on && !blocked && away ? authKey : null, meta.id);
  const wanted = on && !blocked && !special && (shown || !asked.has(id));
  const { recap, ids } = useRecap({
    meta,
    id,
    imdbId,
    authKey,
    going: episode ?? null,
    strict: true,
    // A new season of an anime has a number of its own: only its earlier ones know the time.
    enabled: wanted && (away || (before === 0 && isAnimeId(id))),
  });
  // This episode has written the present time under its own numbers by now.
  const last = Math.max(
    before,
    account ?? 0,
    lastSeenAt(ids.filter((other) => other !== id && other !== meta.id && other !== imdbId)),
  );
  const ready = wanted && !!recap && account !== undefined && longBreak(last, PLAYER_BREAK_DAYS);

  useEffect(() => {
    if (!ready || !playing || asked.has(id)) return;
    asked.add(id);
    setCard(true);
  }, [ready, playing, id]);
  useEffect(() => {
    if (!card) return;
    const timer = window.setTimeout(() => setCard(false), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [card]);
  useEffect(
    () => () => {
      setCard(false);
      setOpen(null);
    },
    [id, episode?.season, episode?.episode],
  );
  // Another question, a room or a cast screen takes over: the window goes and does not come back.
  useEffect(() => {
    if (!blocked) return;
    setCard(false);
    setOpen(null);
  }, [blocked]);
  // The player's keys (space, arrows) belong to the window with the recap while it is open.
  useEffect(() => {
    if (!open || blocked) return;
    const keep = (event: KeyboardEvent) => {
      if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
    };
    window.addEventListener("keydown", keep, true);
    window.addEventListener("keyup", keep, true);
    return () => {
      window.removeEventListener("keydown", keep, true);
      window.removeEventListener("keyup", keep, true);
    };
  }, [open, blocked]);

  if (blocked) return null;
  const close = (play: boolean) => {
    setOpen(null);
    if (play) void bridgeRef.current?.play({ reason: "recap" }).catch(() => {});
  };
  if (open)
    return (
      <RecapDialog
        id={id}
        name={meta.name ?? ""}
        recap={open}
        onClose={() => close(wasPlaying.current)}
        onGoOn={() => close(true)}
      />
    );
  if (!ready || !recap || !card) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-28 z-[70] flex px-6">
      <div
        role="status"
        data-recap-offer=""
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        className={`pointer-events-auto flex max-w-full items-center gap-4 border border-edge py-2.5 pe-2.5 ps-5 animate-popover-in ${
          studio ? "rounded-[var(--studio-radius-lg)] bg-surface" : "rounded-2xl bg-elevated/95"
        }`}
      >
        <p className="min-w-0 truncate text-[14px] text-ink-muted">
          {t("Last watched {when}", { when: agoLong(last, lang) })}
          {" · "}
          {episodeLabel(t, recap.upTo)}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              wasPlaying.current = !paused;
              bridgeRef.current?.pause("recap");
              setCard(false);
              setOpen(recap);
            }}
            className="h-9 rounded-full bg-raised px-4 text-[14px] font-semibold text-ink transition-colors hover:bg-ink hover:text-canvas"
          >
            {t("Catch me up")}
          </button>
          <button
            type="button"
            onClick={() => setCard(false)}
            aria-label={t("Not now")}
            title={t("Not now")}
            className="flex h-9 w-9 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-raised hover:text-ink"
          >
            <X size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
});
