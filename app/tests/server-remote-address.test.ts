// Pier Server has no phone remote. Its addresses opened the phone pages, which know no child's limits.
import assert from "node:assert/strict";
import test from "node:test";

const at = (address: string) =>
  Object.assign(globalThis, { location: new URL(address, "http://pier.test") });
Object.assign(globalThis, { window: globalThis });
const { isRemoteRoute } = await import("../src/lib/platform.ts");
const addresses = ["/remote", "/reader/", "/setup", "/?remote=1", "/?reader=1", "/?setup=1"];

test("the installed app's own remote still opens at its addresses", () => {
  for (const address of addresses) assert.equal((at(address), isRemoteRoute()), true, address);
  assert.equal((at("/"), isRemoteRoute()), false);
});

test("on Pier Server those addresses open Pier itself, with the profile's limits", () => {
  Object.assign(globalThis, { __HARBOR_SERVER__: { version: "1.0.0" } });
  for (const address of addresses) assert.equal((at(address), isRemoteRoute()), false, address);
});
