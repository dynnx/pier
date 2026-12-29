import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  SaveBackup,
  SaveBackupPage,
  SaveCheck,
  SaveElsewhere,
  SaveFolderChoice,
  SaveGame,
  SaveGameStatus,
  SaveGithub,
  SaveNews,
  SaveOverview,
  SavePlace,
  SavePlan,
  SaveProfile,
  SaveReceipt,
  SaveSettings,
  SaveTarget,
  SaveWork,
} from "@/lib/generated/games-saves-ipc";

export type * from "@/lib/generated/games-saves-ipc";

/**
 * The save backup engine (harbor-saves). Every call answers in a few seconds, also when a server
 * is off; a copy to a server goes on by itself afterwards. A refused call rejects with one of the
 * codes in SAVE_PROBLEMS.
 */
export const saveEngine = {
  /** Everything for the backup page. Asks no server; ask again on `onSaveNews`. */
  overview: (profile: SaveProfile) => invoke<SaveOverview>("games_saves_overview", { profile }),

  /**
   * Hands over the whole library of the open profile: at the start, when it changes and when
   * another profile opens. From then on Pier looks after these games by itself.
   */
  setLibrary: (profile: SaveProfile, games: SaveGame[]) =>
    invoke<void>("games_saves_set_library", { profile, games }),

  setSettings: (profile: SaveProfile, settings: SaveSettings) =>
    invoke<void>("games_saves_set_settings", { profile, settings }),

  /** Adds a folder on another disk or a server. Older backups are copied there by themselves. */
  addPlace: (profile: SaveProfile, path: string) =>
    invoke<SavePlace>("games_saves_add_place", { profile, path }),
  /** Stops using it. The backups in it stay. */
  removePlace: (profile: SaveProfile, id: string) =>
    invoke<void>("games_saves_remove_place", { profile, id }),
  /** Tries the folders that are away at once. */
  retryPlaces: (profile: SaveProfile) => invoke<void>("games_saves_retry_places", { profile }),

  /**
   * Starts a copy of all backups in a private repository of the person's own (`pier-game-saves`).
   * Off until they type `code` on `page`; after that it goes by itself, see `overview.github`.
   * GitHub gives this approval for all their private repositories: say so before calling this.
   * All profiles of this computer go to the same account.
   */
  connectGithub: (profile: SaveProfile) =>
    invoke<SaveGithub>("games_saves_connect_github", { profile }),
  /**
   * Stops using GitHub, or stops waiting for the code. The repository stays, with everything in it.
   * A backup deleted in Pier goes from the list there, but stays in the repository's history.
   */
  disconnectGithub: (profile: SaveProfile) =>
    invoke<void>("games_saves_disconnect_github", { profile }),

  /** The answer to `ask`, or folders of the person's own choice. Empty: back to the list. */
  chooseFolders: (profile: SaveProfile, gameId: string, paths: string[]) =>
    invoke<SaveGameStatus>("games_saves_choose_folders", { profile, gameId, paths }),
  /** "Not now": the game goes to `notFound` and is not asked about again. */
  dismiss: (profile: SaveProfile, gameId: string) =>
    invoke<void>("games_saves_dismiss", { profile, gameId }),
  /** Automatic backups on or off for one game. */
  setGame: (profile: SaveProfile, gameId: string, on: boolean) =>
    invoke<void>("games_saves_set_game", { profile, gameId, on }),

  /** Null when nothing changed since the last backup. */
  backup: (profile: SaveProfile, gameId: string, label: string, operationId: string) =>
    invoke<SaveBackup | null>("games_saves_backup", { profile, gameId, label, operationId }),

  /** Newest first. `classicVault` is the backup folder from an older Pier (readSaveFolders). */
  list: (
    profile: SaveProfile,
    target: SaveTarget,
    offset: number,
    limit: number,
    classicVault = "",
  ) => invoke<SaveBackupPage>("games_saves_list", { profile, target, offset, limit, classicVault }),
  /** What is in the backup folders, for a new computer or another profile. */
  elsewhere: (profile: SaveProfile) => invoke<SaveElsewhere>("games_saves_elsewhere", { profile }),

  /**
   * Checks a backup and compares it with the saves of now. Changes nothing. When a folder in the
   * plan has no `path`, ask for it and call this again with `choices`.
   */
  plan: (
    profile: SaveProfile,
    target: SaveTarget,
    backupId: string,
    choices: SaveFolderChoice[],
    operationId: string,
    classicVault = "",
  ) =>
    invoke<SavePlan>("games_saves_plan", {
      profile,
      target,
      backupId,
      choices,
      operationId,
      classicVault,
    }),
  /** Does what the plan says. Backs up the saves of now first. */
  restore: (profile: SaveProfile, token: string, operationId: string) =>
    invoke<SaveReceipt>("games_saves_restore", { profile, token, operationId }),
  /** Keep the saves of this computer in a `newerElsewhere` or `conflict`. */
  keepMine: (profile: SaveProfile, gameId: string, operationId: string) =>
    invoke<SaveBackup>("games_saves_keep_mine", { profile, gameId, operationId }),

  /** Copies the files of a backup into a new folder inside `folder`; gives its path. */
  export: (
    profile: SaveProfile,
    target: SaveTarget,
    backupId: string,
    folder: string,
    operationId: string,
    classicVault = "",
  ) =>
    invoke<string>("games_saves_export", {
      profile,
      target,
      backupId,
      folder,
      operationId,
      classicVault,
    }),
  /** Deletes one backup everywhere. The newest one of this computer can't be deleted. */
  remove: (profile: SaveProfile, target: SaveTarget, backupId: string) =>
    invoke<void>("games_saves_delete", { profile, target, backupId }),
  /** Reads every file of a game's backups and compares it with its checksum. */
  check: (profile: SaveProfile, target: SaveTarget, operationId: string) =>
    invoke<SaveCheck>("games_saves_check", { profile, target, operationId }),

  cancel: (operationId: string) => invoke<void>("games_saves_cancel", { operationId }),
  /** Fetches the list of save places now. It is also fetched by itself once a week. */
  refreshList: () => invoke<void>("games_saves_refresh_list"),
};

