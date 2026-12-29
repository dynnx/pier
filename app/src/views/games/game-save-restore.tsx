import { useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { SaveBackup, SavePlan, SaveProfile } from "@/lib/games/save-engine";
import type { GameSaveBackups } from "@/hooks/use-game-save-backups";
import { pickSaveFolder } from "@/hooks/use-save-overview";
import { OS_NAMES, saveComparison, saveProblemKey, saveWhen } from "@/lib/games/save-view";
import { saveDisplayPath } from "@/lib/games/saves";
import { GameSaveComparison } from "./game-save-comparison";

/** What a restore will do, before anything happens. */
export function GameSaveRestore({
  plan,
  profile,
  saves,
  copyOut,
}: {
  plan: SavePlan;
  profile: SaveProfile;
  saves: GameSaveBackups;
  copyOut: (backup: SaveBackup) => void;
}) {
  const t = useT(),
    language = useUiLanguage(),
    [files, setFiles] = useState(false);
  const { backup } = plan,
    blocked = plan.cross === "unknown",
    open = plan.folders.filter((folder) => !folder.path),
    os = OS_NAMES[backup.device.os] ?? backup.device.os;
  const same = !!plan.token && !plan.changes.length;
  return (
    <div className="gsaves-restore">
      <dl className="gsaves-facts">
        <div>
          <dt>{t("games.saves.backup")}</dt>
          <dd>
            {saveWhen(backup.createdAt, language)}
            {backup.label && ` · ${backup.label}`}
          </dd>
        </div>
        <div>
          <dt>{t("games.saves.computer")}</dt>
          <dd>{backup.device.name}</dd>
        </div>
        {!blocked &&
          plan.folders
            .filter((folder) => folder.path)
            .map((folder) => (
              <div key={folder.index}>
                <dt>{t("games.saves.goesTo")}</dt>
                <dd>
                  <bdi>{saveDisplayPath(folder.path!)}</bdi>
                </dd>
              </div>
            ))}
      </dl>
      {blocked ? (
        <>
          <p>{t("games.saves.cross", { os })}</p>
          {!profile.child && (
            <div className="gsaves-actions">
              <button className="games-button" onClick={() => copyOut(backup)}>
                {t("games.saves.copyOut")}
              </button>
            </div>
          )}
        </>
      ) : open.length ? (
        profile.child ? (
          <p>{t("games.saves.askGrownUp")}</p>
        ) : (
          open.map((folder) => (
            <section className="gsaves-question" key={folder.index}>
              <h3>{t("games.saves.whereTo")}</h3>
              <p dir="auto">
                {t("games.saves.wasIn", {
                  device: backup.device.name,
                  path: saveDisplayPath(folder.original),
                })}
              </p>
              <div className="gsaves-actions">
                <button
                  className="games-button games-button-primary"
                  disabled={!!saves.busy}
                  onClick={async () => {
                    const path = await pickSaveFolder(t("games.saves.whereTo"));
                    if (path) void saves.place(folder.index, path);
                  }}
                >
                  {t("games.saves.chooseFolder")}
                </button>
              </div>
            </section>
          ))
        )
      ) : same ? (
        <p>{t("games.saves.sameNow")}</p>
      ) : (
        <>
          <ul className="gsaves-counts">
            {(["replaced", "added", "removed", "unchanged"] as const)
              .filter((kind) => plan[kind] > 0)
              .map((kind) => (
                <li key={kind}>
                  <span>{t(`games.backups.${kind}`)}</span>
                  <strong>{plan[kind].toLocaleString(language)}</strong>
                </li>
              ))}
          </ul>
          <button className="gsaves-link" aria-expanded={files} onClick={() => setFiles(!files)}>
            {t("games.saves.showFiles")}
          </button>
          {files && (
            <GameSaveComparison
              plan={saveComparison(plan, plan.folders.find((one) => one.path)?.path ?? "")}
            />
          )}
        </>
      )}
      {!blocked && !open.length && !same && !plan.token && (
        <p className="gsaves-warning">{t(saveProblemKey(""))}</p>
      )}
    </div>
  );
}
