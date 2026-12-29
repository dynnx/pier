import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, type ReactNode } from "react";
import ts from "typescript";
import type { Settings } from "../src/lib/settings/types";

// The icons come in through Vite, which isn't here.
const ICONS = new URL("../src/views/settings/set-icon.tsx", import.meta.url).href;
const LETTERBOXD = new URL("../src/lib/stremboxd/client.ts", import.meta.url);
registerHooks({
  // Pictures come in through Vite too.
  resolve: (what, context, next) =>
    /\.(svg|png|webp)\?url$/.test(what)
      ? { url: "data:text/javascript,export default ''", shortCircuit: true }
      : next(what, context),
  load: (url, context, next) => {
    if (url === ICONS)
      return {
        format: "module",
        shortCircuit: true,
        source: "export const SetIcon = () => null; export const setIconComponent = () => SetIcon;",
      };
    // Node takes types away, but this file has fields declared in a constructor. It asks through the
    // global fetch here, so that the test can answer.
    if (url === LETTERBOXD.href)
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(
          readFileSync(LETTERBOXD, "utf8").replace(/^import \{ safeFetch as fetch \}.*$/m, ""),
          {
            compilerOptions: {
              module: ts.ModuleKind.ESNext,
              target: ts.ScriptTarget.ES2022,
            },
          },
        ).outputText,
      };
    return next(url, context);
  },
});

const tick = () => new Promise((done) => setTimeout(done, 0));

