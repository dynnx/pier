import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { isListed, noteListed } from "../src/lib/iptv/listed.ts";
import { isLivePlaybackSrc } from "../src/lib/player/live-src.ts";
import { cannotDecode } from "../src/lib/player/exo-video.ts";
import { emptySnapshot } from "../src/lib/player/bridge.ts";
import { continuationAppliesToSource } from "../src/lib/player/continue-playback";
import { playbackSourceKey } from "../src/lib/playback-history";
import { playerLoadIdentity } from "../src/lib/player/load-identity";

function deferred<T = any>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function recoveryHarness({ onTv = false } = {}) {
  const effects: Array<{ deps?: unknown[]; cleanup?: () => void }> = [];
  const refs: Array<{ current: any }> = [],
    states: any[] = [],
    memos: any[] = [];
  let ri = 0,
    si = 0,
    mi = 0,
    ei = 0,
    position = 0,
    timer = 0,
    actorCurrent = true;
  let pending: Array<{ i: number; deps?: unknown[]; run: () => any }> = [];
  const timeouts = new Map<number, { run: () => void; delay: number }>();
  const intervals = new Map<number, () => void>();
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useRef: (value: any) => refs[ri++] ?? (refs[ri - 1] = { current: value }),
    useState: (value: any) => {
      const i = si++;
      if (!(i in states)) states[i] = value;
      return [
        states[i],
        (next: any) => {
          states[i] = typeof next === "function" ? next(states[i]) : next;
        },
      ];
    },
    useCallback: (fn: any, deps: unknown[]) => {
      const i = mi++;
      if (!memos[i] || !same(memos[i].deps, deps)) memos[i] = { deps, fn };
      return memos[i].fn;
    },
    useEffect: (run: () => any, deps?: unknown[]) => {
      const i = ei++;
      if (!effects[i] || !same(effects[i].deps, deps)) pending.push({ i, deps, run });
    },
  };
  const makeBridge = () => ({
    loads: [] as any[],
    destroyed: 0,
    load(src: any) {
      this.loads.push(src);
      return Promise.resolve();
    },
    destroy() {
      this.destroyed++;
    },
  });
  const bridge = makeBridge(),
    bridgeRef = { current: bridge as ReturnType<typeof makeBridge> | null };
  const proxyRequests: Array<{ args: any[]; job: ReturnType<typeof deferred> }> = [];
  const debridRequests: Array<{ args: any[]; job: ReturnType<typeof deferred> }> = [];
  let ask: { address: string; url?: string; answer: (go: boolean) => void } | null = null;
  const allowed: { address: string; on: boolean }[] = [],
    answers: boolean[] = [];
  const probes: Array<ReturnType<typeof deferred>> = [],
    pickers: any[][] = [],
    cleared: any[][] = [];
  const held = new Set<string>();
  const dependencies = {
    getPlaybackPosition: () => position,
    getPlaybackBuffered: () => 0,
    usePlaybackFlag: (read: () => boolean) => read(),
    isLocalUrl: () => false,
    isLivePlaybackSrc,
    harborServer: () => null,
    cannotDecode,
    useHomeAsk: () => ask,
    currentHomeAsk: () => ask,
    setHomeAllowed: (address: string, on: boolean) => allowed.push({ address, on }),
    exoAvailable: () => onTv,
    isListed,
    noteListed,
    tvCastLive: () => false,
    isTruncatedEnd: () => false,
    clearOnePickerCache: (...args: any[]) => cleared.push(args),
    isPlaybackActorCurrent: () => actorCurrent,
    continuationAppliesToSource,
    playerLoadIdentity,
    retainStreamProxy: (id: string) => held.add(id),
    releaseStreamProxy: (id: string) => held.delete(id),
    registerStreamProxy: (...args: any[]) => {
      const job = deferred();
      proxyRequests.push({ args, job });
      return job.promise;
    },
    resolveViaDebrids: (...args: any[]) => {
      const job = deferred();
      debridRequests.push({ args, job });
      return job.promise;
    },
    probeStremioServer: () => {
      const job = deferred();
      probes.push(job);
      return job.promise;
    },
    mediaKindForMetaType: (type: any) =>
      type === "movie" ? "movie" : type === "series" || type === "anime" ? "series" : undefined,
    selectionContextForMetaType: (type: any) =>
      type === "movie"
        ? { mediaKind: "movie", scope: "title", provenance: "fallback" }
        : type === "series" || type === "anime"
          ? { mediaKind: "series", scope: "episode", provenance: "fallback" }
          : undefined,
    selectionContextFor: () => ({
      mediaKind: "movie",
      scope: "title",
      provenance: "fallback",
    }),
    buildTranscodedUrl: (url: string) => `transcode:${url}`,
    BLACK_SCREEN_GRACE_MS: 15000,
    MAX_AUTORETRY_ATTEMPTS: 4,
    NEVER_STARTED_CEILING_MS: 75000,
    ROOM_STALL_MS: 15000,
    SLOW_LOAD_MS: 10000,
    STUCK_AUTORETRY_MS: 20000,
    GENUINE_FAILURE_WINDOW_MS: 30000,
  };
  const source = readFileSync(
    new URL("../src/views/player/hooks/use-auto-retry.ts", import.meta.url),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module: any = {};
  new Function("require", "exports", "window", "console", compiled)(
    (id: string) => (id === "react" ? react : dependencies),
    module,
    {
      setTimeout: (run: () => void, delay: number) => {
        timeouts.set(++timer, { run, delay });
        return timer;
      },
      clearTimeout: (id: number) => timeouts.delete(id),
      setInterval: (run: () => void) => {
        intervals.set(++timer, run);
        return timer;
      },
      clearInterval: (id: number) => intervals.delete(id),
    },
    { warn() {} },
  );
  let params: any = {
    src: { url: "https://media.test/a.mkv", meta: { id: "tt100", type: "movie" }, subtitles: [] },
    snap: { ...emptySnapshot, status: "loading" },
    bridgeRef,
    stremioServerTranscode: true,
    instantPlay: true,
    inRoom: false,
    debrids: [],
    selfFrameReadyRef: { current: false },
    openPicker: (...args: any[]) => pickers.push(args),
    engineFailure: false,
    isP2pEngine: false,
    engineStats: null,
  };
  let result: any;
  const render = (patch: any = {}) => {
    params = { ...params, ...patch };
    ri = si = mi = ei = 0;
    pending = [];
    result = module.useAutoRetry(params);
    for (const e of pending) effects[e.i]?.cleanup?.();
    for (const e of pending) effects[e.i] = { deps: e.deps, cleanup: e.run() };
    return result;
  };
  const fail = () => render({ snap: { ...emptySnapshot, status: "error", errorCode: "decode" } });
  const cycle = () => {
    render({ snap: { ...emptySnapshot, status: "loading" } });
    fail();
  };
  render();
  return {
    render,
    fail,
    cycle,
    bridge,
    bridgeRef,
    makeBridge,
    proxyRequests,
    debridRequests,
    probes,
    pickers,
    held,
    cleared,
    actorCurrent: (current: boolean) => {
      actorCurrent = current;
    },
    runTimeouts: (minimumDelay: number) => {
      for (const [id, timeout] of timeouts) {
        if (timeout.delay < minimumDelay) continue;
        timeouts.delete(id);
        timeout.run();
      }
    },
    runTimeout: (delay: number) => {
      for (const [id, timeout] of timeouts) {
        if (timeout.delay !== delay) continue;
        timeouts.delete(id);
        timeout.run();
      }
    },
    /** One turn of everything that runs again and again. */
    turn: () => {
      for (const run of intervals.values()) run();
    },
    allowed,
    answers,
    /** The video that is being opened leads to a device in the home. */
    leadsHome: (address = "192.168.1.5:8080", url = params.src.url) => {
      ask = {
        address,
        url,
        answer: (go) => {
          ask = null;
          answers.push(go);
        },
      };
      return render();
    },
    pendingTimeouts: () => [...timeouts.values()],
    get params() {
      return params;
    },
    clock: (pos: number) => {
      position = pos;
    },
    next: (url = "https://media.test/b.mkv") =>
      render({
        src: { ...params.src, url, meta: { id: "tt200", type: "movie" } },
        snap: { ...emptySnapshot, status: "loading" },
      }),
    unmount: () => {
      for (const effect of effects) effect.cleanup?.();
    },
  };
}

