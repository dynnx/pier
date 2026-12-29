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
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AddonTest, Outcome } = await import("../src/views/addons/browse/addon-test.tsx");
const { About } = await import("../src/views/addons/browse/about.tsx");
const { InstalledList } = await import("../src/views/addons/studio/installed.tsx");
type Row = Parameters<typeof InstalledList>[0]["rows"][number];

let answer: (path: string) => Response | Promise<Response> = () =>
  Response.json({ streams: [] });
const setAnswer = (next: typeof answer) => {
  answer = next;
  globalThis.fetch = window.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return answer(decodeURIComponent(new URL(url).pathname));
  }) as typeof fetch;
};
const hash = "a".repeat(40);
const found = (name = "x 1080p") => Response.json({ streams: [{ name, title: name, infoHash: hash }] });

const row = (id: string, more: Partial<Row> = {}): Row => ({
  key: `stremio|${id}:https://${id}.example/secret/manifest.json`,
  name: id,
  covers: ["video"],
  family: "stremio",
  about: "What it is for.",
  on: true,
  remove: async () => {},
  addon: {
    manifest: { id, name: id, resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] },
    transportUrl: `https://${id}.example/secret/manifest.json`,
  },
  ...more,
});
const page = (children: React.ReactNode) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>{children}</ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
const text = () => document.body.textContent!.replace(/\s+/g, " ");
const press = (word: string) =>
  act(async () => {
    const one = [...document.querySelectorAll("button")].find(
      (button) => button.textContent!.trim() === word,
    );
    assert.ok(one, `no button ${word}`);
    one.click();
  });
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 100 && !ready(); i++) await act(() => wait(10));
  assert.ok(ready(), text());
};

test("the window says what was found, title by title, and what was not done", async () => {
  twoPeople("Pier");
  setAnswer((path) => (path.includes("tt0034583") ? Response.json({ streams: [] }) : found()));
  const close = await page(<AddonTest target={row("window")} on />);
  try {
    assert.match(text(), /Looks for well-known titles/);
    await press("Test");
    await until(() => text().includes("Tested"));
    assert.match(text(), /Good ?7 of 8 films, 7 streams, best 1080p, 0\.\d s per title/);
    assert.match(text(), /Pier only looked, it played nothing/);
    assert.equal(document.querySelectorAll(".ab-tested li").length, 8);
    assert.match(text(), /Casablanca ?Not found/);
    assert.ok(!text().includes("secret"));
  } finally {
    await close();
  }
});

test("a test goes on when the window is closed, and can be stopped", async () => {
  twoPeople("Pier");
  let asked = 0;
  setAnswer(() => {
    asked++;
    return new Promise(() => {});
  });
  const close = await page(<AddonTest target={row("slow")} on />);
  await press("Test");
  assert.match(text(), /Testing 1 of 8/);
  await close();
  const again = await page(<AddonTest target={row("slow")} on />);
  try {
    assert.match(text(), /Testing 1 of 8/);
    await press("Stop");
    await until(() => text().includes("Looks for well-known"));
    assert.ok(asked <= 2);
  } finally {
    await again();
  }
});

test("one that is off can't be tested, and one that needs a key is told so", async () => {
  twoPeople("Pier");
  setAnswer(() => new Response("", { status: 401 }));
  const off = await page(<AddonTest target={row("off")} on={false} />);
  assert.match(text(), /Turn it on to test it/);
  assert.equal(document.querySelector("button")!.disabled, true);
  await off();
  const close = await page(<AddonTest target={row("locked")} on />);
  try {
    await press("Test");
    await until(() => text().includes("Needs setup"));
    assert.match(text(), /It needs a key or an account first/);
  } finally {
    await close();
  }
});

test("the window of a free library has the test too", async () => {
  twoPeople("Pier");
  const close = await page(
    <About
      thing={
        {
          key: "free|gutendex",
          mine: { ...row("Library"), key: "free|gutendex", langs: [], at: 0, covers: ["books"] },
        } as never
      }
      hasList={() => false}
      onList={() => {}}
    />,
  );
  try {
    assert.match(text(), /Check it works/);
  } finally {
    await close();
  }
});

test("the page tests every add-on that is on, and can put the best first", async () => {
  twoPeople("Pier");
  setAnswer((path) => Response.json({ path }));
  globalThis.fetch = window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("offline.example")) throw new Error("must not be asked");
    if (url.includes("alpha.example")) return Response.json({ streams: [] });
    return found();
  }) as typeof fetch;
  const rows = [row("alpha"), row("offline", { on: false }), row("beta")];
  const close = await page(
    <InstalledList rows={rows} filter={null} search="" onFindMore={null} />,
  );
  const names = () =>
    [...document.querySelectorAll(".ab-row-text b")].map((one) => one.textContent);
  try {
    assert.ok(!text().includes("Best first"));
    await press("Test all");
    await until(() => text().includes("Not working") && text().includes("Good · 8 of 8 films"));
    await until(() => text().includes("Test all"));
    assert.deepEqual(names(), ["alpha", "offline", "beta"]);
    await press("Best first");
    assert.deepEqual(names(), ["beta", "alpha", "offline"]);
    assert.match(text(), /What it is for/, "the one that was off keeps its own line");
  } finally {
    await close();
  }
});

test("a damaged result does not take the window down", async () => {
  twoPeople("Pier");
  setAnswer(() => found());
  const close = await page(<AddonTest target={row("hurt")} on />);
  await press("Test");
  await until(() => text().includes("Tested"));
  await close();
  const { TESTS_KEY } = await import("../src/lib/addons-store/tester/store.ts");
  const saved = JSON.parse(localStorage.getItem(TESTS_KEY)!) as Record<string, object>;
  for (const key of Object.keys(saved)) saved[key] = { ...saved[key], catalog: {}, langs: 5 };
  localStorage.setItem(TESTS_KEY, JSON.stringify(saved));
  const store = (await import("../src/lib/addons-store/tester/store.ts?hurt" as string)) as {
    testResult: (key: string) => Parameters<typeof Outcome>[0]["result"];
  };
  const again = await page(<Outcome result={store.testResult(row("hurt").key)} />);
  try {
    assert.match(text(), /Good ?8 of 8 films/);
  } finally {
    await again();
  }
});

test("each part of the line stands by itself, so Arabic does not mix them", async () => {
  twoPeople("Pier");
  setAnswer(() => found("x 4K"));
  const close = await page(<AddonTest target={row("parts")} on />);
  try {
    await press("Test");
    await until(() => text().includes("Tested"));
    const parts = (at: string) =>
      [...document.querySelectorAll(`${at} bdi`)].map((one) => one.textContent);
    const line = parts(".ab-verdict");
    assert.deepEqual(line.slice(0, 3), ["8 of 8 films", "8 streams", "best 4K"]);
    assert.match(line[3]!, /^0\.\d s per title$/);
    const first = parts(".ab-tested li:first-child span");
    assert.deepEqual(first.slice(0, 2), ["1 stream", "4K"]);
    assert.match(first.at(-1)!, /^0\.\d s$/);
    assert.match(text(), /8 of 8 films, 8 streams, best 4K, 0\.\d s per title/);
  } finally {
    await close();
  }
});
