import "./helpers/picker-dom.tsx";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { Room } from "../src-tauri/relay/worker.js";

const { createRoot } = await import("react-dom/client");
const { ListenTogetherCta } =
  await import("../src/components/together-modal/listen-together-cta.tsx");
const invites = await import("../src/lib/together/invite.ts");
const { interpretRoomEntry } = await import("../src/lib/together/room-entry.ts");
const { TogetherClient } = await import("../src/lib/together/client.ts");
const act = React.act;
const RELAY = "wss://relay.example.com";

/** The relay in this repo, one room per address, in this process. No network. */
const relayRooms = new Map<string, any>();
let namesSessions = false;
function relayRoom(path: string) {
  let room = relayRooms.get(path);
  if (!room) {
    const none = () => {};
    room = new Room({
      getWebSockets: () => [],
      acceptWebSocket: none,
      blockConcurrencyWhile: (load: () => Promise<void>) => load(),
      storage: {
        get: async () => new Map(),
        put: none,
        delete: none,
        setAlarm: none,
        deleteAlarm: none,
      },
    });
    relayRooms.set(path, room);
  }
  return room;
}
class LocalSocket {
  static OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  onerror?: () => void;
  private room: any;
  private wire: any;
  constructor(address: string) {
    const url = new URL(address);
    assert.equal(url.host, "relay.example.com", "only the made-up relay is asked");
    this.room = relayRoom(url.pathname);
    let kept: unknown = null;
    this.wire = {
      send: (raw: string) => {
        const message = JSON.parse(raw);
        // The public relay also names the session of the one who shares.
        if (message.t === "joined" && this.room.session)
          Object.assign(message, { sessionId: this.room.session, resumeKey: "k" });
        this.onmessage?.({ data: JSON.stringify(message) });
      },
      close() {},
      serializeAttachment: (value: unknown) => (kept = value),
      deserializeAttachment: () => kept,
    };
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(raw: string) {
    const message = JSON.parse(raw);
    if (namesSessions && message.listenMode === "host") this.room.session = crypto.randomUUID();
    this.room.onMessage(this.wire, message);
  }
  close() {
    this.readyState = 3;
  }
}
(globalThis as any).WebSocket = LocalSocket;

/** The app's own rooms for listening; only what stands around them is made up. */
const Person = React.createContext({ name: "", child: false });
const settings = {
  togetherRelayUrl: RELAY,
  discordRichPresence: false,
  discordMusicPresence: true,
  discordShowPartyJoin: true,
};
let sharing = false;
const nothing = () => () => {};
const t = (key: string) => key;
const around: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsxRuntime,
  "@/components/lists/list-toast": { emitListenAlongToast() {} },
  "@tauri-apps/api/core": { isTauri: () => true },
  "@/lib/together/invite": invites,
  "@/lib/together/relay-version": await import("../src/lib/together/relay-version.ts"),
  "@/lib/music/player": {
    subscribeMusic: nothing,
    getMusicState: () => ({ current: null, phase: "idle" }),
  },
  "@/lib/discord/presence": { setListenInvite() {} },
  "@/lib/live-radio/stations": { isRadioTrack: () => false },
  "@/lib/together/client": { TogetherClient },
  "@/lib/together/provider": {
    useTogether: () => ({ displayName: React.useContext(Person).name }),
  },
  "@/lib/together/use-self-identity": { useSelfIdentity: () => ({ avatar: null, color: null }) },
  "@/lib/settings": {
    useSettings: () => ({ settings: { ...settings, discordRichPresence: sharing } }),
  },
  "@/lib/i18n": { useT: () => t },
  "@/lib/profiles": { useActiveKid: () => (React.useContext(Person).child ? { age: 7 } : null) },
  "@/lib/view": { useView: () => ({ player: null }) },
  "./queue": {},
  "./room": await import("../src/lib/listen-together/room.ts"),
  "./track-state": await import("../src/lib/listen-together/track-state.ts"),
  "./session": await import("../src/lib/listen-together/session.ts"),
  "./use-listen-session": { useListenSession() {} },
};
const { outputText } = ts.transpileModule(
  readFileSync(new URL("../src/lib/listen-together/provider.tsx", import.meta.url), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  },
);
const listening = {} as typeof import("../src/lib/listen-together/provider");
new Function("require", "exports", outputText)((name: string) => {
  assert.ok(name in around, name);
  return around[name];
}, listening);

