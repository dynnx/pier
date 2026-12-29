import { Check, ChevronRight, Library, Sparkles, Star, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AgeGateModal } from "@/components/age-gate-modal";
import { HarborLoader } from "@/components/harbor-loader";
import { loadErrorText } from "@/lib/load-error";
import { useScrollMemory, useView } from "@/lib/view";
import { useSessionState } from "@/lib/session-state";
import { useSettings } from "@/lib/settings";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { useT } from "@/lib/i18n";
import { AddonsMosaicBackdrop } from "@/components/addons-mosaic-backdrop";
import { useAddonsCatalog, type ResolvedAddon } from "@/lib/addons-store/store";
import { useCategories } from "@/lib/providers/stremio-addons";
import { prefetchTopAddonLogos } from "@/lib/providers/addon-logo-prefetch";
import { relatedAddons, recommendedAddons } from "@/lib/addons-store/recommend";
import { loadDisplayOrder } from "@/lib/addons-store/reorder";
import {
  fetchManifestAt,
  installAddon,
  installFromUrl,
  loadInstalled,
  NotRemovedError,
  sendRemovals,
  uninstallAddon,
} from "@/lib/addon-store";
import { PlainError } from "@/lib/addons-store/bulk-remove";
import { useAuth } from "@/lib/auth";
import { pastBackHandlers } from "@/lib/back-intercept";
import streamsIcon from "@/assets/category/streams.svg";
import catalogsIcon from "@/assets/category/catalogs.svg";
import subtitlesIcon from "@/assets/category/subtitles.svg";
import animeIcon from "@/assets/category/anime.svg";
import sportsIcon from "@/assets/category/sports.svg";
import livetvIcon from "@/assets/category/livetv.svg";
import toolsIcon from "@/assets/category/tools.svg";
import adultIcon from "@/assets/category/adult.svg";
import { AddByUrlBar } from "./addons/add-by-url-bar";
import { AddonDetail } from "./addons/addon-detail";
import { AddonWindow } from "./addons/browse/addon-window";
import { AddonInstallModal } from "./addons/install-modal";
import { OrganizeAddonsPage } from "./addons/organize/page";
import { consumeAddonsTab, type Tab, type ToastInfo } from "./addons/addons-types";
import { COMMUNITY_KINDS } from "@/lib/addons-store/community-lists";
import { BrowsePane } from "./addons/browse-pane";
import { CommunityBrowser } from "./addons/community/community-browser";
import { DiscoverPane } from "./addons/discover-pane";
import { ScrollToTop } from "./addons/scroll-to-top";
import { InstalledPane } from "./addons/installed-pane";
import { SearchBar } from "./addons/search-bar";
import { StudioAddons, type StudioAddonsSection } from "./addons/studio/studio-addons";
import type { InstallOutcome } from "./addons/addon-detail";
import { InFront } from "./addons/browse/living";
import { Toaster } from "./addons/toaster";

export { requestAddonsTab } from "./addons/addons-types";

void streamsIcon;
void catalogsIcon;
void subtitlesIcon;
void animeIcon;
void sportsIcon;
void livetvIcon;
void toolsIcon;
void adultIcon;

type BrowseModeId = "top" | "new" | "rising";

const BROWSE_MODES: Array<{
  id: BrowseModeId;
  label: string;
  sub: string;
  Icon: typeof Star;
}> = [
  { id: "top", label: "Top rated", sub: "By community stars", Icon: Star },
  {
    id: "rising",
    label: "Top rising",
    sub: "Most starred in 24 hours",
    Icon: TrendingUp,
  },
  {
    id: "new",
    label: "Just added",
    sub: "Freshest on stremio-addons.net",
    Icon: Sparkles,
  },
];

void Library;

/** How long the page waits for Stremio after several went. */
const SEND_WAIT_MS = 3000;
const NOTHING_GONE: ReadonlySet<string> = new Set();

