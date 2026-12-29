import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Info, ListChecks, Settings2, Trash2 } from "lucide-react";
import { addonLogoSrc, resolveAddonLogo } from "@/components/addon-logo";
import { EmptyState, MenuItem, Toggle } from "@/components/studio";
import { isAddonEnabled, setAddonEnabled } from "@/lib/addon-store";
import {
  coversOfManifest,
  coversOfPlugin,
  familyOfFormat,
  type AddonCover,
  type AddonFamily,
} from "@/lib/addons-store/link-kind";
import { PlainError } from "@/lib/addons-store/bulk-remove";
import {
  partPlace,
  stremioPlace,
  subscribeWholeOrder,
  type Place,
} from "@/lib/addons-store/whole-order";
import { groupInstalled, groupOf, type InstalledGroup } from "@/lib/addons-store/installed-groups";
import type { ResolvedAddon } from "@/lib/addons-store/store";
import {
  startTest,
  stopAll,
  stopTest,
  testAll,
  useAddonTests,
} from "@/lib/addons-store/tester/store";
import { betterFirst } from "@/lib/addons-store/tester/verdict";
import type { Addon } from "@/lib/addons";
import { useT } from "@/lib/i18n";
import {
  knownMangaSources,
  listMangaSources,
  removeMangaSource,
  sourceHolds,
  sourceIconUrl,
  subscribeMangaSources,
  type MangaSource,
} from "@/lib/manga/sources";
import { useSessionState } from "@/lib/session-state";
import { useInstalledSites } from "@/lib/video-sites/sites";
import { removeSite, setSiteOn, type InstalledSite } from "@/lib/video-sites/store";
import { Spinner, useArm, useRunner, type PluginItem } from "@/views/plugins/studio/shared";
import { stateCopy } from "@/views/settings/plugins-panel/copy";
import { addonKey, idOf, nameOf } from "../addons-utils";
import { reasonText, shortText, targetOf } from "../browse/addon-test";
import { Dots } from "../browse/card";
import { AddonIcon } from "../browse/icon";
import {
  SelectBar,
  SelectButton,
  RowTick,
  TickHit,
  useSelecting,
  type Choice,
  type Selecting,
} from "./select";
import { coverLabel, coversText, familyLabel, hostOf, placeOf, type T } from "./words";

/** One installed add-on of any type. A missing action is one that type doesn't have. */
export type AddonRow = {
  key: string;
  name: string;
  /** The address of its own picture. */
  icon?: string | null;
  covers: AddonCover[];
  family: AddonFamily;
  /** Who made it, when the add-on says. */
  by?: string;
  /** What it does, in the add-on's own words. */
  about?: string;
  /** The languages it says it is for. "all" and "multi" mean any. */
  langs?: string[];
  on: boolean;
  /** Can't be turned on, and the note says why. */
  locked?: boolean;
  note?: string | null;
  setOn?: (on: boolean) => unknown;
  open?: () => void;
  settings?: () => void;
  update?: () => Promise<unknown>;
  /** The version the update brings, when it is known. */
  newVersion?: string;
  remove: () => Promise<unknown>;
  /** The same without a word of its own, for one of several. It throws when it fails. */
  removeQuietly?: () => Promise<unknown>;
  /** Where it is from, said when another one has the same name. */
  at?: string;
  /** Its place in the order of everything installed. */
  place?: Place;
  /** The Stremio add-on behind it, to test it. */
  addon?: Addon;
};

type Actions = {
  onOpenAddon: (id: string) => void;
  onManageAddon: (r: ResolvedAddon) => void;
  onRemoveAddon: (r: ResolvedAddon, quiet?: boolean) => Promise<boolean>;
  onOpenPlugin: (item: PluginItem) => void;
  onPluginSettings: (item: PluginItem) => void;
  onSiteSettings: (site: InstalledSite) => void;
  onUpdateSite: (site: InstalledSite) => Promise<void>;
};

