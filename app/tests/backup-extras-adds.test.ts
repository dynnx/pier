import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import { applyBackup, buildBackup, parseBackup } from "../src/lib/backup.ts";
import {
  loadArtworkBlob,
  readArtworkChoices,
  saveArtwork,
} from "../src/lib/custom-artwork-store.ts";
import * as ebook from "../src/lib/ebook/extensions.ts";
import { knownNewer } from "../src/lib/known-newer.ts";
import * as manga from "../src/lib/manga/plugins/store.ts";
import * as mangayomi from "../src/lib/manga/sources/mangayomi/store.ts";
import { getSecret, setSecret } from "../src/lib/secret-store.ts";
import { SECRET_PREFIX } from "../src/lib/streams/plugins/source.ts";
import * as streams from "../src/lib/streams/plugins/store.ts";
import * as sites from "../src/lib/video-sites/store.ts";

type Row = Record<string, unknown>;
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const choice = (id: string) => ({
  id,
  name: `${id}.gif`,
  kind: "image" as const,
  poster: PNG,
});
const picture = (id: string) => new Blob([`picture ${id}`], { type: "image/gif" });
const inFile = (id: string) => ({
  choice: choice(id),
  data: `data:image/gif;base64,${btoa(`picture ${id}`)}`,
});

async function restore(extras: unknown, data: Record<string, string> = {}, sections = true) {
  const read = parseBackup(
    JSON.stringify({
      format: "harbor-backup",
      ...(sections && { sections: ["theme", "addons", "manga", "sessions"] }),
      data: { "harbor.games.x": "1", ...data },
      extras,
    }),
  );
  assert.ok(read.ok);
  await applyBackup(read.backup);
}

const ROLES = ["loading", "launch"] as const;
async function pictures(here: Partial<Record<(typeof ROLES)[number], string>>) {
  for (const role of ROLES) {
    const id = here[role];
    await saveArtwork(role, id ? choice(id) : null, id ? picture(id) : undefined);
  }
}
async function shown() {
  const out: Row = {};
  for (const role of ROLES) {
    const id = readArtworkChoices()[role]?.id;
    out[role] = id ? await (await loadArtworkBlob(id)).text() : null;
  }
  return out;
}

test("a restore only puts a picture where there is none, whatever the file has", async () => {
  const files = {
    both: { loading: inFile("f1"), launch: inFile("f2") },
    // As the backups before this repair were written: null for the usual artwork.
    one: { loading: inFile("f1"), launch: null },
    other: { loading: null, launch: inFile("f2") },
    none: { loading: null, launch: null },
    unknown: { launch: inFile("f2") },
  };
  const heres = [{}, { loading: "h1" }, { launch: "h2" }, { loading: "h1", launch: "h2" }];
  for (const [name, artwork] of Object.entries(files))
    for (const here of heres) {
      await pictures(here);
      const expected = Object.fromEntries(
        ROLES.map((role) => {
          const own = (here as Row)[role];
          const given = (artwork as Record<string, { choice: { id: string } } | null>)[role];
          const id = own ?? given?.choice.id;
          return [role, id ? `picture ${id}` : null];
        }),
      );
      for (const time of ["once", "twice"]) {
        await restore({ artwork });
        assert.deepEqual(await shown(), expected, `${name}, ${JSON.stringify(here)}, ${time}`);
      }
    }
});

test("a file only names the pictures it has", async () => {
  await pictures({ loading: "h1" });
  assert.deepEqual(Object.keys((await buildBackup(["theme"])).extras?.artwork ?? {}), ["loading"]);
});

test("a picture that is only a name here is put back, and one with the same id is not replaced", async () => {
  await pictures({});
  localStorage.setItem("harbor.custom-artwork.v1", JSON.stringify({ loading: choice("lost") }));
  await restore({ artwork: { loading: inFile("f1") } });
  assert.equal((await shown()).loading, "picture f1");

  await pictures({ loading: "same" });
  await restore({
    artwork: { launch: { ...inFile("f2"), choice: choice("same") } },
  });
  assert.deepEqual(await shown(), {
    loading: "picture same",
    launch: "picture f2",
  });
});

