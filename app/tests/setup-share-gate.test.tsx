import assert from "node:assert/strict";
import test from "node:test";
import { mount, now, open, twoPeople, act } from "./helpers/two-people.tsx";

// The menu's icons are drawn while they load.
window.HTMLCanvasElement.prototype.getContext = (() =>
  new Proxy({}, { get: () => () => null, set: () => true })) as never;

const { askGrownUp } = await import("../src/lib/setup-share/gate.ts");
const { onKidExitAsked } = await import("../src/lib/kid-lock.ts");
const { onSetupOpened, openSetup, routeSetup } = await import("../src/lib/setup-share/arrived.ts");

for (const kept of ["Pier", "Nuvio"] as const)
  test(`${kept}: a child takes no setup when there is no PIN to ask for`, async () => {
    twoPeople(kept);
    const leave = await mount(null);
    await open("Sam");
    let changed = 0;
    assert.equal(
      askGrownUp(now.profiles, now.activeProfile!, () => changed++),
      false,
    );
    assert.equal(changed, 0);
    await leave();
  });

test("a child's setup changes only after a grown-up's PIN", async () => {
  twoPeople("Pier");
  const leave = await mount(null);
  await act(async () => now.updateProfile("alex", { passwordHash: "00:made-up" }));
  await open("Sam");
  let changed = 0;
  const asked: unknown[] = [];
  const stop = onKidExitAsked((request) => asked.push(request));
  assert.equal(
    askGrownUp(now.profiles, now.activeProfile!, () => changed++),
    true,
  );
  assert.equal(asked.length, 1);
  assert.equal(changed, 0, "asking changes nothing yet");
  stop();
  await leave();
});

test("a link that comes before the page is ready is shown once", () => {
  assert.equal(routeSetup("harbor://together?room=x"), false);
  assert.equal(routeSetup("harbor://setup/1abcdefgh"), true);
  const seen: string[] = [];
  const stop = onSetupOpened((text) => seen.push(text));
  assert.deepEqual(seen, ["harbor://setup/1abcdefgh"]);
  stop();
  const again: string[] = [];
  onSetupOpened((text) => again.push(text))();
  assert.deepEqual(again, []);
  openSetup("1zzzzzzzzz");
});

test("everything Pier itself has on Home and in the menu may be shared", async () => {
  const { PAGES, ROW_KEYS } = await import("../src/lib/setup-share/allowed.ts");
  const { BUILT_IN_HOME_ROW_TITLES } = await import("../src/views/home/customizable-rows.tsx");
  const { NAV_ITEMS } = await import("../src/chrome/nav-items.tsx");
  const rows = new Set<string>(ROW_KEYS);
  const pages = new Set<string>(PAGES);
  assert.deepEqual(
    Object.keys(BUILT_IN_HOME_ROW_TITLES).filter((key) => !rows.has(key)),
    [],
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.id).filter((id) => !pages.has(id)),
    [],
  );
});

test("Undo and Go back work on what is there now, and not for the next person", async () => {
  const lib = await import("../src/lib/setup-share/read.ts");
  const { makeSetup } = await import("../src/lib/setup-share/share.ts");
  const { DEFAULT } = await import("../src/lib/settings/defaults.ts");
  const { useSetupChanges } = await import("../src/components/setup-share/use-setup.ts");
  const { ListToastHost } = await import("../src/components/lists/list-toast.tsx");
  const React = await import("react");
  const got = lib.readSetup(
    makeSetup({ ...DEFAULT, posterScale: 1.4 }, [], { ...lib.ALL_PARTS }).code,
  );
  assert.ok(got.ok);
  let changes: ReturnType<typeof useSetupChanges>;
  const Host = () => {
    changes = useSetupChanges();
    return React.createElement(ListToastHost);
  };
  const undo = async () => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Undo");
    assert.ok(button);
    await act(async () => button.click());
  };
  twoPeople("Pier");
  const leave = await mount(React.createElement(Host));
  const helpers = await import("./helpers/two-people.tsx");
  const at = () => helpers.chosen.settings;
  await act(async () => changes.take(got.setup, { ...lib.ALL_PARTS }));
  assert.equal(at().posterScale, 1.4);
  await act(async () =>
    helpers.chosen.update({ homeRows: { ...at().homeRows, listRows: ["new"] } }),
  );
  await undo();
  assert.equal(at().posterScale, DEFAULT.posterScale);
  assert.deepEqual(at().homeRows.listRows, ["new"], "what was added since stays");

  await act(async () => changes.take(got.setup, { ...lib.ALL_PARTS }));
  await open("Sam");
  const theirs = at().posterScale;
  await undo();
  assert.equal(at().posterScale, theirs, "a child can't undo what a grown-up did");
  await leave();
});

test("the link Pier was started with is shown once a run", async () => {
  const { firstTimeThisRun } = await import("../src/lib/setup-share/arrived.ts");
  Object.assign(globalThis, { sessionStorage: window.sessionStorage });
  assert.equal(firstTimeThisRun("harbor://setup/1a"), true);
  assert.equal(firstTimeThisRun("harbor://setup/1a"), false);
  assert.equal(firstTimeThisRun("harbor://setup/1b"), true);
});
