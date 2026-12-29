// Browse asks somebody without repositories, and adds what was chosen in one press.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, open as openAs, twoPeople, wait } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? {
          url: "data:text/javascript,export default { loadAnimation: () => new Proxy({}, { get: () => () => {} }) }",
          shortCircuit: true,
        }
      : next(what, context),
});
class Watch {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, {
  ResizeObserver: Watch,
  IntersectionObserver: Watch,
  CSS: { escape: (text: string) => text },
});
Object.assign(window, { ResizeObserver: Watch, IntersectionObserver: Watch });
window.HTMLElement.prototype.scrollTo = () => {};

const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AddonsView } = await import("../src/views/addons.tsx");
const { RECOMMENDED, addRecommended } = await import("../src/lib/addons-store/recommended.ts");
const { COMMUNITY_LISTS } = await import("../src/lib/addons-store/community-lists.ts");
const { loadInstalled } = await import("../src/lib/addon-store.ts");
const { listEBookSources } = await import("../src/lib/ebook/sources.ts");
const { kindFor } = await import("../src/lib/plugins/index.ts");

const IDS: Record<string, string> = {
  "watchhub.strem.io": "org.stremio.watchhub",
};
let down = new Set<string>();
const offline = globalThis.fetch;
globalThis.fetch = window.fetch = async (what, init) => {
  const { host } = new URL(String(what instanceof Request ? what.url : what), "http://x");
  if (down.has(host)) throw new TypeError("Failed to fetch");
  return IDS[host]
    ? Response.json({
        id: IDS[host],
        name: host,
        version: "1.0.0",
        types: ["movie"],
        resources: [],
        catalogs: [],
      })
    : offline(what, init);
};

/** The book extensions, without a disk. */
const books = kindFor("ebook");
let repos: string[] = [];
let full = true;
let plugins: string[] = [];
let breaks = false;
const heard = new Set<() => void>();
const tell = () => heard.forEach((one) => one());
const view = (url: string) => ({
  kind: "ebook" as const,
  url,
  name: "Books",
  host: "x",
  format: "harbor",
  loading: false,
  error: null,
  installedCount: 0,
  updates: 0,
  checkedAt: 1,
  foreign: null,
  entries: full
    ? [
        {
          id: "gutenberg",
          name: "Project Gutenberg",
          version: "1",
          lang: [],
          nsfw: false,
          icon: null,
          description: null,
          format: "harbor",
          installed: plugins.includes("gutenberg"),
          installedId: null,
          installedVersion: null,
          updateAvailable: false,
          repoDisabled: false,
        },
      ]
    : [],
});
Object.assign(books, {
  load: async () => {},
  subscribe: (cb: () => void) => (heard.add(cb), () => void heard.delete(cb)),
  repos: () => repos.map(view),
  plugins: () =>
    plugins.map((id) => ({
      kind: "ebook",
      id,
      name: id,
      lang: [],
      types: [],
      hosts: [],
      learnedHosts: [],
      repoUrl: "",
      format: "harbor",
      state: "ok",
      enabled: true,
    })),
  addRepo: async (url: string) => (repos.push(url), tell(), view(url)),
  removeRepo: async (url: string) => ((repos = repos.filter((one) => one !== url)), tell()),
  install: async (_: string, id: string) => {
    if (breaks) throw new Error("no-answer");
    plugins.push(id);
    tell();
  },
  uninstall: async (id: string) => ((plugins = plugins.filter((one) => one !== id)), tell()),
});

const $ = (what: string) => document.querySelector<HTMLElement>(what);
const button = (text: RegExp, from: ParentNode = document) =>
  [...from.querySelectorAll<HTMLElement>("button")].find((one) =>
    text.test(one.textContent || one.ariaLabel || one.getAttribute("aria-label")!),
  );
const press = (el: HTMLElement | null | undefined) =>
  act(async () => {
    assert.ok(el, "nothing to press");
    el.focus();
    el.click();
  });
const box = () => $('[role="dialog"]');
const until = async (yes: () => unknown) => {
  for (let i = 0; i < 100 && !yes(); i++) await wait(40);
  assert.ok(yes(), `it never came: ${yes}`);
};
const asks = () => !!$("[data-recommended='ask']");
const line = () => $("[data-recommended='line']");
const row = (id: string) => $(`[data-recommend="${id}"]`)!;
const only = async (...ids: string[]) => {
  for (const { id } of RECOMMENDED)
    if ($(`[data-recommend="${id}"]`) && !ids.includes(id)) await press(row(id));
};

/** `app`: with a place for repositories, as in the installed Pier. */
const page = async (
  work: () => Promise<void>,
  { app = false, keep = {} as Record<string, string> } = {},
) => {
  repos = [];
  plugins = [];
  full = true;
  breaks = false;
  down = new Set();
  if (app)
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async () => null,
        transformCallback: () => 1,
        unregisterCallback() {},
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main", windowLabel: "main" },
        },
      },
    });
  else delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  twoPeople("Pier");
  for (const [key, value] of Object.entries(keep)) localStorage.setItem(key, value);
  await work();
};
const show = async (work: () => Promise<void>) => {
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <AddonsView active />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await wait(60);
  try {
    await work();
  } finally {
    await close();
  }
};