/** Shows one page of Settings; `native` answers the app's own commands. */
async function open(
  page: () => Promise<ReactNode>,
  saved: Partial<Settings>,
  native: (name: string, args: Record<string, unknown>) => unknown,
  net: (url: string) => Promise<Response> = () => Promise.reject(new TypeError("offline")),
) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost",
    pretendToBeVisual: true,
  });
  const w = dom.window as unknown as Window & typeof globalThis;
  Object.assign(w, {
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    __TAURI_INTERNALS__: {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback: () => 1,
      invoke: async (name: string, args: Record<string, unknown>) => {
        // There is no settings file yet.
        const answer = name === "settings_read" ? null : native(name, args);
        if (answer === undefined) throw new Error(`no native: ${name}`);
        return answer;
      },
    },
  });
  w.Element.prototype.animate = () => ({ cancel() {} }) as Animation;
  const globals: Record<string, unknown> = {
    window: w,
    document: w.document,
    localStorage: w.localStorage,
    HTMLElement: w.HTMLElement,
    Element: w.Element,
    Node: w.Node,
    navigator: w.navigator,
    getComputedStyle: w.getComputedStyle.bind(w),
    requestAnimationFrame: (step: () => void) => setTimeout(step, 0),
    cancelAnimationFrame: clearTimeout,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    fetch: (url: string) => net(url),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const before = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  // Loaded with a window there: without one it does not hear typing.
  const { createRoot } = await import("react-dom/client");
  const { SettingsProvider, useSettings } = await import("../src/lib/settings");
  let now!: ReturnType<typeof useSettings>;
  const Watch = () => ((now = useSettings()), null);
  const root = createRoot(w.document.getElementById("root")!);
  const content = await page();
  await act(async () => {
    root.render(
      <SettingsProvider>
        <Watch />
        {content}
      </SettingsProvider>,
    );
    await tick();
  });
  await act(async () => now.update(saved));
  // Only from here on is a change saved, and there again after another profile was open.
  for (let i = 0; i < 100 && !localStorage.getItem("harbor.settings.shared"); i++)
    await act(async () => void (await tick()));
  return {
    settings: () => now.settings,
    change: (patch: Partial<Settings>) => now.update(patch),
    /** Opens a profile with settings of its own. */
    profile: (id: string) =>
      act(async () => {
        now.switchProfile(id, false);
        await tick();
      }),
    document: w.document,
    do: (step: () => void) =>
      act(async () => {
        step();
        await tick();
        await tick();
      }),
    async close() {
      await act(async () => root.unmount());
      dom.window.close();
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

test("two shaders downloaded at the same time are both kept", async () => {
  const waiting: Record<string, (dir: string) => void> = {};
  const app = await open(
    async () => {
      const { ShaderLibraryModal } =
        await import("../src/views/settings/shaders-panel/shader-library-modal");
      return <ShaderLibraryModal open onClose={() => {}} />;
    },
    {},
    (name, args) =>
      name === "shader_download"
        ? new Promise<string>((done) => (waiting[String(args.id)] = done))
        : undefined,
  );
  try {
    const buttons = [...app.document.querySelectorAll("button")].filter((b) =>
      /Download shader/.test(b.textContent ?? ""),
    );
    assert.ok(buttons.length > 1);
    await app.do(() => buttons[0].click());
    await app.do(() => buttons[1].click());
    const ids = Object.keys(waiting);
    assert.equal(ids.length, 2);
    for (const id of ids) await app.do(() => waiting[id](`/shaders/${id}`));
    const kept = app.settings().playerShaders ?? {};
    assert.deepEqual(
      ids.map((id) => [kept[id]?.dir, kept[id]?.enabled]),
      ids.map((id) => [`/shaders/${id}`, true]),
    );
  } finally {
    await app.close();
  }
});

test("signing in to Letterboxd keeps what was changed meanwhile, and the address of the new name", async () => {
  const { buildStremboxdConfig } = await import("../src/lib/stremboxd/settings-helper");
  const { DEFAULT } = await import("../src/lib/settings/defaults");
  const old = {
    ...DEFAULT.letterboxd,
    enabled: true,
    mode: "full" as const,
    username: "sam",
  };
  let answer!: (response: Response) => void;
  const app = await open(
    async () => {
      const { LetterboxdPanel } = await import("../src/views/settings/letterboxd-panel");
      const { LetterboxdProvider } = await import("../src/lib/stremboxd/provider");
      return (
        <LetterboxdProvider>
          <LetterboxdPanel />
        </LetterboxdProvider>
      );
    },
    { letterboxd: { ...old, encodedConfig: buildStremboxdConfig(old) } },
    () => undefined,
    (url) =>
      url.endsWith("/auth/login")
        ? new Promise((done) => (answer = done))
        : Promise.reject(new TypeError("offline")),
  );
  try {
    const fields = () =>
      [...app.document.querySelectorAll("input")].filter((field) =>
        /text|password/.test(field.type),
      );
    const type = (field: Element | null, text: string) => {
      const set = Object.getOwnPropertyDescriptor(
        app.document.defaultView!.HTMLInputElement.prototype,
        "value",
      )!.set!;
      return app.do(() => {
        set.call(field, text);
        field!.dispatchEvent(
          new (app.document.defaultView as any).Event("input", {
            bubbles: true,
          }),
        );
      });
    };
    await type(fields()[0], "robin");
    await type(
      fields().find((field) => field.type === "password")!,
      "made-up",
    );
    const connect = [...app.document.querySelectorAll("button")].find(
      (b) => b.textContent === "Connect",
    )!;
    await app.do(() => connect.click());
    assert.ok(answer, "it asks the server");
    const before = app.settings().letterboxd.showRatingsOnPosters;
    const rating = [...app.document.querySelectorAll("button")].find((b) =>
      b.textContent!.startsWith("Show my rating on movie posters"),
    )!;
    await app.do(() => rating.click());
    assert.equal(app.settings().letterboxd.showRatingsOnPosters, !before);
    await app.do(() =>
      answer(
        Response.json({
          userToken: "t",
          user: { id: "1", username: "robin", displayName: null },
        }),
      ),
    );
    const { letterboxd } = app.settings();
    assert.equal(letterboxd.username, "robin");
    assert.equal(letterboxd.showRatingsOnPosters, !before, "the switch stays as it was put");
    assert.equal(letterboxd.encodedConfig, buildStremboxdConfig(letterboxd));
  } finally {
    await app.close();
  }
});

/** The Letterboxd page in Public mode, with one request that waits until the test answers it. */
async function openLetterboxd(waits: (url: string) => boolean) {
  const { DEFAULT } = await import("../src/lib/settings/defaults");
  let answer: ((response: Response) => void) | undefined;
  const app = await open(
    async () => {
      const { LetterboxdPanel } = await import("../src/views/settings/letterboxd-panel");
      const { LetterboxdProvider } = await import("../src/lib/stremboxd/provider");
      return (
        <LetterboxdProvider>
          <LetterboxdPanel />
        </LetterboxdProvider>
      );
    },
    {},
    () => undefined,
    (url) =>
      waits(url)
        ? new Promise((done) => (answer = done))
        : Promise.reject(new TypeError("offline")),
  );
  await app.profile("p_aa_aa");
  await app.profile("p_bb_bb");
  const page = (username: string) =>
    app.do(() =>
      app.change({
        letterboxd: {
          ...DEFAULT.letterboxd,
          enabled: true,
          mode: "public",
          username,
        },
      }),
    );
  await page("robin");
  await app.profile("p_aa_aa");
  await page("sam");
  return {
    ...app,
    fill: (field: Element, text: string) =>
      app.do(() => {
        const w = app.document.defaultView as any;
        Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value")!.set!.call(
          field,
          text,
        );
        field.dispatchEvent(new w.Event("input", { bubbles: true }));
      }),
    press: (name: string) =>
      app.do(() =>
        [...app.document.querySelectorAll("button")].find((b) => b.textContent === name)!.click(),
      ),
    answer: async (body: object) => {
      assert.ok(answer, "it asks the server");
      await app.do(() => answer!(Response.json(body)));
    },
    texts: () =>
      [...app.document.querySelectorAll("input")].filter((field) => field.type === "text"),
  };
}

const CATALOGS = {
  id: "community.stremboxd",
  catalogs: [{ id: "letterboxd-watchlist" }],
};
const LIST = { id: "9", name: "Sam's list", owner: "sam", filmCount: 3 };

for (const switched of [false, true]) {
  const who = switched ? "is not given to the profile opened meanwhile" : "is kept";

  test(`a Letterboxd name that was checked ${who}`, async () => {
    const app = await openLetterboxd((url) => url.includes("manifest.json"));
    try {
      await app.fill(app.texts()[0], "samantha");
      await app.press("Connect");
      if (switched) await app.profile("p_bb_bb");
      await app.answer(CATALOGS);
      assert.equal(app.settings().letterboxd.username, switched ? "robin" : "samantha");
      if (!switched) return;
      await app.profile("p_aa_aa");
      assert.equal(app.settings().letterboxd.username, "sam");
    } finally {
      await app.close();
    }
  });

  test(`a Letterboxd list that was looked up ${who}`, async () => {
    const app = await openLetterboxd((url) => url.endsWith("/auth/resolve-list-public"));
    try {
      await app.fill(app.texts().at(-1)!, "letterboxd.com/sam/list/one");
      await app.press("Add");
      if (switched) await app.profile("p_bb_bb");
      await app.answer(LIST);
      const names = app.settings().letterboxd.listRefs.map((one) => one.name);
      assert.deepEqual(names, switched ? [] : ["Sam's list"]);
    } finally {
      await app.close();
    }
  });
}

for (const switched of [false, true]) {
  const what = switched
    ? "is not given to the profile opened meanwhile"
    : "keeps what was added while the window was open";
  test(`a screensaver ${what}`, async () => {
    let choose!: (paths: string[]) => void;
    const app = await open(
      async () => {
        const { ScreensaverMediaManager } =
          await import("../src/views/settings/theme-panel/screensaver-media");
        return <ScreensaverMediaManager />;
      },
      {},
      (name) =>
        name === "plugin:dialog|open"
          ? new Promise<string[]>((done) => (choose = done))
          : undefined,
    );
    try {
      await app.profile("p_cc_cc");
      const { newScreensaverMedia } = await import("../src/lib/screensaver/media");
      const add = [...app.document.querySelectorAll("button")].find((b) =>
        b.textContent!.startsWith("Add video"),
      )!;
      await app.do(() => add.click());
      assert.ok(choose, "it asks for a file");
      const other = newScreensaverMedia("/films/sea.mp4")!;
      if (switched) {
        localStorage.setItem(
          "harbor.profiles.v1",
          JSON.stringify({
            activeId: "p_dd_dd",
            profiles: [{ id: "p_dd_dd", isPrimary: true }],
          }),
        );
        await app.profile("p_dd_dd");
      }
      await app.do(() => app.change({ screensaverMedia: [other], screensaverMediaId: other.id }));
      await app.do(() => choose(["/films/sky.mp4"]));
      const { screensaverMedia, screensaverMediaId } = app.settings();
      assert.deepEqual(
        screensaverMedia.map((one) => one.path),
        switched ? ["/films/sea.mp4"] : ["/films/sea.mp4", "/films/sky.mp4"],
      );
      assert.equal(screensaverMediaId, other.id);
    } finally {
      await app.close();
    }
  });
}

type App = Awaited<ReturnType<typeof open>>;

/** Somebody else opens their own profile. */
async function openSams(app: App) {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: "p_dd_dd",
      profiles: [{ id: "p_dd_dd", isPrimary: true }],
    }),
  );
  await app.profile("p_dd_dd");
}

