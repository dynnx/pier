import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { TogetherClient } from "../src/lib/together/client";
import {
  buildInviteUrl,
  parseSimpleInvite,
  parseTogetherDeepLink,
} from "../src/lib/together/invite";
import { interpretRoomEntry } from "../src/lib/together/room-entry";
import { CANNOT_CONNECT, NO_ROOM, generateSimpleCode } from "../src/lib/together/simple";
import { isSimpleCode, roomKeys, seal, showCode, unseal } from "../src/lib/together/simple/code";
import { scrub } from "../src/lib/together/simple/scrub";

// Two message servers in memory. Each takes MQTT packets and hands a PUBLISH to everyone subscribed.
const seen: Uint8Array[] = [];
const down = new Set<string>();
const sockets = new Set<FakeWebSocket>();
/** Milliseconds a message from one to another takes longer than usual. */
let late: (from: FakeWebSocket, to: FakeWebSocket) => number = () => 0;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

class FakeWebSocket {
  static OPEN = 1;
  readyState = 0;
  binaryType = "";
  topics = new Set<string>();
  cut = false;
  onopen: any = null;
  onmessage: any = null;
  onclose: any = null;
  onerror: any = null;
  readonly url: string;

  constructor(url: string) {
    this.url = url;
    setTimeout(() => {
      if (down.has(url)) {
        this.readyState = 3;
        this.onclose?.({});
        return;
      }
      this.readyState = 1;
      sockets.add(this);
      this.onopen?.({});
    }, 1);
  }
  reply(bytes: Uint8Array, longer = 0) {
    setTimeout(
      () => {
        if (!this.cut) this.onmessage?.({ data: bytes.slice().buffer });
      },
      longer + 2 + Math.random() * 6,
    );
  }
  send(packet: Uint8Array) {
    if (this.cut) return;
    let at = 1;
    while (packet[at] & 128) at += 1;
    const body = packet.subarray(at + 1);
    const kind = packet[0] >> 4;
    if (kind === 1) this.reply(new Uint8Array([0x20, 2, 0, 0]));
    if (kind === 8) {
      let i = 2;
      while (i < body.length) {
        const n = (body[i] << 8) | body[i + 1];
        this.topics.add(text(body.subarray(i + 2, i + 2 + n)));
        i += 3 + n;
      }
      this.reply(new Uint8Array([0x90, 3, body[0], body[1], 0]));
    }
    if (kind === 12) this.reply(new Uint8Array([0xd0, 0]));
    if (kind === 3) {
      seen.push(packet.slice());
      const n = (body[0] << 8) | body[1];
      const topic = text(body.subarray(2, 2 + n));
      for (const s of sockets)
        if (s.url === this.url && s.topics.has(topic)) s.reply(packet.slice(), late(this, s));
    }
  }
  close() {
    this.readyState = 3;
    sockets.delete(this);
    this.onclose?.({});
  }
}
(globalThis as any).WebSocket = FakeWebSocket;
(globalThis as any).window ??= globalThis;

const clients: TogetherClient[] = [];
afterEach(() => {
  for (const c of clients.splice(0)) c.leave();
  down.clear();
  late = () => 0;
  seen.length = 0;
});

function person(name: string) {
  const c = new TogetherClient("", `id-${name}`, name);
  const events: any[] = [];
  c.on((e) => events.push(e));
  clients.push(c);
  return Object.assign(c, { events });
}

