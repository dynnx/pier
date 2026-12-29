import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta.ts";

const { stack } = await import("./helpers/title-shell.tsx");
const people = await import("./helpers/two-people.tsx");
const { act, mount, open, twoPeople, wait } = people;
const { StudioTitleShell } = await import("../src/views/detail/studio/title-panel.tsx");
const { OpenTitlesSection } = await import("../src/views/settings/theme-panel/open-titles.tsx");
const { parseStoredSettings } = await import("../src/lib/settings/load.ts");
const { MediaFavoritesProvider } = await import("../src/lib/media-favorites.tsx");
const React = await import("react");

const OLD_CHOICE = "harbor.studio.titlePanel.page";
const meta = { id: "tt0000001", type: "series", name: "Made up" } as Meta;

/** The window is this wide; a test that changes it tells whoever is listening. */
let width = 1440;
const listening = new Set<() => void>();
window.matchMedia = ((query: string) => ({
  get matches() {
    const most = /max-width: (\d+)px/.exec(query);
    return most ? width <= Number(most[1]) : query.includes("reduced-motion");
  },
  addEventListener: (_: string, on: () => void) => listening.add(on),
  removeEventListener: (_: string, on: () => void) => listening.delete(on),
})) as never;
const resize = (to: number) => act(async () => ((width = to), listening.forEach((on) => on())));

let started = 0;
function Inside() {
  React.useEffect(() => void started++, []);
  return <main data-inside="" />;
}
const shell = (
  <MediaFavoritesProvider>
    <StudioTitleShell meta={meta} active>
      <Inside />
    </StudioTitleShell>
  </MediaFavoritesProvider>
);
const shown = () =>
  document.querySelector("[data-studio-title-root]")?.getAttribute("data-studio-title-root");
const press = (el: Element) =>
  act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const choices = () => [...document.querySelectorAll<HTMLElement>("[data-open-titles]")];

test.beforeEach(() => {
  width = 1440;
  started = 0;
  stack.kinds = ["home", "meta"];
});

/** Pop-out as somebody chose it after full screen became the start. */
const CHOSEN = { openTitlesAs: "popout", openTitlesSaid: "popout", _openTitlesAsV2: true };

test("a title is full screen until somebody chooses pop-out, and every title follows the choice", async () => {
  twoPeople("Pier");
  const close = await mount(shell);
  try {
    assert.equal(people.chosen.settings.openTitlesAs, "page");
    assert.equal(shown(), "page");
    await act(async () => people.chosen.update({ openTitlesAs: "popout" }));
    assert.equal(shown(), "panel");
    await act(async () => people.chosen.update({ openTitlesAs: "page" }));
    assert.equal(shown(), "page");
  } finally {
    await close();
  }
});

test("the buttons on the title change the same setting and keep the title as it is", async () => {
  twoPeople("Pier", CHOSEN);
  const close = await mount(shell);
  try {
    await press(document.querySelector("[data-title-open-as='page']")!);
    assert.equal(shown(), "page");
    assert.equal(people.chosen.settings.openTitlesAs, "page");
    await press(document.querySelector("[data-title-open-as='popout']")!);
    assert.equal(shown(), "panel");
    assert.equal(people.chosen.settings.openTitlesAs, "popout");
    assert.equal(started, 1, "its tab, season and place are not started again");
  } finally {
    await close();
  }
});

test("a narrow window has no room for a pop-out; the choice comes back with the room", async () => {
  twoPeople("Pier", CHOSEN);
  const close = await mount(shell);
  try {
    await resize(880);
    assert.equal(shown(), "page");
    assert.ok(!document.querySelector("[data-title-open-as]"), "a button that does nothing");
    assert.equal(people.chosen.settings.openTitlesAs, "popout");
    await resize(1200);
    assert.equal(shown(), "panel");
    assert.equal(started, 1);
  } finally {
    await close();
  }
});

test("a title opened from a link has no page under it and is full screen", async () => {
  twoPeople("Pier");
  stack.kinds = ["meta"];
  const close = await mount(shell);
  try {
    assert.equal(shown(), "page");
    assert.ok(!document.querySelector("[data-title-open-as]"));
  } finally {
    await close();
  }
});

