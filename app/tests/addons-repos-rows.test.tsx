import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { useState } from "react";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { EntryView, KindAdapter, RepoView } from "../src/lib/plugins/types.ts";

class Watch {
  constructor(private readonly tell: (seen: object[]) => void) {}
  /** Everything is in view. */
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
const internals = {
  invoke: async () => null,
  transformCallback: () => 1,
  unregisterCallback() {},
  metadata: {
    currentWindow: { label: "main" },
    currentWebview: { label: "main", windowLabel: "main" },
  },
};
const inApp = (yes: boolean) =>
  yes
    ? Object.assign(window, { __TAURI_INTERNALS__: internals })
    : delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

const { ListPage } = await import("../src/views/addons/studio/list-page.tsx");
const { ReposSection } = await import("../src/views/addons/studio/repos-section.tsx");

const entry = (id: string, more: Partial<EntryView> = {}): EntryView => ({
  id,
  name: `Name ${id}`,
  version: "2",
  lang: ["en"],
  nsfw: false,
  format: "android-extension",
  types: ["movie"],
  installed: false,
  installedId: null,
  installedVersion: null,
  updateAvailable: false,
  repoDisabled: false,
  ...more,
});
const old = (id: string) =>
  entry(id, {
    installed: true,
    installedId: `in-${id}`,
    installedVersion: "1",
    updateAvailable: true,
  });
const many = (count: number, id: string, more: Partial<EntryView> = {}) =>
  Array.from({ length: count }, (_, n) => entry(`${id}${n}`, more));

let did: string[] = [];
let fail = "";
const list = (name: string, format: string, entries: EntryView[], more: Partial<RepoView> = {}) => {
  const url = `https://${name.toLowerCase()}.test/index.json`;
  const act = (what: string) => async (a: string, b?: string) => {
    did.push([what, b ?? a].join(" "));
    if (fail) throw new Error(fail);
  };
  const adapter = {
    kind: "stream",
    refreshRepo: act("refresh"),
    removeRepo: act("drop"),
    install: act("add"),
    uninstall: act("remove"),
    update: act("update"),
  } as unknown as KindAdapter;
  const repo: RepoView = {
    kind: "stream",
    url,
    name,
    host: new URL(url).host,
    format,
    entries,
    installedCount: entries.filter((one) => one.installed).length,
    updates: entries.filter((one) => one.updateAvailable).length,
    checkedAt: 1,
    error: null,
    loading: false,
    foreign: null,
    ...more,
  };
  return { repo, adapter };
};

const $ = <T extends HTMLElement = HTMLElement>(what: string) => document.querySelector<T>(what);
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)];
const press = (el: HTMLElement | null | undefined) =>
  act(async () => {
    assert.ok(el, "nothing to press");
    el.focus();
    el.click();
  });
const button = (words: string | RegExp, within: ParentNode = document) =>
  [...within.querySelectorAll<HTMLElement>("button, [role^=menuitem]")].find((one) =>
    typeof words === "string" ? one.textContent!.trim() === words : words.test(one.textContent!),
  );
const tile = (name: string) =>
  all(".ab-tile").find((one) => one.querySelector("b")!.textContent === name)!;
const rows = () => all(".ab-panel [data-addon]").length;
const facts = () => $(".ab-facts")!.textContent!;

/** The page of one list, as its window shows it. */
async function inside(item: ReturnType<typeof list>, work: () => Promise<void>, search = "") {
  did = [];
  fail = "";
  inApp(true);
  twoPeople("Pier");
  const close = await mount(
    <ListPage
      item={item}
      search={search}
      onInfo={(key) => did.push(`info ${key}`)}
      onBrowse={(url) => did.push(`browse ${url}`)}
    />,
  );
  await wait();
  try {
    await work();
  } finally {
    await close();
    inApp(false);
  }
}

async function page(
  repos: ReturnType<typeof list>[],
  work: () => Promise<void>,
  more: object = {},
  app = true,
) {
  did = [];
  fail = "";
  inApp(app);
  twoPeople("Pier");
  const close = await mount(
    <ReposSection
      repos={repos}
      query=""
      stremioCount={0}
      onAdd={(link) => did.push(`link ${link}`)}
      onStremio={() => did.push("stremio")}
      onSiteSettings={() => {}}
      onUpdateSite={async () => {}}
      onList={(key) => did.push(`list ${key}`)}
      showToast={(kind, text) => did.push(`${kind} ${text}`)}
      {...more}
    />,
  );
  await wait();
  try {
    await work();
  } finally {
    await close();
    inApp(false);
  }
}
const app = (el: Element) => el.querySelector<HTMLElement>("[data-app]")!.dataset.app;