async function pier(name: string) {
  localStorage.clear(); // each has a computer of their own
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  const app = { place, listen: null as any, show, close: () => act(async () => root.unmount()) };
  function Card() {
    const listen = (app.listen = listening.useListenTogether());
    return (
      <ListenTogetherCta
        room={listen.room}
        listeners={listen.listeners}
        onStart={listen.start}
        onLeave={listen.leave}
        isHost={listen.isHost}
        inviteUrl={listen.inviteUrl}
        onGuestQueueChange={() => {}}
      />
    );
  }
  function show(child: boolean) {
    return act(async () => {
      root.render(
        <Person.Provider value={{ name, child }}>
          <listening.ListenTogetherProvider>
            <Card />
          </listening.ListenTogetherProvider>
        </Person.Provider>,
      );
      await new Promise((r) => setTimeout(r, 5));
    });
  }
  await show(false);
  return app;
}
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));
const copyButton = (place: Element) =>
  place.querySelector<HTMLButtonElement>('[aria-label="Copy invite link"]');

let copied = "";
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { writeText: async (text: string) => void (copied = text) } },
});

for (const withSession of [false, true])
  test(`the copied link opens the same listening room${withSession ? ", on a relay that names sessions" : ""} (BUG 345)`, async () => {
    namesSessions = sharing = withSession;
    const alex = await pier("Alex");
    const robin = await pier("Robin");
    try {
      assert.equal(copyButton(alex.place), null, "no link before there is a room");
      await act(async () => alex.listen.start());
      await settle();
      await act(async () => copyButton(alex.place)!.click());
      const entry = interpretRoomEntry(copied, true);
      assert.ok(entry.kind === "invite");
      assert.equal(!!entry.invite.sessionId, withSession);
      await act(async () => invites.emitTogetherInvite(entry.invite));
      await settle();
      assert.ok(alex.listen.room);
      assert.equal(robin.listen.room, alex.listen.room);
      assert.equal(alex.listen.listeners, 2);
      assert.equal(robin.listen.listeners, 2);
      assert.equal(alex.listen.isHost, true);
      assert.equal(robin.listen.isHost, false);
      assert.equal(copyButton(robin.place), null, "a guest has no link to send");
    } finally {
      await robin.close();
      await alex.close();
    }
  });

test("a child's profile has no room and no link, and the link opens none there (BUG 345, 525)", async () => {
  namesSessions = sharing = false;
  const alex = await pier("Alex");
  const sam = await pier("Sam");
  try {
    await act(async () => alex.listen.start());
    await settle();
    await act(async () => copyButton(alex.place)!.click());
    const entry = interpretRoomEntry(copied, true);
    assert.ok(entry.kind === "invite");
    await sam.show(true);
    await act(async () => invites.emitTogetherInvite(entry.invite));
    await act(async () => sam.listen.start());
    await settle();
    assert.equal(sam.listen.room, null);
    assert.equal(copyButton(sam.place), null);
    assert.equal(alex.listen.listeners, 1);
    // The one who shares hands the computer to a child.
    await alex.show(true);
    await settle();
    assert.equal(alex.listen.room, null);
    assert.equal(copyButton(alex.place), null);
    await alex.show(false);
    await settle();
    assert.equal(alex.listen.room, null, "and it does not come back by itself");
  } finally {
    await sam.close();
    await alex.close();
  }
});

test("a new relay URL closes the listening room and says so (BUG 388)", async () => {
  namesSessions = sharing = false;
  const alex = await pier("Alex");
  try {
    await act(async () => alex.listen.start());
    await settle();
    assert.ok(alex.listen.room);
    settings.togetherRelayUrl = "wss://other.example.com";
    await alex.show(false);
    await settle();
    assert.equal(alex.listen.room, null);
    assert.equal(alex.listen.error, "The relay URL was changed, so this room was closed.");
  } finally {
    settings.togetherRelayUrl = RELAY;
    await alex.close();
  }
});
