// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import ts from "typescript";
import { NAV_ITEMS } from "../src/chrome/nav-items.tsx";
import type { NavigationPolicy } from "../src/chrome/navigation-policy.ts";
import { ENTRIES } from "../src/lib/whats-new/entries.ts";
import { entryState, SWITCHES, whatsNewButton } from "../src/lib/whats-new/state.ts";
import { noDotForNewcomers, readSeen, WHATS_NEW, writeSeen } from "../src/lib/whats-new/seen.ts";

declare const process: { env: Record<string, string | undefined> };

/*
 * WHATS_NEW_ROOT=<another app folder> looks for the features there instead of here.
 * WHATS_NEW_ALL=1 fails when one is missing. Without it the missing ones are only listed.
 */
const here = decodeURIComponent(new URL("..", import.meta.url).pathname);
const root = process.env.WHATS_NEW_ROOT ? `${process.env.WHATS_NEW_ROOT}/` : here;
const read = (file: string, from = here): string => readFileSync(from + file, "utf8");

const LANGUAGES: string[] = readdirSync(`${here}src/lib/i18n/locales`).filter((name: string) =>
  existsSync(`${here}src/lib/i18n/locales/${name}/whats-new.ts`),
);

/** The file each entry looks for, as entries.ts writes it. */
const files = new Map(
  [
    ...read("src/lib/whats-new/entries.ts").matchAll(
      /id: "([^"]+)",(?:\s*big: true,)?\s*file: import\.meta\.glob\("@\/([^"]+)"\)/g,
    ),
  ].map(([, id, file]) => [id, `src/${file}`]),
);
const missing = ENTRIES.filter(({ id }) => !existsSync(root + files.get(id)));

function settingsOptions(): { section?: string; tab?: string; anchorTitle?: string }[] {
  const source = ts.createSourceFile(
    "nav.tsx",
    read("src/views/settings/nav.tsx", root),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const list = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((entry) => entry.name.getText(source) === "SETTINGS_OPTIONS")?.initializer;
  assert.ok(list && ts.isArrayLiteralExpression(list));
  return list.elements.filter(ts.isObjectLiteralExpression).map((entry) =>
    Object.fromEntries(
      entry.properties
        .filter(ts.isPropertyAssignment)
        .filter((property) => ts.isStringLiteral(property.initializer))
        .map((property) => [
          property.name.getText(source),
          (property.initializer as ts.StringLiteral).text,
        ]),
    ),
  );
}

const policy = (more: Partial<NavigationPolicy> = {}): NavigationPolicy =>
  ({ kid: false, locked: false, hiddenTabs: {}, hideContent: {}, ...more }) as NavigationPolicy;
const look = (id: string, more: Partial<Parameters<typeof entryState>[1]> = {}) => {
  const entry = ENTRIES.find((one) => one.id === id)!;
  return entryState(
    { ...entry, file: { there: 1 } },
    {
      all: NAV_ITEMS,
      here: NAV_ITEMS,
      policy: policy(),
      hidden: [],
      settingOff: () => false,
      ...more,
    },
  );
};

test("the features that are not in this Pier yet", () => {
  const list = missing.map(({ id }) => `${id} (${files.get(id)})`).join("\n  ");
  console.log(`What's new: ${missing.length} of ${ENTRIES.length} missing\n  ${list}`);
  if (process.env.WHATS_NEW_ALL) assert.equal(list, "");
});

test("an entry leads to a place that is really there once its feature is", () => {
  const options = settingsOptions();
  for (const { id, go } of ENTRIES) {
    if (missing.some((entry) => entry.id === id)) continue;
    if (go?.to === "settings")
      assert.ok(
        options.some(
          (option) =>
            option.section === go.section &&
            option.tab === go.tab &&
            option.anchorTitle === go.anchor,
        ),
        `${id}: Settings has no "${go.anchor}" in ${go.section}/${go.tab}`,
      );
    if (go?.to === "radio")
      assert.match(read("src/lib/music/navigation.ts", root), /export .*requestMusicRadio/);
  }
  for (const { section, tab, anchor } of Object.values(SWITCHES))
    assert.ok(
      options.some(
        (option) =>
          option.section === section &&
          option.tab === tab &&
          (option.anchorTitle === anchor || !option.anchorTitle),
      ),
      `Settings has no "${anchor}"`,
    );
});

test("a name used in a line is a button that is really there", () => {
  for (const { id, where } of ENTRIES) {
    if (typeof where !== "string" || missing.some((entry) => entry.id === id)) continue;
    const words = readdirSync(`${root}src/lib/i18n/locales/de`)
      .map((file: string) => read(`src/lib/i18n/locales/de/${file}`, root))
      .concat(read("src/lib/i18n/locales/de.ts", root))
      .join("\n");
    assert.ok(words.includes(`"${where}"`), `${id}: nothing is called "${where}"`);
  }
});

test("every entry has its file, its words in all languages and a small picture", async () => {
  assert.equal(LANGUAGES.length, 16);
  assert.deepEqual(
    [...files.keys()],
    ENTRIES.map(({ id }) => id),
  );
  assert.equal(ENTRIES.filter((entry) => entry.big).length, 2);
  for (const language of LANGUAGES) {
    const words = (await import(`../src/lib/i18n/locales/${language}/whats-new.ts`))
      .default as Record<string, string>;
    const wanted = ENTRIES.flatMap(({ id, where }) => [
      `whatsNew.${id}`,
      `whatsNew.${id}.line`,
      ...(where ? [`whatsNew.${id}.where`] : []),
    ]);
    for (const key of wanted) assert.ok(words[key]?.trim(), `${language}: ${key}`);
    for (const { id, where } of ENTRIES)
      assert.equal(
        !!words[`whatsNew.${id}.where`]?.includes("{name}"),
        typeof where === "string",
        `${language}: ${id}`,
      );
    assert.match(read(`src/lib/i18n/locales/${language}.ts`), /\.\.\.whatsNew,/);
  }
  const pictures = `${here}src/assets/whats-new/`;
  assert.deepEqual(readdirSync(pictures).sort(), ENTRIES.map(({ id }) => `${id}.webp`).sort());
  const size = ENTRIES.reduce((sum, { id }) => sum + statSync(`${pictures}${id}.webp`).size, 0);
  assert.ok(size < 2_000_000, `${size} bytes`);
});

test("the dot is there until the page was opened once", () => {
  const button = (more = {}) =>
    whatsNewButton(WHATS_NEW, { off: false, seen: "", kid: false, entries: 3, ...more });
  assert.deepEqual(button(), { shown: true, dot: true });
  assert.deepEqual(button({ seen: WHATS_NEW }), { shown: true, dot: false });
  assert.deepEqual(button({ seen: "2025-01" }), { shown: true, dot: true });
  assert.deepEqual(button({ off: true }), { shown: false, dot: false });
  assert.deepEqual(button({ kid: true }), { shown: false, dot: false });
  assert.deepEqual(button({ entries: 0 }), { shown: false, dot: false });
});

test("a new Pier has no dot, one that was used before has", () => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
  });
  noDotForNewcomers();
  assert.deepEqual(readSeen(), { seen: WHATS_NEW, off: false });
  store.clear();
  // Pier Beta begins with a copy of the settings of the Pier beside it.
  store.set("harbor.settings", "{}");
  noDotForNewcomers();
  assert.deepEqual(readSeen(), { seen: "", off: false });
  writeSeen({ off: true });
  writeSeen({ seen: WHATS_NEW });
  assert.deepEqual(readSeen(), { seen: WHATS_NEW, off: true });
  noDotForNewcomers();
  assert.deepEqual(readSeen(), { seen: WHATS_NEW, off: true });
  for (const broken of ["{", "null", "3", '{"seen":5,"off":"yes"}']) {
    store.set("pier.whats-new", broken);
    assert.deepEqual(readSeen(), { seen: "", off: false });
  }
});