const TWO = () => [
  list("Films", "android-extension", [old("a"), entry("b"), entry("c")]),
  list("Scripts", "provider-script", many(3, "s", { format: "provider-script" })),
  list("Manga", "aidoku", [entry("m", { format: "aidoku", installed: true, installedId: "in-m" })]),
];

test("every list is a tile in one row, with the icon of its app, and so are the filters", () =>
  page(
    TWO(),
    async () => {
      const yours = all(".ab-tiles")[0]!;
      assert.deepEqual(
        [...yours.querySelectorAll(".ab-tile")].map((one) => [
          one.querySelector("b")!.textContent,
          app(one),
        ]),
        [
          ["Stremio add-ons", "stremio"],
          ["Scripts", "script"],
          ["Films", "android"],
          ["Manga", "aidoku"],
        ],
      );
      assert.match(tile("Films").textContent!, /1 update available/);
      assert.match(tile("Manga").textContent!, /1 of 1 added/);
      assert.match(tile("Scripts").textContent!, /3 add-ons/);
      const chips = all(".ab-chip");
      assert.deepEqual(
        chips.map((one) => one.textContent),
        ["All", "Stremio", "Nuvio", "CloudStream", "Aidoku"],
      );
      assert.deepEqual(chips.slice(1).map(app), ["stremio", "script", "android", "aidoku"]);
      const works = all(".ab-works li");
      assert.equal(works.length, 9);
      assert.ok(works.every((one) => one.querySelector("[data-app]") && one.textContent));

      await press(chips[2]);
      assert.deepEqual(
        all(".ab-tile").map((one) => one.querySelector("b")!.textContent),
        ["Scripts"],
      );
    },
    { stremioCount: 2 },
  ));

test("a list opens its own page, with everything it does said in the open", async () => {
  const lists = TWO();
  await page(lists, async () => {
    await press(button("Show", tile("Films")));
    await press(tile("Films").querySelector<HTMLElement>(".ab-hit"));
    assert.deepEqual(did, [
      "list stream|https://films.test/index.json",
      "list stream|https://films.test/index.json",
    ]);
  });
  await inside(lists[0]!, async () => {
    assert.equal($(".ab-panel h2")!.textContent, "Films");
    assert.match(facts(), /Add-ons3.*Installed1.*Updates1.*Made forCloudStream/);
    assert.match(document.body.textContent!, /https:\/\/films\.test\/index\.json/);
    assert.equal(rows(), 3);
    await press(button("Update 1"));
    await press(button("Add all 2"));
    await press($('.ab-panel [aria-label="Add Name b"]'));
    await press($(".ab-panel [data-addon] .ab-hit"));
    await press(button("Check now"));
    assert.deepEqual(did, [
      "update in-a",
      "add b",
      "add c",
      "add b",
      "info stream|https://films.test/index.json|a",
      "refresh https://films.test/index.json",
    ]);
    did = [];
    await press($('.ab-panel [aria-label="More, Name a"]'));
    await press(button("Remove", $("[role=menu]")!));
    assert.deepEqual(did, [], "the first press only asks");
    await press(button("Press again to remove"));
    assert.deepEqual(did, ["remove in-a"]);
    did = [];
    await press($(".ab-remove"));
    assert.match($(".ab-remove")!.textContent!, /Remove and uninstall 1\?/);
    await press($(".ab-remove"));
    assert.deepEqual(did, ["drop https://films.test/index.json"]);
  });
  await inside(lists[1]!, async () => {
    await press(button("Browse its add-ons"));
    assert.deepEqual(did, ["browse https://scripts.test/index.json"]);
  });
});

