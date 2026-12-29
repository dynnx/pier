// Live TV on the television: the channels a person made are first in the guide.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { Meta } from "../src/lib/cinemeta.ts";
import type { OwnTune } from "../src/lib/own-channels/tune.ts";
import type { IptvChannel } from "../src/lib/iptv/types.ts";

const seen = {
  rows: [] as Array<{ channel: IptvChannel }>,
  play: null as never,
  start: null as never,
};
Object.assign(globalThis, { ownSeen: seen, ownDraw: createElement });
// The guide measures the screen, which a test has not: it only says what it was given.
const instead: Record<string, string> = {
  "./bp-guide": `export const BpGuide = (p) => {
    Object.assign(ownSeen, { rows: p.rows, play: p.onPlay, start: p.onFromStart });
    return ownDraw("i", { "data-guide": "" });
  };`,
};
instead["@/lib/view"] = `export * from "@/lib/view";
  export const useView = () => ({ openPlayer() {}, exitPlayback() {}, stackKinds: [],
    openPicker: (meta, episode, more) => { ownSeen.picker = { meta, episode, ...more }; } });`;
registerHooks({
  resolve: (what, context, next) =>
    what in instead && !context.parentURL?.startsWith("data:")
      ? {
          url: `data:text/javascript,${encodeURIComponent(instead[what])}`,
          format: "module",
          shortCircuit: true,
        }
      : next(what, context),
});
const { BpLive } = await import("../src/views/big-picture/bp-live.tsx");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { MediaFavoritesProvider } = await import("../src/lib/media-favorites.tsx");
const { saveOwnChannel } = await import("../src/lib/own-channels/store.ts");

const film = (i: number) => ({
  i: `tt100000${i}`,
  t: "movie" as const,
  n: `Harbor film ${i}`,
  m: 60,
});
const make = (id: string, name: string) =>
  saveOwnChannel({
    id,
    name,
    seed: 7,
    count: true,
    source: { kind: "titles" },
    lineups: [
      { since: Date.now() - 90 * 60_000, order: "order", items: [film(1), film(2), film(3)] },
    ],
    at: Date.now(),
  });
type Picked = { meta: Meta; autoPlay: boolean; ownChannel?: OwnTune };
const picked = () => (seen as unknown as { picker?: Picked }).picker;
const show = () =>
  mount(
    <MediaFavoritesProvider>
      <FavoritesProvider>
        <div data-bp-root>
          <BpLive />
        </div>
      </FavoritesProvider>
    </MediaFavoritesProvider>,
  );
const run = seen as unknown as {
  play: (c: IptvChannel, p: unknown) => void;
  start: (c: IptvChannel) => void;
};

test("without any list the guide shows the own channels, and adding a list stays in reach", async () => {
  twoPeople("Pier");
  const close = await show();
  try {
    await act(async () => void make("rain1", "Rainy Sunday"));
    await wait(60);
    assert.deepEqual(
      seen.rows.map((row) => row.channel.name),
      ["Rainy Sunday"],
    );
    assert.match(document.body.textContent!, /Add a playlist/);
    await act(async () => run.play(seen.rows[0].channel, null));
    await wait(60);
    assert.equal(picked()?.meta.name, "Harbor film 2", "the title that runs now");
    assert.equal(picked()?.autoPlay, true);
    assert.equal(picked()?.ownChannel?.channel, "rain1");
    assert.equal(picked()?.ownChannel?.at, undefined);
    await act(async () => run.start(seen.rows[0].channel));
    await wait(60);
    assert.equal(picked()?.ownChannel?.at, 0, "from its start");
  } finally {
    await close();
  }
});

test("On now has them too", async () => {
  twoPeople("Pier");
  localStorage.setItem("harbor.bp.liveCategory", JSON.stringify("now"));
  const close = await show();
  try {
    await act(async () => void make("rain1", "Rainy Sunday"));
    await wait(60);
    const chip = [...document.querySelectorAll("button")].find((b) => b.textContent === "On now")!;
    await act(async () => chip.click());
    await wait(40);
    const card = document.querySelector<HTMLElement>("[data-bp-row-key='on-now:own'] button")!;
    assert.match(card.textContent!, /Harbor film 2/);
    await act(async () => card.click());
    await wait(60);
    assert.equal(picked()?.ownChannel?.channel, "rain1");
  } finally {
    await close();
  }
});

test("another person's channels are not shown", async () => {
  twoPeople("Pier");
  seen.rows = [];
  const close = await show();
  try {
    await act(async () => void make("rain1", "Rainy Sunday"));
    await wait(40);
    assert.ok(document.querySelector("[data-guide], [data-bp-row-key='on-now:own']"));
    await open("Sam");
    await wait(60);
    assert.equal(document.querySelector("[data-guide], [data-bp-row-key='on-now:own']"), null);
  } finally {
    await close();
  }
});
