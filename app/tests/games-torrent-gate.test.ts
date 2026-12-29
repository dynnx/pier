// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

type Call = { command: string; args: any };
type Policy = { open: boolean; agreed: string[] };
const calls: Call[] = [];
let failPolicy = false;
(globalThis as unknown as { window: unknown }).window = Object.assign(globalThis, {
  isTauri: true,
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args: any) => {
      calls.push({ command, args: structuredClone(args) });
      if (command === "games_set_torrent_policy" && failPolicy) throw "no engine";
      if (command === "games_list_torrents") return records;
      if (command === "games_start_torrent") return record({ status: "queued" });
      return null;
    },
    transformCallback: () => 0,
  },
  addEventListener() {},
  removeEventListener() {},
});

const HASH = "08ada5a7a6183aae1e09d831df6748d566095a10";
const record = (extra: object = {}) => ({
  id: "one",
  profile: "p",
  name: "Night garden",
  infoHash: HASH,
  status: "paused",
  updatedAt: 1,
  ...extra,
});
const records = [record()];

const direct = await import("../src/lib/torrent/direct-gate.ts");
const torrents = await import("../src/lib/games/torrents.ts");
const confirm = await import("../src/lib/confirm-action.ts");
const { sourceDownloadAction } = await import("../src/lib/games/source-links.ts");
// Missing before bug 998 was repaired; the hook then starts without asking anybody.
const gate = (await import("../src/lib/games/torrent-gate.ts").catch(() => null)) as
  typeof import("../src/lib/games/torrent-gate.ts") | null;

const DEBRID_ONLY =
  "Torrents only play through your debrid service, so nobody sharing the file sees your IP address.";
const SEES = "Playing without debrid lets other people sharing this file see your IP address.";
const OFF = "Torrents are off in Settings.";
const CHILD = "This can't be downloaded right now. Ask a grown-up.";
const NEVER: [object, string][] = [
  [{ neverWithoutDebrid: true }, DEBRID_ONLY],
  [{ neverWithoutDebrid: true, rdKey: "k" }, DEBRID_ONLY],
  [{ torrentsDisabled: true }, OFF],
  [{ torrentsDisabled: true, rdKey: "k" }, OFF],
  [{ directTorrentStream: false }, OFF],
];

function save(settings: object, kid = false) {
  localStorage.setItem("harbor.settings", JSON.stringify(settings));
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: kid ? "k" : "p",
      profiles: [
        { id: "p", isPrimary: true },
        { id: "k", kid: { on: true } },
      ],
    }),
  );
}
async function fresh(settings: object, kid = false) {
  confirm.resolveConfirmAction(false);
  localStorage.clear();
  direct.forgetDirectYes();
  failPolicy = false;
  save(settings, kid);
  await gate?.syncGameTorrents();
  calls.length = 0;
}
async function hook() {
  const mocks: Record<string, any> = {
    "@tauri-apps/api/core": await import("@tauri-apps/api/core"),
    "@tauri-apps/api/event": { listen: async () => () => {} },
    "@/lib/child-open": await import("../src/lib/child-open.ts"),
    "@/lib/platform": { osClass: () => "macos" },
    "@/lib/games/download-event-batching":
      await import("../src/lib/games/download-event-batching.ts"),
    "@/lib/games/torrents": torrents,
    "@/lib/games/transfers": { downloadGame: (game: unknown) => game },
    "@/lib/games/download-context": {
      forgetDownloadContext() {},
      mergeDownloadContext: (_: string, value: unknown) => value,
      refreshDownloadContexts() {},
      rememberDownloadContext() {},
    },
    "@/lib/games/torrent-gate": gate,
  };
  const made = hookHarness("src/hooks/use-game-torrents.ts", "useGameTorrents", mocks);
  const render = () => made.render("p", true);
  render();
  await tick();
  render();
  calls.length = 0;
  return render;
}
const tick = () => new Promise((done) => setTimeout(done, 5));
const joined = () =>
  calls.filter(
    ({ command, args }) =>
      command === "games_start_torrent" ||
      command === "games_seed_torrent" ||
      (command === "games_torrent_action" && args.action === "resume"),
  );
