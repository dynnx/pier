// Saving an order changes what was moved and nothing else: what plays first stays first.
import assert from "node:assert/strict";
import test from "node:test";
import "./_indexeddb-stub.ts";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { Addon } from "../src/lib/addons.ts";

Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: async () => null,
    transformCallback: () => 0,
  },
});

let account: Addon[] = [];
let readBackFails = false;
let didSet = false;
let nuvioList: object[] = [];
const written: string[][] = [];
globalThis.fetch = window.fetch = (async (asked: unknown, init?: { body?: string }) => {
  const address = String(asked);
  if (address.endsWith("addonCollectionGet") && readBackFails && didSet)
    return Response.json({}, { status: 500 });
  if (address.endsWith("addonCollectionSet")) didSet = true;
  if (address.endsWith("addonCollectionGet")) return Response.json({ result: { addons: account } });
  if (address.endsWith("addonCollectionSet")) {
    account = JSON.parse(init!.body!).addons;
    written.push(account.map((one) => one.manifest.name));
    return Response.json({ result: { success: true } });
  }
  if (address.includes("/rest/v1/addons")) return Response.json(nuvioList);
  if (/\/n\d?\.example|\/\/n\d\.example/.test(address))
    return Response.json(stremio(new URL(address).host.split(".")[0]!).manifest);
  return Response.json({}, { status: 404 });
}) as typeof fetch;

const { OrganizeAddonsPage } = await import("../src/views/addons/organize/page.tsx");
const { SearchProvider } = await import("../src/lib/search-context.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ParentalProvider } = await import("../src/lib/parental.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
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
    secretKeys: [],
    settings: [],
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

const { gatherCatalogAddons, invalidateUserAddons } = await import("../src/lib/addons.ts");
const { useAddons } = await import("../src/views/play-picker/use-addons.ts");
const { loadEffective } = await import("../src/lib/settings/profile-store.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const names = (l: Addon[] | null) => (l ?? []).map((a) => a.manifest.name);
async function played(authKey: string | null, more: object = {}): Promise<string[]> {
  invalidateUserAddons();
  let got: Addon[] | null = null;
  const settings = { ...loadEffective("alex", true), pluginsEnabled: true, ...more } as never;
  function Ask() {
    got = useAddons(authKey, settings).addons;
    return null;
  }
  const close = await mount(<Ask />);
  await wait(400);
  await close();
  return names(got);
}

const store = await import("../src/lib/addon-store.ts");
function nuvio() {
  twoPeople("Pier");
  account = [];
  installed("own");
  nuvioList = ["n1", "n2"].map((n, i) => ({ url: url(n), name: n, enabled: true, sort_order: i }));
  localStorage.setItem("harbor.account-provider", "nuvio");
  saveNuvioState({
    activeProfileIndex: 1,
    session: {
      access_token: "t",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "r",
      user: { id: "u" } as never,
    },
    profiles: [
      {
        id: "p1",
        user_id: "u",
        profile_index: 1,
        name: "Alex",
        avatar_color_hex: "#fff",
        uses_primary_addons: false,
      },
    ],
    lastSyncedAt: Date.now(),
  } as never);
  const own = localStorage.getItem("harbor.installed-addons.alex")!;
  localStorage.setItem(`harbor.installed-addons.${store.activeProfileId()}`, own);
}

test("A: account reordered in Stremio, saved display order older; only a manga source is moved", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  localStorage.setItem("harbor.addonOrder", JSON.stringify([url("two"), url("one")]));
  const before = await played("key");
  await page("key", async () => {
    await step("Manga", "m2", "Move to top");
    await press(button("Save order"));
  });
  const after = await played("key");
  assert.deepEqual(after, before);
});

test("A2: page order is the one that is played", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  localStorage.setItem("harbor.addonOrder", JSON.stringify([url("two"), url("one")]));
  const before = await played("key");
  await page("key", async () => assert.deepEqual(inGroup(VIDEO), before));
});

test("B: Nuvio account; only a manga source is moved", async () => {
  nuvio();
  const opts = { accountProvider: "nuvio" };
  const before = await played(null, opts);
  await page(null, async () => {
    await step("Manga", "m1", "Move down");
    await press(button("Save order"));
  });
  const after = await played(null, opts);
  assert.ok(before.includes("n1"), "setup");
  assert.deepEqual(after, before);
});

test("D: a second profile with no sign-in of its own plays the first one's account", async () => {
  twoPeople("Pier");
  const roster = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
  roster.profiles[1].kid = null;
  roster.activeId = "sam";
  localStorage.setItem("harbor.profiles.v1", JSON.stringify(roster));
  localStorage.setItem(
    "harbor.auth.alex",
    JSON.stringify({ authKey: "key", user: { _id: "a", email: "a@example.com" } }),
  );
  account = [stremio("one"), stremio("two")];
  installed("own");
  localStorage.setItem(
    "harbor.installed-addons.sam",
    localStorage.getItem("harbor.installed-addons.alex")!,
  );
  const { useAuth } = await import("../src/lib/auth.tsx");
  let key: string | null = "?";
  function K() {
    key = useAuth().authKey;
    return null;
  }
  const close = await mount(
    <AuthProvider>
      <K />
    </AuthProvider>,
  );
  await wait(50);
  await close();
  const before = await played(key);
  await page(key, async () => {
    await step("Manga", "m1", "Move down");
    await press(button("Save order"));
  });
  const after = await played(key);
  assert.ok(before.includes("one"), "setup");
  assert.deepEqual(after, before);
});

