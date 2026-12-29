import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { act } from "./helpers/picker-dom";

const { createRoot } = await import("react-dom/client");
const { useXtreamEpgFallback } = await import("../src/views/live/hooks/use-xtream-epg-fallback");
const { useGuideRows } = await import("../src/views/live/hooks/use-guide-rows");
const { epgProgramsForChannel } = await import("../src/lib/iptv/epg-resolver");
type Source = NonNullable<Parameters<typeof useXtreamEpgFallback>[0]>;
type Channel = Parameters<typeof useGuideRows>[0][number];

const MIN = 60_000;
const seconds = (ms: number) => String(Math.floor(ms / 1000));
let asked: number[] = [];
let open = 0;
let most = 0;
let stopped = 0;
let status = 200;
let slow = false;
let refuses = (_id: number) => false;
let knowsNothing = (_id: number) => false;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const id = Number(new URL(String(input)).searchParams.get("stream_id"));
  asked.push(id);
  open++;
  most = Math.max(most, open);
  try {
    await new Promise<void>((done, fail) => {
      setTimeout(done, slow ? 60_000 : 5).unref();
      init?.signal?.addEventListener("abort", () => {
        stopped++;
        fail(new Error("stopped"));
      });
    });
  } finally {
    open--;
  }
  if (refuses(id)) return new Response("", { status: 404 });
  if (knowsNothing(id)) return Response.json({ epg_listings: [] });
  const now = Date.now();
  const row = (title: string, from: number, to: number) => ({
    title: btoa(`${title} ${id}`),
    description: "",
    start_timestamp: seconds(now + from * MIN),
    stop_timestamp: seconds(now + to * MIN),
  });
  return new Response(
    JSON.stringify({ epg_listings: [row("Now", -10, 20), row("Next", 20, 50)] }),
    { status },
  );
}) as typeof fetch;

const source = (id: string): Source => ({
  id,
  name: id,
  kind: "xtream",
  url: "",
  xtream: { server: `http://${id}.example`, username: "u", password: "p" },
});
const channel = (of: string, n: number, tvgId: string | null = null): Channel => ({
  id: `${of}::xt::${n}`,
  tvgId,
  name: `Channel ${n}`,
  logo: null,
  group: null,
  url: "",
  catchupSource: null,
  durationSec: null,
  attrs: {},
});

let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(() => root.unmount());
  refuses = knowsNothing = () => false;
  status = 200;
});

let guide: ReturnType<typeof useXtreamEpgFallback> = null;
function Page({ of, active, rows }: { of: Source; active: boolean; rows: Channel[] }) {
  guide = useXtreamEpgFallback(of, active, null);
  useGuideRows(rows);
  return null;
}
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const on = (ch: Channel) => epgProgramsForChannel(ch, guide, new Map())?.map((p) => p.title);

test("the channels on screen are asked, however far down, and shown as they come (BUG 470)", async () => {
  const of = source("one");
  const rows = [channel("one", 500), channel("one", 501, "bbc.uk"), channel("one", 502)];
  for (let n = 503; n < 512; n++) rows.push(channel("one", n));
  root = createRoot(document.getElementById("root")!);
  const show = (active: boolean, list = rows) =>
    act(async () => root.render(<Page of={of} active={active} rows={list} />));

  await show(true);
  await wait(400);
  assert.deepEqual(
    [...asked].sort(),
    rows.map((_, i) => 500 + i),
  );
  assert.equal(most, 3);
  assert.deepEqual(on(rows[0]), ["Now 500", "Next 500"]);
  assert.deepEqual(on(rows[1]), ["Now 501", "Next 501"]);

  asked = [];
  await show(true, [channel("one", 900), ...rows]);
  await wait(200);
  assert.deepEqual(asked, [900]);

  // Closing the page stops what is under way, and what it learned is still there afterwards.
  asked = [];
  slow = true;
  await show(true, [channel("one", 901)]);
  await show(false, [channel("one", 901), channel("one", 902)]);
  await wait(50);
  assert.deepEqual([asked, stopped], [[901], 1]);
  assert.deepEqual(on(rows[0]), ["Now 500", "Next 500"]);
  slow = false;
});

test("channels that are always refused don't keep the others waiting (BUG 470)", async (t) => {
  const of = source("refused");
  const rows = Array.from({ length: 20 }, (_, n) => channel("refused", n + 1));
  refuses = (id) => id <= 8;
  root = createRoot(document.getElementById("root")!);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  await act(async () => root.render(<Page of={of} active rows={rows} />));
  for (let i = 0; i < 40; i++)
    await act(async () => {
      t.mock.timers.tick(10_000);
      for (let n = 0; n < 30; n++) await new Promise((done) => setImmediate(done));
    });
  assert.equal(rows.filter((ch) => on(ch)?.length).length, 12);
  // And one that comes into view later doesn't wait for them either.
  const later = channel("refused", 99);
  await act(async () => root.render(<Page of={of} active rows={[...rows, later]} />));
  for (let i = 0; i < 2; i++)
    await act(async () => {
      t.mock.timers.tick(1000);
      for (let n = 0; n < 30; n++) await new Promise((done) => setImmediate(done));
    });
  assert.deepEqual(on(later), ["Now 99", "Next 99"]);
});