/** Makes the browser database refuse to write in `store`, half-way: after `skip` writes. */
async function refusing(database: string, work: () => Promise<unknown>) {
  const idb = indexedDB as unknown as {
    open: (name: string, version?: number) => unknown;
  };
  const { open } = idb;
  idb.open = (name, version) => {
    const request = open(name, version) as {
      result?: { transaction: (...args: string[]) => unknown };
      onsuccess: (() => void) | null;
    };
    if (name !== database) return request;
    let then: (() => void) | null = null;
    Object.defineProperty(request, "onsuccess", {
      set: (value) => (then = value),
      get: () => () => {
        const real = request.result!;
        request.result = {
          close() {},
          transaction(...args: string[]) {
            if (args[1] !== "readwrite") return real.transaction(...args);
            const tx = {
              objectStore: () => ({ put: () => ({}), delete: () => ({}) }),
            } as Row;
            queueMicrotask(() => (tx.onabort as () => void)?.());
            return tx;
          },
        } as never;
        then?.();
      },
    });
    return request;
  };
  try {
    await work();
  } finally {
    idb.open = open;
  }
}

test("a picture that fails to save half-way leaves the old one, and the other role, in place", async () => {
  await pictures({ launch: "h2" });
  await refusing("harbor-custom-artwork", () =>
    restore({ artwork: { loading: inFile("f1"), launch: inFile("f2") } }),
  );
  assert.deepEqual(await shown(), { loading: null, launch: "picture h2" });

  // The same where a picture is replaced by hand.
  await refusing("harbor-custom-artwork", () =>
    assert.rejects(saveArtwork("launch", choice("n1"), picture("n1"))),
  );
  assert.deepEqual(await shown(), { loading: null, launch: "picture h2" });

  // The picture itself is stored, but what says that it is chosen is not.
  const { setItem } = localStorage;
  localStorage.setItem = (key: string, value: string) => {
    if (key === "harbor.custom-artwork.v1") throw Error("full");
    setItem.call(localStorage, key, value);
  };
  await assert.rejects(saveArtwork("launch", choice("n1"), picture("n1")));
  await restore({ artwork: { loading: inFile("f1") } });
  localStorage.setItem = setItem;
  assert.deepEqual(await shown(), { loading: null, launch: "picture h2" });

  await restore({ artwork: { loading: inFile("f1") } });
  assert.deepEqual(await shown(), {
    loading: "picture f1",
    launch: "picture h2",
  });
});

const FROM = "https://a.example/r.json";
type Options = { version?: unknown; typed?: Row; on?: boolean; from?: string };
const usual = (code: string, { version, typed, on = true, from = FROM }: Options): Row => ({
  id: "x",
  name: code,
  repoUrl: from,
  version,
  source: code,
  enabled: on,
  ...(typed && { config: typed }),
});
const book = async () => (await ebook.loadEBookExtensions(), ebook.installedEBookPlugins());
const KINDS: Record<
  string,
  {
    make: (code: string, options: Options) => Row;
    save: (row: never) => Promise<void>;
    load: () => Promise<readonly object[]>;
    code: string;
    typed?: string;
  }
> = {
  manga: {
    make: usual,
    save: manga.savePlugin,
    load: manga.loadInstalledPlugins,
    code: "source",
    typed: "config",
  },
  mangayomi: {
    make: usual,
    save: mangayomi.saveMangayomiSource,
    load: mangayomi.loadMangayomiSources,
    code: "source",
  },
  ebook: {
    make: usual,
    save: (row) => ebook.restoreEBookExtensions([row], []),
    load: book,
    code: "source",
    typed: "config",
  },
  stream: {
    make: (code, { version, typed, on = true, from = FROM }) => ({
      id: "x",
      name: code,
      repoUrl: from,
      version,
      code,
      enabled: on,
      settingsValues: typed ?? {},
      secretKeys: [],
    }),
    save: streams.saveStreamPlugin,
    load: streams.loadInstalledStreamPlugins,
    code: "code",
    typed: "settingsValues",
  },
  site: {
    make: (code, { version, typed, on = true, from = FROM }) => ({
      id: "x",
      configUrl: from,
      config: { version },
      script: code,
      settings: typed ?? {},
      ...(!on && { off: true }),
    }),
    save: sites.saveSite,
    load: sites.loadSites,
    code: "script",
    typed: "settings",
  },
};
const held = async (kind: string) => (await KINDS[kind].load())[0] as Row;
const isOn = (row: Row) => row.off !== true && row.enabled !== false;

/** Restores twice, and checks that the second time changes nothing. */
async function after(kind: string, here: Options | null, file: Options, code = "file") {
  const { make, save } = KINDS[kind];
  if (here) await save(make("here", here) as never);
  const extras = {
    extensions: { [kind]: { plugins: [make(code, file)], repos: [] } },
  };
  await restore(extras);
  const once = await held(kind);
  await restore(extras);
  assert.deepEqual(await held(kind), once, `${kind}: the second restore changed something`);
  return once;
}

