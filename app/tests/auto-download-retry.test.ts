import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as dates from "../src/lib/dates.ts";

type Row = {
  id: string;
  metaId: string;
  season: number;
  episode: number;
  status: string;
  streamLabel?: string;
  startedAt?: number;
};

const HOUR = 60 * 60_000;
const show = {
  id: "tt7654321",
  type: "series",
  name: "Harbor Lights",
  videos: [1, 2].map((episode) => ({
    id: `tt7654321:1:${episode}`,
    season: 1,
    episode,
    released: `2026-01-0${episode}T00:00:00Z`,
  })),
};

/** The real rules, episodes, retries and runner around a fake download list. */
function harness(options: Record<string, unknown> = {}) {
  const data = new Map<string, string>();
  // Set to have the disk run full while a download starts.
  const storage = { fills: false, full: false, folderGone: false };
  const localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      // A full disk takes a save of the same size, and refuses one that needs more room.
      if (storage.full && value.length > (data.get(key)?.length ?? 0)) throw new Error("full");
      data.set(key, value);
    },
  };
  const rows: Row[] = [];
  const started: string[] = [];
  const asked: string[] = [];
  const listeners = new Set<() => void>();
  const clock = { now: Date.parse("2026-02-01T12:00:00Z") };
  class FakeDate extends Date {
    static now() {
      return clock.now;
    }
  }
  const changed = () => [...listeners].forEach((listener) => listener());

  const mocks: Record<string, unknown> = {
    react: { useEffect() {}, useSyncExternalStore() {} },
    "@/lib/durable-store": { durableSetItem: localStorage.setItem },
    "@/lib/server/saved": { savesOnServer: () => false, savedItems: () => [] },
    "@/lib/anime-fillers": {},
    "@/lib/cinemeta": { meta: async () => show, narrowMediaType: () => "series" },
    "@/lib/meta-resource": {},
    "@/lib/providers/anime-mapping": {},
    "@/lib/providers/tmdb/tmdb-imdb-resolve": {},
    "@/lib/download/downloads-store": {
      activeDownloadFor: (id: string, s: number, e: number) =>
        rows.find((r) => r.metaId === id && r.season === s && r.episode === e) ?? null,
      downloadById: (id: string) => rows.find((r) => r.id === id) ?? null,
      downloadsSnapshot: () => rows,
      subscribeDownloads: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      removeDownload: async (id: string) => {
        rows.splice(
          rows.findIndex((r) => r.id === id),
          1,
        );
        changed();
      },
      enqueueDownload: async ({ episode }: { episode: { season: number; episode: number } }) => {
        if (storage.folderGone) throw new Error("no folder");
        const id = `download-${started.length + 1}`;
        started.push(`S${episode.season}E${episode.episode}`);
        rows.push({ id, metaId: show.id, ...episode, status: "downloading" });
        storage.full = storage.fills;
        changed();
        return id;
      },
    },
    "./approvals": {
      addApproval: ({ key }: { key: string }) => void asked.push(key),
      isAwaitingApproval: () => false,
      isDismissedRelease: () => false,
      pendingApprovals: () => [],
      removeApproval() {},
      setApprovalBusy() {},
    },
    "./context": {
      gatherContext: async () => ({ settings: {}, debrids: [], addons: [] }),
      readAuthKey: () => null,
    },
    "./origins": {
      recordAutoDownloadOrigin: (id: string) => localStorage.setItem("origins", id),
      isAutoDownloadOrigin: () => true,
    },
    "./profiles": {
      randomId: () => `replacement-${started.length}`,
      heightFromText: (text: string) => Number(/^(\d+)p$/.exec(text)?.[1]) || null,
      profilesFor: () => [],
    },
    "./resolve": {
      resolveBestDownload: async () => ({
        url: "https://fixture.invalid/v",
        label: "1080p",
        height: 1080,
      }),
    },
    "./schedule": {},
  };
  const loaded = new Map<string, any>();
  const load = (name: string, path: string) => {
    if (loaded.has(name)) return loaded.get(name);
    const module = { exports: {} as any };
    loaded.set(name, module.exports);
    const code = ts.transpileModule(
      readFileSync(new URL(`../src/lib/${path}`, import.meta.url), "utf8"),
      { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
    ).outputText;
    new Function("require", "module", "exports", "localStorage", "window", "Date", code)(
      require,
      module,
      module.exports,
      localStorage,
      globalThis,
      FakeDate,
    );
    return module.exports;
  };
  const require = (name: string): unknown => {
    if (name === "@/lib/auto-download") return load(name, "auto-download.ts");
    if (name === "./episodes") return load(name, "auto-download/episodes.ts");
    if (name === "./replacements") return load(name, "auto-download/replacements.ts");
    if (name === "./retries") return load(name, "auto-download/retries.ts");
    if (name === "@/lib/dates") return dates;
    assert.ok(name in mocks, `unexpected dependency ${name}`);
    return mocks[name];
  };
  const rules = load("@/lib/auto-download", "auto-download.ts");
  const runner = load("./runner", "auto-download/runner.ts");
  rules.addAutoDownload(show, { episodes: "all", ...options });
  // The runner hook switches this on when Pier starts.
  load("./retries", "auto-download/retries.ts").watchAttempts();
  load("./replacements", "auto-download/replacements.ts").watchReplacements();
  return {
    rows,
    started,
    asked,
    clock,
    storage,
    rule: () => rules.autoDlList()[0],
    replacements: (): string[] =>
      loaded
        .get("./replacements")
        .replacementList()
        .map((r: { status: string }) => r.status),
    check: () => runner.runAutoDownloadCheck(),
    end: (status: string) => {
      rows.at(-1)!.status = status;
      changed();
    },
    changed,
  };
}

