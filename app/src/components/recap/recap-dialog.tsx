import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/studio/overlay";
import { aiKey } from "@/lib/ai-models";
import { AiSearchError } from "@/lib/ai-search";
import { pushBackHandler } from "@/lib/back-intercept";
import { useT } from "@/lib/i18n";
import { useActiveKid } from "@/lib/profiles";
import { tellWholeStory } from "@/lib/recap/ai";
import type { Recap, RecapPart } from "@/lib/recap/build";
import { useSettings } from "@/lib/settings";

/** Asked once per show and stop: the answer stays until Pier closes. */
const told = new Map<string, RecapPart[]>();

type Translate = ReturnType<typeof useT>;

export function episodeLabel(
  t: Translate,
  ep: { season: number; episode: number; absolute: number | null },
): string {
  const label = t("S{s} E{e}", { s: ep.season, e: ep.episode });
  return ep.absolute ? `${label} (${ep.absolute})` : label;
}

/** The parts to show, and the whole story on request when this person has an AI key. */
export function useRecapStory(id: string, recap: Recap) {
  const t = useT();
  const { settings } = useSettings();
  const kid = useActiveKid() != null;
  // Another person may have seen other episodes up to the same place.
  const key = `${id}|${recap.whole.map((part) => `${part.season}:${part.episode}`).join()}`;
  const [story, setStory] = useState<RecapPart[] | null>(() => told.get(key) ?? null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ask = useRef<AbortController | null>(null);
  useEffect(() => () => ask.current?.abort(), []);
  const canAsk = !kid && !!aiKey(settings).trim() && recap.whole.length > recap.parts.length;
  const tellAll = async () => {
    const mine = new AbortController();
    ask.current = mine;
    setAsking(true);
    setError(null);
    try {
      const parts = await tellWholeStory(settings, recap.whole, mine.signal);
      told.set(key, parts);
      if (!mine.signal.aborted) setStory(parts);
    } catch (cause) {
      if (mine.signal.aborted) return;
      setError(
        cause instanceof AiSearchError
          ? t(cause.messageKey, cause.values)
          : t("That did not work. Check your internet and try again."),
      );
    } finally {
      if (!mine.signal.aborted) setAsking(false);
    }
  };

  return {
    parts: story ?? recap.parts,
    canAsk,
    asking,
    error,
    whole: story !== null,
    toggle: () => (story ? setStory(null) : void tellAll()),
  };
}

export function RecapDialog({
  id,
  name,
  recap,
  onClose,
  onGoOn,
}: {
  id: string;
  name: string;
  recap: Recap;
  onClose: () => void;
  /** In the player: the button that goes on with the episode. */
  onGoOn?: () => void;
}) {
  const t = useT();
  const { parts, canAsk, asking, error, whole, toggle } = useRecapStory(id, recap);
  // Back and Escape close this window first, not the title or the player behind it.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(
    () =>
      pushBackHandler(() => {
        close.current();
        return true;
      }),
    [],
  );

  return (
    <Dialog
      onClose={onClose}
      width={760}
      title={name}
      description={t("What you have seen, up to {episode}", {
        episode: episodeLabel(t, recap.upTo),
      })}
      footer={
        canAsk || onGoOn ? (
          <>
            {canAsk && (
              <button
                type="button"
                disabled={asking}
                onClick={toggle}
                className="me-auto h-10 rounded-full px-4 text-[14px] font-medium text-ink-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-60"
              >
                {asking
                  ? t("Reading what you have seen")
                  : whole
                    ? t("Only the last episodes")
                    : t("The whole story so far, with AI")}
              </button>
            )}
            {onGoOn && (
              <button
                type="button"
                onClick={onGoOn}
                className="h-10 rounded-full bg-ink px-5 text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
              >
                {t("Keep watching")}
              </button>
            )}
          </>
        ) : undefined
      }
    >
      {error && (
        <p role="status" className="pb-4 text-[14px] leading-6 text-ink-muted">
          {error}
        </p>
      )}
      <ol data-recap="" className="flex flex-col gap-8 pb-3 pt-2">
        {parts.map((part) => (
          <RecapPartRow key={`${part.season}:${part.episode}:${part.absolute}`} part={part} />
        ))}
      </ol>
    </Dialog>
  );
}

function RecapPartRow({ part }: { part: RecapPart }) {
  const t = useT();
  const [broken, setBroken] = useState(false);
  return (
    <li className="flex items-start gap-5">
      {part.still && !broken && (
        <img
          src={part.still}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
          className="mt-1 aspect-video w-[200px] shrink-0 rounded-[var(--studio-radius-lg,12px)] object-cover max-[720px]:hidden"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="text-[13.5px] leading-5 text-ink-muted">
          {episodeLabel(t, part)}
          {part.title && (
            <>
              {" · "}
              <bdi>{part.title}</bdi>
            </>
          )}
        </p>
        <p dir="auto" className="text-[17px] leading-[1.6] text-ink">
          {part.lines.join(" ")}
        </p>
      </div>
    </li>
  );
}
