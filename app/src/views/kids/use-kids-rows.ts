import { useCallback, useEffect, useRef, useState } from "react";
import { topMovies, type Meta } from "@/lib/cinemeta";
import { kidsCap } from "@/lib/kids-age";
import { listPager } from "@/lib/list-pager";
import { recentlyPlayed } from "@/lib/playback-history";
import { useRetryEmpty } from "../discover/use-retry-empty";
import { dropUnreleased, dropUnsafeCinemetaKids, dropUnsafeGenres } from "./kids-filter";
import { buildKidsHero, kidsSpecs } from "./kids-specs";

const MAX_PER_ROW = 120;

export type KidsRow = {
  key: string;
  title: string;
  metas: Meta[];
  page: number;
  hasMore: boolean;
  fetcher?: (page: number) => Promise<Meta[]>;
};

const NONE: Meta[] = [];
const NO_ROWS: KidsRow[] = [];

export function useKidsRows(tmdbKey: string, age: number, active: boolean) {
  const want = `${tmdbKey}|${age}`;
  // Each with the age it was asked for: what an older child may see is never shown to a younger one.
  const [heroFor, setHero] = useState({ want, metas: NONE });
  const [rowsFor, setRowsFor] = useState({ want, rows: NO_ROWS });
  const hero = heroFor.want === want ? heroFor.metas : NONE;
  const rows = rowsFor.want === want ? rowsFor.rows : NO_ROWS;
  const [missing, setMissing] = useState(false);
  const [looked, setLooked] = useState("");
  const [attempt, setAttempt] = useState(0);
  const rowsRef = useRef<KidsRow[]>([]);
  const loadingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    let cancelled = false;
    let failed = false;
    const noAnswer = () => {
      failed = true;
      return [] as Meta[];
    };
    // The same page asked again: what is there stays, only what is missing is added.
    const showHero = (metas: Meta[]) =>
      setHero((had) => (had.want === want && had.metas.length > 0 ? had : { want, metas }));
    const showRows = (next: KidsRow[]) =>
      setRowsFor((had) => ({
        want,
        rows: next
          .map((row) => (had.want === want && had.rows.find((old) => old.key === row.key)) || row)
          .filter((row) => row.metas.length > 0),
      }));
    (async () => {
      if (tmdbKey) {
        const cap = kidsCap(age);
        const heroPool = await buildKidsHero(tmdbKey, recentlyPlayed(), cap).catch(noAnswer);
        if (cancelled) return;
        showHero(dropUnsafeGenres(dropUnreleased(heroPool)));
        const specs = kidsSpecs(tmdbKey, cap);
        const firstPages = await Promise.all(specs.map((s) => s.fetcher(1).catch(noAnswer)));
        if (cancelled) return;
        showRows(
          specs.map((spec, i) => ({
            key: spec.key,
            title: spec.title,
            metas: firstPages[i],
            page: 1,
            hasMore: firstPages[i].length >= 14,
            fetcher: spec.fetcher,
          })),
        );
      } else {
        const [animation, family] = await Promise.all(
          ["Animation", "Family"].map((genre) =>
            topMovies(genre)
              .then((metas) => (metas.length > 0 ? metas : noAnswer()))
              .then(dropUnreleased)
              .then(dropUnsafeCinemetaKids)
              .catch(noAnswer),
          ),
        );
        if (cancelled) return;
        showHero(animation.filter((m) => m.background).slice(0, 5));
        showRows(
          [
            { key: "cinemeta-animation", title: "Animated Movies", metas: animation },
            { key: "cinemeta-family", title: "Family Movies", metas: family },
          ].map((row) => ({
            ...row,
            page: 1,
            hasMore: false,
            fetcher: listPager(row.metas),
          })),
        );
      }
      setMissing(failed);
      setLooked(want);
    })().catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [tmdbKey, age, want, attempt]);

  useRetryEmpty(active, missing, () => {
    if (missing) setAttempt((n) => n + 1);
  });

  const loadMore = useCallback((rowKey: string) => {
    if (loadingRef.current.has(rowKey)) return;
    const row = rowsRef.current.find((r) => r.key === rowKey);
    if (!row || !row.fetcher || !row.hasMore || row.metas.length >= MAX_PER_ROW) return;
    loadingRef.current.add(rowKey);
    const next = row.page + 1;
    row
      .fetcher(next)
      .then((more) => {
        setRowsFor((had) => ({
          ...had,
          rows: had.rows.map((r) => {
            // The age changed meanwhile: this page belongs to the list of before.
            if (r.key !== rowKey || r.fetcher !== row.fetcher) return r;
            const ids = new Set(r.metas.map((m) => m.id));
            const fresh = more.filter((m) => !ids.has(m.id));
            const combined = [...r.metas, ...fresh];
            const reachedCap = combined.length >= MAX_PER_ROW;
            return {
              ...r,
              metas: reachedCap ? combined.slice(0, MAX_PER_ROW) : combined,
              page: next,
              hasMore: !reachedCap && more.length > 0,
            };
          }),
        }));
      })
      .catch(() => {})
      .finally(() => {
        loadingRef.current.delete(rowKey);
      });
  }, []);

  return { hero, rows, looked: looked === want, loadMore };
}