const one = { stop: { kind: "count", value: 1 } };

test("a failed automatic download is started again at the next check", async () => {
  const app = harness(one);
  await app.check();
  assert.deepEqual(app.started, ["S1E1"]);
  assert.equal(app.rule().grabbedCount, 1);
  app.end("error");
  assert.equal(app.rule().grabbedCount, 0, "a failed download does not count");
  await app.check();
  assert.deepEqual(app.started, ["S1E1", "S1E1"]);
  assert.equal(app.rows.length, 1, "the new try takes the place of the failed row");
  app.end("done");
  await app.check();
  assert.equal(app.started.length, 2);
  assert.equal(app.rule().grabbedCount, 1, "one episode was asked for and one was saved");
});

test("it waits longer after each failure and stops after three more tries", async () => {
  const app = harness(one);
  await app.check();
  app.end("error");
  await app.check();
  app.end("error");
  await app.check();
  assert.equal(app.started.length, 2, "the second retry waits");
  app.clock.now += 3 * HOUR;
  await app.check();
  assert.equal(app.started.length, 3);
  app.end("error");
  app.clock.now += 9 * HOUR;
  await app.check();
  assert.equal(app.started.length, 4);
  app.end("error");
  app.clock.now += 1000 * HOUR;
  await app.check();
  assert.equal(app.started.length, 4);
});

test("a canceled download and a cleared failure are left alone", async () => {
  const app = harness(one);
  await app.check();
  app.end("canceled");
  await app.check();
  assert.equal(app.started.length, 1);

  const cleared = harness(one);
  await cleared.check();
  cleared.end("error");
  cleared.rows.length = 0;
  cleared.changed();
  await cleared.check();
  assert.equal(cleared.started.length, 1);
});

test("closing Pier in the middle counts as failed, unless it was paused", async () => {
  const app = harness(one);
  await app.check();
  app.end("interrupted");
  await app.check();
  assert.deepEqual(app.started, ["S1E1", "S1E1"], "the same episode, not the next one");
  assert.equal(app.rows.length, 1);
  app.end("interrupted");
  await app.check();
  assert.equal(app.started.length, 2, "the second retry waits, and holds its place");
  app.clock.now += 3 * HOUR;
  await app.check();
  app.end("done");
  await app.check();
  assert.deepEqual(app.started, ["S1E1", "S1E1", "S1E1"]);
  assert.equal(app.rule().grabbedCount, 1);

  const paused = harness(one);
  await paused.check();
  paused.end("paused");
  paused.end("interrupted");
  await paused.check();
  assert.equal(paused.started.length, 1);
});

test("a download somebody else began and that was cut off is left alone", async () => {
  const app = harness(one);
  app.rows.push({ id: "own", metaId: show.id, season: 1, episode: 1, status: "interrupted" });
  await app.check();
  assert.deepEqual(app.started, ["S1E2"]);
});

test("a full disk does not make a rule for one episode fetch the next one too", async () => {
  const app = harness(one);
  app.storage.fills = true;
  await app.check();
  assert.deepEqual(app.started, ["S1E1"]);
  app.end("done");
  await app.check();
  assert.deepEqual(app.started, ["S1E1"], "one episode was asked for");
  app.storage.fills = app.storage.full = false;
  await app.check();
  assert.deepEqual(app.started, ["S1E1"]);
  assert.equal(app.rule().grabbedCount, 1, "counted as soon as there is room again");
});

