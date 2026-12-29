import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { MusicGlyph } from "@/components/icons/music-glyph";
import { MoreHorizontal, Search, X } from "@/components/icons/music-icons";
import { MusicNowPlayingMark } from "@/components/music/music-now-playing-mark";
import { StudioMusicMenu } from "@/components/music/studio-music-menu";
import { MenuItem, MenuSeparator, Popover } from "@/components/studio";
import { useT, useUiLanguage } from "@/lib/i18n";
import { childIsOpen, useChildOpen } from "@/lib/child-open";
import {
  searchStations,
  stationCountries,
  stationLanguages,
  stationsById,
} from "@/lib/live-radio/directory";
import { playStation, type StationFailure } from "@/lib/live-radio/play";
import {
  isRadioTrack,
  radioStationId,
  STATION_KINDS,
  stationForChild,
  stationPlace,
  type Station,
  type StationKind,
} from "@/lib/live-radio/stations";
import {
  favoriteStations,
  forgetRecentStations,
  recentStations,
  refreshSavedStations,
  setCountsPlays,
  toggleStationFavorite,
  useCountsPlays,
  useFavoriteStations,
  useRecentStations,
} from "@/lib/live-radio/store";
import { getMusicState, subscribeMusic, toggleMusicPlayback } from "@/lib/music/player";
import { useOffline } from "@/lib/offline-mode";
import { useSessionState } from "@/lib/session-state";
import {
  clearSleepMode,
  setSleepMode,
  useSleepMode,
  useSleepRemainingMs,
} from "@/lib/sleep-timer-store";
import "./music-radio.css";

type Filters = {
  name: string;
  country: string;
  language: string;
  iso: string;
  kind: StationKind | "";
};
const NONE: Filters = { name: "", country: "", language: "", iso: "", kind: "" };
const NOT_FOR_CHILDREN: StationKind[] = ["news", "talk", "sports"];
const SLEEP = [
  { label: "15 min", minutes: 15 },
  { label: "30 min", minutes: 30 },
  { label: "45 min", minutes: 45 },
  { label: "1 hr", minutes: 60 },
  { label: "90 min", minutes: 90 },
  { label: "2 hr", minutes: 120 },
];
/** More than this doesn't fit beside each other, so the row gets "Show all". */
const IN_A_ROW = 5;

function nameOf(type: "region" | "language", code: string, ui: string, otherwise: string): string {
  try {
    const name = new Intl.DisplayNames([ui], { type, fallback: "none" }).of(code);
    if (!name) return otherwise;
    return type === "language" ? name[0].toLocaleUpperCase(ui) + name.slice(1) : name;
  } catch {
    return otherwise;
  }
}

type Found = {
  stations: Station[];
  page: number;
  more: boolean;
  state: "loading" | "ready" | "error";
  /** The last page brought nothing to show, so only a person asks for the next one. */
  dry?: boolean;
};
const EMPTY: Found = { stations: [], page: 0, more: false, state: "loading" };

/** "id phase" of the station in the player, or a space. */
function playingStation(): string {
  const { current, phase } = getMusicState();
  return current && isRadioTrack(current) ? `${radioStationId(current)} ${phase}` : " ";
}

