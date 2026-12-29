import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import { applyBackup, buildBackup, buildPhoneBackup, parseBackup } from "../src/lib/backup.ts";
import { backupMissing } from "../src/lib/backup-missing.ts";
import { deleteAvatarPack, loadAvatarPacks, saveAvatarPack } from "../src/lib/avatars/packs.ts";
import {
  loadArtworkBlob,
  readArtworkChoices,
  saveArtwork,
} from "../src/lib/custom-artwork-store.ts";
import {
  installedEBookPlugins,
  loadEBookExtensions,
  removeEBookPlugin,
  removeEBookRepo,
  restoreEBookExtensions,
  ebookRepoUrls,
} from "../src/lib/ebook/extensions.ts";
import * as manga from "../src/lib/manga/plugins/store.ts";
import * as mangayomi from "../src/lib/manga/sources/mangayomi/store.ts";
import * as streams from "../src/lib/streams/plugins/store.ts";
import * as sites from "../src/lib/video-sites/store.ts";

const PICTURE = "data:image/png;base64,iVBORw0KGgo=";
const choice = (id: string) => ({ id, name: `${id}.gif`, kind: "image" as const, poster: PICTURE });
const plugin = (id: string, config?: Record<string, string>) =>
  ({ id, name: id, repoUrl: "https://a.example/r.json", source: `code ${id}`, config }) as never;
const saved = async (sections?: Parameters<typeof buildBackup>[0]) =>
  JSON.stringify(await buildBackup(sections));
async function restore(text: string) {
  const read = parseBackup(text);
  assert.ok(read.ok);
  await applyBackup(read.backup);
}

async function fill() {
  localStorage.setItem("harbor.theme", "dark");
  await saveArtwork("loading", choice("own"), new Blob([new Uint8Array([0, 200, 255])]));
  await saveAvatarPack({
    id: "uploads",
    name: "Uploads",
    createdAt: 1,
    items: [{ id: "u1", name: "Cat", data: PICTURE }],
  });
  await manga.savePlugin(plugin("m1", { password: "made-up" }));
  await manga.saveRepoUrl("https://a.example/manga.json");
  await mangayomi.saveMangayomiSource(plugin("y1"));
  await restoreEBookExtensions([plugin("b1")], ["https://a.example/books.json"]);
  await streams.saveStreamPlugin({ id: "s1", code: "code s1" } as never);
  await streams.saveStreamRepoRecord({ url: "https://a.example/s.json", name: "S" } as never);
  await sites.saveSite({ id: "v1", script: "code v1", settings: { key: "made-up" } } as never);
}
async function empty() {
  await saveArtwork("loading", null);
  await deleteAvatarPack("uploads");
  await manga.deletePlugin("m1");
  await manga.deleteRepoUrl("https://a.example/manga.json");
  await mangayomi.deleteMangayomiSource("y1");
  await removeEBookPlugin("b1");
  await removeEBookRepo("https://a.example/books.json");
  await streams.deleteStreamPlugin("s1");
  await streams.deleteStreamRepoRecord("https://a.example/s.json");
  await sites.removeSite("v1");
}

test("a full backup brings back own artwork, avatar packs and extensions", async () => {
  await fill();
  const file = await saved();
  await empty();
  assert.equal(readArtworkChoices().loading, null);
  await restore(file);

  assert.equal(readArtworkChoices().loading?.id, "own");
  const bytes = new Uint8Array(await (await loadArtworkBlob("own")).arrayBuffer());
  assert.deepEqual([...bytes], [0, 200, 255]);
  assert.deepEqual(
    (await loadAvatarPacks()).map((p) => p.items.map((i) => i.id)),
    [["u1"]],
  );
  await loadEBookExtensions();
  const [held] = await manga.loadInstalledPlugins();
  assert.deepEqual(held.config, { password: "made-up" });
  assert.deepEqual(await manga.loadRepoUrls(), ["https://a.example/manga.json"]);
  assert.equal((await mangayomi.loadMangayomiSources())[0].source, "code y1");
  assert.deepEqual(
    installedEBookPlugins().map((p) => p.id),
    ["b1"],
  );
  assert.deepEqual(ebookRepoUrls(), ["https://a.example/books.json"]);
  assert.equal((await streams.loadInstalledStreamPlugins())[0].code, "code s1");
  assert.equal((await streams.loadStreamRepoRecords())[0].name, "S");
  assert.deepEqual((await sites.loadSites())[0].settings, { key: "made-up" });
});

test("without the sign-ins nothing typed into an extension goes along, and what is here stays", async () => {
  const file = await saved(["manga", "addons"]);
  assert.ok(!file.includes("made-up"));
  await restore(file);
  assert.deepEqual((await manga.loadInstalledPlugins())[0].config, { password: "made-up" });
  await manga.deletePlugin("m1");
  await restore(file);
  assert.deepEqual((await manga.loadInstalledPlugins())[0].config, {});
});

