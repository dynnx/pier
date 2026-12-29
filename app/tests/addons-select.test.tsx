import assert from "node:assert/strict";
import test from "node:test";
import { useState } from "react";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { KindAdapter, PluginView, RepoView } from "../src/lib/plugins/types.ts";

class Watch {
  constructor(private readonly tell: (seen: object[]) => void) {}
  observe(target: Element) {
    queueMicrotask(() =>
      this.tell([{ target, isIntersecting: true, contentRect: { width: 1200, height: 800 } }]),
    );
  }
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watch, IntersectionObserver: Watch });
Object.assign(window, { ResizeObserver: Watch, IntersectionObserver: Watch });
// React's development build keeps a timing of every render, and hundreds of rows make too many.
performance.measure = (() => undefined) as never;
const internals = {
  invoke: async () => null,
  transformCallback: () => 1,
  unregisterCallback() {},
  metadata: {
    currentWindow: { label: "main" },
    currentWebview: { label: "main", windowLabel: "main" },
  },
};

const { InstalledList, useInstalledRows } =
  await import("../src/views/addons/studio/installed.tsx");
const { ReposSection } = await import("../src/views/addons/studio/repos-section.tsx");
const { InFront } = await import("../src/views/addons/browse/living.tsx");
const { startTest } = await import("../src/lib/addons-store/tester/store.ts");
type Row = Parameters<typeof InstalledList>[0]["rows"][number];

const $ = <T extends HTMLElement = HTMLElement>(what: string) => document.querySelector<T>(what);
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)];
const press = (el: HTMLElement | null | undefined) =>
  act(async () => {
    assert.ok(el, "nothing to press");
    el.focus();
    el.click();
  });
const button = (words: string, within: ParentNode = document) =>
  [...within.querySelectorAll<HTMLElement>("button")].find(
    (one) => one.textContent!.trim() === words,
  );
const tick = (name: string) => $(`[role="checkbox"][aria-label="${name}"]`);
const ticked = () =>
  all('[role="checkbox"][aria-checked="true"]').map((one) => one.getAttribute("aria-label"));
const dialog = () => $('[role="dialog"]');
const bar = () => $(".ab-select-bar");
const escape = () =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
/** The dialog takes a moment to go. */
const settle = () => wait(260);

let did: string[] = [];
const row = (id: string, more: Partial<Row> = {}): Row => ({
  key: `stream|${id}`,
  name: id,
  covers: ["video"],
  family: "script",
  on: true,
  setOn: () => {},
  open: () => did.push(`open ${id}`),
  remove: async () => {},
  ...more,
});

let shut = () => {};
let search = (_: string) => {};
let have: string[] = [];
let take = (_: string) => {};

/** The Installed page over a list that really loses what is removed. */
async function installed(first: Row[], work: () => Promise<void>) {
  did = [];
  twoPeople("Pier");
  function Page() {
    const [rows, setRows] = useState(first);
    const [query, setQuery] = useState("");
    search = setQuery;
    have = rows.map((one) => one.name);
    take = (name) => setRows((now) => now.filter((one) => one.name !== name));
    return (
      <InFront.Provider value>
        <InstalledList
          rows={rows.map((one) => ({
            ...one,
            remove: async () => {
              did.push(`remove ${one.name}`);
              await one.remove();
              take(one.name);
            },
          }))}
          filter={null}
          search={query}
          onFindMore={null}
          showToast={(kind, text) => did.push(`${kind} ${text}`)}
        />
      </InFront.Provider>
    );
  }
  const close = await mount(<Page />);
  shut = () => void close();
  await wait();
  try {
    await work();
  } finally {
    await close();
  }
}

test("outside of selecting nothing on the page has changed but the one button", () =>
  installed([row("a"), row("b")], async () => {
    assert.ok(button("Select"));
    assert.ok(!bar());
    assert.equal(all('[role="checkbox"]').length, 0);
    assert.equal(all('[role="switch"]').length, 2);
    await press($(".ab-hit"));
    assert.deepEqual(did, ["open a"]);
  }));