const readingCovers = (source: MangaSource): AddonCover[] => {
  const holds = sourceHolds(source);
  return holds === "both" ? ["manga", "comics"] : [holds];
};

/** Everything the user has installed, from each part of Harbor that keeps its own list. */
export function useInstalledRows(
  addons: ResolvedAddon[],
  plugins: PluginItem[],
  actions: Actions,
): AddonRow[] {
  const t = useT();
  const sites = useInstalledSites();
  const [, redraw] = useState(0);
  useEffect(() => {
    const bump = () => redraw((n) => n + 1);
    window.addEventListener("harbor:addons-changed", bump);
    const stop = subscribeMangaSources(bump);
    const stopOrder = subscribeWholeOrder(bump);
    return () => {
      window.removeEventListener("harbor:addons-changed", bump);
      stop();
      stopOrder();
    };
  }, []);

  const reads = new Map(
    knownMangaSources()
      .filter((source) => !source.builtin)
      .map((source) => [source.id, readingCovers(source)]),
  );

  return [
    ...addons.map((r): AddonRow => {
      const hints = r.manifest?.behaviorHints;
      const id = idOf(r);
      const logo = resolveAddonLogo(r.manifest?.logo, r.transportUrl);
      return {
        key: `stremio|${addonKey(r)}`,
        name: nameOf(r),
        icon: addonLogoSrc(id, nameOf(r)) ?? logo,
        covers: coversOfManifest(r.manifest),
        family: "stremio",
        about: r.manifest?.description || undefined,
        on: isAddonEnabled(r.transportUrl),
        setOn: (on) => {
          setAddonEnabled(r.transportUrl, on);
          window.dispatchEvent(
            new CustomEvent("harbor:addons-changed", {
              detail: { id, enabled: on },
            }),
          );
        },
        open: () => actions.onOpenAddon(id),
        settings:
          hints?.configurable || hints?.configurationRequired
            ? () => actions.onManageAddon(r)
            : undefined,
        remove: () => actions.onRemoveAddon(r),
        removeQuietly: async () => {
          if (!(await actions.onRemoveAddon(r, true)))
            throw new PlainError(t("Couldn't remove. Try again."));
        },
        // The rest of the address can hold a password.
        at: hostOf(r.transportUrl),
        place: stremioPlace(r.transportUrl),
        addon: r.manifest ? { manifest: r.manifest, transportUrl: r.transportUrl } : undefined,
      };
    }),
    ...plugins.map((item): AddonRow => {
      const { plugin, adapter } = item;
      const copy = stateCopy(t, plugin);
      return {
        key: `${adapter.kind}|${plugin.id}`,
        name: plugin.name,
        icon: plugin.icon,
        covers:
          reads.get(plugin.id) ??
          coversOfPlugin(
            adapter.kind,
            plugin.format,
            plugin.types,
            `${plugin.name} ${plugin.description ?? ""}`,
          ),
        family: familyOfFormat(plugin.format),
        by: plugin.author || undefined,
        about: plugin.description || undefined,
        langs: plugin.lang,
        on: plugin.enabled && !copy.lock,
        locked: !!copy.lock,
        note: copy.lock ?? copy.warn,
        setOn: (on) => adapter.setEnabled(plugin.id, on),
        open: () => actions.onOpenPlugin(item),
        settings:
          plugin.hasSettings && adapter.settingsFields
            ? () => actions.onPluginSettings(item)
            : undefined,
        update:
          plugin.updateVersion && adapter.update ? () => adapter.update!(plugin.id) : undefined,
        newVersion: plugin.updateVersion ?? undefined,
        remove: () => adapter.uninstall(plugin.id),
        at: placeOf(plugin.repoUrl),
        place: partPlace(adapter.kind, plugin.id),
      };
    }),
    // Sources Harbor reads by itself, added from its own list or by address. They have no switch
    // anywhere in Harbor: having one is what turns it on.
    ...listMangaSources()
      .filter((source) => source.kind === "mangadex" || source.kind === "html")
      .map((source): AddonRow => ({
        key: `source|${source.id}`,
        name: source.name,
        icon: sourceIconUrl(source),
        covers: readingCovers(source),
        family: "harbor",
        on: true,
        remove: async () => removeMangaSource(source.id),
        place: partPlace("source", source.id),
      })),
    ...sites.map((site): AddonRow => ({
      key: `site|${site.id}`,
      name: site.config.name,
      icon: site.config.icon,
      about: site.config.description || undefined,
      covers: ["sites"],
      family: "grayjay",
      on: !site.off,
      setOn: (on) => setSiteOn(site.id, on),
      settings: site.config.settings.some((s) => s.kind !== "heading")
        ? () => actions.onSiteSettings(site)
        : undefined,
      update: site.newVersion === null ? undefined : () => actions.onUpdateSite(site),
      remove: () => removeSite(site.id),
      at: placeOf(site.configUrl),
      place: partPlace("site", site.id),
    })),
  ];
}

