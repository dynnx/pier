import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { createPluginStore } from "../src/lib/manga/plugins/store-factory.ts";
import { siteFromOffer } from "../src/lib/video-sites/install.ts";
import { database, settle } from "./fixtures/plugin-database.mjs";

const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

function load(file, parts) {
  const js = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", js)((id) => parts[id] ?? {}, exports);
  return exports;
}

const LIST = "https://a.example/list";

function shared(p) {
  class PluginWorker {
    async meta() {
      await p.at("start");
      return { methods: ["popular", "search", "detail", "chapters", "content"] };
    }
    async call() {
      return [];
    }
    dispose() {}
  }
  const get = async (url) => {
    await p.at("code", url);
    return new Response(url === LIST ? JSON.stringify(p.list) : `code ${p.version}`);
  };
  return {
    "@/lib/digest": { sha256Hex: async (text) => text },
    "@/lib/safe-fetch": { safeFetch: get },
    "@/lib/manga/plugins/host-http": { assertSafeUrl: (url) => url },
    "@/lib/manga/plugins/worker-host": { PluginWorker },
    "./book-fetch": { bookFetch: get },
    "./lnreader": {
      lnreaderManifests: () => null,
      proveLnreader: async () => {
        await p.at("start");
        return [];
      },
    },
  };
}

/** The real install code and store of one kind, with a stop at the download and at the trial
 * start. It is there in version 1; version 2 is on offer. */
const KINDS = {
  book: (p, format) => {
    const code = load("lib/ebook/extensions.ts", shared(p));
    const item = () => ({ id: "x", name: "X", version: p.version, entry: "x.js", format });
    return {
      id: "x",
      now: () => code.installedEBookPlugins().find((one) => one.id === "x"),
      install: () => code.installEBookPlugin(item(), LIST),
      uninstall: () => code.removeEBookPlugin("x"),
      turn: (on) => code.setEBookPluginEnabled("x", on),
      isOn: (one) => one.enabled,
      setUp: () => code.saveEBookPluginSettings("x", { pass: "made-up" }),
      settings: (one) => one.config,
    };
  },
  "LNReader book": (p) => KINDS.book(p, "lnreader"),
  "Mangayomi source": (p) => {
    const parts = shared(p);
    const store = load("lib/manga/sources/mangayomi/store.ts", {});
    const running = {
      disposeMangayomiSource() {},
      mangayomiPlugin: (one) => one,
      removeMangayomiRecord: store.deleteMangayomiSource,
    };
    const repo = load("lib/manga/sources/mangayomi/repo.ts", {
      ...parts,
      "@/lib/manga/plugins/probe": { probeTags: () => p.at("start").then(() => true) },
      "../mangayomi": running,
      "./store": store,
    });
    const entry = (name = "x") => ({
      id: name,
      name,
      version: p.version,
      lang: "en",
      baseUrl: `https://${name}.example`,
      sourceCodeUrl: `${name}.js`,
      sourceCodeLanguage: 1,
    });
    const { mangaKind } = load("lib/plugins/kinds/manga.ts", {
      "@/lib/manga/plugins": { installedPluginsSync: () => [] },
      "@/lib/manga/sources/mangayomi": running,
      "@/lib/manga/sources/mangayomi/repo": repo,
      "@/lib/manga/sources/mangayomi/store": store,
    });
    const id = repo.mangayomiEntryId(entry(), LIST);
    return {
      id,
      entry,
      now: () => store.mangayomiSourcesSync().find((one) => one.id === id),
      all: store.mangayomiSourcesSync,
      install: (one = entry()) => repo.installMangayomiSource(one, LIST),
      installAll: () => repo.importMangayomiRepo(LIST),
      uninstall: () => mangaKind.uninstall(id),
      turn: (on) => mangaKind.setEnabled(id, on),
      isOn: (one) => one.enabled,
    };
  },
  "video site": (p) => {
    const store = load("lib/video-sites/store.ts", {
      "@/lib/addons-store/whole-order": {
        inWholeOrder: (items) => items,
        loadWholeOrder: () => [],
        partPlace: () => null,
        subscribeWholeOrder: () => () => {},
      },
      "@/lib/manga/plugins/store-factory": { createPluginStore },
      "./install": { siteFromOffer },
    });
    const site = () => store.sitesSync().find((one) => one.id === "x");
    return {
      id: "x",
      store,
      now: site,
      install: async () => {
        const replaces = site() ?? null;
        const { version } = p;
        await p.at("code");
        await p.at("start");
        const config = { id: "x", name: "X", version: Number(version) };
        await store.installSite({ config, script: `code ${version}`, replaces }, 5);
      },
      uninstall: () => store.removeSite("x"),
      turn: (on) => store.setSiteOn("x", on),
      isOn: (one) => !one.off,
      setUp: () => store.saveSiteSettings("x", { pass: "made-up" }),
      settings: (one) => one.settings,
    };
  },
};
const VERSION = (one) => String(one.version ?? one.config.version);

async function made(kind, work) {
  const original = globalThis.indexedDB;
  try {
    const { rows, indexedDB } = database();
    globalThis.indexedDB = indexedDB;
    const p = { rows, version: "1", at: async () => {} };
    Object.assign(p, KINDS[kind](p));
    await p.install();
    p.version = "2";
    await work(p);
    assert.deepEqual(p.rows.get(p.id), p.now(), "kept as shown");
  } finally {
    globalThis.indexedDB = original;
  }
}

/** Does something during an update, once at each stop: to its end, or only begun. */
async function during(kind, act, check) {
  for (const stop of ["code", "start"])
    for (const wait of [true, false])
      await made(kind, async (p) => {
        p.at = async (here) => {
          if (here !== stop) return;
          p.at = async () => {};
          const done = act(p);
          if (wait) await done;
        };
        await p.install();
        await settle();
        check(p, `${stop}, ${wait ? "finished" : "begun"}`);
      });
}