function resumedSource(h: ReturnType<typeof recoveryHarness>) {
  const src = h.params.src;
  return {
    ...src,
    startPositionMs: 45000,
    continuation: {
      id: "saved-session",
      actor: { profileId: "one", storageProfileId: "one", accountId: "fixture-account" },
      positionMs: 45000,
      sourceKey: playbackSourceKey(src),
      target: { metaId: src.meta.id },
      source: { url: src.url, savedAt: 1 },
      audioTrack: { lang: "ara", title: "Arabic" },
      subtitle: { off: true },
      subDelaySec: 1.25,
      audioDelaySec: -0.2,
    },
  };
}

test("a valid resumed direct stream starts without a probe or source picker", () => {
  const h = recoveryHarness();
  h.render({ src: resumedSource(h), instantPlay: false });
  h.render({ snap: { ...emptySnapshot, status: "playing", firstFrameReady: true } });
  assert.equal(h.pickers.length, 0);
  assert.equal(h.proxyRequests.length, 0);
  assert.equal(h.probes.length, 0);
  assert.equal(h.cleared.length, 0);
});

test("failed direct continuation refreshes its picker once with the complete saved session", () => {
  const h = recoveryHarness();
  const src = resumedSource(h);
  h.render({ src, instantPlay: false });
  h.clock(45);
  h.fail();
  assert.equal(h.pickers.length, 1, "a seek position does not prove a decoded frame");
  assert.deepEqual(h.pickers[0], [
    src.meta,
    src.episode,
    {
      autoPlay: false,
      resume: true,
      continuation: src.continuation,
      queueItemId: undefined,
    },
  ]);
  assert.deepEqual(h.cleared, [[src.meta, src.episode]]);
  assert.equal(h.bridge.destroyed, 1);
  assert.equal(h.proxyRequests.length, 0);
  h.cycle();
  assert.equal(h.pickers.length, 1, "the same failed opening never repeats recovery");
});

test("a stale actor or mismatched continuation cannot reopen its picker", () => {
  for (const changed of ["actor", "target"] as const) {
    const h = recoveryHarness();
    const src = resumedSource(h);
    if (changed === "actor") h.actorCurrent(false);
    else src.continuation.target.metaId = "another-title";
    h.render({ src, instantPlay: false });
    h.fail();
    assert.equal(h.pickers.length, 0);
    assert.equal(h.bridge.loads.length, 0);
    assert.equal(h.proxyRequests.length, 0);
  }
});

test("a direct continuation that decoded a frame keeps ordinary mid-playback failure handling", () => {
  const h = recoveryHarness();
  h.render({ src: resumedSource(h), instantPlay: false });
  h.render({ snap: { ...emptySnapshot, status: "playing", firstFrameReady: true } });
  h.clock(45);
  h.fail();
  assert.equal(h.pickers.length, 0);
});

test("a terminal startup timeout recovers a direct continuation with its saved state", () => {
  const h = recoveryHarness();
  const src = resumedSource(h);
  h.render({ src, instantPlay: false });
  h.clock(45);
  h.runTimeouts(70000);
  h.render();
  assert.equal(h.pickers.length, 1);
  assert.equal(h.pickers[0][2].continuation, src.continuation);
  assert.equal(h.pickers[0][2].autoPlay, false);
});

