import "./_localstorage-stub.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { pullNuvioProfiles, transferPrimaryNuvioProfile } from "../src/lib/nuvio/nuvio-profiles";
import { saveNuvioState, loadNuvioState, withGrownUp } from "../src/lib/nuvio/nuvio-client";
import { keepNuvioKid } from "../src/lib/kid-lock";
import {
  pullAddonsFromNuvio,
  readNuvioAddonRows,
  readCachedNuvioAddons,
} from "../src/lib/nuvio/nuvio-sync";
import { endHandover } from "../src/lib/nuvio/nuvio-handover";
import { readCachedNuvioLibrary, pullNuvioLibraryDelta } from "../src/lib/nuvio/nuvio-library";

type Row = Record<string, any>;
type Lists = { library: Row[]; watched: Row[]; progress: Row[]; addons: Row[] };

const film = (id: string): Row => ({ content_id: id, content_type: "movie", name: id });
const seen = (id: string): Row => ({ content_id: id, watched_at: 1_790_000_000_000 });
const halfway = (id: string, position: number): Row => ({
  content_id: id,
  content_type: "movie",
  progress_key: id,
  position,
  duration: 7_200_000,
  last_watched: 1_790_000_000_000,
});
const addon = (name: string): Row => ({
  url: `https://${name}.example/manifest.json`,
  name,
  enabled: true,
  sort_order: 0,
});

/** The account as Nuvio keeps it: rows per profile, a new row takes the place of the same title. */
function account(shares: boolean, refuse: (call: string, slot: number) => boolean = () => false) {
  localStorage.clear();
  localStorage.setItem("harbor.account-provider", "nuvio");
  const profile = (index: number, name: string, uses: boolean): any => ({
    profile_index: index,
    name,
    pin_enabled: index === 1,
    uses_primary_addons: uses,
  });
  let roster = [profile(1, "Ada", false), profile(2, "Ben", shares)];
  saveNuvioState({
    ...loadNuvioState(),
    session: { access_token: "t", user: { id: "acc-lists" } } as any,
    profiles: roster,
    activeProfileIndex: 1,
  });
  const slots: Record<number, Lists> = {
    1: {
      library: [film("tt1"), film("tt9")],
      watched: [seen("tt1"), seen("tt9")],
      progress: [halfway("tt9", 60_000)],
      addons: [addon("ada")],
    },
    2: {
      library: [film("tt2"), film("tt9")],
      watched: [seen("tt2"), seen("tt9")],
      progress: [halfway("tt9", 120_000)],
      addons: shares ? [] : [addon("ben")],
    },
  };
  const put = (list: Row[], rows: Row[]) => {
    for (const row of rows) {
      const at = list.findIndex((it) => it.content_id === row.content_id);
      if (at < 0) list.push(row);
      else list[at] = row;
    }
  };
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  globalThis.fetch = (async (input: any, init: any) => {
    const url = new URL(String(input));
    const call = url.pathname.split("/").pop()!;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const slot = body.p_profile_id ?? Number(url.searchParams.get("profile_id")?.slice(3));
    if (refuse(call, slot)) return answer({}, 500);
    const mine = slots[slot];
    const ids = (body.p_keys ?? []).map((key: any) => key.content_id ?? key);
    const without = (rows: Row[]) => rows.filter((row) => !ids.includes(row.content_id));
    if (call === "sync_push_profiles")
      // Pier never says who is a child, so that stays with the place.
      roster = body.p_profiles.map((one: any) => ({
        ...one,
        is_kids: !!roster.find((was) => was.profile_index === one.profile_index)?.is_kids,
      }));
    else if (call === "sync_pull_profiles") return answer(roster);
    else if (/_profile_pin$/.test(call)) return answer({ unlocked: true });
    else if (call === "sync_pull_library") return answer(mine.library.slice(body.p_offset));
    else if (call === "sync_push_library_items") put(mine.library, body.p_items);
    else if (call === "sync_delete_library_items") mine.library = without(mine.library);
    else if (call === "sync_pull_watched_items") return answer(mine.watched);
    else if (call === "sync_push_watched_items") put(mine.watched, body.p_items);
    else if (call === "sync_delete_watched_items") mine.watched = without(mine.watched);
    else if (call === "sync_pull_watch_progress") return answer(mine.progress);
    else if (call === "sync_push_watch_progress") put(mine.progress, body.p_entries);
    else if (call === "sync_delete_watch_progress") mine.progress = without(mine.progress);
    else if (call === "addons") return answer(mine.addons);
    else if (call === "sync_push_addons") mine.addons = body.p_addons;
    else return answer({}, 404);
    return answer(null);
  }) as typeof fetch;
  const names = (slot: number) => ({
    library: slots[slot].library.map((row) => row.content_id).sort(),
    watched: slots[slot].watched.map((row) => row.content_id).sort(),
    progress: slots[slot].progress.map((row) => row.position),
    addons: slots[slot].addons.map((row) => row.name),
  });
  return { names, slots, roster: () => roster };
}

