import assert from "node:assert/strict";
import test from "node:test";

const events = Object.assign(new EventTarget(), { location: { hostname: "app.test" } });
(globalThis as { window?: unknown }).window = events;
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};

const { findEmptyAccount, forgetAsked, noteAsked } =
  await import("../src/lib/addons-store/empty-account");
const { writeStremioSession } = await import("../src/lib/stremio-session");
const { saveNuvioState, loadNuvioState } = await import("../src/lib/nuvio/nuvio-client");
const { hideHere } = await import("../src/lib/addons-store/hidden-here");

type Row = { transportUrl: string; manifest: { id: string; name: string } };
const address = (id: string) => `https://${id}.example/manifest.json`;
const row = (id: string): Row => ({
  transportUrl: address(id),
  manifest: { id, name: id.toUpperCase() },
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const soon = { waitMs: 0 };

/** Every read takes the next answer; the last one stays. `null` is a failed read. */
function pretend(answers: Array<string[] | null>, here = ["a", "b"]) {
  store.clear();
  store.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "me", profiles: [{ id: "me", isPrimary: true }] }),
  );
  writeStremioSession("me", JSON.stringify({ authKey: "key", user: { _id: "u" } }));
  store.set(
    "harbor.installed-addons.me",
    JSON.stringify(here.map((id) => ({ id, installedAt: 1, ...row(id) }))),
  );
  const s = { writes: [] as string[][], reads: 0, held: null as Row[] | null, onRead: () => {} };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/addonCollectionGet")) {
      const next = answers[Math.min(s.reads++, answers.length - 1)];
      s.onRead();
      if (s.held) return json({ result: { addons: s.held } });
      return next ? json({ result: { addons: next.map(row) } }) : json({}, 503);
    }
    if (url.endsWith("/addonCollectionSet")) {
      s.held = JSON.parse(String(init?.body)).addons as Row[];
      s.writes.push(s.held.map((r) => r.manifest.id));
      return json({ result: { success: true } });
    }
    const id = new URL(url).hostname.split(".")[0];
    // The first one answers last: the order here is what counts.
    if (id === "a") await new Promise((done) => setTimeout(done, 20));
    return json({ id, name: id, version: "1.0.0", resources: [], types: [] });
  }) as typeof fetch;
  return s;
}

test("an account that is empty twice is offered the add-ons here, and nothing is written yet", async () => {
  const s = pretend([[]]);
  const found = await findEmptyAccount(soon);
  assert.deepEqual(found?.names, ["A", "B"]);
  assert.equal(s.reads, 2);
  assert.deepEqual(s.writes, []);
});

for (const [what, answers] of [
  ["can't be read", [null]],
  ["is empty once and then not", [[], ["x"]]],
  ["is empty once and then can't be read", [[], null]],
  ["has add-ons", [["x"]]],
] as Array<[string, Array<string[] | null>]>) {
  test(`an account that ${what} is not asked about`, async () => {
    const s = pretend(answers);
    assert.equal(await findEmptyAccount(soon), null);
    assert.deepEqual(s.writes, []);
  });
}

test("no question without add-ons here, or with only ones another device took off", async () => {
  const none = pretend([[]], []);
  assert.equal(await findEmptyAccount(soon), null);
  assert.equal(none.reads, 0);
  pretend([[]], ["a"]);
  hideHere("me", "u", address("a"));
  assert.equal(await findEmptyAccount(soon), null);
});

test("asked once, unless the person asks for it or the yes did not get through", async () => {
  const s = pretend([[]]);
  const found = await findEmptyAccount(soon);
  assert.ok(found);
  noteAsked(found.key);
  s.reads = 0;
  assert.equal(await findEmptyAccount(soon), null);
  assert.equal(s.reads, 0);
  assert.ok(await findEmptyAccount({ ...soon, again: true }));
  forgetAsked(found.key);
  assert.ok(await findEmptyAccount(soon));
});

test("a yes puts them in, in the order they have here", async () => {
  const s = pretend([[]]);
  const found = await findEmptyAccount(soon);
  assert.equal(await found?.put(), true);
  assert.deepEqual(s.writes, [["a", "b"]]);
});

test("a yes for an account that has add-ons after all keeps those", async () => {
  const s = pretend([[], [], ["x", "b"]]);
  const found = await findEmptyAccount(soon);
  assert.equal(await found?.put(), true);
  assert.deepEqual(s.writes, [["x", "b", "a"]]);
});

test("a yes for an account that can't be read writes nothing", async () => {
  const s = pretend([[], [], null]);
  const found = await findEmptyAccount(soon);
  assert.equal(await found?.put(), false);
  assert.deepEqual(s.writes, []);
});