test("the menu of a list and the page's own buttons stay; the order is not on this page", () =>
  page(
    TWO(),
    async () => {
      await press($('[aria-label="More, Manga"]'));
      assert.ok(button("Copy link"));
      await press(button("Refresh"));
      await press($('[aria-label="More, Manga"]'));
      await press(button("Remove"));
      await press(button(/Press again to confirm/));
      await press(button("Update everything"));
      await press(button("Check every list"));
      assert.ok(!button("Reorder"));
      await press(button("Show", tile("Stremio add-ons")));
      assert.deepEqual(did, [
        "refresh https://manga.test/index.json",
        "drop https://manga.test/index.json",
        "update in-a",
        "refresh https://films.test/index.json",
        "refresh https://scripts.test/index.json",
        "refresh https://manga.test/index.json",
        "ok Checked 3 lists",
        "stremio",
      ]);
      assert.ok($('[role="switch"][aria-label="Check repositories daily"]'));
      assert.match(document.body.textContent!, /has not checked them, so only add one you trust/);
    },
    { stremioCount: 2 },
  ));

test("a failure is said on the card, and on the row of the add-on it was for", async () => {
  const films = TWO()[0]!;
  await page([films, list("Gone", "sora", [], { error: "x" })], async () =>
    assert.match(tile("Gone").querySelector(".ab-bad")!.textContent!, /Could not reach/),
  );
  // Its page stands over its card.
  let shut = () => {};
  function Both() {
    const [open, setOpen] = useState(true);
    shut = () => setOpen(false);
    return (
      <>
        <ReposSection
          repos={[films]}
          query=""
          stremioCount={0}
          onAdd={() => {}}
          onStremio={() => {}}
          onSiteSettings={() => {}}
          onUpdateSite={async () => {}}
          onList={() => {}}
          showToast={() => {}}
        />
        {open && <ListPage item={films} search="" onInfo={() => {}} onBrowse={() => {}} />}
      </>
    );
  }
  inApp(true);
  const close = await mount(<Both />);
  await wait();
  try {
    fail = "It broke";
    await press($('.ab-panel [aria-label="Add Name b"]'));
    assert.ok($(".ab-panel [data-addon] [role=alert]"));
    assert.ok(!tile("Films").querySelector(".ab-bad"), "one add-on's trouble is not the list's");
    await press(button("Check now"));
    assert.ok($(".ab-problem"));
    await act(async () => shut());
    assert.ok(!$(".ab-panel"));
    assert.ok(
      tile("Films").querySelector(".ab-bad"),
      "the card says it too once the page is closed",
    );
  } finally {
    await close();
    inApp(false);
  }
});

test("a very long list opens short, and grows", () =>
  inside(list("Big", "aidoku", many(300, "x", { format: "aidoku" })), async () => {
    assert.equal(rows(), 24);
    await press(button("Show 60 more"));
    assert.equal(rows(), 84);
  }));

test("a list read again with other add-ons in it shows those", async () => {
  let swap = () => {};
  function Read() {
    const [now, setNow] = useState("x");
    swap = () => setNow("y");
    return (
      <ListPage
        item={list("Same", "aidoku", many(5, now))}
        search=""
        onInfo={() => {}}
        onBrowse={() => {}}
      />
    );
  }
  inApp(true);
  twoPeople("Pier");
  const close = await mount(<Read />);
  try {
    assert.equal(rows(), 5);
    await act(async () => swap());
    assert.equal(rows(), 5);
  } finally {
    await close();
    inApp(false);
  }
});

test("a row whose add-on has no page to show does not look like it opens one", async () => {
  inApp(true);
  twoPeople("Pier");
  const close = await mount(
    <ListPage
      item={list("Two", "aidoku", [entry("a"), entry("b", { nsfw: true })])}
      search=""
      canOpen={(key) => !key.includes("b")}
      onInfo={() => {}}
      onBrowse={() => {}}
    />,
  );
  try {
    assert.equal(rows(), 2);
    assert.equal(all(".ab-panel [data-addon] .ab-hit").length, 1);
  } finally {
    await close();
    inApp(false);
  }
});

test("a search keeps the lists it finds something in, and their page starts with what was found", async () => {
  await page(
    TWO(),
    async () =>
      assert.deepEqual(
        all(".ab-tile > b").map((one) => one.textContent),
        ["Scripts"],
      ),
    { query: "Name s1" },
  );
  await inside(
    TWO()[1]!,
    async () => {
      assert.equal(rows(), 3);
      assert.equal($(".ab-panel [data-addon] b")!.textContent, "Name s1");
    },
    "name s1",
  );
});

