import type {
  SaveBackup,
  SaveDevice,
  SaveElsewhere,
  SaveGame,
  SaveGameStatus,
  SaveOverview,
  SavePlan,
  SaveReceipt,
} from "../../src/lib/games/save-engine";

export type FakeSaves = {
  overview: SaveOverview;
  backups: Record<string, SaveBackup[]>;
  away: string[];
  elsewhere: SaveElsewhere;
  plans: Record<string, Partial<SavePlan>>;
  receipt?: SaveReceipt;
  library: SaveGame[];
  /** A command that is refused, and with which code. */
  refuse: Record<string, string>;
  calls: { command: string; args: Record<string, unknown> }[];
  picked: string | null;
};
export const HERE: SaveDevice = { id: "here", name: "Living room PC", os: "windows" };
export const LAPTOP: SaveDevice = { id: "laptop", name: "Laptop", os: "macos" };

export const saveStatus = (part: Partial<SaveGameStatus> & { gameId: string }): SaveGameStatus => ({
  key: part.gameId,
  name: part.gameId,
  state: "safe",
  folders: [],
  suggestions: [],
  registry: [],
  backups: 0,
  waiting: 0,
  ...part,
});
export const saveBackup = (part: Partial<SaveBackup> & { id: string }): SaveBackup => ({
  gameName: "A game",
  label: "",
  kind: "automatic",
  createdAt: Date.UTC(2026, 11, 20, 12),
  clockOdd: false,
  device: HERE,
  files: 4,
  bytes: 4096,
  places: [],
  local: true,
  classic: false,
  current: false,
  ...part,
});
export const fakeSaves = (part: Partial<FakeSaves> = {}): FakeSaves => ({
  overview: {
    settings: { automatic: true, tidy: false },
    device: HERE,
    localFolder: "C:\\Pier\\games\\save-backups",
    lowSpace: false,
    notice: null,
    places: [],
    games: [],
    list: { games: 0 },
  },
  backups: {},
  away: [],
  elsewhere: { games: [], away: [] },
  plans: {},
  library: [],
  refuse: {},
  calls: [],
  picked: null,
  ...part,
});

/** Answers the engine's commands. Whole in itself, so a browser run can use it too. */
export function answerSaves(data: FakeSaves, command: string, args: any): unknown {
  data.calls.push({ command, args });
  if (command === "plugin:dialog|open") return data.picked;
  const what = command.replace("games_saves_", "");
  if (data.refuse[what]) throw data.refuse[what];
  const game = (id: string) => data.overview.games.find((one) => one.gameId === id)!;
  const list = (target: any) => data.backups[target.gameId ?? target.key] ?? [];
  if (what === "overview") return structuredClone(data.overview);
  if (what === "set_library") data.library = args.games;
  else if (what === "set_settings") data.overview.settings = args.settings;
  else if (what === "add_place") {
    const place = {
      id: args.path,
      path: args.path,
      state: "copying" as const,
      waiting: 3,
      waitingBytes: 9,
    };
    data.overview.places.push(place);
    return place;
  } else if (what === "remove_place")
    data.overview.places = data.overview.places.filter((one) => one.id !== args.id);
  else if (what === "choose_folders") {
    const one = game(args.gameId);
    one.state = "changed";
    one.suggestions = [];
    one.folders = args.paths.map((path: string) => ({
      path,
      kind: "custom",
      part: false,
      exists: true,
    }));
    return one;
  } else if (what === "dismiss") game(args.gameId).state = "notFound";
  else if (what === "set_game") game(args.gameId).state = args.on ? "safe" : "off";
  else if (what === "connect_github")
    return (data.overview.github = {
      state: "approving",
      code: "WXYZ-1234",
      page: "https://github.com/login/device",
      expiresAt: Date.now() + 900_000,
      waiting: 0,
      waitingBytes: 0,
      tooBig: 0,
    });
  else if (what === "disconnect_github")
    data.overview.github = { state: "off", waiting: 0, waitingBytes: 0, tooBig: 0 };
  else if (what === "keep_mine") game(args.gameId).state = "safe";
  else if (what === "backup") return list({ gameId: args.gameId })[0] ?? null;
  else if (what === "list")
    return {
      items: list(args.target).slice(args.offset, args.offset + args.limit),
      total: list(args.target).length,
      away: data.away,
      damaged: 0,
    };
  else if (what === "elsewhere") return data.elsewhere;
  else if (what === "plan")
    return {
      token: "token",
      backup: list(args.target).find((one) => one.id === args.backupId),
      cross: "same",
      folders: [{ index: 0, original: "C:\\Old", path: "C:\\Saves", files: 1 }],
      changes: [{ path: "slot1.sav", kind: "replace", currentBytes: 1, backupBytes: 2 }],
      unchanged: 0,
      added: 0,
      replaced: 1,
      removed: 0,
      ...data.plans[args.backupId],
      ...(args.choices.length
        ? { folders: [{ index: 0, original: "C:\\Old", path: args.choices[0].path, files: 1 }] }
        : {}),
    };
  else if (what === "restore")
    return data.receipt ?? { outcome: "restored", files: 1, bytes: 2, undo: "undo" };
  else if (what === "export") return `${args.folder}\\A game`;
  else if (what === "delete")
    for (const id of Object.keys(data.backups))
      data.backups[id] = data.backups[id].filter((one) => one.id !== args.backupId);
  return null;
}
