import { useState } from "react";
import { createPortal } from "react-dom";
import { Check, Grid2x2 } from "lucide-react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { gameKey } from "@/lib/sports/hub-cache";
import { labelOf, scoreSize } from "@/lib/sports/match-night";
import type { WatchableGame } from "@/lib/sports/watch-now";
import { isFight } from "@/lib/sports/today-page";
import { shortLeague } from "../today/names";
import { eventWords, Halves, isDuel, nameOf, paintsOf, paintVars, scoresOf, sidesOf } from "./parts";

/** The games on now that the viewer's channels show: tick some and watch them side by side. */
export function MultiviewPicker({
  games,
  most,
  buttonTarget,
  panelTarget,
  onWatch,
}: {
  games: WatchableGame[];
  /** As many as Multiview holds. */
  most: number;
  buttonTarget: HTMLElement | null;
  panelTarget: HTMLElement | null;
  onWatch: (games: WatchableGame[]) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState<ReadonlySet<string>>();
  // Until something is ticked, the first four are.
  const picked = games.filter(({ game }, i) => (left ? left.has(gameKey(game)) : i < Math.min(4, most)));
  const toggle = (key: string) => {
    const next = new Set(picked.map(({ game }) => gameKey(game)));
    if (!next.delete(key) && next.size < most) next.add(key);
    setLeft(next);
  };
  return (
    <>
      {buttonTarget &&
        createPortal(
          <button type="button" className="mn-multi" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Grid2x2 size={16} aria-hidden="true" />
            {t("Multiview")}
          </button>,
          buttonTarget,
        )}
      {open &&
        panelTarget &&
        createPortal(
          <section className="mn-picker" aria-label={t("Multiview")}>
            <ul>
              {games.map(({ game, match }) => {
                const key = gameKey(game);
                const at = picked.findIndex((item) => gameKey(item.game) === key);
                const duel = isDuel(game);
                const scores = scoresOf(game);
                return (
                  <li key={key}>
                    <button
                      type="button"
                      aria-pressed={at >= 0}
                      disabled={at < 0 && picked.length >= most}
                      dir="ltr"
                      aria-label={`${nameOf(game, t)}, ${match.label || match.channel.name}`}
                      style={paintVars(paintsOf(game))}
                      onClick={() => toggle(key)}
                    >
                      <Halves />
                      {duel ? (
                        sidesOf(game, t).map((side, i) => (
                          <span key={i} data-at={i ? "b" : "a"}>
                            {labelOf(side, isFight(game)).text}
                            {!isFight(game) && <b data-size={scoreSize(...scores)}>{scores[i]}</b>}
                          </span>
                        ))
                      ) : (
                        <span data-at="a">{eventWords(game, t, locale).name}</span>
                      )}
                      <i aria-hidden="true">{at >= 0 && <Check size={16} />}</i>
                    </button>
                    <small>
                      {shortLeague(game, t)} · {match.label || match.channel.name}
                    </small>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              className="mn-main"
              disabled={!picked.length}
              onClick={() => onWatch(picked)}
            >
              {picked.length > 1 ? t("Watch {n} at once", { n: picked.length }) : t("Watch")}
            </button>
          </section>,
          panelTarget,
        )}
    </>
  );
}
