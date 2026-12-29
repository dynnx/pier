import { useCallback, useEffect, useState } from "react";
import { keptCovers, loadCovers, type LibraryCover } from "@/lib/addons-store/browse-covers";
import type { FreeLibraryKind } from "@/lib/ebook/free-libraries";

/** A library's own covers: the kept ones at once, newer ones when those are old. */
export function useCovers(kind: FreeLibraryKind | null): {
  covers: LibraryCover[];
  state: "ready" | "loading" | "failed";
  retry: () => void;
} {
  const [got, setGot] = useState<{ kind: FreeLibraryKind; covers: LibraryCover[] } | null>(null);
  const [failed, setFailed] = useState<FreeLibraryKind | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!kind) return;
    const kept = keptCovers(kind);
    setGot({ kind, covers: kept.covers });
    setFailed(null);
    if (kept.fresh) return;
    const stop = new AbortController();
    loadCovers(kind, stop.signal).then(
      (covers) => {
        // Covers already on screen stay; the newer ones are for next time.
        if (!stop.signal.aborted && !kept.covers.length) setGot({ kind, covers });
      },
      () => {
        if (!stop.signal.aborted && !kept.covers.length) setFailed(kind);
      },
    );
    return () => stop.abort();
  }, [kind, again]);
  const covers = kind && got?.kind === kind ? got.covers : kind ? keptCovers(kind).covers : [];
  const retry = useCallback(() => setAgain((n) => n + 1), []);
  return {
    covers,
    state: covers.length ? "ready" : failed === kind ? "failed" : "loading",
    retry,
  };
}
