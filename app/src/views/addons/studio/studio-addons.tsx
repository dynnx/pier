import { inWholeOrder, partPlace } from "@/lib/addons-store/whole-order";
import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { ArrowUpDown, EyeOff, RefreshCw, Settings2 } from "lucide-react";
import { Button, MenuItem } from "@/components/studio";
import { groupInstalled, type InstalledGroup } from "@/lib/addons-store/installed-groups";
import type { ResolvedAddon } from "@/lib/addons-store/store";
import { useT, useUiLanguage } from "@/lib/i18n";
import { loadPluginKinds, pluginKinds } from "@/lib/plugins";
import { schedulePluginAutoCheck } from "@/lib/plugins/auto-check";
import { useSessionState } from "@/lib/session-state";
import { useSettings } from "@/lib/settings";
import { readLink, type SiteOffer } from "@/lib/video-sites/install";
import { nativeSiteFetch } from "@/lib/video-sites/native-fetch";
import { checkSiteVersions } from "@/lib/video-sites/sites";
import { installSite, loadSites, sitesSync, type InstalledSite } from "@/lib/video-sites/store";
import { useView } from "@/lib/view";
import { useContentDrag } from "@/lib/window-drag";
import {
  canRunPlugins,
  healthOf,
  usePluginData,
  type PluginItem,
} from "@/views/plugins/studio/shared";
import { PluginSettingsModal } from "@/views/settings/plugins-panel/plugin-settings-modal";
import { installErrorText } from "@/views/video-sites/copy";
import { OfferModal, SiteSettingsModal } from "@/views/video-sites/settings-tab";
import type { Tab } from "../addons-types";
import { About } from "../browse/about";
import { AddonWindow, useWindowOpeners } from "../browse/addon-window";
import { BrowsePage, type BrowseView } from "../browse/browse-page";
import { Dots } from "../browse/card";
import { AddonsHead } from "../browse/head";
import { ShowMenu } from "../browse/menus";
import { SearchBox } from "../browse/search";
import { alikeOf, useThings } from "../browse/things";
import { AddLinkDialog } from "./add-link";
import {
  groupLabel,
  InstalledList,
  installedLanguages,
  useInstalledRows,
  type AddonRow,
  type InstalledStatus,
} from "./installed";
import { PageColour } from "../browse/living";
import { ListPage } from "./list-page";
import { keyOfList, ReposSection } from "./repos-section";
import { StremioSection } from "./stremio-section";

const keyOf = (item: PluginItem) => `${item.adapter.kind}|${item.plugin.id}`;

/** The tabs along the top. The page's own tab says which a request from elsewhere meant. */
type Section = "installed" | "stremio" | "find" | "repos";
export type StudioAddonsSection = Section;
const sectionOf = (tab: Tab): Section =>
  tab === "installed" ? "installed" : tab === "discover" ? "stremio" : "find";
const tabOf = (section: Section): Tab =>
  section === "installed" ? "installed" : section === "find" ? "browse" : "discover";

