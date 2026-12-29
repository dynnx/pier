import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, Ellipsis, X } from "lucide-react";
import { ModalShell, useModalExit } from "@/components/modal-shell";
import { useT, useUiLanguage } from "@/lib/i18n";
import { confirmAction } from "@/lib/confirm-action";
import { useSectionBack } from "@/lib/section-back";
import type { SaveBackup, SaveTarget } from "@/lib/games/save-engine";
import { addSaveExtra } from "@/lib/games/save-library";
import { readSaveFolders, saveDisplayPath } from "@/lib/games/saves";
import { needsAnswer, saveDevices, saveStateLine, saveWhen } from "@/lib/games/save-view";
import { pickSaveFolder } from "@/hooks/use-save-overview";
import { useSaveProfile } from "@/hooks/use-save-profile";
import { useGameSaveBackups } from "@/hooks/use-game-save-backups";
import { GameSaveQuestion, SaveFolderChoice, saveFilesText } from "./game-save-question";
import { GameSaveRestore } from "./game-save-restore";
import "./game-saves.css";
import "./game-save-backups.css";

const SHOWN = 60;
const PHASES = {
  looking: "scanning",
  copying: "copying",
  checking: "verifying",
  restoring: "restoring",
} as const;

export function GameSaveBackupsModal({
  target,
  name,
  steamId,
  onClose,
  onAll,
}: {
  target: SaveTarget;
  name: string;
  steamId?: number;
  onClose: () => void;
  /** Opens the page with all games. */
  onAll?: () => void;
}) {
  const t = useT(),
    language = useUiLanguage(),
    id = useId(),
    profile = useSaveProfile();
  const saves = useGameSaveBackups(profile, target),
    { closing, close } = useModalExit(onClose);
  const { status, plan, receipt, busy } = saves;
  const [label, setLabel] = useState(""),
    [device, setDevice] = useState(""),
    [limit, setLimit] = useState(SHOWN),
    [open, setOpen] = useState(""),
    [changing, setChanging] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    reviewed = useRef("");
  const own = saves.overview?.device.id;
  const devices = useMemo(() => saveDevices(saves.backups, own), [saves.backups, own]);
  const chosen = devices.some((one) => one.id === device) ? device : "";
  const shown = chosen ? saves.backups.filter((one) => one.device.id === chosen) : saves.backups;
  const dismiss = () => {
    if (busy === "restore") return;
    saves.cancel();
    close();
  };
  useSectionBack(() => {
    if (plan && !busy) saves.leavePlan();
    else dismiss();
  }, true);
  // The place on the page follows: into the question, and back to the backup it was asked for.
  useEffect(() => {
    if (plan) {
      reviewed.current = plan.backup.id;
      scroll.current?.scrollTo?.({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    } else if (reviewed.current && !busy) {
      const from = [
        ...(scroll.current?.querySelectorAll<HTMLElement>("[data-save-review]") ?? []),
      ].find((one) => one.dataset.saveReview === reviewed.current);
      reviewed.current = "";
      (receipt ? heading.current : (from ?? heading.current))?.focus({ preventScroll: true });
    }
  }, [plan, busy, receipt]);

  const old = () => {
    try {
      return readSaveFolders(profile.id, target.gameId ?? "").source || undefined;
    } catch {
      return undefined;
    }
  };
  const chooseFolder = async () => {
    const path = await pickSaveFolder(
      t("games.backups.choose.source"),
      status?.folders[0]?.path ?? old(),
    );
    if (path) await saves.chooseFolders([path]);
  };
  const copyOut = async (backup: SaveBackup) => {
    const folder = await pickSaveFolder(t("games.saves.copyOut"));
    if (folder) await saves.exportTo(backup.id, folder);
  };
  const remove = async (backup: SaveBackup) => {
    if (
      await confirmAction({
        title: t("games.saves.deleteTitle", { when: saveWhen(backup.createdAt, language) }),
        message: [
          t("games.saves.deleteNote"),
          backup.places.includes("github") && t("games.saves.github.history"),
        ]
          .filter(Boolean)
          .join(" "),
        confirmLabel: t("common.delete"),
        destructive: true,
      })
    )
      await saves.remove(backup.id);
  };
  const kind = (backup: SaveBackup) =>
    backup.classic ? t("games.saves.classic") : t(`games.saves.kind.${backup.kind}`);
  const line = status && saveStateLine(status);
  const work = saves.work,
    percent = work?.totalBytes
      ? Math.min(100, Math.round((work.bytes / work.totalBytes) * 100))
      : undefined;
  const github = saves.overview?.github?.state;
  const copied =
    !!saves.overview?.places.length || (!!github && github !== "off" && github !== "approving");
  const newest = saves.backups.find((one) => one.device.id === own && !one.classic)?.id;
  const canRestore = !!plan?.token && plan.changes.length > 0 && plan.cross !== "unknown" && !busy;
  return (
    <ModalShell
      closing={closing}
      onDismiss={dismiss}
      width={680}
      labelledBy={id}
      backdropClassName="games-saves-backdrop"
    >
      <div className="games-saves gsaves">
        <header>
          {plan && (
            <button
              className="games-icon-button"
              aria-label={t("common.back")}
              disabled={!!busy}
              onClick={saves.leavePlan}
            >
              <ArrowLeft size={19} />
            </button>
          )}
          <div>
            <h2 id={id} ref={heading} tabIndex={-1}>
              {plan ? t("games.saves.restoreTitle") : name}
            </h2>
            <p>
              {plan
                ? name
                : line && !needsAnswer(status) && !["registry", "notFound"].includes(status.state)
                  ? [
                      t(line.key, line.vars),
                      status.lastBackupAt &&
                        t("games.saves.last", { when: saveWhen(status.lastBackupAt, language) }),
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : t("games.backups.title")}
            </p>
          </div>
          <button
            className="games-icon-button"
            aria-label={t("common.close")}
            onClick={dismiss}
            disabled={busy === "restore"}
          >
            <X size={19} />
          </button>
        </header>
        <div className="games-saves-scroll" ref={scroll}>
          {!saves.available ? (
            <p>{t("games.backups.desktop")}</p>
          ) : plan ? (
            <GameSaveRestore plan={plan} profile={profile} saves={saves} copyOut={copyOut} />
          ) : (
            <>
              {receipt && (
                <div className="gsaves-receipt" role="status">
                  <p>
                    <strong>{t(`games.saves.${receipt.outcome}`)}</strong>
                    {receipt.problem && <span>{t(`games.saves.problem.${receipt.problem}`)}</span>}
                  </p>
                  {receipt.outcome === "restored" && receipt.undo && (
                    <button
                      className="games-button"
                      disabled={!!busy}
                      onClick={() => void saves.review(receipt.undo!)}
                    >
                      {t("games.saves.undo")}
                    </button>
                  )}
                  <button
                    className="games-icon-button"
                    aria-label={t("common.close")}
                    onClick={saves.closeReceipt}
                  >
                    <X size={16} />
                  </button>
                </div>
              )}
              {saves.overview?.lowSpace && (
                <p className="gsaves-warning" role="status">
                  {t("games.saves.low")}
                </p>
              )}
              {status?.tooBig && (
                <p className="gsaves-warning">
                  {t("games.saves.github.gameTooBig", { path: status.tooBig.path })}
                </p>
              )}
              {status && (
                <GameSaveQuestion
                  key={status.state}
                  status={status}
                  profile={profile}
                  saves={saves}
                  chooseFolder={() => void chooseFolder()}
                />
              )}
              {saves.overview &&
                saves.overview.notice !== "save_newer" &&
                !status &&
                target.gameId &&
                !target.owner &&
                !profile.child && (
                  <section className="gsaves-question">
                    <p>{t("games.saves.notInLibrary")}</p>
                    <div className="gsaves-actions">
                      <button
                        className="games-button"
                        onClick={() => {
                          addSaveExtra(profile.id, {
                            id: target.gameId!,
                            name,
                            ...(steamId ? { steamId } : {}),
                          });
                        }}
                      >
                        {t("games.saves.lookAfter")}
                      </button>
                    </div>
                  </section>
                )}
              {status && status.folders.length > 0 && (
                <div className="gsaves-folder">
                  <div>
                    <h3>{t("games.backups.folder.source")}</h3>
                    {status.folders.map((folder) => (
                      <p key={folder.path} dir="auto">
                        {saveDisplayPath(folder.path)}
                      </p>
                    ))}
                    {status.registry.length > 0 && status.state !== "registry" && (
                      <p>{t("games.saves.registryPart")}</p>
                    )}
                  </div>
                  {!profile.child && (
                    <div className="gsaves-side">
                      <button
                        className="gsaves-link"
                        disabled={!!busy}
                        aria-expanded={status.suggestions.length ? changing : undefined}
                        onClick={() =>
                          status.suggestions.length ? setChanging(!changing) : void chooseFolder()
                        }
                      >
                        {t("games.saves.change")}
                      </button>
                      {status.folders.some((folder) => folder.kind === "custom") && (
                        <button
                          className="gsaves-link"
                          disabled={!!busy}
                          onClick={() => void saves.chooseFolders([])}
                        >
                          {t("games.saves.findItself")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {changing && status && status.suggestions.length > 0 && !profile.child && (
                <section className="gsaves-question">
                  <h3 id={`${id}-folder`}>{t("games.saves.state.ask")}</h3>
                  <SaveFolderChoice
                    labelledBy={`${id}-folder`}
                    status={status}
                    saves={saves}
                    chooseFolder={() => void chooseFolder().then(() => setChanging(false))}
                    leave={() => setChanging(false)}
                    done={() => setChanging(false)}
                  />
                </section>
              )}
              {status && !["ask", "notFound", "registry", "searching"].includes(status.state) && (
                <>
                  {!profile.child && (
                    <label className="gsaves-check">
                      <input
                        type="checkbox"
                        checked={status.state !== "off"}
                        disabled={!!busy || saves.overview?.settings.automatic === false}
                        onChange={(event) => void saves.setAutomatic(event.target.checked)}
                      />
                      <span>{t("games.saves.autoGame")}</span>
                    </label>
                  )}
                  {status.state !== "noSavesYet" &&
                    !(status.state === "problem" && status.problem === "save_recovery") && (
                      <form
                        className="gsaves-now"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void saves.backup(label).then((ok) => ok && setLabel(""));
                        }}
                      >
                        <input
                          aria-label={t("games.backups.label")}
                          placeholder={t("games.backups.label")}
                          value={label}
                          maxLength={240}
                          disabled={!!busy}
                          onChange={(event) => setLabel(event.target.value)}
                        />
                        <button
                          className={`games-button${needsAnswer(status) ? "" : " games-button-primary"}`}
                          disabled={!!busy}
                        >
                          {t("games.backups.create")}
                        </button>
                      </form>
                    )}
                </>
              )}
              <section className="gsaves-list" aria-busy={saves.loading}>
                <div className="gsaves-list-head">
                  <h3>
                    {t("games.saves.backups")}
                    {saves.backups.length > 0 && (
                      <span>{shown.length.toLocaleString(language)}</span>
                    )}
                  </h3>
                  {devices.length > 1 && (
                    <select
                      aria-label={t("games.saves.computer")}
                      value={chosen}
                      onChange={(event) => {
                        setDevice(event.target.value);
                        setLimit(SHOWN);
                      }}
                    >
                      <option value="">{t("games.saves.allComputers")}</option>
                      {devices.map((one) => (
                        <option key={one.id} value={one.id}>
                          {one.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {saves.away.length > 0 && (
                  <p className="gsaves-warning" role="status">
                    {t("games.saves.mayMiss", {
                      path: saves.away
                        .map((path) => (path === "github" ? "GitHub" : saveDisplayPath(path)))
                        .join(", "),
                    })}
                  </p>
                )}
                {saves.damaged > 0 && (
                  <p className="gsaves-warning">
                    {t("games.saves.damaged", { count: saves.damaged })}
                  </p>
                )}
                {saves.loading ? (
                  <p role="status">{t("common.loading")}</p>
                ) : !shown.length ? (
                  <p>{t("games.saves.never")}</p>
                ) : (
                  <ul>
                    {shown.slice(0, limit).map((backup) => {
                      const when = saveWhen(backup.createdAt, language),
                        more = open === backup.id;
                      return (
                        <li key={backup.id}>
                          <div className="gsaves-row">
                            <div>
                              <strong>
                                <time dateTime={new Date(backup.createdAt).toISOString()}>
                                  {when}
                                </time>
                                {backup.label && <span dir="auto">{backup.label}</span>}
                              </strong>
                              <small>
                                {[
                                  backup.device.name,
                                  kind(backup),
                                  saveFilesText(t, backup.files, backup.bytes),
                                  backup.clockOdd && t("games.saves.clock"),
                                  !backup.local && !backup.classic && t("games.saves.notHere"),
                                  backup.local &&
                                    !backup.classic &&
                                    copied &&
                                    !backup.places.length &&
                                    t("games.saves.notCopied"),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </small>
                            </div>
                            {backup.current ? (
                              <span className="gsaves-current">{t("games.saves.current")}</span>
                            ) : (
                              <button
                                className="games-button"
                                disabled={!!busy}
                                data-save-review={backup.id}
                                aria-label={t("games.saves.restoreNamed", {
                                  when,
                                  device: backup.device.name,
                                })}
                                onClick={() => void saves.review(backup.id)}
                              >
                                {t("games.saves.restore")}
                              </button>
                            )}
                            {!profile.child && (
                              <button
                                className="games-icon-button"
                                aria-label={t("games.saves.moreNamed", { when })}
                                aria-expanded={more}
                                onClick={() => setOpen(more ? "" : backup.id)}
                              >
                                <Ellipsis size={18} />
                              </button>
                            )}
                          </div>
                          {more && (
                            <div className="gsaves-more">
                              <button
                                className="gsaves-link"
                                disabled={!!busy}
                                onClick={() => void copyOut(backup)}
                              >
                                {t("games.saves.copyOut")}
                              </button>
                              {backup.classic || backup.id === newest ? (
                                <span>
                                  {t(
                                    backup.classic
                                      ? "games.saves.classicStays"
                                      : "games.saves.problem.save_newest",
                                  )}
                                </span>
                              ) : (
                                <button
                                  className="gsaves-link is-danger"
                                  disabled={!!busy}
                                  onClick={() => void remove(backup)}
                                >
                                  {t("common.delete")}
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {shown.length > limit && (
                  <button className="games-button" onClick={() => setLimit(limit + SHOWN)}>
                    {t("games.saves.more")}
                  </button>
                )}
              </section>
            </>
          )}
        </div>
        <footer>
          {saves.error && (
            <p className="gsaves-error" role="alert">
              {t(saves.error)}
            </p>
          )}
          {busy && ["backup", "plan", "restore", "export", "keep"].includes(busy) ? (
            <div className="games-saves-progress" role="status">
              <div>
                <span>
                  {t(
                    `games.backups.phase.${work ? PHASES[work.phase] : busy === "plan" ? "verifying" : "scanning"}`,
                  )}
                </span>
                {percent !== undefined && <strong>{percent}%</strong>}
                {busy !== "restore" && (
                  <button className="games-button" onClick={saves.cancel}>
                    {t("common.cancel")}
                  </button>
                )}
              </div>
              <div
                className="games-saves-progress-track"
                role="progressbar"
                aria-label={t("games.backups.progress")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
              >
                <span style={{ width: `${percent ?? 8}%` }} />
              </div>
            </div>
          ) : (
            <div className="games-saves-footer">
              {plan ? (
                <>
                  <span>{canRestore && t("games.saves.copyFirst")}</span>
                  <button className="games-button" onClick={saves.leavePlan}>
                    {t("common.cancel")}
                  </button>
                  {plan.cross !== "unknown" && plan.token && plan.changes.length > 0 && (
                    <button
                      className="games-button games-button-primary"
                      disabled={!canRestore}
                      onClick={() => void saves.restore()}
                    >
                      {t("games.saves.restore")}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span role="status" dir="auto">
                    {saves.done && t(saves.done.key, saves.done.vars)}
                  </span>
                  {onAll && (
                    <button className="gsaves-link" onClick={onAll}>
                      {t("games.saves.all")}
                    </button>
                  )}
                  <button className="games-button" onClick={dismiss}>
                    {t("common.close")}
                  </button>
                </>
              )}
            </div>
          )}
        </footer>
      </div>
    </ModalShell>
  );
}
