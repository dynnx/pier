import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as dates from "../src/lib/dates.ts";

const show = {
  id: "kitsu:12",
  type: "series",
  name: "Harbor Lights",
  videos: [1, 2, 3, 4, 5].map((episode) => ({
    id: `kitsu:12:${episode}`,
    season: 1,
    episode,
    released: `2026-01-0${episode}T00:00:00Z`,
  })),
};

/** The real rules, episodes, approvals and runner around a fake download list. */
function harness(options: Record<string, unknown>, fillers: number[] = []) {
  const data = new Map<string, string>();
  const localStorage = { getItem: (key: string) => data.get(key) ?? null };
  const started: number[] = [];
  const mocks: Record<string, unknown> = {
    react: { useEffect() {}, useSyncExternalStore() {} },
    "@/lib/durable-store": { durableSetItem: (k: string, v: string) => data.set(k, v) },
    "@/lib/dates": dates,
    "@/lib/server/saved": { savesOnServer: () => false, savedItems: () => [] },
    "@/lib/anime-fillers": { fillerEpisodes: async () => new Set(fillers) },
    "@/lib/cinemeta": { meta: async () => show, narrowMediaType: () => "series" },
    "@/lib/meta-resource": {},
    "@/lib/providers/anime-mapping": { kitsuToMal: async () => 34 },
    "@/lib/providers/tmdb/tmdb-imdb-resolve": {},
    "@/lib/download/downloads-store": {
      activeDownloadFor: () => null,
      downloadsSnapshot: () => [],
      downloadById: () => ({ status: "downloading" }),
      subscribeDownloads: () => () => {},
      enqueueDownload: async ({ episode }: { episode: { episode: number } }) => {
        started.push(episode.episode);
        return `d${episode.episode}`;
      },
    },
    "./context": { gatherContext: async () => ({ settings: {}, debrids: [], addons: [] }) },
    "./origins": { recordAutoDownloadOrigin() {}, isAutoDownloadOrigin: () => true },
    "./profiles": { heightFromText: () => null, profilesFor: () => [] },
    "./replacements": { replacementList: () => [], isBeingReplaced: () => false },
    "./resolve": {
      previewDownloadCandidates: async () => [],
      resolveBestDownload: async () => ({ url: "https://fixture.invalid/v", label: "1080p" }),
    },
    "./schedule": {},
  };
  const load = (name: string, path: string) => {
    const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const module = { exports: {} as any };
    new Function("require", "module", "exports", "localStorage", code)(
      (id: string) => {
        if (!mocks[id]) throw new Error(`Unexpected module: ${id}`);
        return mocks[id];
      },
      module,
      module.exports,
      localStorage,
    );
    return (mocks[name] = module.exports);
  };
  const rules = load("@/lib/auto-download", "../src/lib/auto-download.ts");
  load("./retries", "../src/lib/auto-download/retries.ts");
  load("./episodes", "../src/lib/auto-download/episodes.ts");
  const approvals = load("./approvals", "../src/lib/auto-download/approvals.ts");
  const runner = load("./runner", "../src/lib/auto-download/runner.ts");
  rules.addAutoDownload(show, { episodes: "all", ...options });
  return {
    check: () => runner.runAutoDownloadCheck(),
    preview: async () =>
      (await runner.previewRule(rules.autoDlList()[0], new AbortController().signal)).episodes.map(
        (e: { episode: number }) => e.episode,
      ),
    started,
    approvals,
    asked: () =>
      approvals
        .pendingApprovals()
        .map((p: { episode: number }) => p.episode)
        .sort(),
  };
}

const next = (value: number) => ({ stop: { kind: "count", value } });

test("a rule for the next two episodes goes past filler it skips", async () => {
  const rule = harness({ ...next(2), skipFiller: true }, [1, 2]);
  assert.deepEqual(await rule.preview(), [3, 4]);
  await rule.check();
  assert.deepEqual(rule.started, [3, 4]);
  await rule.check();
  assert.deepEqual(rule.started, [3, 4], "and stops after two");
});

test("an episode the person turned down doesn't keep the rule from the next one", async () => {
  const rule = harness({ ...next(2), askFirst: true });
  await rule.check();
  assert.deepEqual(rule.asked(), [1, 2]);
  await rule.check();
  assert.deepEqual(rule.asked(), [1, 2], "those that wait for a yes are the next two");
  rule.approvals.dismissApproval("kitsu:12:S1E1");
  await rule.check();
  assert.deepEqual(rule.asked(), [2, 3]);
});

test("without a number of episodes nothing changes: all but filler", async () => {
  const rule = harness({ skipFiller: true }, [2]);
  await rule.check();
  assert.deepEqual(rule.started, [1, 3, 4, 5]);
});

test("a rule made on the day of airing fetches that day's episode (BUG 497)", async () => {
  const day = (offset: number) => {
    const at = new Date();
    at.setDate(at.getDate() + offset);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  };
  const dates = show.videos.map((v) => v.released);
  try {
    [-14, -7, 0, 7, 14].forEach((offset, i) => (show.videos[i].released = day(offset)));
    const rule = harness({ episodes: "new" });
    await rule.check();
    assert.deepEqual(rule.started, [3], "not the ones of earlier days");
  } finally {
    dates.forEach((released, i) => (show.videos[i].released = released));
  }
});
