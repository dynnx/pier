import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as dates from "../src/lib/dates.ts";

type Row = { id: string; metaId: string; season: number; episode: number; status: string };
type Video = { season: number; episode: number; released: string };

const DAY = 24 * 60 * 60_000;
const ID = "kitsu:7";

/** The real rules, episodes, approvals, replacements and runner around a fake download list. */
function harness(videos: Video[], rule: Record<string, unknown>) {
  const data = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  const rows: Row[] = [];
  const started: string[] = [];
  const removed: string[] = [];
  const listeners = new Set<() => void>();
  const clock = { now: Date.parse("2026-02-01T12:00:00Z") };
  const server = { on: false, items: [] as unknown[] };
  class FakeDate extends Date {
    static now() {
      return clock.now;
    }
  }
  const show = { id: ID, type: "series", name: "Harbor Lights", videos };
  const byId = (id: string) => rows.find((r) => r.id === id) ?? null;
  const mocks: Record<string, unknown> = {
    react: { useEffect() {}, useSyncExternalStore() {} },
    "@/lib/durable-store": { durableSetItem: localStorage.setItem },
    "@/lib/server/saved": { savesOnServer: () => server.on, savedItems: () => server.items },
    "@/lib/anime-fillers": { fillerEpisodes: async () => new Set([1, 2]) },
    "@/lib/cinemeta": { meta: async () => show, narrowMediaType: () => "series" },
    "@/lib/meta-resource": {},
    "@/lib/providers/anime-mapping": { kitsuToMal: async () => 7 },
    "@/lib/providers/tmdb/tmdb-imdb-resolve": {},
    "@/lib/download/downloads-store": {
      activeDownloadFor: (id: string, s: number, e: number) =>
        rows.find((r) => r.metaId === id && r.season === s && r.episode === e) ?? null,
      downloadById: byId,
      downloadsSnapshot: () => rows,
      subscribeDownloads: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      removeDownload: async (id: string) => {
        removed.push(id);
        rows.splice(rows.indexOf(byId(id)!), 1);
      },
      enqueueDownload: async ({ episode }: { episode: { season: number; episode: number } }) => {
        const id = `download-${started.length + 1}`;
        started.push(`S${episode.season}E${episode.episode}`);
        rows.push({ id, metaId: ID, ...episode, status: "done" });
        return id;
      },
    },
    "./context": {
      gatherContext: async () => ({ settings: {}, debrids: [], addons: [] }),
      readAuthKey: () => null,
    },
    "./resolve": {
      resolveBestDownload: async () => ({ url: "https://fixture.invalid/v", label: "1080p" }),
      previewDownloadCandidates: async () => [],
    },
  };
  const loaded = new Map<string, any>();
  const load = (path: string) => {
    if (loaded.has(path)) return loaded.get(path);
    const module = { exports: {} as any };
    loaded.set(path, module.exports);
    const code = ts.transpileModule(
      readFileSync(new URL(`../src/lib/${path}`, import.meta.url), "utf8"),
      { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
    ).outputText;
    new Function("require", "module", "exports", "localStorage", "window", "Date", code)(
      (name: string) => {
        if (name in mocks) return mocks[name];
        if (name === "@/lib/dates") return dates;
        if (name === "@/lib/auto-download") return load("auto-download.ts");
        assert.ok(name.startsWith("./"), `unexpected dependency ${name}`);
        return load(`auto-download/${name.slice(2)}.ts`);
      },
      module,
      module.exports,
      localStorage,
      globalThis,
      FakeDate,
    );
    return module.exports;
  };
  const rules = load("auto-download.ts");
  const runner = load("auto-download/runner.ts");
  rules.addAutoDownload(show, rule);
  return {
    rows,
    started,
    removed,
    clock,
    server,
    approvals: load("auto-download/approvals.ts"),
    replacements: load("auto-download/replacements.ts"),
    rule: () => rules.autoDlList()[0],
    check: () => runner.runAutoDownloadCheck(),
    preview: () => runner.previewRule(rules.autoDlList()[0], new AbortController().signal),
  };
}

const aired = (season: number, episode: number): Video => ({
  season,
  episode,
  released: `2025-0${season}-0${episode}T00:00:00Z`,
});

test("a rule until the season ends does not go on with the next season", async () => {
  const app = harness(
    [
      aired(1, 1),
      { season: 1, episode: 2, released: "2026-02-03T00:00:00Z" },
      { season: 2, episode: 1, released: "2026-02-20T00:00:00Z" },
    ],
    { stop: { kind: "seasonEnd" } },
  );
  await app.check();
  assert.deepEqual(app.started, []);
  app.clock.now += 5 * DAY;
  await app.check();
  assert.deepEqual(app.started, ["S1E2"]);
  app.clock.now += 30 * DAY;
  await app.check();
  assert.deepEqual(app.started, ["S1E2"], "season 1 is over");
});

test("between two seasons it is about the one that comes", async () => {
  const app = harness([aired(1, 1), { season: 2, episode: 1, released: "2026-02-03T00:00:00Z" }], {
    stop: { kind: "seasonEnd" },
  });
  await app.check();
  app.clock.now += 5 * DAY;
  await app.check();
  assert.deepEqual(app.started, ["S2E1"]);
});

test("a rule made between two seasons waits for the next one until it has a date", async () => {
  const videos = [aired(1, 1), aired(1, 2)];
  const app = harness(videos, { stop: { kind: "seasonEnd" } });
  await app.check();
  assert.deepEqual(app.rule().stop, { kind: "seasonEnd" }, "season 1 is over, so it isn't noted");
  videos.push(
    { season: 2, episode: 1, released: "2026-02-10T00:00:00Z" },
    { season: 2, episode: 2, released: "2026-02-17T00:00:00Z" },
    { season: 3, episode: 1, released: "2026-06-01T00:00:00Z" },
  );
  app.clock.now += 5 * DAY;
  await app.check();
  assert.deepEqual(app.rule().stop, { kind: "seasonEnd", season: 2 });
  for (let i = 0; i < 30; i += 1) {
    app.clock.now += 5 * DAY;
    await app.check();
  }
  assert.deepEqual(app.started, ["S2E1", "S2E2"], "not season 3");
});

test("the next season came and went before Pier was opened again: it is about that one", async () => {
  const videos = [aired(1, 1)];
  const app = harness(videos, { stop: { kind: "seasonEnd" } });
  await app.check();
  videos.push(
    { season: 2, episode: 1, released: "2026-02-10T00:00:00Z" },
    { season: 2, episode: 2, released: "2026-02-17T00:00:00Z" },
    { season: 3, episode: 1, released: "2026-06-01T00:00:00Z" },
  );
  app.clock.now += 40 * DAY;
  await app.check();
  app.clock.now += 100 * DAY;
  await app.check();
  assert.deepEqual(app.started, ["S2E1", "S2E2"]);
});

test("the season that runs, while its next episodes have no date yet", async () => {
  const videos: Video[] = [
    aired(1, 1),
    { season: 2, episode: 1, released: "2026-01-31T00:00:00Z" },
  ];
  const app = harness(videos, { stop: { kind: "seasonEnd" } });
  await app.check();
  videos.push({ season: 2, episode: 2, released: "2026-02-10T00:00:00Z" });
  app.clock.now += 20 * DAY;
  await app.check();
  assert.deepEqual(app.started, ["S2E2"]);
});

test("the preview leaves out what waits for a yes, as the check does", async () => {
  const app = harness([aired(1, 1), aired(1, 2)], {
    episodes: "all",
    askFirst: true,
    stop: { kind: "count", value: 1 },
  });
  assert.deepEqual((await app.preview()).episodes.length, 1);
  await app.check();
  assert.equal(app.approvals.pendingApprovals().length, 1);
  const { episodes, nothingDue } = await app.preview();
  assert.deepEqual([episodes, nothingDue], [[], true]);
});

test("with every episode it is about the season that is out", async () => {
  const app = harness(
    [aired(1, 1), aired(2, 1), { season: 3, episode: 1, released: "2026-02-03T00:00:00Z" }],
    { episodes: "all", stop: { kind: "seasonEnd" } },
  );
  await app.check();
  app.clock.now += 5 * DAY;
  await app.check();
  assert.deepEqual(app.started, ["S2E1"]);
});

test("skipped filler episodes do not use up the number of episodes", async () => {
  const app = harness(
    [1, 2, 3, 4].map((e) => aired(1, e)),
    {
      episodes: "all",
      skipFiller: true,
      stop: { kind: "count", value: 1 },
    },
  );
  assert.equal((await app.preview()).nothingDue, false);
  await app.check();
  assert.deepEqual(app.started, ["S1E3"]);
  await app.check();
  assert.deepEqual(app.started, ["S1E3"], "one episode was asked for");
});

test("a release the user said no to does not hold up the next episode", async () => {
  const app = harness([aired(1, 1), aired(1, 2)], {
    episodes: "all",
    askFirst: true,
    stop: { kind: "count", value: 1 },
  });
  await app.check();
  const [first] = app.approvals.pendingApprovals();
  assert.equal(first.episode, 1);
  await app.check();
  assert.equal(app.approvals.pendingApprovals().length, 1, "one at a time");
  app.approvals.dismissApproval(first.key);
  await app.check();
  assert.deepEqual(
    app.approvals.pendingApprovals().map((p: { episode: number }) => p.episode),
    [2],
  );
});

const swap = {
  ruleId: ID,
  title: "Harbor Lights",
  poster: null,
  season: 1,
  episode: 1,
  oldDownloadId: "old",
  oldLabel: "720p",
  oldPath: "/films/old.mkv",
  newDownloadId: "new",
  newLabel: "1080p",
};
const row = (id: string): Row => ({ id, metaId: ID, season: 1, episode: 1, status: "done" });

test("a replaced file is not deleted by itself when the better one is gone", async () => {
  const app = harness([], {});
  app.rows.push(row("old"), row("new"));
  app.replacements.addReplacement(swap);
  app.replacements.settleReplacements();
  assert.equal(app.replacements.replacementList()[0].status, "replaced");
  app.rows.pop();
  app.replacements.setDeleteReplaced(true);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(app.removed, [], "the old file is the only one left");
  app.rows.push(row("new"));
  app.replacements.settleReplacements();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(app.removed, ["old"]);
});

test("a page that has not heard from the server yet does not call a replacement failed", () => {
  const app = harness([], {});
  app.server.on = true;
  app.replacements.addReplacement(swap);
  app.replacements.settleReplacements();
  assert.equal(app.replacements.replacementList()[0].status, "downloading");
  app.server.items = [{}];
  app.rows.push(row("old"), row("new"));
  app.replacements.settleReplacements();
  assert.equal(app.replacements.replacementList()[0].status, "replaced");
});
