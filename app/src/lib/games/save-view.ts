import {
  SAVE_PROBLEMS,
  type SaveBackup,
  type SaveChange,
  type SaveDevice,
  type SaveGameStatus,
  type SaveGithub,
  type SaveOverview,
  type SavePlace,
  type SaveState,
} from "./save-engine";
import type { SaveRestorePlan } from "./saves";
import type { SavePlan } from "./save-engine";

const CODES = new Set<string>(SAVE_PROBLEMS);
/** The words for anything the engine refuses with. Unknown errors never reach the screen as they are. */
export function saveProblemKey(error: unknown) {
  const code = error instanceof Error ? error.message : String(error ?? "");
  return `games.saves.problem.${CODES.has(code) ? code : "other"}`;
}

/** Codes that mean something else when GitHub is asked. */
const GITHUB_CODES: Record<string, string> = {
  save_expired: "games.saves.github.codeOver",
  save_away: "games.saves.github.away",
};
export function githubProblemKey(error: unknown) {
  const code = error instanceof Error ? error.message : String(error ?? "");
  return GITHUB_CODES[code] ?? saveProblemKey(code);
}

/** States that wait for the person. */
export const NEEDS_ANSWER: readonly SaveState[] = ["conflict", "newerElsewhere", "ask", "problem"];
export const needsAnswer = (game: Pick<SaveGameStatus, "state">) =>
  NEEDS_ANSWER.includes(game.state);

/** Problems that go away by themselves are not a question to the person. */
const PASSING = new Set(["save_running", "save_changed", "save_busy", "save_space", "save_away"]);
export function saveQuestions(games: readonly SaveGameStatus[], child: boolean) {
  if (child) games = games.filter((game) => game.state !== "ask");
  return games
    .filter(
      (game) => needsAnswer(game) && !(game.state === "problem" && PASSING.has(game.problem!)),
    )
    .sort(
      (a, b) =>
        NEEDS_ANSWER.indexOf(a.state) - NEEDS_ANSWER.indexOf(b.state) ||
        a.name.localeCompare(b.name),
    );
}

export type SaveLine = { key: string; vars?: Record<string, string> };
/** One short line that says how a game's saves are doing. */
export function saveStateLine(game: SaveGameStatus): SaveLine {
  if (game.state === "problem" && game.problem === "save_running")
    return { key: "games.saves.state.running" };
  if (game.state === "problem") return { key: saveProblemKey(game.problem) };
  if (game.state === "newerElsewhere" || game.state === "conflict")
    return {
      key: `games.saves.state.${game.state}`,
      vars: { device: game.other?.device.name ?? "" },
    };
  // Without this line it looks as if a backup is on its way.
  if (game.state === "changed" && game.unsure)
    return {
      key: `games.saves.state.${game.unsure.copiedAt === undefined ? "unsureKnown" : "unsureCopied"}`,
    };
  return { key: `games.saves.state.${game.state}` };
}

export function saveSummary(overview: SaveOverview) {
  const last = Math.max(0, ...overview.games.map((game) => game.lastBackupAt ?? 0));
  return {
    covered: overview.games.filter((game) => game.backups > 0).length,
    total: overview.games.length,
    last: last || undefined,
    waiting: overview.places.reduce((sum, place) => sum + place.waiting, 0),
  };
}

export function findSaveGames(games: readonly SaveGameStatus[], query: string) {
  const wanted = query.trim().normalize("NFC").toLocaleLowerCase();
  return games
    .filter((game) => game.name.normalize("NFC").toLocaleLowerCase().includes(wanted))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function savePlaceLine(place: SavePlace): { key: string; vars?: Record<string, number> } {
  if (place.state === "problem") return { key: saveProblemKey(place.problem) };
  if (place.state === "away" && !place.waiting) return { key: "games.saves.place.awayNone" };
  if (place.state === "ready" && place.waiting)
    return { key: "games.saves.place.copying", vars: { count: place.waiting } };
  return { key: `games.saves.place.${place.state}`, vars: { count: place.waiting } };
}

/** How the copy on GitHub is doing. "Every backup is there" only when that is so. */
export function saveGithubLines(github: SaveGithub): { key: string; vars?: { count: number } }[] {
  const { state, waiting, problem, tooBig } = github,
    vars = { count: waiting };
  if (state === "approving") return [];
  if (state === "off")
    return [{ key: problem ? githubProblemKey(problem) : "games.saves.github.off" }];
  const lines =
    state === "copying" || (state === "ready" && waiting)
      ? [{ key: "games.saves.place.copying", vars }]
      : state === "ready"
        ? tooBig
          ? []
          : [{ key: "games.saves.place.ready" }]
        : state === "away"
          ? [{ key: `games.saves.place.${waiting ? "away" : "awayNone"}`, vars }]
          : problem
            ? [{ key: githubProblemKey(problem) }]
            : state === "problem"
              ? [{ key: githubProblemKey("") }]
              : [{ key: `games.saves.github.${state}`, vars }];
  return tooBig ? [...lines, { key: "games.saves.github.tooBig", vars: { count: tooBig } }] : lines;
}

/** "Today, 2:32 PM", "Yesterday, 9:05 PM", and the full date before that. */
export function saveWhen(time: number, language: string, now = Date.now()) {
  const clock = new Intl.DateTimeFormat(language, { hour: "numeric", minute: "2-digit" }).format(
    time,
  );
  const day = (value: number) => {
    const date = new Date(value);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  };
  const ago = day(now) - day(time);
  if (ago === 0 || ago === 1) {
    const word = new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(-ago, "day");
    return `${word.charAt(0).toLocaleUpperCase(language)}${word.slice(1)}, ${clock}`;
  }
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  const date = new Intl.DateTimeFormat(language, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(time);
  return `${date}, ${clock}`;
}

/** Every computer that made one of these backups, this one first. */
export function saveDevices(backups: readonly SaveBackup[], own?: string): SaveDevice[] {
  const devices = new Map(backups.map((backup) => [backup.device.id, backup.device]));
  return [...devices.values()].sort(
    (a, b) => Number(b.id === own) - Number(a.id === own) || a.name.localeCompare(b.name),
  );
}

export const OS_NAMES: Record<string, string> = {
  windows: "Windows",
  macos: "Mac",
  linux: "Linux",
};

/** The same plan in the form the file comparison shows. */
export function saveComparison(plan: SavePlan, target: string): SaveRestorePlan {
  return {
    token: plan.token,
    snapshot: {
      id: plan.backup.id,
      gameName: plan.backup.gameName,
      label: plan.backup.label,
      createdAt: plan.backup.createdAt,
      sourcePath: target,
      kind: plan.backup.kind === "beforeRestore" ? "beforeRestore" : "manual",
      fileCount: plan.backup.files,
      bytes: plan.backup.bytes,
    },
    target,
    changes: plan.changes.map((change: SaveChange) => ({
      path: change.path,
      status: change.kind,
      directory: false,
      currentBytes: change.currentBytes ?? null,
      snapshotBytes: change.backupBytes ?? null,
    })),
    unchanged: plan.unchanged,
    added: plan.added,
    replaced: plan.replaced,
    removed: plan.removed,
  };
}
