import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button, Dialog, SearchField, SegmentedPills, Select, Toggle } from "@/components/studio";
import { emitListToast } from "@/components/lists/list-toast";
import { Poster } from "@/components/poster";
import { cinemetaEnabled, topMovies, topSeries } from "@/lib/cinemeta";
import { knownTime } from "@/lib/cloud/clock";
import { sharedLists } from "@/lib/custom-lists";
import { MOVIE_GENRES } from "@/lib/feed/tags";
import { useT } from "@/lib/i18n";
import { useKidLimit } from "@/lib/kids-age";
import { useMediaFavorites } from "@/lib/media-favorites";
import type { Title } from "@/lib/own-channels/build";
import { channelOf, draftOf, withMore, type Draft } from "@/lib/own-channels/draft";
import { posterOf } from "@/lib/own-channels/guide";
import { forAge, lookUpWith, sourceTitles } from "@/lib/own-channels/look-up";
import {
  MAX_CHANNELS,
  MAX_TITLES,
  type OwnChannel,
  type OwnOrder,
  type OwnSource,
} from "@/lib/own-channels/schedule";
import { newChannelId, newSeed, saveOwnChannel } from "@/lib/own-channels/store";
import { releaseText } from "@/lib/release-info";
import { useSettings } from "@/lib/settings";
import { titleOf, useTitleSearch } from "./use-title-search";

const PER_GENRE = 12;
const LIST = "list:";

const keyOf = (source: OwnSource): string =>
  source.kind === "list" ? LIST + source.list : source.kind;
const sourceOf = (key: string): OwnSource =>
  key.startsWith(LIST)
    ? { kind: "list", list: key.slice(LIST.length) }
    : { kind: key as "titles" | "watchlist" | "favorites" };

const pictureOf = (title: Title): string | undefined =>
  title.poster ?? posterOf({ i: title.id, t: title.type, n: title.name, m: 0 });

type Trouble = "none" | "failed" | "full" | null;