async function until(what: string, ok: () => boolean, ms = 4_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`waited in vain for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const names = (c: TogetherClient) =>
  c
    .getSnapshot()
    .participants.map((p) => p.name)
    .sort()
    .join();

async function party(...all: string[]) {
  const code = generateSimpleCode();
  const people = all.map(person);
  people[0].join(code, undefined, "start");
  await until("the host is in", () => people[0].getSnapshot().state === "joined");
  for (const p of people.slice(1)) {
    p.join(code);
    await until("a guest is in", () => p.getSnapshot().state === "joined");
  }
  await until("everyone sees everyone", () =>
    people.every((p) => p.getSnapshot().participants.length === all.length),
  );
  return { code, people };
}

const state = (by: string, over = {}) =>
  ({
    mediaId: "tt0111161",
    mediaTitle: "A film",
    posterUrl: null,
    episode: null,
    positionSeconds: 10,
    playing: true,
    updatedAt: Date.now(),
    updatedBy: by,
    hostClientId: null,
    ...over,
  }) as any;

test("codes have eight characters, never look like a listening room, and can be written with a dash", () => {
  for (let i = 0; i < 200; i++) assert.ok(isSimpleCode(generateSimpleCode()));
  assert.equal(isSimpleCode("LTABCDEF"), false);
  assert.equal(isSimpleCode("ABCDEFG1"), false);
  assert.equal(showCode("ABCDEFGH"), "ABCD-EFGH");
  assert.deepEqual(interpretRoomEntry("abcd efgh"), {
    kind: "code",
    code: "ABCDEFGH",
  });
  assert.deepEqual(interpretRoomEntry("ABC234"), {
    kind: "code",
    code: "ABC234",
  });
});

test("the invite link carries the code and nothing else", () => {
  const link = buildInviteUrl("wss://my-relay.example.test", "ABCDEFGH");
  assert.equal(link, "https://dynnx.github.io/harbor-together/#ABCD-EFGH");
  const room = { relayUrl: "", roomCode: "ABCDEFGH" };
  assert.deepEqual(parseSimpleInvite(link), room);
  assert.deepEqual(parseTogetherDeepLink("harbor://together?code=ABCD-EFGH"), room);
  assert.equal(parseTogetherDeepLink("harbor://together?code=LTAB-CDEF"), null);
  assert.equal(parseTogetherDeepLink("harbor://together?code=ABCD"), null);
});

test("the key is the same in every Pier, and only that key opens a message", async () => {
  const keys = await roomKeys("ABCDEFGH");
  const native = crypto.subtle.deriveBits;
  (crypto.subtle as any).deriveBits = undefined;
  const { pbkdf2Async } = await import("@noble/hashes/pbkdf2");
  const { sha256 } = await import("@noble/hashes/sha2");
  const same = await pbkdf2Async(sha256, "ABCDEFGH", "harbor-together|1", {
    c: 600_000,
    dkLen: 48,
  });
  (crypto.subtle as any).deriveBits = native;
  assert.deepEqual(keys.key, same.slice(0, 32));
  assert.equal(keys.topic, Buffer.from(same.slice(32)).toString("hex"));
  const box = seal(keys, "u", { hi: "there" });
  assert.deepEqual(unseal(keys, "u", box), { hi: "there" });
  assert.equal(unseal(keys, "d", box), null, "a message cannot be replayed the other way");
  assert.equal(unseal(await roomKeys("ABCDEFGJ"), "u", box), null);
  box[20] ^= 1;
  assert.equal(unseal(keys, "u", box), null);
});

test("addresses, paths and add-on keys never leave this Pier", () => {
  const out: any = scrub({
    t: "state",
    state: {
      mediaId: "local:/Users/someone/Movies/film.mkv",
      mediaTitle: "https://cdn.example.test/film.mkv?token=SECRET",
      posterUrl: "https://plex.example.test/photo?X-Plex-Token=SECRET",
      positionSeconds: 4,
    },
    location: {
      kind: "meta",
      id: "tt0111161",
      addonId: "https://addon.example.test/SECRET/manifest.json",
      poster: "http://192.168.1.5/poster.jpg?key=SECRET",
      background: "https://image.tmdb.org/t/p/original/a.jpg?x=SECRET",
    },
    path: "player:local:SECRET.mkv",
    avatar: "https://example.test/SECRET.png",
  });
  const raw = JSON.stringify(out);
  for (const word of ["SECRET", "someone", "192.168", "example.test"])
    assert.ok(!raw.includes(word), `${word} in ${raw}`);
  assert.match(out.state.mediaId, /^private:[0-9a-f]{20}$/);
  assert.equal(out.location.background, "https://image.tmdb.org/t/p/original/a.jpg");
  assert.equal(out.location.poster, "https://images.metahub.space/poster/medium/tt0111161/img");
  assert.equal(scrub({ path: "grid:Action / Drama" }).path, "grid:Action / Drama");
  assert.deepEqual(scrub(out), out);
});

test("create, join by code, play, pause, seek, chat and leave; the servers read none of it", async () => {
  const { code, people } = await party("Ana", "Ben", "Cas");
  const [ana, ben, cas] = people;
  assert.equal(names(ben), "Ana,Ben,Cas");
  assert.equal(ben.getSnapshot().hostClientId, "id-Ana");
  const got = () => ben.getSnapshot().syncState;
  ana.publishState(state("id-Ana"));
  await until("play", () => got()?.playing === true);
  ana.publishState(state("id-Ana", { playing: false, positionSeconds: 33 }));
  await until("pause", () => got()?.playing === false);
  ana.publishState(state("id-Ana", { positionSeconds: 900 }));
  await until("seek", () => got()?.positionSeconds === 900);
  ben.sendChat("hello from ben");
  await until("chat", () =>
    [ana, ben, cas].every((c) => c.events.some((e: any) => e.kind === "chat")),
  );
  assert.equal(cas.events.filter((e: any) => e.kind === "chat").length, 1, "two servers, one chat");
  ben.leave();
  await until("ben is gone", () => names(ana) === "Ana,Cas" && names(cas) === "Ana,Cas");
  const wire = seen.map((p) => Buffer.from(p).toString("latin1")).join("");
  for (const word of ["hello from ben", "Ana", "tt0111161", code, showCode(code)])
    assert.ok(!wire.includes(word), word);
});

test("when the host leaves, the room goes on with the one who was there longest", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [ana, ben, cas] = people;
  ana.publishState(state("id-Ana", { positionSeconds: 77 }));
  await until("play", () => cas.getSnapshot().syncState?.positionSeconds === 77);
  ana.leave();
  await until("ben is host", () =>
    [ben, cas].every((c) => c.getSnapshot().hostClientId === "id-Ben" && names(c) === "Ben,Cas"),
  );
  cas.sendChat("still here");
  await until("chat after", () => ben.events.some((e: any) => e.kind === "chat"));
  ben.publishState(state("id-Ben", { positionSeconds: 120 }));
  await until("ben leads", () => cas.getSnapshot().syncState?.positionSeconds === 120);
  const late = person("Dee");
  late.join(ben.getSnapshot().room!);
  await until("a late friend", () => names(late) === "Ben,Cas,Dee");
  assert.equal(late.getSnapshot().syncState?.positionSeconds, 120);
});

const wires = (c: TogetherClient): FakeWebSocket[] =>
  (c as any).ws.bus.servers.map((s: any) => s.ws);

/**
 * What `from` says reaches `to` this much later than anything else. Longer than it takes the next one
 * to say a second time that they run the room, as the first time can get lost.
 */
function slow(...ways: [TogetherClient, TogetherClient, number][]) {
  const list = ways.map(([from, to, ms]) => [wires(from), wires(to), ms] as const);
  late = (a, b) => list.find(([from, to]) => from.includes(a) && to.includes(b))?.[2] ?? 0;
}
const said = (c: any, kind: string) => c.events.filter((e: any) => e.kind === kind);
const agree = (host: string, list: string, ...all: TogetherClient[]) =>
  until(
    `${list} with ${host} as host`,
    () => all.every((c) => c.getSnapshot().hostClientId === host && names(c) === list),
    // The next one takes a lost room over after this much silence.
    15_000,
  );

test("the last words of the host may come after the first word of the next one", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [ana, ben, cas] = people;
  slow([ana, cas, 4_000]);
  ana.leave();
  await agree("id-Ben", "Ben,Cas", ben, cas);
  await new Promise((r) => setTimeout(r, 4_200));
  await agree("id-Ben", "Ben,Cas", ben, cas);
  assert.equal(said(cas, "participant-left").length, 1, "told once");
});

test("four people, and the next one leaves right after the host", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee");
  const [ana, ben, cas, dee] = people;
  slow([ana, dee, 4_500], [ben, dee, 4_000]);
  ana.leave();
  await until("ben runs the room", () => !!(ben as any).ws?.hub);
  ben.leave();
  await agree("id-Cas", "Cas,Dee", cas, dee);
  await new Promise((r) => setTimeout(r, 4_700));
  await agree("id-Cas", "Cas,Dee", cas, dee);
});

test("someone who comes back after the room moved on is there once, for everybody", async () => {
  const { people, code } = await party("Ana", "Ben", "Cas");
  const [ana, ben, cas] = people;
  slow([ana, cas, 4_000]);
  ana.leave();
  await agree("id-Ben", "Ben,Cas", ben, cas);
  const again = person("Ana");
  again.join(code);
  await agree("id-Ben", "Ana,Ben,Cas", ben, cas, again);
});

test("a Pier without this repair can still be in the room", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee");
  const [ana, ben, cas, dee] = people;
  // What an older one does: it compares nothing, and its first list as the new one names no host.
  for (const c of [ana, ben, cas]) (c as any).ws.settle = () => {};
  const beacon = (ben as any).ws.beacon;
  (ben as any).ws.beacon = function (this: any) {
    const { hub } = this;
    if (hub?.waiting) hub.backup = () => ({ ...Object.getPrototypeOf(hub).backup.call(hub), h: null, w: [] });
    beacon.call(this);
    if (hub) delete hub.backup;
  };
  slow([ana, dee, 4_000], [ben, cas, 60]);
  ana.leave();
  await agree("id-Ben", "Ben,Cas,Dee", ben, cas, dee);
  dee.sendChat("all here");
  await until("chat", () => [ben, cas].every((c) => said(c, "chat").length === 1));
});

test("the host and the next one leave in the same moment", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee");
  const [ana, ben, cas, dee] = people;
  ana.leave();
  ben.leave();
  await until("both are gone", () => names(cas) === "Cas,Dee" && names(dee) === "Cas,Dee", 30_000);
});

test("a guest who leaves in the same moment as the host is gone for everybody", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee");
  const [ana, ben, cas, dee] = people;
  ana.leave();
  dee.leave();
  await agree("id-Ben", "Ben,Cas", ben, cas);
  for (const c of [ben, cas]) {
    assert.equal(said(c, "participant-left").length, 2, "each told once");
    assert.equal(said(c, "participant-away").length, 0, "nobody is waited for");
  }
});

test("a guest who leaves right before the host is gone for everybody", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee");
  const [ana, ben, cas, dee] = people;
  dee.leave();
  ana.leave();
  await agree("id-Ben", "Ben,Cas", ben, cas);
});

test("a guest leaves with the host, and the next one's words overtake the host's last words", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee");
  const [ana, ben, cas, dee] = people;
  slow([ana, cas, 700]);
  const others = late;
  const bens = wires(ben);
  const cass = wires(cas);
  let slowed = 0;
  // Ben's first word comes last of all, his second before Ana's.
  late = (from, to) =>
    bens.includes(from) && cass.includes(to) && slowed++ < 2 ? 900 : others(from, to);
  dee.leave();
  ana.leave();
  await agree("id-Ben", "Ben,Cas", ben, cas);
  await new Promise((r) => setTimeout(r, 1_500));
  await agree("id-Ben", "Ben,Cas", ben, cas);
  assert.equal(said(cas, "participant-left").length, 2, "each told once");
});

test("the host, the next one and a guest leave in the same moment", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee", "Eve");
  const [ana, ben, cas, dee, eve] = people;
  ana.leave();
  ben.leave();
  eve.leave();
  // Nobody took the room over from Ben: the next one waits for silence first.
  await agree("id-Cas", "Cas,Dee", cas, dee);
});

test("a guest who only lost the connection while the room moves is waited for", async () => {
  const { people } = await party("Ana", "Ben", "Cas", "Dee");
  const [ana, ben, cas, dee] = people;
  for (const w of wires(dee)) w.cut = true;
  ana.leave();
  await agree("id-Ben", "Ben,Cas,Dee", ben, cas);
  await new Promise((r) => setTimeout(r, 3_500));
  assert.equal(names(ben), "Ben,Cas,Dee");
  assert.equal(said(cas, "participant-left").length, 1, "only the host left");
});

test("when the host's computer dies, someone else carries the room on", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [ana, ben, cas] = people;
  ana.publishState(state("id-Ana", { positionSeconds: 55 }));
  await until("play", () => ben.getSnapshot().syncState?.positionSeconds === 55);
  await new Promise((r) => setTimeout(r, 3_200));
  // Ana's sockets go silent without closing, the way a pulled plug does.
  const own = (ana as any).ws.bus.servers.map((s: any) => s.ws as FakeWebSocket);
  for (const s of own) s.cut = true;
  for (const s of own) sockets.delete(s);
  await until("ana is gone", () => names(cas) === "Ben,Cas" && names(ben) === "Ben,Cas", 20_000);
  ben.sendChat("anyone?");
  await until("chat after", () => cas.events.some((e: any) => e.kind === "chat"));
  assert.equal(cas.getSnapshot().state, "joined");
});

test("the host dying right after a friend came in does not lock the room", async () => {
  const { people, code } = await party("Ana", "Ben");
  const [ana, ben] = people;
  for (const s of (ana as any).ws.bus.servers) {
    s.ws.cut = true;
    sockets.delete(s.ws);
  }
  await until("ben runs the room", () => !!(ben as any).ws?.hub, 20_000);
  const late = person("Cas");
  late.join(code);
  await until("a late friend", () => /Ben,Cas$/.test(names(late)) && /Ben,Cas$/.test(names(ben)));
});

test("a wrong code says so, once", async () => {
  const c = person("Ana");
  c.join(generateSimpleCode());
  await until("the answer", () => c.getSnapshot().state === "error", 14_000);
  assert.equal(c.getSnapshot().lastError, NO_ROOM);
});

test("one message server is enough; with none it says it could not connect", async () => {
  down.add("wss://broker.hivemq.com:8884/mqtt");
  const { people } = await party("Ana", "Ben");
  people[0].sendChat("one is enough");
  await until("chat", () => people[1].events.some((e: any) => e.kind === "chat"));
  down.add("wss://broker.emqx.io:8084/mqtt");
  const c = person("Cas");
  c.join(generateSimpleCode(), undefined, "start");
  await until("the answer", () => c.getSnapshot().state === "error", 20_000);
  assert.equal(c.getSnapshot().lastError, CANNOT_CONNECT);
});

test("two people with the same name stay in, and one gets a number", async () => {
  const code = generateSimpleCode();
  const a = new TogetherClient("", "id-z", "Sam");
  const b = new TogetherClient("", "id-a", "Sam");
  clients.push(a, b);
  a.join(code, undefined, "start");
  await until("a", () => a.getSnapshot().state === "joined");
  b.join(code);
  await until("two names", () => names(a) === "Sam,Sam (2)" && names(b) === "Sam,Sam (2)");
  assert.equal(b.getSnapshot().hostClientId, "id-z");
});

/** The same person in a second tab: both keep trying, if they do, for longer than a reconnect takes. */
async function secondTab(name: string, code: string) {
  const tab = person(name);
  tab.join(code, undefined, "back");
  await until("the second tab is in", () => tab.getSnapshot().state === "joined", 12_000);
  await new Promise((r) => setTimeout(r, 9_000));
  return tab;
}
const joins = (c: { events: any[] }) =>
  c.events.filter(
    (e, i, all) =>
      e.kind === "snapshot" &&
      e.snapshot.state === "joined" &&
      all.slice(0, i).findLast((b) => b.kind === "snapshot")?.snapshot.state !== "joined",
  ).length;

test("a guest who opens the room in a second tab stays in there", async () => {
  const { people, code } = await party("Ana", "Ben");
  const [ana, ben] = people;
  const tab = await secondTab("Ben", code);
  assert.equal(ben.getSnapshot().state, "disconnected");
  assert.deepEqual([joins(ben), joins(tab)], [1, 1]);
  assert.equal(names(ana), "Ana,Ben");
  ana.sendChat("hello");
  await until("chat", () => tab.events.some((e: any) => e.kind === "chat"));
});

test("a host who opens the room in a second tab goes on as host there", async () => {
  const { people, code } = await party("Ana", "Ben");
  const [ana, ben] = people;
  ana.publishState(state("id-Ana", { positionSeconds: 42 }));
  await until("play", () => ben.getSnapshot().syncState?.positionSeconds === 42);
  const tab = await secondTab("Ana", code);
  assert.equal(ana.getSnapshot().state, "disconnected");
  assert.deepEqual([joins(ana), joins(tab), joins(ben)], [1, 1, 1]);
  assert.equal(names(ben), "Ana,Ben");
  assert.equal(ben.getSnapshot().hostClientId, "id-Ana");
  tab.publishState(state("id-Ana", { positionSeconds: 90 }));
  await until("the second tab leads", () => ben.getSnapshot().syncState?.positionSeconds === 90);
});
