import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

// The Music lists of each profile are files of the desktop app. Each step here is one start of the
// app on a pretend device, with a made-up disk.
type Disk = Record<string, string>;
/** Who does it, what, and to whom. "early": before the files are opened. */
type What =
  | "follow"
  | "block"
  | "visit"
  | "mix"
  | "hide"
  | "early"
  | "tap"
  | "forget"
  | "child"
  | "make";
type Act = [who: string, what: What, name: string];
type Person = { id: string; isPrimary?: boolean; kid?: object };
type Step = {
  files?: Disk;
  local?: Disk;
  people?: Person[];
  acts?: Act[];
  locked?: string;
  /** How long a file takes to open. */
  slow?: number;
  /** Done while that file is looked for at the start; then Ben is the open one. */
  during?: [file: string, who: string, follow: string];
  restore?: string;
  /** The parts of the backup made at the end. */
  parts?: "other"[];
};
type Seen = Record<
  string,
  { liked: string[]; blocked: string[]; visits: string[]; mixes: string[]; hidden: string[] }
>;
type Done = { files: Disk; local: Disk; file: string; seen: Seen };

const [ANN, BEN, KIM, NEW] = ["p_ann_1", "p_ben_1", "p_kim_1", "p_new_1"];
const FAMILY: Person[] = [
  { id: ANN, isPrimary: true },
  { id: BEN },
  { id: KIM, kid: { age: 7, parentPinHash: null } },
];
const ROSTER = "harbor.profiles.v1";