export function groupLabel(t: T, id: InstalledGroup): string {
  switch (id) {
    case "live":
      return t("Live TV and sports");
    case "other":
      return t("Other");
    default:
      return coverLabel(t, id);
  }
}

/** Which add-ons the "All" menu beside the filters keeps. */
export type InstalledStatus = "all" | "on" | "off" | "updates";

const ANY_LANGUAGE = new Set(["all", "multi", "*", "any"]);
const codesOf = (row: AddonRow): string[] => (row.langs ?? []).map((code) => code.toLowerCase());
/** "pt-BR" and "pt" are one choice. */
const baseCode = (code: string): string => code.split(/[-_]/)[0]!;

/** The languages the installed add-ons name, for the language menu. */
export function installedLanguages(rows: AddonRow[]): string[] {
  const found = new Set<string>();
  for (const row of rows)
    for (const code of codesOf(row)) if (code && !ANY_LANGUAGE.has(code)) found.add(baseCode(code));
  return [...found];
}

/** An add-on that names no language, or says it is for any, stays in whichever is picked. */
const speaks = (row: AddonRow, language: string): boolean => {
  const codes = codesOf(row);
  return (
    !language ||
    !codes.length ||
    codes.some((code) => ANY_LANGUAGE.has(code) || baseCode(code) === language)
  );
};

const keeps = (row: AddonRow, status: InstalledStatus): boolean =>
  status === "all" ||
  (status === "on" && row.on) ||
  (status === "off" && !row.on) ||
  (status === "updates" && !!row.update);

