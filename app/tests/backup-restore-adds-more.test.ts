import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup");
const { readLocalLibrary, restoreLocalLibrary } = await import("../src/lib/local-library");
const { removedLocalPaths, rememberLocalRemovals } =
  await import("../src/lib/local-library/removals");

const ME = "p1";
const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const get = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");

/** Saves with `before` here, changes to `after` (null takes a key away), and restores. */
async function restored(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  parts = true,
) {
  localStorage.clear();
  put("harbor.profiles.v1", {
    activeId: ME,
    profiles: [{ id: ME, name: "Me", isPrimary: true }],
  });
  for (const [key, value] of Object.entries(before)) put(key, value);
  const made = await buildBackup();
  if (!parts) delete made.sections;
  const text = JSON.stringify(made);
  for (const key of Object.keys(before)) assert.ok(made.data[key], `${key} is in the backup`);
  for (const [key, value] of Object.entries(after))
    if (value === null) localStorage.removeItem(key);
    else put(key, value);
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
}

for (const parts of [true, false]) {
  const kind = parts ? "with parts" : "without parts";

  test(`${kind}: what was played stays, and the newer place wins`, async () => {
    const played = `harbor.playback-history.v1.${ME}`;
    const nuvio = "harbor.playback-history.v1.nuvio-1";
    const at = (savedAt: number) => ({ savedAt });
    const before = { a: at(5), b: at(5), c: at(9) };
    const after = { b: at(7), c: at(8), d: at(8) };
    const events = `harbor.watchevents.v1.${ME}`;
    const seen = (id: string, when: number) => ({ id, type: "movie", name: id, at: when });
    const flags = "harbor.watchedFlag.nuvio.v1.acc.slot.1";
    await restored(
      {
        [played]: before,
        [nuvio]: before,
        [events]: [seen("b", 5), seen("a", 4)],
        [flags]: ["a"],
      },
      { [played]: after, [nuvio]: after, [events]: [seen("c", 9), seen("b", 7)], [flags]: ["b"] },
      parts,
    );
    const want = { a: at(5), b: at(7), c: at(9), d: at(8) };
    assert.deepEqual(get(played), want);
    assert.deepEqual(get(nuvio), want);
    assert.deepEqual(get(events), [seen("c", 9), seen("b", 7), seen("a", 4)]);
    assert.deepEqual(get(flags).sort(), ["a", "b"]);
  });

  test(`${kind}: add-ons stay, those taken off come back, and nothing is taken off`, async () => {
    const addon = (name: string, version = 1) => ({
      id: name,
      transportUrl: `https://${name}.test/manifest.json`,
      installedAt: 1,
      manifest: { id: name, name, version: String(version) },
    });
    const url = (name: string) => addon(name).transportUrl;
    const [installed, off, hidden, waiting] = [
      "installed-addons",
      "addons.disabled",
      "addons.hidden.v1",
      "addons.waiting.v1",
    ].map((name) => `harbor.${name}.${ME}`);
    await restored(
      {
        [installed]: [addon("a"), addon("b"), addon("c")],
        [off]: [url("a"), url("b")],
        [waiting]: { account: "x", changes: [{ remove: url("d") }] },
        [hidden]: { account: "x", urls: [url("d")] },
        "harbor.addonOrder": [url("a"), url("b"), url("c")],
      },
      {
        [installed]: [addon("d"), addon("a", 2)],
        [off]: [url("d")],
        [waiting]: null,
        [hidden]: { account: "x", urls: [url("b"), url("e")] },
        "harbor.addonOrder": [url("d"), url("a")],
      },
      parts,
    );
    assert.deepEqual(get(installed), [addon("d"), addon("a", 2), addon("b"), addon("c")]);
    assert.deepEqual(get(off), [url("d"), url("b")], "a is on here and stays on");
    assert.equal(get(waiting), null, "an old removal never goes to the account");
    assert.deepEqual(get(hidden), { account: "x", urls: [url("e")] });
    assert.deepEqual(get("harbor.addonOrder"), [url("d"), url("a"), url("b"), url("c")]);
  });

  test(`${kind}: a Nuvio library gets titles back and never loses one`, async () => {
    const item = (id: string) => ({ content_id: id, content_type: "movie" });
    const key = (part = "") => `harbor.nuvio.library.${part}acc.slot.1`;
    await restored(
      {
        [key()]: [item("a"), item("b")],
        [key("pending_delete.")]: [item("c")],
        [key("tombstone.")]: [item("c")],
      },
      {
        [key()]: [item("c"), item("b")],
        [key("pending_delete.")]: [item("a"), item("z")],
        [key("tombstone.")]: [item("a")],
      },
      parts,
    );
    assert.deepEqual(get(key()), [item("c"), item("b"), item("a")]);
    assert.deepEqual(get(key("pending_upsert.")), [item("a")]);
    assert.deepEqual(get(key("pending_delete.")), [item("z")]);
    assert.deepEqual(get(key("tombstone.")), []);
  });
}

test("a Nuvio title from a restore that was cut short is not taken off after all", async () => {
  const item = (id: string) => ({ content_id: id, content_type: "movie" });
  const key = (part = "") => `harbor.nuvio.library.${part}acc.slot.1`;
  await restored(
    { [key()]: [item("a")] },
    { [key()]: [item("b"), item("a")], [key("tombstone.")]: [item("a"), item("z")] },
  );
  assert.deepEqual(get(key()), [item("b"), item("a")]);
  assert.deepEqual(get(key("pending_upsert.")), [item("a")]);
  assert.deepEqual(get(key("tombstone.")), [item("z")]);
});

test("a device without add-ons gets them as they were saved", async () => {
  const [installed, off] = [`harbor.installed-addons.${ME}`, `harbor.addons.disabled.${ME}`];
  const saved = [{ id: "a", transportUrl: "https://a.test", installedAt: 1, manifest: {} }];
  await restored(
    { [installed]: saved, [off]: ["https://a.test"] },
    { [installed]: null, [off]: null },
  );
  assert.deepEqual([get(installed), get(off)], [saved, ["https://a.test"]]);
});

test("episodes hidden here are the ones hidden after a restore", async () => {
  await restored({ "harbor.hiddenepisodes.v1": ["a"] }, { "harbor.hiddenepisodes.v1": ["b"] });
  assert.deepEqual(get("harbor.hiddenepisodes.v1"), ["b"]);
});

test("video files added since stay, and one taken off comes back for good", async () => {
  localStorage.clear();
  const file = (name: string, title = name) => ({
    id: name,
    path: `/films/${name}.mkv`,
    filename: `${name}.mkv`,
    title,
    type: "movie",
    addedAt: 1,
  });
  const set = (...files: unknown[]) => assert.ok(restoreLocalLibrary(JSON.stringify(files)));
  put("harbor.profiles.v1", { activeId: ME, profiles: [{ id: ME, name: "Me", isPrimary: true }] });
  set(file("a"), file("b"));
  rememberLocalRemovals(["/films/c.mkv"]);
  const text = JSON.stringify(await buildBackup());
  set(file("b", "Better name"), file("c"));
  rememberLocalRemovals(["/films/a.mkv", "/films/z.mkv"]);
  const parsed = parseBackup(text);
  assert.ok(parsed.ok);
  await applyBackup(parsed.backup);
  assert.deepEqual(
    readLocalLibrary()
      .map(({ title }) => title)
      .sort(),
    ["Better name", "a", "c"],
  );
  assert.deepEqual([...removedLocalPaths()], ["/films/z.mkv"]);
});
