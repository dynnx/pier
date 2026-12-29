import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const driver = {
  driverId: "keel",
  givenName: "Ada",
  familyName: "Keel",
  nationality: "Danish",
  permanentNumber: "7",
};
const lists: Record<string, unknown[]> = {
  "2026/driverstandings": [
    {
      season: "2026",
      round: "24",
      DriverStandings: [
        {
          position: "1",
          points: "400",
          wins: "9",
          Driver: driver,
          Constructors: [{ name: "Tide" }],
        },
      ],
    },
  ],
  "2026/constructorstandings": [
    {
      season: "2026",
      round: "24",
      ConstructorStandings: [
        {
          position: "1",
          points: "700",
          wins: "12",
          Constructor: { constructorId: "t", name: "Tide" },
        },
      ],
    },
  ],
};
// Jolpica answers a season without a finished race with an empty list, not with an error.
globalThis.fetch = window.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  const path = /f1\/(\d+\/\w*)/.exec(url)?.[1] ?? "";
  const body = path.endsWith("standings")
    ? { MRData: { StandingsTable: { StandingsLists: lists[path] ?? [] } } }
    : { MRData: { RaceTable: { Races: [] } } };
  return new Response(url.includes("jolpi") ? JSON.stringify(body) : "[]", { status: 200 });
}) as typeof fetch;

const { F1Hub } = await import("../src/views/sports/f1-hub.tsx");

const text = () => document.body.textContent ?? "";
async function openRace(startMs: number) {
  const page = await renderElement(<F1Hub game={{ league: "F1", startMs } as never} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 2500)));
  return page;
}

test("the first race of a year shows last season's standings instead of an empty table", async () => {
  const page = await openRace(Date.parse("2027-03-07T04:00:00Z"));
  assert.match(text(), /Ada Keel/);
  assert.match(text(), /2026 · After round 24/, "and says which season they are from");
  await page.unmount();
});

test("a race during the season shows that season", async () => {
  const page = await openRace(Date.parse("2026-12-06T13:00:00Z"));
  assert.match(text(), /Ada Keel/);
  assert.doesNotMatch(text(), /2026 · After/);
  await page.unmount();
});