test("a row is ticked as a whole, by key too, and nothing opens", () =>
  installed([row("a"), row("b"), row("c")], async () => {
    await press(button("Select"));
    assert.equal(all('[role="switch"]').length, 0);
    assert.equal(all(".ab-dots").length, 0);
    assert.equal(tick("a")!.tagName, "BUTTON", "Enter and Space work on a button by themselves");
    await press(tick("a"));
    await press(tick("c"));
    assert.deepEqual(ticked(), ["a", "c"]);
    assert.match(bar()!.textContent!, /2 selected/);
    await press(tick("a"));
    assert.deepEqual(ticked(), ["c"]);
    assert.deepEqual(did, []);
  }));

test("Escape and Back leave selecting first, and Cancel does too", () =>
  installed([row("a")], async () => {
    const { consumeBack } = await import("../src/lib/back-intercept.ts");
    assert.equal(consumeBack(), false);
    await press(button("Select"));
    await press(tick("a"));
    await act(async () => assert.equal(consumeBack(), true));
    assert.ok(!bar());
    await press(button("Select"));
    assert.deepEqual(ticked(), [], "it starts empty");
    await escape();
    assert.ok(!bar());
    assert.equal(document.activeElement, button("Select"));
    await press(button("Select"));
    await press(button("Cancel", bar()!));
    assert.ok(!bar());
    assert.equal(consumeBack(), false);
  }));

test("Delete asks once with the names, starts on Cancel, and then deletes one after another", () =>
  installed(
    ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => row(id)),
    async () => {
      await press(button("Select"));
      assert.ok(button("Delete", bar()!)!.hasAttribute("aria-disabled"));
      await press(button("Delete", bar()!));
      assert.ok(!dialog(), "nothing is ticked");
      await press(button("Select all"));
      await press(tick("h"));
      await press(button("Delete", bar()!));
      assert.match(dialog()!.textContent!, /Delete 7 add-ons\?/);
      assert.match(dialog()!.textContent!, /a.*b.*c.*d.*e/);
      assert.match(dialog()!.textContent!, /and 2 more/);
      assert.equal(document.activeElement, button("Cancel", dialog()!));
      await press(button("Cancel", dialog()!));
      await settle();
      assert.ok(!dialog());
      assert.equal(ticked().length, 7, "Cancel keeps the ticks");
      assert.deepEqual(did, []);
      await press(button("Delete", bar()!));
      await escape();
      await settle();
      assert.ok(!dialog() && bar(), "Escape only closes the question");
      await press(button("Delete", bar()!));
      await press(button("Delete", dialog()!));
      await settle();
      assert.deepEqual(did, [
        ...["a", "b", "c", "d", "e", "f", "g"].map((id) => `remove ${id}`),
        "ok Deleted 7 add-ons",
      ]);
      assert.deepEqual(have, ["h"]);
      assert.ok(!bar());
    },
  ));

test("one is one", () =>
  installed([row("a"), row("b")], async () => {
    await press(button("Select"));
    await press(tick("b"));
    await press(button("Delete", bar()!));
    assert.match(dialog()!.textContent!, /Delete 1 add-on\?/);
    await press(button("Delete", dialog()!));
    await settle();
    assert.deepEqual(did, ["remove b", "ok Deleted 1 add-on"]);
  }));

test("two of one name can be told apart in the question", () =>
  installed(
    [
      row("one", { name: "Torrentio", at: "a.example" }),
      row("two", { name: "Torrentio", at: "b.example" }),
      row("three", { at: "c.example" }),
    ],
    async () => {
      await press(button("Select"));
      await press(button("Select all"));
      await press(button("Delete", bar()!));
      const said = dialog()!.textContent!;
      assert.match(said, /a\.example.*b\.example/);
      assert.ok(!said.includes("c.example"));
    },
  ));

