import { useId, useState } from "react";
import { ArrowUpRight, Check, Plus } from "lucide-react";
import type { GameSources } from "@/hooks/use-game-sources";
import { useChildOpen } from "@/lib/child-open";
import {
  RECOMMENDED_PAGES,
  RECOMMENDED_SOURCES,
  recommendedManifest,
} from "@/lib/games/recommended-sources";
import { SOURCE_MAX_SUBSCRIPTIONS } from "@/lib/games/sources";
import { useT } from "@/lib/i18n";
import { openUrl } from "@/lib/window";

export function GameSourceRecommended({ sources }: { sources: GameSources }) {
  const t = useT(),
    title = useId(),
    child = useChildOpen(),
    [adding, setAdding] = useState("");
  // Games are for grown-ups' profiles; should a child still get here, nothing is offered.
  if (child) return null;
  const add = async (url: string) => {
    const manifest = recommendedManifest(url);
    if (adding || !manifest) return;
    setAdding(url);
    try {
      await sources.add(url, manifest);
    } finally {
      setAdding("");
    }
  };
  return (
    <section className="games-source-recommended" aria-labelledby={title}>
      <h3 id={title}>{t("games.sources.recommended")}</h3>
      <p>{t("games.sources.recommended.note")}</p>
      <ul>
        {RECOMMENDED_SOURCES.map((list) => {
          const added = sources.sources.some((source) => source.url === list.url);
          const off = added || !!adding || sources.sources.length >= SOURCE_MAX_SUBSCRIPTIONS;
          return (
            <li key={list.id} data-recommended={list.id}>
              <div>
                <strong>{list.name}</strong>
                <span>{t(list.note)}</span>
                <small>
                  {t("games.sources.recommended.count", { count: list.games.length })} ·{" "}
                  {list.games.join(", ")}
                </small>
              </div>
              {/* aria-disabled, so the button that was just pressed keeps the focus. */}
              <button
                type="button"
                className="games-button"
                aria-disabled={off}
                aria-label={t(
                  added ? "games.sources.recommended.addedName" : "games.sources.recommended.addName",
                  { name: list.name },
                )}
                onClick={() => {
                  if (!off) void add(list.url);
                }}
              >
                {added ? <Check size={16} /> : <Plus size={16} />}
                {t(added ? "games.sources.recommended.added" : "games.sources.recommended.add")}
              </button>
            </li>
          );
        })}
        {RECOMMENDED_PAGES.map((page) => (
          <li key={page.url}>
            <div>
              <strong>{page.name}</strong>
              <span>{t("games.sources.recommended.page")}</span>
            </div>
            <button
              type="button"
              className="games-button"
              aria-label={t("games.sources.recommended.openName", { name: page.name })}
              onClick={() => void openUrl(page.url)}
            >
              {t("games.sources.recommended.open")}
              <ArrowUpRight size={15} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
