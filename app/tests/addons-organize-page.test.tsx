// "Organize add-ons" lists everything installed, not the Stremio add-ons alone.
import assert from "node:assert/strict";
import test from "node:test";
import "./_indexeddb-stub.ts";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { Addon } from "../src/lib/addons.ts";
import type { SyncItems } from "../src/lib/tv-link/sync.ts";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";

Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: async () => null,
    transformCallback: () => 0,
  },
});

let account: Addon[] = [];
const written: string[][] = [];
globalThis.fetch = window.fetch = (async (asked: unknown, init?: { body?: string }) => {
  const address = String(asked);
  if (address.endsWith("addonCollectionGet")) return Response.json({ result: { addons: account } });
  if (address.endsWith("addonCollectionSet")) {
    account = JSON.parse(init!.body!).addons;
    written.push(account.map((one) => one.manifest.name));
    return Response.json({ result: { success: true } });
  }
  return Response.json({}, { status: 404 });
}) as typeof fetch;

const { OrganizeAddonsPage } = await import("../src/views/addons/organize/page.tsx");
const { loadWholeOrder, partPlace, stremioPlace } =
  await import("../src/lib/addons-store/whole-order.ts");
const { loadBackups } = await import("../src/lib/addons-store/reorder.ts");
const { listMangaSources } = await import("../src/lib/manga/sources.ts");
const { SearchProvider } = await import("../src/lib/search-context.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ParentalProvider } = await import("../src/lib/parental.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look, merge } = await import("../src/lib/tv-link/sync.ts");
const { loadSecrets } = await import("../src/lib/secret-store.ts");
const streams = await import("../src/lib/streams/plugins/store.ts");
const manga = await import("../src/lib/manga/plugins/store.ts");
const books = await import("../src/lib/ebook/extensions.ts");
const sites = await import("../src/lib/video-sites/store.ts");
await loadSecrets();

const url = (name: string) => `https://${name}.example/manifest.json`;
const stremio = (name: string): Addon =>
  ({
    transportUrl: url(name),
    manifest: { id: name, name, version: "1", types: ["movie"], resources: ["stream"] },
  }) as Addon;
const plugin = (id: string, format = "provider-script") =>
  ({
    id,
    entryId: id,
    name: id,
    repoUrl: "https://list.example/index.json",
    repoName: "List",
    format,
    code: "",
    source: "",
    hash: id,
    enabled: true,
    listed: true,
    types: ["movie"],
    idPrefixes: [],
    lang: "en",
    settingsValues: {},
    installedAt: 1,
  }) as never;
for (const id of ["s1", "s2"]) await streams.saveStreamPlugin(plugin(id));
for (const id of ["m1", "m2"]) await manga.savePlugin(plugin(id));
await books.restoreEBookExtensions([plugin("b1"), plugin("b2")], []);
for (const [n, id] of ["v1", "v2"].entries())
  await sites.saveSite({
    id,
    configUrl: `https://${id}.example/config.json`,
    script: "",
    settings: {},
    addedAt: n,
    config: { name: id, settings: [] },
  } as never);

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (text: string) =>
  buttons().find((one) => one.textContent!.trim() === text || one.ariaLabel === text)!;
const press = async (one: HTMLElement) => {
  await act(async () => one.click());
  await wait(30);
};
const card = (title: string) =>
  [...document.querySelectorAll("section")].find(
    (one) => one.querySelector("h2")?.textContent === title,
  );
/** The names in one group, in their order. */
const inGroup = (title: string) =>
  [...(card(title)?.querySelectorAll("[title='Drag to reorder']") ?? [])].map(
    (handle) => handle.parentElement!.querySelector(".truncate")!.textContent,
  );
const step = async (title: string, name: string, how: string) => {
  const at = inGroup(title).indexOf(name);
  const all = [...card(title)!.querySelectorAll<HTMLButtonElement>(`[aria-label='${how}']`)];
  await press(all[at]!);
};
const installed = (...names: string[]) =>
  localStorage.setItem(
    "harbor.installed-addons.alex",
    JSON.stringify(
      names.map((name) => ({
        id: name,
        transportUrl: url(name),
        installedAt: 1,
        manifest: stremio(name).manifest,
      })),
    ),
  );

async function page(authKey: string | null, run: (saved: string[]) => Promise<void>) {
  const saved: string[] = [];
  const close = await mount(
    <ParentalProvider>
      <AuthProvider>
        <TogetherProvider>
          <ViewProvider>
            {" "}
            <SearchProvider>
              <OrganizeAddonsPage
                authKey={authKey}
                onClose={() => {}}
                onSaved={(how) => saved.push(how)}
              />
            </SearchProvider>
          </ViewProvider>
        </TogetherProvider>
      </AuthProvider>
    </ParentalProvider>,
  );
  await wait(60);
  try {
    await run(saved);
  } finally {
    await close();
  }
}

const VIDEO = "Movies and TV";

test("every installed add-on is there, in the groups of the Installed page", async () => {
  twoPeople("Pier");
  installed("one", "two");
  await page(null, async () => {
    assert.deepEqual(inGroup(VIDEO), ["one", "two", "s1", "s2"]);
    assert.deepEqual(inGroup("Manga"), ["m1", "m2"]);
    assert.deepEqual(inGroup("Books"), ["b1", "b2"]);
    assert.deepEqual(inGroup("Video sites"), ["v1", "v2"]);
    assert.ok(button("Save order").disabled);
  });
  assert.deepEqual(loadWholeOrder(), [], "looking changes nothing");
});