test("with full storage the switch and the dot still hold until Pier is closed", () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    },
  });
  writeSeen({ seen: WHATS_NEW });
  writeSeen({ off: true });
  assert.deepEqual(readSeen(), { seen: WHATS_NEW, off: true });
});

test("what this profile may not open is not shown", () => {
  assert.equal(look("radio"), "open");
  assert.equal(
    entryState(ENTRIES[0], {
      all: [],
      here: [],
      policy: policy(),
      hidden: [],
      settingOff: () => false,
    }),
    "gone",
  );
  for (const { id } of ENTRIES) assert.equal(look(id, { policy: policy({ kid: true }) }), "gone");
  const locked = policy({ locked: true, hiddenTabs: { manga: true } });
  assert.equal(look("setup", { policy: locked }), "gone");
  assert.equal(look("panels", { policy: locked }), "gone");
  assert.equal(look("scene", { policy: locked }), "open");
  assert.equal(look("radio", { hidden: ["music"] }), "gone");
  assert.equal(look("words", { hidden: ["subling"], here: [] }), "gone");
  const noAnime = policy({ hideContent: { anime: true } as never });
  assert.equal(look("voices", { policy: noAnime }), "gone");
  assert.equal(look("setup", { settingOff: (place) => place === "theme.share" }), "gone");
});

test("a page that is switched off says so and leads to its switch", () => {
  const without = (id: string) => NAV_ITEMS.filter((item) => item.id !== id);
  assert.equal(look("moments", { here: without("sports") }), "off");
  assert.equal(look("words", { here: without("subling") }), "off");
  assert.equal(
    look("moments", { here: without("sports"), policy: policy({ locked: true }) }),
    "gone",
  );
  assert.equal(look("panels", { here: without("manga") }), "gone");
});

test("each menu has the button", () => {
  for (const file of [
    "chrome/topbar.tsx",
    "chrome/royal-topbar.tsx",
    "chrome/cinematic-overlay.tsx",
    "chrome/topdock.tsx",
    "chrome/minui-dock/floating-top.tsx",
    "chrome/siderail.tsx",
    "chrome/studio/rail-foot.tsx",
    "chrome/studio/studio-top-nav.tsx",
    "themes/midnight/components/MidnightTopNav.tsx",
  ])
    assert.match(read(`src/${file}`), /<WhatsNewButton\b/, file);
});