test("a previous source's terminal error cannot dismiss a fresh direct continuation", () => {
  const h = recoveryHarness();
  h.render({ instantPlay: false });
  h.runTimeouts(70000);
  assert.ok(h.render().sourceError);
  const src = resumedSource(h);
  h.render({ src, snap: { ...emptySnapshot, status: "loading" } });
  assert.equal(h.pickers.length, 0);
  assert.equal(h.bridge.destroyed, 0);
});

test("a replaced continuation ignores the prior opening's queued startup deadline", () => {
  const h = recoveryHarness();
  const first = resumedSource(h);
  h.render({ src: first, instantPlay: false });
  const oldDeadline = h.pendingTimeouts().find((timer) => timer.delay > 70000)!;
  const next = { ...first, continuation: { ...first.continuation, id: "new-session" } };
  h.render({ src: next, snap: { ...emptySnapshot, status: "loading" } });
  oldDeadline.run();
  assert.equal(h.render().sourceError, null);
  assert.equal(h.pickers.length, 0);
});

test("a new continuation on the same URL receives its own recovery attempt", () => {
  const h = recoveryHarness();
  const first = resumedSource(h);
  h.render({ src: first, instantPlay: false });
  h.fail();
  h.bridgeRef.current = h.makeBridge();
  const next = { ...first, continuation: { ...first.continuation, id: "new-session" } };
  h.render({ src: next, snap: { ...emptySnapshot, status: "loading" } });
  h.fail();
  assert.equal(h.pickers.length, 2);
  assert.equal(h.pickers[1][2].continuation, next.continuation);
});

test("server, local, proxy, torrent, live and room sources keep their existing recovery paths", () => {
  for (const mode of ["server", "local", "proxy", "torrent", "live", "room"] as const) {
    const h = recoveryHarness();
    const src: any = resumedSource(h);
    if (mode === "server")
      src.homeServer = { connectionId: "one", itemId: "two", versionId: "three" };
    if (mode === "local") src.url = "C:/fixture/video.mkv";
    if (mode === "proxy") src.proxySessionId = "fixture-proxy";
    if (mode === "torrent") src.streamRef = { infoHash: "fixture-hash", fileIdx: 1 };
    if (mode === "live") src.meta = { ...src.meta, id: "iptv:fixture" };
    src.continuation = {
      ...src.continuation,
      target: { metaId: src.meta.id },
      sourceKey: playbackSourceKey(src),
    };
    h.render({ src, instantPlay: false, inRoom: mode === "room" });
    h.fail();
    assert.equal(h.pickers.length, 0, mode);
    assert.equal(h.cleared.length, 0, mode);
  }
});

test("an old proxy failure cannot act after a direct continuation opens its picker", async () => {
  const h = recoveryHarness();
  h.fail();
  h.cycle();
  const old = h.proxyRequests[0].job;
  const src = resumedSource(h);
  h.render({ src, instantPlay: false, snap: { ...emptySnapshot, status: "loading" } });
  h.fail();
  assert.equal(h.pickers.length, 1);
  old.reject(new Error("fixture old proxy failed"));
  await settle();
  assert.equal(h.pickers.length, 1);
  assert.equal(h.bridge.destroyed, 1);
});

async function settle() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

for (const rejected of [false, true]) {
  test(`old proxy ${rejected ? "failure" : "response"} cannot replace the user's next source`, async () => {
    const h = recoveryHarness();
    h.fail();
    h.cycle();
    assert.equal(h.proxyRequests.length, 1);
    const old = h.proxyRequests[0].job;
    h.next();
    if (rejected) old.reject(new Error("proxy unavailable"));
    else old.resolve({ url: "https://proxy.test/old" });
    await settle();
    assert.equal(h.bridge.loads.length, 1, "only the earlier same-URL retry should have loaded");
    assert.equal(h.bridge.destroyed, 0);
    assert.equal(h.pickers.length, 0, "old errors must not open the old title's picker");
  });
}

test("late proxy response cannot load a replacement bridge", async () => {
  const h = recoveryHarness();
  h.fail();
  h.cycle();
  const replacement = h.makeBridge();
  h.bridgeRef.current = replacement;
  h.proxyRequests[0].job.resolve({ url: "https://proxy.test/old" });
  await settle();
  assert.equal(replacement.loads.length, 0);
});

test("unmount cancels debrid resolution and ignores its late result", async () => {
  const h = recoveryHarness();
  h.render({ src: { ...h.params.src, streamRef: { infoHash: "fixture-hash" } }, debrids: [{}] });
  h.fail();
  const request = h.debridRequests[0];
  assert.ok(request);
  h.unmount();
  assert.equal(request.args[4].aborted, true);
  request.job.resolve({ ok: true, via: "fixture", data: { url: "https://debrid.test/old" } });
  await settle();
  assert.equal(h.bridge.loads.length, 0);
});

test("source changes during debrid header proxy setup cannot load the old stream", async () => {
  const h = recoveryHarness();
  h.render({ src: { ...h.params.src, streamRef: { infoHash: "fixture-hash" } }, debrids: [{}] });
  h.fail();
  h.debridRequests[0].job.resolve({
    ok: true,
    via: "fixture",
    data: { url: "https://debrid.test/old", headers: { "X-Fixture": "test" } },
  });
  await settle();
  assert.equal(h.proxyRequests.length, 1);
  h.next();
  h.proxyRequests[0].job.resolve({ url: "https://proxy.test/old" });
  await settle();
  assert.equal(h.bridge.loads.length, 0);
});

test("late remux response cannot replace a new source with the same URL", async () => {
  const h = recoveryHarness();
  h.fail();
  h.cycle();
  h.proxyRequests[0].job.resolve({ url: "https://proxy.test/a" });
  await settle();
  h.cycle();
  assert.equal(h.proxyRequests.length, 2);
  assert.deepEqual(h.proxyRequests[1].args[2], { transcode: true });
  h.next(h.params.src.url);
  h.proxyRequests[1].job.resolve({ url: "https://proxy.test/remux-old" });
  await settle();
  assert.equal(h.bridge.loads.length, 2);
});

