import { useId, useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { SaveGameStatus, SaveProfile } from "@/lib/games/save-engine";
import type { GameSaveBackups } from "@/hooks/use-game-save-backups";
import { saveStateLine, saveWhen } from "@/lib/games/save-view";
import { saveDisplayPath } from "@/lib/games/saves";
import { transferBytes } from "@/lib/games/transfers";

export function saveFilesText(t: ReturnType<typeof useT>, files: number, bytes: number) {
  return `${t(files === 1 ? "games.backups.oneFile" : "games.backups.files", { count: files })} · ${transferBytes(bytes)}`;
}

/** The folders Pier found that may be the right ones. None is used before it is ticked. */
export function SaveFolderChoice({
  labelledBy,
  status,
  saves,
  chooseFolder,
  leave,
  done,
}: {
  labelledBy: string;
  status: SaveGameStatus;
  saves: GameSaveBackups;
  chooseFolder: () => void;
  leave?: () => void;
  done?: () => void;
}) {
  const t = useT(),
    language = useUiLanguage(),
    busy = !!saves.busy;
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <>
      <fieldset aria-labelledby={labelledBy}>
        {status.suggestions.map((one) => (
          <label key={one.path} className="gsaves-choice">
            <input
              type="checkbox"
              checked={picked.includes(one.path)}
              disabled={busy}
              onChange={(event) =>
                setPicked(
                  event.target.checked
                    ? [...picked, one.path]
                    : picked.filter((path) => path !== one.path),
                )
              }
            />
            <span>
              <strong dir="auto">{saveDisplayPath(one.path)}</strong>
              <small>
                {t("games.saves.changedAt", { when: saveWhen(one.changedAt, language) })} ·{" "}
                {saveFilesText(t, one.files, one.bytes)}
              </small>
            </span>
          </label>
        ))}
      </fieldset>
      {status.suggestions.length > 1 && <p>{t("games.saves.askNote")}</p>}
      <div className="gsaves-actions">
        <button
          className="games-button games-button-primary"
          disabled={busy || !picked.length}
          onClick={() => void saves.chooseFolders(picked).then((ok) => ok && done?.())}
        >
          {t("games.saves.useFolder")}
        </button>
        <button className="games-button" disabled={busy} onClick={chooseFolder}>
          {t("games.saves.otherFolder")}
        </button>
        {leave && (
          <button className="gsaves-link" disabled={busy} onClick={leave}>
            {t(done ? "common.cancel" : "games.saves.notNow")}
          </button>
        )}
      </div>
    </>
  );
}

/** What Pier needs to know, or has to say, about one game before its list of backups. */
export function GameSaveQuestion({
  status,
  profile,
  saves,
  chooseFolder,
}: {
  status: SaveGameStatus;
  profile: SaveProfile;
  saves: GameSaveBackups;
  chooseFolder: () => void;
}) {
  const t = useT(),
    language = useUiLanguage(),
    id = useId();
  const line = saveStateLine(status),
    busy = !!saves.busy;
  const title = <h3 id={id}>{t(line.key, line.vars)}</h3>;
  const found = status.state === "notFound" && status.suggestions.length > 0 && !profile.child;
  if (status.state === "ask" || found)
    return (
      <section className="gsaves-question" aria-labelledby={id}>
        {title}
        {profile.child ? (
          <p>{t("games.saves.askGrownUp")}</p>
        ) : (
          <>
            <SaveFolderChoice
              labelledBy={id}
              status={status}
              saves={saves}
              chooseFolder={chooseFolder}
              leave={status.state === "ask" ? () => void saves.dismiss() : undefined}
            />
          </>
        )}
      </section>
    );
  if ((status.state === "newerElsewhere" || status.state === "conflict") && status.other) {
    const other = status.other;
    return (
      <section className="gsaves-question" aria-labelledby={id}>
        {title}
        <dl className="gsaves-versus">
          <div>
            <dt>{other.device.name}</dt>
            <dd>{saveWhen(other.createdAt, language)}</dd>
          </div>
          <div>
            <dt>{t("games.saves.thisComputer")}</dt>
            <dd>
              {status.lastBackupAt
                ? saveWhen(status.lastBackupAt, language)
                : t("games.saves.never")}
            </dd>
          </div>
        </dl>
        <p>{t("games.saves.otherStays")}</p>
        <div className="gsaves-actions">
          <button
            className={`games-button${status.state === "newerElsewhere" ? " games-button-primary" : ""}`}
            disabled={busy}
            data-save-review={other.backupId}
            onClick={() => void saves.review(other.backupId)}
          >
            {t("games.saves.useTheirs", { device: other.device.name })}
          </button>
          <button className="games-button" disabled={busy} onClick={() => void saves.keepMine()}>
            {t("games.saves.keepMine")}
          </button>
        </div>
      </section>
    );
  }
  if (status.state === "registry")
    return (
      <section className="gsaves-question" aria-labelledby={id}>
        {title}
        <p>{t("games.saves.registryNote")}</p>
      </section>
    );
  if (status.state === "notFound")
    return (
      <section className="gsaves-question" aria-labelledby={id}>
        {title}
        <p>{t(profile.child ? "games.saves.askGrownUp" : "games.saves.notFoundNote")}</p>
        {!profile.child && (
          <div className="gsaves-actions">
            <button className="games-button" disabled={busy} onClick={chooseFolder}>
              {t("games.saves.chooseFolder")}
            </button>
          </div>
        )}
      </section>
    );
  if (status.state === "problem" && status.problem === "save_recovery")
    return (
      <section className="gsaves-question" aria-labelledby={id}>
        {title}
        <div className="gsaves-actions">
          {status.undo && (
            <button
              className="games-button games-button-primary"
              disabled={busy}
              data-save-review={status.undo}
              onClick={() => void saves.review(status.undo!)}
            >
              {t("games.saves.undo")}
            </button>
          )}
          <button className="games-button" disabled={busy} onClick={() => void saves.keepMine()}>
            {t("games.saves.keepMine")}
          </button>
        </div>
      </section>
    );
  if (status.state === "problem")
    return (
      <p className="gsaves-warning" role="status">
        {t(line.key, line.vars)}
      </p>
    );
  return null;
}