test("a search keeps the ticks; the count and the question say what is hidden", () =>
  installed([row("apple"), row("pear"), row("plum")], async () => {
    await press(button("Select"));
    await press(tick("apple"));
    await act(async () => search("p"));
    await act(async () => search("pl"));
    // "apple" has a "pl" as well, "pear" has not.
    await act(async () => search("plum"));
    await press(button("Select all"));
    assert.match(bar()!.textContent!, /2 selected/);
    assert.match(bar()!.textContent!, /Not shown: 1/);
    await press(button("Delete", bar()!));
    assert.match(dialog()!.textContent!, /Delete 2 add-ons\?/);
    assert.match(dialog()!.textContent!, /Hidden by your search or filter: 1/);
    await press(button("Delete", dialog()!));
    await settle();
    assert.deepEqual(have, ["pear"]);
  }));

test("what fails stays, stays ticked and is named with the reason", () => {
  const broken = async () => {
    throw new Error("The disk is full");
  };
  return installed([row("a", { remove: broken }), row("b"), row("c")], async () => {
    await press(button("Select"));
    await press(button("Select all"));
    await press(button("Delete", bar()!));
    await press(button("Delete", dialog()!));
    await settle();
    assert.deepEqual(have, ["a"]);
    assert.deepEqual(ticked(), ["a"]);
    assert.match($(".ab-select-bar")!.textContent!, /1 selected/);
    const said = $('.ab-select-problem[role="alert"]')!.textContent!;
    assert.match(said, /a.*The disk is full/);
    assert.ok(did.includes("ok Deleted 2 add-ons"));
  });
});

test("one that is not on the page any more is still taken off", async () => {
  let go = () => {};
  const slow = () => new Promise<void>((done) => (go = done));
  await installed([row("a", { remove: slow }), row("b"), row("c")], async () => {
    await press(button("Select"));
    await press(button("Select all"));
    await press(button("Delete", bar()!));
    await press(button("Delete", dialog()!));
    assert.match(bar()!.textContent!, /Deleting 1 of 3/);
    await press(tick("c"));
    assert.equal(did.filter((one) => one.startsWith("open")).length, 0);
    await act(async () => take("b"));
    await act(async () => go());
    await settle();
    assert.deepEqual(did, ["remove a", "remove b", "remove c", "ok Deleted 3 add-ons"]);
    assert.ok(!bar());
  });
});

test("it can be stopped on the way: what is left stays, ticked", async () => {
  let go = () => {};
  const slow = () => new Promise<void>((done) => (go = done));
  await installed([row("a", { remove: slow }), row("b")], async () => {
    await press(button("Select"));
    await press(button("Select all"));
    await press(button("Delete", bar()!));
    await press(button("Delete", dialog()!));
    await press(button("Stop", bar()!));
    await act(async () => go());
    await settle();
    assert.deepEqual(did, ["remove a", "ok Deleted 1 add-on"]);
    assert.deepEqual(ticked(), ["b"]);
  });
});

test("a test that runs on one is stopped before it goes", async () => {
  await installed([row("a")], async () => {
    let stopped = false;
    const target = { key: "stream|a", name: "a", covers: ["video"], family: "script" } as never;
    void startTest(target, {
      probe: () =>
        ({
          titles: [{ title: "A film", kind: "films" }],
          lanes: 1,
          here: () => true,
          ask: (_: unknown, signal: AbortSignal) =>
            new Promise((_done, fail) =>
              signal.addEventListener("abort", () => fail(signal.reason)),
            ),
        }) as never,
      connected: async () => true,
      offline: () => false,
    }).then((end) => (stopped = end === "stopped"));
    await press(button("Select"));
    await press(tick("a"));
    await press(button("Delete", bar()!));
    await press(button("Delete", dialog()!));
    await settle();
    assert.equal(stopped, true);
  });
});

