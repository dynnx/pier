// The Sports page on a TV, drawn whole with made-up answers.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { useState } from "react";
import { act, mount, wait } from "./helpers/two-people.tsx";

Object.assign(globalThis, {
  HTMLButtonElement: window.HTMLButtonElement,
  MutationObserver: (window as unknown as typeof globalThis).MutationObserver,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { acceptSportsConsent } = await import("../src/lib/sports/consent.ts");
const { BpSports } = await import("../src/views/big-picture/bp-sports.tsx");
const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");

after(() => setTimeout(() => process.exit(), 100));

const HOUR = 3_600_000;
const team = (id: string, name: string, color: string, score: string, homeAway: string) => ({
  id,
  homeAway,
  score,
  team: {
    id,
    displayName: name,
    shortDisplayName: name.split(" ").at(-1),
    abbreviation: id,
    color,
  },
  records: [{ type: "total", summary: "21-8" }],
});
const event = (id: string, state: "pre" | "in" | "post", hours: number) => {
  const date = new Date(Date.now() + hours * HOUR).toISOString();
  const status = {
    type: { state, name: "STATUS", shortDetail: state === "in" ? "3:41 - 4th" : "Final" },
  };
  return {
    id,
    date,
    name: id,
    status,
    competitions: [
      {
        id,
        date,
        status,
        competitors: [
          team("13", "Los Angeles Lakers", "552583", "91", "home"),
          team("2", "Boston Celtics", "008348", "88", "away"),
        ],
      },
    ],
  };
};

const page = () => document.getElementById("root")!;
const has = (text: string | RegExp) =>
  typeof text === "string" ? page().textContent!.includes(text) : text.test(page().textContent!);

/** A league of its own for each test: answers are kept for a while. */
async function start(
  league: "NBA" | "NFL" | "NHL" | "MLB",
  events: object[] | null,
  settings: object = {},
) {
  localStorage.clear();
  localStorage.setItem(
    SHARED_KEY,
    JSON.stringify({
      accountProvider: "stremio",
      profilePromptInterval: "never",
      sportsMainSports: false,
      sportsLeagues: [league],
      ...settings,
    }),
  );
  acceptSportsConsent();
  globalThis.fetch = window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!events || !url.includes("/scoreboard")) return Response.json({}, { status: 404 });
    return Response.json({
      events: url.includes(`/${league.toLowerCase()}/scoreboard`) ? events : [],
    });
  }) as typeof fetch;
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <div data-bp-root>
            <BpSports />
          </div>
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  for (let n = 0; n < 400 && !page().querySelector("[data-bp-restore-key^='sports-lead']"); n++)
    await wait(50);
  await wait(300);
  return close;
}

test("no answer says so and offers another try, never a bare page", async () => {
  const close = await start("NBA", null);
  try {
    assert.ok(has("The scores can't be loaded right now"), page().textContent!);
    let asked = 0;
    const held = globalThis.fetch;
    globalThis.fetch = window.fetch = (async (...args: Parameters<typeof fetch>) => {
      asked++;
      return held(...args);
    }) as typeof fetch;
    const again = page().querySelector<HTMLElement>("[data-bp-restore-key='sports-lead']")!;
    assert.equal(again.textContent, "Try again");
    assert.equal(again.dataset.bpAutofocus, "true");
    await act(async () => again.click());
    await wait(300);
    assert.ok(asked > 0, "Try again asks again");
  } finally {
    await close();
  }
});

test("a day with nothing on still has somewhere to go", async () => {
  const close = await start("NFL", []);
  try {
    assert.ok(has("No games to show"), page().textContent!);
    assert.ok(has("Choose your sports"));
    assert.ok(has("Explore sports"));
    assert.ok(page().querySelector("[data-bp-row-key='follow'] [data-bp-focusable]"));
  } finally {
    await close();
  }
});

test("a live game stands on top with its score, and hidden scores stay hidden", async () => {
  const events = [event("401", "in", -2), event("402", "pre", 60)];
  const close = await start("NHL", events);
  try {
    assert.deepEqual(
      [...page().querySelectorAll(".bpsp-score")].map((el) => el.textContent),
      ["88", "91"],
    );
    assert.ok(has("3:41 - 4th"));
    assert.ok(page().querySelector("[data-bp-row-key='coming'] [data-bp-focusable]"));
    // Nothing else is on today, so the schedule opens on the weeks and turns to today when asked.
    const at = (key: string) =>
      page().querySelector<HTMLElement>(`[data-bp-restore-key='${key}']`)!;
    assert.equal(at("sports-day:weeks").getAttribute("aria-pressed"), "true");
    assert.ok(page().querySelector(".bpsp-week-date"));
    await act(async () => at("sports-day:day").click());
    assert.equal(page().querySelector(".bpsp-week-date"), null);
  } finally {
    await close();
  }
  const covered = await start("MLB", events, { sportsHideScores: true });
  try {
    assert.ok(has("Boston Celtics"), page().textContent!);
    assert.ok(!has("88") && !has("91"));
    assert.equal(page().querySelectorAll(".bpsp-score").length, 2);
  } finally {
    await covered();
  }
});

test("what is over waits under While you were away until its result is asked for", async () => {
  const close = await start("NBA", [event("403", "post", -26), event("404", "pre", 30)]);
  try {
    const line = page().querySelector<HTMLElement>("[data-bp-row-key^='missed:']")!;
    assert.ok(line, page().textContent!);
    assert.ok(!/88|91/.test(line.textContent!));
    const [name, result] = line.querySelectorAll<HTMLElement>("[data-bp-focusable]");
    assert.ok(name.textContent!.includes("Celtics"));
    await act(async () => result.click());
    assert.equal(result.textContent, "88 – 91");
    assert.ok(result.isConnected, "the ring stays where it was");
    await act(async () => result.click());
    assert.equal(result.textContent, "Show result");
  } finally {
    await close();
  }
});

test("whoever chose no sport is asked right below the event", async () => {
  const close = await start("NBA", [], { sportsLeagues: [] });
  try {
    assert.ok(has("What do you follow?"), page().textContent!);
    assert.equal(
      page().querySelector<HTMLElement>("[data-bp-restore-key='sports-ask']")!.dataset.bpAutofocus,
      undefined,
    );
    const hero = page().querySelector(".bpsp-hero")!;
    const ask = page().querySelector("[data-bp-row-key='ask']")!;
    assert.ok(hero.compareDocumentPosition(ask) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  } finally {
    await close();
  }
});

test("a rail that shows another page starts at its top, though its rows stay the same", async () => {
  const { useBpRail } = await import("../src/views/big-picture/use-bp-rail.ts");
  let show = (_page: string) => {};
  let row = -1;
  function Rail() {
    const [name, setName] = useState("all");
    show = setName;
    const { railRef, activeRow } = useBpRail("same", name);
    row = activeRow;
    return (
      <div ref={railRef} id="rail">
        <div data-bp-rail-row={0} />
        <div data-bp-rail-row={1}>
          <button type="button" />
        </div>
      </div>
    );
  }
  const close = await mount(<Rail />);
  try {
    const rail = document.getElementById("rail")!;
    const button = rail.querySelector("button")!;
    Object.defineProperty(button.parentElement, "offsetTop", { value: 600 });
    const down = () =>
      act(async () => button.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true })));
    await down();
    const low = rail.style.transform;
    assert.equal(row, 1);
    await act(async () => show("basketball"));
    assert.equal(row, 0);
    assert.notEqual(rail.style.transform, low);
    await down();
    assert.equal(rail.style.transform, low, "and goes down again from there");
  } finally {
    await close();
  }
});
