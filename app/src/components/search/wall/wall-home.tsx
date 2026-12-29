import { Loader2, X } from "lucide-react";
import { useRef, useState } from "react";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "@/components/studio";
import { useInstallFeatures } from "@/lib/features/install";
import { useT } from "@/lib/i18n";
import { useParental } from "@/lib/parental";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { requestStudioDiscoverTab } from "@/views/discover/studio-discover";
import { searchGenres, useJumps, useSurprise } from "../empty-state";
import type { SearchResults } from "@/lib/search";
import { countForType, TYPE_LABEL, type StudioSearchGroup, type StudioSearchType } from "../studio-search";
import { useKnownTitles } from "./known-titles";

export type SearchKind = { group: StudioSearchGroup; type: StudioSearchType | null };

/** The kinds this person can look for: not a room that is locked, hidden or not installed. */
export function useSearchKinds(): (SearchKind & { label: string })[] {
  const t = useT();
  const features = useInstallFeatures();
  const { settings } = useSettings();
  const { hiddenTabs, locked } = useParental();
  const manga = features.manga && settings.mangaEnabled && !(locked && hiddenTabs.manga);
  const watch: [StudioSearchType, boolean][] = [
    ["movies", !(locked && hiddenTabs.movies)],
    ["shows", !(locked && hiddenTabs.shows)],
    ["anime", !hiddenTabs.anime && !settings.hideContent.anime],
    ["live", !hiddenTabs.liveTv],
    ["sports", !(locked && hiddenTabs.sports)],
  ];
  const read: [StudioSearchType, boolean][] = [
    ["manga", manga],
    ["comics", manga],
    ["ebooks", features.ebook],
  ];
  const kinds = (group: StudioSearchGroup, list: [StudioSearchType, boolean][]) =>
    list
      .filter(([, on]) => on)
      .map(([type]) => ({ group, type, label: t(TYPE_LABEL[type]) }));
  return [
    ...kinds("watch", watch),
    ...kinds("read", read),
    ...(features.music ? [{ group: "listen" as const, type: null, label: t("Music") }] : []),
    ...kinds("watch", [["people", true]]),
  ];
}

/** The kinds again in the Filters menu, with how many of each were found. */
export function WallFilters({
  kind,
  onKind,
  results,
  onClose,
}: {
  kind: SearchKind;
  onKind: (kind: SearchKind) => void;
  results: SearchResults | null;
  onClose: () => void;
}) {
  const t = useT();
  const kinds = useSearchKinds();
  const count = (one: SearchKind) =>
    one.type ? countForType(results, one.type) : (results?.music.length ?? 0);
  const choose = (one: SearchKind) => {
    onKind(one);
    onClose();
  };
  return (
    <>
      <MenuLabel>{t("Show")}</MenuLabel>
      <MenuItem
        label={t("Everything")}
        checked={kind.group === "all" && !kind.type}
        onSelect={() => choose({ group: "all", type: null })}
      />
      {kinds.map((one) => (
        <MenuItem
          key={one.type ?? one.group}
          label={one.label}
          hint={results ? String(count(one)) : undefined}
          checked={kind.group === one.group && kind.type === one.type}
          onSelect={() => choose(one)}
        />
      ))}
    </>
  );
}

/** Under the search field before anything is typed. */
export function WallHome({
  kind,
  onKind,
  recent,
  onPick,
  onRemove,
  onClearRecent,
  onGenre,
  onGuide,
  onClose,
}: {
  kind: SearchKind;
  onKind: (kind: SearchKind) => void;
  recent: string[];
  onPick: (query: string) => void;
  onRemove: (query: string) => void;
  onClearRecent: () => void;
  onGenre: (name: string) => void;
  onGuide: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const { setView } = useView();
  const features = useInstallFeatures();
  const { hiddenTabs } = useParental();
  const { offline } = useKnownTitles();
  const kinds = useSearchKinds();
  const { busy, surprise } = useSurprise(onClose);
  const genres = useRef<HTMLButtonElement>(null);
  const browse = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<"genres" | "browse" | null>(null);
  const jumps = useJumps();
  const discover = (tab: "watch" | "read" | "listen") => {
    setMenu(null);
    requestStudioDiscoverTab(tab);
    setView("discover");
    onClose();
  };
  return (
    <div className="sw-home">
      <div className="sw-kinds" role="group" aria-label={t("Search")}>
        {kinds.map((one) => {
          const on = kind.group === one.group && kind.type === one.type;
          return (
            <button
              key={one.type ?? one.group}
              type="button"
              aria-pressed={on}
              onClick={() => onKind(on ? { group: "all", type: null } : one)}
            >
              {one.label}
            </button>
          );
        })}
      </div>
      {offline && (
        <p className="sw-note">
          {t("You're offline. Only titles from your library and this computer show up.")}
        </p>
      )}
      {recent.length > 0 && (
        <div className="sw-recent">
          <span>{t("Recent")}</span>
          {recent.map((one) => (
            <span key={one} className="sw-recent-one">
              <button type="button" onClick={() => onPick(one)}>
                {one}
              </button>
              <button
                type="button"
                className="sw-remove"
                aria-label={t("Remove {name}", { name: one })}
                onClick={() => onRemove(one)}
              >
                <X size={13} strokeWidth={2.4} />
              </button>
            </span>
          ))}
          <button type="button" className="sw-quiet" onClick={onClearRecent}>
            {t("Clear")}
          </button>
        </div>
      )}
      <div className="sw-ways">
        {!offline && (
          <>
            <button type="button" disabled={busy} onClick={() => void surprise()}>
              {busy && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />}
              {t("Surprise me")}
            </button>
            <button
              ref={genres}
              type="button"
              aria-haspopup="menu"
              onClick={() => setMenu(menu === "genres" ? null : "genres")}
            >
              {t("Genres")}
            </button>
          </>
        )}
        {!hiddenTabs.liveTv && (
          <button type="button" onClick={onGuide}>
            {t("TV Guide")}
          </button>
        )}
        <button
          ref={browse}
          type="button"
          aria-haspopup="menu"
          onClick={() => setMenu(menu === "browse" ? null : "browse")}
        >
          {t("Browse")}
        </button>
      </div>
      <Popover
        anchorRef={genres}
        open={menu === "genres"}
        onClose={() => setMenu(null)}
        width={220}
      >
        <div className="max-h-[min(420px,50vh)] overflow-y-auto">
          {searchGenres(hiddenTabs.anime).map((name) => (
            <MenuItem
              key={name}
              label={t(name)}
              onSelect={() => {
                setMenu(null);
                onGenre(name);
              }}
            />
          ))}
        </div>
      </Popover>
      <Popover
        anchorRef={browse}
        open={menu === "browse"}
        onClose={() => setMenu(null)}
        width={180}
      >
        <MenuItem label={t("Watch")} onSelect={() => discover("watch")} />
        {(features.manga || features.ebook) && (
          <MenuItem label={t("Read")} onSelect={() => discover("read")} />
        )}
        {features.music && <MenuItem label={t("Listen")} onSelect={() => discover("listen")} />}
        <MenuSeparator />
        <MenuLabel>{t("Jump to")}</MenuLabel>
        {jumps.map((one) => (
          <MenuItem
            key={one.view}
            label={t(one.label)}
            onSelect={() => {
              setMenu(null);
              setView(one.view);
              onClose();
            }}
          />
        ))}
      </Popover>
    </div>
  );
}