test("closing the page in the middle does not leave the rest half done or run it twice", async () => {
  let go = () => {};
  const slow = () => new Promise<void>((done) => (go = done));
  await installed([row("a", { remove: slow }), row("b")], async () => {
    await press(button("Select"));
    await press(button("Select all"));
    await press(button("Delete", bar()!));
    await press(button("Delete", dialog()!));
    await act(async () => shut());
    go();
    await wait(50);
    assert.deepEqual(did, ["remove a", "remove b", "ok Deleted 2 add-ons"]);
  });
});

test("a hundred and fifty are ticked and deleted, one at a time", async () => {
  let working = 0;
  let most = 0;
  const many = Array.from({ length: 150 }, (_, n) =>
    row(`n${n}`, {
      remove: async () => {
        most = Math.max(most, ++working);
        await null;
        working--;
      },
    }),
  );
  await installed(many, async () => {
    await press(button("Select"));
    await press(button("Select all"));
    assert.match(bar()!.textContent!, /150 selected/);
    await press(button("Delete", bar()!));
    assert.match(dialog()!.textContent!, /and 145 more/);
    await press(button("Delete", dialog()!));
    for (let i = 0; i < 100 && have.length; i++) await wait(50);
    assert.equal(have.length, 0);
    assert.equal(most, 1);
  });
});

test("the address of a Stremio add-on, which can hold a password, is never said", async () => {
  twoPeople("Pier");
  let rows: Row[] = [];
  const addon = {
    transportUrl: "https://a.example/secret-key/manifest.json",
    manifest: { id: "a", name: "A", types: ["movie"], resources: ["stream"] },
    flags: {},
  } as never;
  function Page() {
    rows = useInstalledRows([addon], [], {
      onRemoveAddon: async (_, quiet) => !quiet,
    } as never);
    return null;
  }
  await (
    await mount(<Page />)
  )();
  assert.equal(rows[0]!.at, "a.example");
  await assert.rejects(rows[0]!.removeQuietly!(), "one of several says so when it stays");
});

// ───────── Your lists ─────────

const plugin = (id: string, repoUrl: string) => ({ id, repoUrl }) as PluginView;
const list = (
  name: string,
  url: string,
  own: string[],
  more: Partial<RepoView> = {},
  fail = "",
) => {
  const adapter = {
    kind: "stream",
    plugins: () => own.map((id) => plugin(id, url)),
    refreshRepo: async () => {},
    removeRepo: async (at: string) => {
      did.push(`drop ${at}`);
      if (fail) throw new Error(fail);
      gone(at);
    },
  } as unknown as KindAdapter;
  const repo: RepoView = {
    kind: "stream",
    url,
    name,
    host: new URL(url).host,
    format: "provider-script",
    entries: [],
    // Not what goes with it: another list can have put the same add-ons there.
    installedCount: 99,
    updates: 0,
    checkedAt: 1,
    error: null,
    loading: false,
    foreign: null,
    ...more,
  };
  return { repo, adapter };
};
let gone = (_: string) => {};

async function lists(
  first: ReturnType<typeof list>[],
  work: () => Promise<void>,
  stremioCount = 0,
) {
  did = [];
  Object.assign(window, { __TAURI_INTERNALS__: internals });
  twoPeople("Pier");
  function Page() {
    const [repos, setRepos] = useState(first);
    const [query, setQuery] = useState("");
    search = setQuery;
    have = repos.map(({ repo }) => repo.url);
    gone = (url) => setRepos((now) => now.filter(({ repo }) => repo.url !== url));
    return (
      <InFront.Provider value>
        <ReposSection
          repos={repos}
          query={query}
          stremioCount={stremioCount}
          onAdd={() => {}}
          onStremio={() => {}}
          onSiteSettings={() => {}}
          onUpdateSite={async () => {}}
          onList={(key) => did.push(`list ${key}`)}
          showToast={(kind, text) => did.push(`${kind} ${text}`)}
        />
      </InFront.Provider>
    );
  }
  const close = await mount(<Page />);
  await wait();
  try {
    await work();
  } finally {
    await close();
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  }
}

