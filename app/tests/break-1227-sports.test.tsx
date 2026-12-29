// Faults found by trying to break the Sports page (12-27).
import * as React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { MatchNight } = await import("../src/views/sports/match-night/index.tsx");
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { get: () => 1200 });
Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() {} } });

const HOUR = 3_600_000;
const NOW = new Date(2027, 0, 4, 8, 0).getTime();
const side = (name: string) => ({ id: name, name: `Made Up ${name}`, shortName: name, abbr: "", logo: "", score: "", winner: false });
const game = (id: string, state: string, startMs: number, extra = {}) =>
  ({ id, league: "NBA", state, detail: "", startMs, away: side(`Herons${id}`), home: side(`Foxes${id}`), ...extra }) as SportsGame;
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const draw = (games: SportsGame[], now = NOW) =>
  renderElement(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <MatchNight
            games={games}
            esports={{ games: [], matchOf: () => undefined, followed: () => false, loading: false, unavailable: false }}
            leagues={["NBA"]}
            group="all"
            teams={[]}
            asks={false}
            active
            now={now}
            onOpen={() => {}}
            onSchedule={() => {}}
            onCustomize={() => {}}
            multiviewRef={() => {}}
            pickerRef={() => {}}
          />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );

test("a game today without a published time says Today, not 0 days", async () => {
  const today = { source: "thesportsdb-hub", dateOnly: "2027-01-04" };
  const noon = Date.UTC(2027, 0, 4, 23);
  for (const extra of [
    today,
    { ...today, league: "GOLF", away: { ...side(""), name: "" }, context: { id: "c", name: "Made Up Open", round: "", venue: "", draw: "", major: false } },
  ]) {
    const view = await draw([game("1", "pre", noon, extra)]);
    const stage = find(".mn-stage")!.textContent!;
    assert.doesNotMatch(stage, /0\s*days/);
    assert.match(stage, /Today/i);
    await view.unmount();
  }
});

test("a game whose start has passed doesn't keep saying it starts in a minute", async () => {
  const view = await draw([game("1", "pre", NOW - 3 * HOUR), game("2", "pre", NOW + 3 * HOUR)]);
  assert.doesNotMatch(find(".mn-bars")!.textContent!, /1 min/);
  await view.unmount();
});

test("an empty day further on isn't told as today", async () => {
  const view = await draw([game("1", "pre", NOW + HOUR), game("2", "pre", NOW + 2 * HOUR)]);
  await act(() => document.querySelectorAll<HTMLElement>(".mn-week-days button")[3].click());
  assert.doesNotMatch(find(".mn-days")!.textContent!, /starts today/);
  await view.unmount();
});

test("a logo that failed doesn't hide the one that comes after it", async () => {
  const { Stage } = await import("../src/views/sports/match-night/stage.tsx");
  let show: (logo: string) => void = () => {};
  const Changing = () => {
    const [logo, setLogo] = React.useState("https://made.test/broken.png");
    show = setLogo;
    return (
      <Stage
        game={game("1", "pre", NOW + HOUR, { source: "opendota", home: { ...side("Foxes1"), logo } })}
        now={NOW}
        race={{ rows: [] } as never}
        drivers={[]}
        active
        onOpen={() => {}}
        onWatch={() => {}}
        multiviewRef={() => {}}
      />
    );
  };
  const view = await renderElement(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Changing />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  const img = () => find('.mn-name[data-at="a"] img')!;
  await act(() => img().dispatchEvent(new window.Event("error")));
  assert.equal(img().hidden, true);
  await act(() => show("https://made.test/good.png"));
  assert.equal(img().hidden, false);
  await view.unmount();
});

test("an opponent without a name is told as to be decided, in every place", async () => {
  const lakers = { ...side("Herons"), abbr: "HER" };
  const nobody = { ...side(""), name: "", id: "" };
  for (const [away, home] of [[lakers, nobody], [nobody, lakers], [lakers, { ...nobody, name: "TBD", abbr: "TBD" }]]) {
    const view = await draw(["1", "2", "3"].map((id, i) => game(id, "pre", NOW + (i + 1) * HOUR, { away, home })));
    for (const at of [".mn-stage", ".mn-tile", ".mn-bar"]) {
      const text = find(at)!.textContent!;
      assert.match(text, /To be decided/, at);
      assert.match(text, /Herons|HER/, at);
      assert.doesNotMatch(text, /TBD/, at);
    }
    assert.match(find(".mn-stage .mn-cover")!.getAttribute("aria-label")!, /To be decided/);
    await view.unmount();
  }
});

test("a fighter without an opponent keeps the whole of the words", async () => {
  const view = await draw([
    game("1", "pre", NOW + HOUR, { league: "UFC", away: side("Heron"), home: { ...side(""), name: "", id: "" }, context: { id: "c", name: "Made Up Night", round: "", venue: "", draw: "", major: false } }),
  ]);
  assert.match(find(".mn-stage")!.textContent!, /To be decided/);
  await view.unmount();
});

test("the words of the Sports page exist in every language", async () => {
  for (const code of ["ar", "de", "es", "fr", "hi", "id", "it", "ja", "ko", "pl", "pt", "ru", "tr", "vi", "zh"]) {
    const words = (await import(`../src/lib/i18n/locales/${code}/sports-front.ts`)).default;
    for (const key of ["Your events", "To be decided"]) assert.ok(words[key] && words[key] !== key, `${code}: ${key}`);
  }
});

test("a match of one map isn't over because its rounds are counted", async () => {
  const { settled } = await import("../src/lib/sports/match-night.ts");
  const state = (bestOf: number, a: number, b: number) =>
    settled(game("1", "in", NOW - HOUR, { source: "esports-arena" }), { game: "cs2", bestOf, teams: [{ score: a }, { score: b }] } as never).state;
  assert.equal(state(1, 5, 3), "in");
  assert.equal(state(1, 1, 0), "in");
  assert.equal(state(3, 7, 4), "in");
  assert.equal(state(3, 1, 1), "in");
  assert.equal(state(3, 2, 1), "post");
  assert.equal(state(5, 0, 3), "post");
});
