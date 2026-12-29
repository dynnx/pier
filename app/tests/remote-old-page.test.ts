import assert from "node:assert/strict";
import { test } from "node:test";
import type { RemoteClientMessage } from "../src/lib/remote/protocol.ts";
import { pageIsTooOld } from "../src/lib/remote/remote-auth.ts";

test("a paired phone page from before the picture key is asked to refresh, nobody else (BUG 819)", () => {
  const hello = { t: "hello", client: "harbor-remote", proto: 1 } as const;
  const old: RemoteClientMessage = { ...hello, mangaScope: 1 };
  assert.equal(pageIsTooOld(old, true), true);
  assert.equal(pageIsTooOld(old, false), false, "not paired");
  assert.equal(pageIsTooOld({ ...old, pictureKey: 1 }, true), false, "the page of this version");
  assert.equal(pageIsTooOld(hello, true), false, "another Pier that plays something here");
  assert.equal(pageIsTooOld({ t: "cmd", command: { action: "ping" } }, true), false);
});
