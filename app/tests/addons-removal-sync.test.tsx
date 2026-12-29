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
  sendRemovals,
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
  (
    JSON.parse(localStorage.getItem(keyOf(id)) ?? "[]") as Array<{
      transportUrl: string;
    }>
  ).map((one) => name(one.transportUrl));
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
  Object.assign(state.profiles[1], {
    kid: null,
    shareStremioWith: shares ? "alex" : null,
  });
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

const { removeInTurn } = await import("../src/lib/addons-store/bulk-remove.ts");
const quiet = (id: string) => ({
  key: id,
  remove: () => uninstallAddon(id, url(id), { oneOfSeveral: true }),
});
const tellAll = async () => {
  await sendRemovals();
  window.dispatchEvent(new CustomEvent("harbor:addons-changed", { detail: { installed: false } }));
};
async function alex(...names: string[]) {
  twoPeople("Pier");
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await act(async () => {
    for (const one of names) await installFromUrl(url(one));
  });
  await wait(1600);
  await seen();
  assert.deepEqual(told(), names);
  return close;
}
const old = (...names: string[]): SyncItems =>
  structuredClone(
    Object.fromEntries(
      Object.entries(box()).filter(([, { v }]) =>
        names.includes(name(String((v as { url?: string } | null)?.url ?? "https://x."))),
      ),
    ),
  );

test("SYNC several go: told as gone, an older copy from another device doesn't bring them back", async () => {
  const close = await alex("one", "two", "three", "four");
  try {
    const before = old("one", "two", "three", "four");
    await wait(5);
    await act(async () => void (await removeInTurn([quiet("one"), quiet("three")], tellAll)));
    await seen();
    assert.deepEqual(
      [here(), told()],
      [
        ["two", "four"],
        ["two", "four"],
      ],
    );
    await arrives(before);
    assert.deepEqual(
      [here(), told()],
      [
        ["two", "four"],
        ["two", "four"],
      ],
    );
  } finally {
    await close();
  }
});
test("SYNC another device's news arrives in the middle of the run", async () => {
  const close = await alex("one", "two", "three", "four");
  try {
    const before = old("one", "two", "three", "four");
    await wait(5);
    let mid = false;
    await act(
      async () =>
        void (await removeInTurn(
          [
            quiet("one"),
            {
              key: "x",
              remove: async () => {
                mid = true;
                const { book, lines, save } = sync!.cloud.sealed;
                merge(book(), lines, { ...before, ...inBox("phone") }, Date.now(), save);
                save(book());
                await new Promise((go) => setTimeout(go, 50));
              },
            },
            quiet("three"),
          ],
          tellAll,
        )),
    );
    await wait(50);
    await seen();
    assert.ok(mid);
    assert.deepEqual(here().sort(), ["four", "phone", "two"]);
    assert.deepEqual(told().sort(), ["four", "phone", "two"]);
  } finally {
    await close();
  }
});
test("SYNC closed halfway, before anything was told: gone after the next start too", async () => {
  let close = await alex("one", "two", "three");
  const before = old("one", "two", "three");
  try {
    await wait(5);
    await act(async () => void (await removeInTurn([quiet("one"), quiet("two")])));
    await close();
    close = await mount(
      <FavoritesProvider>
        <Sync />
      </FavoritesProvider>,
    );
    await wait(1600);
    await arrives(before);
    assert.deepEqual([here(), told()], [["three"], ["three"]]);
  } finally {
    await close();
  }
});
test("SYNC all of them go at once: the other devices hear it, nothing comes back", async () => {
  const close = await alex("one", "two", "three");
  const before = old("one", "two", "three");
  try {
    await wait(5);
    await act(async () => void (await removeInTurn(["one", "two", "three"].map(quiet), tellAll)));
    await seen();
    await arrives(before);
    assert.deepEqual([here(), told()], [[], []]);
  } finally {
    await close();
  }
});
test("SYNC one put back on another device later comes back", async () => {
  const close = await alex("one", "two");
  try {
    await act(async () => void (await removeInTurn([quiet("one")], tellAll)));
    await seen();
    await wait(5);
    await arrives(inBox("one"));
    assert.deepEqual(here().sort(), ["one", "two"]);
  } finally {
    await close();
  }
});
test("SYNC Sam, who uses Alex's, takes several off: Alex's list and Sam's box", async () => {
  const close = await start(true);
  try {
    await act(async () => void (await removeInTurn([quiet("one")], tellAll)));
    await seen();
    await open("Alex");
    await seen();
    assert.deepEqual([here(), told()], [["two"], ["two"]]);
  } finally {
    await close();
  }
});
test("PROFILE changed in the middle: the next person keeps the same add-ons", async () => {
  const close = await start(false);
  try {
    await act(async () => void (await installFromUrl(url("one"))));
    await act(async () => void (await installFromUrl(url("two"))));
    await open("Alex");
    await seen();
    let r: unknown;
    await act(async () => {
      r = await removeInTurn(
        [
          quiet("one"),
          {
            key: "switch",
            remove: async () => {
              now.setActive?.("sam");
              (now as never as { selectProfile?: (id: string) => void }).selectProfile?.("sam");
              await new Promise((go) => setTimeout(go, 50));
            },
          },
          quiet("two"),
        ],
        tellAll,
      );
    });
    assert.deepEqual(listOf("sam"), ["one", "two"]);
  } finally {
    await close();
  }
});
