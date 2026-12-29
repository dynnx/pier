import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  addAddonToNuvio,
  changeNuvioAddons,
  deleteAddonFromNuvio,
  pullAddonsFromNuvio,
  readCachedNuvioAddons,
  writeCachedNuvioAddons,
} from "../src/lib/nuvio/nuvio-sync";

const addon = (name: string, n = 0) => ({
  url: `https://${name}.example/manifest.json`,
  name,
  enabled: true,
  sort_order: n,
});
const names = (rows: { name?: string }[]) => rows.map((r) => r.name);

function signIn(user: string) {
  localStorage.setItem(
    "harbor.nuvio.state.v1",
    JSON.stringify({
      session: { access_token: `token-${user}`, user: { id: user } },
      profiles: [],
      activeProfileIndex: 1,
    }),
  );
}

/** A pretend Nuvio that keeps one list per person. */
function pretendNuvio(rows: string[]) {
  localStorage.clear();
  localStorage.setItem("harbor.account-provider", "nuvio");
  signIn("me");
  const n = {
    lists: { "token-me": rows.map(addon) } as Record<string, any[]>,
    writes: 0,
    onRead: null as null | (() => Response | Promise<Response>),
  };
  globalThis.fetch = (async (url: any, init?: RequestInit) => {
    const token = new Headers(init?.headers).get("authorization")!.slice(7);
    const path = String(url);
    if (init?.method === "DELETE") {
      const gone = decodeURIComponent(path.split("url=eq.")[1]);
      n.lists[token] = n.lists[token].filter((a) => a.url !== gone);
      return new Response("[]");
    }
    if (path.includes("sync_push_addons")) {
      n.writes += 1;
      n.lists[token] = JSON.parse(String(init?.body)).p_addons;
      return new Response("{}");
    }
    if (path.includes("/v1/addons"))
      return n.onRead ? n.onRead() : new Response(JSON.stringify(n.lists[token]));
    return new Response("{}");
  }) as typeof fetch;
  return n;
}

test("EMPTY: two empty answers in a row, the first while showing the list", async () => {
  const n = pretendNuvio(["one", "two"]);
  assert.equal((await pullAddonsFromNuvio(1)).length, 2);
  n.onRead = () => new Response("[]");
  await pullAddonsFromNuvio(1);
  await addAddonToNuvio(1, addon("new"));
  assert.deepEqual(names(n.lists["token-me"]), ["one", "two"]);
});

test("EMPTY: one empty answer after the list was shown", async () => {
  const n = pretendNuvio(["one", "two"]);
  await pullAddonsFromNuvio(1);
  n.onRead = () => new Response("[]");
  assert.equal(await addAddonToNuvio(1, addon("new")), false);
  assert.equal(n.writes, 0);
});

test("SWITCH: a change that waits for another is not made in the next person's account", async () => {
  const n = pretendNuvio(["one"]);
  n.lists["token-kim"] = [addon("kims")];
  let release: (r: Response) => void = () => {};
  let asked = () => {};
  const reading = new Promise<void>((r) => (asked = r));
  n.onRead = () => {
    asked();
    n.onRead = null;
    return new Promise((r) => (release = r));
  };
  const first = addAddonToNuvio(1, addon("a"));
  const second = addAddonToNuvio(1, addon("b"));
  await reading;
  signIn("kim");
  release(new Response(JSON.stringify([addon("one")])));
  await Promise.all([first, second]);
  assert.deepEqual(names(n.lists["token-kim"]), ["kims"]);
});

test("AT ONCE: add, remove and turn off together lose nothing", async () => {
  const n = pretendNuvio(["one", "two"]);
  await Promise.all([
    addAddonToNuvio(1, addon("a")),
    deleteAddonFromNuvio(1, addon("one").url),
    changeNuvioAddons(1, (l) => l.map((a) => (a.name === "two" ? { ...a, enabled: false } : a))),
    addAddonToNuvio(1, addon("b")),
  ]);
  assert.deepEqual(names(n.lists["token-me"]).sort(), ["a", "b", "two"]);
  assert.equal(n.lists["token-me"].find((a) => a.name === "two").enabled, false);
});

test("REMOVE: the last add-on, then a first one again", async () => {
  const n = pretendNuvio(["one"]);
  writeCachedNuvioAddons(1, [addon("one")]);
  await deleteAddonFromNuvio(1, addon("one").url);
  assert.deepEqual(n.lists["token-me"], []);
  assert.deepEqual(readCachedNuvioAddons(1), []);
  assert.equal(await addAddonToNuvio(1, addon("new")), false);
  assert.deepEqual(names(readCachedNuvioAddons(1)), ["new"]);
  assert.equal(n.writes, 0);
});