/** Stations from everywhere, as a page of Music. It works without any music source. */
export function MusicRadio({ active }: { active: boolean }) {
  const t = useT();
  const ui = useUiLanguage();
  const offline = useOffline();
  const child = useChildOpen();
  const [filters, setFilters] = useSessionState<Filters>("music.radio", NONE);
  const [typed, setTyped] = useState(filters.name);
  const [found, setFound] = useState<Found>(EMPTY);
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState("");
  const favorites = useFavoriteStations();
  const recent = useRecentStations();
  const favoriteIds = useMemo(() => new Set(favorites.map((one) => one.id)), [favorites]);
  const run = useRef(0);
  // Only what the cards show: a song tells the player its place several times a second.
  const [playingId, phase] = useSyncExternalStore(subscribeMusic, playingStation).split(" ");
  const [asking, setAsking] = useState("");
  const filtered = !!(filters.name || filters.country || filters.language || filters.kind);

  useEffect(() => {
    if (typed.trim() === filters.name) return;
    const timer = window.setTimeout(
      () => setFilters((held) => ({ ...held, name: typed.trim() })),
      350,
    );
    return () => window.clearTimeout(timer);
  }, [typed, filters.name, setFilters]);

  const load = useCallback(
    async (page: number, before: Station[]) => {
      const mine = ++run.current;
      setFound({ stations: before, page, more: false, state: "loading" });
      try {
        const next = await searchStations({ ...filters, kind: filters.kind || undefined }, page);
        if (mine !== run.current) return;
        const known = new Set(before.map((one) => one.id));
        // A station can move between two pages while somebody scrolls.
        const fresh = next.stations.filter((one) => !known.has(one.id));
        setFound({
          stations: [...before, ...fresh],
          page,
          more: next.more,
          state: "ready",
          dry: !(childIsOpen() ? fresh.filter(stationForChild) : fresh).length,
        });
      } catch {
        if (mine === run.current) setFound({ stations: before, page, more: false, state: "error" });
      }
    },
    [filters],
  );

  useEffect(() => {
    if (offline) return;
    void load(0, []);
    return () => void run.current++;
  }, [load, offline, attempt]);

  // Streams move, and a favorite from another device came without its address and picture.
  useEffect(() => {
    if (offline) return;
    const ids = [...favoriteStations(), ...recentStations()].map((one) => one.id);
    if (ids.length)
      void stationsById(ids).then(refreshSavedStations, () => {
        /* they are still listed as they were saved */
      });
  }, [offline, attempt, favorites.length]);

  const shown = child ? found.stations.filter(stationForChild) : found.stations;
  const kinds = STATION_KINDS.filter((one) => !child || !NOT_FOR_CHILDREN.includes(one.id));

  const sayFailure = (station: Station, failure: StationFailure) =>
    setProblem(
      failure === "offline"
        ? t("radio.offline")
        : failure === "directory"
          ? t("radio.directory")
          : t(failure === "gone" ? "radio.error.gone" : "radio.error.child", {
              station: station.name,
            }),
    );
  const press = (station: Station) => {
    setProblem("");
    if (station.id === playingId && phase === "playing") return toggleMusicPlayback();
    if (station.id === playingId && phase === "resolving") return;
    if (!station.url) setAsking(station.id);
    void playStation(station, ui).then((failure) => {
      setAsking((id) => (id === station.id ? "" : id));
      if (failure) sayFailure(station, failure);
    });
  };
  const latestPress = useRef(press);
  latestPress.current = press;
  const onPress = useCallback((station: Station) => latestPress.current(station), []);
  const onFavorite = useCallback(
    (station: Station) => setProblem(toggleStationFavorite(station) ? "" : t("radio.error.keep")),
    [t],
  );
  const cards = (stations: Station[]) =>
    stations.map((station) => (
      <StationCard
        key={station.id}
        station={station}
        place={stationPlace(station, ui)}
        favorite={favoriteIds.has(station.id)}
        phase={station.id === asking ? "resolving" : station.id === playingId ? phase : null}
        onPress={onPress}
        onFavorite={onFavorite}
      />
    ));

  const change = (patch: Partial<Filters>) => setFilters((held) => ({ ...held, ...patch }));
  const clear = () => {
    setTyped("");
    setFilters(NONE);
  };
  const own = child ? favorites.filter(stationForChild) : favorites;
  const heard = child ? recent.filter(stationForChild) : recent;
  const nothing = found.state === "ready" && !found.more && shown.length === 0;

  return (
    <div className="music-radio" data-music-radio>
      <div className="music-radio-bar">
        <div className="music-radio-search" role="search">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            value={typed}
            maxLength={100}
            placeholder={t("radio.search")}
            aria-label={t("radio.search")}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") change({ name: typed.trim() });
            }}
          />
          {typed && (
            <button type="button" aria-label={t("radio.clear")} onClick={() => setTyped("")}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <CountryPicker value={filters.country} onChange={(country) => change({ country })} />
        <LanguagePicker
          value={filters.language}
          iso={filters.iso}
          onChange={(language, iso) => change({ language, iso })}
        />
        <span className="music-radio-space" />
        <SleepMenu />
        <MoreMenu recent={heard.length > 0} child={child} />
      </div>

      <div className="music-radio-kinds" role="group" aria-label={t("radio.kind.all")}>
        {[{ id: "" as const }, ...kinds].map(({ id }) => (
          <button
            key={id || "all"}
            type="button"
            aria-pressed={filters.kind === id}
            onClick={() => change({ kind: id })}
          >
            {t(`radio.kind.${id || "all"}`)}
          </button>
        ))}
      </div>

      {problem && (
        <p className="music-radio-problem" role="alert">
          {problem}
        </p>
      )}

      {!filtered && <SavedStations title={t("radio.favorites")} stations={own} cards={cards} />}
      {!filtered && <SavedStations title={t("radio.recent")} stations={heard} cards={cards} />}

      <Section title={t(filtered ? "radio.stations" : "radio.popular")}>
        {offline ? (
          <Message text={t("radio.offline")} />
        ) : nothing ? (
          <Message title={t("radio.noneTitle")} text={t("radio.noneBody")}>
            {filtered && (
              <button type="button" onClick={clear}>
                {t("radio.clear")}
              </button>
            )}
          </Message>
        ) : found.state === "error" && shown.length === 0 ? (
          <Message text={t("radio.directory")}>
            <button type="button" onClick={() => setAttempt((count) => count + 1)}>
              {t("common.retry")}
            </button>
          </Message>
        ) : (
          <>
            <div className="music-radio-grid" aria-busy={found.state === "loading"}>
              {cards(shown)}
              {found.state === "loading" &&
                Array.from({ length: shown.length ? 6 : 18 }, (_, index) => (
                  <span key={index} className="music-radio-ghost" aria-hidden="true">
                    <span />
                    <i />
                    <i />
                  </span>
                ))}
            </div>
            {found.state === "error" ? (
              <Message text={t("radio.directory")}>
                <button type="button" onClick={() => void load(found.page, found.stations)}>
                  {t("common.retry")}
                </button>
              </Message>
            ) : (
              found.more && (
                <MoreStations
                  key={found.page}
                  active={active && !found.dry}
                  onMore={() => void load(found.page + 1, found.stations)}
                />
              )
            )}
          </>
        )}
      </Section>
    </div>
  );
}

