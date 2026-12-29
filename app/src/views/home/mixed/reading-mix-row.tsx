import { useIsStudio } from "@/chrome/studio/use-studio";
import { PickCard } from "@/components/pick-card";
import { Poster } from "@/components/poster";
import { Row, usePosterRow } from "@/components/row";
import type { Meta } from "@/lib/cinemeta";
import { inTurns, type NextRead } from "@/lib/home-finished";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { useMangaContext } from "@/lib/use-manga-context";
import { useView } from "@/lib/view";
import type { MixRowProps } from "./catalog-mix-row";
import { NoNames, useMixSizes } from "./home-look";
import { LogoCard, MIX_FOCUS, MIX_RADIUS } from "./wide-card";

/** Titles to watch with manga and books between them, all in one shape. */
export function ReadingMixRow({
  metas,
  reads,
  readFirst,
  wide,
  row,
}: {
  metas: Meta[];
  reads: NextRead[];
  readFirst: boolean;
  wide: boolean;
  row: MixRowProps;
}) {
  const studio = useIsStudio();
  const sizes = useMixSizes();
  const posters = usePosterRow(studio ? sizes.poster : undefined);
  const lying = studio && wide;
  const shape = lying ? { min: sizes.wide, shape: "landscape" as const } : posters;
  const cards = (
    <Row {...shape} {...row}>
      {inTurns(metas, reads, readFirst).map((one) => {
        if ("kind" in one)
          return (
            <ReadCard
              key={`${one.kind}:${one.id}`}
              read={one}
              landscape={shape.shape === "landscape"}
            />
          );
        return lying ? <LogoCard key={one.id} meta={one} /> : <PickCard key={one.id} meta={one} />;
      })}
    </Row>
  );
  return studio ? <NoNames>{cards}</NoNames> : cards;
}

/** The cover of a manga or a book, which opens its own page. */
function ReadCard({ read, landscape }: { read: NextRead; landscape: boolean }) {
  const t = useT();
  const { openManga, openEBook } = useView();
  const { settings } = useSettings();
  const book = read.kind === "book";
  const open = () => (book ? openEBook(read.id) : openManga(read.id));
  const context = useMangaContext(
    { id: read.id, title: read.name, cover: read.cover },
    { open, disabled: book },
  );
  const kind = t(book ? "Book" : "Manga");
  return (
    <button
      ref={context.ref}
      type="button"
      onClick={open}
      aria-label={`${read.name}, ${kind}`}
      className={`group flex w-full min-w-0 flex-col gap-2 text-start ${MIX_RADIUS} ${MIX_FOCUS}`}
    >
      <Poster
        src={read.cover}
        seed={read.id}
        ratio={landscape ? "landscape" : "portrait"}
        className={`w-full ${MIX_RADIUS}`}
        lazy
      >
        <span className="mix-shade pointer-events-none absolute inset-x-0 bottom-0 h-1/3" />
        <span className="absolute bottom-2 start-2.5 text-[12px] font-medium leading-4 text-white">
          {kind}
        </span>
      </Poster>
      {!settings.hidePosterTitles && (
        <span
          className="line-clamp-2 min-h-9 font-medium leading-snug text-ink"
          style={{ fontSize: `${13 * settings.cardTitleScale}px` }}
        >
          {read.name}
        </span>
      )}
    </button>
  );
}
