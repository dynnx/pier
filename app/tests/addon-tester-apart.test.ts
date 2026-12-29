import assert from "node:assert/strict";
import test, { after } from "node:test";
import "./helpers/picker-dom.tsx";
import { useSandboxWorker } from "./fixtures/sandbox-worker.mjs";
import "./_indexeddb-stub.ts";
import { makeProbe } from "../src/lib/addons-store/tester/probes.ts";
import { PluginWorker } from "../src/lib/manga/plugins/worker-host.ts";
import {
  disposeAllStreamPlugins,
  pluginHealth,
  runStreamPlugin,
} from "../src/lib/streams/plugins/runtime.ts";
import {
  changeStreamPlugin,
  saveStreamPlugin,
  streamPluginById,
} from "../src/lib/streams/plugins/store.ts";
import type { InstalledStreamPlugin, StreamPluginRequest } from "../src/lib/streams/plugins/types.ts";
import { askSite, siteAbilities } from "../src/lib/video-sites/runtime.ts";
import { removeSite, saveSite } from "../src/lib/video-sites/store.ts";

after(useSandboxWorker());
after(disposeAllStreamPlugins);
// The rounds that clear idle workers must not keep this run alive.
const every = globalThis.setInterval;
globalThis.setInterval = window.setInterval = ((run: () => void, ms: number) =>
  every(run, ms).unref()) as never;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Never answers "hangs", loops forever on "stuck", and asks its site for anything else. */
const CODE = `module.exports = { getStreams: async (id) => {
  if (id === "hangs") await new Promise(() => {});
  if (id === "stuck") while (true) {}
  await fetch("https://site.example/" + id);
  return [{ name: "One", title: "One 1080p", url: "https://site.example/a.mp4" }];
} };`;
const plugin = (id: string, more: Partial<InstalledStreamPlugin> = {}) =>
  ({
    id,
    entryId: id,
    repoUrl: "https://list.example/manifest.json",
    repoName: "List",
    name: "Made up",
    version: "1",
    format: "provider-script",
    code: CODE,
    hash: "h",
    native: null,
    lang: [],
    types: ["movie"],
    idPrefixes: [],
    hosts: [],
    learnedHosts: [],
    settings: false,
    enabled: true,
    settingsValues: {},
    secretKeys: [],
    autoPaused: false,
    failures: 0,
    listed: true,
    ...more,
  }) as InstalledStreamPlugin;
const film = (tmdb: string) =>
  ({ type: "movie", id: tmdb, ids: [tmdb], tmdb: { id: tmdb, kind: "movie" }, title: tmdb, season: null, episode: null, settings: {} }) as never as StreamPluginRequest;
const signal = () => new AbortController().signal;

let answer: () => Promise<Response> = async () => Response.json({});
globalThis.fetch = window.fetch = (() => answer()) as typeof fetch;

for (const kind of ["hangs", "stuck"])
  test(`a test that ${kind} takes no real search of the same add-on with it`, async () => {
    const one = plugin(`p-${kind}`);
    await saveStreamPlugin(one);
    answer = async () => {
      await pause(900);
      return Response.json({});
    };
    const tried = runStreamPlugin(one, film(kind), signal(), 300, {});
    const real = runStreamPlugin(one, film("1"), signal(), 20_000);
    await assert.rejects(tried, /timed out/);
    assert.equal(((await real) as unknown[]).length, 1);
    assert.equal(streamPluginById(one.id)!.failures, 0);
    assert.equal(pluginHealth(one.id)!.lastCount, 1);
  });

test("stopping a test in the middle leaves the real search alone", async () => {
  const one = plugin("p-stop");
  await saveStreamPlugin(one);
  answer = async () => {
    await pause(900);
    return Response.json({});
  };
  const stop = new AbortController();
  const tried = runStreamPlugin(one, film("stuck"), stop.signal, 20_000, {});
  const real = runStreamPlugin(one, film("1"), signal(), 20_000);
  await pause(200);
  stop.abort();
  await assert.rejects(tried);
  assert.equal(((await real) as unknown[]).length, 1);
});