const HEAD = "https://raw.test/yoru/repo/HEAD/index.json";
const MAIN = "https://raw.test/yoru/repo/refs/heads/main/index.json";

test("lists: the question says what goes with them, and two of one name are told apart", () =>
  lists(
    [
      list("Yoru's Repo", HEAD, ["a", "b", "c"]),
      list("Yoru's Repo", MAIN, []),
      list("Other", "https://other.test/index.json", ["d"]),
    ],
    async () => {
      await press(button("Select"));
      const doubles = all(".ab-tile").filter((one) => /Yoru/.test(one.textContent!));
      assert.match(doubles[0]!.textContent!, /yoru\/repo\/HEAD/);
      assert.match(doubles[1]!.textContent!, /refs\/heads\/main/);
      await press(doubles[0]!.querySelector<HTMLElement>('[role="checkbox"]'));
      await press(doubles[1]!.querySelector<HTMLElement>('[role="checkbox"]'));
      assert.deepEqual(did, [], "no list opens");
      await press(button("Delete", bar()!));
      const said = dialog()!.textContent!;
      assert.match(said, /Delete 2 lists and the 3 add-ons installed from them\?/);
      assert.match(said, /raw\.test\/yoru\/repo\/HEAD\/index\.json/);
      assert.match(said, /raw\.test\/yoru\/repo\/refs\/heads\/main\/index\.json/);
      await press(button("Delete", dialog()!));
      await settle();
      assert.deepEqual(did, [`drop ${HEAD}`, `drop ${MAIN}`, "ok Deleted 2 lists"]);
      assert.deepEqual(have, ["https://other.test/index.json"]);
    },
  ));

test("lists: singular and plural, and nothing is claimed when nothing goes with them", () =>
  lists(
    [
      list("One", "https://one.test/i.json", ["a"]),
      list("Two", "https://two.test/i.json", ["b", "c"]),
      list("Bare", "https://bare.test/i.json", []),
    ],
    async () => {
      const ask = async (...names: string[]) => {
        await press(button("Select"));
        for (const name of names) await press(tick(name));
        await press(button("Delete", bar()!));
        const said = dialog()!.querySelector("h2")!.textContent;
        await press(button("Cancel", dialog()!));
        await settle();
        await press(button("Cancel", bar()!));
        return said;
      };
      assert.equal(await ask("One"), "Delete 1 list and the 1 add-on installed from it?");
      assert.equal(await ask("Two"), "Delete 1 list and the 2 add-ons installed from it?");
      assert.equal(await ask("Bare"), "Delete 1 list?");
      assert.equal(
        await ask("One", "Bare"),
        "Delete 2 lists and the 1 add-on installed from them?",
      );
    },
  ));

test("lists: the tile of the Stremio add-ons is no list and can't be ticked", () =>
  lists(
    [list("One", "https://one.test/i.json", [])],
    async () => {
      await press(button("Select"));
      assert.equal(all('[role="checkbox"]').length, 1);
      await press(button("Select all"));
      assert.match(bar()!.textContent!, /1 selected/);
    },
    2,
  ));

test("lists: one that fails stays ticked and is named", () =>
  lists(
    [
      list("One", "https://one.test/i.json", [], {}, "The disk is full"),
      list("Two", "https://two.test/i.json", []),
    ],
    async () => {
      await press(button("Select"));
      await press(button("Select all"));
      await press(button("Delete", bar()!));
      await press(button("Delete", dialog()!));
      await settle();
      assert.deepEqual(have, ["https://one.test/i.json"]);
      assert.deepEqual(ticked(), ["One"]);
      assert.match($(".ab-select-problem")!.textContent!, /One.*The disk is full/);
    },
  ));

const startDelete = async () => {
  await press(button("Select"));
  await press(button("Select all"));
  await press(button("Delete", bar()!));
  await press(button("Delete", dialog()!));
};