test("a card's wall shows the list's own icons, never one for adults, and the app's when none is known", async () => {
  const icon = (n: string) => `https://i.test/${n}.png`;
  await page(
    [
      list("Three", "aidoku", [
        entry("a", { icon: icon("a") }),
        entry("b", { icon: icon("b") }),
        entry("c", { icon: icon("c") }),
        entry("d"),
        entry("e", { icon: icon("e"), nsfw: true }),
      ]),
      list("Two", "aidoku", [entry("a", { icon: icon("a") }), entry("b"), entry("c")]),
      list(
        "Many",
        "aidoku",
        many(400, "x").map((one, n) => ({ ...one, icon: icon(`m${n}`) })),
      ),
    ],
    async () => {
      const wall = (name: string) => [...tile(name).querySelectorAll(".ab-list-wall .ab-icon")];
      assert.equal(wall("Three").length, 15);
      assert.ok(
        wall("Three").every((one) => !one.hasAttribute("data-mark")),
        "only real ones",
      );
      assert.ok(!tile("Three").innerHTML.includes("e.png"));
      assert.ok(
        wall("Two").some((one) => one.hasAttribute("data-mark")),
        "too few real ones: Pier's signs help",
      );
      assert.equal(wall("Many").length, 15, "a list of hundreds costs no more than a short one");
      assert.equal(tile("Aidoku").querySelectorAll(".ab-list-wall [data-app=aidoku]").length, 15);
      assert.ok(tile("Aidoku").style.getPropertyValue("--c"));
    },
  );
});

test("lists to start from stand in a row of their own; none added yet and no app say so", async () => {
  await page([], async () => {
    assert.match(document.body.textContent!, /No lists yet/);
    const tiles = all(".ab-tiles .ab-tile");
    assert.ok(tiles.length > 8);
    assert.ok(tiles.every((one) => one.querySelector("[data-app]")));
    await press(button("Add", tile("Aidoku")));
    assert.match(did[0]!, /^link https:\/\/aidoku-community/);
    assert.ok(!button("Check every list") && !button("Update everything"));
  });
  await page(
    [],
    async () => {
      assert.match(document.body.textContent!, /Lists need the Pier app or Pier Server/);
      assert.ok(!$(".ab-tiles"));
      assert.ok($(".ab-add-list input"), "a link can still be read");
      await press(button("Stremio add-ons"));
      assert.deepEqual(did, ["stremio"]);
    },
    {},
    false,
  );
});

test("Grayjay's icon comes from its own project and falls back to a letter; Sora has a letter", () =>
  page([], async () => {
    const grayjay = $('.ab-works [data-app="grayjay"]')!;
    const picture = grayjay.querySelector("img")!;
    assert.match(
      picture.src,
      /^https:\/\/raw\.githubusercontent\.com\/futo-org\/grayjay-android\//,
    );
    await act(async () => void picture.dispatchEvent(new window.Event("error")));
    assert.equal($('.ab-works [data-app="grayjay"]')!.textContent, "G");
    assert.equal($('.ab-works [data-app="sora"]')!.textContent, "S");
    const remote = all(".ab-works img").filter((one) =>
      /^https?:/.test((one as HTMLImageElement).src),
    );
    assert.deepEqual(remote, [], "the others are in the app");
  }));

test("every icon in the app is in the notices with its source and licence, and Grayjay's is not in it", () => {
  const notices = readFileSync("src-tauri/THIRD-PARTY-NOTICES.txt", "utf8");
  for (const [file, source, licence] of [
    ["stremio.png", "Stremio/stremio-web", "GPL-2.0"],
    ["cloudstream.png", "recloudstream/cloudstream", "GPL-3.0"],
    ["nuvio.webp", "NuvioMedia/NuvioMobile", "GPL-3.0"],
    ["aidoku.png", "Aidoku/Aidoku", "GPL-3.0"],
    ["seanime.png", "5rahim/seanime", "GPL-3.0"],
    ["lnreader.png", "LNReader/lnreader", "MIT"],
    ["mangayomi.png", "DattatreyaReddy/mangayomi", "Apache-2.0"],
  ]) {
    assert.ok(existsSync(`src/assets/made-for/${file}`), file);
    const at = notices.split("\n").find((line) => line.includes(file!));
    assert.ok(at && at.includes(source!) && at.includes(licence!), `${file} is not in the notices`);
  }
  assert.ok(!existsSync("src/assets/made-for/grayjay.png"));
});