for (const kind of Object.keys(KINDS)) {
  const { code, typed } = KINDS[kind];
  const versions =
    kind === "site"
      ? {
          same: [3, 3],
          older: [3, 2],
          newer: [3, 4],
          unknown: [3, 0],
          unknownHere: [0, 4],
        }
      : {
          same: ["1.2.0", "1.2.0"],
          older: ["1.10.0", "1.9.9"],
          newer: ["1.9.9", "1.10.0"],
          unknown: ["1.0.0", "newest"],
          unknownHere: ["0", "4.0.0"],
          missing: ["1.0.0", undefined],
        };

  test(`${kind}: only a version known to be newer takes the place of the one here`, async () => {
    for (const [name, [here, file]] of Object.entries(versions)) {
      const row = await after(kind, { version: here }, { version: file });
      assert.equal(row[code], name === "newer" ? "file" : "here", name);
      const version = kind === "site" ? (row.config as Row).version : row.version;
      assert.equal(version, name === "newer" ? file : here, name);
    }
  });

  test(`${kind}: another extension with the same id is no newer version`, async () => {
    const other = "https://b.example/r.json";
    const [here, file] = versions.newer;
    const row = await after(kind, { version: here }, { version: file, from: other });
    assert.equal(row[code], "here");
  });

  test(`${kind}: the on/off switch goes back as in the file`, async () => {
    for (const [here, file] of [versions.older, versions.newer])
      for (const on of [true, false]) {
        const row = await after(kind, { version: here, on: !on }, { version: file, on });
        assert.equal(isOn(row), on);
      }
  });

  if (!typed) continue;
  test(`${kind}: the sign-in here stays, and the one in the file is for where there is none`, async () => {
    const mine = { user: "me", password: "mine" };
    const theirs = { user: "them", password: "theirs", lang: "de" };
    for (const [here, file] of [versions.same, versions.older, versions.newer, versions.unknown]) {
      const typedAfter = async (own: Row | undefined, given: Row | undefined) =>
        (await after(kind, { version: here, typed: own }, { version: file, typed: given }))[typed];
      assert.deepEqual(await typedAfter(mine, theirs), mine);
      assert.deepEqual(await typedAfter(mine, undefined), mine);
      assert.deepEqual(await typedAfter({}, theirs), theirs);
      assert.deepEqual(await typedAfter(undefined, theirs), theirs);
      // An extension can have its usual settings from the start, with an empty place for a sign-in.
      const usually = { user: "", password: "", lang: "de" };
      assert.deepEqual(await typedAfter(usually, theirs), theirs);
      // Nothing says that "lang" is only a choice, so another one here could be a name as well.
      assert.deepEqual(await typedAfter({ ...usually, lang: "en" }, theirs), {
        ...usually,
        lang: "en",
      });
      // A password never goes with the name or the server of somebody else.
      assert.deepEqual(await typedAfter({ user: "me", password: "" }, theirs), {
        user: "me",
        password: "",
      });
      assert.deepEqual(await typedAfter({ user: "them" }, { user: "them", password: "theirs" }), {
        user: "them",
        password: "theirs",
      });
    }
  });
}

test("an extension that isn't here is added as it is in the file", async () => {
  await manga.deletePlugin("x");
  const row = await after("manga", null, {
    version: "newest",
    typed: { password: "p" },
    on: false,
  });
  assert.deepEqual([row.source, row.config, row.enabled], ["file", { password: "p" }, false]);
});

test("a restore that changes nothing leaves the extensions in their order", async () => {
  await manga.savePlugin({
    ...usual("here", { version: "1" }),
    id: "x",
  } as never);
  await manga.savePlugin({
    ...usual("here", { version: "1" }),
    id: "z",
  } as never);
  let told = 0;
  const stop = manga.subscribePlugins(() => told++);
  const plugins = [usual("file", { version: "1" })];
  await manga.loadInstalledPlugins();
  const before = told;
  await restore({ extensions: { manga: { plugins, repos: [] } } });
  stop();
  assert.ok(told - before <= 1, "only the reading itself");
  assert.deepEqual(
    manga.installedPluginsSync().map((p) => p.id),
    ["x", "z"],
  );
  await manga.deletePlugin("z");
});