test("late server probe cannot destroy a new player or select old transcoding", async () => {
  const h = recoveryHarness();
  h.render({ src: { ...h.params.src, url: "http://127.0.0.1:11470/a" } });
  h.fail();
  h.cycle();
  assert.equal(h.probes.length, 1);
  h.next();
  h.probes[0].resolve(true);
  await settle();
  assert.equal(h.bridge.destroyed, 0);
  assert.equal(h.render().transcodedUrl, null);
});

test("a same-source reload targets the stream playing now with headers only for src.url", () => {
  for (const active of ["http://127.0.0.1:5000/s/swapped", null]) {
    const h = recoveryHarness();
    const headers = { Referer: "https://media.test/" };
    h.render({ src: { ...h.params.src, headers }, activeUrlRef: { current: active } });
    h.fail();
    const load = h.bridge.loads.at(-1);
    assert.equal(load?.url, active ?? "https://media.test/a.mkv");
    assert.equal(load?.headers, active ? undefined : headers);
  }
});

test("normal proxy recovery still loads the current source", async () => {
  const h = recoveryHarness();
  h.fail();
  h.cycle();
  h.proxyRequests[0].job.resolve({ url: "https://proxy.test/current" });
  await settle();
  assert.equal(h.bridge.loads.at(-1)?.url, "https://proxy.test/current");
});

test("proxy failure still advances automatic playback for the current source", async () => {
  const h = recoveryHarness();
  h.fail();
  h.cycle();
  h.proxyRequests[0].job.reject(new Error("proxy unavailable"));
  await settle();
  assert.equal(h.pickers.length, 1);
  assert.equal(h.pickers[0][0].id, "tt100");
  assert.equal(h.bridge.destroyed, 1);
});

test("playback that recovered while a proxy was pending is not interrupted", async () => {
  const h = recoveryHarness();
  h.fail();
  h.cycle();
  h.clock(30);
  h.render({ snap: { ...emptySnapshot, status: "playing", firstFrameReady: true } });
  h.proxyRequests[0].job.resolve({ url: "https://proxy.test/stale" });
  await settle();
  assert.equal(h.bridge.loads.length, 1);
});

test("normal debrid recovery retains the resolved URL and stream format", async () => {
  const h = recoveryHarness();
  h.render({ src: { ...h.params.src, streamRef: { infoHash: "fixture-hash" } }, debrids: [{}] });
  h.fail();
  h.debridRequests[0].job.resolve({
    ok: true,
    via: "fixture",
    data: { url: "https://debrid.test/current", notWebReady: true },
  });
  await settle();
  assert.deepEqual(h.bridge.loads[0], {
    url: "https://debrid.test/current",
    subtitles: [],
    notWebReady: true,
  });
});

test("a file-scoped debrid retry carries the stored file identity", () => {
  const h = recoveryHarness();
  const fileIdentity = {
    infoHash: "fixture-hash",
    provider: "rd" as const,
    providerFileId: "77",
    torrentPath: "Show/Show.S02E05.1080p.mkv",
    name: "Show.S02E05.1080p.mkv",
    sizeBytes: 4 * 1024 ** 3,
  };
  h.render({
    src: {
      ...h.params.src,
      streamRef: {
        infoHash: "fixture-hash",
        fileIdx: 2,
        resolvedFilename: "Display.Label.mkv",
        selection: {
          mediaKind: "movie" as const,
          scope: "file" as const,
          provenance: "manual" as const,
          file: {
            infoHash: "fixture-hash",
            provider: "tb" as const,
            providerFileId: "11",
            name: "Show.S02E05.720p.mkv",
            sizeBytes: 1024 ** 3,
          },
        },
        fileIdentity,
      },
    },
    debrids: [{}],
  });
  h.fail();
  const request = h.debridRequests[0];
  assert.ok(request);
  const selection = request.args[10] as any;
  assert.equal(selection.scope, "file");
  assert.equal(selection.file.provider, "rd");
  assert.equal(selection.file.providerFileId, "77");
  assert.equal(selection.file.torrentPath, "Show/Show.S02E05.1080p.mkv");
  assert.equal(selection.file.name, "Show.S02E05.1080p.mkv");
  assert.equal(selection.file.sizeBytes, 4 * 1024 ** 3);
  assert.equal(
    request.args[9],
    "Show/Show.S02E05.1080p.mkv",
    "the provider asks for the verified file's torrent path, not the display label",
  );
});

test("a verified retry identity does not inherit the declared hint's path", () => {
  const h = recoveryHarness();
  h.render({
    src: {
      ...h.params.src,
      streamRef: {
        infoHash: "fixture-hash",
        resolvedFilename: "Display.Label.mkv",
        selection: {
          mediaKind: "movie" as const,
          scope: "file" as const,
          provenance: "manual" as const,
          file: {
            infoHash: "fixture-hash",
            provider: "tb" as const,
            providerFileId: "11",
            name: "Declared.Name.mkv",
          },
        },
        fileIdentity: { infoHash: "fixture-hash", sizeBytes: 4 * 1024 ** 3 },
      },
    },
    debrids: [{}],
  });
  h.fail();
  const selection = h.debridRequests[0].args[10] as any;
  assert.ok(selection);
  assert.equal(
    selection.file.name,
    undefined,
    "the declared hint does not fill the verified identity",
  );
  assert.equal(selection.file.torrentPath, undefined);
  assert.equal(selection.file.providerFileId, undefined);
  assert.equal(h.debridRequests[0].args[9], undefined);
});

test("a retry identity for another torrent hash is discarded", () => {
  const h = recoveryHarness();
  h.render({
    src: {
      ...h.params.src,
      streamRef: {
        infoHash: "fixture-hash",
        selection: {
          mediaKind: "movie" as const,
          scope: "file" as const,
          provenance: "manual" as const,
          file: {
            infoHash: "fixture-hash",
            provider: "tb" as const,
            providerFileId: "11",
            name: "Declared.Name.mkv",
          },
        },
        fileIdentity: {
          infoHash: "other-hash",
          provider: "rd" as const,
          providerFileId: "77",
          torrentPath: "Other/File.mkv",
        },
      },
    },
    debrids: [{}],
  });
  h.fail();
  const selection = h.debridRequests[0].args[10] as any;
  assert.ok(selection);
  assert.equal(selection.file.provider, "tb");
  assert.equal(selection.file.providerFileId, "11");
  assert.equal(selection.file.name, "Declared.Name.mkv");
  assert.equal(selection.file.torrentPath, undefined);
});

