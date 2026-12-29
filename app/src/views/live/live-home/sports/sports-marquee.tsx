import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Settings2, Trophy } from "lucide-react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { liveCount, getLeagueLabel, type LeagueDef, type SportsGame } from "@/lib/sports/espn";
import { gamesToday } from "@/lib/iptv/on-now";
import { useCoveredScores } from "@/lib/sports/hide-scores";
import { GameLine } from "@/views/sports/today/side-list";
import { SportsHoverPreview } from "./sports-hover-preview";
import { SportsCustomizeModal } from "./sports-customize-modal";
import { TennisTournamentsModal } from "../../tennis-tournaments-modal";

const TENNIS_KEYS = ["TENNIS", "TENNIS_WTA"];

function useRail(filled = true) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({ left: el.scrollLeft > 4, right: max > 4 && el.scrollLeft < max - 4 });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, [filled]);
  const nudge = (direction: 1 | -1) =>
    ref.current?.scrollBy({
      left: direction * Math.max(240, ref.current.clientWidth * 0.8),
      behavior: "smooth",
    });
  return { ref, edges, nudge, measure };
}

function RailArrow({
  side,
  onClick,
  label,
}: {
  side: "start" | "end";
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`absolute top-1/2 z-10 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-raised/95 text-ink shadow-[0_6px_18px_-8px_rgba(0,0,0,0.8)] ring-1 ring-edge-soft transition-opacity duration-200 ease-out hover:bg-elevated ${
        side === "start" ? "start-0" : "end-0"
      }`}
    >
      {side === "start" ? (
        <ChevronLeft size={17} className="dir-icon" />
      ) : (
        <ChevronRight size={17} className="dir-icon" />
      )}
    </button>
  );
}

const NOTHING = () => {};

export function SportsMarquee({
  games: all,
  loading,
  nowMs,
  leagues,
  selected,
  selectedLeagues,
  shownLeagues,
  onLeague,
  onLeaguesChange,
  onSelect,
}: {
  games: SportsGame[];
  /** No answer yet, so nothing is said about today. */
  loading: boolean;
  nowMs: number;
  leagues: LeagueDef[];
  selected: string;
  selectedLeagues: string[];
  shownLeagues: string[];
  onLeague: (key: string) => void;
  onLeaguesChange: (keys: string[]) => void;
  onSelect: (g: SportsGame) => void;
}) {
  const t = useT();
  useUiLanguage();
  const chips = useRail();
  const today = useMemo(() => gamesToday(all, nowMs), [all, nowMs]);
  const games = useCoveredScores(today);
  const cards = useRail(games.length > 0);
  const live = liveCount(games);
  const [showCustomize, setShowCustomize] = useState(false);
  const [showTournaments, setShowTournaments] = useState(false);
  const showTennis =
    TENNIS_KEYS.includes(selected) ||
    (selected === "all" && shownLeagues.some((k) => TENNIS_KEYS.includes(k)));

  return (
    <>
      <section className="on-games">
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-3.5">
            <h2>{t("Live & Upcoming")}</h2>
            {live > 0 && (
              <span className="sn-live text-[14px]">{t("{n} live", { n: live })}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {showTennis && (
              <button
                onClick={() => setShowTournaments(true)}
                title={t("Tournaments")}
                className="flex items-center gap-1.5 rounded-full border border-edge-soft/50 bg-elevated px-2.5 py-1 text-[11.5px] font-medium text-ink-muted transition-all hover:border-edge hover:text-ink"
              >
                <Trophy size={13} />
                <span>{t("Tournaments")}</span>
              </button>
            )}
            <button
              onClick={() => setShowCustomize(true)}
              title={t("sports.customize")}
              className="flex items-center gap-1.5 rounded-full border border-edge-soft/50 bg-elevated px-2.5 py-1 text-[11.5px] font-medium text-ink-muted transition-all hover:border-edge hover:bg-elevated hover:text-ink"
            >
              <Settings2 size={13} />
              <span>{t("sports.customize")}</span>
            </button>
          </div>
        </div>
        <div className="relative min-w-0">
          <div
            ref={chips.ref}
            className="flex gap-2 overflow-x-auto overflow-y-hidden pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <LeagueChip
              active={selected === "all"}
              onClick={() => onLeague("all")}
              label={t("All")}
            />
            {leagues
              .filter((l) => shownLeagues.includes(l.key))
              .map((l) => (
                <LeagueChip
                  key={l.key}
                  active={selected === l.key}
                  onClick={() => onLeague(l.key)}
                  label={getLeagueLabel(l)}
                  logo={l.logo}
                />
              ))}
          </div>
          {chips.edges.left && (
            <RailArrow side="start" label={t("Scroll left")} onClick={() => chips.nudge(-1)} />
          )}
          {chips.edges.right && (
            <RailArrow side="end" label={t("Scroll right")} onClick={() => chips.nudge(1)} />
          )}
        </div>
        {games.length > 0 ? (
          <div className="relative min-w-0">
            <div
              ref={cards.ref}
              className="on-games-track"
              style={{ "--rows": games.length > 3 ? 2 : 1 } as React.CSSProperties}
            >
              {games.map((g) => (
                <SportsHoverPreview key={`${g.league}:${g.id}`} game={g} onSelect={() => onSelect(g)}>
                  <GameLine game={g} now={nowMs} onOpen={NOTHING} />
                </SportsHoverPreview>
              ))}
            </div>
            {cards.edges.left && (
              <RailArrow side="start" label={t("Scroll left")} onClick={() => cards.nudge(-1)} />
            )}
            {cards.edges.right && (
              <RailArrow side="end" label={t("Scroll right")} onClick={() => cards.nudge(1)} />
            )}
          </div>
        ) : (
          <p className="sn-quiet on-games-quiet" aria-busy={loading || undefined}>
            {loading ? "" : t("No live or upcoming games right now.")}
          </p>
        )}
      </section>
      {showTournaments && <TennisTournamentsModal onClose={() => setShowTournaments(false)} />}
      {showCustomize &&
        createPortal(
          <SportsCustomizeModal
            selected={selectedLeagues}
            onSave={onLeaguesChange}
            onClose={() => setShowCustomize(false)}
          />,
          document.body,
        )}
    </>
  );
}

function LeagueChip({
  active,
  onClick,
  label,
  logo,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  logo?: string;
}) {
  const [err, setErr] = useState(false);
  return (
    <button
      onClick={onClick}
      className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border ps-1.5 pe-3.5 text-[12.5px] font-medium transition-colors ${
        active
          ? "border-transparent bg-ink text-canvas"
          : "border-edge-soft/60 bg-elevated text-ink-muted hover:border-edge hover:text-ink"
      }`}
    >
      {logo && !err ? (
        <img
          src={logo}
          alt=""
          draggable={false}
          onError={() => setErr(true)}
          className="h-6 w-6 shrink-0 object-contain"
        />
      ) : (
        <span className="w-1.5" />
      )}
      <span className="truncate">{label}</span>
    </button>
  );
}