test("the list is short, each has an address of its maker, and no source of streams is in it", () => {
  const legal = ["raw.githubusercontent.com", "watchhub.strem.io"];
  for (const one of RECOMMENDED)
    if ("url" in one) {
      assert.ok(legal.includes(new URL(one.url).host), one.url);
      if (one.what === "repo")
        assert.match(one.url, /^https:\/\/raw\.githubusercontent\.com\/dynnx\/pier-extensions\//);
    }
  const text = JSON.stringify(RECOMMENDED).toLowerCase();
  for (const { name } of COMMUNITY_LISTS) assert.ok(!text.includes(name.toLowerCase()), name);
  assert.doesNotMatch(text, /torrent|torrentio|scrap/);
});

test("without repositories the page asks, and both ways lead somewhere", () =>
  page(
    async () => {
      await show(async () => {
        assert.ok(asks());
        await press(button(/Go to Repositories/));
        assert.equal($("[data-recommended]"), null);
        await press($('[data-tab-id="find"]'));
        await wait(40);
        await press(button(/Add recommended/));
        assert.ok(row("pier-books") && row("watchhub") && row("archive"));
        assert.ok(document.activeElement!.closest('[role="dialog"]'));
      });
    },
    { app: true },
  ));

test("one press adds what is ticked, one that fails says so alone, and Undo takes only those back", () =>
  page(
    async () => {
      await show(async () => {
        await press(button(/Add recommended/));
        await only("pier-books", "watchhub", "archive");
        down.add("watchhub.strem.io");
        await press(button(/Add chosen/));
        assert.ok(button(/Adding/));
        await wait(2400);
        assert.deepEqual(plugins, ["gutenberg"]);
        assert.equal(repos.length, 1);
        assert.equal(loadInstalled().length, 0);
        assert.deepEqual(
          listEBookSources().map((one) => one.kind),
          ["archive"],
        );
        assert.match(row("watchhub").textContent!, /Check your connection/);
        assert.equal(document.querySelectorAll("[data-recommend] [role='alert']").length, 1);
        assert.ok(row("archive").matches("[data-there]"));
        // Again, for the one that failed.
        down.clear();
        await press(button(/Add chosen/));
        await wait(700);
        assert.deepEqual(
          loadInstalled().map((one) => one.id),
          ["org.stremio.watchhub"],
        );
        await press(button(/Undo/));
        await wait(40);
        assert.deepEqual(
          loadInstalled().map((one) => one.id),
          [],
        );
        assert.deepEqual([repos.length, plugins.length, listEBookSources().length], [0, 0, 0]);
      });
    },
    { app: true },
  ));

test("Undo is for the last time, and one that stays doesn't keep the others", () =>
  page(
    async () => {
      await show(async () => {
        await press(button(/Add recommended/));
        await only("archive");
        await press(button(/Add chosen/));
        await until(() => row("archive").matches("[data-there]"));
        await until(() => button(/^Close$/));
        await press(button(/^Close$/));
        await until(() => !box());
        await press(button(/See recommended/));
        await only("pier-books", "watchhub");
        await press(button(/Add chosen/));
        await until(() => row("watchhub").matches("[data-there]") && button(/Undo/, box()!));
        const { removeRepo } = books;
        books.removeRepo = () => Promise.reject(new Error(""));
        await press(button(/Undo/, box()!));
        await until(() => /didn't work/.test(box()!.textContent!));
        books.removeRepo = removeRepo;
        assert.equal(loadInstalled().length, 0);
        assert.equal(listEBookSources().length, 1);
        await press(button(/Undo/, box()!));
        await wait(40);
        assert.deepEqual([repos.length, listEBookSources().length], [0, 1]);
        assert.ok(document.activeElement!.closest('[role="dialog"]'));
      });
    },
    { app: true },
  ));

test("what was there before is never touched by Undo", () =>
  page(
    async () => {
      const theirs = {
        id: "org.stremio.watchhub",
        transportUrl: "https://example.com/manifest.json",
        installedAt: 1,
        manifest: {
          id: "org.stremio.watchhub",
          name: "Mine",
          version: "1",
          types: [],
          resources: [],
        },
      };
      localStorage.setItem("harbor.installed-addons.alex", JSON.stringify([theirs]));
      const watchhub = RECOMMENDED.find((one) => one.id === "watchhub")!;
      assert.equal(await addRecommended(watchhub), null);
      assert.equal(loadInstalled().length, 1);
      plugins = ["gutenberg"];
      const undo = await addRecommended(RECOMMENDED[0]!);
      await undo!();
      assert.deepEqual([plugins, repos], [["gutenberg"], []]);
    },
    { app: true },
  ));

test("a list whose add-on can't be installed is not left behind", () =>
  page(
    async () => {
      breaks = true;
      await assert.rejects(addRecommended(RECOMMENDED[0]!));
      assert.deepEqual(repos, []);
    },
    { app: true },
  ));

test("with repositories it is one line, and it stays away once sent away", () =>
  page(
    async () => {
      repos = ["https://example.com/list.json"];
      await show(async () => {
        assert.ok(!asks() && line());
        await press(button(/Hide/, line()!));
        assert.equal(line(), null);
      });
      await show(async () => assert.equal($("[data-recommended]"), null));
      // Nothing in them is as good as none.
      localStorage.removeItem("harbor.addons.recommended.hidden.v1");
      full = false;
      await show(async () => {
        assert.ok(asks());
        assert.match($("[data-recommended]")!.textContent!, /empty/);
      });
    },
    { app: true },
  ));

test("a child is not asked", () =>
  page(async () => {
    await show(async () => {
      assert.ok(asks());
      await openAs("Sam");
      await wait(40);
      assert.equal($("[data-recommended]"), null);
    });
  }));

test("in a browser without repositories only what works there is offered", () =>
  page(() =>
    show(async () => {
      assert.ok(asks());
      assert.equal(button(/Go to Repositories/), undefined);
      await press(button(/Add recommended/));
      assert.equal($('[data-recommend="pier-books"]'), null);
      assert.ok(row("watchhub"));
    }),
  ));