const ADA = {
  library: ["tt1", "tt9"],
  watched: ["tt1", "tt9"],
  progress: [60_000],
  addons: ["ada"],
};
const BEN = {
  library: ["tt2", "tt9"],
  watched: ["tt2", "tt9"],
  progress: [120_000],
  addons: ["ben"],
};
const give = () => transferPrimaryNuvioProfile(2, { sourcePin: "1234" });

test("with a new primary the library, the add-ons and what both watched go along", async () => {
  const cloud = account(false);
  assert.equal(await give(), true);
  assert.deepEqual(cloud.names(1), BEN);
  assert.deepEqual(cloud.names(2), ADA);

  // What this device shows, now and after the next look at the account.
  const shown = (slot: number) => readCachedNuvioLibrary(slot).map((it) => it.content_id);
  assert.deepEqual([shown(1).sort(), shown(2).sort()], [BEN.library, ADA.library]);
  await pullNuvioLibraryDelta(1);
  assert.deepEqual(shown(1).sort(), BEN.library);
  assert.deepEqual(
    readCachedNuvioAddons(1).map((it) => it.name),
    ["ben"],
  );
});

test("a new primary that shared the add-ons keeps them, and so does the old one", async () => {
  const cloud = account(true);
  assert.equal(await give(), true);
  assert.deepEqual(cloud.names(1).addons, ["ada"]);
  for (const slot of [1, 2])
    assert.deepEqual(
      (await pullAddonsFromNuvio(slot)).map((it) => it.name),
      ["ada"],
    );
  assert.deepEqual(cloud.names(1).library, BEN.library);
});

test("the old primary is no child for sitting where Nuvio still has one (BUG 588)", async () => {
  const cloud = account(false);
  // A grown-up is added to a list of children only.
  const childAt = (slot: number) =>
    withGrownUp(loadNuvioState().profiles.filter((one) => one.profile_index === slot)).length > 1;
  cloud.roster()[1].is_kids = true;
  saveNuvioState({ ...loadNuvioState(), profiles: cloud.roster() });
  assert.equal(childAt(2), true);
  keepNuvioKid(2, null, true);
  assert.equal(childAt(2), false, "Ben is a grown-up here");
  assert.equal(await give(), true);
  assert.equal(cloud.roster()[1].is_kids, true);
  assert.equal(loadNuvioState().profiles[1].name, "Ada");
  assert.equal(childAt(2), false);
});

for (const [what, call, slot] of [
  ["the second library", "sync_push_library_items", 1],
  ["the old rows", "sync_delete_library_items", 2],
  ["the add-ons", "sync_push_addons", 2],
  ["the PIN", "set_profile_pin", 2],
] as const)
  test(`when ${what} can't be written everything goes back`, async () => {
    let refused = 0;
    const cloud = account(false, (c, s) => c === call && s === slot && refused++ === 0);
    // The table takes the same call where there is one, so that has to fail once too.
    const inner = globalThis.fetch;
    let table = 0;
    globalThis.fetch = (async (input: any, init: any) =>
      String(input).includes("/rest/v1/library_items") && table++ === 0
        ? new Response("{}", { status: 500 })
        : inner(input, init)) as typeof fetch;
    assert.equal(await give(), false);
    assert.ok(refused > 0);
    assert.deepEqual(cloud.names(1), ADA);
    assert.deepEqual(cloud.names(2), BEN);
    assert.deepEqual(
      cloud.roster().map((p: any) => p.name),
      ["Ada", "Ben"],
    );
    assert.deepEqual(
      [1, 2].map((s) => readCachedNuvioLibrary(s).map((it) => it.content_id)),
      [ADA.library, BEN.library],
    );
  });

test("nothing is touched when a list can't be read, or comes back empty", async () => {
  for (const call of ["sync_pull_library", "addons"]) {
    const cloud = account(false, (c, s) => c === call && s === 2);
    assert.equal(await give(), false);
    assert.deepEqual([cloud.names(1), cloud.names(2)], [ADA, BEN]);
  }
  const cloud = account(false);
  const real = cloud.slots[2].addons;
  cloud.slots[2].addons = [];
  assert.equal(await give(), false);
  assert.deepEqual(await readNuvioAddonRows(1), [addon("ada")]);
  cloud.slots[2].addons = real;
  assert.deepEqual([cloud.names(1), cloud.names(2)], [ADA, BEN]);
});