function languageName(code: string, ui: string): string {
  try {
    return new Intl.DisplayNames([ui], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Every add-on Harbor can use, whatever app it was first made for, on one page. */
export function StudioAddons({
  active,
  covered,
  scrollRef,
  tab,
  leftOn,
  onTab,
  query,
  onQuery,
  installed,
  installedIds,
  authKey,
  onOpen,
  onUninstall,
  onUninstalled,
  onManage,
  onReorder,
  onAskAge,
  onAddStremio,
  onRefetch,
  showToast,
}: {
  /** The page is the one on screen, not one kept behind it. */
  active: boolean;
  /** The window of a Stremio add-on stands in front of it. */
  covered: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  tab: Tab;
  /** The tab this page was last on, for the way back from an add-on. */
  leftOn: RefObject<StudioAddonsSection | null>;
  onTab: (tab: Tab) => void;
  query: string;
  onQuery: (query: string) => void;
  installed: ResolvedAddon[];
  installedIds: Set<string>;
  authKey: string | null;
  onOpen: (id: string) => void;
  onUninstall: (r: ResolvedAddon, quiet?: boolean) => Promise<boolean>;
  /** After several went quietly. */
  onUninstalled: () => Promise<void>;
  onManage: (r: ResolvedAddon) => void;
  onReorder: () => void;
  onAskAge: () => void;
  onAddStremio: (url: string) => void;
  onRefetch: () => void;
  showToast: (
    kind: "ok" | "error",
    text: string,
    addon?: { id: string; name: string; logo?: string | null },
  ) => void;
}) {
  const t = useT();
  const { settings, update } = useSettings();
  const { openSettings } = useView();
  const contentDrag = useContentDrag();
  const runtime = canRunPlugins();
  const { plugins, repos } = usePluginData();
  const [filter, setFilter] = useSessionState<InstalledGroup | null>("addons.studio.filter", null);
  const [browsing, setBrowsing] = useState<BrowseView | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  /** The list whose page is open, by "<kind>|<address>". An add-on opened there stands over it. */
  const [listOpen, setListOpen] = useState<string | null>(null);
  useWindowOpeners();
  const [adding, setAdding] = useState<{ link?: string } | null>(null);
  // The tab this page was left on is kept beside it, for when it is built anew.
  const [section, setSection] = useState<Section>(() => leftOn.current ?? sectionOf(tab));
  useEffect(() => {
    leftOn.current = section;
  }, [section, leftOn]);
  const [language, setLanguage] = useSessionState("addons.studio.language", "");
  const [status, setStatus] = useSessionState<InstalledStatus>("addons.studio.status", "all");
  const ui = useUiLanguage();
  const [pluginSettings, setPluginSettings] = useState<string | null>(null);
  const [siteSettings, setSiteSettings] = useState<string | null>(null);
  const [siteOffer, setSiteOffer] = useState<SiteOffer | null>(null);
  const [checking, setChecking] = useState(false);
  // The whole app stands on the darker ground while this page is on screen, so that no edge shows
  // between the page and the menu beside it.
  useLayoutEffect(() => {
    if (!active) return;
    document.documentElement.dataset.addonsGround = "";
    return () => void delete document.documentElement.dataset.addonsGround;
  }, [active]);
  // Settings opens this page on Installed, whichever tab was last open.
  useEffect(() => {
    if (tab === "installed") setSection("installed");
  }, [tab]);

  useEffect(() => {
    if (!runtime) return;
    void loadPluginKinds();
    schedulePluginAutoCheck(settings.pluginsAutoCheck);
    if (settings.pluginsAutoCheck) void checkSiteVersions();
  }, [runtime, settings.pluginsAutoCheck]);

  const acceptSite = async (offer: SiteOffer) => {
    const site = await installSite(offer, Date.now());
    showToast("ok", t("Updated"), { id: site.id, name: site.config.name });
  };

  const updateSite = async (site: InstalledSite) => {
    try {
      const got = await readLink(site.configUrl, await loadSites(), nativeSiteFetch);
      // Without a site it replaces, the site was removed since the click.
      if (got.kind !== "offer" || !got.offer.replaces) return;
      // An update that asks for nothing new was already agreed to.
      if (!got.offer.newAddresses.length && got.offer.signature === site.signature)
        await acceptSite(got.offer);
      else setSiteOffer(got.offer);
    } catch (problem) {
      showToast("error", installErrorText(t, problem));
    }
  };

  const rows = useInstalledRows(installed, plugins, {
    onOpenAddon: onOpen,
    onManageAddon: onManage,
    onRemoveAddon: onUninstall,
    onOpenPlugin: (item) => setInfo(keyOf(item)),
    onPluginSettings: (item) => setPluginSettings(keyOf(item)),
    onSiteSettings: (site) => setSiteSettings(site.id),
    onUpdateSite: updateSite,
  });

  const things = useThings(rows, plugins, repos);
  // The free libraries are add-ons like the others, so they stand under Books.
  const everything: AddonRow[] = useMemo(
    () =>
      inWholeOrder(
        [
          // Sources and sites have a window like the rest, though nothing else opens it.
          ...rows.map((row) =>
            /^(source|site)\|/.test(row.key) ? { ...row, open: () => setInfo(row.key) } : row,
          ),
          ...things.mine
            .filter((mine) => mine.key.startsWith("free|"))
            .map((mine) => ({
              key: mine.key,
              name: mine.name,
              icon: mine.icon,
              covers: mine.covers,
              family: mine.family,
              about: mine.about,
              langs: mine.langs,
              on: true,
              open: () => setInfo(mine.key),
              remove: mine.remove,
              place: partPlace("free", mine.key.slice("free|".length)),
            })),
        ],
        (row) => row.place ?? null,
      ),
    [rows, things.mine],
  );
  const about = info ? things.find(info) : null;
  // The window goes with the page, and with an add-on that was removed.
  const stale = info !== null && (!about || !active);
  useEffect(() => {
    if (stale) setInfo(null);
  }, [stale]);
  const openList = listOpen ? repos.find((item) => keyOfList(item) === listOpen) : undefined;
  const staleList = listOpen !== null && (!openList || !active);
  useEffect(() => {
    if (staleList) setListOpen(null);
  }, [staleList]);
  const browseList = (url: string) => {
    setInfo(null);
    setListOpen(null);
    if (section !== "find") goTo("find");
    setBrowsing({ list: url });
  };
  const itemWithSettings = plugins.find((item) => keyOf(item) === pluginSettings);
  const siteWithSettings = sitesSync().find((site) => site.id === siteSettings);

  const languages = installedLanguages(everything)
    .map((value) => ({ value, label: languageName(value, ui) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  // A language nobody installed any more falls back to any.
  const shownLanguage = languages.some((l) => l.value === language) ? language : "";

  const groups = groupInstalled(everything);
  // A filter with nothing left behind it falls back to everything.
  const shownFilter = groups.some((group) => group.id === filter) ? filter : null;

  const toTop = () => scrollRef.current?.scrollTo({ top: 0 });
  const goTo = (next: Section) => {
    setSection(next);
    onTab(tabOf(next));
    setInfo(null);
    setListOpen(null);
    setBrowsing(null);
    toTop();
  };

  const checkForUpdates = async () => {
    setChecking(true);
    try {
      await Promise.allSettled([
        ...repos.map(({ repo, adapter }) => adapter.refreshRepo(repo.url)),
        checkSiteVersions({ force: true }),
      ]);
      const ready =
        pluginKinds()
          .flatMap((adapter) => adapter.plugins())
          .filter((plugin) => plugin.updateVersion).length +
        sitesSync().filter((site) => site.newVersion !== null).length;
      showToast(
        "ok",
        ready
          ? t(ready === 1 ? "{count} update available" : "{count} updates available", {
              count: ready,
            })
          : t("Everything is up to date."),
      );
    } finally {
      setChecking(false);
    }
  };

  const tabs: { id: Section; label: string }[] = [
    { id: "installed", label: t("Installed") },
    { id: "find", label: t("Browse") },
    { id: "stremio", label: t("Stremio") },
    ...(runtime ? [{ id: "repos" as const, label: t("Repositories") }] : []),
  ];
  const needsOne = plugins.some(({ plugin }) => healthOf(plugin) === "attention");

  return (
    <div className="ab-room">
      <PageColour />
      <div ref={scrollRef} className="flex-1 overflow-y-auto pb-24">
        <div {...contentDrag} className="mx-auto w-full max-w-[var(--studio-page-max)]">
          {!(section === "find" && browsing && "list" in browsing) && (
            <AddonsHead<Section>
              tabs={tabs}
              value={section}
              onChange={goTo}
              attention={needsOne ? "installed" : null}
              actions={
                <>
                  {section !== "find" && (
                    <Dots label={t("More")}>
                      {(close) => {
                        const pick = (action: () => void) => () => {
                          close();
                          action();
                        };
                        return (
                          <>
                            {runtime && (
                              <MenuItem
                                icon={<RefreshCw size={15} />}
                                label={t("Check for updates")}
                                disabled={checking}
                                onSelect={pick(() => void checkForUpdates())}
                              />
                            )}
                            {everything.length > 1 && (
                              <MenuItem
                                icon={<ArrowUpDown size={15} />}
                                label={t("Change the order addons are tried in")}
                                onSelect={pick(onReorder)}
                              />
                            )}
                            <MenuItem
                              icon={<EyeOff size={15} />}
                              label={t("Show adult add-ons")}
                              checked={!!settings.showAdultAddons}
                              onSelect={pick(() =>
                                settings.showAdultAddons
                                  ? update({ showAdultAddons: false })
                                  : onAskAge(),
                              )}
                            />
                            <MenuItem
                              icon={<Settings2 size={15} />}
                              label={t("Open in Settings")}
                              onSelect={pick(() => openSettings("plugins"))}
                            />
                          </>
                        );
                      }}
                    </Dots>
                  )}
                  <button type="button" className="ab-quiet" onClick={() => setAdding({})}>
                    {t("Add by link")}
                  </button>
                  <SearchBox
                    value={query}
                    onChange={onQuery}
                    label={t(section === "repos" ? "Search lists and add-ons" : "Search add-ons")}
                  />
                </>
              }
            />
          )}

          {section === "find" ? (
            <BrowsePage
              active={active}
              covered={
                covered || !!(about || adding || pluginSettings || siteSettings || siteOffer)
              }
              things={things}
              open={about?.key ?? null}
              onInfo={setInfo}
              repos={repos}
              query={query}
              onQuery={onQuery}
              view={browsing}
              onView={setBrowsing}
              onAdd={() => setAdding({})}
              installedIds={installedIds}
              onRepos={runtime ? () => goTo("repos") : undefined}
              onChanged={onRefetch}
              scrollRef={scrollRef}
            />
          ) : (
            <>
              {section === "stremio" ? (
                <StremioSection
                  query={query}
                  installedIds={installedIds}
                  allowAdult={!!settings.showAdultAddons}
                  authKey={authKey}
                  onOpen={onOpen}
                  onRefetch={onRefetch}
                  onAdd={() => setAdding({})}
                  onTop={toTop}
                />
              ) : section === "repos" ? (
                <ReposSection
                  repos={repos}
                  query={query}
                  stremioCount={installed.length}
                  onAdd={(link) => setAdding({ link })}
                  onStremio={() => goTo("stremio")}
                  onSiteSettings={(site) => setSiteSettings(site.id)}
                  onUpdateSite={updateSite}
                  onList={setListOpen}
                  showToast={(kind, text) => showToast(kind, text)}
                />
              ) : (
                <InstalledList
                  rows={everything}
                  filter={shownFilter}
                  search={query}
                  language={shownLanguage}
                  status={status}
                  onRemoved={onUninstalled}
                  showToast={(kind, text) => showToast(kind, text)}
                  onFindMore={
                    <Button variant="primary" onClick={() => goTo("find")}>
                      {t("Find more")}
                    </Button>
                  }
                  chips={
                    groups.length > 1 && (
                      <div
                        role="group"
                        aria-label={t("Filters")}
                        data-tv-nav-zone=""
                        className="ab-chips"
                      >
                        {[null, ...groups].map((group) => (
                          <button
                            key={group?.id ?? "all"}
                            type="button"
                            className="ab-chip"
                            aria-pressed={shownFilter === (group?.id ?? null)}
                            onClick={() => setFilter(group?.id ?? null)}
                          >
                            {group ? groupLabel(t, group.id) : t("All")}
                          </button>
                        ))}
                      </div>
                    )
                  }
                  tools={
                    <>
                      <ShowMenu
                        status={status}
                        onStatus={setStatus}
                        language={shownLanguage}
                        languages={languages}
                        onLanguage={setLanguage}
                      />
                      {everything.length > 1 && (
                        <button
                          type="button"
                          className="ab-quiet"
                          title={t("Change the order addons are tried in")}
                          onClick={onReorder}
                        >
                          {t("Reorder")}
                        </button>
                      )}
                    </>
                  }
                />
              )}
            </>
          )}
        </div>
      </div>
      {active && openList && (
        <AddonWindow page={listOpen!} label={openList.repo.name} onClose={() => setListOpen(null)}>
          <ListPage
            key={listOpen}
            item={openList}
            search={section === "repos" ? query : ""}
            onInfo={setInfo}
            canOpen={(key) => !!things.find(key)}
            onBrowse={browseList}
          />
        </AddonWindow>
      )}
      {active && about && (
        <AddonWindow
          page={about.key}
          label={(about.item ?? about.mine)!.name}
          onClose={() => setInfo(null)}
        >
          <About
            key={about.key}
            thing={about}
            plugin={plugins.find((item) => keyOf(item) === about.mine?.key)}
            hasList={(url) => repos.some(({ repo }) => repo.url === url)}
            onList={(url) => {
              setInfo(null);
              const from = repos.find(({ repo }) => repo.url === url);
              if (from) setListOpen(keyOfList(from));
            }}
            alike={alikeOf(about, things.all)}
            onInfo={setInfo}
          />
        </AddonWindow>
      )}
      {adding && (
        <AddLinkDialog
          initialLink={adding.link}
          onClose={() => setAdding(null)}
          onStremio={(url) => {
            setAdding(null);
            onAddStremio(url);
          }}
          onAdded={(text, name) => {
            setAdding(null);
            setFilter(null);
            onQuery("");
            // Adding from the lists tab stays there, where the new list shows up.
            // On Browse the new one lands among what the person has.
            if (section === "stremio" || section === "installed") goTo("installed");
            showToast("ok", text, { id: name, name });
          }}
          onList={(url) => {
            setAdding(null);
            onQuery("");
            if (section === "repos") return;
            goTo("find");
            setBrowsing({ list: url });
          }}
          onHeld={(repo) => {
            setAdding(null);
            setListOpen(`${repo.kind}|${repo.url}`);
          }}
        />
      )}
      {itemWithSettings && (
        <PluginSettingsModal
          plugin={itemWithSettings.plugin}
          adapter={itemWithSettings.adapter}
          onClose={() => setPluginSettings(null)}
        />
      )}
      {siteWithSettings && (
        <SiteSettingsModal
          key={siteWithSettings.id}
          site={siteWithSettings}
          onClose={() => setSiteSettings(null)}
        />
      )}
      {siteOffer && (
        <OfferModal
          offer={siteOffer}
          onClose={() => setSiteOffer(null)}
          onAccept={() => {
            setSiteOffer(null);
            acceptSite(siteOffer).catch((problem) =>
              showToast("error", installErrorText(t, problem)),
            );
          }}
        />
      )}
    </div>
  );
}
