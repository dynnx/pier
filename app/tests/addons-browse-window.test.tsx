import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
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

(window as any).__TAURI_INTERNALS__ = {
  invoke: async () => null,
  transformCallback: () => 1,
  unregisterCallback() {},
  metadata: {
    currentWindow: { label: "main" },
    currentWebview: { label: "main", windowLabel: "main" },
  },
};
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AddonsView } = await import("../src/views/addons.tsx");

const { ParentalProvider } = await import("../src/lib/parental.tsx");
const { AssistantHost } = await import("../src/components/assistant/assistant-host.tsx");
const { setAssistantMode, assistantUi } = await import("../src/components/assistant/ui-store.ts");
const { InstallerViewportRoot, openInstallerViewport } =
  await import("../src/components/installer-viewport.tsx");
const { streamKind } = await import("../src/lib/plugins/kinds/stream.ts");
const esc = () =>
  act(
    async () =>
      void document.activeElement!.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
  );
const STREMIO = "test.addon";
const { rememberPendingAddon } = await import("../src/lib/addons-store/pending-detail.ts");
rememberPendingAddon(STREMIO, "https://x.test/manifest.json", {
  id: STREMIO,
  name: "Test add-on",
  version: "1",
  description: "d",
  resources: ["stream"],
  types: ["movie"],
  catalogs: [],
  behaviorHints: { configurable: true },
});
let view: ReturnType<typeof useView>;
function Page() {
  view = useView();
  return <AddonsView active />;
}
const open = () => {
  twoPeople("Pier");
  return mount(
    <AuthProvider>
      <TogetherProvider>
        <ParentalProvider>
          <ViewProvider>
            <Page />
            <InstallerViewportRoot />
            <AssistantHost hidden={false} />
          </ViewProvider>
        </ParentalProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
};
const $ = <T extends HTMLElement = HTMLElement>(what: string) => document.querySelector<T>(what);
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)];
const press = (el: HTMLElement | null | undefined) =>
  act(async () => {
    assert.ok(el, "nothing to press");
    el.focus();
    el.click();
  });
const page = async (work: () => Promise<void>) => {
  const close = await open();
  await wait();
  try {
    await work();
  } finally {
    await close();
  }
};

const entry = (id: string, more = {}) => ({
  id,
  name: "Name " + id,
  version: "1",
  lang: ["en"],
  nsfw: false,
  format: "nuvio",
  installed: false,
  installedId: null,
  installedVersion: null,
  updateAvailable: false,
  repoDisabled: false,
  ...more,
});
const repo = (url: string, entries: any[]) => ({
  kind: "stream",
  url,
  name: url,
  host: "x.test",
  format: "nuvio",
  entries,
  installedCount: 0,
  updates: 0,
  checkedAt: 1,
  error: null,
  loading: false,
  foreign: null,
});
const plug = (id: string, more = {}) => ({
  kind: "stream",
  id,
  name: "Name " + id,
  version: "1",
  lang: ["en"],
  nsfw: false,
  repoUrl: "https://a.test/l",
  repoName: "a",
  format: "nuvio",
  enabled: true,
  hasSettings: false,
  state: "ok",
  error: null,
  updateVersion: null,
  canRevert: false,
  previousVersion: null,
  hosts: [],
  learnedHosts: [],
  verified: false,
  installedAt: 1,
  checkable: true,
  types: ["movie"],
  ...more,
});
test("the window of a Stremio add-on closes, and only it, with the assistant open beside it", () =>
  page(async () => {
    await act(async () => view.openAddonDetail(STREMIO));
    await act(async () => setAssistantMode("panel"));
    await wait(100);
    await press($(".ab-window-close"));
    await wait(300);
    assert.equal($(".ab-window"), null);
    assert.equal(assistantUi().mode, "panel");
    await act(async () => setAssistantMode("closed"));
  }));

test("a setup page over the window keeps the keyboard and closes first", () =>
  page(async () => {
    await act(async () => view.openAddonDetail(STREMIO));
    await wait(50);
    await act(async () => openInstallerViewport("https://x.test/configure", "Setup X", null));
    await wait(50);
    const setup = () => $('[role="dialog"][aria-label="Setup X"]');
    assert.ok(setup()!.contains(document.activeElement));
    const stops = all('[aria-label="Setup X"] button, [aria-label="Setup X"] input');
    stops.at(-1)!.focus();
    await act(
      async () =>
        void document.activeElement!.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "Tab",
            bubbles: true,
            cancelable: true,
          }),
        ),
    );
    assert.equal($(".ab-window")!.contains(document.activeElement), false);
    await esc();
    await wait(300);
    assert.equal(setup(), null);
    assert.ok($(".ab-window"));
  }));