async function run({
  files = {},
  local,
  people,
  acts,
  locked,
  slow,
  restore,
  during,
  parts,
}: Step): Promise<Done> {
  const disk = new Map(Object.entries(files));
  for (const [key, value] of Object.entries(local ?? {})) localStorage.setItem(key, value);
  const events = new EventTarget();
  Object.assign(globalThis.window, {
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  });
  const open = (id: string, who = people) => {
    const profiles = who ?? JSON.parse(localStorage.getItem(ROSTER)!).profiles;
    localStorage.setItem(ROSTER, JSON.stringify({ activeId: id, profiles }));
    events.dispatchEvent(new Event("harbor:active-profile-changed"));
  };
  if (people) open(people[0].id);
  type Given = { path?: string };
  let meanwhile = async () => {};
  Object.assign(globalThis, {
    __TAURI_INTERNALS__: {
      invoke: async (name: string, given: Given | Uint8Array, more?: { headers: Disk }) => {
        const path = (given as Given)?.path ?? "";
        if (during && path === during[0]) {
          const job = meanwhile;
          meanwhile = async () => {};
          await job();
        }
        if (name === "plugin:fs|exists")
          return disk.has(path) || [...disk.keys()].some((one) => one.startsWith(`${path}/`));
        if (name === "plugin:fs|read_text_file") {
          if (slow) await new Promise((opened) => setTimeout(opened, slow));
          if (path === locked) throw new Error("the file is in use");
          return [...new TextEncoder().encode(disk.get(path))];
        }
        if (name === "plugin:fs|remove") disk.delete(path);
        if (name === "plugin:fs|write_text_file")
          disk.set(
            decodeURIComponent(more!.headers.path),
            new TextDecoder().decode(given as Uint8Array),
          );
        return null;
      },
    },
  });
  const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
  if (restore) {
    const read = parseBackup(restore);
    assert.ok(read.ok);
    await applyBackup(read.backup);
  }
  const { startOwnLists, forgetOwnLists } = await import("../src/lib/own-lists.ts");
  startOwnLists();
  const liked = await import("../src/lib/music/liked-artists.ts");
  const blocks = await import("../src/lib/music/artist-blocks.ts");
  const recent = await import("../src/lib/music/recent-destinations.ts");
  const hidden = await import("../src/lib/music/hidden-recents.ts");
  const { flushLocalJson } = await import("../src/lib/music/local-store.ts");
  const mixes = await import("../src/lib/music/recent-context.ts");
  const { catchUpMusic } = await import("../src/lib/music/catch-up.ts");
  if (during)
    meanwhile = async () => {
      open(during[1]);
      await liked.hydrateLikedArtistStore();
      const name = during[2];
      liked.toggleLikedArtist({ id: name, connectorId: "deezer", name } as never);
      open(BEN);
    };
  await catchUpMusic();
  const ready = () =>
    Promise.all([
      liked.hydrateLikedArtistStore(),
      blocks.hydrateArtistBlockStore(),
      recent.hydrateMusicDestinations(),
      mixes.hydrateMusicRecentContexts(),
    ]);
  const artist = (name: string) => ({ id: name, connectorId: "deezer", name });
  for (const [who, what, name] of acts ?? []) {
    open(who);
    if (what === "tap" || (what === "forget" && slow)) recent.hydrateMusicDestinations();
    else if (what !== "early") await ready();
    if (what === "follow" || what === "early") liked.toggleLikedArtist(artist(name) as never);
    if (what === "block") blocks.toggleArtistBlock(artist(name), "play");
    if (what === "mix")
      mixes.recordMusicRecentContext({ kind: "playlist", id: name, name, artwork: [] });
    if (what === "child" || what === "make") {
      const list = JSON.parse(localStorage.getItem(ROSTER)!).profiles as Person[];
      const profiles =
        what === "make"
          ? [...list, { id: who }]
          : list.map((one) => (one.id === who ? { ...one, kid: { age: 7 } } : one));
      localStorage.setItem(ROSTER, JSON.stringify({ activeId: who, profiles }));
      events.dispatchEvent(new Event("harbor:profiles-updated"));
      people = profiles;
    }
    if (what === "visit" || what === "tap")
      recent.recordMusicDestination({ ...artist(name), kind: "artist", artwork: "" });
    if (what === "hide") hidden.hideMusicRecent(name);
    if (what === "forget") await forgetOwnLists(who);
    if (what === "early") await ready();
  }
  const seen: Seen = {};
  const all = JSON.parse(localStorage.getItem(ROSTER) ?? "null")?.profiles as Person[] | undefined;
  for (const { id } of all ?? []) {
    open(id, all);
    await ready();
    seen[id] = {
      liked: liked.getLikedArtists().map(({ name }) => name),
      blocked: blocks.getArtistBlocks().map(({ name }) => name),
      visits: recent.getMusicDestinations().map(({ name }) => name),
      mixes: mixes.getMusicRecentContexts().map(({ name }) => name),
      hidden: ["x", "y", "z"].filter((one) => hidden.isMusicRecentHidden(one)),
    };
  }
  await flushLocalJson();
  const file = JSON.stringify(await buildBackup(parts));
  const keys = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at)!);
  return {
    files: Object.fromEntries(disk),
    local: Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)!])),
    file,
    seen,
  };
}

const MARK = "\nDONE ";
if (process.env.OWN_STEP) {
  const done = await run(JSON.parse(process.env.OWN_STEP));
  process.stdout.write(MARK + JSON.stringify(done), () => process.exit(0));
}