/** One row that can be moved sideways, or opened to see everything without that. */
function SavedStations({
  title,
  stations,
  cards,
}: {
  title: string;
  stations: Station[];
  cards: (stations: Station[]) => ReactNode;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (!stations.length) return null;
  return (
    <Section
      title={title}
      action={
        stations.length > IN_A_ROW && (
          <button
            type="button"
            aria-expanded={all}
            aria-label={`${t(all ? "radio.showLess" : "radio.showAll")}: ${title}`}
            onClick={() => setAll((value) => !value)}
          >
            {t(all ? "radio.showLess" : "radio.showAll")}
          </button>
        )
      }
    >
      <div className={all ? "music-radio-grid" : "music-radio-row"}>{cards(stations)}</div>
    </Section>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="music-radio-section" aria-label={title}>
      <header>
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function Message({
  title,
  text,
  children,
}: {
  title?: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className="music-radio-message" role="status">
      {title && <strong>{title}</strong>}
      <p>{text}</p>
      {children}
    </div>
  );
}

/** Loads by itself when it comes into view, and by hand for whoever gets there with the keyboard. */
function MoreStations({ active, onMore }: { active: boolean; onMore: () => void }) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    if (!active || !button.current) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && more.current(), {
      rootMargin: "600px",
    });
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [active]);
  return (
    <button ref={button} type="button" className="music-radio-more" onClick={onMore}>
      {t("radio.more")}
    </button>
  );
}