test("an exact-file failover failure surfaces instead of reopening a picker", async () => {
  const h = recoveryHarness();
  h.render({
    src: {
      ...h.params.src,
      streamRef: {
        infoHash: "fixture-hash",
        selection: {
          mediaKind: "movie" as const,
          scope: "file" as const,
          provenance: "manual" as const,
          file: { infoHash: "fixture-hash", name: "Movie.Part2.mkv" },
        },
      },
    },
    debrids: [{}],
  });
  h.fail();
  h.debridRequests[0].job.resolve({ ok: false, code: "exact-file-unavailable", tried: [] });
  await settle();
  assert.equal(h.pickers.length, 0);
  assert.equal(h.render().sourceError?.exhausted, true);
});

test("an exact-file startup timeout surfaces without opening a picker", () => {
  const h = recoveryHarness();
  h.render({
    src: {
      ...h.params.src,
      streamRef: {
        infoHash: "fixture-hash",
        selection: {
          mediaKind: "movie" as const,
          scope: "file" as const,
          provenance: "manual" as const,
          file: { infoHash: "fixture-hash", name: "Movie.mkv" },
        },
      },
    },
    debrids: [],
    snap: { ...emptySnapshot, status: "loading" },
  });
  h.runTimeout(20000);
  assert.equal(h.pickers.length, 0);
  const result = h.render();
  assert.equal(result.sourceError?.host, "media.test");
  assert.equal(result.sourceError?.exhausted, true);
});

test("a restored source merges its file identity into the fallback selection", () => {
  const h = recoveryHarness();
  const fileIdentity = {
    infoHash: "fixture-hash",
    provider: "tb" as const,
    providerFileId: "12",
    torrentPath: "Show/Show.S02E05.mkv",
    name: "Show.S02E05.mkv",
    sizeBytes: 1024 ** 3,
  };
  h.render({
    src: {
      ...h.params.src,
      streamRef: { infoHash: "fixture-hash", resolvedFilename: "Display.Label.mkv", fileIdentity },
    },
    debrids: [{}],
  });
  h.fail();
  const selection = h.debridRequests[0].args[10] as any;
  assert.ok(selection);
  assert.equal(selection.file.provider, "tb");
  assert.equal(selection.file.providerFileId, "12");
  assert.equal(selection.file.name, "Show.S02E05.mkv");
});

test("a rejected debrid request falls back only while its source is current", async () => {
  for (const leave of [false, true]) {
    const h = recoveryHarness();
    h.render({ src: { ...h.params.src, streamRef: { infoHash: "fixture-hash" } }, debrids: [{}] });
    h.fail();
    if (leave) h.unmount();
    h.debridRequests[0].job.reject(new Error("debrid unavailable"));
    await settle();
    assert.equal(h.pickers.length, leave ? 0 : 1);
    assert.equal(h.bridge.destroyed, leave ? 0 : 1);
  }
});

test("server transcoding activates for the current failed source and keeps its bridge", async () => {
  const h = recoveryHarness();
  h.render({ src: { ...h.params.src, url: "http://127.0.0.1:11470/a" } });
  h.fail();
  h.cycle();
  h.probes[0].resolve(true);
  await settle();
  // usePlayerBridge rebuilds only when its engine key changes, so the transcoded URL needs this bridge.
  assert.equal(h.bridge.destroyed, 0);
  assert.equal(h.bridgeRef.current, h.bridge);
  assert.equal(h.render().transcodedUrl, "transcode:http://127.0.0.1:11470/a");
});

test("manual source recovery failure does not silently choose another title or stream", async () => {
  const h = recoveryHarness();
  h.render({ instantPlay: false });
  h.fail();
  h.cycle();
  h.proxyRequests[0].job.reject(new Error("proxy unavailable"));
  await settle();
  assert.equal(h.pickers.length, 0);
  assert.equal(h.bridge.destroyed, 0);
  assert.equal(h.render().sourceError?.host, "media.test");
});

const noDecoder = {
  ...emptySnapshot,
  status: "error" as const,
  errorCode: "decode" as const,
  errorMessage: "ERROR_CODE_DECODING_FAILED: Decoder failed: c2.android.hevc.decoder",
};

test("a picked file this device cannot decode gives way to one it can, at once", () => {
  const h = recoveryHarness();
  h.render({ instantPlay: false });
  h.render({ snap: noDecoder });
  assert.equal(h.bridge.loads.length, 0, "the same file is not loaded again");
  assert.equal(h.proxyRequests.length, 0);
  assert.deepEqual(h.pickers[0][2], { autoPlay: true, attempt: 0, resume: false });
});

test("a resumed movie without a picture is swapped, though its clock is far from zero", () => {
  const h = recoveryHarness();
  h.render({ instantPlay: false, snap: { ...emptySnapshot, status: "loading", positionSec: 900 } });
  h.render({ snap: { ...noDecoder, positionSec: 900 } });
  assert.equal(h.pickers[0][2].autoPlay, true);
});

test("an automatic pick this device cannot decode moves to the next, and gives up in the end", () => {
  const h = recoveryHarness();
  h.render({ snap: noDecoder });
  assert.equal(h.pickers[0][2].attempt, 1);
  const last = recoveryHarness();
  last.render({ src: { ...last.params.src, attempt: 4 } });
  last.render({ snap: noDecoder });
  assert.equal(last.pickers.length, 0);
  assert.equal(last.render().sourceError?.exhausted, true);
});

