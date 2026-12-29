import { useEffect, type ReactNode } from "react";
import { ListVideo, RotateCcw } from "lucide-react";
import { describeSourceError, sourceSaid } from "@/views/player/source-error-text";
import { HOME_QUESTION, homeWait } from "@/views/player/home-question-card";
import type { HomeQuestion, SourceError } from "@/views/player/hooks/use-auto-retry";
import { pushBpBack } from "../bp-back";
import { useBpT } from "../bp-i18n";
import { useBpStudio } from "../studio";
import { blockSpaceActivate } from "./bp-up-next";
import { S_CARD, S_PILL_MAIN, S_PILL_QUIET, S_SCRIM, S_TEXT, S_TITLE } from "./bp-player-studio";

export type BpSourceErrorProps = {
  error: SourceError;
  /** What the player itself said, when it knows better than the status. */
  reason: string | null;
  /** Nothing else to pick from, so the first button goes back instead. */
  onlySource: boolean;
  /** A child is told to ask, without the reason. */
  child?: boolean;
  onChoose: () => void;
  onRetry: () => void;
};

/** home-question-card.tsx for a remote. Back is a no, and so is a stray press of OK. */
export function BpHomeQuestion({ address, leftSec, onYes, onNo }: HomeQuestion) {
  const t = useBpT();
  return (
    <FailedCard
      title={t(HOME_QUESTION, { address })}
      detail={leftSec == null ? null : homeWait(t, leftSec)}
      note={null}
      first={{ label: t("Yes, play it"), run: onYes }}
      second={{ label: t("No"), run: onNo }}
      onBack={onNo}
      ringOn={1}
      main={null}
    />
  );
}

type Way = { label: string; icon?: ReactNode; run: () => void };

/** The player's source-error-card.tsx for a remote. The shell opens it as a panel it cannot leave. */
export function BpSourceError({
  error,
  reason,
  onlySource,
  child = false,
  onChoose,
  onRetry,
}: BpSourceErrorProps) {
  const t = useBpT();
  const info = describeSourceError(error, reason, child);
  const said = reason || child ? null : sourceSaid(error, t);
  return (
    <FailedCard
      title={t(info.title)}
      detail={info.detail && t(info.detail)}
      note={said && `${said.label}: ${said.text}`}
      first={{
        label: onlySource ? t("Back") : t("Choose another source"),
        icon: !onlySource && <ListVideo size={22} strokeWidth={2.2} />,
        run: onChoose,
      }}
      second={{ label: child ? t("Try again") : t("Retry"), icon: <Again />, run: onRetry }}
      onBack={onChoose}
    />
  );
}

/** The player's live-channel-error.tsx for a remote. */
export function BpLiveError({
  channel,
  onRetry,
  onBack,
}: {
  channel: string;
  onRetry: () => void;
  onBack: () => void;
}) {
  const t = useBpT();
  return (
    <FailedCard
      title={t("This channel isn't responding")}
      detail={t(
        "It looks offline right now. Free playlists often include channels that have gone dark, so another one is usually a click away.",
      )}
      note={channel}
      first={{ label: t("Try again"), icon: <Again />, run: onRetry }}
      second={{ label: t("Back"), run: onBack }}
      onBack={onBack}
    />
  );
}

const Again = () => <RotateCcw size={22} strokeWidth={2.2} />;

function FailedCard({
  title,
  detail,
  note,
  first,
  second,
  onBack,
  ringOn = 0,
  main = 0,
}: {
  title: string;
  detail: string | null;
  note: string | null;
  first: Way;
  second: Way;
  onBack: () => void;
  /** Which of the two the ring starts on. */
  ringOn?: 0 | 1;
  /** Which of the two is white without the ring as well. */
  main?: 0 | null;
}) {
  const studio = useBpStudio();

  // The shell takes no other way out of this panel.
  useEffect(
    () =>
      pushBpBack(() => {
        onBack();
        return true;
      }),
    [onBack],
  );

  return (
    <div
      role="alertdialog"
      aria-label={title}
      data-bp-dialog
      data-bp-studio={studio ? "" : undefined}
      className={S_SCRIM}
    >
      <div
        className={`${S_CARD} w-[min(84vw,640px)] gap-[clamp(16px,2.6vh,32px)] p-[clamp(22px,3.4vh,42px)]`}
      >
        <div className="flex flex-col gap-[clamp(6px,1vh,12px)]">
          <h2 className={S_TITLE}>{title}</h2>
          {detail && <p className={S_TEXT}>{detail}</p>}
          {note && <p className={`${S_TEXT} break-words text-ink-subtle`}>{note}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-[clamp(10px,1vw,20px)]">
          {[first, second].map((way, i) => (
            <button
              key={i}
              type="button"
              data-bp-focusable
              data-bp-chip
              data-bp-autofocus={i === ringOn ? "true" : undefined}
              onKeyDown={blockSpaceActivate}
              onClick={way.run}
              className={i === main ? S_PILL_MAIN : S_PILL_QUIET}
            >
              {way.icon}
              {way.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
