import assert from "node:assert/strict";
import { TogetherClient } from "../../src/lib/together/client";
import { generateSimpleCode } from "../../src/lib/together/simple";

// Two message servers in memory. Each takes MQTT packets and hands a PUBLISH to everyone subscribed.
export const down = new Set<string>();
const sockets = new Set<FakeWebSocket>();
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
  reply(bytes: Uint8Array) {
    setTimeout(
      () => {
        if (!this.cut) this.onmessage?.({ data: bytes.slice().buffer });
      },
      2 + Math.random() * 6,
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
      const n = (body[0] << 8) | body[1];
      const topic = text(body.subarray(2, 2 + n));
      for (const s of sockets)
        if (s.url === this.url && s.topics.has(topic)) s.reply(packet.slice());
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
export function clearRooms() {
  for (const c of clients.splice(0)) c.leave();
  down.clear();
}

export function person(name: string) {
  const c = new TogetherClient("", `id-${name}`, name);
  const events: any[] = [];
  c.on((e) => events.push(e));
  clients.push(c);
  return Object.assign(c, { events });
}

export async function until(what: string, ok: () => boolean, ms = 4_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`waited in vain for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

export async function party(...all: string[]) {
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