test("a file that has been playing is not swapped for another", () => {
  const h = recoveryHarness();
  const playing = { ...emptySnapshot, status: "playing" as const, positionSec: 10 };
  h.render({ instantPlay: false, snap: { ...playing, firstFrameReady: true } });
  h.render({ snap: noDecoder });
  assert.equal(h.pickers.length, 0);
});

test("a source error names the provider the viewer picked, not the play URL", async () => {
  const h = recoveryHarness();
  h.render({
    instantPlay: false,
    src: {
      ...h.params.src,
      // The player may be handed a relay URL; the viewer picked the provider URL.
      url: "https://relay.test/s/fixture",
      historyUrl: "https://nzbdav.test/content/episode.mkv",
    },
  });
  h.fail();
  h.cycle();
  h.proxyRequests[0].job.reject(new Error("relay unavailable"));
  await settle();
  assert.equal(h.render().sourceError?.host, "nzbdav.test");
});

test("showing an ordinary manual source error does not restart its recovery effect", async () => {
  const h = recoveryHarness();
  h.render({ instantPlay: false });
  h.fail();
  h.cycle();
  h.proxyRequests[0].job.reject(new Error("fixture proxy unavailable"));
  await settle();
  assert.ok(h.render().sourceError);
  assert.equal(h.proxyRequests.length, 1, "a visible error does not start another remux request");
  assert.equal(h.pickers.length, 0);
});

test("a failure after playback started is not retried at once, and never swapped", () => {
  const h = recoveryHarness();
  h.render({ snap: { ...emptySnapshot, status: "playing", positionSec: 10 } });
  h.fail();
  assert.equal(h.bridge.loads.length, 0, "no same-URL reload");
  assert.equal(h.proxyRequests.length, 0, "no proxy retry");
  assert.equal(h.pickers.length, 0, "no source switch");
});

test("a video that broke off opens again at its place, a few times, waiting longer each time", () => {
  const h = recoveryHarness();
  const playing = { ...emptySnapshot, status: "playing" as const, positionSec: 640 };
  h.clock(640);
  h.render({ snap: playing });
  h.turn();
  for (const [n, wait] of [2_000, 6_000, 15_000, 30_000].entries()) {
    // The failed file takes the clock with it.
    h.clock(0);
    h.fail();
    h.turn();
    assert.equal(h.bridge.loads.length, n, "not before the wait is over");
    h.runTimeout(wait);
    assert.equal(h.bridge.loads.length, n + 1);
    assert.equal(h.bridge.loads[n].startAtSec, 640);
    assert.equal(h.bridge.loads[n].url, "https://media.test/a.mkv");
    h.render({ snap: { ...emptySnapshot, status: "loading" } });
  }
  h.fail();
  h.runTimeouts(0);
  assert.equal(h.bridge.loads.length, 4, "then it stays with the error");
  assert.equal(h.pickers.length, 0);
  assert.equal(h.proxyRequests.length, 0);
});

test("a video that was paused when it broke off stays paused, and one that recovered is left alone", () => {
  const h = recoveryHarness();
  h.clock(90);
  h.render({ snap: { ...emptySnapshot, status: "paused", positionSec: 90 } });
  h.turn();
  h.fail();
  h.runTimeout(2_000);
  assert.equal(h.bridge.loads[0].startPaused, true);
  h.render({ snap: { ...emptySnapshot, status: "loading" } });
  h.fail();
  h.render({ snap: { ...emptySnapshot, status: "playing", positionSec: 90 } });
  h.runTimeout(6_000);
  assert.equal(h.bridge.loads.length, 1);
});

test("a torrent that broke off is opened at its place, not swapped for another", () => {
  const h = recoveryHarness();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    h.clock(640);
    h.render({ isP2pEngine: true, snap: { ...emptySnapshot, status: "playing" } });
    h.turn();
    now += 60_000;
    h.clock(0);
    h.fail();
    h.render({ engineFailure: true });
    h.turn();
    assert.equal(h.pickers.length, 0, "not while it waits");
    h.runTimeout(2_000);
    h.render({ snap: { ...emptySnapshot, status: "loading" } });
    h.turn();
    assert.equal(h.pickers.length, 0, "nor while it loads");
    assert.equal(h.bridge.loads.length, 1);
    assert.equal(h.bridge.loads[0].startAtSec, 640);
  } finally {
    Date.now = realNow;
  }
});

test("a live stream from an add-on is opened again as one, not at an old time", () => {
  for (const live of [
    { isLive: true, meta: { id: "sport:1", type: "movie" } },
    { meta: { id: "addon:news", type: "tv" } },
  ]) {
    const h = recoveryHarness();
    h.render({ src: { ...h.params.src, ...live } });
    h.clock(640);
    h.render({ snap: { ...emptySnapshot, status: "playing", durationSec: 640 } });
    h.turn();
    h.fail();
    h.runTimeout(2_000);
    assert.equal(h.bridge.loads.length, 1);
    assert.equal(h.bridge.loads[0].isLive, true);
    assert.equal(h.bridge.loads[0].startAtSec, undefined);
  }
});

test("a jump whose loading fails is tried again where it went", () => {
  const h = recoveryHarness();
  h.clock(600);
  h.render({ snap: { ...emptySnapshot, status: "playing" } });
  h.turn();
  h.clock(3000);
  h.render({ snap: { ...emptySnapshot, status: "playing", buffering: true } });
  h.turn();
  h.clock(0);
  h.fail();
  h.runTimeout(2_000);
  assert.equal(h.bridge.loads[0].startAtSec, 3000);
});

test("a jump made while the video stands still after an error is where it opens again", () => {
  const h = recoveryHarness();
  h.clock(600);
  h.render({ snap: { ...emptySnapshot, status: "playing" } });
  h.turn();
  h.fail();
  h.clock(1200);
  h.runTimeout(2_000);
  assert.equal(h.bridge.loads[0].startAtSec, 1200);
  h.render({ snap: { ...emptySnapshot, status: "loading" } });
  h.clock(0);
  h.fail();
  h.runTimeout(6_000);
  assert.equal(h.bridge.loads[1].startAtSec, 1200, "and stays so when that fails too");
});

