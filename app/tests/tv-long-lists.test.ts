import assert from "node:assert/strict";
import test from "node:test";
import { promoteTopChannelsToFront, rowsForRegion } from "@/lib/iptv/top-networks";
import type { IptvChannel } from "@/lib/iptv/types";
import { bpGuideOrder } from "@/views/big-picture/bp-guide-order";
import { bpStreamsShown } from "@/views/big-picture/bp-streams-shown";

const WORDS = ["News", "Sports", "Cinema", "Gold", "One", "Local", "Kids"];
const KNOWN = ["ESPN", "ESPN 2 HD", "US: CNN", "FOX News", "ABC East", "NBC", "HBO (backup)", "HBO", "MTV Live", "BET Her", "FOX"];

function playlist(size: number): IptvChannel[] {
  return Array.from({ length: size }, (_, i) => ({
    id: `s::${i}`,
    tvgId: null,
    name: i % 97 === 5 ? KNOWN[(i / 97) % KNOWN.length | 0] : `${WORDS[i % 7]} ${WORDS[(i * 3) % 7]} ${i}`,
    logo: null,
    group: `Group ${i % 40}`,
    url: `https://tv.example/${i}`,
    catchupSource: null,
    durationSec: null,
    attrs: {},
  }));
}

const args = (channels: IptvChannel[], stars: string[] = []) => ({
  channels,
  favoriteIds: new Set(stars),
  pinnedOrder: [],
  hiddenGroups: [],
  region: "US",
  promoteNetworks: true,
});

/** How many times a pattern is tried on a name while `work` runs. */
function patternsTried(work: () => void): number {
  const real = RegExp.prototype.test;
  let count = 0;
  RegExp.prototype.test = function (text: string) {
    count += 1;
    return real.call(this, text);
  };
  try {
    work();
  } finally {
    RegExp.prototype.test = real;
  }
  return count;
}

test("a star in a guide of 20,000 channels does not go through all their names again", () => {
  const channels = playlist(20_000);
  const first = patternsTried(() => bpGuideOrder(args(channels)));
  assert.ok(first < channels.length * 4, `opening the guide tried ${first} patterns`);
  const star = patternsTried(() => bpGuideOrder(args(channels, ["s::900"])));
  assert.ok(star < channels.length * 2, `one star tried ${star} patterns`);
});

test("the order of the guide is the same as before", () => {
  const channels = playlist(4000);
  const rows = rowsForRegion("US");
  for (const stars of [[], ["s::5"], ["s::102", "s::3000"]]) {
    const starred = channels.filter((c) => stars.includes(c.id));
    const rest = channels.filter((c) => !stars.includes(c.id));
    const want = [...starred, ...promoteTopChannelsToFront(rest, rows, rest)];
    assert.deepEqual(bpGuideOrder(args(channels, stars)).map((c) => c.id), want.map((c) => c.id));
  }
  // Another region has other networks at the top, from the same list.
  assert.notDeepEqual(
    bpGuideOrder({ ...args(channels), region: "XX" }).map((c) => c.id),
    bpGuideOrder(args(channels)).map((c) => c.id),
  );
});

test("sources that arrive later don't take away the row the ring is on", () => {
  const keys = Array.from({ length: 1000 }, (_, i) => `row ${i}`);
  assert.equal(bpStreamsShown(keys, null), 60);
  assert.equal(bpStreamsShown(keys, "row 3"), 60);
  assert.equal(bpStreamsShown(keys, "gone"), 60);
  // On row 100, and then 80 better sources come in above it.
  const later = [...Array.from({ length: 80 }, (_, i) => `new ${i}`), ...keys];
  assert.ok(bpStreamsShown(later, "row 100") >= 181 + 12);
  // The last row of a page has rows below it to go to.
  assert.ok(bpStreamsShown(keys, "row 59") > 71);
  assert.ok(bpStreamsShown(keys, "row 59") <= 180);
});