const policies = () =>
  calls.filter((one) => one.command === "games_set_torrent_policy").map((one) => one.args.policy as Policy);
const request = { token: "t", parent: "/tmp", name: "n", selected: [0], downloadBps: 0, uploadBps: 32768 };
const roads: [string, (now: any) => Promise<unknown>][] = [
  ["download", (now) => now.start(request, null, HASH)],
  ["resume", (now) => now.action("one", "resume")],
  ["seeding", (now) => now.seed("one", { ratioMilli: 1000, seconds: 60, uploadBps: 65536 })],
];
const answer = async (road: Promise<unknown>, yes: boolean | null) => {
  road.catch(() => {});
  await tick();
  const asked = confirm.getConfirmActionState();
  if (asked.open) confirm.resolveConfirmAction(yes);
  return { asked, result: await road.catch((error) => error) };
};

for (const [name, go] of roads) {
  test(`${name}: the switches keep a game torrent out of the swarm and say why`, async () => {
    for (const [settings, why] of NEVER) {
      await fresh(settings);
      const render = await hook();
      const { asked, result } = await answer(go(render()), true);
      const label = JSON.stringify(settings);
      assert.equal(asked.open, false, label);
      assert.deepEqual(joined(), [], label);
      const said = name === "download" ? torrents.torrentError(result) : render().error;
      assert.equal(said, why, label);
    }
  });

  test(`${name}: with debrid linked the direct way is asked first`, async () => {
    for (const yes of [false, null, true]) {
      await fresh({ rdKey: "k" });
      const render = await hook();
      const { asked } = await answer(go(render()), yes);
      assert.equal(asked.open, true);
      assert.equal(asked.title, "Download without debrid");
      assert.equal(asked.message, SEES);
      assert.equal(joined().length, yes ? 1 : 0);
      assert.equal(render().error, "");
      if (!yes) continue;
      // Rust heard the yes before the torrent was started.
      assert.deepEqual(calls[0].args.policy, { open: false, agreed: [HASH] });
      assert.ok(calls.indexOf(joined()[0]) > 0);
    }
  });

  test(`${name}: without debrid it goes on as before, and still does when one is linked later`, async () => {
    await fresh({});
    const render = await hook();
    const { asked } = await answer(go(render()), false);
    assert.equal(asked.open, false);
    assert.equal(joined().length, 1);
    save({ rdKey: "k" });
    assert.deepEqual(direct.directPolicy(), { open: false, agreed: [HASH] });
  });

  test(`${name}: a child needs a grown-up, as for videos`, async () => {
    for (const settings of [{}, { rdKey: "k" }, { neverWithoutDebrid: true, torrentYes: true }]) {
      await fresh(settings, true);
      const render = await hook();
      const { asked, result } = await answer(go(render()), true);
      assert.equal(asked.open, false);
      assert.deepEqual(joined(), []);
      assert.equal(name === "download" ? torrents.torrentError(result) : render().error, CHILD);
    }
    await fresh({ torrentYes: true }, true);
    await answer(go((await hook())()), false);
    assert.equal(joined().length, 1);
  });

  test(`${name}: a switch turned on while the question is open counts`, async () => {
    await fresh({ rdKey: "k" });
    const render = await hook();
    const road = go(render());
    road.catch(() => {});
    await tick();
    save({ rdKey: "k", neverWithoutDebrid: true });
    confirm.resolveConfirmAction(true);
    await road.catch(() => {});
    assert.deepEqual(joined(), []);
    assert.deepEqual(direct.directPolicy(), { open: false, agreed: [] });
  });
}