const LIST = "https://a.test/l";
async function withLists(fake: object, work: () => Promise<void>) {
  const real = { ...streamKind };
  Object.assign(streamKind, {
    load: async () => {},
    plugins: () => [],
    ...fake,
  });
  await page(work).finally(() => Object.assign(streamKind, real));
}
const get = (id: string) => $(`[data-addon="stream|${LIST}|${id}"] .ab-get`)!;

test("a failed add is forgotten once the add-on came in another way", async () => {
  let has = false;
  await withLists(
    {
      subscribe: () => () => {},
      repos: () => [repo(LIST, [entry("one", has ? { installed: true, installedId: "p1" } : {})])],
      plugins: () => (has ? [plug("p1")] : []),
      install: async () => {
        throw new Error("no-answer");
      },
    },
    async () => {
      await press(get("one"));
      await wait(700);
      assert.equal(get("one").dataset.look, "error");
      has = true;
      await press($('[data-tab-id="stremio"]'));
      await press($('[data-tab-id="find"]'));
      await wait(50);
      assert.equal(get("one").dataset.look, "added");
      assert.equal($(`[data-addon="stream|${LIST}|one"] [role=alert]`), null);
    },
  );
});

test("an add that waited its turn does not bring back a list taken away meanwhile", async () => {
  const asked: string[] = [];
  let there = true;
  let first = () => {};
  await withLists(
    {
      subscribe: () => () => {},
      repos: () => (there ? [repo(LIST, [entry("two"), entry("three")])] : []),
      install: (_list: string, id: string) => {
        asked.push(id);
        return new Promise<void>((done) => (first = done));
      },
    },
    async () => {
      await press(get("two"));
      await press(get("three"));
      await wait(20);
      there = false;
      first();
      await wait(1100);
      assert.deepEqual(asked, ["two"]);
    },
  );
});

const plain = (id: string) =>
  rememberPendingAddon(id, `https://${id}.test/manifest.json`, {
    id,
    name: `Add-on ${id}`,
    version: "1",
    description: "d",
    resources: ["stream"],
    types: ["movie"],
    catalogs: [],
    behaviorHints: { configurable: false },
  });
const said = () => $(".ab-top-acts")!.textContent!;

test("a removal asked for on one Stremio add-on is not ready to go on the next one opened", () =>
  page(async () => {
    const before = globalThis.fetch;
    globalThis.fetch = window.fetch = (async (url: string) => {
      const id = new URL(String(url)).host.split(".")[0]!;
      return Response.json({
        id,
        name: `Add-on ${id}`,
        version: "1",
        description: "d",
        resources: ["stream"],
        types: ["movie"],
        catalogs: [],
      });
    }) as never;
    try {
      const { installAddon } = await import("../src/lib/addon-store.ts");
      for (const id of ["one", "two"])
        await act(async () => void (await installAddon(id, `https://${id}.test/manifest.json`)));
      await act(async () =>
        window.dispatchEvent(
          new CustomEvent("harbor:addons-changed", { detail: { id: "two", installed: true } }),
        ),
      );
      await wait();
      const removal = () =>
        [...document.querySelectorAll<HTMLElement>(".ab-panel button")].find((one) =>
          /remove/i.test(one.textContent!),
        );
      await act(async () => view.openAddonDetail("one"));
      await wait();
      await press(removal());
      assert.match(removal()!.textContent!, /again/);
      await act(async () => view.openAddonDetail("two"));
      await wait();
      assert.match($(".ab-panel h2")!.textContent!, /two/);
      assert.doesNotMatch(removal()!.textContent!, /again/);
    } finally {
      globalThis.fetch = window.fetch = before;
    }
  }));

test("an add-on that could not be added is not said to be there", () =>
  page(async () => {
    plain("three");
    const before = globalThis.fetch;
    globalThis.fetch = window.fetch = (async () => new Response("{}", { status: 500 })) as never;
    try {
      await act(async () => view.openAddonDetail("three"));
      const idle = said();
      await press($(".ab-top-acts button"));
      await wait();
      await wait();
      assert.doesNotMatch(said(), /Installed|Added|Remove/);
      assert.ok(said() === idle || /again|failed/i.test(said()), said());
      assert.ok($(".ab-panel [role=alert]"), "and it says so");
    } finally {
      globalThis.fetch = window.fetch = before;
    }
  }));
