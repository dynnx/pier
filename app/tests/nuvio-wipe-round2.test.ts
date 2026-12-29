import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { addAddonToNuvio, pullAddonsFromNuvio } from "../src/lib/nuvio/nuvio-sync";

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

test("TWICE: two bad answers an hour apart, the app closed in between", async () => {
  const n = pretendNuvio(["one", "two"]);
  await pullAddonsFromNuvio(1);
  n.onRead = () => new Response("[]");
  await addAddonToNuvio(1, addon("new"));
  assert.deepEqual(names(n.lists["token-me"]), ["one", "two"]);
  const now = Date.now;
  Date.now = () => now() + 61 * 60_000;
  try {
    await addAddonToNuvio(1, addon("more"));
  } finally {
    Date.now = now;
  }
  assert.ok(names(n.lists["token-me"]).includes("one"), `now ${names(n.lists["token-me"])}`);
});

test("NEW DEVICE: an empty answer for a list never seen here", async () => {
  const n = pretendNuvio(["one", "two"]);
  n.onRead = () => new Response("[]");
  assert.equal(await addAddonToNuvio(1, addon("new")), false);
  assert.equal(n.writes, 0);
});

test("BROKEN: a row without an address is not shown and nothing is written over it", async () => {
  const n = pretendNuvio(["one"]);
  n.lists["token-me"].push(null);
  assert.deepEqual(names(await pullAddonsFromNuvio(1)), ["one"]);
  assert.equal(await addAddonToNuvio(1, addon("new")), false);
  assert.equal(n.writes, 0);
});