test("pausing and removing never ask", async () => {
  await fresh({ neverWithoutDebrid: true });
  const render = await hook();
  for (const action of ["pause", "later", "remove"] as const) await render().action("one", action);
  assert.equal(calls.filter((one) => one.command === "games_torrent_action").length, 3);
  assert.equal(confirm.getConfirmActionState().open, false);
});

test("a stopped download opens the choice with debrid", async () => {
  await fresh({ neverWithoutDebrid: true, rdKey: "k" });
  const render = await hook();
  await render().action("one", "resume");
  assert.match(render().draft ?? "", new RegExp(`^magnet:\\?xt=urn(:|%3A)btih(:|%3A)${HASH}$`));
  await fresh({ neverWithoutDebrid: true }, true);
  const child = await hook();
  await child().action("one", "resume");
  assert.equal(child().draft, null);
});

test("a stopped group offers its first download, and the next one once that is closed", async () => {
  const other = "b".repeat(40);
  records.push(record({ id: "two", infoHash: other }));
  await fresh({ neverWithoutDebrid: true, rdKey: "k" });
  const render = await hook();
  records.pop();
  await render().action("one", "resume");
  await render().action("two", "resume");
  assert.ok(render().draft?.includes(HASH));
  render().close();
  await render().action("two", "resume");
  assert.ok(render().draft?.includes(other));
});

test("Rust hears every change of the rules, in order and once", async () => {
  assert.ok(gate);
  await fresh({});
  save({ neverWithoutDebrid: true });
  await gate.syncGameTorrents();
  await gate.syncGameTorrents();
  save({});
  const first = gate.syncGameTorrents();
  save({ torrentsDisabled: true });
  await Promise.all([first, gate.syncGameTorrents()]);
  assert.deepEqual(policies(), [{ open: false, agreed: [] }]);
  save({});
  await gate.syncGameTorrents();
  assert.deepEqual(policies().at(-1), { open: true, agreed: [] });
});

test("nothing is started when Rust didn't hear the yes", async () => {
  await fresh({ rdKey: "k" });
  const render = await hook();
  failPolicy = true;
  const { result } = await answer(roads[0][1](render()), true);
  assert.equal(torrents.torrentError(result), "games.torrent.torrent_engine");
  assert.deepEqual(joined(), []);
  failPolicy = false;
  await render().action("one", "resume");
  assert.deepEqual(policies().at(-1), { open: false, agreed: [HASH] });
  assert.equal(joined().length, 1);
});

test("a refusal by Rust says what the others would see", () => {
  assert.equal(torrents.torrentError("torrent_blocked"), SEES);
  assert.equal(torrents.torrentError("torrent_space"), "games.torrent.torrent_space");
  assert.equal(torrents.torrentError("something else"), "games.torrent.torrent_engine");
});

test("the button on a file opens the choice where there is one", () => {
  assert.equal(sourceDownloadAction("magnet", true), "options");
});

test("the hash of a pasted magnet is known before anything is asked", () => {
  assert.ok(gate);
  assert.equal(gate.magnetHash(`magnet:?xt=urn:btih:${HASH.toUpperCase()}&dn=x`), HASH);
  assert.equal(gate.magnetHash("magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"), "0".repeat(40));
  assert.equal(gate.magnetHash("/Users/one/game.torrent"), null);
  assert.equal(gate.magnetHash("magnet:?dn=x"), "");
});

test("the review asks before the magnet is looked up, and only then", () => {
  const dialog = readFileSync("src/views/games/game-torrent-dialog.tsx", "utf8");
  const review = dialog.slice(dialog.indexOf("const inspect ="), dialog.indexOf("const start ="));
  const asks = review.indexOf("joinGameTorrent(");
  assert.ok(asks > 0 && asks < review.indexOf('"games_inspect_torrent"'));
  const settings = readFileSync("src/lib/settings.tsx", "utf8");
  assert.ok(settings.indexOf("syncGameTorrents()") > settings.indexOf("saveChanges(snapshot"));
});