test("without the sign-ins a stream extension goes along with its switches only", async () => {
  const address = "https://a.example/r.json?token=made-up";
  const row = (id: string, more: object) =>
    ({
      id,
      code: `code ${id}`,
      repoUrl: address,
      settingsValues: {},
      secretKeys: [],
      ...more,
    }) as never;
  // A key can be typed into an ordinary field, and nothing here says which one that is.
  const typed = { user: "made-up", apiKey: "made-up", quality: "made-up", dubbed: true };
  await streams.saveStreamPlugin(row("s2", { settingsValues: typed, secretKeys: ["made-up"] }));
  await streams.saveStreamRepoRecord({ url: address, name: "Own" } as never);
  await manga.savePlugin({ ...(plugin("m2") as object), repoUrl: address } as never);
  await manga.saveRepoUrl(address);
  await sites.saveSite({ id: "v2", script: "code v2", configUrl: address, settings: {} } as never);
  const now = async () => [
    (await streams.loadInstalledStreamPlugins()).find((one) => one.id === "s2"),
    (await manga.loadInstalledPlugins()).find((one) => one.id === "m2"),
    (await sites.loadSites()).find((one) => one.id === "v2"),
  ];

  const all = await saved(["manga", "addons", "sessions"]);
  const file = await saved(["manga", "addons"]);
  assert.ok(!file.includes("made-up"), file);
  const { extensions } = JSON.parse(file).extras;
  assert.ok(extensions.stream.repos.some((repo: { name: string }) => repo.name === "S"));
  const before = await now();
  await restore(file);
  assert.deepEqual(await now(), before, "what is typed in here stays");

  // On a device without them they come, and work without what was typed in.
  await streams.deleteStreamPlugin("s2");
  await manga.deletePlugin("m2");
  await sites.removeSite("v2");
  await restore(file);
  const [stream, , site] = await now();
  assert.deepEqual([stream?.settingsValues, stream?.secretKeys], [{ dubbed: true }, []]);
  assert.equal(new URL(stream!.repoUrl).hostname, "a.example");
  assert.deepEqual(site?.settings, {});
  await restore(all);
  assert.deepEqual((await now())[0]?.settingsValues, { dubbed: true }, "another address");

  await streams.deleteStreamPlugin("s2");
  await restore(all);
  const [again] = await now();
  assert.deepEqual([again?.settingsValues, again?.repoUrl], [typed, address]);
});

test("each goes only with its own part, and none to a phone", async () => {
  assert.deepEqual(Object.keys((await buildBackup(["theme"])).extras ?? {}), ["artwork"]);
  assert.deepEqual(Object.keys((await buildBackup(["profiles"])).extras ?? {}), ["avatarPacks"]);
  assert.equal((await buildBackup(["searchHistory"])).extras, undefined);
  assert.equal((await buildPhoneBackup()).extras, undefined);
});

test("restoring adds to a pack and never takes a picture out of it", async () => {
  const file = await saved(["profiles", "theme"]);
  await saveAvatarPack({
    id: "uploads",
    name: "Mine",
    createdAt: 1,
    items: [{ id: "u2", name: "Dog", data: PICTURE }],
  });
  await restore(file);
  const [pack] = await loadAvatarPacks();
  assert.deepEqual([pack.name, pack.items.map((i) => i.id)], ["Mine", ["u2", "u1"]]);
});

test("an older backup that names artwork without its picture leaves the artwork here alone", async () => {
  for (const sections of [undefined, ["other"]]) {
    await restore(
      JSON.stringify({
        format: "harbor-backup",
        sections,
        data: {
          "harbor.games.x": "1",
          "harbor.custom-artwork.v1": JSON.stringify({ loading: choice("gone") }),
        },
      }),
    );
    assert.equal(readArtworkChoices().loading?.id, "own");
  }
});

test("a picture that can't be read is left out, and says nothing about the one on the other device", async () => {
  localStorage.setItem(
    "harbor.custom-artwork.v1",
    JSON.stringify({ loading: choice("lost"), launch: null }),
  );
  assert.equal((await buildBackup(["theme"])).extras, undefined);
  await saveArtwork("loading", choice("own"), new Blob(["x"]));
});

test("what has the wrong shape in the file is left out", () => {
  const read = parseBackup(
    JSON.stringify({
      format: "harbor-backup",
      data: { "harbor.theme": "dark" },
      extras: {
        artwork: { loading: { choice: choice("a"), data: "https://a.example/x.gif" } },
        avatarPacks: [
          { id: "p", name: "P", items: [{ id: "i", name: "I", data: "javascript:1" }] },
        ],
        extensions: {
          manga: { plugins: [{ id: "m" }, null], repos: [{}] },
          other: { plugins: [] },
        },
      },
    }),
  );
  assert.ok(read.ok);
  assert.equal(read.backup.extras, undefined);
});

test("an avatar pack or extension that is too big is told, but not for a file without them", async () => {
  const said = (backup: Awaited<ReturnType<typeof buildBackup>>) =>
    backupMissing(backup, (text) => text);
  assert.equal(said(await buildBackup()), "");
  const big = "A".repeat(49 * 1024 * 1024);
  await manga.savePlugin({ ...(plugin("big") as object), source: big } as never);
  assert.match(said(await buildBackup(["manga"])), /extensions were too big/);
  assert.equal(said(await buildBackup(["profiles"])), "");
  assert.equal(said(await buildPhoneBackup()), "");
  await manga.deletePlugin("big");
  await saveAvatarPack({
    id: "big",
    name: "Big",
    createdAt: 1,
    items: [{ id: "a", name: "a", data: `data:image/png;base64,${big}` }],
  } as never);
  assert.match(said(await buildBackup(["profiles"])), /avatar packs/);
  await deleteAvatarPack("big");
  assert.equal(said(await buildBackup()), "");
});
