import { useEffect, useLayoutEffect, useRef } from "react";
import { ChevronLeft } from "lucide-react";
import { addonLogoSrc, resolveAddonLogo } from "@/components/addon-logo";
import { colorsAsArt } from "@/lib/living-color";
import { useT } from "@/lib/i18n";
import { useCategories } from "@/lib/providers/stremio-addons";
import type { SAAddon } from "@/lib/providers/stremio-addons";
import {
  useCommunityKinds,
  useCommunityPicks,
  type CommunityPicks,
} from "@/lib/providers/use-community-picks";
import { useSessionState } from "@/lib/session-state";
import { useLent } from "../browse/living";
import { BrowsePane } from "../browse-pane";
import { BANNERS, SCENES, type Picture } from "../browse/art";
import { Art, CardGhosts } from "../browse/card";
import { LogoWall } from "../browse/tile-picture";
import { KindTabs } from "../browse/kind-tabs";
import { CommunityRow } from "../community-browse-list";
import { SyncNudge } from "../sync-nudge";
import { categoryName } from "./words";

type Part = "discover" | "browse";
type Mode = "top" | "rising" | "new";

const MODES: { id: Mode; label: string; sub: string }[] = [
  { id: "top", label: "Top rated", sub: "By community stars" },
  { id: "rising", label: "Top rising", sub: "Most starred in 24 hours" },
  { id: "new", label: "Just added", sub: "Freshest on stremio-addons.net" },
];

/** The kinds people come for, each with its drawing and a tab. The list behind has all others. */
const PLACES: { slug: string; name: string; picture: Picture }[] = [
  { slug: "http+streams", name: "Streaming", picture: SCENES.lighthouse },
  { slug: "metadata", name: "Catalogs", picture: SCENES.posters },
  { slug: "subtitles", name: "Subtitles", picture: SCENES.talk },
  { slug: "anime", name: "Anime", picture: SCENES.crossing },
  { slug: "torrents", name: "Torrents", picture: SCENES.birds },
  { slug: "live+tv", name: "Live TV", picture: SCENES.stadium },
];

/**
 * Stremio add-ons the way the page first had them: the community picks, and the whole
 * directory by category and by stars. The ones you have are under Installed, with all the others.
 */
/** The colours of its banner. */
const MERGE = colorsAsArt("#263c4e", "#2d313c", "#263c4e", "#22303c");

