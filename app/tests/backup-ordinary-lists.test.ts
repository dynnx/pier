import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

// BUG 84: chats, what plays next and other lists were left out of the usual backup without a word,
// because the ids of the app and ordinary links looked like keys.
const { applyBackup, buildBackup, parseBackup, USUAL_SECTIONS } =
  await import("../src/lib/backup.ts");

const ME = "p_mqxx2agk_ez1zro";
const CHATS = `harbor.assistant.chats.v1.${ME}`;
const QUEUE = `harbor.queue.v2.profile.${ME}`;
const SOUND = "harbor.music.listening-profiles.v1";
const CONTEXTS = "harbor.music.recent-contexts.v1";
const DESTINATIONS = "harbor.music.recent-destinations.v1";
const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const get = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
const start = () => {
  localStorage.clear();
  put("harbor.profiles.v1", {
    activeId: ME,
    profiles: [{ id: ME, name: "Sam", isPrimary: true, settingsLinked: true }],
  });
};
const saved = async () => JSON.stringify(await buildBackup([...USUAL_SECTIONS]));
const restore = async (text: string) => {
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
};
beforeEach(start);

const chat = (id: string, text: string, updatedAt = 5) => ({
  id,
  title: text.slice(0, 80),
  createdAt: 1,
  updatedAt,
  messages: [
    { id: "7c1f0a52-6f0e-4d0b-9f43-0d5b8a3c9e11", role: "user", text, at: 1 },
    {
      id: "e2b9d1c4-13a7-4b7e-8a51-5f2c7d9e0b36",
      role: "assistant",
      text: "Here is one.",
      at: 2,
      titles: [
        {
          id: "tt0111161",
          type: "movie",
          name: "One",
          poster: "https://image.tmdb.org/t/p/w500/9cqNxx0GxF0bflZmeSMuL5tnGzr.jpg",
        },
      ],
      changes: [
        {
          id: "0f4e2d3c-9b8a-4c7d-8e6f-1a2b3c4d5e6f",
          kind: "collection-created",
          collectionId: "col_1734890000000_ab12",
          items: [],
          state: "applied",
        },
      ],
    },
  ],
});
const FIRST = "3b241101-e2bb-4255-8caf-4136c566a962";
const SECOND = "9f1c2b7e-5d64-4a7b-b0f3-8e2d6c5a4b10";
const LINKS =
  "Is https://www.imdb.com/title/tt0111161/ like https://en.wikipedia.org/wiki/2001:_A_Space_Odyssey_(film)?";

const queue = {
  items: [
    {
      id: "5d0c9a1e-77b2-4d5f-9c3a-6b1e8f2d4a70",
      addedAt: 3,
      meta: {
        id: "tt0903747",
        type: "series",
        name: "Two",
        poster: "https://images.metahub.space/poster/small/tt0903747/img",
        links: [{ name: "9.5", category: "imdb", url: "https://imdb.com/title/tt0903747" }],
        trailers: [{ source: "HhesaQXLuRY", type: "Trailer" }],
      },
      episode: { season: 1, episode: 2 },
    },
  ],
  history: [],
  resumeItemId: "5d0c9a1e-77b2-4d5f-9c3a-6b1e8f2d4a70",
  sleepAtEnd: false,
};
const sound = [
  { id: "a4c3e2f1-0b9d-4e8c-8f7a-2d1c0b9e8f7a", name: "Headphones", settings: { gain: 2 } },
];
const contexts = {
  contexts: [
    {
      kind: "playlist",
      id: "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdF",
      name: "Morning",
      artwork: ["https://i.ytimg.com/vi/abc/hq.jpg"],
      at: 7,
    },
  ],
  links: [
    { key: "youtube:HhesaQXLuRY", kind: "playlist", id: "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdF" },
  ],
};
const destinations = [
  { kind: "album", id: "4aawyAB9vmqN3uQ7FjRGTy", name: "Global", connectorId: "spotify", at: 9 },
];

test("chats, what plays next, sound profiles and recent Music go along with real ids and links", async () => {
  const all: Record<string, unknown> = {
    [CHATS]: [chat(FIRST, "What to watch?"), chat(SECOND, LINKS)],
    [QUEUE]: queue,
    [SOUND]: sound,
    [CONTEXTS]: contexts,
    [DESTINATIONS]: destinations,
  };
  for (const [key, value] of Object.entries(all)) put(key, value);
  const text = await saved();
  start();
  await restore(text);
  // Recent Music is each person's own.
  for (const [key, value] of Object.entries(all))
    assert.deepEqual(get(key) ?? get(`${key}.${ME}`), value, key);
});

