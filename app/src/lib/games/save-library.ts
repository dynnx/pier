import type { QuickGame } from "./quick-library";
import type { SaveGame, SaveGameStatus } from "./save-engine";
import { readSaveFolders } from "./saves";

/** Games the person asked to look after that are in no library on this computer. */
export type SaveExtra = Pick<SaveGame, "id" | "name" | "steamId">;

/** The id backups are kept under. It is the one manual backups of an older Pier used. */
export const saveGameId = (quick: Pick<QuickGame, "id" | "source">) =>
  quick.source === "custom" ? quick.id.replace(/^custom:/, "local:") : quick.id;

/**
 * The games on this computer, in the form the save engine wants. Saved wishes are not games here. A
 * game on a drive that is not connected stays: its saves are usually somewhere else.
 */
export function saveLibrary(
  quick: readonly QuickGame[],
  extras: readonly SaveExtra[] = [],
): SaveGame[] {
  const games = new Map<string, SaveGame>();
  for (const item of quick) {
    const id = saveGameId(item),
      name = item.originalName ?? item.name;
    if (item.source === "saved" || !name || games.has(id)) continue;
    const steamId = item.game?.steamId ?? undefined;
    const base: SaveGame = { id, name, ...(steamId ? { steamId } : {}) };
    if (item.source === "steam") {
      games.set(id, {
        ...base,
        steamId: item.install.appId,
        installPath: item.install.installPath,
      });
    } else if (item.source === "custom") {
      games.set(id, {
        ...base,
        executable: item.custom.config.executable || undefined,
        prefix: item.custom.config.prefix || undefined,
      });
    } else if (item.source === "shortcut")
      games.set(id, {
        ...base,
        executable: item.shortcut.executable || undefined,
        installPath: item.shortcut.startDirectory || undefined,
      });
    else if (item.source === "launcher") {
      if (item.install.state === "notInstalled") continue;
      games.set(id, { ...base, installPath: item.install.installPath || undefined });
    } else games.set(id, { ...base, romPath: item.local.path, romSystem: item.local.system });
  }
  for (const extra of extras) if (!games.has(extra.id)) games.set(extra.id, extra);
  return [...games.values()].map(
    (game) =>
      Object.fromEntries(Object.entries(game).filter(([, v]) => v !== undefined)) as SaveGame,
  );
}

/** Where a game came from, by its id: "steam", "local", "rom"… */
const origin = (id: string) => id.slice(0, Math.max(0, id.indexOf(":")));
/**
 * The engine stops looking after a game that is missing in the list. So while Pier couldn't look at
 * a part of the library, the games from there stay as they were handed over last.
 */
export function keepUnseen(
  games: readonly SaveGame[],
  before: readonly SaveGame[],
  unseen: (origin: string) => boolean,
): SaveGame[] {
  const known = new Set(games.map((game) => game.id));
  return [...games, ...before.filter((game) => !known.has(game.id) && unseen(origin(game.id)))];
}

const handedKey = (profile: string) =>
  `harbor.games.save-library.v1.${encodeURIComponent(profile)}`;
export function readHandedGames(profile: string): SaveGame[] {
  try {
    const value = JSON.parse(localStorage.getItem(handedKey(profile)) ?? "[]");
    return Array.isArray(value) ? value.filter((one) => typeof one?.id === "string") : [];
  } catch {
    return [];
  }
}
export function writeHandedGames(profile: string, games: readonly SaveGame[]) {
  try {
    localStorage.setItem(handedKey(profile), JSON.stringify(games));
  } catch {
    // Only a memory for the next start.
  }
}

const extrasKey = (profile: string) => `harbor.games.save-extra.v1.${encodeURIComponent(profile)}`;
export function readSaveExtras(profile: string): SaveExtra[] {
  try {
    const value = JSON.parse(localStorage.getItem(extrasKey(profile)) ?? "[]");
    return Array.isArray(value)
      ? value.filter((one) => typeof one?.id === "string" && typeof one?.name === "string")
      : [];
  } catch {
    return [];
  }
}
export function addSaveExtra(profile: string, game: SaveExtra) {
  const extras = readSaveExtras(profile).filter((one) => one.id !== game.id);
  localStorage.setItem(extrasKey(profile), JSON.stringify([...extras, game]));
  window.dispatchEvent(new CustomEvent("harbor:save-extras"));
}

const adoptedKey = (profile: string) =>
  `harbor.games.save-adopted.v1.${encodeURIComponent(profile)}`;
/**
 * A save folder that was picked for the manual backups of an older Pier is given to the engine once,
 * for a game where it would have to ask. What the person chooses later is never overwritten.
 */
export async function adoptOldFolders(
  profile: string,
  games: readonly Pick<SaveGameStatus, "gameId" | "state">[],
  choose: (gameId: string, folder: string) => Promise<unknown>,
) {
  let done: string[] = [];
  try {
    const value = JSON.parse(localStorage.getItem(adoptedKey(profile)) ?? "[]");
    if (Array.isArray(value)) done = value;
  } catch {
    // Looked at again.
  }
  const seen = new Set(done);
  for (const game of games) {
    if (seen.has(game.gameId) || !["ask", "notFound"].includes(game.state)) continue;
    let folder = "";
    try {
      folder = readSaveFolders(profile, game.gameId).source;
    } catch {
      continue;
    }
    if (!folder) continue;
    seen.add(game.gameId);
    localStorage.setItem(adoptedKey(profile), JSON.stringify([...seen]));
    // A folder that is gone or too broad: the question stays on the page.
    await choose(game.gameId, folder).catch(() => {});
  }
}
