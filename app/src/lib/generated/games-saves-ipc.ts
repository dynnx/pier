// Generated from harbor-saves/src/api.rs; do not edit. Regenerate: HARBOR_WRITE_BINDINGS=1 cargo test --manifest-path harbor-saves/Cargo.toml bindings

export type SaveProfile = { id: string, name: string, child: boolean, };

export type SaveGame = { id: string, name: string, steamId?: number, executable?: string, installPath?: string, 
/**
 * The Wine or Proton folder of a Windows game on a Mac or Linux.
 */
prefix?: string, 
/**
 * A console game: the file that is played and its RetroAchievements system number.
 */
romPath?: string, romSystem?: number, };

export type SaveTarget = { gameId?: string, key?: string, 
/**
 * Backups of another profile. Refused for a child.
 */
owner?: string, };

export type SaveSettings = { 
/**
 * Back up when a game closes, and when saves changed without Pier. On from the start.
 */
automatic: boolean, 
/**
 * Thin out old automatic backups. Off from the start: everything is kept.
 */
tidy: boolean, };

export type SaveState = "searching" | "noSavesYet" | "safe" | "changed" | "ask" | "notFound" | "registry" | "newerElsewhere" | "conflict" | "off" | "problem";

export type SaveFolderKind = "list" | "store" | "custom" | "pier" | "rom";

export type SaveFolder = { path: string, kind: SaveFolderKind, 
/**
 * Only certain files in this folder are saves; the others are never touched.
 */
part: boolean, exists: boolean, };

export type SaveSuggestion = { path: string, files: number, bytes: number, changedAt: number, };

export type SaveDevice = { id: string, name: string, 
/**
 * `windows`, `macos` or `linux`.
 */
os: string, };

export type SaveOther = { backupId: string, device: SaveDevice, createdAt: number, };

export type SaveTooBig = { path: string, bytes: number, };

export type SaveUnsure = { 
/**
 * When the copy that nobody owns was made. Without it the same saves are in somebody's
 * backup already.
 */
copiedAt?: number, };

export type SaveGameStatus = { gameId: string, key: string, name: string, state: SaveState, problem?: string, folders: Array<SaveFolder>, suggestions: Array<SaveSuggestion>, 
/**
 * Registry keys with settings or saves that are not in the backups.
 */
registry: Array<string>, backups: number, lastBackupAt?: number, 
/**
 * Backups that are not on every added folder yet.
 */
waiting: number, other?: SaveOther, 
/**
 * The copy made before the last restore, for Undo.
 */
undo?: string, 
/**
 * The newest saves are not on GitHub, because this file is over GitHub's 100 MB. They are in
 * the other folders.
 */
tooBig?: SaveTooBig, 
/**
 * Nobody can tell whose the saves of now are, so this profile has no backup of them.
 */
unsure?: SaveUnsure, };

export type SaveGithubState = "off" | "approving" | "ready" | "copying" | "away" | "waiting" | "signIn" | "notOurs" | "problem";

export type SaveGithub = { state: SaveGithubState, code?: string, page?: string, 
/**
 * When the code stops working.
 */
expiresAt?: number, login?: string, 
/**
 * The page of the repository.
 */
url?: string, 
/**
 * Without the ones that are too big.
 */
waiting: number, waitingBytes: number, 
/**
 * Backups that can't go there because of a file over 100 MB.
 */
tooBig: number, lastSeenAt?: number, problem?: string, };

export type SavePlaceState = "ready" | "copying" | "away" | "notOurs" | "full" | "problem";

export type SavePlace = { id: string, path: string, state: SavePlaceState, waiting: number, waitingBytes: number, lastSeenAt?: number, freeBytes?: number, problem?: string, };

export type SaveListInfo = { 
/**
 * Games in the list of save places; 0 before it is downloaded.
 */
games: number, checkedAt?: number, };

