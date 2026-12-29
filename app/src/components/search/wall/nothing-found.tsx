import { useMemo, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { didYouMean } from "@/lib/search-wall";
import { useKnownTitles } from "./known-titles";
import { ownTile, type ResultActions } from "./result-tiles";
import { Tile } from "./tile";

export function NothingFound({
  query,
  onPick,
  go,
  onlineSwitch,
}: {
  query: string;
  onPick: (query: string) => void;
  go: ResultActions;
  onlineSwitch: ReactNode;
}) {
  const t = useT();
  const { pool, offline } = useKnownTitles();
  const near = useMemo(
    () => didYouMean(query, pool).map((one) => ownTile(one, t, go)),
    [query, pool, t, go],
  );
  // The first one is wide when it has the picture for it, the others stand beside it.
  const height = 300;
  let x = 0;
  const tiles = near.map((one, i) => {
    const w = i === 0 && one.wide ? 520 : 200;
    const box = { x, y: 0, w, h: height };
    x += w + 14;
    return { one, box };
  });
  return (
    <section className="sw-none">
      <h2>{t("Nothing called “{query}”", { query })}</h2>
      {offline && (
        <p>{t("You're offline. Only titles from your library and this computer show up.")}</p>
      )}
      {near.length > 0 ? (
        <>
          <p>{t("Did you mean one of these?")}</p>
          <div className="sw-mosaic" style={{ height, width: x - 14 }}>
            {tiles.map(({ one, box }, i) => (
              <Tile key={one.key} one={one} box={box} at={i} />
            ))}
          </div>
          <button type="button" className="sw-link" onClick={() => onPick(near[0].name)}>
            {t("Search for {name}", { name: near[0].name })}
          </button>
        </>
      ) : (
        !offline && (
          <p>
            {t(
              'Try a different spelling, a person\'s name, a year like "1972", or a genre like "Horror".',
            )}
          </p>
        )
      )}
      {!offline && onlineSwitch}
    </section>
  );
}
