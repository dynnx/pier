import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { applyBackup, parseBackup } = await import("../src/lib/backup");

const ME = "p1";
const PROFILES = JSON.stringify({
  activeId: ME,
  profiles: [{ id: ME, name: "Me", isPrimary: true }],
});
const get = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");

async function restore(data: Record<string, string>, parts: boolean) {
  const file = parseBackup(
    JSON.stringify({
      format: "harbor-backup",
      ...(parts && { sections: ["profiles", "addons", "watchlist", "watchProgress", "other"] }),
      data: { "harbor.profiles.v1": PROFILES, "harbor.search.recent": '["fine"]', ...data },
    }),
  );
  assert.ok(file.ok);
  await applyBackup(file.backup);
}
const start = (here: Record<string, unknown>) => {
  localStorage.clear();
  localStorage.setItem("harbor.profiles.v1", PROFILES);
  for (const [key, value] of Object.entries(here))
    localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
};

const addon = (id: string) => ({ id, transportUrl: `https://${id}.example/manifest.json` });
const title = (id: string) => ({ content_id: id, content_type: "movie" });
const nuvio = (part = "") => `harbor.nuvio.library.${part}acc.slot.1`;
const LISTS: Record<string, unknown[]> = {
  [`harbor.installed-addons.${ME}`]: [addon("a"), addon("b")],
  [nuvio()]: [title("tt1"), title("tt2")],
};
const OTHERS: Record<string, unknown> = {
  [`harbor.addons.disabled.${ME}`]: ["https://a.example/manifest.json"],
  "harbor.addonOrder": ["a", "b"],
  [`harbor.watchlist.v1.${ME}`]: [{ id: "tt1" }],
  [`harbor.playback-history.v1.${ME}`]: { tt1: { savedAt: 1 } },
  [`harbor.moviewatched.v1.${ME}`]: ["tt1"],
  [`harbor.manualwatched.v1.${ME}`]: ["tt8:1:1"],
};
const BROKEN = ['{"broken', "", "null"];
const WRONG = ["7", '"x"', "{}"];

for (const parts of [true, false]) {
  const kind = parts ? "with parts" : "without parts";

  test(`${kind}: a damaged list in the file is left out, and the rest is restored`, async () => {
    for (const [key, mine] of Object.entries({ ...LISTS, ...OTHERS }))
      for (const bad of key in LISTS ? [...BROKEN, ...WRONG] : BROKEN) {
        start({ [key]: mine });
        await restore({ [key]: bad }, parts);
        assert.deepEqual(get(key), mine, `${key}: ${bad}`);
        assert.deepEqual(get("harbor.search.recent"), ["fine"]);

        // With nothing here, there is still nothing: no damaged list.
        start({});
        await restore({ [key]: bad }, parts);
        assert.equal(localStorage.getItem(key), null, `${key}: ${bad}, nothing here`);
      }
  });

  test(`${kind}: a damaged list here gets back what the file has, and an empty one takes nothing`, async () => {
    for (const [key, list] of Object.entries(LISTS)) {
      start({ [key]: '{"broken' });
      await restore({ [key]: JSON.stringify(list) }, parts);
      assert.deepEqual(get(key), list);
      await restore({ [key]: "[]" }, parts);
      assert.deepEqual(get(key), list);
    }
  });

  test(`${kind}: a damaged or lost Nuvio list here hides no title after a restore`, async () => {
    const file = { [nuvio()]: JSON.stringify([title("tt1"), title("tt2")]) };
    for (const here of ['{"broken', null]) {
      start({
        ...(here && { [nuvio()]: here }),
        [nuvio("pending_delete.")]: [title("tt1"), title("tt9")],
        [nuvio("tombstone.")]: [title("tt1"), title("tt9")],
      });
      for (let time = 0; time < 2; time++) {
        await restore(file, parts);
        assert.deepEqual(get(nuvio()), [title("tt1"), title("tt2")]);
        assert.deepEqual(get(nuvio("pending_delete.")), [title("tt9")]);
        assert.deepEqual(get(nuvio("tombstone.")), [title("tt9")]);
        const sent = get(nuvio("pending_upsert.")).map(
          (item: { content_id: string }) => item.content_id,
        );
        assert.ok(sent.includes("tt1"));
      }
    }
    // A new install only shows the list: nothing is sent to the account.
    start({});
    await restore(file, parts);
    assert.deepEqual(get(nuvio()), [title("tt1"), title("tt2")]);
    assert.equal(localStorage.getItem(nuvio("pending_upsert.")), null);
  });
}