const button = (app: App, text: RegExp) =>
  [...app.document.querySelectorAll("button")].filter((b) => text.test(b.textContent ?? ""));

/** The real Shaders page; `native` says what a download and a look in the folder answer. */
const openShaders = (saved: Partial<Settings>, native: (name: string, id: string) => unknown) =>
  open(
    async () => {
      const { ShadersPanel } = await import("../src/views/settings/shaders-panel");
      return <ShadersPanel />;
    },
    saved,
    (name, args) => native(name, String(args?.id)) ?? null,
  );

test("the Shaders page keeps two shaders that download at the same time", async () => {
  const waiting: Record<string, (dir: string) => void> = {};
  const app = await openShaders({}, (name, id) =>
    name === "shader_download" ? new Promise<string>((done) => (waiting[id] = done)) : null,
  );
  try {
    const [one, two] = button(app, /^Download shader/);
    await app.do(() => one.click());
    await app.do(() => two.click());
    const ids = Object.keys(waiting);
    assert.equal(ids.length, 2);
    for (const id of ids) await app.do(() => waiting[id](`/shaders/${id}`));
    const kept = app.settings().playerShaders ?? {};
    assert.deepEqual(
      ids.map((id) => [kept[id]?.dir, kept[id]?.enabled]),
      ids.map((id) => [`/shaders/${id}`, true]),
    );
  } finally {
    await app.close();
  }
});