test("a test that goes well does not clear the failures or the pause of an add-on", async () => {
  const one = plugin("p-paused", { failures: 3, autoPaused: true, pausedAt: 1 });
  await saveStreamPlugin(one);
  answer = async () => Response.json({});
  await runStreamPlugin(one, film("1"), signal(), 20_000, {});
  await pause(20);
  const { failures, autoPaused, pausedAt } = streamPluginById(one.id)!;
  assert.deepEqual([failures, autoPaused, pausedAt], [3, true, 1]);
  await runStreamPlugin(one, film("1"), signal(), 20_000);
  await pause(20);
  assert.equal(streamPluginById(one.id)!.autoPaused, false, "a real answer still does");
  await changeStreamPlugin(one.id, (now) => ({ ...now, enabled: false }));
});

test("tests that wait take no place in the line of the real searches", async () => {
  const one = plugin("p-line");
  await saveStreamPlugin(one);
  answer = () => new Promise(() => {});
  const stop = new AbortController();
  const waiting = Array.from({ length: 10 }, () =>
    runStreamPlugin(one, film("hangs"), stop.signal, 60_000, {}).catch(() => {}),
  );
  await pause(100);
  answer = async () => Response.json({});
  const real = await Promise.race([runStreamPlugin(one, film("1"), signal(), 5_000), pause(4_000)]);
  assert.equal((real as unknown[] | undefined)?.length, 1);
  stop.abort();
  await Promise.all(waiting);
});

const SLOW = `var plugin = { id: "x", name: "x",
  search: function (what) { return what === "hangs" ? new Promise(function () {})
    : what === "stuck" ? (function () { for (;;) {} })()
    : harbor.http("https://site.example/" + what).then(function () { return [what]; }); } };`;
const worker = () =>
  new PluginWorker({ id: "x", name: "x", source: SLOW } as never, {
    http: async () => {
      await pause(700);
      return { status: 200, ok: true, headers: {}, text: "", url: "" } as never;
    },
  });

test("in a shared worker, one call without an answer ends no other", async () => {
  const shared = worker();
  await shared.meta();
  const slow = shared.call("search", ["hangs"], 200);
  const other = shared.call("search", ["one"], 20_000);
  await assert.rejects(slow, /timed out/);
  assert.deepEqual(await other, ["one"]);
  shared.dispose();
});

test("a worker that is stuck is still replaced, with others waiting on it or alone", async () => {
  const shared = worker();
  await shared.meta();
  const stuck = shared.call("search", ["stuck"], 200);
  const other = shared.call("search", ["one"], 20_000);
  await assert.rejects(stuck, /timed out/);
  await assert.rejects(other, /timed out/);
  assert.deepEqual(await shared.call("search", ["two"], 20_000), ["two"]);
  await assert.rejects(shared.call("search", ["stuck"], 200), /timed out/);
  assert.deepEqual(await shared.call("search", ["three"], 20_000), ["three"]);
  shared.dispose();
});

test("a test of a video site runs in a copy of its own", async () => {
  await saveSite({
    id: "site",
    config: { name: "Site", version: 1, scriptUrl: "", allowUrls: ["site.example"], raw: { id: "site" } },
    script: `source.enable = () => {}; source.getHome = () => new VideoPager([], false, {});
      source.search = () => { while (true) {} };`,
    settings: {},
    addedAt: 1,
  } as never);
  assert.ok(await siteAbilities("site"));
  const stop = new AbortController();
  const probe = makeProbe({ key: "site|site", name: "Site", covers: [] });
  await probe.own!(stop.signal);
  const tried = probe.ask({ kind: "sites", title: "x" }, stop.signal, 25_000);
  await pause(300);
  const home = await Promise.race([askSite<{ items: unknown[] }>("site", "home"), pause(3_000)]);
  assert.ok(home, "the page of the site still answers");
  stop.abort();
  await assert.rejects(tried);
  await removeSite("site");
});
