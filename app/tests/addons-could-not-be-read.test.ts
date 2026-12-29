// BUG 476: without a connection the picker said that no source is set up, and that until a restart.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

const target = new EventTarget();
if (!("window" in globalThis)) Object.assign(globalThis, { window: globalThis });
Object.assign(globalThis, {
  location: { hostname: "app.test" },
  addEventListener: target.addEventListener.bind(target),
  removeEventListener: target.removeEventListener.bind(target),
  dispatchEvent: target.dispatchEvent.bind(target),
});

let online = false;
let kept: unknown[] = [];
globalThis.fetch = (async () => {
  if (!online) throw new TypeError("Failed to fetch");
  return Response.json({ result: { addons: kept } });
}) as typeof fetch;

const real = await import("../src/lib/addons.ts");
const addon = {
  transportUrl: "https://addon.invalid/manifest.json",
  manifest: { id: "a", name: "A", version: "1.0.0", resources: ["stream"], types: ["movie"] },
};
const none = async () => [];
const page = () =>
  hookHarness(
    "src/views/play-picker/use-addons.ts",
    "useAddons",
    {
      "@/lib/addon-store": {
        fetchInstalledAddons: none,
        fetchManifestAt: async () => null,
        filterEnabled: (list: unknown[]) => list,
      },
      "@/lib/addons": real,
      "@/lib/auth": { resolveEffectiveStremioAuthKey: (key: string) => key },
      "@/lib/nuvio/nuvio-client": {
        isNuvioSignedIn: () => false,
        isNuvioProviderActive: () => false,
      },
      "@/lib/nuvio/nuvio-sync": {
        fetchNuvioAddons: none,
        couldNotReadNuvioAddons: () => false,
      },
      "@/lib/nuvio/nuvio-addon-registry": {
        recordStremioAddons() {},
        recordNuvioAddons() {},
      },
      "@/lib/addons-store/reorder": {
        applyOrderToItems: (items: unknown[]) => items,
        loadDisplayOrder: () => [],
      },
      "@/lib/addons-store/whole-order": { subscribeWholeOrder: () => () => {} },
      "@/lib/streams/plugins/in-order": { streamsInOrder: (list: unknown[]) => list },
      "@/lib/streams/plugins": {
        loadStreamPlugins: async () => {},
        pluginAddons: () => [],
        pluginListKey: () => "",
        setStreamPluginConfig() {},
        subscribeStreamPluginList: () => () => {},
      },
    },
    { console: { info() {} } },
  );
const settled = async () => {
  for (let i = 0; i < 5; i++) {
    await flushPromises();
    await new Promise((done) => setTimeout(done, 5));
  }
};
const open = (key: string) => {
  const harness = page();
  return () => harness.render(key, {});
};

test("a list that could not be read is not an empty one, and is read again", async () => {
  kept = [addon];
  const look = open("one");
  look();
  await settled();
  assert.deepEqual(look().addons, []);
  assert.equal(look().unread, true);

  // "Try again" shows that Pier is looking, not the same page.
  look().readAgain();
  assert.equal(look().addons, null);
  await settled();
  assert.equal(look().unread, true);

  online = true;
  window.dispatchEvent(new Event("online"));
  look();
  await settled();
  assert.equal(look().unread, false);
  assert.equal(look().addons.length, 1);
});

test("an account that really has no add-ons is still told to set one up", async () => {
  kept = [];
  const look = open("two");
  look();
  await settled();
  assert.deepEqual(look().addons, []);
  assert.equal(look().unread, false);
});

test("the same goes for the list at Nuvio", async () => {
  const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
  const nuvio = await import("../src/lib/nuvio/nuvio-sync.ts");
  const before = globalThis.fetch;
  const answers: [string, () => Response, boolean][] = [
    [
      "no connection",
      () => {
        throw new TypeError("Failed to fetch");
      },
      true,
    ],
    ["a fault there", () => new Response("", { status: 500 }), true],
    ["a page instead of a list", () => new Response("<html>"), true],
    ["no add-ons", () => Response.json([]), false],
  ];
  try {
    for (const [what, answer, unread] of answers) {
      localStorage.clear();
      saveNuvioState({
        session: { access_token: "made-up", user: { id: "one" } } as never,
        profiles: [],
        activeProfileIndex: 1,
        lastSyncedAt: null,
      });
      globalThis.fetch = (async () => answer()) as typeof fetch;
      assert.deepEqual(await nuvio.fetchNuvioAddons(), [], what);
      assert.equal(nuvio.couldNotReadNuvioAddons(), unread, what);
    }
  } finally {
    globalThis.fetch = before;
  }
});