test("a full disk does not make it fetch a cleared episode again", async () => {
  const app = harness({ episodes: "all" });
  app.storage.fills = true;
  await app.check();
  const before = app.started.length;
  app.rows.length = 0;
  app.changed();
  app.storage.fills = app.storage.full = false;
  await app.check();
  assert.deepEqual([...app.started].sort(), ["S1E1", "S1E2"], `${before} before`);
});

test("a check while the folder is missing does not start the count of failures over", async () => {
  const app = harness(one);
  await app.check();
  for (const wait of [0, 3, 9]) {
    app.end("error");
    app.clock.now += wait * HOUR;
    app.storage.folderGone = true;
    await app.check();
    app.changed();
    app.storage.folderGone = false;
    await app.check();
  }
  assert.equal(app.started.length, 4);
  app.end("error");
  app.clock.now += 100 * HOUR;
  await app.check();
  assert.equal(app.started.length, 4, "three more tries, then it stops");
});

test("a release the user said yes to is not asked about again when it could not start", async () => {
  const app = harness(one);
  await app.check();
  app.end("error");
  app.rule().askFirst = true;
  app.storage.folderGone = true;
  await app.check();
  app.storage.folderGone = false;
  await app.check();
  assert.deepEqual(app.asked, []);
  assert.equal(app.started.length, 2);
});

/** A finished 720p episode whose rule looks for something better. */
function upgrading() {
  const app = harness({ replaceBetter: true, stop: { kind: "count", value: 0 } });
  app.rows.push({
    id: "old",
    metaId: show.id,
    season: 1,
    episode: 1,
    status: "done",
    streamLabel: "720p",
    startedAt: app.clock.now,
  });
  return app;
}

test("a better release that keeps failing is not fetched without end", async () => {
  const app = upgrading();
  for (let i = 0; i < 20; i++) {
    await app.check();
    if (app.rows.at(-1)!.status === "downloading") app.end("error");
    app.clock.now += 9 * HOUR;
  }
  assert.equal(app.started.length, 4, "one try and three more, like any other episode");
  assert.deepEqual(
    app.rows.map((r) => r.status),
    ["done", "error"],
    "a new try takes the place of the failed one",
  );
});

test("a failed better release is tried again, and then replaces the old one", async () => {
  const app = upgrading();
  await app.check();
  app.end("error");
  await app.check();
  assert.equal(app.started.length, 2);
  app.end("done");
  await app.check();
  assert.equal(app.started.length, 2);
  assert.equal(app.rows.length, 2);
});

test("a better release cut off by closing Pier is tried again, and then replaces the old one", async () => {
  const app = upgrading();
  await app.check();
  app.end("interrupted");
  await app.check();
  assert.deepEqual(app.started, ["S1E1", "S1E1"]);
  assert.deepEqual(
    app.rows.map((r) => r.status),
    ["done", "downloading"],
    "the new try takes the place of the one that was cut off",
  );
  assert.deepEqual(app.replacements(), ["downloading", "failed"]);
  app.end("done");
  await app.check();
  assert.equal(app.started.length, 2);
  assert.deepEqual(app.replacements(), ["replaced", "failed"]);
});

test("a better release that is cut off each time is not fetched without end", async () => {
  const app = upgrading();
  for (let i = 0; i < 20; i++) {
    await app.check();
    if (app.rows.at(-1)!.status === "downloading") app.end(i % 2 ? "error" : "interrupted");
    app.clock.now += 9 * HOUR;
  }
  assert.equal(app.started.length, 4);
  assert.equal(app.rows.length, 2);
});

test("a better release that was paused, or gone on with by hand, is left alone", async () => {
  const paused = upgrading();
  await paused.check();
  paused.end("paused");
  paused.end("interrupted");
  await paused.check();
  assert.equal(paused.started.length, 1);

  const resumed = upgrading();
  await resumed.check();
  resumed.end("interrupted");
  resumed.end("downloading");
  await resumed.check();
  assert.equal(resumed.started.length, 1);
  resumed.end("done");
  assert.deepEqual(resumed.replacements(), ["replaced"]);
});

test("a better release the user stopped or cleared away is not started again", async () => {
  const stopped = upgrading();
  await stopped.check();
  stopped.end("canceled");
  await stopped.check();
  assert.equal(stopped.started.length, 1);

  const cleared = upgrading();
  await cleared.check();
  cleared.end("error");
  cleared.rows.pop();
  cleared.changed();
  await cleared.check();
  assert.equal(cleared.started.length, 1);
});
