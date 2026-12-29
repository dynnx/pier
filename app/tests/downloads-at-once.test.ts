import assert from "node:assert/strict";
import test from "node:test";

type Channel = { onmessage: (event: unknown) => void };
const started: string[] = [];
const channels = new Map<string, { channel: Channel; settle: () => void }>();
const kept = new Map<string, string>();

Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
  },
});
const page = Object.assign(new EventTarget(), {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: (command: string, args: Record<string, unknown>) => {
      if (command === "harbor_download_dir") return Promise.resolve("/downloads");
      if (command === "plugin:fs|exists") return Promise.resolve(false);
      if (command === "download_start") {
        const id = String(args.id);
        started.push(id);
        return new Promise<void>((settle) =>
          channels.set(id, { channel: args.onEvent as Channel, settle }),
        );
      }
      if (command === "download_cancel") {
        end(String(args.id), { kind: "canceled", received: 0 });
        return Promise.resolve();
      }
      return Promise.resolve(null);
    },
  },
});
Object.assign(globalThis, { window: page });

function end(id: string, event: unknown = { kind: "done", received: 10 }): void {
  const one = channels.get(id);
  channels.delete(id);
  one?.channel.onmessage(event);
  one?.settle();
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

const store = await import("../src/lib/download/downloads-store");
const { setAtOnce } = await import("../src/lib/download/at-once");

const add = (episode: number, now?: boolean) =>
  store.enqueueDownload({
    meta: { id: "tt1", name: "Show", type: "series" } as never,
    episode: { season: 1, episode } as never,
    url: `https://files.test/${episode}.mkv`,
    now,
  });
const waits = (id: string) => store.downloadById(id)?.waiting === "queue";

test("a season does not start all at once, and the next one follows in order", async () => {
  const ids: string[] = [];
  for (let episode = 1; episode <= 5; episode++) ids.push(await add(episode));
  assert.deepEqual(started, ids.slice(0, 3), "three run, two wait");
  assert.deepEqual(ids.map(waits), [false, false, false, true, true]);

  end(ids[1]);
  await settled();
  assert.deepEqual(started, ids.slice(0, 4));
  assert.equal(store.downloadById(ids[1])?.status, "done");

  store.pauseDownload(ids[4]);
  end(ids[0]);
  await settled();
  assert.equal(started.length, 4, "a paused one is not started by itself");
  await store.resumeDownload(ids[4]);
  assert.equal(started.at(-1), ids[4], "there is room, so it goes on");

  for (const id of ids) end(id);
  await settled();
});

test("one that waits can start now, be canceled, or start when the limit goes up", async () => {
  setAtOnce(1);
  const [first, second, third, fourth] = [
    await add(11),
    await add(12),
    await add(13),
    await add(14),
  ];
  assert.equal(started.at(-1), first);

  assert.equal(store.downloadCapabilities(third)?.start, true);
  store.startDownloadNow(third);
  assert.equal(started.at(-1), third);
  assert.equal(waits(third), false);

  store.cancelDownload(second);
  end(first);
  await settled();
  assert.equal(started.at(-1), third, "the one that was started early holds the only place");
  assert.equal(store.downloadById(second)?.status, "canceled");

  setAtOnce(0);
  assert.equal(started.at(-1), fourth);
  assert.equal(started.includes(second), false);
  end(third);
  end(fourth);
  await settled();
});

test("the next episode somebody is watching does not wait behind a season", async () => {
  setAtOnce(1);
  const running = await add(21);
  await add(22);
  const next = await add(23, true);
  assert.equal(started.at(-1), next);
  end(running);
  end(next);
  await settled();
});