function start(step: Step): Done {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const args = process.execArgv.filter((arg) => !arg.startsWith("--test"));
  const out = execFileSync(process.execPath, [...args, fileURLToPath(import.meta.url)], {
    env: { ...env, OWN_STEP: JSON.stringify(step) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return JSON.parse(out.slice(out.lastIndexOf(MARK) + MARK.length));
}

const at = (store: string) => `music-store/${store}.json`;
const follow = (id: string) => ({ key: `deezer:${id}`, id, connectorId: "deezer", name: id });
const mixesOf = (...names: string[]) => ({
  contexts: names.map((id, n) => ({ kind: "playlist", id, name: id, artwork: [], at: 9 - n })),
  links: names.map((id) => ({ key: `song-${id}`, kind: "playlist", id })),
});
const HIDDEN = "harbor.music.recents.hidden.v1";
/** What the last version left: one of each list for everybody. */
const OLD = {
  files: {
    [at("liked-artists")]: JSON.stringify([follow("Lia"), follow("Max")]),
    [at("artist-blocks")]: JSON.stringify([
      { key: "deezer:Bad", name: "Bad", match: "bad", play: true, show: false },
    ]),
    [at("recent-destinations")]: JSON.stringify([
      { ...follow("Trip"), kind: "artist", artwork: "", at: 1 },
    ]),
    [at("recent-contexts")]: JSON.stringify(mixesOf("Mix")),
  },
  local: { [HIDDEN]: '["x"]' },
};
const likes = ({ seen }: Done) =>
  Object.fromEntries(Object.entries(seen).map(([id, { liked }]) => [id, liked]));

if (!process.env.OWN_STEP) {
  test("everybody goes on from the shared Music lists until their own first change", () => {
    const first = start({ ...OLD, people: FAMILY });
    const all = {
      liked: ["Lia", "Max"],
      blocked: ["Bad"],
      visits: ["Trip"],
      mixes: ["Mix"],
      hidden: ["x"],
    };
    const kim = { liked: [], blocked: ["Bad"], visits: [], mixes: [], hidden: [] };
    assert.deepEqual(first.seen, { [ANN]: all, [BEN]: all, [KIM]: kim });
    assert.deepEqual(first.files, OLD.files, "looking writes nothing");
    const acts: Act[] = [
      [ANN, "follow", "Lia"],
      [BEN, "early", "Zoe"],
      [KIM, "block", "Worse"],
      [KIM, "visit", "Zoo"],
      [BEN, "hide", "y"],
    ];
    const next = start({ ...first, people: FAMILY, acts });
    assert.deepEqual(next.seen, {
      [ANN]: { ...all, liked: ["Max"] },
      [BEN]: { ...all, liked: ["Zoe", "Lia", "Max"], hidden: ["x", "y"] },
      [KIM]: { ...kim, blocked: ["Worse", "Bad"], visits: ["Zoo"] },
    });
    for (const [name, text] of Object.entries(OLD.files)) assert.equal(next.files[name], text);
    assert.equal(next.local[HIDDEN], OLD.local[HIDDEN]);
    // The same after the next start, and a new profile has nothing of it.
    const made = start({ ...next, people: FAMILY, acts: [[NEW, "make", ""]] });
    const people = [...FAMILY, { id: NEW }];
    assert.deepEqual(start({ files: made.files, local: made.local, people }).seen, {
      ...next.seen,
      [NEW]: { liked: [], blocked: [], visits: [], mixes: [], hidden: [] },
    });
  });

  test("a shared list that can't be opened now makes no short list of its own", () => {
    const locked = at("liked-artists");
    const acts: Act[] = [[BEN, "follow", "Zoe"]];
    const now = start({ ...OLD, people: FAMILY, acts, locked });
    assert.deepEqual(now.files, OLD.files);
    assert.deepEqual(JSON.parse(now.file).unread, ["music"]);
    assert.deepEqual(likes(start({ files: now.files, local: now.local, people: FAMILY }))[BEN], [
      "Lia",
      "Max",
    ]);
  });

  test("a deleted profile takes only its own Music lists along", () => {
    const acts: Act[] = [
      [BEN, "follow", "Zoe"],
      [BEN, "block", "Worse"],
    ];
    const before = start({ ...OLD, people: FAMILY, acts });
    assert.ok(before.files[at(`liked-artists.${BEN}`)]);
    // Ben is still open, and his last artist not yet on the disk.
    const last: Act[] = [
      [BEN, "follow", "Zac"],
      [BEN, "forget", ""],
      [ANN, "hide", "x"],
    ];
    const { files } = start({ ...before, people: FAMILY, acts: last });
    assert.deepEqual(files, OLD.files);
  });

  test("a backup keeps everybody's Music lists apart, and holds all of them for an older version", () => {
    const acts: Act[] = [
      [BEN, "follow", "Zoe"],
      [KIM, "follow", "Kid"],
      [KIM, "hide", "z"],
    ];
    const here = start({ ...OLD, people: FAMILY, acts });
    const { data } = JSON.parse(here.file);
    const all = JSON.parse(data["harbor.music.liked-artists.v1"]) as { name: string }[];
    assert.deepEqual(all.map(({ name }) => name).sort(), ["Kid", "Lia", "Max", "Zoe"]);
    const next = start({
      local: {
        [ROSTER]: JSON.stringify({ activeId: NEW, profiles: [{ id: NEW, isPrimary: true }] }),
      },
      restore: here.file,
    });
    assert.deepEqual(next.seen, here.seen);
    // On a device with lists of its own, a restore only adds.
    const other = {
      files: { [at("liked-artists")]: JSON.stringify([follow("Own")]) },
      people: FAMILY,
    };
    assert.deepEqual(likes(start({ ...other, restore: here.file })), {
      [ANN]: ["Own", "Lia", "Max"],
      [BEN]: ["Own", "Zoe", "Lia", "Max"],
      [KIM]: ["Kid"],
    });
    // A file of the last version: for the grown-ups, and what is blocked for the child as well.
    const old = JSON.parse(here.file);
    for (const key of Object.keys(old.data))
      if (/^harbor\.music\..*\.p_/.test(key)) delete old.data[key];
    const { seen } = start({ people: FAMILY, restore: JSON.stringify(old) });
    assert.deepEqual(seen[ANN].liked.sort(), ["Kid", "Lia", "Max", "Zoe"]);
    assert.deepEqual(seen[KIM], { liked: [], blocked: ["Bad"], visits: [], mixes: [], hidden: [] });
  });

  test("a file of one part gives nobody the Music lists of someone who isn't here", () => {
    const nothing = { liked: [], blocked: [], visits: [], mixes: [], hidden: [] };
    const both = FAMILY.slice(0, 2);
    const bens = (["follow", "block", "visit", "mix"] as const).map((what): Act => [
      BEN,
      what,
      "Zoe",
    ]);
    const anns: Record<string, Act[]> = {
      missing: [],
      empty: [
        [ANN, "follow", "Lia"],
        [ANN, "follow", "Lia"],
      ],
      filled: [[ANN, "follow", "Lia"]],
    };
    for (const [part, acts] of Object.entries(anns)) {
      const all: Act[] = [...acts, ...bens, [BEN, "hide", "y"]];
      const there = start({ people: both, acts: all, parts: ["other"] });
      assert.equal(there.seen[BEN].liked.length, 1);
      const hers = { ...nothing, liked: part === "filled" ? ["Lia"] : [] };
      const alone = start({ people: [FAMILY[0]], restore: there.file });
      assert.deepEqual(alone.seen[ANN], hers, part);
      const together = start({ people: both, restore: there.file });
      assert.deepEqual(together.seen, { ...there.seen, [ANN]: hers });
    }
  });

  /** What an older version adds to the lists it has for everybody. */
  function onOlder({ files, local }: Pick<Done, "files" | "local">) {
    const more = (store: string, one: object) =>
      JSON.stringify([one, ...JSON.parse(files[at(store)] ?? "[]")]);
    const { contexts, links } = mixesOf("Later");
    contexts[0].at = Date.now() + 1000;
    const mixes = JSON.parse(files[at("recent-contexts")] ?? '{"contexts":[],"links":[]}');
    return {
      files: {
        ...files,
        [at("liked-artists")]: more("liked-artists", follow("Four")),
        [at("artist-blocks")]: more("artist-blocks", {
          key: "deezer:Loud",
          name: "Loud",
          match: "loud",
          play: true,
          show: true,
        }),
        [at("recent-destinations")]: more("recent-destinations", {
          ...follow("There"),
          kind: "artist",
          artwork: "",
          at: Date.now() + 1e3,
        }),
        [at("recent-contexts")]: JSON.stringify({
          contexts: [...contexts, ...mixes.contexts],
          links: [...links, ...mixes.links],
        }),
      },
      local: { ...local, [HIDDEN]: JSON.stringify([...JSON.parse(local[HIDDEN] ?? "[]"), "z"]) },
    };
  }
  const OWN: Act[] = [ANN, KIM].flatMap((who): Act[] => [
    [who, "follow", "Own"],
    [who, "block", "Worse"],
    [who, "visit", "Zoo"],
    [who, "mix", "Tape"],
    [who, "hide", "y"],
  ]);
  const back = {
    [ANN]: {
      liked: ["Four", "Own", "Lia", "Max"],
      blocked: ["Loud", "Worse", "Bad"],
      visits: ["There", "Zoo", "Trip"],
      mixes: ["Later", "Tape", "Mix"],
      hidden: ["x", "y", "z"],
    },
    [KIM]: {
      liked: ["Own"],
      blocked: ["Loud", "Worse", "Bad"],
      visits: ["Zoo"],
      mixes: ["Tape"],
      hidden: ["y"],
    },
  };

  test("what an older version saved after going back to it is there after the next update", () => {
    const first = start({ ...OLD, people: FAMILY, acts: OWN });
    const next = start({ ...onOlder(first), people: FAMILY });
    assert.deepEqual({ [ANN]: next.seen[ANN], [KIM]: next.seen[KIM] }, back);
    assert.deepEqual(next.seen[BEN].liked, ["Four", "Lia", "Max"]);
    // Once: what goes now stays away.
    const acts: Act[] = [[ANN, "follow", "Four"]];
    const last = start({ ...start({ ...next, people: FAMILY, acts }), people: FAMILY });
    assert.deepEqual(last.seen[ANN].liked, ["Own", "Lia", "Max"]);
  });

  test("a change made while the lists are still looked through stays", () => {
    const first = start({ ...OLD, people: FAMILY, acts: OWN });
    const kims = at(`liked-artists.${KIM}`);
    const next = start({ ...onOlder(first), people: FAMILY, during: [kims, ANN, "New"] });
    assert.deepEqual(next.seen[ANN].liked, ["Four", "New", "Own", "Lia", "Max"]);
    // Also at the first start of this version, for a list that begins just then.
    const anns = at(`liked-artists.${ANN}`);
    const begun = start({ ...OLD, people: FAMILY, during: [anns, BEN, "Lia"] });
    assert.deepEqual(likes(begun), { [ANN]: ["Lia", "Max"], [BEN]: ["Max"], [KIM]: [] });
  });

  test("a new backup restored in an older version, and more saved there, come along", () => {
    const { file } = start({ ...OLD, people: FAMILY, acts: OWN });
    // An older version puts the lists it knows in files, and leaves the others where they are.
    const local = { ...(JSON.parse(file).data as Disk) };
    const files: Disk = {};
    for (const store of [
      "liked-artists",
      "artist-blocks",
      "recent-destinations",
      "recent-contexts",
    ]) {
      files[at(store)] = local[`harbor.music.${store}.v1`];
      delete local[`harbor.music.${store}.v1`];
    }
    const next = start({ ...onOlder({ files, local }) });
    assert.deepEqual({ [ANN]: next.seen[ANN], [KIM]: next.seen[KIM] }, back);
  });

  test("someone who leaves and is back before the file is open loses nothing", () => {
    const acts: Act[] = [
      [ANN, "tap", "One"],
      [BEN, "tap", "Two"],
      [ANN, "tap", "Three"],
    ];
    const { seen } = start({ ...OLD, people: FAMILY, acts, slow: 20 });
    assert.deepEqual(seen[ANN].visits.sort(), ["One", "Three", "Trip"]);
    assert.deepEqual(seen[BEN].visits.sort(), ["Trip", "Two"]);
  });

  test("nothing is written for a profile that is deleted while its file opens", () => {
    const acts: Act[] = [
      [BEN, "tap", "Two"],
      [BEN, "forget", ""],
      [ANN, "hide", "x"],
    ];
    const { files } = start({ ...OLD, people: FAMILY, acts, slow: 20 });
    assert.deepEqual(files, OLD.files);
  });

  test("who becomes a child while open sees nothing of the grown-ups any more", () => {
    const acts: Act[] = [
      [BEN, "child", ""],
      [BEN, "follow", "Kid"],
      [BEN, "hide", "y"],
    ];
    const { seen } = start({ ...OLD, people: FAMILY, acts });
    const own = { liked: ["Kid"], blocked: ["Bad"], visits: [], mixes: [], hidden: ["y"] };
    assert.deepEqual(seen[BEN], own);
  });
}