export function InstalledList({
  rows,
  filter,
  search,
  language = "",
  status = "all",
  onFindMore,
  chips,
  tools,
  onRemoved,
  showToast,
}: {
  rows: AddonRow[];
  filter: InstalledGroup | null;
  search: string;
  /** A base language code, or "" for any. */
  language?: string;
  status?: InstalledStatus;
  onFindMore: ReactNode;
  chips?: ReactNode;
  tools?: ReactNode;
  /** Several went together, the last one just now. */
  onRemoved?: () => Promise<unknown>;
  showToast?: (kind: "ok" | "error", text: string) => void;
}) {
  const t = useT();
  const { busy, errors, run } = useRunner();
  const { armed, arm } = useArm();
  const query = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      rows.filter(
        (row) =>
          (!filter || groupOf(row.covers) === filter) &&
          speaks(row, language) &&
          keeps(row, status) &&
          (!query ||
            `${row.name} ${familyLabel(row.family)} ${coversText(t, row.covers)}`
              .toLowerCase()
              .includes(query)),
      ),
    [rows, filter, query, language, status, t],
  );
  const tests = useAddonTests();
  const { batch, resultOf } = tests;
  const [bestFirst, setBestFirst] = useSessionState("addons.studio.best-first", false);
  const tested = shown.some((row) => resultOf(row.key));
  const groups = groupInstalled(shown).map((group) => ({
    ...group,
    rows:
      bestFirst && tested
        ? [...group.rows].sort((a, b) => betterFirst(resultOf(a.key), resultOf(b.key)))
        : group.rows,
  }));
  const ready = shown.filter((row) => row.on && !row.locked);
  const remove = useCallback(
    (row: AddonRow) =>
      arm(row.key, () => {
        stopTest(row.key);
        void run(row.key, row.remove);
      }),
    [arm, run],
  );

  const select = useSelecting({
    page: "addons",
    choices: () =>
      rows.map((row) => ({
        key: row.key,
        name: row.name,
        at: row.at,
        tests: [row.key],
        remove: row.removeQuietly ?? row.remove,
      })),
    shown: shown.map((row) => row.key),
    after: onRemoved,
    doneText: ({ length: count }) =>
      t(count === 1 ? "Deleted {count} add-on" : "Deleted {count} add-ons", { count }),
    showToast,
  });

  const updates = rows.filter((row) => row.update);
  const updateAll = async () => {
    for (const row of updates) await run(row.key, row.update!);
  };
  const broken = rows.filter((row) => row.note && !row.locked);
  const narrowed = query || language || status !== "all";

  return (
    <div className="ab-page ab-installed">
      {rows.length > 0 && (
        <div className="ab-installed-tools">
          {chips}
          <span>
            <SelectButton select={select} />
            {tools}
            {tested && (
              <button
                type="button"
                className="ab-quiet"
                aria-pressed={bestFirst}
                onClick={() => setBestFirst(!bestFirst)}
              >
                {t("Best first")}
              </button>
            )}
            {batch?.running ? (
              <button type="button" className="ab-quiet" onClick={stopAll}>
                {t("Stop")}
              </button>
            ) : (
              ready.length > 0 && (
                <button
                  type="button"
                  className="ab-quiet"
                  title={t("Looks for well-known titles in every add-on that is on.")}
                  onClick={() => void testAll(ready.map(targetOf))}
                >
                  {t("Test all")}
                </button>
              )
            )}
            {updates.length > 0 && (
              <button
                type="button"
                className="ab-solid ab-solid-small"
                aria-disabled={!!busy || undefined}
                onClick={() => {
                  if (!busy) void updateAll();
                }}
              >
                {t("Update all")} {updates.length}
              </button>
            )}
          </span>
        </div>
      )}
      <SelectBar
        select={select}
        question={({ length: count }) =>
          t(count === 1 ? "Delete {count} add-on?" : "Delete {count} add-ons?", { count })
        }
      />
      <p className="ab-testing" role="status">
        {batch?.running
          ? t("Testing add-ons, {done} of {total} done", { done: batch.done, total: batch.total })
          : batch?.end === "offline" && reasonText(t, "offline")}
      </p>
      {broken.length > 0 && (
        <p className="ab-attention">
          <span>{t("Needs attention")}</span>
          {broken.map((row) => (
            <button
              key={row.key}
              type="button"
              className="ab-link"
              dir="auto"
              onClick={row.open ?? row.settings}
            >
              {row.name}
            </button>
          ))}
        </p>
      )}
      {!shown.length && (
        <EmptyState
          className="py-20"
          title={narrowed ? t("No add-ons match") : t("Nothing here yet")}
          action={narrowed ? undefined : onFindMore}
        />
      )}
      {groups.map((group) => (
        <section key={group.id} className="ab-group" aria-labelledby={`addons-${group.id}`}>
          <h2 id={`addons-${group.id}`}>
            {groupLabel(t, group.id)}
            <span>{group.rows.length}</span>
          </h2>
          <ul data-tv-nav-zone="">
            {group.rows.map((row) => (
              <InstalledRow
                key={row.key}
                row={row}
                busy={busy === row.key}
                error={select.failed.get(row.key)?.reason ?? errors[row.key]}
                select={select}
                armed={armed === row.key}
                tests={tests}
                onRemove={() => remove(row)}
                onRun={(work) => void run(row.key, work)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function InstalledRow({
  row,
  busy,
  error,
  armed,
  tests,
  select,
  onRemove,
  onRun,
}: {
  row: AddonRow;
  busy: boolean;
  error?: string;
  armed: boolean;
  tests: ReturnType<typeof useAddonTests>;
  select: Selecting<Choice>;
  onRemove: () => void;
  onRun: (work: () => Promise<unknown>) => void;
}) {
  const t = useT();
  const note = error ?? row.note;
  const running = tests.runningOf(row.key);
  const result = tests.resultOf(row.key);
  return (
    <li
      className="ab-row"
      data-installed={row.key}
      data-off={!row.on || undefined}
      data-picked={select.has(row.key) || undefined}
      aria-busy={busy || undefined}
    >
      {select.on ? (
        <TickHit select={select} id={row.key} name={row.name} at={select.whereOf(row)} />
      ) : (
        (row.open || row.settings) && (
          <button
            type="button"
            className="ab-hit"
            aria-label={row.name}
            onClick={row.open ?? row.settings}
          />
        )
      )}
      <AddonIcon name={row.name} src={row.icon} />
      <span className="ab-row-text">
        <b dir="auto">{row.name}</b>
        {note ? (
          <span
            className={row.locked && !error ? undefined : "ab-bad"}
            role={error ? "alert" : undefined}
            title={note}
          >
            {note}
          </span>
        ) : running ? (
          <span>
            {running.total > 0
              ? t("Testing {done} of {total}", {
                  done: Math.min(running.done.length + 1, running.total),
                  total: running.total,
                })
              : t("Testing…")}
          </span>
        ) : row.newVersion ? (
          <span>{t("v{version} available", { version: row.newVersion })}</span>
        ) : result ? (
          <span className={result.verdict === "none" ? "ab-bad" : undefined}>
            {shortText(t, result)}
          </span>
        ) : (
          <span dir="auto">{row.about ?? familyLabel(row.family)}</span>
        )}
      </span>
      {busy ? (
        <span className="ab-busy">
          <Spinner size={15} />
        </span>
      ) : select.on ? (
        <RowTick id={row.key} on={select.has(row.key)} />
      ) : (
        row.update && (
          <button
            type="button"
            className="ab-solid ab-solid-small"
            aria-label={t("Update {name}", { name: row.name })}
            onClick={() => onRun(row.update!)}
          >
            {t("Update")}
          </button>
        )
      )}
      {!select.on && (
        <>
          <Dots label={`${t("More")}, ${row.name}`}>
            {(close) => (
              <>
                {row.open && (
                  <MenuItem
                    icon={<Info size={15} />}
                    label={t("Details")}
                    onSelect={() => {
                      close();
                      row.open!();
                    }}
                  />
                )}
                {row.settings && (
                  <MenuItem
                    icon={<Settings2 size={15} />}
                    label={t("Settings")}
                    onSelect={() => {
                      close();
                      row.settings!();
                    }}
                  />
                )}
                {row.on && !row.locked && (
                  <MenuItem
                    icon={<ListChecks size={15} />}
                    label={running ? t("Stop the test") : t("Test")}
                    onSelect={() => {
                      close();
                      if (running) stopTest(row.key);
                      else void startTest(targetOf(row));
                    }}
                  />
                )}
                <MenuItem
                  danger
                  icon={<Trash2 size={15} />}
                  label={armed ? t("Press again to remove") : t("Remove")}
                  onSelect={() => {
                    onRemove();
                    if (armed) close();
                  }}
                />
              </>
            )}
          </Dots>
          {row.setOn && (
            <span className="ab-switch">
              <Toggle
                checked={row.on}
                disabled={busy || row.locked}
                label={t(row.on ? "Turn {name} off" : "Turn {name} on", {
                  name: row.name,
                })}
                onChange={(on) => onRun(async () => row.setOn!(on))}
              />
            </span>
          )}
        </>
      )}
    </li>
  );
}