test("what is moved in one group is saved, used, and still there the next time", async () => {
  twoPeople("Pier");
  installed("one", "two");
  await page(null, async (saved) => {
    await step(VIDEO, "s2", "Move to top");
    await step("Manga", "m2", "Move up");
    assert.deepEqual(inGroup(VIDEO), ["s2", "one", "two", "s1"]);
    assert.deepEqual(inGroup("Books"), ["b1", "b2"]);
    await press(button("Save order"));
    assert.deepEqual(saved, ["local"]);
  });
  assert.deepEqual(
    listMangaSources().map((one) => one.id),
    ["all", "m2", "m1"],
  );
  await page(null, async () => {
    assert.deepEqual(inGroup(VIDEO), ["s2", "one", "two", "s1"]);
    assert.deepEqual(inGroup("Manga"), ["m2", "m1"]);
  });
});

test("the account hears only of its own add-ons, and only when they traded places", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  installed("own");
  written.length = 0;
  await page("key", async (saved) => {
    assert.deepEqual(inGroup(VIDEO), ["one", "two", "own", "s1", "s2"]);
    await step(VIDEO, "s1", "Move to top");
    await press(button("Save order"));
    assert.deepEqual(saved, ["local"]);
    assert.deepEqual(written, []);
  });
  await page("key", async (saved) => {
    assert.deepEqual(inGroup(VIDEO), ["s1", "one", "two", "own", "s2"]);
    await step(VIDEO, "two", "Move up");
    await press(button("Save order"));
    assert.deepEqual(saved, ["cloud"]);
    assert.deepEqual(written, [["two", "one"]]);
  });
  await page("key", async () => {
    assert.deepEqual(inGroup(VIDEO), ["s1", "two", "one", "own", "s2"]);
  });
});

test("an order made in Stremio itself is what the page starts from", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  await page("key", async () => {
    await step(VIDEO, "s1", "Move to top");
    await press(button("Save order"));
  });
  account = [stremio("two"), stremio("one")];
  written.length = 0;
  await page("key", async (saved) => {
    assert.deepEqual(inGroup(VIDEO), ["s1", "two", "one", "s2"]);
    await step(VIDEO, "s2", "Move to top");
    await press(button("Save order"));
    assert.deepEqual(saved, ["local"]);
    assert.deepEqual(written, []);
  });
});

test("a backup holds the whole order and comes back; one of an older version still opens", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  await page("key", async () => {
    await step(VIDEO, "s2", "Move to top");
    await step(VIDEO, "two", "Move to top");
    await press(button("Save order"));
  });
  const [kept] = loadBackups();
  assert.deepEqual(kept!.urls, [url("one"), url("two")], "what an older version reads");
  assert.equal(kept!.order!.length, 10);
  const old = { at: 5, urls: [url("one"), url("two")], names: ["one", "two"] };
  localStorage.setItem("harbor.addonOrderBackups", JSON.stringify([kept, old]));
  const restore = async (n: number) => {
    await press(buttons().find((one) => one.textContent!.startsWith("Backups"))!);
    await press(buttons().filter((one) => one.textContent === "Restore")[n]!);
  };
  await page("key", async () => {
    assert.deepEqual(inGroup(VIDEO), ["two", "s2", "one", "s1"]);
    await restore(1);
    assert.deepEqual(inGroup(VIDEO), ["one", "s2", "two", "s1"]);
    await restore(0);
    assert.deepEqual(inGroup(VIDEO), ["one", "two", "s1", "s2"]);
  });
});

test("two devices: the newest order wins, and a device without one changes nothing", async () => {
  twoPeople("Pier");
  let sync: LinkSync | null = null;
  function Sync() {
    sync = useLinkSync(true);
    return null;
  }
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await wait(1600);
  const KEY = "key|addon-order";
  const box = () => sync!.cloud.sealed;
  const seen = () =>
    act(async () => {
      const { book, lines, save } = box();
      const held = book();
      look(held, lines, Date.now());
      save(held);
    });
  const arrives = async (items: SyncItems) => {
    await act(async () => {
      const { book, lines, save } = box();
      merge(book(), lines, items, Date.now(), save);
      save(book());
    });
    await wait(30);
  };
  try {
    await seen();
    assert.equal(box().book().items[KEY], undefined, "nothing to tell while nothing was moved");
    const mine = [partPlace("stream", "s2").key, stremioPlace(url("one")).key];
    const theirs = [...mine].reverse();
    const { saveWholeOrder } = await import("../src/lib/addons-store/whole-order.ts");
    await act(async () => saveWholeOrder(mine));
    await seen();
    assert.deepEqual(box().book().items[KEY]!.v, mine);
    // The other device moved something before this one did, and then after it.
    await arrives({ [KEY]: { at: Date.now() - 60_000, v: theirs } });
    assert.deepEqual(loadWholeOrder(), mine);
    await arrives({ [KEY]: { at: Date.now() + 5, v: theirs } });
    assert.deepEqual(loadWholeOrder(), theirs);
    // An older version sends its own lines and never this one.
    await arrives({ "key|unknown": { at: Date.now(), v: 1 } });
    assert.deepEqual(loadWholeOrder(), theirs);
  } finally {
    await close();
  }
});