test("a dead debrid link is left to the one that asks for a new one", () => {
  const h = recoveryHarness();
  h.clock(90);
  h.render({ onLinkDied: () => true, snap: { ...emptySnapshot, status: "playing" } });
  h.turn();
  h.fail();
  h.runTimeouts(0);
  assert.equal(h.bridge.loads.length, 0);
});

test("a live channel that played steadily again gets all its reconnects back", () => {
  const h = recoveryHarness();
  h.render({ src: { ...h.params.src, meta: { id: "iptv:one", type: "tv" } } });
  const playing = { ...emptySnapshot, status: "playing" as const };
  h.clock(90);
  h.render({ snap: playing });
  const drop = () => {
    h.fail();
    h.runTimeout(4_000);
    h.render({ snap: { ...emptySnapshot, status: "loading" } });
  };
  drop();
  drop();
  drop();
  assert.equal(h.bridge.loads.length, 2, "two tries for one trouble");
  h.render({ snap: playing });
  h.runTimeout(30_000);
  drop();
  assert.equal(h.bridge.loads.length, 3);
});

test("a channel that won't open on a TV gets its last try through the relay, and keeps it", async () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const open = async (onTv: boolean, url: string) => {
    const h = recoveryHarness({ onTv });
    h.render({
      src: { ...h.params.src, url, headers: { a: "b" }, meta: { id: "iptv:one", type: "tv" } },
    });
    h.fail();
    h.runTimeout(1_500);
    for (const one of h.proxyRequests) one.job.resolve({ url: "http://127.0.0.1:1/relay" });
    await settle();
    return h;
  };
  noteListed("https://tv.test/a.m3u8");
  const tv = await open(true, "https://tv.test/a.m3u8");
  assert.ok(isListed("http://127.0.0.1:1/relay"), "it is still a channel from the list (BUG 542)");
  assert.deepEqual(tv.proxyRequests[0].args, ["https://tv.test/a.m3u8", { a: "b" }]);
  assert.equal(tv.bridge.loads[0].url, "http://127.0.0.1:1/relay");
  assert.equal(tv.bridge.loads[0].isLive, true);

  const plain = await open(true, "http://tv.test/a.m3u8");
  assert.equal(plain.bridge.loads[0].url, "http://tv.test/a.m3u8", "the player relays http itself");
  const desktop = await open(false, "https://tv.test/a.m3u8");
  assert.equal(desktop.bridge.loads[0].url, "https://tv.test/a.m3u8");
  assert.equal(desktop.proxyRequests.length, 0);
});

test("a relay that can't be had still leaves the channel its second try", async () => {
  const h = recoveryHarness({ onTv: true });
  h.render({ src: { ...h.params.src, meta: { id: "iptv:one", type: "tv" } } });
  h.fail();
  h.runTimeout(1_500);
  h.proxyRequests[0].job.reject(new Error("no relay"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.bridge.loads[0].url, "https://media.test/a.mkv");
});

test("slow first frames before playback starts are not reported as a dead source", () => {
  const h = recoveryHarness();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    const playing = {
      ...emptySnapshot,
      status: "playing",
      firstFrameReady: false,
      videoWidth: 0,
      videoHeight: 0,
    };
    h.render({ instantPlay: false, snap: playing });
    now += 20_000;
    // Re-run the black-screen watch without changing what the player is doing.
    h.render({ src: { ...h.params.src, subtitles: [] }, snap: { ...playing } });
    assert.equal(h.render().sourceError, null);
  } finally {
    Date.now = realNow;
  }
});

test("a source error raised during playback clears when the stream is running", () => {
  const h = recoveryHarness();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    h.clock(30);
    const playing = {
      ...emptySnapshot,
      status: "playing",
      firstFrameReady: true,
      videoWidth: 0,
      videoHeight: 0,
    };
    h.render({ instantPlay: false, snap: playing });
    now += 20_000;
    h.render({ src: { ...h.params.src, subtitles: [] }, snap: { ...playing } });
    assert.equal(h.render().sourceError?.status, 0);
    assert.equal(h.render().sourceError, null);
  } finally {
    Date.now = realNow;
  }
});

test("a torrent that hangs after it was opened again moves on in the end", () => {
  const h = recoveryHarness();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    h.clock(640);
    h.render({ isP2pEngine: true, snap: { ...emptySnapshot, status: "playing" } });
    h.turn();
    now += 600_000;
    h.clock(0);
    h.fail();
    h.runTimeout(2_000);
    // The swarm is gone: no picture, no error either.
    h.render({ engineFailure: true, snap: { ...emptySnapshot, status: "loading" } });
    now += 60_000;
    h.turn();
    assert.equal(h.pickers.length, 0, "it gets its time first");
    now += 20_000;
    h.turn();
    assert.equal(h.pickers.length, 1);
  } finally {
    Date.now = realNow;
  }
});

test("a film that fails before it began keeps its saved place in every new try", async () => {
  const h = recoveryHarness();
  h.render({ startAtRef: { current: 2400 } });
  h.fail();
  h.cycle();
  h.proxyRequests[0]?.job.resolve({ url: "https://proxy.test/a" });
  await settle();
  assert.ok(h.bridge.loads.length >= 2, `${h.bridge.loads.length} tries`);
  for (const load of h.bridge.loads) assert.equal(load.startAtSec, 2400, load.url);
});

test("a film without a saved place starts at its beginning again", () => {
  const h = recoveryHarness();
  h.render({ startAtRef: { current: undefined } });
  h.fail();
  assert.equal("startAtSec" in h.bridge.loads[0], false);
});

