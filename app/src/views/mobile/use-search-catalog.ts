import { useRef, useState } from "react";
import type { Meta } from "@/lib/cinemeta";

export type SearchCatalog = { title: string; metas: Meta[] | null; empty?: string };

/** The list open on the phone's search page. A slow answer for a list that was left is dropped. */
export function useSearchCatalog() {
  const [catalog, setCatalog] = useState<SearchCatalog | null>(null);
  const turn = useRef(0);

  const openList = async (title: string, fetcher: () => Promise<Meta[]>, empty?: string) => {
    const mine = ++turn.current;
    setCatalog({ title, metas: null, empty });
    const metas = await fetcher().catch(() => []);
    if (mine === turn.current) setCatalog({ title, metas, empty });
  };
  const closeCatalog = () => {
    turn.current++;
    setCatalog(null);
  };
  return { catalog, openList, closeCatalog };
}
