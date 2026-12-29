import { useId, useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { confirmAction } from "@/lib/confirm-action";
import { pickSaveFolder, useSaveOverview } from "@/hooks/use-save-overview";
import { useSaveProfile } from "@/hooks/use-save-profile";
import { saveDisplayPath } from "@/lib/games/saves";
import type { SaveGameStatus, SaveTarget } from "@/lib/games/save-engine";
import {
  findSaveGames,
  savePlaceLine,
  saveProblemKey,
  saveQuestions,
  saveStateLine,
  saveSummary,
  saveWhen,
} from "@/lib/games/save-view";
import { transferBytes } from "@/lib/games/transfers";
import { GameSaveBackupsModal } from "@/views/games/game-save-backups";
import { GameSaveGithub } from "./game-saves-github";
import { ROW_ACTION, SettingGroup, SettingRow } from "./kit";
import { Section, ToggleRow } from "./shared";
import "@/views/games/games.css";

const SHOWN = 60;

export function GameSavesPanel() {
  const t = useT(),
    language = useUiLanguage(),
    profile = useSaveProfile(),
    searchId = useId();
  const saves = useSaveOverview(profile),
    { overview, elsewhere } = saves;
  const [open, setOpen] = useState<{ target: SaveTarget; name: string } | null>(null);
  const [query, setQuery] = useState(""),
    [limit, setLimit] = useState(SHOWN);
  if (!saves.available)
    return (
      <Section title={t("games.saves.backups")}>
        <p className="gsaves-page-note">{t("games.backups.desktop")}</p>
      </Section>
    );
  if (!overview)
    return (
      <Section title={t("games.saves.backups")}>
        <p className="gsaves-page-note" role={saves.error ? "alert" : "status"}>
          {t(saves.error || "common.loading")}
        </p>
        {saves.error && (
          <button className={ROW_ACTION} onClick={() => void saves.refresh()}>
            {t("Try again")}
          </button>
        )}
      </Section>
    );
  // Nothing works until the update, and the list of games comes empty.
  if (overview.notice === "save_newer")
    return (
      <Section title={t("games.saves.backups")}>
        <p className="gsaves-page-note" role="alert">
          {t(saveProblemKey(overview.notice))}
        </p>
      </Section>
    );
  const when = (time: number) => saveWhen(time, language);
  const used = overview.usedBytes;
  const sum = saveSummary(overview),
    questions = saveQuestions(overview.games, profile.child),
    games = findSaveGames(overview.games, query);
  const others = (elsewhere?.games ?? []).filter(
    (game) => (game.own || !profile.child) && !(game.own && game.gameId),
  );
  const locked = profile.child ? t("games.saves.problem.save_child") : undefined;
  const summary = [
    t("games.saves.covered", { done: sum.covered, total: sum.total }),
    sum.last ? t("games.saves.last", { when: when(sum.last) }) : t("games.saves.never"),
    used !== undefined && t("games.saves.used", { size: transferBytes(used) }),
  ].filter(Boolean);
  const gameLine = (game: SaveGameStatus) => {
    const line = saveStateLine(game);
    return [
      t(line.key, line.vars),
      game.state === "safe" && game.lastBackupAt && when(game.lastBackupAt),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const show = (game: SaveGameStatus) =>
    setOpen({ target: { gameId: game.gameId }, name: game.name });
  const add = async () => {
    const path = await pickSaveFolder(t("games.saves.addPlace"));
    if (path) await saves.addPlace(path);
  };
  const stop = async (id: string) => {
    if (
      await confirmAction({
        title: t("games.saves.stopTitle"),
        message: t("games.saves.stopNote"),
        confirmLabel: t("games.saves.stop"),
      })
    )
      await saves.removePlace(id);
  };
  return (
    <>
      <SettingGroup label={t("games.saves.backups")}>
        {overview.notice && (
          <p className="gsaves-page-note text-danger" role="status">
            {t(saveProblemKey(overview.notice))}
          </p>
        )}
        <p className="gsaves-page-note" role="status">
          {summary.join(" · ")}
        </p>
        {saves.error && saves.failed !== "github" && (
          <p className="gsaves-page-note text-danger" role="alert">
            {t(saves.error)}
          </p>
        )}
        {overview.lowSpace && (
          <p className="gsaves-page-note text-danger" role="status">
            {t("games.saves.low")}
          </p>
        )}
        <ToggleRow
          label={t("games.saves.auto")}
          sub={t("games.saves.autoNote")}
          value={overview.settings.automatic}
          lockReason={locked}
          onChange={(automatic) => void saves.setSettings({ automatic })}
        />
        <ToggleRow
          label={t("games.saves.tidy")}
          sub={t("games.saves.tidyNote")}
          value={overview.settings.tidy}
          lockReason={locked}
          onChange={(tidy) => void saves.setSettings({ tidy })}
        />
      </SettingGroup>
      {questions.length > 0 && (
        <SettingGroup label={t("games.saves.questions")}>
          {questions.map((game) => (
            <SettingRow key={game.gameId} label={game.name} desc={gameLine(game)}>
              <button
                className={ROW_ACTION}
                aria-label={t("games.saves.openNamed", { name: game.name })}
                onClick={() => show(game)}
              >
                {t("games.saves.open")}
              </button>
            </SettingRow>
          ))}
        </SettingGroup>
      )}
      <SettingGroup label={t("games.saves.places")}>
        <SettingRow
          label={t("games.saves.thisComputer")}
          desc={
            <>
              <span dir="auto" className="[overflow-wrap:anywhere]">
                {saveDisplayPath(overview.localFolder)}
              </span>
              {overview.freeBytes !== undefined &&
                ` · ${t("games.saves.free", { size: transferBytes(overview.freeBytes) })}`}
            </>
          }
        />
        {overview.places.map((place) => {
          const line = savePlaceLine(place),
            away = place.state !== "ready" && place.state !== "copying";
          return (
            <SettingRow
              key={place.id}
              label={
                <span dir="auto" className="[overflow-wrap:anywhere]">
                  {saveDisplayPath(place.path)}
                </span>
              }
              desc={[
                t(line.key, line.vars),
                away &&
                  place.lastSeenAt &&
                  t("games.saves.lastSeen", { when: when(place.lastSeenAt) }),
                !away &&
                  place.freeBytes !== undefined &&
                  t("games.saves.free", { size: transferBytes(place.freeBytes) }),
              ]
                .filter(Boolean)
                .join(/[.。।]$/.test(t(line.key, line.vars)) ? " " : " · ")}
            >
              {!profile.child && (
                <span className="flex flex-wrap justify-end gap-2">
                  {away && (
                    <button
                      className={ROW_ACTION}
                      disabled={!!saves.busy}
                      onClick={() => void saves.retryPlaces()}
                    >
                      {t("Try again")}
                    </button>
                  )}
                  <button
                    className={ROW_ACTION}
                    disabled={!!saves.busy}
                    onClick={() => void stop(place.id)}
                  >
                    {t("games.saves.stop")}
                  </button>
                </span>
              )}
            </SettingRow>
          );
        })}
        {overview.github && (
          <GameSaveGithub github={overview.github} saves={saves} child={profile.child} />
        )}
        {!profile.child && (
          <SettingRow
            label={t("games.saves.addPlace")}
            desc={overview.places.length ? undefined : t("games.saves.addPlaceNote")}
          >
            <button className={ROW_ACTION} disabled={!!saves.busy} onClick={() => void add()}>
              {t("games.saves.chooseFolder")}
            </button>
          </SettingRow>
        )}
      </SettingGroup>
      <SettingGroup label={t("games.saves.games")}>
        {overview.games.length > 8 && (
          <input
            id={searchId}
            type="search"
            className="gsaves-page-search"
            aria-label={t("games.saves.find")}
            placeholder={t("games.saves.find")}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(SHOWN);
            }}
          />
        )}
        {!games.length && (
          <p className="gsaves-page-note" role="status">
            {t(query ? "games.saves.noMatch" : "games.saves.noGames")}
          </p>
        )}
        <ul className="gsaves-page-games">
          {games.slice(0, limit).map((game) => (
            <li key={game.gameId}>
              <button className="hset-row" data-interactive="" onClick={() => show(game)}>
                <span className="hset-row-text">
                  <span>
                    <span className="hset-row-title">{game.name}</span>
                    <span className="hset-row-desc">{gameLine(game)}</span>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {games.length > limit && (
          <button className={ROW_ACTION} onClick={() => setLimit(limit + SHOWN)}>
            {t("games.saves.more")}
          </button>
        )}
      </SettingGroup>
      {others.length > 0 && (
        <SettingGroup label={t("games.saves.elsewhere")}>
          {others.map((game) => (
            <SettingRow
              key={`${game.owner}:${game.key}`}
              label={game.name}
              desc={[
                !game.own && (game.nobody ? t("games.saves.unsureOwner") : game.ownerName),
                game.devices.map((device) => device.name).join(", "),
                when(game.lastBackupAt),
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              <button
                className={ROW_ACTION}
                aria-label={t("games.saves.openNamed", { name: game.name })}
                onClick={() =>
                  setOpen({
                    target: { key: game.key, ...(game.own ? {} : { owner: game.owner }) },
                    name: game.name,
                  })
                }
              >
                {t("games.saves.open")}
              </button>
            </SettingRow>
          ))}
        </SettingGroup>
      )}
      <p className="gsaves-page-note">
        {overview.list.games && overview.list.checkedAt
          ? t("games.saves.credits", {
              count: overview.list.games.toLocaleString(language),
              when: when(overview.list.checkedAt),
            })
          : t("games.saves.creditsNone")}{" "}
        {!profile.child && (
          <button
            className="gsaves-link"
            disabled={!!saves.busy}
            onClick={() => void saves.refreshList()}
          >
            {t("games.saves.refreshList")}
          </button>
        )}
      </p>
      {open && (
        <GameSaveBackupsModal
          key={JSON.stringify(open.target)}
          target={open.target}
          name={open.name}
          onClose={() => {
            setOpen(null);
            void saves.refresh();
          }}
        />
      )}
    </>
  );
}
