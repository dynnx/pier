// Faults found by trying to break setup: each one once took something away or said what was not so.
import assert from "node:assert/strict";
import test from "node:test";
import { act, app, chapter, click, find, openFirstRun, pause, saved } from "./helpers/first-run-dom.tsx";

const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");
const { getVoteEntries } = await import("../src/lib/feed/preferences.ts");
const { getConfirmActionState, resolveConfirmAction } = await import("../src/lib/confirm-action.ts");

const at = (n: number, more: object = {}) => ({
  "harbor.onboarding": {
    onboarded: false,
    nudges: {},
    setup: {
      flow: 2,
      at: n,
      seen: n,
      film: "ja",
      picked: false,
      learning: false,
      answered: true,
      before: SUBLING_TV_DEFAULTS,
      without: true,
      picks: [],
      voted: [],
      extras: {},
      ...more,
    },
  },
});
const run = async (stored: Record<string, object>, body: () => Promise<void>) => {
  const { unmount } = await openFirstRun(undefined, stored);
  try {
    await body();
  } finally {
    await unmount();
  }
};
const next = () => click(find("[data-first-run-next]"));
/** Enter as a browser gives it: the press is done by whatever has the focus after the keydown. */
const enter = async () => {
  const e = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(() => void document.activeElement!.dispatchEvent(e));
  const on = document.activeElement as HTMLElement;
  if (!e.defaultPrevented && on.tagName === "BUTTON") await click(on);
  await act(() => void window.dispatchEvent(new window.KeyboardEvent("keyup", { key: "Enter" })));
};
const kids = () => app.profiles.profiles.filter((p) => p.kid).length;

test("one Enter adds a child and does not take it away again", () =>
  run(at(5), async () => {
    await click(find("[data-extra='kid']"));
    assert.equal(document.activeElement?.getAttribute("data-age"), "7");
    await enter();
    assert.equal(kids(), 1);
    assert.ok(document.activeElement === find("[data-extra='kid']"));
  }));

test("a child's profile only goes after a yes", () =>
  run(at(5), async () => {
    await click(find("[data-extra='kid']"));
    await click(find("[data-age='3']"));
    for (const [yes, left] of [[false, 1], [true, 0]] as const) {
      await click(find("[data-extra='kid']"));
      assert.equal(getConfirmActionState().open, true);
      await act(() => resolveConfirmAction(yes));
      await pause(30);
      assert.equal(kids(), left);
    }
  }));

test("Subling that signing in brought along survives going back and on", () =>
  run(at(3), async () => {
    const { settings, update } = app.settings;
    await act(() =>
      update({ sublingInPlayer: true, sublingAway: "", sublingTv: { ...settings.sublingTv, on: true, learning: "ko" } }),
    );
    for (let i = 0; i < 2; i++) await click(find("[data-first-run-back]"));
    await pause(80);
    assert.equal(find("[data-first-run-learning]")?.getAttribute("aria-checked"), "true");
    await next();
    await pause(50);
    assert.equal(saved().sublingTv.on, true);
    assert.equal(saved().sublingTv.learning, "ko");
    assert.equal(saved().sublingInPlayer, true);
    // Asked for by hand it still goes.
    await click(find("[data-first-run-back]"));
    await click(find("[data-first-run-just]"));
    await next();
    assert.equal(saved().sublingTv.on, false);
  }));

test("another profile starts its own setup, without the picks of the first", async () => {
  const pick = { id: "tt1", name: "One", type: "series", kind: "anime", poster: "https://demo.invalid/1.jpg" };
  const one = (id: string, isPrimary: boolean) => ({
    id,
    name: id,
    avatar: null,
    color: "#fff",
    isPrimary,
    shareStremioWith: null,
    passwordHash: null,
    hideContent: null,
    lockedTabs: null,
    kid: null,
    createdAt: 1,
  });
  const as = (activeId: string) => ({
    ...at(3, { picks: [pick], voted: [pick], profile: "A" }),
    "harbor.profiles.v1": { profiles: [one("A", true), one("B", false)], activeId },
  });
  await run(as("A"), async () => {
    assert.equal(chapter(), "taste");
    assert.ok(find("[data-first-run-taste='tt1'][aria-pressed='true']"));
    await act(() => app.profiles.selectProfile("B"));
    await pause(50);
    assert.equal(chapter(), "welcome", "chosen while it is open");
  });
  await run(as("B"), async () => {
    assert.equal(chapter(), "welcome");
    assert.equal(getVoteEntries().length, 0);
  });
});

test("learning tried out but not saved: nothing says it is on", () =>
  run({}, async () => {
    await click(find("[data-first-run-start]"));
    await next();
    await click(find("[data-first-run-learning]"));
    assert.ok(find("[data-pier-window] [alt='Subling']"));
    for (let i = 0; i < 2; i++) await click(find("[data-first-run-back]"));
    await click(find("[data-known]"));
    assert.equal(chapter(), "things");
    assert.equal(saved().sublingTv.on, false);
    await click(find("[data-first-run-back]"));
    assert.ok(!find("[data-row='learn']"));
  }));

test("learning chosen and then Skip setup: it counts", () =>
  run({}, async () => {
    await click(find("[data-first-run-start]"));
    await next();
    await click(find("[data-first-run-learning]"));
    await click(find("[data-first-run-skip]"));
    await pause(700);
    assert.equal(saved().sublingTv.on, true);
    assert.equal(saved().sublingInPlayer, true);
  }));

test("the window of a Stremio add-on keeps the focus", async () => {
  const offline = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({
      id: "x.y",
      name: "X",
      version: "1.0.0",
      description: "d",
      resources: ["stream"],
      types: ["movie"],
      catalogs: [],
    })) as never;
  try {
    await run(at(5), async () => {
      await click(find("[data-extra='list']"));
      const until = async (css: string) => {
        for (let i = 0; i < 200 && !find(css); i++) await pause(50);
        return find<HTMLInputElement>(css)!;
      };
      const link = await until("input[aria-label='Link']");
      await act(() => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
          link,
          "https://example.com/manifest.json",
        );
        link.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      const others = "[role=dialog]:not([data-first-run])";
      await click(
        [...document.querySelectorAll<HTMLElement>(`${others} button`)].find((b) =>
          /Continue/.test(b.textContent!),
        ),
      );
      await until(`${others}.fixed`);
      await pause(300);
      const button = [...document.querySelectorAll<HTMLElement>(`${others}.fixed button`)].at(-1)!;
      await act(() => button.focus());
      assert.ok(document.activeElement === button);
    });
  } finally {
    globalThis.fetch = offline;
  }
});

// Not every remote says that a key is held down.
for (const says of [true, false])
  test(`Enter held down goes one step, not several (${says ? "a keyboard" : "a remote"})`, () =>
    run(at(2), async () => {
      const down = async (repeat: boolean) => {
        await act(() => find("[data-first-run-next]")!.focus());
        const on = document.activeElement as HTMLElement;
        const e = new window.KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
        await act(() => void on.dispatchEvent(e));
        if (!e.defaultPrevented) await click(on);
      };
      await down(false);
      assert.equal(chapter(), "sources");
      for (let i = 0; i < 8; i++) {
        await pause(30);
        await down(says);
      }
      assert.equal(chapter(), "sources");
      await act(
        () => void window.dispatchEvent(new window.KeyboardEvent("keyup", { key: "Enter" })),
      );
      await down(false);
      assert.equal(chapter(), "taste");
    }));
