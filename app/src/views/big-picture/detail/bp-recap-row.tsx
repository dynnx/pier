import { useState } from "react";
import { episodeLabel, useRecapStory } from "@/components/recap/recap-dialog";
import { type RecapLineProps, useRecapLine } from "@/components/recap/recap-line";
import { useAuth } from "@/lib/auth";
import { useUiLanguage } from "@/lib/i18n";
import { agoLong, type Recap, type RecapPart } from "@/lib/recap/build";
import { useBpT } from "../bp-i18n";
import { BpsButton, BpsDialog, bpsFocus } from "../studio";

/** Above the episodes, only after a long time away: what this person has seen so far. */
export function BpRecapRow({
  onOpen,
  ...props
}: Omit<RecapLineProps, "authKey"> & { onOpen: (recap: Recap) => void }) {
  const t = useBpT();
  const lang = useUiLanguage();
  const { authKey } = useAuth();
  const offer = useRecapLine({ ...props, authKey });
  if (!offer) return null;
  const { recap, last } = offer;
  return (
    <div data-bp-row data-bp-recap="" style={{ containIntrinsicSize: "auto 60px" }}>
      <div className="flex px-[var(--bp-gutter)]">
        <button
          {...bpsFocus({ onSelect: () => onOpen(recap), restoreKey: "detail:recap" })}
          data-bps="row"
          className="-mx-[clamp(14px,1.2vw,22px)] flex min-h-[clamp(46px,6.4vh,68px)] min-w-0 items-center gap-[clamp(12px,1vw,20px)] rounded-[8px] px-[clamp(14px,1.2vw,22px)] text-start"
        >
          <span className="shrink-0 text-[clamp(16px,2.3vh,25px)] font-semibold text-ink">
            {t("Catch me up")}
          </span>
          <span className="min-w-0 truncate text-[clamp(14.5px,2vh,22px)] text-ink-muted">
            {t("Up to {episode}", { episode: episodeLabel(t, recap.upTo) })}
            {last > 0 && ` · ${agoLong(last, lang)}`}
          </span>
        </button>
      </div>
    </div>
  );
}

/** On the page itself, not in its row: the page scrolls. */
export function BpRecapDialog({
  id,
  name,
  recap,
  onClose,
}: {
  id: string;
  name: string;
  recap: Recap;
  onClose: () => void;
}) {
  const t = useBpT();
  const { parts, canAsk, asking, error, whole, toggle } = useRecapStory(id, recap);
  return (
    <BpsDialog
      title={name}
      description={
        error ?? t("What you have seen, up to {episode}", { episode: episodeLabel(t, recap.upTo) })
      }
      onClose={onClose}
      width="1240px"
      actions={
        <>
          <BpsButton onSelect={onClose}>{t("Close")}</BpsButton>
          {canAsk && (
            <BpsButton onSelect={toggle} disabled={asking}>
              {asking
                ? t("Reading what you have seen")
                : whole
                  ? t("Only the last episodes")
                  : t("The whole story so far, with AI")}
            </BpsButton>
          )}
        </>
      }
    >
      <div role="list" className="flex flex-col gap-[clamp(6px,1vh,12px)]">
        {parts.map((part) => (
          <BpRecapPart key={`${part.season}:${part.episode}:${part.absolute}`} part={part} />
        ))}
      </div>
    </BpsDialog>
  );
}

// Every part can be focused: the remote scrolls the list only by moving the focus through it.
function BpRecapPart({ part }: { part: RecapPart }) {
  const t = useBpT();
  const [broken, setBroken] = useState(false);
  return (
    <div
      role="listitem"
      tabIndex={-1}
      data-bp-focusable
      data-bps="row"
      className="flex shrink-0 items-start gap-[clamp(16px,1.6vw,30px)] rounded-[8px] px-[clamp(14px,1.2vw,22px)] py-[clamp(10px,1.5vh,18px)] outline-none"
    >
      {part.still && !broken && (
        <img
          src={part.still}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
          className="aspect-video w-[clamp(150px,15vw,280px)] shrink-0 rounded-[8px] object-cover"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-[4px]">
        <p className="text-[clamp(14px,1.9vh,20px)] text-ink-muted">
          {episodeLabel(t, part)}
          {part.title && (
            <>
              {" · "}
              <bdi>{part.title}</bdi>
            </>
          )}
        </p>
        <p dir="auto" className="text-[clamp(16px,2.25vh,25px)] leading-[1.5] text-ink">
          {part.lines.join(" ")}
        </p>
      </div>
    </div>
  );
}
