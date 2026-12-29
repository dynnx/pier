import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, X } from "lucide-react";
import { Button, Dialog } from "@/components/studio";
import { activeProfileId } from "@/lib/addon-store";
import {
  addRecommended,
  hasRecommended,
  RECOMMENDED,
  type Recommended as Item,
} from "@/lib/addons-store/recommended";
import { useT } from "@/lib/i18n";
import { loadErrorText } from "@/lib/load-error";
import { loadPluginKinds } from "@/lib/plugins";
import { useActiveKid } from "@/lib/profiles";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { canRunPlugins, Spinner, type RepoItem } from "@/views/plugins/studio/shared";
import { start, useAdding } from "./actions";
import { BOOKS, FILMS } from "./art";
import { AddonIcon } from "./icon";

const HIDDEN = "harbor.addons.recommended.hidden.v1";
/** Something was added from here, so the page has no more to ask. */
const USED = "harbor.addons.recommended.used.v1";
const keyOf = (one: Item) => `recommended|${one.id}`;

/** What was added since the list was opened, and how to take it back, for as long as Pier is open. */
type Last = { profile: string; undo: { id: string; back: () => Promise<void> }[] };
let last: Last | null = null;
let version = 0;
const listeners = new Set<() => void>();
function changed(): void {
  version++;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const useVersion = () =>
  useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
const lastHere = () => (last?.profile === activeProfileId() ? last : null);

async function add(items: Item[]): Promise<void> {
  const profile = activeProfileId();
  await Promise.all(
    items.map((one) =>
      start(keyOf(one), async () => {
        // The rest was asked for by whoever is not here any more.
        if (activeProfileId() !== profile) return;
        const back = await addRecommended(one);
        if (!back) return;
        const before = last?.profile === profile ? last.undo : [];
        const undo = [...before.filter(({ id }) => id !== one.id), { id: one.id, back }];
        last = { profile, undo };
        setItemWithRecovery(USED, "1");
        changed();
      }),
    ),
  );
}

async function takeBack(): Promise<void> {
  const run = lastHere();
  const failures: unknown[] = [];
  for (const one of run?.undo ?? []) {
    try {
      await one.back();
      run!.undo = run!.undo.filter((other) => other !== one);
      changed();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw failures[0];
  localStorage.removeItem(USED);
  changed();
}

const KIND = {
  repo: "Repository by {name}",
  addon: "Add-on by {name}",
  library: "Library by {name}",
};

/**
 * Legal add-ons and lists to start with. Without a repository that has something in it the page
 * asks; otherwise it is one quiet line, until it is sent away.
 */
export function Recommended({
  repos,
  installedIds,
  open,
  onOpen,
  onRepos,
  onChanged,
}: {
  repos: RepoItem[];
  installedIds: ReadonlySet<string>;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** To the page of repositories, where there is one. */
  onRepos?: () => void;
  /** Add-ons were added or taken back. */
  onChanged: () => void;
}) {
  const t = useT();
  const kid = useActiveKid() !== null;
  const runtime = canRunPlugins();
  useVersion();
  const [ready, setReady] = useState(!runtime);
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN) !== null);
  // The lists are read from the disk first. Until then nobody can say that there are none.
  useEffect(() => {
    if (ready) return;
    let here = true;
    void loadPluginKinds().finally(() => here && setReady(true));
    return () => void (here = false);
  }, [ready]);
  const { undoing, failed, undo } = useUndo(onChanged);
  const { steps } = useAdding();

  if (kid) return null;
  const items = RECOMMENDED.filter((one) => runtime || one.what !== "repo");
  const left = items.filter((one) => !hasRecommended(one, installedIds)).length;
  const added = lastHere()?.undo.length ?? 0;
  const busy = items.some((one) => steps.get(keyOf(one)) === "busy");
  const asks =
    ready &&
    left > 0 &&
    localStorage.getItem(USED) === null &&
    repos.every(({ repo }) => !repo.entries.length && !repo.loading && !repo.error);

  return (
    <>
      {asks ? (
        <section className="ab-rec" data-recommended="ask">
          <div className="ab-rec-words">
            <h2>
              {!onRepos
                ? t("Pier has a few free and legal add-ons to recommend.")
                : t(repos.length ? "Your repositories are empty" : "You have no repositories yet")}
            </h2>
            {onRepos && <p>{t("Start with a few free and legal ones, or add your own.")}</p>}
            <div>
              <button type="button" className="ab-solid" onClick={() => onOpen(true)}>
                {t("Add recommended")}
              </button>
              {onRepos && (
                <button type="button" className="ab-quiet" onClick={onRepos}>
                  {t("Go to Repositories")}
                </button>
              )}
            </div>
          </div>
          <div className="ab-rec-pictures" aria-hidden>
            {[BOOKS[4], FILMS[0], BOOKS[5], FILMS[2], BOOKS[3]].map((src) => (
              <img key={src} src={src} alt="" draggable={false} />
            ))}
          </div>
        </section>
      ) : (
        ready &&
        !hidden &&
        (left > 0 || added > 0) && (
          <p className="ab-note" data-recommended="line">
            <span role="status">
              {failed ??
                (added
                  ? t("{count} added.", { count: added })
                  : t("Pier has a few free and legal add-ons to recommend."))}
            </span>
            {added > 0 && (
              <button type="button" className="ab-quiet" disabled={undoing || busy} onClick={undo}>
                {t("Undo")}
              </button>
            )}
            {left > 0 && (
              <button type="button" className="ab-quiet" onClick={() => onOpen(true)}>
                {t("See recommended")}
              </button>
            )}
            <button
              type="button"
              className="ab-quiet"
              aria-label={t("Hide")}
              onClick={() => {
                setItemWithRecovery(HIDDEN, "1");
                setHidden(true);
              }}
            >
              <X aria-hidden />
            </button>
          </p>
        )
      )}
      {open && (
        <List
          items={items}
          installedIds={installedIds}
          onClose={() => onOpen(false)}
          onChanged={onChanged}
        />
      )}
    </>
  );
}

function useUndo(onChanged: () => void) {
  const t = useT();
  const [undoing, setUndoing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const undo = async () => {
    setUndoing(true);
    setFailed(null);
    try {
      await takeBack();
    } catch (error) {
      setFailed(loadErrorText(error, t("That didn't work. Try again.")));
    } finally {
      setUndoing(false);
      onChanged();
    }
  };
  return { undoing, failed, undo: () => void undo() };
}

function List({
  items,
  installedIds,
  onClose,
  onChanged,
}: {
  items: Item[];
  installedIds: ReadonlySet<string>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useT();
  useVersion();
  const { steps, errors } = useAdding();
  const { undoing, failed, undo } = useUndo(onChanged);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLUListElement>(null);
  const begun = useRef(false);
  const has = (one: Item) => hasRecommended(one, installedIds);
  const busy = items.some((one) => steps.get(keyOf(one)) === "busy");
  const chosen = items.filter((one) => !has(one) && !off.has(one.id));
  const added = lastHere()?.undo.length ?? 0;
  const done = !busy && items.every(has);
  return (
    <Dialog
      onClose={onClose}
      width={600}
      title={t("Recommended")}
      description={t("All of these are free and legal. Choose what you want.")}
      footer={
        <>
          {added > 0 && !busy && (
            <Button
              variant="ghost"
              disabled={undoing}
              onClick={() => {
                // The button goes away with what it takes back.
                list.current?.querySelector("button")?.focus();
                undo();
              }}
            >
              {t("Undo")}
            </Button>
          )}
          <Button
            variant="primary"
            // It keeps the focus while it works.
            aria-disabled={busy || undoing || (!done && !chosen.length) || undefined}
            className={busy || undoing || (!done && !chosen.length) ? "opacity-60" : ""}
            icon={busy ? <Spinner /> : undefined}
            onClick={() => {
              if (done) return onClose();
              if (busy || undoing || !chosen.length) return;
              if (!begun.current) last = null;
              begun.current = true;
              void add(chosen).then(onChanged);
            }}
          >
            {t(done ? "Done" : busy ? "Adding…" : "Add chosen")}
          </Button>
        </>
      }
    >
      <ul ref={list} className="ab-rec-list">
        {items.map((one) => {
          const step = steps.get(keyOf(one));
          const there = step !== "busy" && has(one);
          const on = there || !off.has(one.id);
          const problem = there || step === "busy" ? undefined : errors.get(keyOf(one));
          return (
            <li key={one.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-disabled={there || busy || undoing || undefined}
                data-recommend={one.id}
                data-there={there || undefined}
                onClick={() => {
                  if (there || busy || undoing) return;
                  const next = new Set(off);
                  if (!next.delete(one.id)) next.add(one.id);
                  setOff(next);
                }}
              >
                <AddonIcon name={one.mark ?? one.name} />
                <span className="ab-rec-text">
                  <b>{one.name}</b>
                  <span>{t(one.about)}</span>
                  <small>{t(KIND[one.what], { name: one.by })}</small>
                  {problem !== undefined && (
                    <em role="alert">
                      {loadErrorText(
                        /no-answer|full/.test(String((problem as Error)?.message)) ? null : problem,
                        t("It could not be added. Try again."),
                      )}
                    </em>
                  )}
                </span>
                {step === "busy" ? (
                  <Spinner size={18} />
                ) : there ? (
                  <span className="ab-rec-there">{t("Added")}</span>
                ) : (
                  <span className="ab-rec-tick">
                    {on && <Check size={14} strokeWidth={3} aria-hidden />}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {failed && (
        <p role="alert" className="pt-2 text-[13.5px] text-danger">
          {failed}
        </p>
      )}
    </Dialog>
  );
}