test("the password of a stream extension follows the same rule, whatever kind of file it is", async () => {
  const key = (name: string) => `${SECRET_PREFIX}.x.${name}`;
  const record = (code: string, user: string | undefined, secretKeys: string[]) =>
    ({
      ...KINDS.stream.make(code, { version: "1", typed: user ? { user } : {} }),
      secretKeys,
    }) as never;
  const extras = {
    extensions: {
      stream: { plugins: [record("file", "them", ["password"])], repos: [] },
    },
  };
  const file = { [key("password")]: "theirs" };
  const now = async () => {
    const row = await held("stream");
    return [row.settingsValues, row.secretKeys, getSecret(key("password"))];
  };
  for (const sections of [true, false]) {
    setSecret(key("password"), "mine");
    await streams.saveStreamPlugin(record("here", "me", ["password"]));
    // Also where the file knows nothing of it.
    for (const data of [file, {}]) {
      await restore(extras, data, sections);
      assert.deepEqual(await now(), [{ user: "me" }, ["password"], "mine"]);
    }

    setSecret(key("password"), null);
    await streams.saveStreamPlugin(record("here", undefined, []));
    for (let time = 0; time < 2; time++) {
      await restore(extras, file, sections);
      assert.deepEqual(await now(), [{ user: "them" }, ["password"], "theirs"]);
    }

    // Somebody else's name is here, without a password: the one in the file isn't theirs.
    setSecret(key("password"), null);
    await streams.saveStreamPlugin(record("here", "me", []));
    await restore(extras, file, sections);
    assert.deepEqual(await now(), [{ user: "me" }, [], null]);
  }
});

test("extensions here that can't be read are not written over, and the book ones stay in sight", async () => {
  await ebook.restoreEBookExtensions([usual("here", { version: "1" }) as never], []);
  const stores = Object.getPrototypeOf(
    await new Promise<{ transaction: (name: string) => { objectStore: (name: string) => object } }>(
      (resolve) => {
        const request = indexedDB.open("harbor-ebook-plugins", 1);
        request.onsuccess = () => resolve(request.result as never);
      },
    ).then((db) => db.transaction("plugins").objectStore("plugins")),
  );
  const { getAll } = stores;
  stores.getAll = () => {
    const request = {} as { onerror?: () => void };
    queueMicrotask(() => request.onerror?.());
    return request;
  };
  try {
    await restore({
      extensions: { ebook: { plugins: [usual("file", { version: "1" })], repos: [] } },
    });
  } finally {
    stores.getAll = getAll;
  }
  assert.deepEqual(
    ebook.installedEBookPlugins().map((p) => p.source),
    ["here"],
  );
  assert.equal((await held("ebook")).source, "here");
});

test("the list of a stream address that is already here is not put back to an older one", async () => {
  const url = "https://a.example/s.json";
  await streams.saveStreamRepoRecord({
    url,
    name: "Now",
    checkedAt: 2,
  } as never);
  const more = "https://a.example/more.json";
  const repos = [
    { url, name: "Then", checkedAt: 1 },
    { url: more, name: "More" },
  ];
  await restore({ extensions: { stream: { plugins: [], repos } } });
  assert.deepEqual(
    (await streams.loadStreamRepoRecords()).map((repo) => repo.name),
    ["Now", "More"],
  );
});

test("versions that can't be compared for certain are never newer", () => {
  for (const [file, here] of [
    ["1.10", "1.9"],
    ["v2", "1.9.9"],
    ["1.0.0.1", "1.0.0"],
    ["1.0.0", "1.0.0-beta.2"],
    ["1.0.0-beta.10", "1.0.0-beta.2"],
    ["1.0.0-rc.1", "1.0.0-beta.2"],
    ["1.1.0-hotfix", "1.0.0"],
    ["2026.12.01", "2026.11.30"],
    [4, 3],
  ])
    assert.deepEqual([knownNewer(file, here), knownNewer(here, file)], [true, false], `${file}`);
  for (const [a, b] of [
    ["1.0", "1.0.0"],
    ["1.0.0+b2", "1.0.0+b1"],
    ["1.0.0-hotfix", "1.0.0"],
    ["1.0.0", "newest"],
    ["1.0.0", "0"],
    ["1.0.0", ""],
    ["1.0.0", undefined],
    ["2026-12-01", "2026-11-30"],
    [4, 0],
    [Number.NaN, 3],
  ])
    assert.deepEqual([knownNewer(a, b), knownNewer(b, a)], [false, false], `${a} and ${b}`);
});
