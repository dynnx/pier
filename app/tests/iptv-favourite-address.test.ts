import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { withAddresses } = await import("../src/lib/iptv/favorites.tsx");

const ID = "pl1::xt::7";
const favourite = (name: string, url = "") =>
  new Map([[ID, { id: ID, name, url, logo: null, group: null, tvgId: null, sourceId: "pl1" }]]);
const channel = (name: string) =>
  ({ id: ID, name, url: "http://two.example/7.ts", logo: null, group: null, tvgId: null }) as never;

test("a restored favourite gets its address from the same channel only", () => {
  const news = favourite("News");
  assert.equal(withAddresses(news, [channel("News")]).get(ID)?.url, "http://two.example/7.ts");
  // The playlist was changed to another provider: its number 7 is something else.
  assert.equal(withAddresses(news, [channel("Cartoons")]), news);
  const known = favourite("News", "http://one.example/7.ts");
  // The provider moved it.
  assert.equal(withAddresses(known, [channel("News")]).get(ID)?.url, "http://two.example/7.ts");
  assert.equal(withAddresses(known, [channel("Cartoons")]), known);
  const now = favourite("News", "http://two.example/7.ts");
  assert.equal(withAddresses(now, [channel("News")]), now);
  // Stored before names were: only the number is known.
  assert.equal(withAddresses(favourite(""), [channel("News")]).get(ID)?.name, "News");
});
