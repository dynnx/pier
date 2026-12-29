import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setSublingLanguagesFrom } from "../src/lib/subling/languages";
import { SUBLING_TV_DEFAULTS, type SublingTv } from "../src/lib/subling/tv/config";
import { followSublingPair } from "../src/lib/subling/tv/follow";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const pair = (targetLang: string, nativeLang: string) => ({
  targetLang,
  nativeLang,
  onboarded: true,
});

let stop = () => {};
afterEach(() => {
  stop();
  setSublingLanguagesFrom(null);
});

async function tv(own: Partial<SublingTv>, atStart?: object) {
  const held = { sublingTv: { ...SUBLING_TV_DEFAULTS, ...own } };
  let saves = 0;
  stop = followSublingPair(
    () => held,
    (patch) => {
      saves += 1;
      held.sublingTv = patch.sublingTv;
    },
    async () => setSublingLanguagesFrom(atStart),
  );
  await settle();
  return { held, saves: () => saves };
}

test("a pair chosen on another device reaches the TV and leaves the rest alone", async () => {
  const { held } = await tv({ on: true, size: "huge", learning: "fr", native: "en" });
  setSublingLanguagesFrom(pair("ja", "de"));
  assert.deepEqual(held.sublingTv, {
    ...SUBLING_TV_DEFAULTS,
    on: true,
    size: "huge",
    learning: "ja",
    native: "de",
  });
});

test("a TV where nobody chose starts with the pair that is already there", async () => {
  const { held } = await tv({}, pair("ko", "en"));
  assert.equal(held.sublingTv.learning, "ko");
});

test("a pair found at the start does not replace one chosen on this TV", async () => {
  const { held } = await tv({ learning: "fr", native: "en" }, pair("ko", "en"));
  assert.equal(held.sublingTv.learning, "fr");
});

test("a choice made on the TV that Subling has not heard yet stays", async () => {
  const { held, saves } = await tv({ learning: "fr", native: "en", changed: true });
  setSublingLanguagesFrom(pair("ja", "de"));
  assert.equal(held.sublingTv.learning, "fr");
  assert.equal(saves(), 0);
});

test("the same pair, or one the TV cannot use, saves nothing", async () => {
  const { saves } = await tv({ learning: "fr", native: "en" });
  setSublingLanguagesFrom(pair("fr", "en"));
  setSublingLanguagesFrom(pair("tlh", "en"));
  setSublingLanguagesFrom(pair("zh-TW", "zh-CN"));
  assert.equal(saves(), 0);
});
