import { Fragment, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { SportsReminderLoop } from "@/components/sports-reminder-loop";
import { useActiveKid } from "@/lib/profiles";
import { setSportsBanner, type AlertPart, type SportsAlert } from "@/lib/sports/alert-sink";
import { useSportsEnabled } from "@/lib/sports/enabled";
import { useTvMessagePlace } from "@/lib/tv-message-place";
import { useBpStudio } from "../studio";

const SHOWN_MS = 8_000;
const MOST = 4;

/**
 * Games and channels someone follows, told over whatever is on, the player included. It is drawn
 * only: the remote never lands on it. Google TV app only (bp-tv-app.tsx).
 */
export function BpSportsAlerts() {
  const enabled = useSportsEnabled();
  const kid = useActiveKid() !== null;
  return enabled && !kid ? <Alerts /> : null;
}

/** Names this short are never cut: the longer one gives way. */
const SHORT_NAME = 10;

/** One line in which only long names give way, so the score and the minute can always be read. */
export function Parts({ parts }: { parts: AlertPart[] }) {
  return parts.map(({ name, rest }, i) => (
    <Fragment key={i}>
      {i > 0 && <span className="shrink-0"> · </span>}
      {name && (
        <span dir="auto" className={name.length > SHORT_NAME ? "min-w-0 truncate" : "shrink-0"}>
          {name}
        </span>
      )}
      {rest && (
        <span className="shrink-0">
          {name && " "}
          <bdi>{rest}</bdi>
        </span>
      )}
    </Fragment>
  ));
}

function Alerts() {
  const studio = useBpStudio();
  const [queue, setQueue] = useState<SportsAlert[]>([]);
  const shown = queue[0];
  const { top } = useTvMessagePlace(shown !== undefined);

  useEffect(() => {
    setSportsBanner((alert) => setQueue((all) => [...all, alert].slice(0, MOST)));
    return () => setSportsBanner(null);
  }, []);

  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setQueue((all) => all.slice(1)), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);

  return (
    <>
      <SportsReminderLoop scores />
      {shown &&
        createPortal(
          <div
            role="status"
            data-bp-sports-alert
            style={top === null ? undefined : { top }}
            className={`pointer-events-none fixed end-[4vw] top-[5vh] z-[1450] flex w-[clamp(280px,25vw,480px)] flex-col gap-[clamp(6px,1vh,14px)] bg-elevated px-[clamp(16px,1.5vw,28px)] py-[clamp(12px,1.8vh,24px)] text-ink ${
              studio
                ? "rounded-[16px]"
                : "rounded-[clamp(14px,1.6vh,22px)] shadow-[0_24px_70px_-20px_rgba(0,0,0,0.9)]"
            }`}
          >
            {shown.sides ? (
              shown.sides.map((side, i) => (
                <span
                  key={i}
                  className="flex items-center gap-[clamp(10px,0.9vw,16px)] text-[clamp(16px,2.2vh,26px)] font-semibold leading-tight"
                >
                  {side.logo && (
                    <img
                      src={side.logo}
                      alt=""
                      className="h-[1.4em] w-[1.4em] shrink-0 object-contain"
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate">{side.name}</span>
                  <span className={`tabular-nums ${side.changed ? "text-accent" : ""}`}>
                    {side.score}
                  </span>
                </span>
              ))
            ) : (
              <span className="text-[clamp(16px,2.2vh,26px)] font-semibold leading-tight">
                {shown.title}
              </span>
            )}
            <span
              className={`text-[clamp(13px,1.7vh,20px)] font-medium text-ink-muted ${
                shown.parts ? "flex whitespace-pre" : "truncate"
              }`}
            >
              {shown.parts ? <Parts parts={shown.parts} /> : shown.body}
            </span>
          </div>,
          document.body,
        )}
    </>
  );
}
