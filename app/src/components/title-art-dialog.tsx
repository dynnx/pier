import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ImagePlus } from "lucide-react";
import { Dropdown } from "@/components/dropdown";
import {
  Button,
  Dialog,
  EmptyState,
  FilterChips,
  SegmentedPills,
  Skeleton,
} from "@/components/studio";
import { pushBackHandler } from "@/lib/back-intercept";
import { useT, useUiLanguage } from "@/lib/i18n";
import { ownServer } from "@/lib/own-servers/store";
import { isComicTitle, knownMangaSources } from "@/lib/manga/sources";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import {
  chosenArt,
  seasonArtId,
  setTitleArt,
  titleArtBook,
  useTitleArt,
  useTitleArtBook,
  type ArtField,
} from "@/lib/title-art";
import { openTitleArt, useOpenTitleArt } from "@/lib/title-art-picker";
import {
  findTitleArt,
  languagesOf,
  showing,
  type ArtPick,
  type ArtTarget,
} from "@/lib/title-art-sources";
import { PICTURE_TYPES, PictureError, pictureFromFile } from "@/lib/title-picture-import";
import { keepTitlePicture, pictureOf, pictureRef } from "@/lib/title-pictures";

const PAGE = 60;
const FIELD_LABEL: Record<ArtField, string> = {
  poster: "titleArt.poster",
  backdrop: "titleArt.background",
  logo: "titleArt.logo",
};
const GRID: Record<ArtField, string> = {
  poster: "grid-cols-[repeat(auto-fill,minmax(128px,1fr))]",
  backdrop: "grid-cols-[repeat(auto-fill,minmax(232px,1fr))]",
  logo: "grid-cols-[repeat(auto-fill,minmax(200px,1fr))]",
};
const SHAPE: Record<ArtField, string> = {
  poster: "aspect-[2/3]",
  backdrop: "aspect-video",
  logo: "aspect-[2/1] p-5",
};
const TMDB_SMALL: Record<ArtField, string> = { poster: "w342", backdrop: "w780", logo: "w500" };

/** TMDB draws its pictures in any size; a wall of full ones would take minutes. */
const thumbnail = ({ url, field }: ArtPick): string =>
  url
    .replace(/(image\.tmdb\.org\/t\/p\/)[^/]+/, `$1${TMDB_SMALL[field]}`)
    .replace(/-L\.jpg$/, "-M.jpg");

/** The same picture, whatever size it is asked for in. */
const pictureKey = (url: string | null | undefined): string | undefined =>
  url
    ?.replace(/(image\.tmdb\.org\/t\/p\/)[^/]+/, "$1")
    .replace(/(images\.metahub\.space\/\w+\/)[^/]+/, "$1");

/** Comics and files of the person's own are not looked up by name: that finds the wrong one. */
function isQuiet(target: ArtTarget): boolean {
  if (target.kind !== "manga") return false;
  return target.ids.some((id) => {
    const source = id.includes("::") ? id.slice(0, id.indexOf("::")) : "";
    return (
      isComicTitle(id) ||
      !!ownServer(source) ||
      knownMangaSources().some((one) => one.id === source && one.kind === "local")
    );
  });
}

/** One dialog for the whole app. */
export function TitleArtDialog() {
  const target = useOpenTitleArt();
  return target ? <Picker key={target.id} target={target} /> : null;
}

type Search = {
  picks: ArtPick[];
  ids: string[];
  busy: boolean;
  failed: boolean;
  /** The other names of the title, once every source has answered. */
  later: Promise<string[]>;
};
const SEARCHING: Search = {
  picks: [],
  ids: [],
  busy: true,
  failed: false,
  later: Promise.resolve([]),
};

