import { Fragment, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Play } from "lucide-react";
import { Button, ProgressBar } from "@/components/studio";
import { Poster } from "@/components/poster";
import { confirmDialog } from "@/lib/dialog";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { useT, useUiLanguage } from "@/lib/i18n";
import { dayStart } from "@/lib/local-day";
import { episodeLabel, posterOf } from "@/lib/own-channels/guide";
import { slotsBetween, type OwnChannel } from "@/lib/own-channels/schedule";
import { deleteOwnChannel } from "@/lib/own-channels/store";
import { useLocalBackCapability } from "@/lib/use-local-back-capability";
import { useNowTick } from "../hooks/use-epg";
import { dayLabel } from "../studio/studio-guide";
import { VIEW_MODE_EVENT } from "../view-mode-toggle";
import { OwnChannelEditor } from "./own-channel-editor";
import { openOwnPage } from "./own-page";
import { useTune } from "./use-tune";

const DAY = 86_400_000;

/** One of the person's own channels: what runs, what follows, and changing or deleting it. */
export function OwnChannelPage({ channel, active }: { channel: OwnChannel; active: boolean }) {
  const studio = useIsStudio();
  const t = useT();
  const locale = useUiLanguage();
  const nowMs = useNowTick(30_000);
  const { tune, busy } = useTune(active);
  const [editing, setEditing] = useState(false);
  const close = () => openOwnPage(null);

  useLocalBackCapability(active);
  useEffect(() => {
    if (!active) return;
    const onBack = (event: Event) => {
      event.preventDefault();
      close();
    };
    window.addEventListener("harbor:local-back", onBack);
    window.addEventListener(VIEW_MODE_EVENT, close);
    return () => {
      window.removeEventListener("harbor:local-back", onBack);
      window.removeEventListener(VIEW_MODE_EVENT, close);
    };
  }, [active]);

  const slots = useMemo(() => slotsBetween(channel, nowMs, nowMs + DAY), [channel, nowMs]);
  const [now, ...later] = slots;
  const changes = channel.lineups.find((lineup) => lineup.since > nowMs)?.since;
  const timeFmt = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const time = (ms: number) => timeFmt.format(new Date(ms));
  const progress = now ? (nowMs - now.start) / (now.end - now.start) : 0;

  const remove = async () => {
    if (!(await confirmDialog(t('Delete the channel "{name}"?', { name: channel.name })))) return;
    deleteOwnChannel(channel.id);
    close();
  };

  return (
    <main
      data-rail-flush
      data-live-page
      className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto pb-16 ${studio ? "px-[var(--studio-page-x)] pt-[var(--studio-page-top)]" : "px-8 pt-24"}`}
    >
      <button
        type="button"
        data-tv-nav-cell=""
        onClick={close}
        className="studio-anim-fade-up inline-flex w-fit items-center gap-1.5 text-[13px] text-ink-muted transition-colors hover:text-ink"
      >
        <ArrowLeft size={15} aria-hidden className="dir-icon" />
        {t("Live TV")}
      </button>

      <header className="studio-anim-fade-up mt-8 flex flex-wrap items-end gap-8">
        {now && (
          <div className="w-[168px] shrink-0">
            <Poster src={posterOf(now.item)} seed={now.item.i} ratio="portrait" />
          </div>
        )}
        <div className="flex min-w-0 flex-1 basis-[320px] flex-col">
          <h1
            dir="auto"
            className="line-clamp-2 text-[40px] font-bold leading-[1.1] tracking-[-0.02em] text-ink"
          >
            {channel.name}
          </h1>
          {now && (
            <>
              <p dir="auto" className="mt-3 truncate text-[17px] text-ink">
                {now.item.n}
              </p>
              <p className="mt-0.5 text-[13.5px] tabular-nums text-ink-muted">
                {[episodeLabel(now), `${time(now.start)} – ${time(now.end)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <ProgressBar value={progress} className="mt-3 max-w-[320px]" />
            </>
          )}
          <div data-tv-nav-zone="" className="mt-5 flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              data-tv-nav-cell=""
              icon={<Play size={15} fill="currentColor" aria-hidden />}
              loading={busy}
              disabled={!now}
              onClick={() => tune(channel.id)}
            >
              {t("Watch")}
            </Button>
            <Button
              data-tv-nav-cell=""
              disabled={!now || busy}
              onClick={() => tune(channel.id, true)}
            >
              {t("Watch from the start")}
            </Button>
            <Button variant="ghost" data-tv-nav-cell="" onClick={() => setEditing(true)}>
              {t("Edit")}
            </Button>
            <Button variant="ghost" data-tv-nav-cell="" onClick={() => void remove()}>
              {t("Delete")}
            </Button>
          </div>
        </div>
      </header>

      {later.length > 0 && (
        <section className="studio-anim-fade-up mt-12 max-w-[860px]" aria-label={t("Schedule")}>
          <h2 className="text-[length:var(--studio-text-section,20px)] font-semibold text-ink">
            {t("Up next")}
          </h2>
          {changes && (
            <p className="mt-1 text-[13px] text-ink-subtle">
              {t("Your changes start at {time}.", { time: time(changes) })}
            </p>
          )}
          <ol className="mt-3">
            {later.map((slot, at) => {
              const before = at ? later[at - 1] : now;
              const newDay = dayStart(slot.start) !== dayStart(before.start);
              return (
                <Fragment key={slot.start}>
                  {newDay && (
                    <li className="pb-1 pt-6 text-[13px] font-medium text-ink-muted">
                      {dayLabel(slot.start, nowMs, locale, t)}
                    </li>
                  )}
                  <li className="flex items-center gap-4 py-2">
                    <span className="w-[72px] shrink-0 text-[13px] tabular-nums text-ink-subtle">
                      {time(slot.start)}
                    </span>
                    <span className="w-9 shrink-0">
                      <Poster src={posterOf(slot.item)} seed={slot.item.i} ratio="portrait" />
                    </span>
                    <span dir="auto" className="min-w-0 flex-1 truncate text-[14.5px] text-ink">
                      {slot.item.n}
                      {episodeLabel(slot) && (
                        <span className="ms-2 text-[13px] text-ink-subtle">
                          {episodeLabel(slot)}
                        </span>
                      )}
                    </span>
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </section>
      )}
      {editing && <OwnChannelEditor channel={channel} onClose={() => setEditing(false)} />}
    </main>
  );
}