test("a shader switched off while it, or another one, is fetched stays off", async () => {
  const waiting: Record<string, (dir: string) => void> = {};
  const app = await openShaders(
    { playerShaders: { fsrcnnx: { enabled: true, dir: "/old" } } },
    (name, id) =>
      name === "shader_download" ? new Promise<string>((done) => (waiting[id] = done)) : null,
  );
  try {
    await app.do(() =>
      button(app, /^Re-download/)
        .at(-1)!
        .click(),
    );
    await app.do(() => button(app, /^Download shader/)[0].click());
    const other = Object.keys(waiting).find((id) => id !== "fsrcnnx")!;
    assert.ok(waiting.fsrcnnx && other, "both are being fetched");
    const off = [...app.document.querySelectorAll<HTMLElement>('[role="switch"]')].filter(
      (one) => one.getAttribute("aria-checked") === "true",
    );
    assert.equal(off.length, 1);
    await app.do(() => off[0].click());
    assert.equal(app.settings().playerShaders?.fsrcnnx?.enabled, false);
    await app.do(() => waiting[other]("/other"));
    await app.do(() => waiting.fsrcnnx("/new"));
    const { playerShaders } = app.settings();
    assert.deepEqual(playerShaders?.fsrcnnx, { enabled: false, dir: "/new" });
    assert.equal(playerShaders?.[other]?.enabled, true);
  } finally {
    await app.close();
  }
});

test("looking for shaders in the folder keeps one that was downloaded meanwhile", async () => {
  const looks: Array<{ id: string; answer: (dir: string | null) => void }> = [];
  const app = await openShaders({}, (name, id) =>
    name === "shader_download"
      ? `/shaders/${id}`
      : name === "shader_dir"
        ? new Promise((answer) => looks.push({ id, answer }))
        : null,
  );
  try {
    await app.do(() => button(app, /^Download shader/)[0].click());
    const [mine] = Object.keys(app.settings().playerShaders ?? {});
    assert.ok(mine);
    let found = "";
    for (let i = 0; i < looks.length; i++) {
      if (!found && looks[i].id !== mine) found = looks[i].id;
      await app.do(() => looks[i].answer(looks[i].id === found ? "/found" : null));
    }
    const { playerShaders } = app.settings();
    assert.deepEqual(playerShaders?.[mine], {
      enabled: true,
      dir: `/shaders/${mine}`,
    });
    assert.deepEqual(playerShaders?.[found], { enabled: false, dir: "/found" });
  } finally {
    await app.close();
  }
});