test("only the chat with a key or a sign-in in it stays out, and it stays here", async () => {
  const KEYS = [
    "my key is MADEUP4f9a8b7c6d5e4f3a2b1c",
    "my key is 6d1f0a52-6f0e-4d0b-9f43-MADEUP3c9e11 for it",
    "try http://sam:MADEUP@tv.example/list now",
    "try https://addon.example/MADEUP4f9a8b7c6d5e4f/manifest.json now",
    "try https://addon.example/MADEUP/manifest.json now",
    "try https://tv.example/get.php?username=u&password=MADEUP now",
    "try http://tv.example:8080/live/u/MADEUP/1.ts now",
    "try https://tv.example/a#token=MADEUP now",
    "try https://tv.example/6d1f0a52-6f0e-4d0b-9f43-0d5b8a3c9e11/MADEUP now",
    "https://addon.example/c/MADEUP",
    "my key is MADEUP7f4a9b2c1d.x7Yh3kPq9LmN2bVc.a8Tr5wZe1QsXd6Uf here",
    "see https://blog.example.com/MADEUP now",
    "see https://www.youtube.com/watch?v=HhesaQXLuRY&x=MADEUP now",
    "see https://www.imdb.com/title/tt0111161/#MADEUP1 now",
    "see https://www.imdb.com/title/tt0111161%3Fkey%3DMADEUP now",
    "see https://sam:MADEUP@www.imdb.com/title/tt0111161/ now",
  ];
  for (const secret of KEYS) {
    start();
    put(CHATS, [chat(FIRST, "What to watch?"), chat(SECOND, secret)]);
    const text = await saved();
    assert.doesNotMatch(text, /MADEUP/, secret);
    const kept = JSON.parse(JSON.parse(text).data[CHATS]);
    assert.deepEqual(kept, [chat(FIRST, "What to watch?")], secret);
    await restore(text);
    assert.deepEqual(
      get(CHATS)
        .map((one: { id: string }) => one.id)
        .sort(),
      [FIRST, SECOND],
      secret,
    );
    assert.ok(localStorage.getItem(CHATS)!.includes(secret), secret);
  }
});

test("an address in the queue or in recent Music stays out, the rest goes", async () => {
  const [item] = queue.items;
  put(QUEUE, {
    ...queue,
    items: [
      {
        ...item,
        meta: { ...item.meta, addonOrigin: { id: "a", base: "https://a.example/MADEUP" } },
      },
    ],
  });
  const seed = { id: "x", title: "S", playbackUrl: "https://s.example/MADEUP", artwork: "" };
  put(CONTEXTS, { ...contexts, contexts: [{ ...contexts.contexts[0], seed }] });
  put(DESTINATIONS, [
    ...destinations,
    { kind: "album", id: "https://m.example/MADEUP", name: "M", at: 1 },
  ]);
  const before = [QUEUE, CONTEXTS].map(get);
  const text = await saved();
  assert.doesNotMatch(text, /MADEUP/);
  const { data } = JSON.parse(text);
  assert.equal(JSON.parse(data[QUEUE]).items[0].meta.name, "Two");
  assert.equal(JSON.parse(data[CONTEXTS]).contexts[0].seed.title, "S");
  assert.deepEqual(JSON.parse(data[DESTINATIONS]), destinations);
  await restore(text);
  assert.deepEqual([QUEUE, CONTEXTS].map(get), before);
});

test("a restore takes no chat, queued title or sound profile made since", async () => {
  put(CHATS, [chat(FIRST, "Old words", 5)]);
  put(QUEUE, queue);
  put(SOUND, sound);
  const text = await saved();
  put(CHATS, [chat(SECOND, "New one", 9), chat(FIRST, "Old words and more", 8)]);
  put(QUEUE, { ...queue, items: [{ ...queue.items[0], id: "new" }], sleepAtEnd: true });
  put(SOUND, [{ ...sound[0], id: "new" }]);
  await restore(text);
  assert.deepEqual(get(CHATS), [chat(SECOND, "New one", 9), chat(FIRST, "Old words and more", 8)]);
  const ids = (list: { id: string }[]) => list.map((one) => one.id);
  assert.deepEqual(ids(get(QUEUE).items), ["new", queue.items[0].id]);
  assert.equal(get(QUEUE).sleepAtEnd, true);
  assert.deepEqual(ids(get(SOUND)), ["new", sound[0].id]);
});

test("a list nobody listed goes along with a real id too", async () => {
  const value = [{ id: FIRST, note: "Later" }];
  put("harbor.something.new.v1", value);
  assert.deepEqual(JSON.parse(JSON.parse(await saved()).data["harbor.something.new.v1"]), value);
  put("harbor.something.new.v1", [{ id: "a", code: FIRST }]);
  assert.equal(JSON.parse(await saved()).data["harbor.something.new.v1"], undefined);
});

test("the note of what was left out has no name in it that is itself a key", async () => {
  for (const key of [QUEUE, SOUND, CHATS]) {
    start();
    put(key, {
      "https://addon.example/MADEUP/manifest.json": true,
      "https://tv.example/MADEUP": [{ id: "a" }],
      token: "MADEUP",
    });
    assert.doesNotMatch(await saved(), /MADEUP/, key);
  }
});

test("a key that is the name of a field stays out", async () => {
  const NAMES = ["MADEUP4f9a8b7c6d5e4f3a2b1c", "MADEUP1b-6f0e-4d0b", "MADEUP7 ", "MADEUP.a8Tr5wZe"];
  for (const name of NAMES) {
    start();
    const [item] = queue.items;
    put(QUEUE, {
      ...queue,
      [name]: true,
      items: [item, { ...item, id: "b", meta: { [name]: 1 } }],
    });
    put(SOUND, [{ ...sound[0], settings: { [name]: 2 } }]);
    const text = await saved();
    assert.doesNotMatch(text, /MADEUP/, name);
    assert.equal(JSON.parse(JSON.parse(text).data[QUEUE]).items[0].meta.name, "Two");
    await restore(text);
    assert.ok(localStorage.getItem(QUEUE)!.includes(name), name);
    assert.ok(localStorage.getItem(SOUND)!.includes(name), name);
  }
});