export type SaveOverview = { settings: SaveSettings, device: SaveDevice, 
/**
 * "save_newer": a newer app changed the saves here, so this one leaves them alone.
 * "save_settings": the settings were damaged and the last good copy is in use.
 */
notice: string | null, 
/**
 * The first backup folder, on this computer. Always there.
 */
localFolder: string, freeBytes?: number, 
/**
 * What the backups take in `local_folder`; missing while it is counted.
 */
usedBytes?: number, 
/**
 * Automatic backups wait: the disk is nearly full.
 */
lowSpace: boolean, places: Array<SavePlace>, 
/**
 * Missing in an app that can't use GitHub.
 */
github?: SaveGithub, games: Array<SaveGameStatus>, list: SaveListInfo, };

export type SaveKind = "automatic" | "manual" | "beforeRestore" | "kept";

export type SaveBackup = { id: string, gameName: string, label: string, kind: SaveKind, createdAt: number, 
/**
 * The clock of that computer was wrong, so the date is too. The order is still right.
 */
clockOdd: boolean, device: SaveDevice, files: number, bytes: number, 
/**
 * Ids of the added folders that have it; `github` for GitHub.
 */
places: Array<string>, 
/**
 * Also on this computer.
 */
local: boolean, 
/**
 * Made by an older Pier. Can be restored, not deleted here.
 */
classic: boolean, 
/**
 * These are the saves the game has now.
 */
current: boolean, };

export type SaveBackupPage = { items: Array<SaveBackup>, total: number, 
/**
 * Folders that did not answer, so their backups may be missing here.
 */
away: Array<string>, 
/**
 * Records that could not be read. They are left alone.
 */
damaged: number, };

export type SaveElsewhereGame = { owner: string, ownerName: string, 
/**
 * Of the profile that asks.
 */
own: boolean, 
/**
 * Kept because nobody could tell whose saves these are.
 */
nobody: boolean, key: string, name: string, backups: number, lastBackupAt: number, devices: Array<SaveDevice>, 
/**
 * The same game in this library.
 */
gameId?: string, };

export type SaveElsewhere = { games: Array<SaveElsewhereGame>, away: Array<string>, };

export type SaveChangeKind = "add" | "replace" | "remove";

export type SaveChange = { path: string, kind: SaveChangeKind, currentBytes?: number, backupBytes?: number, };

export type SavePlanFolder = { 
/**
 * Pass this number back in `SaveFolderChoice`.
 */
index: number, 
/**
 * Where these files were on the computer that made the backup.
 */
original: string, 
/**
 * Where they will go here. Missing: the person has to pick a folder first.
 */
path?: string, files: number, };

export type SaveFolderChoice = { index: number, path: string, };

export type SaveCross = "same" | "known" | "unknown";

export type SavePlan = { 
/**
 * Empty while a folder still has to be picked, or when it can't be restored.
 */
token: string, backup: SaveBackup, cross: SaveCross, folders: Array<SavePlanFolder>, 
/**
 * The first 2,000; the numbers below count all of them.
 */
changes: Array<SaveChange>, unchanged: number, added: number, replaced: number, removed: number, };

export type SaveOutcome = "restored" | "putBack";

export type SaveReceipt = { outcome: SaveOutcome, 
/**
 * Why, when the old saves were put back. With "restored": the saves are in place, but that
 * could not be written down (a full disk, for example).
 */
problem?: string, files: number, bytes: number, 
/**
 * The copy of the saves from before. Restore it to undo.
 */
undo?: string, };

export type SaveCheck = { backups: number, damaged: Array<string>, 
/**
 * Files that were broken in one place and were put right from another.
 */
mended: number, 
/**
 * Ids of the places that did not answer, or are not whole again yet.
 */
unchecked: Array<string>, };

export type SavePhase = "looking" | "copying" | "checking" | "restoring";

export type SaveWork = { operationId: string, gameId: string, phase: SavePhase, files: number, totalFiles: number, bytes: number, totalBytes: number, };

export type SaveNews = { profile: string, gameId?: string, };