test("a shader is not given to the profile opened while it downloads", async () => {
  let done!: (dir: string) => void;
  const app = await openShaders({}, (name) =>
    name === "shader_download" ? new Promise<string>((answer) => (done = answer)) : null,
  );
  try {
    await app.do(() => button(app, /^Download shader/)[0].click());
    await openSams(app);
    await app.do(() => done("/new"));
    assert.deepEqual(app.settings().playerShaders ?? {}, {});
  } finally {
    await app.close();
  }
});

for (const switched of [false, true])
  test(`Anime4K fetched again ${switched ? "leaves the profile opened meanwhile alone" : "keeps the preset picked meanwhile"}`, async () => {
    const { anime4kChain } = await import("../src/lib/player/anime4k-modes");
    let done!: (dir: string) => void;
    const app = await openShaders({ playerAnime4k: true, playerAnime4kFolder: "/old" }, (name) =>
      name === "anime4k_download"
        ? new Promise<string>((answer) => (done = answer))
        : name === "anime4k_dir"
          ? "/old"
          : null,
    );
    try {
      await app.do(() => button(app, /^Re-download/)[0].click());
      assert.ok(done, "it is being fetched");
      if (switched) await openSams(app);
      else await app.do(() => button(app, /^Performance/)[0].click());
      const before = app.settings();
      await app.do(() => done("/new"));
      const { playerAnime4kFolder, playerAnime4kShaders, playerAnime4kTier } = app.settings();
      if (switched) {
        assert.equal(playerAnime4kFolder, before.playerAnime4kFolder);
        assert.deepEqual(playerAnime4kShaders, before.playerAnime4kShaders);
      } else {
        assert.equal(playerAnime4kTier, "fast");
        assert.equal(playerAnime4kFolder, "/new");
        assert.deepEqual(playerAnime4kShaders, anime4kChain("/new", "A", "fast"));
      }
    } finally {
      await app.close();
    }
  });

for (const [list, add, end] of [
  ["customGlslShaders", /^Add Shader/, "glsl"],
  ["customMpvScripts", /^Add Script/, "lua"],
] as const)
  for (const switched of [false, true])
    test(`${list}: a chosen file ${switched ? "is not given to the profile opened meanwhile" : "keeps what changed while the window was open"}`, async () => {
      const file = (name: string, enabled = true) => ({
        id: name,
        name: `${name}.${end}`,
        path: `/files/${name}.${end}`,
        enabled,
      });
      let choose!: (paths: string[]) => void;
      const app = await open(
        async () => {
          const { AdvancedMpvSection } = await import("../src/views/settings/mpv-panel/advanced");
          const { SettingsActiveContext } = await import("../src/views/settings/shared");
          return (
            <SettingsActiveContext.Provider value={{ setActive() {}, openPage() {} }}>
              <AdvancedMpvSection />
            </SettingsActiveContext.Provider>
          );
        },
        { playerEngine: "mpv", [list]: [file("a")] },
        (name) =>
          name === "plugin:dialog|open"
            ? new Promise<string[]>((answer) => (choose = answer))
            : true,
      );
      try {
        await app.do(() => button(app, add)[0].click());
        assert.ok(choose, "it asks for a file");
        if (switched) await openSams(app);
        else await app.do(() => app.change({ [list]: [file("a", false), file("b")] }));
        await app.do(() => choose([file("b").path, file("c").path]));
        assert.deepEqual(
          app.settings()[list]?.map((one) => [one.name, one.enabled]),
          switched
            ? [[`a.${end}`, true]] // a profile without settings starts with those of the others
            : [
                [`a.${end}`, false],
                [`b.${end}`, true],
                [`c.${end}`, true],
              ],
        );
      } finally {
        await app.close();
      }
    });