for (const last of [20, 60])
  test(`with the first ${last} of 60 refused the others have their programmes in a few minutes (BUG 470)`, async (t) => {
    const of = source(`many${last}`);
    const rows = Array.from({ length: 60 }, (_, n) => channel(of.id, n + 1));
    refuses = (id) => id <= last;
    asked = [];
    root = createRoot(document.getElementById("root")!);
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const run = async (minutes: number) => {
      for (let i = 0; i < minutes * 60; i++)
        await act(async () => {
          t.mock.timers.tick(1000);
          for (let n = 0; n < 6; n++) await new Promise((done) => setImmediate(done));
        });
    };
    await act(async () => root.render(<Page of={of} active rows={rows} />));
    await run(4);
    const shown = () => rows.filter((ch) => on(ch)?.length).length;
    assert.equal(shown(), 60 - last);
    // At most three at a time and then a pause: the provider isn't flooded.
    const refused = asked.filter((id) => id <= last).length;
    assert.ok(refused <= 6 + 2 + 3 * 8 + 20, `${refused}`);
    if (last < 60) return;
    // All were refused. One that comes into view then is asked soon, and after the connection was
    // away nothing waits.
    await run(20);
    const later = channel(of.id, 99);
    await act(async () => root.render(<Page of={of} active rows={[...rows, later]} />));
    await run(1);
    assert.deepEqual(on(later), ["Now 99", "Next 99"]);
    refuses = () => false;
    await act(async () => void window.dispatchEvent(new Event("online")));
    await run(1);
    assert.equal(shown(), 60);
  });

test("a second page of the account that closes doesn't stop the first (BUG 470)", async () => {
  const of = source("pages");
  root = createRoot(document.getElementById("root")!);
  const show = (rows: Channel[], both: boolean) =>
    act(async () =>
      root.render(
        <>
          <Page of={of} active rows={rows} />
          {both && <Page of={of} active rows={[channel("pages", 50)]} />}
        </>,
      ),
    );
  asked = [];
  const first = [channel("pages", 1)];
  await show(first, true);
  await wait(50);
  await show(first, false);
  await show([...first, channel("pages", 2)], false);
  await wait(50);
  assert.deepEqual(asked.sort(), [1, 2, 50].sort());
});

test("of two channels with one guide id the one that knows something is shown (BUG 470)", async () => {
  const of = source("shared");
  const rows = [channel("shared", 1, "bbc.uk"), channel("shared", 2, "bbc.uk")];
  knowsNothing = (id) => id === 1;
  asked = [];
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<Page of={of} active rows={rows} />));
  await wait(400);
  assert.deepEqual(on(rows[0]), ["Now 2", "Next 2"]);
  assert.deepEqual(asked, [1, 2]);
});

test("the rows in view go before those of the page behind them (BUG 470)", async () => {
  const of = source("behind");
  const seen = [5, 6, 7, 8, 9].map((n) => channel("behind", n));
  const Rows = () => (useGuideRows(seen), null);
  const all = [1, 2, 3, 4].map((n) => channel("behind", n));
  function Home() {
    useXtreamEpgFallback(of, true, null);
    useGuideRows(all, true);
    return <Rows />;
  }
  asked = [];
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<Home />));
  await wait(50);
  assert.deepEqual(asked.slice(0, 5), [5, 6, 7, 8, 9]);
});

test("a channel is asked again when its last known programme begins (BUG 470)", async (t) => {
  const of = source("two");
  const rows = [channel("two", 1)];
  root = createRoot(document.getElementById("root")!);
  asked = [];
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const tick = async (ms: number) => {
    await act(async () => {
      t.mock.timers.tick(ms);
      for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done));
    });
  };
  await act(async () => root.render(<Page of={of} active rows={rows} />));
  await tick(0);
  await tick(10);
  await tick(200);
  assert.deepEqual(on(rows[0]), ["Now 1", "Next 1"]);
  await tick(15 * MIN);
  assert.deepEqual(asked, [1]);
  await tick(6 * MIN);
  assert.deepEqual(asked, [1, 1]);
});

test("a provider that refuses is left alone after a few tries (BUG 470)", async () => {
  const of = source("three");
  status = 503;
  asked = [];
  const rows = Array.from({ length: 40 }, (_, n) => channel("three", n + 1));
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<Page of={of} active rows={rows} />));
  await wait(300);
  assert.ok(asked.length >= 6 && asked.length <= 8, `${asked.length}`);
});