test("signed out while the yes is worked on: nothing is written", async () => {
  const s = pretend([[]]);
  const found = await findEmptyAccount(soon);
  s.onRead = () => writeStremioSession("me", null);
  assert.equal(await found?.put(), false);
  assert.deepEqual(s.writes, []);
});

test("another profile between the two looks: no question", async () => {
  const s = pretend([[]]);
  s.onRead = () =>
    store.set(
      "harbor.profiles.v1",
      JSON.stringify({ activeId: "kim", profiles: [{ id: "me", isPrimary: true }, { id: "kim" }] }),
    );
  assert.equal(await findEmptyAccount(soon), null);
});

/** A Nuvio account whose first profile gives these addresses, or fails. */
function pretendNuvio(answers: Array<string[] | null>) {
  store.clear();
  store.set("harbor.account-provider", "nuvio");
  saveNuvioState({
    ...loadNuvioState(),
    session: {
      access_token: "made-up",
      refresh_token: "made-up",
      expires_at: Date.now() + 9e6,
      user: { id: "n1", email: "sam@example.test" },
    },
    activeProfileIndex: 1,
  } as never);
  store.set(
    "harbor.installed-addons.nuvio-1",
    JSON.stringify([{ id: "a", installedAt: 1, ...row("a") }]),
  );
  const s = { writes: [] as string[][], reads: 0 };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/rest/v1/addons")) {
      const next = answers[Math.min(s.reads++, answers.length - 1)];
      return next
        ? json(next.map((id, i) => ({ url: address(id), name: id, enabled: true, sort_order: i })))
        : json({}, 503);
    }
    if (url.includes("sync_push_addons")) {
      const sent = JSON.parse(String(init?.body)).p_addons as Array<{ url: string }>;
      s.writes.push(sent.map((r) => new URL(r.url).hostname.split(".")[0]));
      return json({});
    }
    return json({}, 404);
  }) as typeof fetch;
  return s;
}

test("Nuvio: an empty account is asked about and takes the add-ons after a yes", async () => {
  const s = pretendNuvio([[]]);
  const found = await findEmptyAccount(soon);
  assert.deepEqual(found?.names, ["A"]);
  assert.deepEqual(s.writes, []);
  assert.equal(await found?.put(), true);
  assert.deepEqual(s.writes, [["a"]]);
});

test("Nuvio: one that can't be read, or has add-ons after all, loses nothing", async () => {
  pretendNuvio([null]);
  assert.equal(await findEmptyAccount(soon), null);
  const failed = pretendNuvio([[], [], null]);
  assert.equal(await (await findEmptyAccount(soon))?.put(), false);
  assert.deepEqual(failed.writes, []);
  const filled = pretendNuvio([[], [], ["x"]]);
  assert.equal(await (await findEmptyAccount(soon))?.put(), true);
  assert.deepEqual(filled.writes, [["x", "a"]]);
});

test("the question comes once, and after a yes that failed it may come back", async () => {
  const { answerEmptyAccount, askEmptyAccount, getEmptyAccountQuestion } =
    await import("../src/lib/addons-store/empty-account-question");
  const s = pretend([[], [], [], [], null, []]);
  const first = await findEmptyAccount(soon);
  assert.ok(first);
  askEmptyAccount(first);
  assert.equal(await findEmptyAccount(soon), null);
  assert.equal(await answerEmptyAccount(false), false);
  assert.equal(getEmptyAccountQuestion(), null);
  assert.equal(await findEmptyAccount(soon), null);
  assert.deepEqual(s.writes, []);

  const again = await findEmptyAccount({ ...soon, again: true });
  assert.ok(again);
  askEmptyAccount(again);
  assert.equal(await answerEmptyAccount(true), false);
  assert.deepEqual(s.writes, []);
  const third = await findEmptyAccount(soon);
  assert.ok(third);
  askEmptyAccount(third);
  assert.equal(await answerEmptyAccount(true), true);
  assert.deepEqual(s.writes, [["a", "b"]]);
});

test("the app closed while the question is open: that is no answer, so it comes back", async () => {
  const { answerEmptyAccount, askEmptyAccount } =
    await import("../src/lib/addons-store/empty-account-question");
  const asked = () => JSON.parse(localStorage.getItem("harbor.addons.empty-asked.v1") ?? "[]");
  pretend([[]]);
  const found = await findEmptyAccount({ ...soon, again: true });
  assert.ok(found);
  askEmptyAccount(found);
  assert.equal(await findEmptyAccount(soon), null);
  assert.deepEqual(asked(), [], "nothing is kept for the next start yet");
  await answerEmptyAccount(false);
  assert.deepEqual(asked(), [found.key]);
});
