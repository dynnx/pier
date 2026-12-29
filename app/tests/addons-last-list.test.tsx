// The Installed list while Stremio gives no answer, and what a profile may take off it.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { useAddonsCatalog } = await import("../src/lib/addons-store/store.ts");
const { uninstallAddon, sendRemovals } = await import("../src/lib/addon-store.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { writeStremioSession } = await import("../src/lib/stremio-session.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { loadSecrets } = await import("../src/lib/secret-store.ts");
await loadSecrets();

const url = (id: string) => `https://${id}.example.com/manifest.json`;
const row = (id: string) => ({
  transportUrl: url(id),
  manifest: {
    id,
    name: id,
    version: "1",
    resources: ["stream"],
    types: ["movie"],
    catalogs: [],
  },
});
let accounts: Record<string, ReturnType<typeof row>[]> = {};
let away = false;
/** How many of the next reads get an empty list. */
let empty = 0;
/** Holds the next read back until it is called. */
let hold: Promise<void> | null = null;
globalThis.fetch = window.fetch = (async (asked: unknown, init?: RequestInit) => {
  const at = String(asked);
  if (/addonCollection(Get|Set)$/.test(at)) {
    const { authKey, addons } = JSON.parse(String(init?.body));
    if (!addons && empty-- > 0) return Response.json({ result: { addons: [] } });
    if (away) return Response.json({}, { status: 503 });
    if (addons) accounts[authKey] = addons;
    const answer = [...(accounts[authKey] ?? [])];
    if (!addons && hold) await hold;
    return Response.json({
      result: addons ? { success: true } : { addons: answer },
    });
  }
  return Response.json({}, { status: 404 });
}) as typeof fetch;

let page: ReturnType<typeof useAddonsCatalog>;
function Page() {
  page = useAddonsCatalog(true);
  return null;
}
const shown = () => page.installedAddons.map((one) => one.manifest!.id);
const again = async () => {
  await act(async () => page.refetch());
  await wait(60);
};
async function start(...signedIn: ("alex" | "sam")[]) {
  away = false;
  empty = 0;
  hold = null;
  const turn = `${Math.random()}`;
  accounts = {
    [`alex-${turn}`]: ["a", "b", "c"].map(row),
    [`sam-${turn}`]: ["s"].map(row),
  };
  twoPeople("Pier");
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  state.profiles[1].kid = null;
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
  for (const who of signedIn)
    writeStremioSession(who, JSON.stringify({ authKey: `${who}-${turn}`, user: { _id: who } }));
  const close = await mount(
    <AuthProvider>
      <Page />
    </AuthProvider>,
  );
  await wait(80);
  return { close, alex: `alex-${turn}` };
}

test("Stremio away: the list stays, without what was taken off, and is read again when it is back", async () => {
  const { close, alex } = await start("alex");
  try {
    assert.deepEqual(shown(), ["a", "b", "c"]);
    away = true;
    await uninstallAddon("a", url("a"), { oneOfSeveral: true });
    await sendRemovals();
    await again();
    assert.deepEqual(shown(), ["b", "c"]);
    accounts[alex].push(row("new"));
    away = false;
    await wait(5600);
    assert.deepEqual(shown(), ["b", "c", "new"], "read again by itself");
    assert.deepEqual(
      accounts[alex].map((one) => one.manifest.id),
      ["b", "c", "new"],
      "and the account heard of the removal",
    );
  } finally {
    await close();
  }
});

test("what the account confirmed as gone doesn't come back with a kept list or a late answer", async () => {
  const { close } = await start("alex");
  try {
    let go = () => {};
    hold = new Promise((done) => (go = done));
    await act(async () => page.refetch());
    await wait(20);
    hold = null;
    await uninstallAddon("a", url("a"));
    go();
    await wait(60);
    assert.deepEqual(shown(), ["b", "c"], "an answer from before the removal");
    away = true;
    await again();
    assert.deepEqual(shown(), ["b", "c"]);
  } finally {
    await close();
  }
});

test("one profile's kept list is not another's", async () => {
  const { close } = await start("alex", "sam");
  try {
    assert.deepEqual(shown(), ["a", "b", "c"]);
    away = true;
    await open("Sam");
    await wait(80);
    assert.deepEqual(shown(), []);
    await open("Alex");
    await wait(80);
    assert.deepEqual(shown(), ["a", "b", "c"]);
  } finally {
    await close();
  }
});

test("only add-ons in an account this profile can't change are marked so", async () => {
  const { close } = await start("alex");
  try {
    assert.ok(page.installedAddons.every((one) => !one.elsewhere));
    await open("Sam");
    await wait(80);
    assert.deepEqual(shown(), ["a", "b", "c"]);
    assert.ok(page.installedAddons.every((one) => one.elsewhere));
  } finally {
    await close();
  }
});

test("right after a switch nobody sees the rows of the one before", async () => {
  for (const signedIn of [["alex"], ["alex", "sam"]] as ("alex" | "sam")[][]) {
    const { close } = await start(...signedIn);
    try {
      let go = () => {};
      hold = new Promise((done) => (go = done));
      await open("Sam");
      assert.deepEqual([shown(), page.byId.size, page.installedIds.size], [[], 0, 0]);
      assert.equal(page.loading, true);
      hold = null;
      go();
      await wait(80);
      assert.deepEqual(shown(), signedIn.includes("sam") ? ["s"] : ["a", "b", "c"]);
      assert.equal(page.loading, false);
    } finally {
      await close();
    }
  }
});

test("a list that is only read again stays on the page meanwhile", async () => {
  const { close } = await start("alex");
  try {
    let go = () => {};
    hold = new Promise((done) => (go = done));
    await again();
    assert.deepEqual(shown(), ["a", "b", "c"]);
    hold = null;
    go();
    await wait(60);
  } finally {
    await close();
  }
});

test("one empty answer is not believed, a second one is", async () => {
  const { close } = await start("alex");
  try {
    empty = 1;
    await again();
    assert.deepEqual(shown(), ["a", "b", "c"]);
    empty = 1;
    away = true;
    await again();
    assert.deepEqual(shown(), ["a", "b", "c"], "the second question got no answer");
    away = false;
    empty = 2;
    await again();
    assert.deepEqual(shown(), []);
  } finally {
    await close();
  }
});

test("Stremio takes the question and never answers: the known list shows, and it is asked again", async () => {
  const { close, alex } = await start("alex");
  await close();
  const real = window.fetch;
  let silent = true;
  globalThis.fetch = window.fetch = ((asked: unknown, init?: RequestInit) =>
    silent && String(asked).endsWith("addonCollectionGet")
      ? new Promise((_, fail) => init?.signal?.addEventListener("abort", () => fail(new Error())))
      : real(asked as string, init)) as typeof fetch;
  const leave = await mount(
    <AuthProvider>
      <Page />
    </AuthProvider>,
  );
  try {
    await wait(15_500);
    assert.deepEqual([shown(), page.loading], [["a", "b", "c"], false]);
    silent = false;
    accounts[alex].push(row("new"));
    await wait(5_500);
    assert.deepEqual(shown(), ["a", "b", "c", "new"]);
  } finally {
    globalThis.fetch = window.fetch = real;
    await leave();
  }
});
