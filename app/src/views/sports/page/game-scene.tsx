import { useState, type CSSProperties } from "react";
import type { SportsGame } from "@/lib/sports/espn-types";
import { circuitBox, f1Circuit } from "@/lib/sports/f1-circuit";
import { hubLeague } from "@/lib/sports/hub-data";
import { rinkArt } from "@/lib/sports/rink-art";
import { snowArt } from "@/lib/sports/snow-art";
import type { TeamPaint } from "@/lib/sports/team-colors";
import { SportsHeroScenery } from "../sports-hero-scenery";

/** The picture for an event: its own, the drawn rink, or a photo of the sport. */
export function GameScene({ game, priority = false }: { game: SportsGame; priority?: boolean }) {
  const [broken, setBroken] = useState<string[]>([]);
  const rink = rinkArt(game);
  const photo = [game.artwork, game.poster, snowArt(game)].find(
    (url): url is string => !!url && !broken.includes(url),
  );
  if (rink && !broken.includes(rink.src))
    return (
      <span
        className="spg-scene"
        aria-hidden="true"
        data-flip={rink.flip || undefined}
        style={
          { "--spg-boards": rink.boards, "--spg-mask": `url("${rink.mask}")` } as CSSProperties
        }
      >
        <img
          src={rink.src}
          alt=""
          draggable={false}
          decoding="async"
          loading={priority ? "eager" : "lazy"}
          onError={() => setBroken((prior) => [...prior, rink.src])}
        />
        <i />
      </span>
    );
  return (
    <span className="spg-scene" aria-hidden="true">
      {photo ? (
        <img
          key={photo}
          src={photo}
          alt=""
          draggable={false}
          decoding="async"
          loading={priority ? "eager" : "lazy"}
          onError={() => setBroken((prior) => [...prior, photo])}
        />
      ) : (
        <SportsHeroScenery
          league={game.league}
          sport={hubLeague(game.league)?.group}
          priority={priority}
        />
      )}
    </span>
  );
}

/** A photo of the sport printed in both teams' colors. */
export function DuelScene({
  game,
  away,
  home,
  priority = false,
}: {
  game: SportsGame;
  away: string;
  home: string;
  priority?: boolean;
}) {
  return (
    <span className="spg-scene spg-duel-scene" aria-hidden="true">
      <SportsHeroScenery
        league={game.league}
        sport={hubLeague(game.league)?.group}
        priority={priority}
      />
      <span className="spg-halves" style={{ background: away }}>
        <i style={{ background: home }} />
      </span>
    </span>
  );
}

export function CircuitOutline({ game }: { game: SportsGame }) {
  const track = f1Circuit(game);
  if (!track) return null;
  return (
    <svg className="spg-circuit" viewBox={circuitBox(track.path)} aria-hidden="true">
      <path d={track.path} />
    </svg>
  );
}

export const paintStyle = (paint: TeamPaint): CSSProperties =>
  ({ "--c": paint.color, "--i": paint.ink }) as CSSProperties;
