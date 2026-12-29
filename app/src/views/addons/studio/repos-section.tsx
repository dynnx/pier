import { useMemo, useRef, useState } from "react";
import { Copy, Package, Plus, RefreshCw, Settings2, Trash2 } from "lucide-react";
import { Button, EmptyState, MenuItem, MenuLabel, Toggle } from "@/components/studio";
import { COMMUNITY_LISTS } from "@/lib/addons-store/community-lists";
import {
  coversOfPlugin,
  familyOfFormat,
  type AddonCover,
  type AddonFamily,
} from "@/lib/addons-store/link-kind";
import { PlainError } from "@/lib/addons-store/bulk-remove";
import { relativeTime } from "@/lib/dates";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { normalizeRepoUrl, repoUrlCandidates } from "@/lib/streams/plugins/manifest";
import { checkSiteVersions, useInstalledSites } from "@/lib/video-sites/sites";
import { removeSite, type InstalledSite } from "@/lib/video-sites/store";
import {
  Spinner,
  canRunPlugins,
  useArm,
  useRunner,
  type RepoItem,
} from "@/views/plugins/studio/shared";
import { AppIcon } from "../browse/app-icon";
import { Dots } from "../browse/card";
import { ListWall, useListLook } from "../browse/list-look";
import { isListBusy, useListRunner, workOnList } from "../browse/list-work";
import { Arrows, useScroller } from "../browse/scroller";
import { useNear } from "../browse/tile-picture";
import {
  SelectBar,
  SelectButton,
  Tick,
  TickHit,
  useSelecting,
  type Choice,
  type Selecting,
} from "./select";
import { COVERS, coversText, familyLabel, hostOf, placeOf, type T } from "./words";

/** The families, in the order their lists stand on the page. */
const FAMILIES: AddonFamily[] = [
  "stremio",
  "script",
  "seanime",
  "sora",
  "android",
  "aidoku",
  "mangayomi",
  "lnreader",
  "grayjay",
  "harbor",
];

/** A list's family is its own format's, else that of what is in it. */
export const familyOfRepo = (repo: RepoItem["repo"]): AddonFamily => {
  const own = familyOfFormat(repo.format);
  if (own !== "harbor" || !repo.entries.length) return own;
  return familyOfFormat(repo.entries[0].format);
};

export const knownList = (url: string) =>
  COMMUNITY_LISTS.find(
    (list) => list.url === url || repoUrlCandidates(normalizeRepoUrl(list.url)).includes(url),
  );

export const keyOfList = ({ repo }: RepoItem) => `${repo.kind}|${repo.url}`;
const keyOfSite = (site: InstalledSite) => `site|${site.id}`;

/** What goes when the list goes. Its own count is of what it offers, and two lists can offer the
 * same add-on; a list also keeps no count of what it no longer offers. */
const installedFrom = ({ repo, adapter }: RepoItem) =>
  adapter.plugins().filter((plugin) => plugin.repoUrl === repo.url);

type ListChoice = Choice & { site: boolean; addons: number };

/**
 * Every list of add-ons the user added, from every family Pier can run, side by side and in the
 * order of the families. Each has a page of its own. Video sites come one link each, so
 * they are listed as they are. Stremio add-ons have no lists, so they only point to their own tab.
 */