/** Every way Pier writes to Nuvio, from the `from`-th on; `count` of them. */
const outage = (from: number, count: number) => {
  const state = { calls: 0, over: false };
  const refuse = (call: string) => {
    if (!/^sync_(push|delete)|^(set|clear)_profile_pin$/.test(call)) return false;
    state.calls++;
    return !state.over && state.calls >= from && state.calls < from + count;
  };
  return { state, refuse };
};
const all = (cloud: ReturnType<typeof account>) => ({
  first: cloud.names(1),
  second: cloud.names(2),
  who: cloud.roster().map((one: any) => one.name),
});
const BEFORE = { first: ADA, second: BEN, who: ["Ada", "Ben"] };
const AFTER = { first: BEN, second: ADA, who: ["Ben", "Ada"] };

test("two calls in a row that fail leave all of it or nothing (BUG 663)", async () => {
  const whole = outage(1e9, 0);
  account(false, whole.refuse);
  assert.equal(await give(), true);
  for (let from = 1; from <= whole.state.calls; from++) {
    const cloud = account(false, outage(from, 2).refuse);
    const done = await give();
    assert.deepEqual(all(cloud), done ? AFTER : BEFORE, `from call ${from}`);
    assert.equal(await give(), true, `again after call ${from}`);
    assert.deepEqual(all(cloud), done ? BEFORE : AFTER, `again after call ${from}`);
  }
});

/** Where the app keeps an unfinished handover, when there is one. */
const noteKey = () =>
  Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at)!).find((key) =>
    key.includes("handover"),
  );

/** The network is gone from the `from`-th call on, and the app is closed. */
const cutOff = async (from: number) => {
  const { state, refuse } = outage(from, 1e9);
  // Reading doesn't work then either.
  const cloud = account(false, (call) => refuse(call) || (!state.over && state.calls >= from));
  const wait = globalThis.setTimeout;
  globalThis.setTimeout = ((step: () => void, ms = 0) =>
    wait(step, ms < 10_000 ? 0 : ms)) as typeof setTimeout;
  const done = await give().finally(() => (globalThis.setTimeout = wait));
  const key = noteKey();
  const note = key && localStorage.getItem(key);
  if (key && note) {
    endHandover(JSON.parse(note));
    localStorage.setItem(key, note);
  }
  state.over = true;
  return { cloud, done, note };
};
const calls = async () => {
  const whole = outage(1e9, 0);
  account(false, whole.refuse);
  await give();
  return whole.state.calls;
};

test("a handover done on another device meanwhile stays (BUG 663)", async () => {
  const { cloud, note } = await cutOff(1);
  assert.ok(note, "it can't know whether the first call arrived");
  assert.deepEqual(all(cloud), BEFORE);
  [cloud.slots[1], cloud.slots[2]] = [cloud.slots[2], cloud.slots[1]];
  const [ada, ben] = cloud.roster();
  Object.assign(ada, { name: "Ben" });
  Object.assign(ben, { name: "Ada" });
  await pullNuvioProfiles();
  assert.deepEqual(all(cloud), AFTER);
  assert.equal(noteKey(), undefined);
});

test("a new name given meanwhile stays, wherever the handover stopped", async () => {
  const last = await calls();
  for (let from = 1; from <= last; from++) {
    const { cloud, done } = await cutOff(from);
    if (done) continue;
    const ada = cloud.roster().find((one: any) => one.name === "Ada");
    ada.name = "Adele";
    await pullNuvioProfiles();
    assert.deepEqual(all(cloud), { ...BEFORE, who: ["Adele", "Ben"] }, `from call ${from}`);
    assert.equal(noteKey(), undefined);
  }
});

test("what Nuvio couldn't take back is finished later, and before another try", async () => {
  for (const later of ["another try", "a look at the profiles"]) {
    const { state, refuse } = outage(4, 1e9);
    const cloud = account(false, refuse);
    assert.equal(await give(), false);
    assert.notDeepEqual(all(cloud), BEFORE, "it stands half done");
    // Nothing is handed on top of that.
    assert.equal(await give(), false);
    // Meanwhile Ada watched on.
    cloud.slots[1].progress = [
      { ...halfway("tt9", 90_000), last_watched: Date.now() + 1000, updated_at: undefined },
    ];
    state.over = true;
    if (later === "another try") {
      assert.equal(await give(), true);
      assert.deepEqual(all(cloud), {
        ...AFTER,
        second: { ...ADA, progress: [90_000] },
      });
    } else {
      await pullNuvioProfiles();
      assert.deepEqual(all(cloud), { ...BEFORE, first: { ...ADA, progress: [90_000] } });
    }
    assert.equal(noteKey(), undefined);
  }
});
