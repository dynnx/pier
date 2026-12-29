import { useMemo } from "react";
import { useT } from "@/lib/i18n";
import type { Meta } from "@/lib/cinemeta";
import { useSettings } from "@/lib/settings";
import { isAdultPlayback } from "@/lib/streams/for-adults";
import { learningLanguage, useSublingLanguages } from "@/lib/subling/languages";
import { FEW_MARKED, aboutPercent, levelWord, type TitleLevel } from "@/lib/subling/levels";
import { canGoBack } from "@/lib/subling/met";
import { useLevelChecks, useLevelMap } from "@/lib/subling/use-levels";
import { languageName } from "@/lib/subtitles/language";
import { Button } from "@/components/studio";

/** Where the number comes from. */
export function useSureness() {
  const t = useT();
  return ({ title, episodes }: TitleLevel) =>
    title.type === "movie"
      ? t("Counted in its subtitles")
      : episodes === 1
        ? t("Counted in one episode")
        : t("Counted in {count} episodes", { count: episodes });
}

/** On a title's page: how many of its words somebody knows, or a press to find out. */
export function KnownWords({ meta, imdbId }: { meta: Meta; imdbId?: string | null }) {
  useSublingLanguages();
  const lang = learningLanguage(useSettings().settings);
  const place = { kind: "video" as const, title: meta };
  if (!lang || (meta.type !== "movie" && meta.type !== "series") || !canGoBack(place)) return null;
  if (isAdultPlayback({ meta })) return null;
  return <Known key={`${lang} ${meta.id}`} meta={meta} imdbId={imdbId} lang={lang} />;
}

function Known({ meta, imdbId, lang }: { meta: Meta; imdbId?: string | null; lang: string }) {
  const t = useT();
  const ids = useMemo(() => [...new Set([meta.id, imdbId ?? meta.id])], [meta.id, imdbId]);
  const { map, failed } = useLevelMap(lang, ids);
  const { stateOf, check } = useLevelChecks(lang);
  const sureness = useSureness();
  if (!map && !failed) return null;
  const level = map?.levels.sort((a, b) => b.episodes - a.episodes)[0];
  const state = stateOf(meta.id);
  const language = t(languageName(lang));
  const look = () => void check({ ...meta, type: meta.type });
  return (
    <div className="flex flex-col items-start gap-1.5" aria-live="polite">
      {level ? (
        <>
          <p className="text-[16px] text-ink">
            {t("You know about {percent}% of the words", { percent: aboutPercent(level.known) })}
            <span className="text-ink-muted"> · {t(levelWord(level.known))}</span>
          </p>
          <p className="text-[13.5px] text-ink-muted">
            {language} · {sureness(level)}
            {map!.marked < FEW_MARKED && ` · ${t("rough, few words are marked as known yet")}`}
          </p>
        </>
      ) : state === "checking" ? (
        <p className="text-[14px] text-ink-muted">{t("Reading the subtitles…")}</p>
      ) : state === "none" ? (
        <p className="text-[14px] text-ink-muted">
          {t("No {language} subtitles found to count.", { language })}
        </p>
      ) : (
        <>
          {state === "failed" && (
            <p className="text-[14px] text-ink-muted">{t("The subtitles could not be read.")}</p>
          )}
          <Button size="sm" variant="secondary" onClick={look}>
            {state === "failed"
              ? t("Try again")
              : t("How much {language} can I follow here?", { language })}
          </Button>
        </>
      )}
    </div>
  );
}
