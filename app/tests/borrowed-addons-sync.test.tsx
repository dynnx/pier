// Sam uses Alex's Stremio on this device, and has other devices. Alex's add-ons are what Sam uses
// here, and only Sam's own go to Sam's other devices (BUG 776).
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { SyncItems } from "../src/lib/tv-link/sync.ts";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look, merge } = await import("../src/lib/tv-link/sync.ts");
const { addonKey } = await import("../src/lib/tv-link/vault-lines.ts");
const { loadSecrets } = await import("../src/lib/secret-store.ts");
const {
  installAddon,
  installFromUrl,
  loadDisabledAddons,
  loadInstalled,
  setAddonEnabled,
  uninstallAddon,
} = await import("../src/lib/addon-store.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");

const url = (name: string) => `https://${name}.example.com/manifest.json`;
const manifest = (id: string) => ({
  id,
  name: id,
  version: "1",
  resources: [],
  types: [],
  catalogs: [],
});
globalThis.fetch = window.fetch = (async (asked: unknown) => {
  const name = /^https:\/\/(\w+)\.example\.com\/manifest\.json$/.exec(String(asked))?.[1];
  return name ? Response.json(manifest(name)) : Response.json({}, { status: 404 });
}) as typeof fetch;
await loadSecrets();

let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}
const name = (address: string) => address.split("//")[1].split(".")[0];
const keyOf = (id: string) => `harbor.installed-addons.${id}`;
const listOf = (id: string) =>
  (JSON.parse(localStorage.getItem(keyOf(id)) ?? "[]") as Array<{ transportUrl: string }>).map(
    (one) => name(one.transportUrl),
  );
const here = () => loadInstalled().map((one) => name(one.transportUrl));
const box = () => sync!.cloud.sealed.book().items;
/** The add-ons in the open person's box, in their order. */
const told = () =>
  Object.values(box())
    .flatMap(({ v }) => (v && (v as { url?: string }).url ? [v as { url: string; n: number }] : []))
    .sort((a, b) => a.n - b.n)
    .map((one) => name(one.url));
const seen = async () => {
  await wait(3);
  await act(async () => {
    const { book, lines, save } = sync!.cloud.sealed;
    const held = book();
    look(held, lines, Date.now());
    save(held);
  });
  await wait(3);
};
/** This is in Sam's box now, from another device. */
const arrives = async (items: SyncItems) => {
  await seen();
  await act(async () => {
    const { book, lines, save } = sync!.cloud.sealed;
    merge(book(), lines, items, Date.now(), save);
    save(book());
  });
  await wait(30);
  await seen();
};
const inBox = (...names: string[]): SyncItems =>
  Object.fromEntries(
    names.map((one, n) => [addonKey(url(one)), { at: Date.now(), v: { url: url(one), n } }]),
  );
const share = async (withWhom: string | null) => {
  await act(async () => now.updateProfile("sam", { shareStremioWith: withWhom }));
  await seen();
};

async function start(shares: boolean) {
  twoPeople("Pier");
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  Object.assign(state.profiles[1], { kid: null, shareStremioWith: shares ? "alex" : null });
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await act(async () => {
    await installFromUrl(url("one"));
    await installFromUrl(url("two"));
  });
  await wait(1600);
  await open("Sam");
  await wait(20);
  return close;
}

test("Alex's add-ons are used here and not told as Sam's", async () => {
  const close = await start(true);
  try {
    assert.ok(sync!.cloud.sealed.ready());
    await seen();
    assert.deepEqual([here(), told()], [["one", "two"], []]);
    await arrives(inBox("phone"));
    assert.deepEqual([here(), told()], [["one", "two"], ["phone"]]);
    await open("Alex");
    await seen();
    assert.deepEqual(told(), ["one", "two"], "Alex's own box has them");
  } finally {
    await close();
  }
});

