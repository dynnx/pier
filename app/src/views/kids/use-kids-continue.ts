import { useMemo } from "react";
import { libraryMetaType, type LibraryItem } from "@/lib/stremio";
import { useWithoutOld } from "@/lib/use-kids-rating";
import { useBpCwAdvance } from "@/views/big-picture/use-bp-cw";
import { useMobileCw, useMobileCwReady } from "@/views/mobile/mobile-cw-row";

const POOL = 40;
const SHOWN = 16;

/** What the open child has begun, without the titles known to be too old. Those stay kept. */
export function useKidsContinue(): LibraryItem[] {
  const ready = useMobileCwReady();
  const all = useBpCwAdvance(useMobileCw(POOL, true));
  const begun = useMemo(
    () =>
      all.map((item) => ({
        key: item._id,
        item,
        meta: { id: item._id, type: libraryMetaType(item.type), name: item.name },
      })),
    [all],
  );
  const left = useWithoutOld(begun);
  return useMemo(
    () => (ready && left ? left.slice(0, SHOWN).map((one) => one.item) : []),
    [ready, left],
  );
}
