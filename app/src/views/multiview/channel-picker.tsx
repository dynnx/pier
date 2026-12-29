import { useEffect, useMemo, useRef, useState } from "react";
import { Link2, Loader2, Star, Tv, X } from "lucide-react";
import { Search } from "@/components/icons/search-icon";
import { useFavorites } from "@/lib/iptv/favorites";
import { computeTvgIdCounts, epgProgramsForChannel } from "@/lib/iptv/epg-resolver";
import { findCurrent } from "@/lib/iptv/xmltv";
import type { EpgIndex, IptvChannel, IptvPlaylist, IptvPlaylistSource } from "@/lib/iptv/types";
import { slotOf, type SlotChannel } from "@/lib/multiview/store";
import { useT } from "@/lib/i18n";
import { pushBackHandler } from "@/lib/back-intercept";
import { ChannelCard } from "@/views/live/channel-card";
import { ALL_PLAYLISTS, PlaylistSelect } from "@/views/live/playlist-select";
import { loadPlaylist, playlistFailed } from "@/lib/iptv/store";

const ALL = "__ALL__";
const FAVS = "__FAVS__";
const RENDER_CAP = 240;

export function ChannelPicker({
  slot,
  channels,
  epg,
  sources,
  playlists,
  loading,
  active = true,
  onPick,
  onClose,
}: {
  slot: number;
  channels: IptvChannel[];
  epg: EpgIndex | null;
  sources: IptvPlaylistSource[];
  playlists: Map<string, IptvPlaylist>;
  loading: boolean;
  active?: boolean;
  onPick: (ch: SlotChannel) => void;
  onClose: () => void;
}) {
  const t = useT();
  const favorites = useFavorites();
  const [q, setQ] = useState("");
  const [groupKey, setGroupKey] = useState<string>(ALL);
  const [wanted, setWanted] = useState<string>(ALL_PLAYLISTS);
  // One that was removed or switched off meanwhile gives way to all of them.
  const playlistId = sources.some((s) => s.id === wanted) ? wanted : ALL_PLAYLISTS;
  const [manual, setManual] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const now = Date.now();

  const scopedChannels = useMemo<IptvChannel[]>(() => {
    if (playlistId === ALL_PLAYLISTS) return channels;
    const pl = playlists.get(playlistId);
    return pl?.channels ?? [];
  }, [playlistId, channels, playlists]);

  /** The list starts at its top, without a category the new playlist does not have. */
  const choosePlaylist = (id: string) => {
    setWanted(id);
    setQ("");
    const next = id === ALL_PLAYLISTS ? channels : (playlists.get(id)?.channels ?? []);
    if (groupKey !== FAVS && !next.some((c) => c.group === groupKey)) setGroupKey(ALL);
    listRef.current?.scrollTo?.({ top: 0 });
  };

  const tvgIdCounts = useMemo(() => computeTvgIdCounts(scopedChannels), [scopedChannels]);

  // Escape and Back are heard by Multiview itself, which asks the topmost step first.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(
    () =>
      pushBackHandler(() => {
        close.current();
        return true;
      }),
    [],
  );

  const groups = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of scopedChannels) {
      const g = c.group;
      if (g && !seen.has(g)) {
        seen.add(g);
        out.push(g);
      }
    }
    return out;
  }, [scopedChannels]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return scopedChannels.filter((c) => {
      if (groupKey === FAVS && !favorites.has(c.id)) return false;
      if (groupKey !== ALL && groupKey !== FAVS && c.group !== groupKey) return false;
      if (s && !c.name.toLowerCase().includes(s) && !(c.group ?? "").toLowerCase().includes(s))
        return false;
      return true;
    });
  }, [scopedChannels, q, groupKey, favorites]);

  const shown = filtered.slice(0, RENDER_CAP);

  const submitManual = () => {
    const v = manual.trim();
    if (!/^https?:\/\//i.test(v)) return;
    onPick({ name: "Custom stream", url: v });
  };

  const single = sources.find((s) => s.id === playlistId);
  const broken = !!single && playlistFailed(single.id);
  const showLoading =
    !broken &&
    scopedChannels.length === 0 &&
    (single ? !playlists.has(single.id) : loading && !sources.every((s) => playlistFailed(s.id)));

  return (
    <div
      data-channel-picker=""
      className="fixed inset-0 z-[300] flex animate-[mvpicker-in_180ms_ease-out] flex-col bg-canvas"
    >
      <style>{MVPICKER_KEYFRAMES}</style>
      <header className="flex shrink-0 items-center gap-3 border-b border-edge-soft/60 px-7 py-4">
        <span className="font-display text-[18px] font-medium tracking-tight text-ink">
          {t("Add to tile {n}", { n: slot + 1 })}
        </span>
        <PlaylistSelect
          all
          loadsAll
          shape="field"
          sources={sources}
          value={playlistId}
          active={active}
          onChange={choosePlaylist}
        />
        <div className="flex h-11 min-w-[260px] flex-1 items-center gap-2.5 rounded-xl border border-edge-soft/55 bg-elevated px-4">
          <Search size={15} strokeWidth={2} className="text-ink-subtle" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={
              showLoading
                ? t("Loading channels…")
                : scopedChannels.length === 1
                  ? t("Search {n} channel", { n: scopedChannels.length })
                  : t("Search {n} channels", { n: scopedChannels.length })
            }
            className="flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-subtle/60"
          />
          {showLoading && <Loader2 size={14} className="animate-spin text-ink-subtle" />}
        </div>
        <button
          onClick={onClose}
          aria-label={t("Close")}
          className="flex h-10 w-10 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-elevated hover:text-ink"
        >
          <X size={18} />
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="w-60 shrink-0 overflow-y-auto border-e border-edge-soft/40 p-3">
          {showLoading ? (
            <RailSkeleton />
          ) : (
            <>
              <RailItem
                k={FAVS}
                label={`★ ${t("Favorites")}`}
                count={favorites.count}
                active={groupKey === FAVS}
                onClick={() => setGroupKey(FAVS)}
              />
              <RailItem
                k={ALL}
                label={t("All channels")}
                count={scopedChannels.length}
                active={groupKey === ALL}
                onClick={() => setGroupKey(ALL)}
              />
              <div className="my-2 h-px bg-edge-soft/40" />
              {groups.map((g) => (
                <RailItem
                  key={g}
                  k={g}
                  label={g}
                  active={groupKey === g}
                  onClick={() => setGroupKey(g)}
                />
              ))}
            </>
          )}
        </aside>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {showLoading ? (
            <CardGridSkeleton />
          ) : broken ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-muted">
              <p className="text-[13.5px]">{t("Couldn't load this playlist")}</p>
              <button
                type="button"
                onClick={() => void loadPlaylist(single).catch(() => {})}
                className="h-8 rounded-full bg-raised px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-elevated"
              >
                {t("Retry")}
              </button>
            </div>
          ) : shown.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-muted">
              {groupKey === FAVS ? (
                <>
                  <Star size={26} className="text-ink-subtle" />
                  <p className="text-[13.5px]">
                    {t("No favorites yet. Star channels to pin them here.")}
                  </p>
                </>
              ) : (
                <>
                  <Tv size={26} className="text-ink-subtle" />
                  <p className="text-[13.5px]">
                    {t("No channels match. Try another group or paste a URL.")}
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {shown.map((ch) => {
                  const programs = epgProgramsForChannel(ch, epg, tvgIdCounts);
                  const { current } = findCurrent(programs, now);
                  return (
                    <ChannelCard
                      key={`${ch.id}-${ch.url}`}
                      channel={ch}
                      current={current}
                      now={now}
                      onPlay={(c) => onPick(slotOf(c))}
                    />
                  );
                })}
              </div>
              {filtered.length > RENDER_CAP && (
                <p className="mt-6 text-center text-[12.5px] text-ink-subtle">
                  {t("Showing {shown} of {total}. Refine the search to see more.", {
                    shown: RENDER_CAP,
                    total: filtered.length,
                  })}
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-edge-soft/60 px-7 py-3">
        <Link2 size={15} className="shrink-0 text-ink-subtle" />
        <input
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submitManual()}
          placeholder={t("Or paste a stream URL")}
          spellCheck={false}
          className="h-9 flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-subtle/60"
        />
        <button
          onClick={submitManual}
          disabled={!/^https?:\/\//i.test(manual.trim())}
          className="rounded-full bg-ink px-4 py-1.5 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t("Add")}
        </button>
      </footer>
    </div>
  );
}

function RailItem({
  label,
  count,
  active,
  onClick,
}: {
  k: string;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-[13px] transition-colors ${
        active ? "bg-ink text-canvas" : "text-ink-muted hover:bg-elevated hover:text-ink"
      }`}
    >
      <span className="truncate">{label}</span>
      {count != null && (
        <span
          className={`ms-auto shrink-0 rounded-full px-1.5 py-px text-[10.5px] tabular-nums ${
            active ? "bg-canvas/15 text-canvas" : "bg-edge/60 text-ink-subtle"
          }`}
        >
          {count}
        </span>
      )}
    </button>
  );
}

function RailSkeleton() {
  return (
    <div className="flex flex-col gap-1.5">
      {Array.from({ length: 9 }).map((_, i) => (
        <div
          key={i}
          className="h-9 animate-[mvshimmer_1.2s_ease-in-out_infinite] rounded-lg bg-elevated/60"
          style={{ animationDelay: `${i * 60}ms` }}
        />
      ))}
    </div>
  );
}

function CardGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {Array.from({ length: 15 }).map((_, i) => (
        <div
          key={i}
          className="flex animate-[mvshimmer_1.2s_ease-in-out_infinite] flex-col gap-2"
          style={{ animationDelay: `${i * 40}ms` }}
        >
          <div className="aspect-video w-full rounded-xl bg-elevated/60" />
          <div className="h-3 w-3/4 rounded bg-elevated/60" />
          <div className="h-2.5 w-1/2 rounded bg-elevated/40" />
        </div>
      ))}
    </div>
  );
}

const MVPICKER_KEYFRAMES = `
@keyframes mvpicker-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes mvshimmer {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 0.9; }
}
`;