for (const [how, install] of Object.entries({
  installFromUrl: () => installFromUrl(url("mine")),
  installAddon: () => installAddon("mine", url("mine")),
}))
  test(`${how}: what Sam puts on here is on both lists and is told`, async () => {
    const close = await start(true);
    try {
      await arrives(inBox("phone", "pad"));
      await act(async () => void (await install()));
      await seen();
      assert.deepEqual(told(), ["phone", "pad", "mine"], "after the ones Sam has");
      assert.deepEqual([listOf("alex"), listOf("sam")], [["one", "two", "mine"], ["mine"]]);
      await seen();
      assert.deepEqual(told(), ["phone", "pad", "mine"]);
      // Taken off elsewhere it isn't told again, until Sam puts it on once more.
      await wait(5);
      await arrives({ [addonKey(url("mine"))]: { at: Date.now(), v: null, h: 1 } });
      assert.deepEqual(told(), ["phone", "pad"]);
      await wait(5);
      await act(async () => void (await install()));
      await seen();
      assert.deepEqual(told(), ["phone", "pad", "mine"]);
    } finally {
      await close();
    }
  });

test("what Alex puts on, takes off or puts in another order changes nothing in Sam's box", async () => {
  const close = await start(true);
  try {
    // From before the repair: Alex's are in Sam's box. They stay.
    await arrives(inBox("two", "phone", "one"));
    const before = structuredClone(box());
    await open("Alex");
    await act(async () => {
      const { uninstallAddon, setAddonEnabled } = await import("../src/lib/addon-store.ts");
      await uninstallAddon("one", url("one"));
      setAddonEnabled(url("two"), false);
      await installFromUrl(url("three"));
    });
    await seen();
    await open("Sam");
    await seen();
    assert.deepEqual(here(), ["two", "three"]);
    assert.deepEqual(box(), before);
  } finally {
    await close();
  }
});

for (const own of ["[{", '{"a":1}', "[]", null])
  test(`an own list that is ${own ?? "missing"} takes nothing off and is not written over`, async () => {
    const close = await start(true);
    try {
      await arrives(inBox("phone"));
      if (own === null) localStorage.removeItem(keyOf("sam"));
      else localStorage.setItem(keyOf("sam"), own);
      await seen();
      assert.deepEqual(told(), ["phone"]);
      await act(async () => void (await installFromUrl(url("mine"))));
      await seen();
      const readable = own === null || own === "[]";
      assert.deepEqual(told(), readable ? ["phone", "mine"] : ["phone"]);
      if (!readable) assert.equal(localStorage.getItem(keyOf("sam")), own);
    } finally {
      await close();
    }
  });

test("before, during and after the sharing Sam loses none", async () => {
  const close = await start(false);
  try {
    await act(async () => void (await installFromUrl(url("mine"))));
    await seen();
    assert.deepEqual(told(), ["mine"]);
    await share("alex");
    assert.deepEqual([here(), told()], [["one", "two"], ["mine"]]);
    await arrives(inBox("mine", "phone"));
    assert.deepEqual(told(), ["mine", "phone"]);
    await share(null);
    await arrives(inBox("mine", "phone"));
    await wait(50);
    await seen();
    assert.deepEqual(
      [here(), told()],
      [
        ["mine", "phone"],
        ["mine", "phone"],
      ],
    );
    assert.deepEqual(listOf("alex"), ["one", "two"]);
  } finally {
    await close();
  }
});

for (const looked of [true, false])
  test(`what Sam takes off here leaves both lists and is told${looked ? "" : ", also later"}`, async () => {
    const close = await start(true);
    try {
      await arrives(inBox("phone"));
      await act(async () => void (await installFromUrl(url("mine"))));
      await seen();
      assert.deepEqual(told(), ["phone", "mine"]);
      const onPhone = structuredClone(box());
      await wait(5);
      await act(async () => uninstallAddon("mine", url("mine")));
      assert.deepEqual([listOf("alex"), listOf("sam")], [["one", "two"], []]);
      if (looked) {
        await seen();
        assert.deepEqual(told(), ["phone"]);
        assert.equal(box()[addonKey(url("mine"))].v, null);
      }
      // One of Alex's is Alex's: that says nothing about Sam's other devices.
      await act(async () => uninstallAddon("one", url("one")));
      await share(null);
      // The phone hasn't heard of it, and says what it has.
      await arrives(onPhone);
      await seen();
      assert.deepEqual([here(), told()], [["phone"], ["phone"]]);
      assert.equal(box()[addonKey(url("mine"))].v, null);
      assert.equal(box()[addonKey(url("one"))], undefined);
      await share("alex");
      await wait(5);
      await act(async () => void (await installFromUrl(url("mine"))));
      await seen();
      assert.deepEqual(told(), ["phone", "mine"], "put on once more");
    } finally {
      await close();
    }
  });

