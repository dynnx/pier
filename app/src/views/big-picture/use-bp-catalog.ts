import { useEffect, useMemo, useRef, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import type { HomeRow } from "@/views/home/home-types";
import {
  buildCinemetaRows,
  buildTmdbRows,
  isStreamingServiceRow,
  mergeRows,
} from "@/views/home/home-rows";
import { isAnimeRow } from "@/views/anime";
import { loadAddonRows, type AddonRow } from "@/lib/addons";
import { applyHomeRowCustomization } from "@/lib/home-customization";
import { bpHomeCacheLoad, bpHomeCacheSave } from "./bp-home-cache";
import { useBpExtraRows } from "./use-bp-extra-rows";
import { useBpTop10Base } from "./bp-top10-feed";
import { useAuth } from "@/lib/auth";
import { useChildOpen } from "@/lib/child-open";
import { useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { useHideAnimeRows } from "@/lib/anime-hide";
import { safeHomeRows } from "./bp-home-rows";

export type BpCatalog = {
  rows: HomeRow[];
  /** Every row there is under its own name, hidden ones too, in the order nobody changed. */
  all: HomeRow[];
  hero: Meta[];
  loading: boolean;
  failed: boolean;
};

type Built = { rows: HomeRow[]; hero: Meta[] };

const EMPTY: Built = { rows: [], hero: [] };
const NO_METAS: Meta[] = [];
const FIRST_RETRY_MS = 1500;
const LAST_RETRY_MS = 60_000;
let cache: { key: string; built: Built } | null = null;

// The add-ons are another list now. Home is often not on screen when that happens,
// so what was kept is dropped here and not in the hook.
const changed = new Set<() => void>();
if (typeof window !== "undefined") {
  const drop = () => {
    cache = null;
    for (const tell of changed) tell();
  };
  window.addEventListener("harbor:addons-changed", drop);
  window.addEventListener("harbor:nuvio-profile-changed", drop);
}

export function useBpCatalog(): BpCatalog {
  const { authKey, user } = useAuth();
  const { activeId } = useProfiles();
  const child = useChildOpen();
  const { settings } = useSettings();
  const extra = useBpExtraRows();

  // Whose Home it is belongs in the key: everybody has their own add-ons.
  const key = [
    settings.tmdbKey ? "tmdb" : "cinemeta",
    settings.homeMode ?? "",
    settings.region ?? "",
    settings.homeShowAllAddonRows ? "all" : "dedup",
    authKey ? (user?._id ?? "auth") : "anon",
    activeId ?? "",
    // A child's has other rows than were kept here before the profile was a child's.
    ...(child ? ["child"] : []),
  ].join(":");

  const primed = cache?.key === key ? cache.built : null;
  const [shown, setShown] = useState<{ key: string; built: Built } | null>(
    primed && { key, built: primed },
  );
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [addonsTick, setAddonsTick] = useState(0);
  const built = shown?.key === key ? shown.built : EMPTY;
  const failed = failedKey === key;
  const loading = shown?.key !== key && !failed;
  const shownKey = useRef<string | null>(null);
  shownKey.current = shown?.key ?? null;

  useEffect(() => {
    const tell = () => setAddonsTick((n) => n + 1);
    changed.add(tell);
    return () => {
      changed.delete(tell);
    };
  }, []);

  useEffect(() => {
    const show = (next: Built) => {
      setShown({ key, built: next });
      setFailedKey(null);
    };
    if (cache?.key === key) {
      show(cache.built);
      return;
    }
    let alive = true;
    let live = false;
    let running = false;
    let tries = 0;
    let timer: number | null = null;
    // Already on screen when only the add-ons changed: then it is replaced in one go.
    const refresh = shownKey.current === key;

    // Last session's shelves, drawn while this session's are still in flight.
    // A television kills the process between sessions, so the module cache
    // above is always cold on the boot that matters and the viewer used to
    // watch an empty screen for twenty seconds. Never allowed to land on top
    // of a live build that already finished.
    if (!refresh)
      void bpHomeCacheLoad(key).then((snap) => {
        if (alive && !live && snap) show(snap);
      });

    // The internet can come back minutes after the TV did, and nothing says so when
    // the Wi-Fi itself was there all along. The shelves on screen stay until then.
    const again = () => {
      timer = window.setTimeout(load, Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** tries++));
    };

    const load = async () => {
      if (running || live) return;
      running = true;
      if (timer != null) window.clearTimeout(timer);
      timer = null;
      try {
        if (cache?.key === key) {
          live = true;
          show(cache.built);
          return;
        }
        const classic = settings.homeMode === "classic";
        let base: Built = EMPTY;
        if (!classic) {
          base = settings.tmdbKey
            ? await buildTmdbRows(settings).catch(() => EMPTY)
            : await buildCinemetaRows().catch(() => EMPTY);
        }
        if (base.rows.length === 0) base = await buildCinemetaRows().catch(() => EMPTY);
        if (!alive) return;

        const merged = { rows: mergeRows(base.rows, []), hero: base.hero };
        // An empty build is a failure, and a kept one would never be tried again.
        if (merged.rows.length > 0) {
          live = true;
          if (!refresh) {
            cache = { key, built: merged };
            show(merged);
            void bpHomeCacheSave(key, merged);
          }
        }

        const dedup = classic ? false : !settings.homeShowAllAddonRows;
        const addons = await loadAddonRows(authKey, { dedup }).catch(() => [] as AddonRow[]);
        if (!alive) return;
        const usable = classic
          ? addons
          : addons.filter((a) => !isAnimeRow(a) && !isStreamingServiceRow(a.name));
        const withAddons = { rows: mergeRows(base.rows, usable, { dedup }), hero: base.hero };
        if (withAddons.rows.length === 0) {
          setFailedKey(key);
          again();
          return;
        }
        // Only the add-ons are there. More is asked for a few times before that is all.
        if (base.rows.length === 0 && tries < 3) {
          if (shownKey.current !== key) show(withAddons);
          again();
          return;
        }
        live = true;
        if (addons.length === 0 && !refresh) return;
        cache = { key, built: withAddons };
        show(withAddons);
        void bpHomeCacheSave(key, withAddons);
      } catch {
        if (alive && !live) {
          setFailedKey(key);
          again();
        }
      } finally {
        running = false;
      }
    };
    void load();
    window.addEventListener("online", load);

    return () => {
      alive = false;
      if (timer != null) window.clearTimeout(timer);
      window.removeEventListener("online", load);
    };
  }, [key, authKey, addonsTick]);

  const every = useMemo(() => {
    const seen = new Set<string>();
    const all: HomeRow[] = [];
    for (const row of [...extra.before, ...built.rows, ...extra.after]) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      all.push(row);
    }
    return all;
  }, [extra.before, extra.after, built.rows]);

  const all = useHideAnimeRows(every);
  const rows = useMemo(
    () => applyHomeRowCustomization(all, safeHomeRows(settings.homeRows), false),
    [all, settings.homeRows],
  );
  // Desktop takes its top ten off the first home row (views/home.tsx). Nothing in
  // the TV shell ever did, so isTop10 was permanently false and the top-ten mark
  // could not appear on Home however the user had it set. Keyed on the ids so a
  // late addon merge does not hand the store a new array of the same titles.
  const lead = rows[0]?.metas.slice(0, 10) ?? NO_METAS;
  const leadKey = lead.map((m) => m.id).join("|");
  const top10 = useMemo(() => lead, [leadKey]);
  useBpTop10Base(top10);

  return { rows, all, hero: built.hero, loading, failed };
}
