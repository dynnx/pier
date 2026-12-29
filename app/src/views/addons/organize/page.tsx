import { createPortal } from "react-dom";
import { ArrowLeft, ChevronDown, CloudUpload, History, Info, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cachedUserAddons,
  couldNotReadUserAddons,
  getUserAddonsRaw,
  type Addon,
} from "@/lib/addons";
import { resolveEffectiveStremioAuthKey } from "@/lib/auth";
import { isNuvioProviderActive, isNuvioSignedIn } from "@/lib/nuvio/nuvio-client";
import { couldNotReadNuvioAddons, fetchNuvioAddons } from "@/lib/nuvio/nuvio-sync";
import { loadInstalled, reorderInstalled, type InstalledAddon } from "@/lib/addon-store";
import { findEmptyAccount } from "@/lib/addons-store/empty-account";
import { askEmptyAccount } from "@/lib/addons-store/empty-account-question";
import { moveDeviceAddonsToAccount, type MoveStep } from "@/lib/addons-store/move-to-account";
import {
  applyOrderToItems,
  hostOf,
  loadBackups,
  moveItem,
  pushBackup,
  saveCollectionOrder,
  saveShownDisplayOrder,
  sequencesEqual,
  type AddonOrderBackup,
  type SaveStep,
} from "@/lib/addons-store/reorder";
import { refill, saveShownOrder } from "@/lib/addons-store/whole-order";
import { INSTALLED_GROUPS } from "@/lib/addons-store/installed-groups";
import { loadEBookExtensions } from "@/lib/ebook/extensions";
import { loadPluginKinds } from "@/lib/plugins";
import { useSettings } from "@/lib/settings";
import { loadSites } from "@/lib/video-sites/store";
import { canRunPlugins } from "@/views/plugins/studio/shared";
import { pushOverlayPin } from "@/lib/overlay-pin";
import { useSearchOpen } from "@/lib/search-context";
import { useT } from "@/lib/i18n";
import { groupLabel } from "../studio/installed";
import { BackupsPanel } from "./backups-card";
import { useEverything, type Elsewhere, type Entry } from "./everything";
import { OrganizeList, SectionCard, SkeletonRows } from "./section-card";
import { noticeFor, stepLabel as stepLabelFor, urlsOf, type Notice } from "./utils";
import { useDragList } from "./use-drag-list";

type Phase =
  | { kind: "loading" }
  | { kind: "loadError"; nuvio?: boolean }
  | { kind: "ready" }
  | { kind: "saving"; step: SaveStep };

/** One group of the Installed page, with a drag of its own. */
function Group({
  title,
  entries,
  busy,
  onMove,
  onDragging,
}: {
  title: string;
  entries: Entry[];
  busy: boolean;
  onMove: (entries: Entry[], from: number, to: number) => void;
  onDragging: (dragging: boolean) => void;
}) {
  const move = (from: number, to: number) => onMove(entries, from, to);
  const drag = useDragList(entries.length, move);
  const dragging = drag.dragIndex != null;
  useEffect(() => {
    if (!dragging) return;
    onDragging(true);
    return () => onDragging(false);
  }, [dragging, onDragging]);
  return (
    <SectionCard title={title} count={entries.length}>
      <OrganizeList
        entries={entries}
        drag={drag}
        busy={busy}
        onMove={(i, delta) => move(i, i + delta)}
        onMoveTop={(i) => move(i, 0)}
      />
    </SectionCard>
  );
}

/** `entries` in the order of `keys`; ones it doesn't have stay behind them. */
function arrange(entries: Entry[], keys: string[] | null): Entry[] {
  if (!keys) return entries;
  const at = new Map(keys.map((key, i) => [key, i]));
  const spot = (one: Entry) => at.get(one.key) ?? keys.length;
  return [...entries].sort((a, b) => spot(a) - spot(b));
}
const keysOf = (entries: Entry[]) => entries.map((one) => one.key);
const stremioOf = (entries: Entry[]) => entries.flatMap((one) => (one.item ? [one.item] : []));

