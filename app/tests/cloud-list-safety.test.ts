import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { CloudError, GitHub, ROSTER_FILE } from "../src/lib/cloud/github";
import {
  addAddonToNuvio,
  deleteAddonFromNuvio,
  dismissNextUpInNuvioCloud,
  undismissNextUpInNuvioCloud,
  writeCachedNuvioAddons,
} from "../src/lib/nuvio/nuvio-sync";
import {
  createNuvioProfile,
  deleteNuvioProfile,
  updateNuvioProfile,
} from "../src/lib/nuvio/nuvio-profiles";

type Call = { path: string; method: string; body: any };

const profile = (n: number, name = `Person ${n}`) => ({
  profile_index: n,
  name,
  avatar_color_hex: "#1E88E5",
  uses_primary_addons: false,
  uses_primary_plugins: false,
  pin_enabled: false,
});

/** A pretend Nuvio, signed in here. `answer` says what each address gives back. */
function pretendNuvio(known: number[], answer: (call: Call) => unknown) {
  localStorage.clear();
  localStorage.setItem("harbor.account-provider", "nuvio");
  localStorage.setItem(
    "harbor.nuvio.state.v1",
    JSON.stringify({
      session: { access_token: "token", user: { id: "acc" } },
      profiles: known.map((n) => profile(n)),
      activeProfileIndex: 1,
    }),
  );
  const calls: Call[] = [];
  globalThis.fetch = (async (url: any, init?: RequestInit) => {
    const call = {
      path: String(url),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    const given = answer(call);
    return given instanceof Response ? given : new Response(JSON.stringify(given ?? {}));
  }) as typeof fetch;
  return (name: string) => calls.filter((c) => c.path.includes(name));
}

const addon = (name: string, n: number) => ({
  url: `https://${name}.example/manifest.json`,
  name,
  enabled: true,
  sort_order: n,
});
const BAD: Record<string, () => Response> = {
  "a server error": () => new Response("{}", { status: 503 }),
  "an answer that is no list": () => new Response('{"message":"busy"}'),
  "unreadable text": () => new Response("<html>"),
};

for (const [what, bad] of Object.entries(BAD)) {
  test(`Nuvio's add-ons are not replaced after ${what}`, async () => {
    const sent = pretendNuvio([1], ({ path }) => (path.includes("/v1/addons") ? bad() : {}));
    assert.equal(await addAddonToNuvio(1, addon("new", 0)), false);
    await deleteAddonFromNuvio(1, addon("old", 0).url);
    assert.equal(sent("sync_push_addons").length, 0);
  });

  test(`Nuvio's profiles are not replaced after ${what}`, async () => {
    const sent = pretendNuvio([], ({ path }) => (path.includes("sync_pull_profiles") ? bad() : {}));
    assert.equal(await createNuvioProfile({ name: "New" }), null);
    assert.equal(sent("sync_push_profiles").length, 0);
  });

  test(`Nuvio's settings are not replaced after ${what}`, async () => {
    const sent = pretendNuvio([1], ({ path }) =>
      path.includes("sync_pull_profile_settings_blob") ? bad() : {},
    );
    assert.equal(await dismissNextUpInNuvioCloud(1, "tt1", 1, 2), false);
    assert.equal(await undismissNextUpInNuvioCloud(1, "tt1"), false);
    assert.equal(sent("sync_push_profile_settings_blob").length, 0);
  });
}

test("an add-on joins the list Nuvio has now, not the one kept here", async () => {
  const sent = pretendNuvio([1], ({ path }) =>
    path.includes("/v1/addons") ? [addon("one", 0), addon("two", 1)] : {},
  );
  writeCachedNuvioAddons(1, [addon("one", 0)]);
  assert.equal(await addAddonToNuvio(1, addon("new", 0)), true);
  assert.deepEqual(
    sent("sync_push_addons")[0].body.p_addons.map((a: { name: string }) => a.name),
    ["one", "two", "new"],
  );
});

test("a Nuvio list that suddenly looks empty is not believed", async () => {
  const sent = pretendNuvio([1], ({ path }) => (path.includes("/v1/addons") ? [] : {}));
  writeCachedNuvioAddons(1, [addon("one", 0), addon("two", 1)]);
  assert.equal(await addAddonToNuvio(1, addon("new", 0)), false);
  assert.equal(sent("sync_push_addons").length, 0);
});

test("changing one Nuvio profile keeps one made on another device", async () => {
  const sent = pretendNuvio([1, 2], ({ path }) =>
    path.includes("sync_pull_profiles") ? [1, 2, 3].map((n) => profile(n)) : {},
  );
  assert.equal(await updateNuvioProfile(2, { name: "Renamed" }), true);
  assert.deepEqual(
    sent("sync_push_profiles")[0].body.p_profiles.map((p: { name: string }) => p.name),
    ["Person 1", "Renamed", "Person 3"],
  );
});

test("a new Nuvio profile does not take a place another device just used", async () => {
  const sent = pretendNuvio([1], ({ path }) =>
    path.includes("sync_pull_profiles") ? [1, 2].map((n) => profile(n)) : {},
  );
  assert.equal(await createNuvioProfile({ name: "New" }), 3);
  assert.deepEqual(
    sent("sync_push_profiles")[0].body.p_profiles.map((p: { name: string }) => p.name),
    ["Person 1", "Person 2", "New"],
  );
});

test("a deleted Nuvio profile is not put back by what the server still has", async () => {
  const sent = pretendNuvio([1, 2], ({ path }) =>
    path.includes("sync_pull_profiles") ? [1, 2, 3].map((n) => profile(n)) : {},
  );
  assert.equal(await deleteNuvioProfile(2), true);
  for (let i = 0; i < 50 && sent("sync_push_profiles").length === 0; i++)
    await new Promise((resolve) => setTimeout(resolve, 1));
  assert.deepEqual(
    sent("sync_push_profiles")[0].body.p_profiles.map((p: any) => p.profile_index),
    [1, 3],
  );
});

test("hiding a title keeps settings whose text can't be read, or that are not text", async () => {
  const blob = (payload: unknown) => [
    {
      settings_json: {
        version: 4,
        features: { theme: "x", continue_watching_settings_payload: payload },
      },
    },
  ];
  let sent = pretendNuvio([1], ({ path }) =>
    path.includes("pull_profile_set") ? blob("{cut") : {},
  );
  assert.equal(await dismissNextUpInNuvioCloud(1, "tt1", 1, 2), false);
  assert.equal(sent("sync_push_profile_settings_blob").length, 0);

  sent = pretendNuvio([1], ({ path }) =>
    path.includes("pull_profile_set") ? blob({ sort: "new", dismissedNextUpKeys: ["tt9"] }) : {},
  );
  assert.equal(await dismissNextUpInNuvioCloud(1, "tt1", 1, 2), true);
  const { features } = sent("sync_push_profile_settings_blob")[0].body.p_settings_json;
  assert.equal(features.theme, "x");
  const payload = features.continue_watching_settings_payload;
  const kept = typeof payload === "string" ? JSON.parse(payload) : payload;
  assert.equal(kept.sort, "new");
  assert.ok(kept.dismissedNextUpKeys.includes("tt9"));
});

test("a first Nuvio setting is still written when there is none yet", async () => {
  const sent = pretendNuvio([1], ({ path }) => (path.includes("pull_profile_set") ? [] : {}));
  assert.equal(await dismissNextUpInNuvioCloud(1, "tt1", 1, 2), true);
  assert.equal(sent("sync_push_profile_settings_blob").length, 1);
});

test("GitHub's odd answers are trouble, not an account without a sync file", async () => {
  const hosts = { web: "https://web.test", api: "https://api.test", raw: "https://raw.test" };
  const github = (body: unknown) =>
    new GitHub(async () => new Response(JSON.stringify(body)), hosts);
  const trouble = (e: unknown) => e instanceof CloudError;
  await assert.rejects(github({ message: "busy" }).find("t"), trouble);
  await assert.rejects(github({ message: "busy" }).read("t", "abc1"), trouble);
  await assert.rejects(github({ id: "abc1" }).read("t", "abc1"), trouble);
  await assert.rejects(github({ id: "abc2", files: {} }).read("t", "abc1"), trouble);
  assert.equal(await github([]).find("t"), null);
  const good = await github({ id: "abc1", files: { [ROSTER_FILE]: { content: "x" } } });
  assert.equal((await good.read("t", "abc1"))?.files.size, 1);
});