const StationCard = memo(function StationCard({
  station,
  place,
  favorite,
  phase,
  onPress,
  onFavorite,
}: {
  station: Station;
  place: string;
  favorite: boolean;
  phase: string | null;
  onPress: (station: Station) => void;
  onFavorite: (station: Station) => void;
}) {
  const t = useT();
  const names = { station: station.name };
  return (
    <div className="music-radio-card" data-playing={phase === "playing" || undefined}>
      <button
        type="button"
        className="music-radio-play"
        aria-label={[t(phase === "playing" ? "radio.pause" : "radio.play", names), place]
          .filter(Boolean)
          .join(", ")}
        onClick={() => onPress(station)}
      >
        <span className="music-radio-art">
          <StationLogo key={station.logo} station={station} />
          {phase && phase !== "error" && phase !== "idle" ? (
            <MusicNowPlayingMark loading={phase === "resolving"} paused={phase === "paused"} />
          ) : (
            <span className="music-radio-go" aria-hidden="true">
              <MusicGlyph name="play" size={18} />
            </span>
          )}
        </span>
        <strong title={station.name}>
          <bdi>{station.name}</bdi>
        </strong>
        <span className="music-radio-place">{place}</span>
      </button>
      <button
        type="button"
        className="music-radio-heart"
        aria-pressed={favorite}
        aria-label={t(favorite ? "radio.removeFavorite" : "radio.addFavorite", names)}
        onClick={() => onFavorite(station)}
      >
        <MusicGlyph name={favorite ? "heart-filled" : "heart"} size={17} aria-hidden="true" />
      </button>
    </div>
  );
});

/** Stations send anything as a logo: a tiny or broken one gives way to the first letter. */
function StationLogo({ station }: { station: Station }) {
  const [fit, setFit] = useState<"cover" | "contain" | "none" | null>(null);
  const letter = [...station.name.replace(/[^\p{L}\p{N}]+/gu, "")][0] ?? "";
  return (
    <>
      {(!station.logo || fit === null || fit === "none") && (
        <span className="music-radio-letter" aria-hidden="true">
          {letter.toLocaleUpperCase()}
        </span>
      )}
      {station.logo && fit !== "none" && (
        <img
          src={station.logo}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          data-fit={fit ?? undefined}
          onError={() => setFit("none")}
          onLoad={(event) => {
            const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
            // A drawing without a size of its own is sharp at any size.
            if (w && h && Math.max(w, h) < 48) setFit("none");
            else setFit(w && h && w / h > 0.85 && w / h < 1.18 ? "cover" : "contain");
          }}
        />
      )}
    </>
  );
}

type Option = { id: string; name: string; count: number };