test("a question that lost its add-on does not ask by itself later", () =>
  installed([row("a"), row("b")], async () => {
    await press(button("Select"));
    await press(tick("a"));
    await press(button("Delete", bar()!));
    assert.ok(dialog());
    await act(async () => take("a"));
    await settle();
    assert.ok(!dialog());
    await press(tick("b"));
    await settle();
    assert.ok(!dialog(), "a tick alone opens the question");
    await press(button("Delete", bar()!));
    assert.ok(dialog());
  }));

test("what one person picked is not picked for the next, nor for them when they are back", () =>
  installed([row("a"), row("b")], async () => {
    await press(button("Select"));
    await press(tick("a"));
    await press(button("Delete", bar()!));
    await open("Sam");
    await settle();
    assert.ok(!dialog());
    assert.ok(!bar());
    await open("Alex");
    await settle();
    assert.ok(!bar());
    await press(button("Select"));
    assert.deepEqual(ticked(), []);
    assert.deepEqual(did, []);
  }));

test("somebody else in the middle of it: the rest stays and they are told nothing", async () => {
  let go = () => {};
  const slow = () => new Promise<void>((done) => (go = done));
  await installed([row("a", { remove: slow }), row("b")], async () => {
    await startDelete();
    await open("Sam");
    await act(async () => go());
    await settle();
    assert.deepEqual(did, ["remove a"]);
    assert.ok(!bar());
  });
});

/** The Installed page, that can be left for another tab. */
async function leaving(rows: Row[], work: (show: (on: boolean) => Promise<void>) => Promise<void>) {
  did = [];
  twoPeople("Pier");
  let put = (_: boolean) => {};
  function Page() {
    const [on, setOn] = useState(true);
    put = setOn;
    return on ? (
      <InFront.Provider value>
        <InstalledList
          rows={rows}
          filter={null}
          search=""
          onFindMore={null}
          showToast={(kind, text) => did.push(`${kind} ${text}`)}
        />
      </InFront.Provider>
    ) : null;
  }
  const close = await mount(<Page />);
  await wait();
  try {
    await work((on) => act(async () => put(on)));
  } finally {
    await close();
  }
}

test("leaving the page in the middle: it is found again going, and can be stopped", async () => {
  let go = () => {};
  const slow = () => new Promise<void>((done) => (go = done));
  await leaving([row("a", { remove: slow }), row("b")], async (show) => {
    await startDelete();
    await show(false);
    await show(true);
    assert.match(bar()!.textContent!, /Deleting 1 of 2/);
    await press(button("Stop"));
    await act(async () => go());
    await settle();
    assert.deepEqual(ticked(), ["b"]);
  });
});

test("what goes wrong while the page is left is said there and on the page", async () => {
  let fail = (_: Error) => {};
  const slow = () => new Promise<void>((_, no) => (fail = no));
  await leaving([row("a", { remove: slow }), row("b")], async (show) => {
    await startDelete();
    await show(false);
    await act(async () => fail(new Error("The disk is full")));
    await settle();
    assert.deepEqual(did, ["ok Deleted 1 add-on", "error Not deleted: a."]);
    await show(true);
    assert.match($(".ab-select-problem")!.textContent!, /a.*The disk is full/);
    assert.deepEqual(ticked(), ["a"]);
    await show(false);
    await wait();
    await show(true);
    assert.ok(!bar(), "it is said once");
  });
});

test("ticks are dropped when the page is left and nothing is going", () =>
  leaving([row("a")], async (show) => {
    await press(button("Select"));
    await press(tick("a"));
    await show(false);
    await wait();
    await show(true);
    assert.ok(!bar());
  }));

test("one that failed is named also while its list can't be read", () => {
  const no = async () => Promise.reject(new Error("The disk is full"));
  return installed([row("a", { remove: no }), row("b")], async () => {
    await startDelete();
    await settle();
    await act(async () => take("a"));
    assert.match($(".ab-select-problem")!.textContent!, /a.*The disk is full/);
  });
});