test("C: 300 add-ons", async () => {
  twoPeople("Pier");
  account = [];
  installed(...Array.from({ length: 300 }, (_, i) => `x${i}`));
  await page(null, async () => {
    await step(VIDEO, "x299", "Move to top");
    await press(button("Save order"));
  });
  assert.equal((await played(null))[0], "x299");
});
test("E: the account took the order but the check failed, then Retry", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two"), stremio("three")];
  await page("key", async () => {
    await step(VIDEO, "three", "Move to top");
    readBackFails = true;
    didSet = false;
    await press(button("Save order"));
    await wait(200);
    readBackFails = false;
    const again = button("Retry") ?? button("Reload list");
    if (again) await press(again);
    await wait(100);
  });
});

test("F: after an order, the account is reordered in Stremio or on another device", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  await page("key", async () => {
    await step(VIDEO, "s2", "Move to top");
    await press(button("Save order"));
  });
  account = [account[1]!, account[0]!];
  const p = await played("key");
  await page("key", async () => {
    assert.deepEqual(inGroup(VIDEO), p);
  });
});

test("G: before any order, page equals what is asked, many scripts and device add-ons", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  installed("own", "own2");
  for (const id of ["zz", "aa", "mm"]) await streams.saveStreamPlugin(plugin(id));
  const p = await played("key");
  await page("key", async () => assert.deepEqual(inGroup(VIDEO), p));
  localStorage.setItem(
    "harbor.addonOrder",
    JSON.stringify([url("own2"), url("one"), url("own"), url("two")]),
  );
  const q = await played("key");
  await page("key", async () => {
    assert.deepEqual(inGroup(VIDEO), q);
    await step("Manga", "m2", "Move to top");
    await press(button("Save order"));
  });
  assert.deepEqual(await played("key"), q);
  account.push(stremio("new"));
  const r = await played("key");
  await page("key", async () => assert.deepEqual(inGroup(VIDEO), r));
  for (const id of ["zz", "aa", "mm"]) await streams.deleteStreamPlugin?.(id);
});

test("H: a list taken off and put back; add-on arrives while the page is open", async () => {
  twoPeople("Pier");
  account = [];
  installed("one", "two");
  await page(null, async () => {
    await step(VIDEO, "two", "Move to top");
    installed("one", "two", "late");
    await press(button("Save order"));
  });
  assert.equal(JSON.parse(localStorage.getItem("harbor.installed-addons.alex")!).length, 3);
});
test("I2: Sam put a device add-on above the account's; Alex then only moves a manga source", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  const who = (id: string) => {
    const r = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
    r.activeId = id;
    r.profiles[1].kid = null;
    localStorage.setItem("harbor.profiles.v1", JSON.stringify(r));
  };
  installed("own");
  localStorage.setItem(
    "harbor.installed-addons.sam",
    localStorage.getItem("harbor.installed-addons.alex")!,
  );
  localStorage.setItem("harbor.installed-addons.alex", "[]");
  who("sam");
  await page("key", async () => {
    await step(VIDEO, "own", "Move to top");
    await press(button("Save order"));
  });
  const before = await played("key");
  who("alex");
  await page("key", async () => {
    await step("Manga", "m2", "Move to top");
    await press(button("Save order"));
  });
  who("sam");
  const after = await played("key");
  assert.deepEqual(after, before);
});

test("J: delete, install, update after ordering", async () => {
  twoPeople("Pier");
  account = [];
  installed("one", "two", "three");
  await page(null, async () => {
    await step(VIDEO, "s2", "Move to top");
    await step(VIDEO, "three", "Move to top");
    await press(button("Save order"));
  });
  await act(async () => {
    await store.uninstallAddon("two");
  });
  await streams.deleteStreamPlugin("s1");
  assert.deepEqual(await played(null), ["three", "s2", "one"]);
  await streams.saveStreamPlugin(plugin("s1"));
  installed("three", "one", "two", "four");
  const back = await played(null);
  await page(null, async () => assert.deepEqual(inGroup(VIDEO), back));
});

test("the add-ons of a Nuvio account stand there without a handle, and others can go above them", async () => {
  nuvio();
  const opts = { accountProvider: "nuvio" };
  await page(null, async () => {
    const rows = [...card(VIDEO)!.querySelectorAll(".truncate")].map((one) => one.textContent);
    assert.ok(rows.includes("n1") && rows.includes("Managed in Nuvio"));
    assert.ok(!inGroup(VIDEO).includes("n1"));
    await step(VIDEO, "s1", "Move to top");
    await press(button("Save order"));
  });
  assert.deepEqual((await played(null, opts)).slice(0, 3), ["s1", "n1", "n2"]);
});

test("the rows on Home stay too when only a manga source is moved", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  installed("own");
  localStorage.setItem("harbor.addonOrder", JSON.stringify(["own", "two", "one"].map(url)));
  invalidateUserAddons();
  const before = names(await gatherCatalogAddons("key"));
  await page("key", async () => {
    await step("Manga", "m2", "Move to top");
    await press(button("Save order"));
  });
  assert.deepEqual(names(await gatherCatalogAddons("key")), before);
});

test("moving a device add-on never sends the account an order that was only shown", async () => {
  twoPeople("Pier");
  account = [stremio("one"), stremio("two")];
  installed("own");
  localStorage.setItem("harbor.addonOrder", JSON.stringify(["two", "one", "own"].map(url)));
  written.length = 0;
  await page("key", async (saved) => {
    await step(VIDEO, "own", "Move to top");
    await press(button("Save order"));
    assert.deepEqual(saved, ["local"]);
  });
  assert.deepEqual(written, []);
  assert.deepEqual((await played("key")).slice(0, 3), ["own", "two", "one"]);
});