test("Settings shows both ways, marks the one in use and saves the other", async () => {
  twoPeople("Pier");
  const close = await mount(<OpenTitlesSection />);
  try {
    const marked = () => choices().map((one) => [one.dataset.openTitles, one.ariaChecked]);
    assert.deepEqual(marked(), [
      ["popout", "false"],
      ["page", "true"],
    ]);
    await press(choices()[0]);
    assert.equal(people.chosen.settings.openTitlesAs, "popout");
    assert.deepEqual(marked(), [
      ["popout", "true"],
      ["page", "false"],
    ]);
    // Closed and opened again: read back through the app's own save and load.
    await wait();
    const saved = Object.values({ ...localStorage }).find(
      (raw) => typeof raw === "string" && raw.includes('"openTitlesAs":"popout"'),
    );
    assert.equal(parseStoredSettings(saved as string).settings.openTitlesAs, "popout");
  } finally {
    await close();
  }
});

test("the row is not there on a child's profile or with a look that only has the page", async () => {
  twoPeople("Pier");
  const close = await mount(<OpenTitlesSection />);
  try {
    assert.equal(choices().length, 2);
    await open("Sam");
    assert.equal(choices().length, 0);
    await open("Alex");
    const { activeLayout, CLASSIC_THEME_ID } = await import("../src/lib/theme.ts");
    await act(async () =>
      people.chosen.update((now) => ({ theme: { ...now.theme, preset: CLASSIC_THEME_ID, ownLayouts: true } })),
    );
    assert.notEqual(activeLayout(people.chosen.settings.theme), "studio");
    assert.equal(choices().length, 0);
  } finally {
    await close();
  }
});

test("whoever chose the page on this computer before the setting existed keeps it, once", () => {
  localStorage.clear();
  const load = (raw: object | null) => parseStoredSettings(raw && JSON.stringify(raw)).settings;
  assert.equal(load({}).openTitlesAs, "page");
  assert.equal(load(null).openTitlesAs, "page");
  localStorage.setItem(OLD_CHOICE, "1");
  const carried = load({ homeMode: "harbor" });
  assert.equal(carried.openTitlesAs, "page");
  assert.equal(load(null).openTitlesAs, "page", "a new profile on the same computer");
  // Chosen the pop-out since: the old choice doesn't come back at the next start.
  assert.equal(load({ ...carried, openTitlesAs: "popout" }).openTitlesAs, "popout");
  localStorage.clear();
  for (const odd of ["window", 1, null, {}])
    assert.equal(load({ openTitlesAs: odd }).openTitlesAs, "page");
});

test("the old start is changed to full screen once, and Pop-out chosen since stays", () => {
  localStorage.clear();
  const load = (raw: object | null) => parseStoredSettings(raw && JSON.stringify(raw)).settings;
  // Every Pier before 2026-12-26 saved the start as if it had been chosen.
  const once = load({ openTitlesAs: "popout", _openTitlesAsV1: true });
  assert.deepEqual([once.openTitlesAs, once.openTitlesSaid], ["page", null]);
  const chosen = load({ ...once, openTitlesAs: "popout", openTitlesSaid: "popout" });
  assert.equal(chosen.openTitlesAs, "popout");
  assert.equal(load(chosen).openTitlesAs, "popout");
  // An older Pier on this computer changes only the setting it knows.
  assert.equal(load({ ...once, openTitlesAs: "popout" }).openTitlesAs, "popout");
  const page = load({ openTitlesAs: "page", _openTitlesAsV1: true });
  assert.deepEqual([page.openTitlesAs, page.openTitlesSaid], ["page", "page"], "a choice");
});

test("an old backup without the choice doesn't bring full screen back after Pop-out was chosen", async () => {
  const { restoreSettingsBackup } = await import("../src/lib/settings/backup-restore.ts");
  const { MIRROR_KEY, readActiveSource, loadEffective } =
    await import("../src/lib/settings/profile-store.ts");
  const here = () => {
    const { profileId, linked } = readActiveSource();
    return loadEffective(profileId, linked).openTitlesAs;
  };
  const old = { [MIRROR_KEY]: JSON.stringify({ homeMode: "harbor", _savedAt: 10 }) };
  twoPeople("Pier");
  localStorage.setItem(OLD_CHOICE, "1");
  const close = await mount(<OpenTitlesSection />);
  try {
    assert.equal(people.chosen.settings.openTitlesAs, "page");
    await press(choices()[0]);
    await wait();
    assert.equal(here(), "popout");
  } finally {
    await close();
  }
  await restoreSettingsBackup(old);
  assert.equal(here(), "popout");
  // Never chosen Pop-out here: the page is still what this computer opens titles as.
  localStorage.clear();
  twoPeople("Pier");
  localStorage.setItem(OLD_CHOICE, "1");
  const again = await mount(<OpenTitlesSection />);
  await act(async () => people.chosen.update({ homeMode: "harbor" } as never));
  await wait();
  await again();
  await restoreSettingsBackup(old);
  assert.equal(here(), "page");
});
