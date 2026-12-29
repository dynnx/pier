import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

/** The room's other end. Nothing here reaches a real relay. */
class Relay {
  static OPEN = 1;
  static all: Relay[] = [];
  readyState = 0;
  onopen?: () => void;
  onclose?: (event: { code: number }) => void;
  onmessage?: (event: { data: string }) => void;
  constructor() {
    Relay.all.push(this);
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
      const people = [
        { id: "host", name: "Kim" },
        { id: "self", name: "Alex" },
      ];
      this.says({ t: "joined", participants: people, hostClientId: "host", started: true });
    }, 0);
  }
  says(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  send() {}
  addEventListener() {}
  removeEventListener() {}
  close() {
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }
}
Object.assign(globalThis, { WebSocket: Relay });
Object.assign(window, { WebSocket: Relay });

const { TogetherProvider, useTogether } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { emitTogetherInvite } = await import("../src/lib/together/invite.ts");
const { saveRoom } = await import("../src/lib/together/rejoin.ts");
const { BpTogetherLayer } = await import("../src/views/big-picture/together/bp-together-layer.tsx");
const { TogetherSummonToast } = await import("../src/components/together-summon-toast.tsx");
const { TogetherRejoinToast } = await import("../src/components/together-rejoin-toast.tsx");
const { TogetherInviteToast } = await import("../src/components/together-invite-toast.tsx");

const { ListToastHost } = await import("../src/components/lists/list-toast.tsx");

let room: ReturnType<typeof useTogether>;
let picked: string | undefined;
function Look() {
  room = useTogether();
  picked = useView().picker?.meta.id;
  return null;
}

const invite = { mediaId: "tt1", mediaType: "movie", mediaTitle: "A film for grown-ups" };
const starts = (at: number) =>
  act(async () => Relay.all.at(-1)!.says({ t: "invite", from: "host", name: "Kim", invite, at }));
const asked = () => document.body.textContent?.includes(invite.mediaTitle);

const DESKTOP = (
  <>
    <TogetherInviteToast />
    <TogetherSummonToast />
    <TogetherRejoinToast />
  </>
);
const TV = <BpTogetherLayer blocked={false} onSources={(meta) => void (picked = meta.id)} />;
const page = (asks = DESKTOP) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Look />
          <ListToastHost />
          {asks}
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );

for (const kept of ["Pier", "Nuvio"] as const) {
  test(`the grown-up's watch party ends when a child's profile opens (${kept})`, async () => {
    twoPeople(kept, { togetherRelayUrl: "wss://relay.invalid" });
    const close = await page();
    try {
      await act(async () => room.joinSession("ABC123"));
      await wait();
      assert.equal(room.snapshot.state, "joined");
      await starts(1);
      assert.ok(asked(), "a grown-up is told");

      await open("Sam");
      assert.equal(room.snapshot.state, "disconnected");
      assert.ok(!asked());
      await wait(4300);
      assert.equal(picked, undefined, "and the film does not open by itself");
      await open("Alex");
      assert.equal(room.snapshot.state, "disconnected");
      assert.equal(room.rejoinOffer, null);
    } finally {
      await close();
    }
  });
}

test("a film does not open by itself in a room the child is in either", async () => {
  twoPeople("Pier", { togetherRelayUrl: "wss://relay.invalid" });
  const close = await page();
  try {
    await open("Sam");
    await act(async () => room.joinSession("ABC123"));
    await wait();
    assert.equal(room.snapshot.state, "joined", "Big Picture has the page for children too");
    await starts(2);
    assert.equal(room.incomingInvite?.invite.mediaId, "tt1");
    assert.ok(!asked());
    await wait(4300);
    assert.equal(picked, undefined);
  } finally {
    await close();
  }
});

for (const kept of ["Pier", "Nuvio"] as const) {
  test(`a watch party link opens no room on a child's profile (${kept})`, async () => {
    twoPeople(kept, { togetherRelayUrl: "wss://relay.invalid" });
    const link = { relayUrl: "wss://relay.invalid", roomCode: "ABC123" };
    const told = () =>
      document.body.textContent?.includes("Watch parties aren't open on a kid's profile.");
    const close = await page();
    try {
      await open("Sam");
      const rooms = Relay.all.length;
      assert.ok(!told());
      await act(async () => emitTogetherInvite(link));
      await wait();
      assert.ok(told(), "why nothing opens");
      assert.equal(room.snapshot.state, "disconnected");
      assert.equal(Relay.all.length, rooms, "the room is not even asked");
      assert.ok(!document.body.textContent?.includes(link.roomCode));
      await wait(5100);
      assert.ok(!told());

      await open("Alex");
      await wait();
      assert.equal(room.snapshot.state, "disconnected", "nor later, out of nowhere");
      await open("Sam");
      assert.ok(!told(), "said once for each link");
      await open("Alex");
      await act(async () => emitTogetherInvite(link));
      await wait();
      assert.equal(room.snapshot.state, "joined", "a grown-up's link still works");
    } finally {
      await close();
    }
  });
}

for (const [where, asks] of [
  ["on the desktop", DESKTOP],
  ["on the TV", TV],
] as const) {
  test(`after a crash in a room only a grown-up is asked to go back (${where})`, async () => {
    const relayUrl = "wss://relay.invalid";
    twoPeople("Pier", { togetherRelayUrl: relayUrl });
    const before = await page(asks);
    await open("Sam");
    await before();
    saveRoom(relayUrl, "ABC123", null);

    const close = await page(asks);
    try {
      await wait();
      assert.equal(now.activeProfile?.name, "Sam");
      assert.equal(room.rejoinOffer, null);
      assert.doesNotMatch(document.body.textContent ?? "", /Rejoin/);
      await open("Alex");
      assert.equal(room.rejoinOffer?.room, "ABC123");
      assert.match(document.body.textContent ?? "", /Rejoin/);
    } finally {
      await close();
    }
  });

  test(`what the others in a room point at does not reach a child (${where})`, async () => {
    twoPeople("Pier", { togetherRelayUrl: "wss://relay.invalid" });
    const target = { mediaId: "tt2", mediaType: "movie", mediaTitle: "Another for grown-ups" };
    const points = (at: number) =>
      act(async () =>
        Relay.all.at(-1)!.says({ t: "summon", from: "host", name: "Kim", target, at }),
      );
    const close = await page(asks);
    try {
      for (const who of ["Alex", "Sam"] as const) {
        const told = who === "Alex";
        await open(who);
        await act(async () => room.joinSession("ABC123"));
        await wait();
        await points(1);
        assert.equal(document.body.textContent?.includes(target.mediaTitle), told, "a title");
        await act(async () => room.dismissSummon());
        await starts(2);
        assert.equal(asked(), told, "what the room starts");
      }
    } finally {
      await close();
    }
  });
}
