import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ListenTogetherCta } from "../src/components/together-modal/listen-together-cta";
import { buildInviteUrl } from "../src/lib/together/invite";
import { interpretRoomEntry } from "../src/lib/together/room-entry";
import { generateListenRoomCode } from "../src/lib/listen-together/room";

(globalThis as { location?: unknown }).location ??= { origin: "https://app.example.com" };
const code = generateListenRoomCode();
const link = buildInviteUrl(
  "wss://relay.example.com",
  code,
  "https://join.example.com",
  "0b7c1d52-3f0e-4a6b-9c1d-5e2f7a8b9c0d",
);
const card = (over: Partial<Parameters<typeof ListenTogetherCta>[0]> = {}) =>
  renderToStaticMarkup(
    <ListenTogetherCta
      room={code}
      listeners={1}
      onStart={() => {}}
      onLeave={() => {}}
      isHost
      inviteUrl={link}
      onGuestQueueChange={() => {}}
      {...over}
    />,
  );
const shown = (html: string) => />(https:[^<]+)</.exec(html)?.[1].replaceAll("&amp;", "&") ?? null;

test("the person who opened a listening room sees the link a friend needs", () => {
  const url = shown(card());
  assert.equal(url, link);
  const entry = interpretRoomEntry(url!, true);
  assert.equal(entry.kind, "invite");
  if (entry.kind === "invite") assert.equal(entry.invite.roomCode, code);
});

test("no link for a guest, before the room is open, or without a room", () => {
  assert.equal(shown(card({ isHost: false })), null);
  assert.equal(shown(card({ inviteUrl: null })), null);
  assert.equal(shown(card({ room: null })), null);
});
