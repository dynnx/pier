import { useEffect, useMemo } from "react";
import { pushBigPicture } from "@/lib/big-picture";
import type { NextRead } from "@/lib/home-finished";
import type { MangaListing } from "@/lib/manga/directory";
import { linkOf } from "@/lib/manga/reading-links";
import { publishBpMeta } from "./bp-focus-meta";
import { useBpT } from "./bp-i18n";
import { BpMangaCard } from "./manga/bp-manga-card";
import { publishBpBand, publishBpBandArt, type BpBandId } from "./use-bp-sections";

const open = (listing: MangaListing) => pushBigPicture({ kind: "manga-title", listing });

/** A manga among the films of a Home row. While it has the ring, the top of the page names it. */
export function BpReadCard({ read, row }: { read: NextRead; row: string }) {
  const t = useBpT();
  const listing = useMemo(
    () => linkOf({ id: read.id, title: read.name, cover: read.cover }),
    [read],
  );
  useEffect(() => () => publishBpBandArt("reading", null), []);
  if (!listing) return null;
  return (
    <div
      className="contents"
      onFocusCapture={() => {
        // The film before it is let go, or the quick panel would go on offering its actions.
        publishBpMeta(null);
        publishBpBandArt("reading", {
          key: listing.key,
          eyebrow: t("Manga"),
          src: listing.cover,
          title: listing.title,
          line: "",
        });
        // The rail names the row's own band on the same event, a moment later.
        queueMicrotask(() => publishBpBand("reading"));
      }}
      onBlurCapture={(event) => {
        const band = event.currentTarget.closest<HTMLElement>("[data-bp-band]")?.dataset.bpBand;
        publishBpBand((band as BpBandId | undefined) ?? null);
      }}
    >
      <BpMangaCard listing={listing} row={row} caption={t("Manga")} onOpen={open} />
    </div>
  );
}