export function OrganizeAddonsPage({
  authKey,
  onClose,
  onSaved,
}: {
  authKey: string | null;
  onClose: () => void;
  onSaved: (scope: "cloud" | "local") => void;
}) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [cloud, setCloud] = useState<Addon[]>([]);
  const [device, setDevice] = useState<InstalledAddon[]>([]);
  const [elsewhere, setElsewhere] = useState<Elsewhere[]>([]);
  /** The order on the page once something was moved. */
  const [keys, setKeys] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const { settings } = useSettings();
  const nuvioAddonMode = settings.nuvioAddonMode ?? "separate";
  const [backupsKey, setBackupsKey] = useState(0);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [moving, setMoving] = useState<MoveStep | null>(null);
  const backupsWrapRef = useRef<HTMLDivElement>(null);
  const backedUpRef = useRef(false);
  const backupCount = useMemo(() => loadBackups().length, [backupsKey]);

  const load = useCallback(async () => {
    setPhase({ kind: "loading" });
    setNotice(null);
    setKeys(null);
    // One that is not read yet would be put at the end.
    await Promise.allSettled([
      canRunPlugins() ? loadPluginKinds() : loadEBookExtensions(),
      loadSites(),
    ]);
    const cloud = authKey ? await getUserAddonsRaw(authKey) : [];
    if (cloud == null) {
      setPhase({ kind: "loadError" });
      return;
    }
    // What plays here and isn't of this account, in the order the player reads it.
    const nuvio = isNuvioProviderActive();
    const signedIn = nuvio && isNuvioSignedIn();
    const firstKey =
      authKey || (nuvio && nuvioAddonMode !== "combined")
        ? null
        : resolveEffectiveStremioAuthKey(null);
    const first = firstKey ? await cachedUserAddons(firstKey) : [];
    if (firstKey && couldNotReadUserAddons(firstKey)) {
      setPhase({ kind: "loadError" });
      return;
    }
    const ofNuvio = signedIn ? await fetchNuvioAddons(undefined, { withOff: true }) : [];
    if (signedIn && couldNotReadNuvioAddons()) {
      setPhase({ kind: "loadError", nuvio: true });
      return;
    }
    const cloudUrls = new Set(cloud.map((a) => a.transportUrl));
    setCloud(cloud);
    const known = new Set(cloudUrls);
    const once = (list: Addon[]) =>
      list.filter((one) => !known.has(one.transportUrl) && !!known.add(one.transportUrl));
    setElsewhere([
      { addons: once(first), nuvio: false },
      { addons: once(ofNuvio), nuvio: true },
    ]);
    setDevice(loadInstalled().filter((d) => !cloudUrls.has(d.transportUrl)));
    setPhase({ kind: "ready" });
  }, [authKey, nuvioAddonMode]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => pushOverlayPin(), []);

  const theirs = new Set(
    elsewhere.flatMap(({ addons }) => addons.map((addon) => addon.transportUrl)),
  );
  const baseline = useEverything(
    cloud,
    device.filter((one) => !theirs.has(one.transportUrl)),
    elsewhere,
  );
  const working = arrange(baseline, keys);
  const move = (group: Entry[], from: number, to: number) =>
    setKeys(keysOf(refill(working, moveItem(group, from, to))));

  const searchOpen = useSearchOpen();
  const escBlockRef = useRef(false);
  const backupsOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    escBlockRef.current = searchOpen || phase.kind === "saving" || moving != null || dragging;
    backupsOpenRef.current = backupsOpen;
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (backupsOpenRef.current) {
        e.preventDefault();
        setBackupsOpen(false);
        return;
      }
      if (escBlockRef.current) return;
      e.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (!backupsOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!backupsWrapRef.current?.contains(e.target as Node)) setBackupsOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [backupsOpen]);

  const inAccount = new Set<unknown>(cloud);
  const ofAccount = (entries: Entry[]) =>
    stremioOf(entries).filter((one): one is Addon => inAccount.has(one));
  const nextCloud = ofAccount(working);
  // The order here can differ from the account's before anything was moved.
  const cloudDirty =
    !sequencesEqual(urlsOf(nextCloud), urlsOf(ofAccount(baseline))) &&
    !sequencesEqual(urlsOf(nextCloud), urlsOf(cloud));
  const dirty = !sequencesEqual(keysOf(working), keysOf(baseline));
  const whole = { order: keysOf(baseline), all: baseline.map((one) => one.name) };
  const saving = phase.kind === "saving";

  const saveHere = () => {
    const urls = urlsOf(stremioOf(working));
    // Only what is asked together with something that was moved.
    const moved = new Set(
      INSTALLED_GROUPS.flatMap((id) => {
        const [now, before] = [working, baseline].map((all) => all.filter((e) => e.group === id));
        return sequencesEqual(keysOf(now!), keysOf(before!)) ? [] : now!.map((one) => one.lane);
      }),
    );
    try {
      saveShownOrder(keysOf(working.filter((one) => moved.has(one.lane))));
      if (!sequencesEqual(urls, urlsOf(stremioOf(baseline)))) {
        saveShownDisplayOrder(urls);
        reorderInstalled(urls);
      }
    } catch (e) {
      console.warn("[addons] local order mirror failed", e);
    }
  };

  const handleSave = async () => {
    if (!dirty || phase.kind !== "ready") return;
    setNotice(null);
    try {
      if (cloudDirty && authKey) {
        setPhase({ kind: "saving", step: "checking" });
        const result = await saveCollectionOrder(
          authKey,
          cloud,
          nextCloud,
          backedUpRef.current,
          (step) => setPhase({ kind: "saving", step }),
          whole,
        );
        if (!result.ok) {
          if (result.stage === "write" || result.stage === "verify") backedUpRef.current = true;
          if (result.stage === "validate") {
            console.warn("[addons] reorder blocked by validation", result.reason);
          }
          setBackupsKey((k) => k + 1);
          setPhase({ kind: "ready" });
          setNotice(noticeFor(result));
          return;
        }
        backedUpRef.current = true;
        saveHere();
        onSaved("cloud");
        return;
      }
      if (!backedUpRef.current) pushBackup(cloud, whole);
      saveHere();
      onSaved("local");
    } catch (e) {
      console.warn("[addons] reorder save failed", e);
      setPhase({ kind: "ready" });
      setNotice({
        tone: "danger",
        text: t(
          "Something unexpected went wrong. Nothing may have been written. Retry to re-check.",
        ),
        retry: true,
      });
    }
  };

  const handleMoveAll = async () => {
    if (!authKey || moving != null || saving || dirty || device.length === 0) return;
    setNotice(null);
    setMoving("preparing");
    try {
      const result = await moveDeviceAddonsToAccount(authKey, device, setMoving);
      setBackupsKey((k) => k + 1);
      if (!result.ok) {
        const empty =
          result.stage === "fetch" ? await findEmptyAccount({ again: true, waitMs: 1000 }) : null;
        if (empty) {
          askEmptyAccount(empty);
          return;
        }
        setNotice({
          tone: "danger",
          text:
            result.stage === "fetch"
              ? t("Couldn't reach Stremio to confirm your collection. Nothing was written.")
              : result.stage === "write"
                ? t(
                    "Stremio didn't confirm the move. Your collection may be unchanged. Reload to see the current state.",
                  )
                : t(
                    "Moved, but Pier couldn't confirm the result. Reload to see the current state.",
                  ),
          reload: true,
        });
        return;
      }
      await load();
      if (result.moved === 0) {
        setNotice({ tone: "info", text: t("Everything here is already in your account.") });
        return;
      }
      const movedText =
        result.moved === 1
          ? t("Moved 1 addon to your Stremio account. It now syncs everywhere you sign in.")
          : t("Moved {n} addons to your Stremio account. They now sync everywhere you sign in.", {
              n: result.moved,
            });
      const skippedText =
        result.skipped.length > 0
          ? " " +
            t("Couldn't reach {names}, so they stayed on this device.", {
              names: result.skipped.join(", "),
            })
          : "";
      setNotice({ tone: "info", text: movedText + skippedText });
    } finally {
      setMoving(null);
    }
  };

  const handleBackupNow = () => {
    if (working.length === 0) return;
    pushBackup(nextCloud, { order: keysOf(working), all: working.map((one) => one.name) });
    setBackupsKey((k) => k + 1);
    setNotice({
      tone: "info",
      text: t("Backed up. The current order is saved in the Backups panel."),
    });
  };

  const handleRestore = (backup: AddonOrderBackup) => {
    if (backup.order) setKeys(backup.order);
    else {
      // One from before Pier kept the order of everything only knows the account.
      const own = working.filter((one) => inAccount.has(one.item));
      const items = applyOrderToItems(nextCloud, backup.urls);
      setKeys(
        keysOf(
          refill(
            working,
            items.map((item) => own.find((one) => one.item === item)!),
          ),
        ),
      );
    }
    setBackupsOpen(false);
    setNotice({
      tone: "info",
      text: t(
        "Backup loaded into the editor. Addons added since stay at the end. Nothing changes until you press Save.",
      ),
    });
  };

  const stepLabel = phase.kind === "saving" ? stepLabelFor(phase.step) : null;
  const showBackups = phase.kind !== "loadError";

  return createPortal(
    <div className="fixed inset-0 z-[185] flex flex-col bg-canvas animate-in fade-in duration-150">
      <header
        data-tauri-drag-region
        className="relative z-50 shrink-0 border-b border-edge-soft bg-canvas/85 backdrop-blur-xl"
      >
        <div className="mx-auto flex w-full max-w-[1160px] items-center gap-4 px-6 py-5 sm:px-10">
          <button
            onClick={onClose}
            disabled={saving || moving != null}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-elevated text-ink-muted ring-1 ring-edge-soft transition-colors hover:bg-raised hover:text-ink disabled:opacity-40"
            aria-label={t("Back to addons")}
            title={t("Back to addons")}
          >
            <ArrowLeft size={18} strokeWidth={2.2} className="dir-icon" />
          </button>
          <div className="flex min-w-0 flex-1 flex-col">
            <h1 className="truncate font-display text-[26px] font-medium tracking-tight text-ink sm:text-[30px]">
              {t("Organize addons")}
            </h1>
            <p className="hidden truncate text-[13px] text-ink-muted sm:block">
              {t(
                "This order drives your catalog rows and the default stream order. A stream priority set in Settings overrides it for streams.",
              )}
            </p>
          </div>
          {showBackups && (
            <div ref={backupsWrapRef} className="relative shrink-0">
              <button
                onClick={() => setBackupsOpen((v) => !v)}
                className={`flex h-11 items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold ring-1 transition-colors ${
                  backupsOpen
                    ? "bg-raised text-ink ring-edge"
                    : "bg-elevated text-ink-muted ring-edge-soft hover:bg-raised hover:text-ink"
                }`}
              >
                <History size={15} strokeWidth={2.2} />
                {t("Backups")}
                {backupCount > 0 && (
                  <span className="rounded-full bg-accent/15 px-2 text-[11px] font-bold text-accent">
                    {backupCount}
                  </span>
                )}
                <ChevronDown
                  size={14}
                  strokeWidth={2.4}
                  className={`transition-transform duration-200 ${backupsOpen ? "rotate-180" : ""}`}
                />
              </button>
              {backupsOpen && (
                <div className="menu-card absolute end-0 top-[calc(100%+12px)] z-20 max-h-[64vh] w-[min(92vw,420px)] overflow-y-auto rounded-2xl border border-edge bg-elevated shadow-[0_28px_72px_-20px_rgba(0,0,0,0.7)] animate-popover-in">
                  <BackupsPanel
                    refreshKey={backupsKey}
                    busy={saving}
                    canBackup={working.length > 0 && phase.kind === "ready"}
                    onBackupNow={handleBackupNow}
                    onRestore={handleRestore}
                  />
                </div>
              )}
            </div>
          )}
          {phase.kind !== "loadError" && (
            <div className="flex shrink-0 items-center gap-2.5">
              <button
                onClick={onClose}
                disabled={saving || moving != null}
                className="flex h-11 items-center rounded-full bg-elevated px-5 text-[13.5px] font-semibold text-ink-muted ring-1 ring-edge-soft transition-colors hover:bg-raised hover:text-ink disabled:opacity-40"
              >
                {t("Cancel")}
              </button>
              <button
                onClick={() => void handleSave()}
                disabled={!dirty || phase.kind !== "ready" || moving != null}
                className={`flex h-11 items-center gap-2 rounded-full bg-ink px-6 text-[14px] font-semibold text-canvas transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 ${
                  dirty && !saving ? "ring-2 ring-accent/50" : ""
                }`}
              >
                {stepLabel ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    {stepLabel}
                  </>
                ) : (
                  t("Save order")
                )}
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1160px] px-6 py-8 sm:px-10">
          {phase.kind === "loadError" ? (
            <div className="mx-auto flex max-w-md flex-col items-center gap-5 py-20 text-center">
              <p className="text-[15px] leading-relaxed text-ink-muted">
                {phase.nuvio
                  ? t(
                      "Couldn't load your Nuvio add-ons. Nothing can be reordered safely without them.",
                    )
                  : t(
                      "Couldn't load your Stremio collection. Nothing can be reordered safely without it.",
                    )}
              </p>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => void load()}
                  className="flex h-12 items-center rounded-full bg-ink px-6 text-[14.5px] font-semibold text-canvas transition-opacity hover:opacity-90"
                >
                  {t("Try again")}
                </button>
                <button
                  onClick={onClose}
                  className="flex h-12 items-center rounded-full bg-elevated px-6 text-[14.5px] font-semibold text-ink-muted ring-1 ring-edge-soft transition-colors hover:bg-raised hover:text-ink"
                >
                  {t("Go back")}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              <div className="flex min-w-0 flex-col gap-6">
                {notice && (
                  <div
                    className={`flex flex-col gap-3 rounded-2xl px-5 py-4 text-[13.5px] ring-1 ${
                      notice.tone === "danger"
                        ? "bg-danger/15 text-danger ring-danger/30"
                        : "bg-elevated/70 text-ink-muted ring-edge"
                    }`}
                  >
                    <p className="leading-relaxed">{notice.text}</p>
                    {(notice.retry || notice.reload) && (
                      <div className="flex items-center gap-2.5">
                        {notice.retry && (
                          <button
                            onClick={() => void handleSave()}
                            className="rounded-full bg-raised px-4 py-1.5 text-[12.5px] font-semibold text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
                          >
                            {t("Retry")}
                          </button>
                        )}
                        {notice.reload && (
                          <button
                            onClick={() => void load()}
                            className="rounded-full bg-raised px-4 py-1.5 text-[12.5px] font-semibold text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
                          >
                            {t("Reload list")}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {phase.kind === "loading" ? (
                  <SkeletonRows />
                ) : working.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-edge-soft bg-canvas/30 px-5 py-4 text-[13.5px] text-ink-subtle">
                    {t("No addons installed yet")}
                  </p>
                ) : (
                  INSTALLED_GROUPS.map((id) => {
                    const entries = working.filter((one) => one.group === id);
                    return entries.length > 0 ? (
                      <Group
                        key={id}
                        title={groupLabel(t, id)}
                        entries={entries}
                        busy={saving || moving != null}
                        onMove={move}
                        onDragging={setDragging}
                      />
                    ) : null;
                  })
                )}
                {authKey && phase.kind !== "loading" && device.length > 0 && (
                  <SectionCard
                    title={t("On this device only")}
                    sub={t("These live in Pier on this computer and never touch your account.")}
                    count={device.length}
                    action={
                      <button
                        onClick={() => void handleMoveAll()}
                        disabled={saving || moving != null || dirty}
                        title={
                          dirty
                            ? t("Save or discard your order changes first")
                            : t("Add every addon below to your Stremio account")
                        }
                        className="flex h-9 items-center gap-1.5 rounded-full bg-raised px-3.5 text-[12.5px] font-semibold text-ink-muted ring-1 ring-edge-soft transition-colors hover:bg-elevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {moving != null ? (
                          <>
                            <Loader2 size={13} className="animate-spin" />
                            {moving === "preparing"
                              ? t("Checking")
                              : moving === "saving"
                                ? t("Saving")
                                : t("Verifying")}
                          </>
                        ) : (
                          <>
                            <CloudUpload size={14} strokeWidth={2.2} />
                            {t("Move all to account")}
                          </>
                        )}
                      </button>
                    }
                  >
                    <p className="text-[13.5px] leading-relaxed text-ink">
                      {device
                        .map((one) => one.manifest?.name ?? hostOf(one.transportUrl))
                        .join(", ")}
                    </p>
                  </SectionCard>
                )}
              </div>

              <div className="flex flex-col gap-6 lg:sticky lg:top-6 lg:self-start">
                <section className="rounded-2xl border border-edge-soft bg-elevated/40 p-5">
                  <div className="mb-2 flex items-center gap-2">
                    <Info size={15} strokeWidth={2.2} className="text-ink-muted" />
                    <h2 className="font-display text-[18px] font-medium tracking-tight text-ink">
                      {t("Good to know")}
                    </h2>
                  </div>
                  <ul className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-ink-muted">
                    <li>
                      {t(
                        "Number 1 answers first when you press Play, unless Settings has a stream priority.",
                      )}
                    </li>
                    <li>
                      {t("For manga, comics and books, the results of number 1 stand first.")}
                    </li>
                    {settings.pluginsGroupByRepo && (
                      <li>
                        {t(
                          "Add-ons from one list answer together while Settings groups them by list.",
                        )}
                      </li>
                    )}
                    <li>
                      {authKey
                        ? t(
                            "The order of your Stremio add-ons also goes to every Stremio app signed into this account.",
                          )
                        : t("Sign in to Stremio to organize the addons synced to your account.")}
                    </li>
                    <li>
                      {t("The order also decides which addon's rows win on your Home screen.")}
                    </li>
                    <li>
                      {t("Nothing changes until you press Save. Leaving this page discards edits.")}
                    </li>
                    <li>
                      {t(
                        "The Backups button at the top keeps your last five orders. One click restores any of them.",
                      )}
                    </li>
                    <li>
                      {t(
                        "Pier double-checks with Stremio after saving, so a half-written order can't slip through.",
                      )}
                    </li>
                  </ul>
                </section>
              </div>
            </div>
          )}
        </div>
        <div className="h-10" />
      </div>
    </div>,
    document.body,
  );
}