function useSearch(target: ArtTarget, season: number | undefined, attempt: number): Search {
  const { settings } = useSettings();
  const [search, setSearch] = useState(SEARCHING);
  const { tmdbKey, fanartKey, tvdbKey } = settings;
  const child = !!useActiveKid();
  useEffect(() => {
    let left = false;
    const answer = findTitleArt(
      { ...target, season, quiet: isQuiet(target), child },
      { tmdb: tmdbKey, fanart: fanartKey, tvdb: tvdbKey },
      ({ picks }) => {
        if (!left) setSearch((now) => ({ ...now, picks: [...now.picks, ...picks] }));
      },
    ).catch(() => ({ failed: true, ids: [] as string[] }));
    setSearch({ ...SEARCHING, later: answer.then(({ ids }) => ids) });
    void answer.then(({ failed, ids }) => {
      if (!left) setSearch((now) => ({ ...now, ids, failed, busy: false }));
    });
    return () => {
      left = true;
    };
  }, [target, season, attempt, tmdbKey, fanartKey, tvdbKey, child]);
  return search;
}

function Picker({ target }: { target: ArtTarget }) {
  const t = useT();
  const language = useUiLanguage();
  const [field, setField] = useState<ArtField>("poster");
  const [season, setSeason] = useState<number | undefined>(target.season);
  const [filter, setFilter] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const [attempt, setAttempt] = useState(0);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const [trouble, setTrouble] = useState("");
  const [working, setWorking] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const search = useSearch(target, season, attempt);

  // A choice belongs to whoever is here now; when somebody else takes over, this is not theirs.
  useTitleArtBook();
  const [owner] = useState(() => titleArtBook().profile);
  const here = titleArtBook().profile;
  useEffect(() => {
    if (here !== owner) openTitleArt(null);
  }, [here, owner]);

  // Back and Escape are for this window alone; the title under it stays open.
  useEffect(
    () =>
      pushBackHandler(() => {
        openTitleArt(null);
        return true;
      }),
    [],
  );

  const names = useMemo(() => {
    const all = [...new Set([...target.ids, ...search.ids])];
    return season == null ? all : all.map((id) => seasonArtId(id, season));
  }, [target, search.ids, season]);
  // Chosen from a card that knew the title by another name, it is still the choice for this one.
  const main = names.find((id) => chosenArt(id, field)) ?? names[0];
  const value = chosenArt(main, field);
  const own = useTitleArt(main, field);
  const original =
    season == null
      ? target.original?.[field]
      : target.seasons?.find((one) => one.number === season)?.poster;

  const fields: ArtField[] =
    season != null
      ? ["poster"]
      : target.kind === "book" || target.kind === "manga"
        ? ["poster", "backdrop"]
        : ["poster", "backdrop", "logo"];
  const mine = search.picks.filter((pick) => pick.field === field && !broken.has(pick.url));
  const languages = languagesOf(mine, language);
  const bare = mine.some((pick) => pick.lang === null);
  const usable = filter === "all" || (filter === "none" ? bare : languages.includes(filter));
  const list = showing(mine, usable ? filter : "all").filter(
    (pick) => pictureKey(pick.url) !== pictureKey(original),
  );
  const nameOf = useMemo(() => {
    try {
      const names = new Intl.DisplayNames([language], { type: "language" });
      return (code: string) => names.of(code) ?? code.toUpperCase();
    } catch {
      return (code: string) => code.toUpperCase();
    }
  }, [language]);

  const choose = (next: string | null): void => {
    const kept = setTitleArt(names, field, next);
    setTrouble(kept ? "" : t("titleArt.notSaved"));
    if (!kept || !search.busy) return;
    // Quicker than the sources: the names they still find get the same, also after closing.
    void search.later.then((ids) => {
      if (titleArtBook().profile !== owner || chosenArt(names[0], field) !== next) return;
      const more = season == null ? ids : ids.map((id) => seasonArtId(id, season));
      setTitleArt([...names, ...more], field, next);
    });
  };
  const take = async (picked: File | undefined) => {
    if (!picked || working) return;
    setWorking(true);
    setTrouble("");
    try {
      const id = await keepTitlePicture(await pictureFromFile(picked, field));
      if (titleArtBook().profile === owner) choose(pictureRef(id));
    } catch (error) {
      const why = error instanceof PictureError ? error.trouble : "storage";
      setTrouble(t(`titleArt.trouble.${why}`));
    } finally {
      setWorking(false);
    }
  };
  const breaks = (url: string) => setBroken((now) => new Set(now).add(url));
  const label = target.kind === "manga" || target.kind === "book" ? "titleArt.cover" : null;
  const labelOf = (one: ArtField) => t((one === "poster" && label) || FIELD_LABEL[one]);
  const elsewhere = value && !list.some((pick) => pick.url === value) && value !== original;

  return (
    <Dialog
      width={980}
      onClose={() => openTitleArt(null)}
      title={t(label ? "titleArt.changeCover" : "titleArt.change")}
      description={target.title}
      footer={
        <>
          <input
            ref={file}
            type="file"
            accept={PICTURE_TYPES}
            hidden
            data-title-art-file
            onChange={(event) => {
              void take(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button
            icon={<ImagePlus size={16} />}
            loading={working}
            onClick={() => file.current?.click()}
          >
            {t("titleArt.own")}
          </Button>
          <Button variant="ghost" disabled={!value} onClick={() => choose(null)}>
            {t("titleArt.restore")}
          </Button>
          <span role="status" className="min-w-0 flex-1 text-[13px] leading-5 text-danger">
            {trouble}
          </span>
          <Button variant="primary" onClick={() => openTitleArt(null)}>
            {t("titleArt.done")}
          </Button>
        </>
      }
    >
      <div className="sticky top-0 z-10 flex flex-col gap-3 bg-surface pb-4 pt-1">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedPills
            label={t(label ? "titleArt.changeCover" : "titleArt.change")}
            value={field}
            options={fields.map((id) => ({ id, label: labelOf(id) }))}
            onChange={(next) => {
              setField(next);
              setFilter("all");
              setShown(PAGE);
              setTrouble("");
            }}
          />
          {!!target.seasons?.length && (
            <div className="w-52">
              <Dropdown
                size="sm"
                ariaLabel={t("titleArt.season")}
                value={season == null ? "" : String(season)}
                options={[
                  { value: "", label: t("titleArt.wholeShow") },
                  ...target.seasons.map((one) => ({ value: String(one.number), label: one.name })),
                ]}
                onChange={(next) => {
                  setSeason(next === "" ? undefined : Number(next));
                  setField("poster");
                  setFilter("all");
                  setShown(PAGE);
                }}
              />
            </div>
          )}
        </div>
        {(bare || languages.length > 1) && (
          <FilterChips
            label={t("titleArt.language")}
            value={usable ? filter : "all"}
            onChange={(next) => {
              setFilter((next as string | null) ?? "all");
              setShown(PAGE);
            }}
            chips={[
              { id: "all", label: t("titleArt.all") },
              ...(bare ? [{ id: "none", label: t("titleArt.noText") }] : []),
              ...languages.map((code) => ({ id: code, label: nameOf(code) })),
            ]}
          />
        )}
      </div>

      {/* The window keeps its height while filters and kinds change. */}
      <div className="min-h-[46vh]">
        <div
          role="group"
          aria-label={labelOf(field)}
          onKeyDown={moveWithArrows}
          className={`grid gap-4 ${GRID[field]}`}
        >
          {original && !broken.has(original) && (
            <Tile
              field={field}
              src={original}
              caption={t("titleArt.original")}
              chosen={!value}
              onChoose={() => choose(null)}
              onBroken={() => breaks(original)}
            />
          )}
          {elsewhere && own && !broken.has(own) && (
            <Tile
              field={field}
              src={own}
              caption={t(pictureOf(value) ? "titleArt.yours" : "titleArt.chosen")}
              chosen
              onChoose={() => {}}
              onBroken={() => breaks(own)}
            />
          )}
          {list.slice(0, shown).map((pick) => (
            <Tile
              key={pick.url}
              field={field}
              src={thumbnail(pick)}
              caption={
                pick.volume
                  ? t("titleArt.volume", { n: pick.volume })
                  : pick.lang
                    ? nameOf(pick.lang)
                    : pick.lang === null
                      ? t("titleArt.noText")
                      : pick.source
              }
              chosen={pick.url === value}
              onChoose={() => choose(pick.url)}
              onBroken={() => breaks(pick.url)}
            />
          ))}
          {search.busy &&
            Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className={`w-full ${SHAPE[field]}`} />
            ))}
        </div>
        {list.length > shown && (
          <div className="mt-6 flex justify-center">
            <Button onClick={() => setShown((now) => now + PAGE)}>{t("titleArt.more")}</Button>
          </div>
        )}
        {!search.busy && list.length === 0 && (
          <EmptyState
            className="!py-10"
            title={t(search.failed ? "titleArt.unreachable" : "titleArt.nothing")}
            description={t("titleArt.ownInstead")}
            action={
              search.failed && (
                <Button onClick={() => setAttempt((now) => now + 1)}>{t("titleArt.again")}</Button>
              )
            }
          />
        )}
        {!search.busy && search.failed && list.length > 0 && (
          <p className="mt-6 flex items-center gap-3 text-[13px] text-ink-muted">
            {t("titleArt.someMissing")}
            <Button size="sm" variant="ghost" onClick={() => setAttempt((now) => now + 1)}>
              {t("titleArt.again")}
            </Button>
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** The arrows walk over the pictures, so a long wall needs no hundred presses of Tab. */
function moveWithArrows(event: KeyboardEvent<HTMLElement>): void {
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-art-tile]")];
  const at = tiles.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const row = tiles.findIndex((tile) => tile.offsetTop !== tiles[0].offsetTop);
  const columns = row < 0 ? tiles.length : row;
  const aside = document.dir === "rtl" ? -1 : 1;
  const step = {
    ArrowRight: aside,
    ArrowLeft: -aside,
    ArrowDown: columns,
    ArrowUp: -columns,
  }[event.key];
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  tiles[at + step]?.focus();
}

function Tile({
  field,
  src,
  caption,
  chosen,
  onChoose,
  onBroken,
}: {
  field: ArtField;
  src: string;
  caption: string;
  chosen: boolean;
  onChoose: () => void;
  onBroken: () => void;
}) {
  const [ready, setReady] = useState(false);
  return (
    <button
      type="button"
      data-art-tile
      aria-pressed={chosen}
      aria-label={caption}
      onClick={onChoose}
      className="group flex min-w-0 flex-col gap-2 text-start"
    >
      <span
        className={`relative block w-full overflow-hidden rounded-[var(--studio-radius-md)] bg-raised transition-shadow duration-150 group-hover:ring-2 group-hover:ring-ink/35 ${SHAPE[field]} ${chosen ? "!ring-2 !ring-ink" : ""}`}
      >
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => setReady(true)}
          onError={onBroken}
          className={`h-full w-full transition-opacity duration-200 motion-reduce:transition-none ${field === "logo" ? "object-contain" : "object-cover"} ${ready ? "" : "opacity-0"}`}
        />
        {chosen && (
          <span
            aria-hidden
            className="absolute end-2 top-2 grid h-6 w-6 place-items-center rounded-full bg-[var(--studio-primary-bg)] text-[var(--studio-primary-ink)]"
          >
            <Check size={14} strokeWidth={3} />
          </span>
        )}
      </span>
      <span
        className={`truncate text-[12.5px] ${chosen ? "font-medium text-ink" : "text-ink-muted"}`}
      >
        {caption}
      </span>
    </button>
  );
}
