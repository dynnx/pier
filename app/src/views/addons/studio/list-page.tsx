import { useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import { Button, MenuItem } from "@/components/studio";
import { entryKey } from "@/lib/addons-store/browse";
import { coversOfPlugin } from "@/lib/addons-store/link-kind";
import { relativeTime } from "@/lib/dates";
import { colorsAsArt } from "@/lib/living-color";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { EntryView } from "@/lib/plugins";
import { Spinner, useArm, type RepoItem } from "@/views/plugins/studio/shared";
import { languageNames } from "@/views/settings/plugins-panel/bits";
import { AppIcon } from "../browse/app-icon";
import { Dots, PlainGet } from "../browse/card";
import { AddonIcon } from "../browse/icon";
import { useListLook } from "../browse/list-look";
import { useListRunner } from "../browse/list-work";
import { WindowColour } from "../browse/living";
import { BarSlot, CopyLink, Row, Rows } from "../browse/window-parts";
import { coversOfList, familyOfRepo, keyOfList, knownList } from "./repos-section";
import { coversText, familyLabel } from "./words";

/** A list opens short; a big one grows when asked. */
const FIRST = 24;
const STEP = 60;

/** Everything about one list: what is in it, how it stands and what can be done with it. */
export function ListPage({
  item,
  search,
  canOpen = () => true,
  onInfo,
  onBrowse,
}: {
  item: RepoItem;
  /** What was searched for on the page it was opened from. That comes first. */
  search: string;
  /** Whether an add-on in it has a window. One kept off Browse has none. */
  canOpen?: (key: string) => boolean;
  /** Opens the window of one add-on in it. */
  onInfo: (key: string) => void;
  /** Shows its add-ons on Browse. */
  onBrowse: (url: string) => void;
}) {
  const t = useT();
  const { repo, adapter } = item;
  const { busy, errors, run } = useListRunner(keyOfList(item));
  const { armed, arm } = useArm();
  const [limit, setLimit] = useState(FIRST);
  const slot = useContext(BarSlot);
  const family = familyOfRepo(repo);
  const { tint } = useListLook(
    { known: knownList(repo.url)?.id, family, held: repo.entries },
    true,
  );
  const about = useMemo(() => coversText(t, coversOfList(item)), [t, repo.entries]);
  const found = search.trim().toLowerCase();

  // Their places are kept while the page is open: adding one doesn't move it away.
  const count = repo.entries.length;
  const ids = repo.entries.map((entry) => entry.id).join("\n");
  const order = useMemo(() => {
    const weight = (entry: EntryView) =>
      (found && entry.name.toLowerCase().includes(found) ? 0 : 4) +
      (entry.updateAvailable ? 0 : entry.installed ? 1 : 2);
    return repo.entries
      .map((entry) => ({ id: entry.id, weight: weight(entry) }))
      .sort((a, b) => a.weight - b.weight)
      .map(({ id }) => id);
  }, [repo.url, ids, found]);
  const byId = new Map(repo.entries.map((entry) => [entry.id, entry]));
  const shown = order.slice(0, limit).flatMap((id) => byId.get(id) ?? []);

  const pending = repo.entries.filter((e) => !e.installed && !e.repoDisabled);
  const updatable = adapter.update
    ? repo.entries.filter((e) => e.updateAvailable && e.installedId)
    : [];
  const installAll = async () => {
    if (adapter.installAll) return void (await adapter.installAll(repo.url));
    for (const e of pending) await adapter.install(repo.url, e.id);
  };
  const updateAll = async () => {
    for (const e of updatable) await adapter.update!(e.installedId!);
  };
  const press = (key: string, work: () => Promise<unknown>) => () => {
    if (!busy) void run(key, work);
  };
  const problem =
    Object.entries(errors).find(([key]) => !key.startsWith("entry|"))?.[1] ??
    (repo.error && t("Could not reach this repository. Installed plugins keep working."));
  const checking = repo.loading || busy === "refresh";

  const main = (size: "lg" | "sm") =>
    updatable.length > 0 ? (
      <Button
        variant="primary"
        size={size}
        loading={busy === "update-all"}
        onClick={press("update-all", updateAll)}
      >
        {t("Update {count}", { count: updatable.length })}
      </Button>
    ) : (
      count > 0 && (
        <Button variant="primary" size={size} onClick={() => onBrowse(repo.url)}>
          {t("Browse its add-ons")}
        </Button>
      )
    );
  const facts: [string, string | number][] = [
    [t("Add-ons"), count],
    [t("Installed"), repo.installedCount],
    [t("Updates"), repo.updates || t("None")],
    ...(repo.checkedAt
      ? [[t("Last checked"), relativeTime(repo.checkedAt)] as [string, string]]
      : []),
    [t("Made for"), familyLabel(family)],
  ];
  return (
    <div className="ab-panel ab-list-page">
      <WindowColour art={colorsAsArt(tint)} />
      <header>
        {slot && createPortal(<AppIcon family={family} />, slot.icon)}
        {slot && createPortal(main("sm"), slot.main)}
        <div className="ab-top" data-first="">
          <AppIcon family={family} />
          <div className="ab-top-words">
            <h2 dir="auto">{repo.name}</h2>
            <p className="ab-top-by">
              <bdi dir="ltr">{repo.host}</bdi>
            </p>
            {about && <p className="ab-top-line">{about}</p>}
          </div>
          <div className="ab-top-acts" data-tv-nav-zone="">
            {main("lg")}
          </div>
        </div>
        <div className="ab-links" data-tv-nav-zone="">
          <button
            type="button"
            aria-disabled={!!busy || repo.loading || undefined}
            onClick={press("refresh", () => adapter.refreshRepo(repo.url))}
          >
            <span role="status">{checking ? t("Checking…") : t("Check now")}</span>
          </button>
          <CopyLink text={repo.url} label={t("Copy link")} />
        </div>
        {problem && (
          <p className="ab-problem" role="alert">
            {problem}
          </p>
        )}
        <dl className="ab-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <bdi>{value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      </header>
      <section className="ab-rows">
        <div className="ab-its-head">
          <h3>{t("Its add-ons")}</h3>
          {pending.length > 1 && (
            <button
              type="button"
              className="ab-soft"
              aria-disabled={!!busy || undefined}
              onClick={press("install-all", installAll)}
            >
              {busy === "install-all" && <Spinner size={15} />}
              {t("Add all {count}", { count: pending.length })}
            </button>
          )}
        </div>
        {count === 0 ? (
          <p className="ab-note">{t("There is nothing in this list to add")}</p>
        ) : (
          <ul className="ab-its" data-tv-nav-zone="">
            {shown.map((entry) => {
              const key = `entry|${entry.id}`;
              const id = entry.installedId;
              const info = entryKey(adapter.kind, repo.url, entry.id);
              return (
                <EntryRow
                  key={entry.id}
                  infoKey={info}
                  entry={entry}
                  covers={coversText(t, coversOfPlugin(adapter.kind, entry.format, entry.types))}
                  busy={busy === key}
                  blocked={!!busy}
                  error={errors[key]}
                  onInfo={canOpen(info) ? () => onInfo(info) : undefined}
                  onInstall={() => void run(key, () => adapter.install(repo.url, entry.id))}
                  onUpdate={
                    entry.updateAvailable && id && adapter.update
                      ? () => void run(key, () => adapter.update!(id))
                      : undefined
                  }
                  onRemove={id ? () => void run(key, () => adapter.uninstall(id)) : undefined}
                />
              );
            })}
          </ul>
        )}
        {count > limit && (
          <button
            type="button"
            className="ab-soft ab-its-more"
            onClick={() => setLimit((n) => n + STEP)}
          >
            {t("Show {count} more", { count: Math.min(STEP, count - limit) })}
          </button>
        )}
      </section>
      <Rows title={t("Details")}>
        <Row name={t("Made for")}>
          <span className="ab-named-app">
            <AppIcon family={family} />
            {familyLabel(family)}
          </span>
        </Row>
        <Row name={t("List link")}>
          <code dir="ltr">{repo.url}</code>
        </Row>
      </Rows>
      {family !== "harbor" && (
        <p className="ab-foot">{t("Pier did not make it and has not checked it.")}</p>
      )}
      <button
        type="button"
        className="ab-remove"
        disabled={!!busy}
        aria-label={armed ? undefined : t("Remove {name}", { name: repo.name })}
        onClick={() => arm("remove", () => void run("remove", () => adapter.removeRepo(repo.url)))}
      >
        {armed
          ? `${t("Remove and uninstall {count}?", { count: repo.installedCount })} ${t("Press again to confirm.")}`
          : t("Remove")}
      </button>
    </div>
  );
}

function EntryRow({
  infoKey,
  entry,
  covers,
  busy,
  blocked,
  error,
  onInfo,
  onInstall,
  onUpdate,
  onRemove,
}: {
  /** What its window is found by. */
  infoKey: string;
  entry: EntryView;
  covers: string;
  busy: boolean;
  blocked: boolean;
  error?: string;
  onInfo?: () => void;
  onInstall: () => void;
  onUpdate?: () => void;
  onRemove?: () => void;
}) {
  const t = useT();
  const ui = useUiLanguage();
  const { armed, arm } = useArm();
  const spoken =
    entry.lang.length > 3 ? t("Many languages") : languageNames(entry.lang, ui, t("All languages"));
  const note = error ?? (entry.repoDisabled ? t("Turned off by its repository.") : entry.note);
  const press = (work: () => void) => () => {
    if (!blocked) work();
  };
  return (
    <li data-addon={infoKey} className="ab-row">
      {onInfo && (
        <button type="button" className="ab-hit" aria-label={entry.name} onClick={onInfo} />
      )}
      <AddonIcon name={entry.name} src={entry.icon} />
      <span className="ab-row-text">
        <b dir="auto">{entry.name}</b>
        {note ? (
          <span
            className={error ? "ab-bad" : undefined}
            role={error ? "alert" : undefined}
            title={note}
          >
            {note}
          </span>
        ) : entry.installedVersion && entry.updateAvailable ? (
          <span>
            <bdi dir="ltr">{`${entry.installedVersion} → ${entry.version}`}</bdi>
          </span>
        ) : (
          <span title={entry.version}>
            {[spoken, covers, entry.nsfw && "18+"].filter(Boolean).join(" · ")}
          </span>
        )}
      </span>
      {onUpdate ? (
        <PlainGet
          look={busy ? "busy" : "update"}
          word={t("Update")}
          name={entry.name}
          onPress={press(onUpdate)}
        />
      ) : entry.installed ? (
        <PlainGet look={busy ? "busy" : "added"} word={t("Added")} name={entry.name} />
      ) : (
        !entry.repoDisabled && (
          <PlainGet
            look={busy ? "busy" : "add"}
            word={t("Add")}
            name={entry.name}
            onPress={press(onInstall)}
          />
        )
      )}
      {onRemove && (
        <Dots label={`${t("More")}, ${entry.name}`}>
          {(close) => (
            <MenuItem
              danger
              icon={<Trash2 size={15} />}
              label={armed === "remove" ? t("Press again to remove") : t("Remove")}
              disabled={blocked}
              onSelect={() =>
                arm("remove", () => {
                  close();
                  onRemove();
                })
              }
            />
          )}
        </Dots>
      )}
    </li>
  );
}
