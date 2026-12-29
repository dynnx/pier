import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackToTop } from "@/components/back-to-top";
import { CatalogRows } from "@/components/catalog/catalog-rows";
import { CatalogCustomizeBar } from "@/components/catalog/customize-bar";
import { ScrollRootContext } from "@/components/row";
import { useKidsAge } from "@/lib/kids-age";
import { hasPageRowChanges, resetPageRows, usePageRows } from "@/lib/page-rows";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { useScrollMemory } from "@/lib/view";
import { KidsContinue } from "./kids/kids-continue";
import { KidsDoodles } from "./kids/kids-doodles";
import { dropUnreleased, dropUnsafeGenres } from "./kids/kids-filter";
import { KidsFranchiseRail } from "./kids/kids-franchise-rail";
import { KidsHero } from "./kids/kids-hero";
import { KidsKeyLine } from "./kids/kids-key-line";
import { KidsPlayZone } from "./kids/play/play-zone";
import { useKidsRows } from "./kids/use-kids-rows";

export function Kids({ active = true }: { active?: boolean }) {
  const { settings } = useSettings();
  const { age } = useKidsAge();
  const kid = useActiveKid();
  const { hero, rows, looked, loadMore } = useKidsRows(settings.tmdbKey, age, active);
  const pageRows = usePageRows("kids");
  const [playOpen, setPlayOpen] = useState(false);
  const scrollRef = useRef<HTMLElement>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);

  useScrollMemory("kids", scrollRef, active);

  useEffect(() => {
    const openPlay = () => setPlayOpen(true);
    window.addEventListener("harbor:kids-play", openPlay);
    return () => {
      window.removeEventListener("harbor:kids-play", openPlay);
    };
  }, []);

  const scrollCb = useCallback((el: HTMLElement | null) => {
    (scrollRef as { current: HTMLElement | null }).current = el;
    setScrollEl(el);
  }, []);

  const restRows = useMemo(() => {
    const seen = new Set<string>();
    for (const m of hero) seen.add(m.id);
    return rows
      .map((r) => {
        const dedupedMetas = dropUnsafeGenres(dropUnreleased(r.metas)).filter((m) => {
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        });
        return { ...r, metas: dedupedMetas };
      })
      .filter((r) => r.metas.length >= 4);
  }, [rows, hero]);

  const playZoneCta = (
    <button
      type="button"
      onClick={() => setPlayOpen(true)}
      className="group relative flex w-full items-center gap-6 overflow-hidden rounded-2xl border-4 border-white/40 px-8 py-6 text-start shadow-[0_24px_60px_-24px_rgba(6,44,71,0.55)] transition-transform duration-200 hover:scale-[1.01] active:scale-[0.99]"
      style={{
        background: "linear-gradient(115deg, #1a7d9e 0%, #10618a 55%, #0a4062 100%)",
      }}
    >
      <span aria-hidden className="kids-sparkles opacity-50" />
      <img
        src="/kids/doodles/lilbluewhale.png"
        alt=""
        draggable={false}
        className="h-20 w-auto shrink-0 transition-transform duration-300 group-hover:scale-110"
        style={{ animation: "curfew-sail 4.5s ease-in-out infinite" }}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-display text-[30px] font-medium leading-tight text-white drop-shadow-[0_2px_10px_rgba(0,20,40,0.45)]">
          Play Zone
        </span>
        <span className="text-[15.5px] font-semibold text-white/80">
          Games, puzzles and amazing ocean facts. Dive in!
        </span>
      </span>
      <img
        src="/kids/doodles/lilpurpocto.png"
        alt=""
        draggable={false}
        className="hidden h-16 w-auto shrink-0 sm:block"
        style={{ animation: "kids-drift 8s ease-in-out infinite" }}
      />
      <span className="flex h-14 shrink-0 items-center rounded-full bg-[#ffd166] px-7 text-[17px] font-bold text-[#4a3200] transition-transform duration-150 group-hover:scale-105">
        Let's play!
      </span>
    </button>
  );

  return (
    <main ref={scrollCb} data-kids="on" className="relative h-full overflow-y-auto bg-canvas">
      <ScrollRootContext.Provider value={scrollEl}>
        <KidsHero featured={hero} />
        <div className="relative z-10 -mt-[14vh] flex w-full flex-col gap-6 px-[var(--page-x,3rem)] pb-32 pt-3">
          <div aria-hidden className="kids-page-glow pointer-events-none absolute inset-0 -z-10" />
          <KidsDoodles />
          <div className="relative">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-10 bottom-0">
              <img
                src="/kids/doodles/lilleaflitter.png"
                alt=""
                draggable={false}
                className="absolute left-[2%] top-6 h-11 w-auto -rotate-12 opacity-90"
              />
              <img
                src="/kids/doodles/lilpurpocto.png"
                alt=""
                draggable={false}
                className="absolute left-[26%] top-9 h-12 w-auto opacity-90"
              />
              <img
                src="/kids/doodles/lilwhitestar.png"
                alt=""
                draggable={false}
                className="absolute left-[46%] top-3 h-6 w-auto opacity-80"
              />
              <img
                src="/kids/doodles/lilorangestar2.png"
                alt=""
                draggable={false}
                className="absolute left-[56%] top-11 h-9 w-auto opacity-90"
              />
              <img
                src="/kids/doodles/lilpurplestar.png"
                alt=""
                draggable={false}
                className="absolute left-[67%] top-4 h-14 w-auto opacity-85"
              />
            </div>
            <CatalogCustomizeBar
              editMode={pageRows.editMode}
              hasChanges={hasPageRowChanges(pageRows.custom)}
              onToggleEdit={() => pageRows.setEditMode((v) => !v)}
              onReset={() => pageRows.persist(resetPageRows())}
              kids
            />
          </div>
          <KidsKeyLine nothing={looked && hero.length === 0 && restRows.length === 0} />
          {kid && <KidsContinue />}
          <CatalogRows
            rows={restRows}
            editMode={pageRows.editMode}
            custom={pageRows.custom}
            onPersist={pageRows.persist}
            scrollPrefix="kids"
            onLoadMore={loadMore}
            kids
            injectAfter={2}
            injectNode={settings.tmdbKey ? <KidsFranchiseRail age={age} /> : undefined}
            injectAfter2={4}
            injectNode2={playZoneCta}
          />
          <img
            src="/kids/octofooter.svg"
            alt=""
            draggable={false}
            className="pointer-events-none absolute bottom-0 end-0 w-[clamp(150px,18vw,280px)] opacity-95"
          />
        </div>
        <BackToTop scrollRef={scrollRef} />
        {playOpen && <KidsPlayZone onClose={() => setPlayOpen(false)} />}
      </ScrollRootContext.Provider>
    </main>
  );
}
