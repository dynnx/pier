import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import { hookHarness } from "./helpers/hook-harness.ts";

// The phone called every title in the history watched. One tap then took all ticks off the show.
const remote = new URL("../src/views/mobile/mobile-remote.tsx", import.meta.url).href;
const hook = registerHooks({
  load: (url, context, next) =>
    url === remote
      ? {
          format: "module",
          shortCircuit: true,
          source: "export const useMobileRemote = () => globalThis.fakeRemote;",
        }
      : next(url, context),
});
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { DetailActions } = await import("../src/views/mobile/mobile-detail/actions.tsx");
const { ConfirmActionModal } = await import("../src/components/confirm-action-modal.tsx");
hook.deregister();
const { seenTitles } = await import("../src/lib/remote/seen-titles.ts").catch(() => ({
  seenTitles: null as any,
}));
globalThis.fetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;

/** Opens the menu of a title on the phone, taps Watched and answers what is asked. */
async function tapWatched(
  library: object,
  { answer = "", simkl = false, meta = {}, imdbId = "" } = {},
) {
  const sent: any[] = [];
  (globalThis as any).fakeRemote = {
    connected: true,
    snapshot: { idle: false, library, trackers: { simkl } },
    openOnHost() {},
    sendCommand: (command: any) => sent.push(command),
  };
  const root = createRoot(document.getElementById("root")!);
  const title = { id: "tt100", type: "series", name: "Show", ...meta } as any;
  await React.act(async () =>
    root.render(
      <SettingsProvider>
        <DetailActions
          meta={title}
          detail={imdbId ? ({ imdbId } as any) : null}
          title={title.name}
          trailerId={null}
          onPlay={() => {}}
        />
        <ConfirmActionModal />
      </SettingsProvider>,
    ),
  );
  const press = (part: string) => {
    const button = [...document.querySelectorAll("button")].find((el) =>
      `${el.textContent} ${el.getAttribute("aria-label")}`.includes(part),
    );
    assert.ok(button, part);
    return React.act(async () => button.click());
  };
  await press("More actions");
  const said = document.body.textContent!.includes("Marked as watched");
  await press("as watched");
  const dialogs = [...document.querySelectorAll('[role="dialog"]')];
  const question = dialogs.map((el) => el.textContent!).find((text) => text.includes("Cancel"));
  const focused = document.activeElement?.textContent;
  const early = sent.length;
  if (answer) await press(answer);
  await React.act(async () => root.unmount());
  return { said, op: sent[0]?.op, question, focused, early };
}
const lists = { favorites: [], watchlist: [], continueWatching: [], local: [] };
const begun = [{ id: "tt100", type: "series", name: "Show" }];

test("a show that was only begun is not called watched, and a tap marks it", async () => {
  const { said, op } = await tapWatched({ ...lists, history: begun, watched: [] });
  assert.equal(said, false);
  assert.deepEqual(op, { kind: "watched", on: true });
});

const seenShow = { ...lists, history: [], watched: ["tt100"] };

test("a show ticked as a whole is called watched, and is asked about before the ticks go", async () => {
  const { said, op, question, focused, early } = await tapWatched(seenShow, {
    answer: "Mark as unwatched",
  });
  assert.equal(said, true);
  assert.equal(early, 0, "nothing goes out before the answer");
  assert.equal(focused, "Cancel", "Cancel is the safe default");
  assert.equal(
    question,
    "Unwatch the whole show?This marks every episode of Show as unwatched.CancelMark as unwatched",
  );
  assert.deepEqual(op, { kind: "watched", on: false });
  const kept = await tapWatched(seenShow, { answer: "Cancel" });
  assert.equal(kept.op, undefined);
});

test("the question names Simkl only when its history really changes", async () => {
  const named = async (options: object) =>
    (await tapWatched(seenShow, { answer: "Cancel", simkl: true, ...options })).question!.includes(
      "It also removes these episodes from your Simkl history.",
    );
  assert.equal(await named({}), true);
  assert.equal(await named({ simkl: false }), false);
  assert.equal(await named({ meta: { type: "anime" }, imdbId: "tt100" }), false);
});

