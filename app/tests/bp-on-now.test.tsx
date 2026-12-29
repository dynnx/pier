// Live TV on the television, "On now": the computer's choice, reached with the arrow keys.
import assert from "node:assert/strict";
import test from "node:test";
import { mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { EpgProgram, IptvChannel } from "../src/lib/iptv/types.ts";

const { BpOnNow } = await import("../src/views/big-picture/bp-on-now.tsx");
const MIN = 60_000;
const guide = new Map<string, EpgProgram[]>();
const channels: IptvChannel[] = [];
const add = (name: string, group: string, ...shows: Array<[string, number, number]>) => {
  const tvgId = `made.${channels.length}`;
  const id = `s::${channels.length}`;
  channels.push({
    id,
    tvgId,
    name,
    logo: null,
    group,
    url: `http://made.test/${id}`,
    attrs: {},
  } as never);
  const now = Date.now();
  guide.set(
    tvgId,
    shows.map(([title, from, to]) => ({
      channelTvgId: tvgId,
      title,
      description: null,
      startMs: now + from * MIN,
      endMs: now + to * MIN,
      category: null,
      iconUrl: null,
    })),
  );
};
for (let i = 0; i < 40; i++) add(`US: Harbor Sport ${i} FHD`, "Sports", [`Match ${i}`, -10, 60]);
for (let i = 0; i < 5; i++)
  add(`Harbor News ${i}`, "News", [`Report ${i}`, -10, 12], [`Evening ${i}`, 12, 60]);
for (let i = 0; i < 4; i++) add(`Harbor Kids ${i}`, "Kids", [`Cartoon ${i}`, -10, 60]);
for (let i = 0; i < 11_000; i++) add(`Harbor Other ${i}`, "Various");

const played: unknown[] = [];
const live = {
  channels,
  rails: [],
  epg: { byChannel: guide, fetchedAt: Date.now() },
  guideLoading: false,
  activeId: "list",
} as never;
const page = () => (
  <BpOnNow
    live={live}
    own={{ channels: [], epg: null }}
    onPlay={(channel, show) => played.push([channel.name, show?.title])}
  />
);
const rows = () =>
  [...document.querySelectorAll<HTMLElement>("[data-bp-row-key^='on-now:']")].map((row) => ({
    key: row.dataset.bpRowKey!.slice(7),
    cards: [...row.querySelectorAll<HTMLElement>("[data-bp-focusable]")],
  }));

test("what is on comes by kind, with few cards built at once", async () => {
  twoPeople("Pier");
  const close = await mount(page());
  try {
    await wait(60);
    assert.deepEqual(
      rows().map((row) => row.key),
      ["lead", "soon", "sports"],
    );
    assert.ok(document.querySelectorAll("[data-bp-focusable]").length < 30);
    const sport = rows()[2].cards;
    assert.match(sport[0].textContent!, /Match 0/);
    assert.match(sport[0].textContent!, /Harbor Sport 0/);
    assert.doesNotMatch(sport[0].textContent!, /US:|FHD/);
    const { act } = await import("react");
    await act(async () => sport.at(-1)!.focus());
    assert.ok(rows()[2].cards.length > sport.length, "more cards when the ring comes near the end");
    assert.deepEqual(
      rows()
        .map((row) => row.key)
        .slice(3),
      ["kids", "news"],
    );
    await act(async () => sport[1].click());
    assert.deepEqual(
      played.pop(),
      ["US: Harbor Sport 1 FHD", "Match 1"],
      "the channel itself plays",
    );
    await act(async () => rows()[1].cards[0].click());
    assert.match(String((played.pop() as string[])[1]), /Evening/);
    const keys = [...document.querySelectorAll<HTMLElement>("[data-bp-restore-key]")].map(
      (one) => one.dataset.bpRestoreKey,
    );
    assert.equal(new Set(keys).size, keys.length, "Back finds the very card that was pressed");
  } finally {
    await close();
  }
});

test("a child is shown children's channels only", async () => {
  twoPeople("Pier");
  const close = await mount(page());
  try {
    await open("Sam");
    await wait(60);
    assert.deepEqual(
      rows().map((row) => row.key),
      ["lead", "kids"],
    );
    assert.doesNotMatch(document.body.textContent!, /Match|Report|Other/);
  } finally {
    await close();
  }
});

test("a list without anything for a child says so instead of staying empty", async () => {
  twoPeople("Pier");
  const without = { ...(live as object), channels: channels.filter((c) => c.group !== "Kids") };
  const close = await mount(
    <BpOnNow live={without as never} own={{ channels: [], epg: null }} onPlay={() => {}} />,
  );
  try {
    await open("Sam");
    await wait(60);
    assert.deepEqual(rows(), []);
    assert.match(document.body.textContent!, /No channels here/);
  } finally {
    await close();
  }
});