/** Over two hundred countries are too many to scroll, so a few letters find one. */
function Picker({
  label,
  all,
  chosen,
  load,
  onChoose,
}: {
  label: string;
  all: string;
  chosen: { id: string; name: string } | null;
  load: () => Promise<Option[]>;
  onChoose: (id: string) => void;
}) {
  const t = useT();
  const ui = useUiLanguage();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const [options, setOptions] = useState<Option[] | "error" | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const loader = useRef(load);
  loader.current = load;
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    let here = true;
    setFind("");
    setOptions(null);
    loader.current().then(
      (list) => here && setOptions(list),
      () => here && setOptions("error"),
    );
    return () => void (here = false);
  }, [open, ui]);
  const plain = (text: string) =>
    text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui);
  const list = Array.isArray(options)
    ? options.filter((one) => plain(one.name).includes(plain(find.trim())))
    : [];
  const choose = (id: string) => {
    onChoose(id);
    setOpen(false);
    anchor.current?.focus({ preventScroll: true });
  };
  // The list is still hidden in its first frames, and the menu around it takes the focus as well.
  useEffect(() => {
    if (!open) return;
    let tries = 20;
    let frame = requestAnimationFrame(function enter() {
      field.current?.focus();
      if (document.activeElement !== field.current && --tries > 0)
        frame = requestAnimationFrame(enter);
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
    const inField = document.activeElement === field.current;
    if (event.key === "ArrowDown" && inField) items[0]?.focus();
    else if (event.key === "ArrowUp" && document.activeElement === items[0]) field.current?.focus();
    else if (event.key === "Enter" && inField && list.length && find.trim()) choose(list[0].id);
    else {
      // Letters typed in the list go on in the field.
      if (!inField && event.key.length === 1 && event.key !== " ") field.current?.focus();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="studio-music-picker music-radio-picker"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${chosen?.name ?? all}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{chosen?.name ?? all}</span>
      </button>
      <Popover anchorRef={anchor} open={open} onClose={close} width={264}>
        <div className="music-radio-options" role="dialog" aria-label={label} onKeyDown={onKeyDown}>
          <input
            ref={field}
            type="text"
            value={find}
            placeholder={t("radio.filter")}
            aria-label={t("radio.filter")}
            onChange={(event) => setFind(event.target.value)}
          />
          <div>
            {!find.trim() && <MenuItem label={all} checked={!chosen} onSelect={() => choose("")} />}
            {options === null && <p>{t("music.loading")}</p>}
            {options === "error" && <p role="alert">{t("radio.directory")}</p>}
            {Array.isArray(options) && !list.length && <p>{t("radio.noneTitle")}</p>}
            {list.map((one) => (
              <MenuItem
                key={one.id}
                label={one.name}
                hint={one.count.toLocaleString(ui)}
                checked={one.id === chosen?.id}
                onSelect={() => choose(one.id)}
              />
            ))}
          </div>
        </div>
      </Popover>
    </>
  );
}

function CountryPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const t = useT();
  const ui = useUiLanguage();
  return (
    <Picker
      label={t("Country")}
      all={t("radio.allCountries")}
      chosen={value ? { id: value, name: nameOf("region", value, ui, value) } : null}
      onChoose={onChange}
      load={async () =>
        (await stationCountries())
          .map((one) => ({ ...one, name: nameOf("region", one.id, ui, one.id) }))
          .sort((a, b) => a.name.localeCompare(b.name, ui))
      }
    />
  );
}

function LanguagePicker({
  value,
  iso,
  onChange,
}: {
  value: string;
  iso: string;
  onChange: (id: string, iso: string) => void;
}) {
  const t = useT();
  const ui = useUiLanguage();
  const isoOf = useRef(new Map<string, string>());
  return (
    <Picker
      label={t("Language")}
      all={t("radio.allLanguages")}
      chosen={value ? { id: value, name: nameOf("language", iso, ui, value) } : null}
      onChoose={(id) => onChange(id, isoOf.current.get(id) ?? "")}
      load={async () => {
        const list = await stationLanguages();
        isoOf.current = new Map(list.map((one) => [one.id, one.iso]));
        return list
          .map(({ id, iso: code, count }) => ({
            id,
            count,
            name: nameOf("language", code, ui, id),
          }))
          .sort((a, b) => a.name.localeCompare(b.name, ui));
      }}
    />
  );
}

/** The same timer as for films: one runs at a time, and it pauses whatever plays. */
function SleepMenu() {
  const t = useT();
  const mode = useSleepMode();
  const left = useSleepRemainingMs();
  const minutes = mode.kind === "minutes" ? mode.total : 0;
  const time =
    left === null
      ? ""
      : `${Math.floor(left / 60_000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`;
  return (
    <StudioMusicMenu
      label={minutes ? t("Pausing in {time}", { time }) : t("Sleep timer")}
      trigger={
        <span className="tabular-nums">
          {minutes ? t("Pausing in {time}", { time }) : t("Sleep timer")}
        </span>
      }
      entries={[
        { id: "off", label: t("Off"), checked: !minutes, onSelect: clearSleepMode },
        ...SLEEP.map((one) => ({
          id: String(one.minutes),
          label: t(one.label),
          checked: minutes === one.minutes,
          onSelect: () => setSleepMode({ kind: "minutes", total: one.minutes, firesAt: 0 }),
        })),
      ]}
    />
  );
}

function MoreMenu({ recent, child }: { recent: boolean; child: boolean }) {
  const t = useT();
  const counts = useCountsPlays();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (child) return null;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="studio-music-icon"
        aria-label={t("common.more")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal size={20} aria-hidden="true" />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={close} width={272}>
        <MenuItem
          label={t("radio.count")}
          checked={counts}
          onSelect={() => setCountsPlays(!counts)}
        />
        <p className="px-2.5 pb-2 text-[12px] leading-snug text-ink-subtle">
          {t("radio.countBody")}
          <span className="block">radio-browser.info</span>
        </p>
        {recent && (
          <>
            <MenuSeparator />
            <MenuItem
              label={t("radio.forgetRecent")}
              onSelect={() => {
                forgetRecentStations();
                close();
              }}
            />
          </>
        )}
      </Popover>
    </>
  );
}