test("a film asks what the computer asks, but only with Simkl connected", async () => {
  const seenFilm = { ...lists, history: [], watched: ["tt9"] };
  const film = { meta: { id: "tt9", type: "movie", name: "Film" } };
  const asked = await tapWatched(seenFilm, { ...film, simkl: true, answer: "Unwatch everywhere" });
  assert.equal(asked.early, 0);
  assert.equal(asked.focused, "Cancel");
  assert.equal(
    asked.question,
    'Unwatch this movie?Simkl has no separate unwatched state. Unwatching "Film" removes it from your Simkl library and watch history.CancelUnwatch everywhere',
  );
  assert.deepEqual(asked.op, { kind: "watched", on: false });
  assert.equal(
    (await tapWatched(seenFilm, { ...film, simkl: true, answer: "Cancel" })).op,
    undefined,
  );
  const plain = await tapWatched(seenFilm, film);
  assert.equal(plain.question, undefined);
  assert.deepEqual(plain.op, { kind: "watched", on: false });
});

test("marking something watched asks nothing", async () => {
  const { question, op } = await tapWatched({ ...lists, history: begun, watched: [] });
  assert.equal(question, undefined);
  assert.deepEqual(op, { kind: "watched", on: true });
});

test("the computer sends films seen to the end and whole shows, not what was begun", () => {
  assert.ok(seenTitles, "the computer has a list of what was seen");
  const film = (_id: string, state: object, type = "movie") => ({ _id, type, name: _id, state });
  const seen = seenTitles(
    [new Set(["tt1", "tmdb:movie:9"]), new Set(["tt2"])],
    [
      film("tt3", { flaggedWatched: 1, timesWatched: 1 }),
      film("tt4", { timeOffset: 600_000, duration: 6_000_000 }),
      film("tt5", { flaggedWatched: 1, timesWatched: 1 }, "series"),
    ] as any,
    [
      { type: "movie", imdb: "tt6" },
      { type: "episode", showImdb: "tt7", imdb: "tt8" },
    ] as any,
  );
  assert.deepEqual(seen.sort(), ["tmdb:movie:9", "tt1", "tt2", "tt3", "tt6"]);
  const host = readFileSync(new URL("../src/lib/remote/host-mount.tsx", import.meta.url), "utf8");
  assert.match(host, /watched: seenTitles\(/);
});

test("a phone page from before cannot wipe the ticks of a show that is only begun", async () => {
  const done: any[] = [];
  const flagged = new Set(["tt200"]);
  const unused = new Proxy({}, { get: () => () => assert.fail("not part of this") });
  const h = hookHarness("src/lib/remote/library-commands.ts", "runLibraryAction", {
    "@/lib/watchlist": unused,
    "@/lib/media-context-actions": {
      requireMediaActionSuccess: (answer: any) => answer,
      setContextWatched: async (meta: any, on: boolean) => done.push([meta.id, on]),
    },
    "@/lib/media-favorites": unused,
    "@/lib/profiles": unused,
    "@/lib/simkl/ids": unused,
    "@/lib/simkl/list-status": unused,
    "@/lib/anilist/sync": unused,
    "@/lib/anilist/mutations": unused,
    "@/lib/mal/mutations": unused,
    "@/lib/watched-flag": { isWatchedFlagged: (id: string) => flagged.has(id) },
  });
  const tap = (metaId: string, metaType: string, on: boolean, imdbId?: string) =>
    h.render({ metaId, metaType, name: "", imdbId, op: { kind: "watched", on } });
  await tap("tt100", "series", false);
  assert.deepEqual(done, [], "the ticks stay");
  await tap("tt200", "series", false);
  await tap("tmdb:tv:2", "series", false, "tt200");
  await tap("tt100", "series", true);
  await tap("tt300", "movie", false);
  assert.deepEqual(done, [
    ["tt200", false],
    ["tmdb:tv:2", false],
    ["tt100", true],
    ["tt300", false],
  ]);
});