/**
 * `gameId` missing: anything may have changed. `profile` empty: it is for every profile (visits to
 * the backup folders and GitHub).
 */
export const onSaveNews = (run: (news: SaveNews) => void) =>
  listen<SaveNews>("games:saves-changed", ({ payload }) => run(payload));
export const onSaveWork = (run: (work: SaveWork) => void) =>
  listen<SaveWork>("games:saves-progress", ({ payload }) => run(payload));

/** Everything the engine can refuse with; also `SaveGameStatus.problem` and `SavePlace.problem`. */
export const SAVE_PROBLEMS = [
  /** The folder isn't there or is a link. */
  "save_folder",
  /** The folder is too broad (a whole disk, Documents, the game itself) or off limits. */
  "save_folder_broad",
  /** Saves and backups inside each other. */
  "save_nested",
  "save_links",
  "save_record",
  "save_read",
  "save_write",
  /** A file name that can't exist on this kind of computer. */
  "save_name",
  /** The game wrote while Pier was reading. An automatic backup tries again by itself. */
  "save_changed",
  "save_canceled",
  "save_empty",
  /** Something is saving or restoring right now; also another app on this computer. */
  "save_busy",
  /** The game runs. */
  "save_running",
  /** The backup itself is broken; no other folder has a good copy. */
  "save_integrity",
  "save_expired",
  "save_space",
  /** A restore was interrupted and can't be put right by itself, because files changed since. */
  "save_recovery",
  /** A child's profile can't do this. */
  "save_child",
  /** The server didn't answer. */
  "save_away",
  /** Made on another kind of computer (see SaveCross). */
  "save_cross",
  /** Still needs a folder from the person. */
  "save_choose",
  /** Another profile is open now, or these saves were not surely made under this one. */
  "save_whose",
  /** The newest backup can't be deleted. */
  "save_newest",
  "save_list",
  /** The person said no on GitHub's page. A code that ran out is `save_expired`. */
  "save_denied",
  /** The repository on GitHub is public, so nothing goes there. */
  "save_public",
  /** GitHub refused something. */
  "save_refused",
  /** A newer version of an app that shares the backups changed them. Nothing works until an update. */
  "save_newer",
  /** The settings were damaged, and the last good copy is in use. Only in `SaveOverview.notice`. */
  "save_settings",
] as const;
export type SaveProblem = (typeof SAVE_PROBLEMS)[number];