export function StremioSection({
  query,
  installedIds,
  allowAdult,
  authKey,
  onOpen,
  onRefetch,
  onAdd,
  onTop,
}: {
  query: string;
  installedIds: Set<string>;
  allowAdult: boolean;
  authKey: string | null;
  onOpen: (id: string) => void;
  onRefetch: () => void;
  onAdd: () => void;
  /** Another list starts at its top. */
  onTop: () => void;
}) {
  const t = useT();
  const [part, setPart] = useSessionState<Part>("addons.studio.stremio", "discover");
  const [place, setPlace] = useSessionState<string | null>("addons.studio.stremioKind", null);
  const [category, setCategory] = useSessionState<string | null>("addons.category", null);
  const [mode, setMode] = useSessionState<Mode>("addons.browseMode", "top");
  const categories = useCategories().filter((c) => allowAdult || c.slug !== "nsfw");
  const search = query.trim();
  useEffect(() => {
    if (!allowAdult && category === "nsfw") setCategory(null);
  }, [allowAdult, category, setCategory]);
  // A search looks through the directory, as it always did.
  const shown: Part = search || part === "browse" ? "browse" : "discover";

  const go = (slug: string | null, sort?: Mode) => {
    setCategory(slug);
    if (sort) setMode(sort);
    setPart("browse");
    onTop();
  };
  // A kind the site no longer has has no tab.
  const places = PLACES.filter(
    ({ slug }) => !categories.length || categories.some((one) => one.slug === slug),
  );
  const kind = places.find(({ slug }) => slug === place) ?? null;
  const page = useRef<HTMLDivElement>(null);
  const led = useRef(false);
  const openKind = (slug: string) => {
    led.current = true;
    setPlace(slug);
    onTop();
  };
  // A tab keeps the focus; "See all" is gone once its kind is open.
  useLayoutEffect(() => {
    if (!led.current) return;
    led.current = false;
    page.current?.querySelector<HTMLElement>(".ab-kind h2")?.focus({ preventScroll: true });
  }, [place]);
  const picked = categories.find((c) => c.slug === category);
  const best = useCommunityKinds(allowAdult);

  useLent(shown === "discover" ? MERGE : undefined);

  if (shown === "discover")
    return (
      <div ref={page} className="ab-page ab-stremio">
        <SyncNudge authKey={authKey} />
        <section className="ab-merge" style={{ background: "#263c4e" }}>
          <LogoWall
            most={10}
            logos={best.map(looksOf)}
            instead={<Art picture={BANNERS.merge} className="ab-slide-art" />}
          />
          <div className="ab-slide-text">
            <h2>{t("All your streams, in one list")}</h2>
            <p>{t("Pier asks every Stremio add-on you turn on and puts the answers together.")}</p>
            <div>
              <button type="button" className="ab-solid" onClick={() => go(null, "top")}>
                {t("See all")}
              </button>
              <button type="button" className="ab-slide-more" onClick={onAdd}>
                {t("Add by link")}
              </button>
            </div>
          </div>
        </section>
        <div className="ab-banner-foot" data-tv-nav-zone="">
          <KindTabs
            kinds={places.map(({ slug, name }) => ({ id: slug, label: categoryName(t, name) }))}
            value={kind?.slug ?? null}
            onChange={setPlace}
          />
        </div>
        {kind ? (
          <section
            className="ab-kind"
            role="tabpanel"
            aria-label={categoryName(t, kind.name)}
            data-stremio-kind={kind.slug}
          >
            <div className="ab-tools">
              <h2 tabIndex={-1}>{categoryName(t, kind.name)}</h2>
              <Modes mode={mode} onMode={setMode} />
            </div>
            <BrowsePane
              grid
              mode={mode}
              category={kind.slug}
              allowAdult={allowAdult}
              installedIds={installedIds}
              onOpen={onOpen}
              onRefetch={onRefetch}
            />
          </section>
        ) : (
          <>
            <Community
              allowAdult={allowAdult}
              installedIds={installedIds}
              onOpen={onOpen}
              onRefetch={onRefetch}
              onAll={(sort) => go(null, sort)}
            />
            <Kinds
              places={places}
              best={best}
              installedIds={installedIds}
              onOpen={onOpen}
              onRefetch={onRefetch}
              onAll={openKind}
            />
            <section className="ab-section">
              <div className="ab-section-head">
                <h2>{t("What are you looking for?")}</h2>
              </div>
              <div className="ab-places" data-tv-nav-zone="">
                {places.map((one) => (
                  <button key={one.slug} type="button" onClick={() => openKind(one.slug)}>
                    <LogoWall
                      most={2}
                      logos={inKind(best, one.slug).map(looksOf)}
                      instead={<Art picture={one.picture} className="ab-place-art" />}
                    />
                    <span>{categoryName(t, one.name)}</span>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    );

  return (
    <div className="ab-page">
      <div className="ab-tools ab-tools-in">
        {!search && (
          <button
            type="button"
            className="ab-arrow ab-back"
            aria-label={t("common.back")}
            onClick={() => {
              setPart("discover");
              onTop();
            }}
          >
            <ChevronLeft className="dir-icon" aria-hidden />
          </button>
        )}
        <h1>
          {search
            ? t('Results for "{query}"', { query: search })
            : picked
              ? categoryName(t, picked.name)
              : t("Stremio add-ons")}
        </h1>
        <Modes mode={mode} onMode={setMode} />
      </div>
      {!search && (
        <div
          role="group"
          aria-label={t("Categories")}
          data-tv-nav-zone=""
          className="ab-chips ab-stremio-chips"
        >
          {[null, ...categories].map((c) => (
            <button
              key={c?.slug ?? "all"}
              type="button"
              className="ab-chip"
              aria-pressed={category === (c?.slug ?? null)}
              onClick={() => setCategory(c?.slug ?? null)}
            >
              {c ? categoryName(t, c.name) : t("All")}
            </button>
          ))}
        </div>
      )}
      <BrowsePane
        grid
        mode={mode}
        category={search ? null : category}
        search={search || null}
        allowAdult={allowAdult}
        installedIds={installedIds}
        onOpen={onOpen}
        onRefetch={onRefetch}
      />
    </div>
  );
}

function Modes({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) {
  const t = useT();
  return (
    <span className="ab-switches" role="group" aria-label={t("Sort by")} data-tv-nav-zone="">
      {MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          title={t(m.sub)}
          aria-pressed={mode === m.id}
          onClick={() => onMode(m.id)}
        >
          {t(m.label)}
        </button>
      ))}
    </span>
  );
}

/** What a kind shows before "See all". */
const SHORT = 4;

const inKind = (addons: SAAddon[], slug: string) =>
  addons.filter((addon) => addon.categories?.some((one) => one.slug === slug));

const looksOf = ({ manifest, manifestUrl, slug }: SAAddon) => {
  const name = manifest?.name ?? slug;
  return {
    name,
    logo: addonLogoSrc(manifest?.id ?? slug, name) ?? resolveAddonLogo(manifest?.logo, manifestUrl),
  };
};

/** A short list for each kind, from one look at the best of the directory. */
function Kinds({
  places,
  best,
  installedIds,
  onOpen,
  onRefetch,
  onAll,
}: {
  places: typeof PLACES;
  best: SAAddon[];
  installedIds: Set<string>;
  onOpen: (id: string) => void;
  onRefetch: () => void;
  onAll: (slug: string) => void;
}) {
  const t = useT();
  const kinds = places
    .map((place) => ({
      ...place,
      addons: inKind(best, place.slug).slice(0, SHORT),
    }))
    .filter(({ addons }) => addons.length);
  const row = (addon: SAAddon, at: number, all: SAAddon[]) => (
    <CommunityRow
      line
      last={at === all.length - 1}
      key={addon.uuid}
      addon={addon}
      installed={!!addon.manifest?.id && installedIds.has(addon.manifest.id)}
      showRising={false}
      onOpen={onOpen}
      onChange={onRefetch}
    />
  );
  return (
    <>
      {[kinds.slice(0, 3), kinds.slice(3)].map(
        (some) =>
          some.length > 0 && (
            <div key={some[0]!.slug} className="ab-trio" data-count={some.length}>
              {some.map(({ slug, name, addons }) => (
                <section
                  key={slug}
                  className="ab-short"
                  aria-label={categoryName(t, name)}
                  data-section={slug}
                >
                  <div className="ab-section-head">
                    <h2>{categoryName(t, name)}</h2>
                    <button
                      type="button"
                      className="ab-quiet"
                      aria-label={`${t("See all")}, ${categoryName(t, name)}`}
                      onClick={() => onAll(slug)}
                    >
                      {t("See all")}
                    </button>
                  </div>
                  <ul data-tv-nav-zone="">{addons.map(row)}</ul>
                </section>
              ))}
            </div>
          ),
      )}
    </>
  );
}

const SWITCHES: { id: CommunityPicks; label: string; all: Mode }[] = [
  { id: "trending", label: "Trending", all: "rising" },
  { id: "stars", label: "Top rated", all: "top" },
  { id: "createdAt", label: "Just added", all: "new" },
];

/** Two rows of what others use, from the public index. */
function Community({
  allowAdult,
  installedIds,
  onOpen,
  onRefetch,
  onAll,
}: {
  allowAdult: boolean;
  installedIds: Set<string>;
  onOpen: (id: string) => void;
  onRefetch: () => void;
  onAll: (sort: Mode) => void;
}) {
  const t = useT();
  const [sort, setSort] = useSessionState<CommunityPicks>("addons.studio.picks", "trending");
  const { items, error } = useCommunityPicks(sort, allowAdult);
  const label = t("From the community");
  return (
    <section className="ab-section" aria-label={label}>
      <div className="ab-section-head">
        <h2>{label}</h2>
        <span className="ab-switches" role="group" aria-label={t("Sort by")} data-tv-nav-zone="">
          {SWITCHES.map((one) => (
            <button
              key={one.id}
              type="button"
              aria-pressed={sort === one.id}
              onClick={() => setSort(one.id)}
            >
              {t(one.label)}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="ab-quiet"
          aria-label={`${t("See all")}, ${label}`}
          onClick={() => onAll(SWITCHES.find((one) => one.id === sort)!.all)}
        >
          {t("See all")}
        </button>
      </div>
      {error !== null ? (
        <p className="ab-note" role="status">
          {t("Couldn't reach {site}", { site: "stremio-addons.net" })}
        </p>
      ) : items === null ? (
        <CardGhosts count={18} className="ab-cards ab-two-rows" />
      ) : items.length === 0 ? (
        <p className="ab-note">{t("No add-ons match")}</p>
      ) : (
        <ul className="ab-cards ab-two-rows" data-tv-nav-zone="">
          {items.map((addon) => (
            <CommunityRow
              grid
              key={addon.uuid}
              addon={addon}
              installed={!!addon.manifest?.id && installedIds.has(addon.manifest.id)}
              showRising={false}
              onOpen={onOpen}
              onChange={onRefetch}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