test("taken off and put on again before anyone was told, it stays", async () => {
  const close = await start(true);
  try {
    await act(async () => void (await installFromUrl(url("mine"))));
    await seen();
    await wait(5);
    await act(async () => uninstallAddon("mine", url("mine")));
    await wait(5);
    await act(async () => void (await installFromUrl(url("mine"))));
    await seen();
    await seen();
    assert.deepEqual([told(), listOf("sam")], [["mine"], ["mine"]]);
  } finally {
    await close();
  }
});

test("what Sam's phone takes off or turns off leaves Sam's own list, and Alex's as it is", async () => {
  const close = await start(false);
  try {
    await act(async () => {
      for (const one of ["mine", "other", "one"]) await installFromUrl(url(one));
    });
    await seen();
    await share("alex");
    await wait(5);
    const at = Date.now();
    await arrives({
      [addonKey(url("mine"))]: { at, v: null, h: 1 },
      [addonKey(url("one"))]: { at, v: null, h: 1 },
      [addonKey(url("other"))]: { at, v: { url: url("other"), n: 1, off: true } },
    });
    assert.deepEqual([listOf("sam"), listOf("alex")], [["other"], ["one", "two"]]);
    assert.deepEqual([here(), told()], [["one", "two"], ["other"]]);
    assert.deepEqual(
      [[...loadDisabledAddons("sam")], [...loadDisabledAddons("alex")]],
      [[url("other")], []],
    );
    await share(null);
    await seen();
    assert.deepEqual([here(), told()], [["other"], ["other"]]);
    assert.ok(loadDisabledAddons().has(url("other")));
  } finally {
    await close();
  }
});

for (const own of ["[{", '{"a":1}'])
  test(`an own list that is ${own} stays as it is when something is taken off`, async () => {
    const close = await start(true);
    try {
      await arrives(inBox("phone", "one"));
      localStorage.setItem(keyOf("sam"), own);
      await wait(5);
      await act(async () => uninstallAddon("one", url("one")));
      await seen();
      assert.deepEqual([localStorage.getItem(keyOf("sam")), told()], [own, ["phone", "one"]]);
    } finally {
      await close();
    }
  });

test("one of Sam's own that Sam turns off or on here is so on both lists and is told", async () => {
  const close = await start(true);
  const isOff = () => (box()[addonKey(url("mine"))].v as { off?: boolean }).off === true;
  try {
    await arrives(inBox("phone"));
    await act(async () => void (await installFromUrl(url("mine"))));
    await seen();
    for (const off of [true, false, true]) {
      await wait(5);
      await act(async () => {
        setAddonEnabled(url("mine"), !off);
        setAddonEnabled(url("one"), !off);
      });
      await seen();
      assert.equal(isOff(), off);
      assert.deepEqual(told(), ["phone", "mine"]);
      assert.equal(loadDisabledAddons("sam").has(url("mine")), off);
      assert.ok(!loadDisabledAddons("sam").has(url("one")), "Alex's is Alex's");
    }
    const before = structuredClone(box());
    await seen();
    assert.deepEqual(box(), before);
    // The phone's later choice counts.
    await wait(5);
    await arrives({
      [addonKey(url("mine"))]: { at: Date.now(), v: { url: url("mine"), n: 1 } },
    });
    assert.equal(isOff(), false);
    assert.ok(!loadDisabledAddons("sam").has(url("mine")));
    await share(null);
    await seen();
    assert.equal(isOff(), false);
    assert.ok(here().includes("mine") && !loadDisabledAddons().has(url("mine")));
  } finally {
    await close();
  }
});