/** Makes a channel or changes one: its name, what it plays and in which order. */
export function OwnChannelEditor({
  channel,
  onClose,
  onSaved,
}: {
  channel: OwnChannel | null;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const t = useT();
  const { settings } = useSettings();
  const tmdbKey = settings.tmdbKey ?? "";
  const age = useKidLimit();
  const lists = sharedLists.useLists();
  const { items: favorites } = useMediaFavorites();
  const [draft, setDraft] = useState<Draft>(() => draftOf(channel, ""));
  const change = (part: Partial<Draft>) => {
    setTrouble(null);
    setDraft((was) => ({ ...was, ...part }));
  };

  const fromList = draft.source.kind !== "titles";
  const held = useMemo(
    () => (fromList ? sourceTitles(draft.source, favorites.values()) : null),
    // The lists are read again when one of them changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fromList, draft.source, favorites, lists],
  );
  // A list that was deleted leaves the channel with the titles it had.
  const titles = (fromList ? held : null) ?? draft.titles;
  const gone = draft.source.kind === "list" && held === null;

  const [trouble, setTrouble] = useState<Trouble>(null);
  const [done, setDone] = useState<number | null>(null);
  const saving = done !== null;
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const save = async () => {
    const run = new AbortController();
    stop.current = run;
    setTrouble(null);
    setDone(0);
    try {
      const fit = await forAge(titles, tmdbKey, age);
      const { channel: next, left } = await channelOf(
        { ...draft, titles: fit },
        channel,
        { id: newChannelId(), seed: newSeed() },
        lookUpWith(tmdbKey),
        () => knownTime(Date.now()),
        { signal: run.signal, onDone: setDone },
      );
      if (run.signal.aborted) return;
      if (!next) setTrouble("failed");
      else if (!saveOwnChannel(next)) setTrouble("full");
      else {
        const out = [
          ...titles.filter((title) => !fit.includes(title)).map((title) => title.name),
          ...left,
        ];
        if (out.length)
          emitListToast(
            t("Left out: {titles}", {
              titles: out.length > 3 ? `${out.slice(0, 3).join(", ")} …` : out.join(", "),
            }),
          );
        onSaved?.(next.id);
        onClose();
        return;
      }
    } catch {
      if (!run.signal.aborted) setTrouble("failed");
    }
    if (!run.signal.aborted) setDone(null);
  };

  const count = Math.min(titles.length, MAX_TITLES);
  const said =
    trouble === "failed"
      ? t("Nothing could be found out about these titles. Check your connection and try again.")
      : trouble === "full"
        ? t("You can have up to {n} channels.", { n: MAX_CHANNELS })
        : saving
          ? t("Looking up {done} of {total}", { done, total: count })
          : titles.length > MAX_TITLES
            ? t("Plays the first {n} titles.", { n: MAX_TITLES })
            : fromList && !gone && count === 0
              ? t("This list has no films or shows yet.")
              : count > 0
                ? t("{n} titles", { n: count })
                : "";

  return (
    <Dialog
      onClose={onClose}
      width={720}
      dismissOnBackdrop={false}
      title={channel ? t("Edit channel") : t("New channel")}
      footer={
        <>
          <p
            role={trouble ? "alert" : "status"}
            className={`me-auto min-w-0 text-[12.5px] leading-5 ${trouble ? "text-danger" : "text-ink-subtle"}`}
          >
            {said}
          </p>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!draft.name.trim() || count === 0}
            onClick={() => void save()}
          >
            {t("Save")}
          </Button>
        </>
      }
    >
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-6 pt-1">
        <input
          value={draft.name}
          maxLength={60}
          dir="auto"
          autoFocus={!channel}
          aria-label={t("Channel name")}
          placeholder={t("Channel name")}
          onChange={(event) => change({ name: event.target.value })}
          className="h-11 w-full rounded-[var(--studio-radius-md)] bg-elevated px-4 text-[15px] text-ink outline-none transition-colors placeholder:text-ink-subtle focus-visible:ring-2 focus-visible:ring-ink/60"
        />

        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              label={t("What it plays")}
              width={230}
              value={gone ? "titles" : keyOf(draft.source)}
              options={[
                { value: "titles", label: t("Titles I choose") },
                { value: "watchlist", label: t("Watchlist") },
                { value: "favorites", label: t("Favorites") },
                ...lists.map((list) => ({
                  value: LIST + list.id,
                  label: list.name,
                  dir: "auto" as const,
                })),
              ]}
              onChange={(key) =>
                change({
                  source: sourceOf(key),
                  // Going back to choosing begins with what was chosen, or else with the list.
                  titles: draft.titles.length ? draft.titles : titles,
                })
              }
            />
            {(!fromList || gone) && (
              <AddGenre
                tmdbKey={tmdbKey}
                age={age}
                onFound={(...more) =>
                  setDraft((was) => ({
                    ...was,
                    source: { kind: "titles" },
                    titles: withMore(was.titles, ...more),
                  }))
                }
              />
            )}
          </div>
          {(!fromList || gone) && (
            <AddTitle
              tmdbKey={tmdbKey}
              chosen={titles}
              onAdd={(title) =>
                change({ source: { kind: "titles" }, titles: withMore(titles, [title]) })
              }
            />
          )}
          {count > 0 && (
            <ul className="grid max-h-[336px] grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-3 overflow-y-auto py-0.5">
              {titles.slice(0, MAX_TITLES).map((title) => (
                <li key={title.id} className="group relative min-w-0">
                  <Poster src={pictureOf(title)} seed={title.id} ratio="portrait" />
                  <span dir="auto" className="mt-1.5 block truncate text-[12px] text-ink-muted">
                    {title.name}
                  </span>
                  {(!fromList || gone) && (
                    <button
                      type="button"
                      aria-label={t("Remove {name}", { name: title.name })}
                      onClick={() =>
                        change({
                          source: { kind: "titles" },
                          titles: titles.filter((one) => one.id !== title.id),
                        })
                      }
                      className="absolute end-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-canvas/85 text-ink opacity-0 transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink group-hover:opacity-100"
                    >
                      <X size={14} aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <SegmentedPills<OwnOrder>
          label={t("Order")}
          className="self-start"
          value={draft.order}
          onChange={(order) => change({ order })}
          options={[
            { id: "mixed", label: t("Mixed") },
            { id: "order", label: t("In order") },
          ]}
        />

        <div className="flex items-center gap-6">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-medium text-ink">{t("Count as watched")}</p>
            <p className="mt-0.5 text-[12.5px] leading-5 text-ink-subtle">
              {t("Off: this channel leaves Continue Watching and your history alone.")}
            </p>
          </div>
          <Toggle
            label={t("Count as watched")}
            checked={draft.count}
            onChange={(next) => change({ count: next })}
          />
        </div>
      </fieldset>
    </Dialog>
  );
}

/** Puts well-known films and shows of a genre on the channel, to take away what doesn't fit. */
function AddGenre({
  tmdbKey,
  age,
  onFound,
}: {
  tmdbKey: string;
  age: number | null;
  onFound: (films: Title[], shows: Title[]) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  if (!cinemetaEnabled()) return null;
  const add = async (genre: string) => {
    setBusy(true);
    try {
      const [films, shows] = await Promise.all(
        [topMovies, topSeries].map(async (top) => {
          const all = (await top(genre).catch(() => [])).slice(0, PER_GENRE * 2).map(titleOf);
          return (await forAge(all, tmdbKey, age)).slice(0, PER_GENRE);
        }),
      );
      if (!here.current) return;
      if (films.length + shows.length) onFound(films, shows);
      else emitListToast(t("Nothing found for {genre}", { genre: t(genre) }));
    } catch {
      if (here.current) emitListToast(t("Nothing found for {genre}", { genre: t(genre) }));
    } finally {
      if (here.current) setBusy(false);
    }
  };
  return (
    <Select
      label={t("Add a genre")}
      width={190}
      value=""
      placeholder={t("Add a genre")}
      disabled={busy}
      options={Object.keys(MOVIE_GENRES)
        .filter((genre) => genre !== "Music")
        .map((genre) => ({ value: genre, label: t(genre) }))}
      onChange={(genre) => void add(genre)}
    />
  );
}

function AddTitle({
  tmdbKey,
  chosen,
  onAdd,
}: {
  tmdbKey: string;
  chosen: Title[];
  onAdd: (title: Title) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const { hits, state } = useTitleSearch(query, tmdbKey);
  const has = new Set(chosen.map((title) => title.id));
  return (
    <div className="flex flex-col gap-2">
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder={t("Search for a film or show")}
        className="w-full"
      />
      {state !== "idle" && (
        <div className="max-h-[264px] overflow-y-auto">
          {hits.length === 0 ? (
            <p className="px-2 py-3 text-[13px] text-ink-muted">
              {state === "loading"
                ? t("Searching...")
                : state === "failed"
                  ? t("The search needs an internet connection.")
                  : t("No matches. Try another title.")}
            </p>
          ) : (
            hits.map((hit) => (
              <button
                key={hit.id}
                type="button"
                disabled={has.has(hit.id) || chosen.length >= MAX_TITLES}
                onClick={() => onAdd(titleOf(hit))}
                className="flex w-full items-center gap-3 rounded-[var(--studio-radius-md)] px-2 py-1.5 text-start transition-colors hover:bg-[var(--studio-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 disabled:opacity-45"
              >
                <span className="w-8 shrink-0">
                  <Poster src={hit.poster} seed={hit.id} ratio="portrait" />
                </span>
                <span dir="auto" className="min-w-0 flex-1 truncate text-[13.5px] text-ink">
                  {hit.name}
                  <span className="ms-2 text-[12px] text-ink-subtle">
                    {releaseText(hit.releaseInfo).slice(0, 4)}
                  </span>
                </span>
                {!has.has(hit.id) && (
                  <Plus size={16} aria-hidden className="shrink-0 text-ink-muted" />
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