test("a relay a second try plays through is held until another one or the end", async () => {
  const h = recoveryHarness();
  h.fail();
  h.cycle();
  h.proxyRequests[0].job.resolve({ url: "https://proxy.test/a", sessionId: "relay" });
  await settle();
  assert.deepEqual([...h.held], ["relay"]);
  h.cycle();
  h.proxyRequests[1].job.resolve({ url: "https://proxy.test/b", sessionId: "remux" });
  await settle();
  assert.deepEqual([...h.held], ["remux"]);
  h.next();
  assert.deepEqual([...h.held], []);

  const debrid = recoveryHarness();
  const src = { ...debrid.params.src, streamRef: { infoHash: "fixture-hash" } };
  debrid.render({ src, debrids: [{}] });
  debrid.fail();
  const data = { url: "https://debrid.test/a", headers: { a: "b" } };
  debrid.debridRequests[0].job.resolve({ ok: true, via: "fixture", data });
  await settle();
  debrid.proxyRequests[0].job.resolve({ url: "https://proxy.test/c", sessionId: "debrid" });
  await settle();
  assert.deepEqual([...debrid.held], ["debrid"]);
  debrid.unmount();
  assert.deepEqual([...debrid.held], []);

  const tv = recoveryHarness({ onTv: true });
  tv.render({ src: { ...tv.params.src, meta: { id: "iptv:one", type: "tv" } } });
  tv.fail();
  tv.runTimeout(1_500);
  tv.proxyRequests[0].job.resolve({ url: "http://127.0.0.1:1/relay", sessionId: "channel" });
  await settle();
  assert.deepEqual([...tv.held], ["channel"]);
});

test("a picked video that leads into the home waits for an answer and is not called slow (BUG 542)", () => {
  const h = recoveryHarness();
  h.render({ instantPlay: false });
  const { homeQuestion } = h.leadsHome();
  assert.equal(homeQuestion.address, "192.168.1.5:8080");
  assert.equal(homeQuestion.leftSec, null);
  h.runTimeouts(70000);
  assert.equal(h.render().sourceError, null);
  homeQuestion.onYes();
  assert.deepEqual(h.allowed, [{ address: "192.168.1.5:8080", on: true }]);
  assert.deepEqual(h.answers, [true]);
  assert.equal(h.render().homeQuestion, null);
  assert.ok(
    h.pendingTimeouts().some((one) => one.delay > 70000),
    "the time for starting begins again",
  );
});

test("a no ends with the plain error and changes nothing else (BUG 542)", () => {
  for (const instantPlay of [false, true]) {
    const h = recoveryHarness();
    h.render({ instantPlay });
    h.leadsHome().homeQuestion.onNo();
    assert.deepEqual(h.render().sourceError, { status: 0, host: "192.168.1.5:8080", home: true });
    assert.deepEqual(h.allowed, []);
    assert.deepEqual(h.answers, [false]);
    assert.equal(h.pickers.length, 0);
  }
});

test("a video that started by itself goes on to the next source without an answer (BUG 542)", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const h = recoveryHarness();
  assert.equal(h.leadsHome().homeQuestion.leftSec, 20);
  t.mock.timers.setTime(1_019_000);
  h.turn();
  assert.equal(h.render().homeQuestion.leftSec, 1);
  assert.equal(h.pickers.length, 0);
  t.mock.timers.setTime(1_020_100);
  h.turn();
  assert.deepEqual(h.answers, [false]);
  assert.deepEqual(h.allowed, []);
  assert.equal(h.pickers.length, 1);
  assert.equal(h.pickers[0][2].autoPlay, true);
});

test("a child is not asked: a picked video ends plainly, an automatic one goes on (BUG 542)", () => {
  const picked = recoveryHarness();
  picked.render({ instantPlay: false, isKid: true });
  assert.equal(picked.leadsHome().homeQuestion, null);
  assert.equal(picked.render().sourceError.home, true);
  assert.deepEqual(picked.answers, [false]);

  const automatic = recoveryHarness();
  automatic.render({ isKid: true });
  assert.equal(automatic.leadsHome().homeQuestion, null);
  assert.equal(automatic.pickers.length, 1);
  assert.deepEqual(automatic.allowed, []);
});

const OTHER = "https://media.test/other.mkv";
const PLAYING = { ...emptySnapshot, status: "playing" as const, durationSec: 5400 };

test("a film that plays goes on when another source leads into the home (BUG 542)", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const ends: Array<(h: ReturnType<typeof recoveryHarness>) => void> = [
    (h) => {
      // Nobody answers, and no other source is promised meanwhile.
      assert.equal(h.leadsHome(undefined, OTHER).homeQuestion.leftSec, null);
      t.mock.timers.setTime(1_021_000);
      h.turn();
    },
    (h) => h.leadsHome(undefined, OTHER).homeQuestion.onNo(),
    (h) => {
      h.render({ isKid: true });
      assert.equal(h.leadsHome(undefined, OTHER).homeQuestion, null);
    },
  ];
  for (const end of ends) {
    t.mock.timers.setTime(1_000_000);
    const h = recoveryHarness();
    h.clock(600);
    h.render({ snap: PLAYING });
    end(h);
    assert.deepEqual(h.answers, [false]);
    assert.equal(h.render().sourceError, null);
    assert.equal(h.bridge.destroyed, 0);
    assert.equal(h.pickers.length, 0);
  }
});

test("another source is only promised when one follows (BUG 542)", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  for (const [src, params] of [
    [{ streamRef: { selection: { scope: "file" } } }, {}],
    [{ attempt: 4 }, {}],
    [{ ownServer: { serverId: "a" } }, {}],
    [{}, { instantPlay: false, docked: true }],
  ]) {
    t.mock.timers.setTime(1_000_000);
    const h = recoveryHarness();
    h.render({ src: { ...h.params.src, ...src }, ...params });
    assert.equal(h.leadsHome().homeQuestion.leftSec, null);
    t.mock.timers.setTime(1_021_000);
    h.turn();
    assert.deepEqual(h.render().sourceError, { status: 0, host: "192.168.1.5:8080", home: true });
    assert.equal(h.pickers.length, 0);
  }
});