for (const kind of Object.keys(KINDS)) {
  test(`${kind}: one uninstalled during its update stays uninstalled`, () =>
    during(
      kind,
      (p) => p.uninstall(),
      (p, when) => {
        assert.equal(p.now(), undefined, when);
        assert.equal(p.rows.size, 0, when);
      },
    ));

  test(`${kind}: one switched off during its update stays off, with the new code`, () =>
    during(
      kind,
      (p) => p.turn(false),
      (p, when) => {
        assert.equal(p.isOn(p.now()), false, when);
        assert.equal(VERSION(p.now()), "2", when);
      },
    ));

  test(`${kind}: one switched just as it is uninstalled stays uninstalled`, async () => {
    for (const first of ["uninstall", "switch"])
      await made(kind, async (p) => {
        const both = [() => p.uninstall(), () => p.turn(false)];
        if (first === "switch") both.reverse();
        await Promise.all(both.map((one) => one()));
        await settle();
        assert.equal(p.now(), undefined, `${first} first`);
        assert.equal(p.rows.size, 0, `${first} first`);
      });
  });

  test(`${kind}: updates, first installs and failures go as before`, async () => {
    await during(
      kind,
      (p) => p.install(),
      (p, when) => assert.equal(VERSION(p.now()), "2", when),
    );
    await made(kind, async (p) => {
      await p.turn(false);
      const before = p.now();
      p.at = async (here) => {
        if (here === "start") throw new Error("no start");
      };
      await assert.rejects(p.install());
      assert.equal(p.now(), before);
      p.at = async () => {};
      await p.install();
      assert.deepEqual([VERSION(p.now()), p.isOn(p.now())], ["2", false]);
      await p.uninstall();
      await p.install();
      assert.deepEqual([VERSION(p.now()), p.isOn(p.now())], ["2", true]);
    });
  });

  if (kind !== "Mangayomi source")
    test(`${kind}: one set up during its update keeps what was filled in`, () =>
      during(
        kind,
        (p) => p.setUp(),
        (p, when) => {
          assert.deepEqual(p.settings(p.now()), { pass: "made-up" }, when);
          assert.equal(VERSION(p.now()), "2", when);
        },
      ));
}

test("a Mangayomi list leaves out one uninstalled while it waits for its turn", async () => {
  for (const whileListLoads of [true, false])
    for (const wait of [true, false])
      await made("Mangayomi source", async (p) => {
        p.list = [p.entry("first"), p.entry()];
        p.at = async (_, url) => {
          if ((url === LIST) !== whileListLoads) return;
          p.at = async () => {};
          const done = p.uninstall();
          if (wait) await done;
        };
        assert.deepEqual(await p.installAll(), { installed: 1, failed: 0 });
        assert.deepEqual(
          p.all().map((one) => one.name),
          ["first"],
        );
        await p.installAll();
        assert.equal(p.all().length, 2, "asked for again, it is installed again");
      });
});

test("a Mangayomi source of the same file as another is still its own", async () => {
  const beside = (p) => ({ ...p.entry("beside"), sourceCodeUrl: "x.js" });
  const names = (p) => p.all().map((one) => one.name);
  /** Uninstalls x at this stop, to its end or only begun. */
  const uninstallAt = (p, wait, here) => {
    p.at = async (_, url) => {
      if (!here(url)) return;
      p.at = async () => {};
      const done = p.uninstall();
      if (wait) await done;
    };
  };
  for (const wait of [true, false]) {
    for (const whileListLoads of [true, false])
      await made("Mangayomi source", async (p) => {
        p.version = "1";
        await p.install(beside(p));
        p.version = "2";
        p.list = [p.entry(), beside(p)];
        uninstallAt(p, wait, (url) => (url === LIST) === whileListLoads);
        await p.installAll();
        await settle();
        assert.deepEqual(names(p), ["beside"], "both were here: only the other is updated");
        assert.equal(p.all()[0].version, "2");
      });
    await made("Mangayomi source", async (p) => {
      await p.turn(false);
      uninstallAt(p, wait, (url) => url !== LIST);
      await p.install(beside(p));
      await settle();
      assert.deepEqual(names(p), ["beside"], "a first install goes on");
      assert.equal(p.all()[0].enabled, false);
    });
    await made("Mangayomi source", async (p) => {
      p.list = [beside(p)];
      uninstallAt(p, wait, (url) => url !== LIST);
      await p.installAll();
      await settle();
      assert.deepEqual(names(p), [], "it doesn't come back in another language");
    });
  }
});

test("a look for a newer version changes only a site that is still that one", () =>
  made("video site", async (p) => {
    const before = p.now();
    await p.setUp();
    await p.store.noteSiteChecked(before, 2);
    assert.deepEqual([p.now().newVersion, p.now().settings], [2, { pass: "made-up" }]);
    await p.install();
    await p.store.noteSiteChecked(before, 2);
    assert.equal(p.now().newVersion, null);
    await p.uninstall();
    await p.store.noteSiteChecked(before, 2);
    assert.equal(p.now(), undefined);
  }));

test("no page saves a copy of a site it read before", () => {
  for (const page of [
    "views/video-sites/settings-tab.tsx",
    "views/big-picture/sites/bp-site-manage.tsx",
    "views/addons/studio/studio-addons.tsx",
    "views/addons/studio/add-link.tsx",
    "lib/addons-store/use-community-browser.ts",
    "lib/video-sites/sites.ts",
  ])
    assert.doesNotMatch(read(page), /\b(saveSite|siteFromOffer)\(/, page);
});
