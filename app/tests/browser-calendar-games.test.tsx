// Pier in a browser has no Games page, but games saved on a computer belong in its calendar.
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

window.__PIER_WEB__ = { version: "test", base: "/" };
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });

const asked: { url: string; body: string }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  asked.push({ url, body: String(init?.body ?? "") });
  if (url.includes("steampowered")) throw new TypeError("Failed to fetch");
  return Response.json([
    {
      id: 77,
      name: "Tidewater",
      release_dates: [
        {
          id: 1,
          date: Date.UTC(2026, 2, 12) / 1000,
          human: "Mar 12, 2026",
          date_format: { id: 0, format: "YYYYMMDD" },
          platform: { id: 6, name: "PC (Microsoft Windows)" },
        },
      ],
    },
  ]);
}) as typeof fetch;
window.fetch = globalThis.fetch;

const { GameAccessContext } = await import("../src/views/games/game-access.ts");
const { GameCalendarPanel } = await import("../src/views/calendar/game-release-calendar.tsx");
const { gameWebPage } = await import("../src/views/games/open-game.ts");
const { hasTouchGestures } = await import("../src/views/player/hooks/use-touch-gestures.ts");
const { gamesOnlyInCalendar } = await import("../src/lib/features/install.ts");

const game = { id: "steam:4242", steamId: 4242, name: "Tidewater", capsule: "", platforms: ["PC"] };

test("a saved game gets its day in the browser and opens its page on the web", async () => {
  assert.equal(gamesOnlyInCalendar(), true);
  const opened: string[] = [];
  window.open = ((url: string) => {
    opened.push(String(url));
    return null;
  }) as typeof window.open;
  const access = { profile: "me", saved: [game], navigate: () => assert.fail("no Games page") };
  const page = await renderElement(
    <GameAccessContext.Provider value={access as never}>
      <GameCalendarPanel year={2026} month={2} weekStartsMonday active />
    </GameAccessContext.Provider>,
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  assert.equal(asked.length, 1);
  assert.match(asked[0].url, /\/api\/igdb\/games$/);
  assert.match(asked[0].body, /external_games\.uid = "4242"/);
  const day = document.querySelector('time[datetime="2026-03-12"]')!.closest("section")!;
  assert.match(day.textContent!, /Tidewater/);
  await act(() => day.querySelector<HTMLButtonElement>("[data-calendar-game]")!.click());
  assert.deepEqual(opened, ["https://store.steampowered.com/app/4242/"]);
  await page.unmount();
});

test("a game Steam does not sell is looked up by name", () => {
  assert.equal(
    gameWebPage({ name: "Low & Slow" }),
    "https://www.igdb.com/search?type=1&q=Low%20%26%20Slow",
  );
});

test("fingers work on the video in the browser", () => {
  assert.equal(hasTouchGestures(), true);
});