export function ReposSection({
  repos,
  query,
  stremioCount,
  onAdd,
  onStremio,
  onSiteSettings,
  onUpdateSite,
  onList,
  showToast,
}: {
  repos: RepoItem[];
  query: string;
  stremioCount: number;
  /** Opens the link box, filled in when a link is given. */
  onAdd: (link?: string) => void;
  onStremio: () => void;
  onSiteSettings: (site: InstalledSite) => void;
  onUpdateSite: (site: InstalledSite) => Promise<void>;
  /** Opens the page of one list, by "<kind>|<address>". */
  onList: (key: string) => void;
  showToast: (kind: "ok" | "error", text: string) => void;
}) {
  const t = useT();
  const { settings, update } = useSettings();
  const runtime = canRunPlugins();
  const sites = useInstalledSites();
  const [family, setFamily] = useState<AddonFamily | null>(null);
  const [link, setLink] = useState("");
  const { busy, run } = useRunner();
  const search = query.trim().toLowerCase();

  const groups = useMemo(() => {
    const byFamily = new Map<AddonFamily, RepoItem[]>();
    for (const item of repos) {
      const at = familyOfRepo(item.repo);
      byFamily.set(at, [...(byFamily.get(at) ?? []), item]);
    }
    return byFamily;
  }, [repos]);
  const present = FAMILIES.filter(
    (f) =>
      (f === "stremio" && stremioCount > 0) ||
      (f === "grayjay" && sites.length > 0) ||
      groups.has(f),
  );
  const shownFamily = family && present.includes(family) ? family : null;

  const matches = (item: RepoItem) =>
    !search ||
    `${item.repo.name} ${item.repo.url}`.toLowerCase().includes(search) ||
    item.repo.entries.some((entry) => entry.name.toLowerCase().includes(search));
  const sitesShown = sites.filter(
    (site) => !search || `${site.config.name} ${site.configUrl}`.toLowerCase().includes(search),
  );

  const updates =
    repos.reduce((n, item) => n + item.repo.updates, 0) +
    sites.filter((site) => site.newVersion !== null).length;
  const suggested = COMMUNITY_LISTS.filter(
    (list) => !repos.some((item) => knownList(item.repo.url)?.id === list.id),
  );

  const checkAll = () =>
    run("check", async () => {
      await Promise.allSettled([
        ...repos.map(({ repo, adapter }) => adapter.refreshRepo(repo.url)),
        checkSiteVersions({ force: true }),
      ]);
      showToast("ok", t("Checked {count} lists", { count: repos.length + sites.length }));
    });

  const updateEverything = () =>
    run("update", async () => {
      for (const { repo, adapter } of repos)
        for (const entry of repo.entries)
          if (entry.updateAvailable && entry.installedId && adapter.update)
            await adapter.update(entry.installedId);
      for (const site of sites) if (site.newVersion !== null) await onUpdateSite(site);
    });

  const add = () => {
    onAdd(link.trim() || undefined);
    setLink("");
  };

  const lists = FAMILIES.filter((f) => !shownFamily || shownFamily === f).flatMap((f) =>
    (groups.get(f) ?? []).filter(matches),
  );
  const total = repos.reduce((n, item) => n + item.repo.entries.length, 0) + sites.length;
  const installed = repos.reduce((n, item) => n + item.repo.installedCount, 0) + sites.length;

  const showStremio = stremioCount > 0 && !search && (!shownFamily || shownFamily === "stremio");
  const showSites = !shownFamily || shownFamily === "grayjay" ? sitesShown : [];

  const select = useSelecting<ListChoice>({
    page: "lists",
    choices: () => [
      ...repos.map((item): ListChoice => {
        const key = keyOfList(item);
        const held = installedFrom(item);
        return {
          key,
          name: item.repo.name,
          at: placeOf(item.repo.url),
          tests: held.map((plugin) => `${item.adapter.kind}|${plugin.id}`),
          site: false,
          addons: held.length,
          remove: async () => {
            if (isListBusy(key))
              throw new PlainError(t("This list is busy. Try again when it is done."));
            await workOnList(key, "remove", () => item.adapter.removeRepo(item.repo.url));
          },
        };
      }),
      ...sites.map((site): ListChoice => ({
        key: keyOfSite(site),
        name: site.config.name,
        at: placeOf(site.configUrl),
        tests: [keyOfSite(site)],
        site: true,
        addons: 1,
        remove: () => removeSite(site.id),
      })),
    ],
    shown: [...lists.map(keyOfList), ...showSites.map(keyOfSite)],
    doneText: (removed) => deletedText(t, removed),
    showToast,
  });

  return (
    <div className="ab-page ab-repos">
      <section className="ab-add-list">
        <div>
          <h2>{t("Add a list")}</h2>
          <p>
            {t("Paste the link of a list or repository. Nothing installs until you pick from it.")}
          </p>
        </div>
        <div className="ab-add-list-field">
          <input
            dir="ltr"
            value={link}
            data-tv-text-field=""
            aria-label={t("Link")}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              add();
            }}
            placeholder="https://example.com/index.json"
            inputMode="url"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="ab-solid" onClick={add}>
            <Plus aria-hidden />
            {t("Add")}
          </button>
        </div>
        <div className="ab-works">
          <span>{t("Works with")}</span>
          <ul>
            {FAMILIES.filter((f) => f !== "stremio").map((f) => (
              <li key={f}>
                <AppIcon family={f} />
                {familyLabel(f)}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {!runtime ? (
        <EmptyState
          className="py-12"
          icon={<Package size={22} strokeWidth={1.8} />}
          title={t("Lists need the Pier app or Pier Server")}
          description={t(
            "Add-ons from these lists run on your own device. Stremio add-ons work everywhere.",
          )}
          action={<Button onClick={onStremio}>{t("Stremio add-ons")}</Button>}
        />
      ) : (
        <>
          <TileRow
            title={t("Your lists")}
            count={repos.length + sites.length}
            line={
              total > 0
                ? [
                    t(total === 1 ? "{count} add-on" : "{count} add-ons", { count: total }),
                    installed > 0 && t("{count} installed", { count: installed }),
                    updates > 0 &&
                      t(updates === 1 ? "{count} update available" : "{count} updates available", {
                        count: updates,
                      }),
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : undefined
            }
            tools={
              <>
                {repos.length + sites.length > 0 && <SelectButton select={select} />}
                {repos.length + sites.length > 0 && (
                  <button
                    type="button"
                    className="ab-soft"
                    disabled={!!busy}
                    onClick={() => void checkAll()}
                  >
                    {busy === "check" ? <Spinner size={15} /> : <RefreshCw aria-hidden />}
                    {t("Check every list")}
                  </button>
                )}
                {updates > 0 && (
                  <button
                    type="button"
                    className="ab-solid"
                    aria-disabled={!!busy || undefined}
                    onClick={() => {
                      if (!busy) void updateEverything();
                    }}
                  >
                    {t("Update everything")}
                  </button>
                )}
              </>
            }
            before={
              <>
                <SelectBar select={select} question={(picked) => questionText(t, picked)} />
                {present.length > 2 && (
                  <div
                    role="group"
                    aria-label={t("Filters")}
                    data-tv-nav-zone=""
                    className="ab-chips ab-repo-chips"
                  >
                    {[null, ...present].map((f) => (
                      <button
                        key={f ?? "all"}
                        type="button"
                        className="ab-chip"
                        aria-pressed={shownFamily === f}
                        onClick={() => setFamily(f)}
                      >
                        {f && <AppIcon family={f} />}
                        {f ? familyLabel(f) : t("All")}
                      </button>
                    ))}
                  </div>
                )}
              </>
            }
            instead={
              present.length === 0 ? (
                <EmptyState
                  className="py-10"
                  icon={<Package size={22} strokeWidth={1.8} />}
                  title={t("No lists yet")}
                  description={t("Add one above, or start from a list below.")}
                />
              ) : search && !lists.length && !showSites.length ? (
                <p className="ab-note">{t("No add-ons match")}</p>
              ) : null
            }
            size={`${lists.length}|${showSites.length}|${showStremio}`}
          >
            {showStremio && (
              <Tile
                family="stremio"
                name={t("Stremio add-ons")}
                about={t("Pier asks them in your order when you look for something to watch.")}
                status={t("{count} installed", { count: stremioCount })}
                onOpen={onStremio}
                action={
                  <button type="button" className="ab-get" onClick={onStremio}>
                    {t("Show")}
                  </button>
                }
              />
            )}
            {lists.map((item) => (
              <RepoTile
                key={keyOfList(item)}
                item={item}
                select={select}
                onOpen={() => onList(keyOfList(item))}
                onCopied={() => showToast("ok", t("Copied"))}
              />
            ))}
            {showSites.map((site) => (
              <SiteTile
                key={site.id}
                site={site}
                select={select}
                onSettings={() => onSiteSettings(site)}
                onUpdate={() => onUpdateSite(site)}
              />
            ))}
          </TileRow>

          {suggested.length > 0 && !shownFamily && !search && (
            <TileRow
              title={t("Lists to start from")}
              count={suggested.length}
              line={t(
                "Lists other people keep. Pier did not make them and has not checked them, so only add one you trust.",
              )}
              size={suggested.length}
            >
              {suggested.map((list) => (
                <Tile
                  key={list.id}
                  family={familyNamed(list.family)}
                  name={list.name}
                  known={list.id}
                  about={coversText(t, list.kinds)}
                  at={hostOf(list.url)}
                  status={list.family}
                  onOpen={() => onAdd(list.url)}
                  action={
                    <button
                      type="button"
                      className="ab-get"
                      aria-label={`${t("Add")} ${list.name}`}
                      onClick={() => onAdd(list.url)}
                    >
                      {t("Add")}
                    </button>
                  }
                />
              ))}
            </TileRow>
          )}

          <div className="ab-daily">
            <div>
              <b>{t("Check repositories daily")}</b>
              <p>
                {t(
                  "Once a day, look for newer versions and show an Update button here. Pier never installs an update by itself.",
                )}
              </p>
            </div>
            <Toggle
              checked={settings.pluginsAutoCheck}
              label={t("Check repositories daily")}
              onChange={(v) => update({ pluginsAutoCheck: v })}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** The family a list to start from says it is for. */
const familyNamed = (name: string): AddonFamily =>
  name === "Nuvio"
    ? "script"
    : name === "CloudStream"
      ? "android"
      : (FAMILIES.find((family) => name.toLowerCase() === family) ?? "script");

/** A video site comes one link each: it is the list and the add-on in one. */
const onlySites = (picked: ListChoice[]) => picked.every((one) => one.site);

function questionText(t: T, picked: ListChoice[]): string {
  const count = picked.length;
  if (onlySites(picked))
    return t(count === 1 ? "Delete {count} add-on?" : "Delete {count} add-ons?", { count });
  const addons = picked.reduce((n, one) => n + one.addons, 0);
  if (!addons) return t(count === 1 ? "Delete {count} list?" : "Delete {count} lists?", { count });
  if (count === 1)
    return t(
      addons === 1
        ? "Delete {count} list and the {addons} add-on installed from it?"
        : "Delete {count} list and the {addons} add-ons installed from it?",
      { count, addons },
    );
  return t(
    addons === 1
      ? "Delete {count} lists and the {addons} add-on installed from them?"
      : "Delete {count} lists and the {addons} add-ons installed from them?",
    { count, addons },
  );
}

function deletedText(t: T, removed: ListChoice[]): string {
  const count = removed.length;
  if (onlySites(removed))
    return t(count === 1 ? "Deleted {count} add-on" : "Deleted {count} add-ons", { count });
  return t(count === 1 ? "Deleted {count} list" : "Deleted {count} lists", { count });
}

/** What all the add-ons in a list are for, in the order the kinds stand elsewhere. */
export const coversOfList = ({ repo, adapter }: RepoItem): AddonCover[] => {
  const covers = new Set(
    repo.entries.flatMap((entry) => coversOfPlugin(adapter.kind, entry.format, entry.types)),
  );
  return COVERS.filter((cover) => covers.has(cover));
};

/** Lists side by side under a heading. What doesn't fit goes on past the edge. */
function TileRow({
  title,
  count,
  line,
  tools,
  before,
  instead,
  size,
  children,
}: {
  title: string;
  count: number;
  line?: string;
  tools?: React.ReactNode;
  before?: React.ReactNode;
  /** Shown in place of the row when there is nothing in it. */
  instead?: React.ReactNode;
  /** Changes when the row may have become longer or shorter. */
  size: unknown;
  children: React.ReactNode;
}) {
  const row = useRef<HTMLUListElement>(null);
  const scroller = useScroller(row, `${size}|${!instead}`);
  return (
    <section className="ab-section" aria-label={title}>
      <div className="ab-tiles-head">
        <div>
          <h2>
            {title}
            {count > 0 && <small>{count}</small>}
          </h2>
          {line && <p>{line}</p>}
        </div>
        {tools}
        {!instead && <Arrows {...scroller} />}
      </div>
      {before}
      {instead ?? (
        <ul ref={row} className="ab-tiles" data-tv-nav-zone="">
          {children}
        </ul>
      )}
    </section>
  );
}

const NOTHING: RepoItem["repo"]["entries"] = [];

/** One list: its own add-ons on its colour, the icon of the app it is made for, and how it stands. */
function Tile({
  family,
  known,
  held = NOTHING,
  name,
  about,
  at,
  error,
  status,
  action,
  menu,
  onOpen,
  busy,
  tick,
}: {
  family: AddonFamily;
  /** The id of a list Pier knows. */
  known?: string;
  /** What is in it, as far as it was read. */
  held?: readonly { name: string; icon?: string | null; nsfw?: boolean }[];
  name: string;
  about: string;
  /** Where it is read from. */
  at?: string;
  /** Takes the place of what it is about. */
  error?: string | null;
  status: React.ReactNode;
  action: React.ReactNode;
  menu?: React.ReactNode;
  onOpen?: () => void;
  busy?: boolean;
  /** While selecting: the key it is ticked by. It can't be opened then. */
  tick?: { select: Selecting<ListChoice>; id: string };
}) {
  const tile = useRef<HTMLLIElement>(null);
  const near = useNear(tile);
  const look = useListLook({ known, family, held }, near);
  const picking = tick?.select.on ? tick : undefined;
  const picked = !!picking?.select.has(picking.id);
  // Two of one name are told apart by where they are read from.
  const where = picking && at && picking.select.whereOf({ name, at });
  return (
    <li
      ref={tile}
      className="ab-tile"
      style={{ "--c": look.tint } as React.CSSProperties}
      data-picked={picked || undefined}
      aria-busy={busy || undefined}
    >
      {picking ? (
        <TickHit select={picking.select} id={picking.id} name={name} at={where} />
      ) : (
        onOpen && <button type="button" className="ab-hit" aria-label={name} onClick={onOpen} />
      )}
      <ListWall family={family} look={look} near={near} />
      <AppIcon family={family} />
      {picking ? <Tick on={picked} /> : menu}
      <b dir="auto" title={at}>
        {name}
      </b>
      {error ? (
        <p className="ab-bad" role="alert" title={error}>
          {error}
        </p>
      ) : where ? (
        <p dir="ltr" className="ab-tile-where" title={where}>
          {where}
        </p>
      ) : (
        <p title={about}>{about}</p>
      )}
      <div className="ab-tile-foot">
        <span>{status}</span>
        {!picking && action}
      </div>
    </li>
  );
}

function RepoTile({
  item,
  select,
  onOpen,
  onCopied,
}: {
  item: RepoItem;
  select: Selecting<ListChoice>;
  onOpen: () => void;
  onCopied: () => void;
}) {
  const t = useT();
  const { repo, adapter } = item;
  const { busy, errors, run } = useListRunner(keyOfList(item));
  const { armed, arm } = useArm();
  const error = Object.entries(errors).find(([key]) => !key.startsWith("entry|"))?.[1];
  const about = useMemo(() => coversText(t, coversOfList(item)), [t, item.repo.entries]);
  const count = repo.entries.length;
  const status =
    repo.updates > 0 ? (
      <b>
        {t(repo.updates === 1 ? "{count} update available" : "{count} updates available", {
          count: repo.updates,
        })}
      </b>
    ) : repo.installedCount > 0 ? (
      t("{done} of {count} added", { done: repo.installedCount, count })
    ) : (
      t(count === 1 ? "{count} add-on" : "{count} add-ons", { count })
    );
  return (
    <Tile
      family={familyOfRepo(repo)}
      known={knownList(repo.url)?.id}
      held={repo.entries}
      name={repo.name}
      about={about}
      at={select.on ? placeOf(repo.url) : repo.host}
      tick={{ select, id: keyOfList(item) }}
      error={
        error ??
        (repo.error && t("Could not reach this repository. Installed plugins keep working."))
      }
      status={repo.loading || busy ? <Spinner size={13} /> : status}
      onOpen={onOpen}
      busy={repo.loading || !!busy}
      menu={
        <Dots label={`${t("More")}, ${repo.name}`}>
          {(close) => (
            <>
              {repo.checkedAt && (
                <MenuLabel>{t("checked {when}", { when: relativeTime(repo.checkedAt) })}</MenuLabel>
              )}
              <MenuItem
                icon={<Copy size={15} />}
                label={t("Copy link")}
                onSelect={() => {
                  close();
                  void navigator.clipboard?.writeText(repo.url).then(onCopied);
                }}
              />
              <MenuItem
                icon={<RefreshCw size={15} />}
                label={repo.error ? t("Retry") : t("Refresh")}
                disabled={!!busy}
                onSelect={() => {
                  close();
                  void run("refresh", () => adapter.refreshRepo(repo.url));
                }}
              />
              <MenuItem
                danger
                icon={<Trash2 size={15} />}
                label={
                  armed === "remove"
                    ? `${t("Remove and uninstall {count}?", { count: repo.installedCount })} ${t("Press again to confirm.")}`
                    : t("Remove")
                }
                disabled={!!busy}
                onSelect={() =>
                  arm("remove", () => {
                    close();
                    void run("remove", () => adapter.removeRepo(repo.url));
                  })
                }
              />
            </>
          )}
        </Dots>
      }
      action={
        <button
          type="button"
          className="ab-get"
          aria-label={`${t("Show")}, ${repo.name}`}
          onClick={onOpen}
        >
          {t("Show")}
        </button>
      }
    />
  );
}

function SiteTile({
  site,
  select,
  onSettings,
  onUpdate,
}: {
  site: InstalledSite;
  select: Selecting<ListChoice>;
  onSettings: () => void;
  onUpdate: () => Promise<void>;
}) {
  const t = useT();
  const { busy, errors, run } = useRunner();
  const { armed, arm } = useArm();
  const error = Object.values(errors)[0];
  const held = useMemo(
    () => [{ name: site.config.name, icon: site.config.icon }],
    [site.config.name, site.config.icon],
  );
  const settings = site.config.settings.some((s) => s.kind !== "heading") ? onSettings : undefined;
  return (
    <Tile
      family="grayjay"
      name={site.config.name}
      held={held}
      about={t("Video sites")}
      at={select.on ? placeOf(site.configUrl) : hostOf(site.configUrl)}
      tick={{ select, id: keyOfSite(site) }}
      error={error}
      status={
        busy ? <Spinner size={13} /> : t("Version {version}", { version: site.config.version })
      }
      busy={!!busy}
      onOpen={settings}
      menu={
        <Dots label={`${t("More")}, ${site.config.name}`}>
          {(close) => (
            <>
              {site.checkedAt && (
                <MenuLabel>{t("checked {when}", { when: relativeTime(site.checkedAt) })}</MenuLabel>
              )}
              {settings && (
                <MenuItem
                  icon={<Settings2 size={15} />}
                  label={t("Settings")}
                  onSelect={() => {
                    close();
                    settings();
                  }}
                />
              )}
              <MenuItem
                danger
                icon={<Trash2 size={15} />}
                label={armed === "remove" ? t("Press again to remove") : t("Remove")}
                disabled={!!busy}
                onSelect={() =>
                  arm("remove", () => {
                    close();
                    void run("remove", () => removeSite(site.id));
                  })
                }
              />
            </>
          )}
        </Dots>
      }
      action={
        site.newVersion !== null ? (
          <button
            type="button"
            className="ab-get"
            aria-disabled={!!busy || undefined}
            onClick={() => {
              if (!busy) void run("update", onUpdate);
            }}
          >
            {t("Update")}
          </button>
        ) : null
      }
    />
  );
}