export function AddonsView({ active = true }: { active?: boolean }) {
  const t = useT();
  const { settings, update } = useSettings();
  const { authKey } = useAuth();
  const { byId, installedIds, installedAddons, loading, refetch } = useAddonsCatalog(
    settings.showAdultAddons,
  );
  const { addonDetailId, openAddonDetail, goBack } = useView();
  const studio = useIsStudio();
  // Both looks open on Browse, though Installed is the tab before it.
  const [tab, setTab] = useState<Tab>(() => consumeAddonsTab() ?? "browse");
  const studioSection = useRef<StudioAddonsSection | null>(null);

  useEffect(() => {
    void prefetchTopAddonLogos();
    void import("@/lib/providers/stremio-addons-index").then((m) =>
      m.ensureCommunityIndex().catch(() => undefined),
    );
  }, []);
  const [categoryFilter, setCategoryFilter] = useSessionState<string | null>(
    "addons.category",
    null,
  );
  const [browseMode, setBrowseMode] = useSessionState<BrowseModeId>("addons.browseMode", "top");
  const saCategories = useCategories();
  const [filtersOpen, setFiltersOpen] = useSessionState("addons.filtersOpen", true);
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollMemory("addons", scrollRef, active);

  const didMountScrollRef = useRef(false);
  useEffect(() => {
    if (!didMountScrollRef.current) {
      didMountScrollRef.current = true;
      return;
    }
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [tab, categoryFilter]);
  useEffect(() => {
    if (!settings.showAdultAddons && categoryFilter === "nsfw") setCategoryFilter(null);
  }, [settings.showAdultAddons, categoryFilter]);
  const [query, setQuery] = useSessionState("addons.query", "");
  useEffect(() => {
    if (!active) return;
    const requested = consumeAddonsTab();
    if (!requested) return;
    // Settings can reopen this still-mounted page. Explicit Manage navigation
    // should show the full collection rather than a previous catalog search.
    setTab(requested);
    setQuery("");
    setCategoryFilter(null);
  }, [active]);
  const goToCategory = (cat: string) => {
    setCategoryFilter(cat);
    setTab("browse");
  };
  const [ageGateOpen, setAgeGateOpen] = useState(false);
  const [toast, setToast] = useState<ToastInfo | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [installModal, setInstallModal] = useState<
    | { kind: "install"; url: string }
    | {
        kind: "manage";
        existing: {
          id: string;
          name: string;
          logo?: string | null;
          transportUrl: string;
        };
      }
    | null
  >(null);
  const [reorderOpen, setReorderOpen] = useState(false);
  const wentQuietly = useRef(new Set<string>());
  /** Taken off, while the page still has the list from before. */
  const [gone, setGone] = useState(NOTHING_GONE);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void import("@/lib/deep-link").then(
      ({ onDeepLinkInstall, consumePendingDeepLink, clearPendingDeepLink }) => {
        const pending = consumePendingDeepLink();
        if (pending && !window.__harborInstallerOpen) {
          setInstallModal({ kind: "install", url: pending });
        }
        unlisten = onDeepLinkInstall((rawUrl) => {
          if (window.__harborInstallerOpen) return;
          clearPendingDeepLink();
          setInstallModal({ kind: "install", url: rawUrl });
        });
      },
    );
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const onChange = () => refetch();
    window.addEventListener("harbor:addons-changed", onChange);
    return () => window.removeEventListener("harbor:addons-changed", onChange);
  }, [refetch]);

  const showToast = (
    kind: "ok" | "error",
    text: string,
    addon?: { id: string; name: string; logo?: string | null },
  ) => {
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    setToast({ kind, text, addon });
    toastTimerRef.current = window.setTimeout(() => setToast(null), kind === "error" ? 5000 : 3000);
  };
  useEffect(
    () => () => {
      if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  const allAddons = useMemo(() => [...byId.values()], [byId]);

  const installed = useMemo(() => {
    const seq = [...loadDisplayOrder(), ...loadInstalled().map((e) => e.transportUrl)];
    const rank = new Map<string, number>();
    seq.forEach((url, i) => {
      if (!rank.has(url)) rank.set(url, i);
    });
    return installedAddons
      .filter((a) => !gone.has(a.transportUrl))
      .sort(
        (a, b) =>
          (rank.get(a.transportUrl) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(b.transportUrl) ?? Number.MAX_SAFE_INTEGER),
      );
  }, [installedAddons, gone]);
  // The list was read anew, without them.
  useEffect(() => setGone(NOTHING_GONE), [installedAddons]);
  const trimmedQuery = query.trim();
  useEffect(() => {
    if (trimmedQuery.length > 0 && tab !== "installed") setTab("browse");
  }, [trimmedQuery, tab]);

  /** Whether it is there now. */
  const onInstall = async (r: ResolvedAddon): Promise<InstallOutcome> => {
    try {
      let manifest = r.manifest ?? null;
      if (!manifest?.behaviorHints) {
        manifest = await fetchManifestAt(r.transportUrl).catch(() => manifest);
      }
      const hints = manifest?.behaviorHints;
      if (hints?.configurable === true || hints?.configurationRequired === true) {
        openAddonDetail(manifest?.id ?? r.manifest?.id ?? r.curated?.id ?? r.transportUrl);
        return "set-up";
      }
      const addon = await installAddon(
        manifest?.id ?? r.manifest?.id ?? r.curated?.id ?? "",
        r.transportUrl,
      );
      window.dispatchEvent(
        new CustomEvent("harbor:addons-changed", {
          detail: { id: addon.manifest.id, installed: true },
        }),
      );
      refetch();
      showToast("ok", t("Installed"), {
        id: addon.manifest.id,
        name: addon.manifest.name,
        logo: addon.manifest.logo ?? r.manifest?.logo ?? null,
      });
      return "added";
    } catch (e) {
      const msg = loadErrorText(e, t("Install failed."));
      console.warn("[addons] install failed", e);
      showToast("error", msg);
      return "failed";
    }
  };
  const onInstallUrl = async (rawUrl: string): Promise<string | null> => {
    try {
      const result = await installFromUrl(rawUrl);
      window.dispatchEvent(
        new CustomEvent("harbor:addons-changed", {
          detail: { id: result.addon.manifest.id, installed: true },
        }),
      );
      refetch();
      showToast(
        "ok",
        result.replaced
          ? t("Updated")
          : result.syncedToStremio
            ? t("Installed")
            : t("Installed locally"),
        {
          id: result.addon.manifest.id,
          name: result.addon.manifest.name,
          logo: result.addon.manifest.logo ?? null,
        },
      );
      return result.addon.manifest.id;
    } catch (e) {
      const msg = loadErrorText(e, t("Install failed."));
      console.warn("[addons] installFromUrl failed", e);
      showToast("error", msg);
      return null;
    }
  };
  /** Whether it is gone now. Quiet when it is one of several: those are told of together. */
  const onUninstall = async (r: ResolvedAddon, quiet = false): Promise<boolean> => {
    const id = r.manifest?.id ?? r.curated?.id;
    if (!id) return false;
    try {
      // Whose it is isn't known until the list is read.
      if (loading && !installedAddons.length)
        throw new NotRemovedError("Couldn't remove. Try again.");
      await uninstallAddon(id, r.transportUrl, {
        oneOfSeveral: quiet,
        elsewhere: installedAddons.find((a) => a.transportUrl === r.transportUrl)?.elsewhere,
      });
      if (quiet) {
        wentQuietly.current.add(r.transportUrl);
        return true;
      }
      window.dispatchEvent(
        new CustomEvent("harbor:addons-changed", {
          detail: { id, installed: false },
        }),
      );
      refetch();
      showToast("ok", t("Removed"), {
        id,
        name: r.manifest?.name ?? id,
        logo: r.manifest?.logo ?? null,
      });
      return true;
    } catch (e) {
      console.warn("[addons] uninstall failed", e);
      const why = t(e instanceof NotRemovedError ? e.message : "Couldn't remove. Try again.");
      if (quiet) throw new PlainError(why);
      showToast("error", why);
      return false;
    }
  };

  /** The page and the account hear of all that went quietly at once, not of each. */
  const onUninstalled = async () => {
    if (!wentQuietly.current.size) return;
    setGone(new Set(wentQuietly.current));
    wentQuietly.current.clear();
    const tell = () => {
      window.dispatchEvent(
        new CustomEvent("harbor:addons-changed", { detail: { installed: false } }),
      );
      refetch();
    };
    let late = false;
    const sent = sendRemovals()
      .catch((e) => console.warn("[addons] the account still has what was removed", e))
      .then(() => {
        if (late) tell();
      });
    // A Stremio that doesn't answer is told later; nobody waits for it here.
    await Promise.race([sent, new Promise((done) => setTimeout(done, SEND_WAIT_MS))]);
    late = true;
    tell();
  };

  // Only the add-on closes, not the assistant or the queue that happens to be open beside it.
  const leaveDetail = () => pastBackHandlers(goBack);
  const detail = addonDetailId ? (
    <RemoteOrLocalDetail
      addonDetailId={addonDetailId}
      local={byId.get(addonDetailId)}
      installedIds={installedIds}
      allAddons={allAddons}
      onOpen={openAddonDetail}
      onInstall={onInstall}
      onUninstall={onUninstall}
      onInstallUrl={onInstallUrl}
      showToast={showToast}
      onCancel={leaveDetail}
      toast={studio ? null : toast}
    />
  ) : null;
  // The studio page stays under it, out of focus, so closing it finds the same place again.
  if (detail && !studio) return detail;

  const onManage = (r: ResolvedAddon) => {
    const id = r.manifest?.id ?? r.curated?.id;
    if (!id) return;
    setInstallModal({
      kind: "manage",
      existing: {
        id,
        name: r.manifest?.name ?? id,
        logo: r.manifest?.logo ?? null,
        transportUrl: r.transportUrl,
      },
    });
  };

  const ageGate = (
    <AgeGateModal
      open={ageGateOpen}
      onClose={() => setAgeGateOpen(false)}
      onPass={() => update({ showAdultAddons: true })}
    />
  );
  const overlays = (
    <>
      <Toaster toast={toast} />
      {installModal && (
        <AddonInstallModal
          mode={installModal}
          onClose={() => setInstallModal(null)}
          onInstall={async (rawUrl, opts) => {
            try {
              const result = await installFromUrl(rawUrl, opts);
              refetch();
              showToast(
                "ok",
                result.replaced
                  ? t("Updated")
                  : result.syncedToStremio
                    ? t("Installed")
                    : t("Installed locally"),
                {
                  id: result.addon.manifest.id,
                  name: result.addon.manifest.name,
                  logo: result.addon.manifest.logo ?? null,
                },
              );
              return { replaced: result.replaced, addon: result.addon };
            } catch (e) {
              const msg = loadErrorText(e, t("Install failed."));
              showToast("error", msg);
              return null;
            }
          }}
        />
      )}
      {reorderOpen && (
        <OrganizeAddonsPage
          authKey={authKey}
          onClose={() => setReorderOpen(false)}
          onSaved={(scope) => {
            setReorderOpen(false);
            window.dispatchEvent(
              new CustomEvent("harbor:addons-changed", {
                detail: { reordered: true },
              }),
            );
            showToast(
              "ok",
              scope === "cloud"
                ? t("Addon order synced to your Stremio account")
                : t("Addon order saved on this device"),
            );
          }}
        />
      )}
    </>
  );

  if (studio)
    return (
      <main data-tv-chrome-offset className="relative flex h-full flex-col overflow-hidden">
        {ageGate}
        <InFront.Provider value={active}>
          <StudioAddons
            active={active}
            covered={!!detail}
            scrollRef={scrollRef}
            tab={tab}
            leftOn={studioSection}
            onTab={setTab}
            query={query}
            onQuery={setQuery}
            installed={installed}
            installedIds={installedIds}
            authKey={authKey}
            onOpen={openAddonDetail}
            onUninstall={onUninstall}
            onUninstalled={onUninstalled}
            onManage={onManage}
            onReorder={() => setReorderOpen(true)}
            onAskAge={() => setAgeGateOpen(true)}
            onAddStremio={(url) => setInstallModal({ kind: "install", url })}
            onRefetch={refetch}
            showToast={showToast}
          />
        </InFront.Provider>
        {active && detail && (
          <AddonWindow
            label={byId.get(addonDetailId!)?.manifest?.name ?? t("Add-ons")}
            page={addonDetailId ?? undefined}
            onClose={leaveDetail}
          >
            {detail}
          </AddonWindow>
        )}
        {overlays}
      </main>
    );

  return (
    <main data-tv-chrome-offset className="relative flex h-full flex-col overflow-hidden">
      {tab === "discover" && <AddonsMosaicBackdrop />}
      {ageGate}
      <header className="shrink-0 px-[var(--page-x,3rem)] pt-20 pb-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <nav className="flex flex-wrap items-center gap-1">
            {(["installed", "browse", "discover"] as Tab[]).map((tabId) => {
              const active = tab === tabId;
              if (tabId === "installed") {
                return (
                  <button
                    key={tabId}
                    onClick={() => setTab(tabId)}
                    className={`flex h-12 items-center gap-2 rounded-full px-4 text-[14px] font-semibold transition-colors ${
                      active
                        ? "bg-ink text-canvas"
                        : "text-ink-muted hover:bg-elevated hover:text-ink"
                    }`}
                  >
                    <Check size={15} strokeWidth={2.6} className={active ? "" : "text-accent"} />
                    <span>{t("Installed")}</span>
                    <span
                      className={`min-w-[1.5rem] rounded-full px-1.5 py-0.5 text-[11.5px] font-bold tabular-nums ${
                        active ? "bg-canvas/15 text-canvas" : "bg-edge text-ink-muted"
                      }`}
                    >
                      {installed.length}
                    </span>
                  </button>
                );
              }
              const btn = (
                <button
                  onClick={() => {
                    setTab(tabId);
                    if (tabId === "browse") setCategoryFilter(null);
                  }}
                  className={`flex h-12 items-center rounded-full px-5 text-[14px] font-semibold transition-colors ${
                    active
                      ? "bg-ink text-canvas"
                      : "text-ink-muted hover:bg-elevated hover:text-ink"
                  }`}
                >
                  {tabId === "discover" ? t("Discover") : t("Browse")}
                </button>
              );
              if (tabId === "discover") {
                return (
                  <div key={tabId} className="group relative">
                    {btn}
                    <div className="pointer-events-none invisible absolute start-0 top-full z-50 mt-2 w-80 rounded-xl border border-edge-soft bg-elevated/95 px-4 py-3 text-[12.5px] leading-relaxed text-ink-muted opacity-0 shadow-xl backdrop-blur-md transition duration-150 group-hover:visible group-hover:opacity-100">
                      {t(
                        "Popular community addons ranked by the public directory's stars. Install anything else by URL on the Browse tab.",
                      )}
                    </div>
                  </div>
                );
              }
              return <span key={tabId}>{btn}</span>;
            })}
          </nav>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="min-w-0 max-w-72 flex-1">
              <SearchBar value={query} onChange={setQuery} />
            </div>
            <div className="min-w-0 flex-[1.4]">
              <AddByUrlBar
                onSubmit={async (raw) => {
                  setInstallModal({ kind: "install", url: raw });
                }}
                compact
              />
            </div>
            <button
              onClick={() => {
                if (settings.showAdultAddons) {
                  update({ showAdultAddons: false });
                } else {
                  setAgeGateOpen(true);
                }
              }}
              title={settings.showAdultAddons ? t("Hide adult addons") : t("Show adult addons")}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-semibold uppercase tracking-[0.14em] transition-colors ${
                settings.showAdultAddons
                  ? "border-ink bg-ink/10 text-ink"
                  : "border-edge-soft text-ink-subtle hover:border-edge hover:text-ink-muted"
              }`}
            >
              <span
                className={`flex h-3 w-3 items-center justify-center rounded-sm border ${
                  settings.showAdultAddons ? "border-ink bg-ink" : "border-edge"
                }`}
              >
                {settings.showAdultAddons && (
                  <svg
                    width="8"
                    height="8"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    className="text-canvas"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </span>
              <span>{t("Adult")}</span>
            </button>
            {tab === "browse" && (
              <button
                onClick={() => setFiltersOpen((v) => !v)}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-edge-soft px-3 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-subtle transition-colors hover:border-edge hover:text-ink-muted"
              >
                <ChevronRight
                  size={13}
                  strokeWidth={2.4}
                  className={`transition-transform duration-300 ${filtersOpen ? "rotate-90" : "-rotate-90"}`}
                />
                {filtersOpen ? t("Hide") : t("Filters")}
              </button>
            )}
          </div>
        </div>
        {tab === "browse" && (
          <div
            className={`grid transition-[grid-template-rows,opacity,margin-top] duration-300 ease-out ${
              filtersOpen ? "mt-4 grid-rows-[1fr] opacity-100" : "mt-0 grid-rows-[0fr] opacity-0"
            }`}
          >
            <div className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 pb-1">
                <button
                  onClick={() => setCategoryFilter(null)}
                  className={`flex h-10 items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold transition-colors ${
                    categoryFilter == null
                      ? "bg-ink text-canvas"
                      : "bg-elevated/40 text-ink-muted ring-1 ring-edge-soft/60 hover:bg-elevated/70 hover:text-ink"
                  }`}
                >
                  {t("All")}
                </button>
                {saCategories
                  .filter((c) => settings.showAdultAddons || c.slug !== "nsfw")
                  .map((c) => {
                    const active = categoryFilter === c.slug;
                    return (
                      <button
                        key={c.slug}
                        onClick={() => setCategoryFilter(c.slug)}
                        className={`flex h-10 items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold transition-colors ${
                          active
                            ? "bg-ink text-canvas"
                            : "bg-elevated/40 text-ink-muted ring-1 ring-edge-soft/60 hover:bg-elevated/70 hover:text-ink"
                        }`}
                      >
                        <span>{c.name}</span>
                      </button>
                    );
                  })}
                <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-edge-soft" />
                {BROWSE_MODES.map((m) => {
                  const active = browseMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setBrowseMode(m.id)}
                      title={t(m.sub)}
                      className={`flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors ${
                        active
                          ? "bg-ink text-canvas"
                          : "bg-elevated/40 text-ink-muted ring-1 ring-edge-soft/60 hover:bg-elevated/70 hover:text-ink"
                      }`}
                    >
                      <m.Icon size={13} strokeWidth={2.4} className={active ? "" : "text-accent"} />
                      {t(m.label)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </header>

      <ScrollToTop scrollRef={scrollRef} />

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-[var(--page-x,3rem)] pb-20 pt-6">
        {loading && allAddons.length === 0 ? (
          <div className="flex h-full items-center justify-center py-24">
            <HarborLoader size="lg" caption={t("Loading the catalog")} keyed />
          </div>
        ) : tab === "discover" ? (
          <DiscoverPane
            installedIds={installedIds}
            onOpen={openAddonDetail}
            onCategorySelect={goToCategory}
            authKey={authKey}
            onRefetch={refetch}
          />
        ) : tab === "browse" ? (
          <div className="flex flex-col gap-10">
            {!categoryFilter && (
              <CommunityBrowser place="addons" kinds={COMMUNITY_KINDS} search={trimmedQuery} />
            )}
            <section className="flex flex-col gap-5">
              {!categoryFilter && (
                <h2 className="text-[20px] font-semibold leading-7 text-ink">
                  {t("Community add-ons")}
                </h2>
              )}
              <BrowsePane
                mode={browseMode}
                category={trimmedQuery ? null : categoryFilter}
                search={trimmedQuery || null}
                allowAdult={settings.showAdultAddons}
                installedIds={installedIds}
                onOpen={openAddonDetail}
                onRefetch={refetch}
              />
            </section>
          </div>
        ) : (
          <InstalledPane
            installed={installed}
            search={trimmedQuery || null}
            onOpen={openAddonDetail}
            onUninstall={onUninstall}
            onReorder={() => setReorderOpen(true)}
            onManage={onManage}
          />
        )}
      </div>
      {overlays}
    </main>
  );
}

function RemoteOrLocalDetail({
  addonDetailId,
  local,
  installedIds,
  allAddons,
  onOpen,
  onInstall,
  onUninstall,
  onInstallUrl,
  showToast,
  onCancel,
  toast,
}: {
  addonDetailId: string;
  local: ResolvedAddon | undefined;
  installedIds: Set<string>;
  allAddons: ResolvedAddon[];
  onOpen: (id: string) => void;
  onInstall: (r: ResolvedAddon) => Promise<InstallOutcome>;
  onUninstall: (r: ResolvedAddon) => Promise<boolean>;
  onInstallUrl: (rawUrl: string) => Promise<string | null>;
  showToast: (kind: "ok" | "error", text: string) => void;
  onCancel: () => void;
  toast: ToastInfo | null;
}) {
  const [remote, setRemote] = useState<ResolvedAddon | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (local) return;
    let cancelled = false;
    setRemote(null);
    setFailed(false);
    (async () => {
      const { recallPendingAddon } = await import("@/lib/addons-store/pending-detail");
      const carried = recallPendingAddon(addonDetailId);
      if (carried) {
        const manifest =
          (carried.manifest as ResolvedAddon["manifest"] | null) ??
          ((await fetchManifestAt(carried.manifestUrl).catch(() => null)) as
            | ResolvedAddon["manifest"]
            | null);
        if (cancelled) return;
        if (manifest) {
          setRemote({
            manifest,
            transportUrl: carried.manifestUrl,
            source: "community",
            installed: installedIds.has(addonDetailId),
          });
          return;
        }
      }
      const { communityForLoose, ensureCommunityIndex } =
        await import("@/lib/providers/stremio-addons-index");
      await ensureCommunityIndex().catch(() => undefined);
      const community = communityForLoose(addonDetailId);
      if (!community) {
        if (!cancelled) setFailed(true);
        return;
      }
      const { getAddon } = await import("@/lib/providers/stremio-addons");
      try {
        const d = await getAddon(community.slug);
        if (cancelled) return;
        const synthetic: ResolvedAddon = {
          manifest: d.manifest as ResolvedAddon["manifest"],
          transportUrl: d.manifestUrl,
          source: "community",
          installed: installedIds.has(addonDetailId),
        };
        setRemote(synthetic);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [addonDetailId, local, installedIds]);

  useEffect(() => {
    if (!local && failed) onCancel();
  }, [local, failed, onCancel]);

  const resolved = local ?? remote;
  const recs = useMemo(() => {
    if (!resolved)
      return {
        related: [] as ResolvedAddon[],
        recommended: [] as ResolvedAddon[],
      };
    const related = relatedAddons(resolved, allAddons, 8);
    const exclude = new Set(related.map((r) => r.manifest?.id ?? r.curated?.id ?? r.transportUrl));
    exclude.add(addonDetailId);
    const recommended = recommendedAddons(resolved, allAddons, installedIds, exclude, 8);
    return { related, recommended };
  }, [resolved, allAddons, installedIds, addonDetailId]);
  if (!resolved) {
    return (
      <main className="flex h-full items-center justify-center bg-canvas">
        <HarborLoader />
      </main>
    );
  }
  return (
    <>
      <AddonDetail
        key={addonDetailId}
        resolved={resolved}
        related={recs.related}
        recommended={recs.recommended}
        installedIds={installedIds}
        onOpen={onOpen}
        onInstall={() => onInstall(resolved)}
        onInstallAddon={onInstall}
        onUninstall={() => onUninstall(resolved)}
        onInstallUrl={onInstallUrl}
        showToast={showToast}
      />
      <Toaster toast={toast} />
    </>
  );
}
