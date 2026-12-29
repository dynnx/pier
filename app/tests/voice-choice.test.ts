import assert from "node:assert/strict";
import test from "node:test";
import { mainVoice, markedVoice, nextStream, wantedVoice } from "../src/lib/voice-choice.ts";

const voices = (s: string) => (s === "?" ? null : s) as never;

test("the choice on a title goes before the main one, and that before what was heard", () => {
  assert.equal(wantedVoice({ audio: "dub", picked: true, heard: "sub" }, "sub"), "dub");
  assert.equal(wantedVoice({ audio: "sub", heard: "sub" }, "dub"), "dub");
  assert.equal(wantedVoice({ audio: "sub", heard: "dub" }, "none"), "dub");
  assert.equal(wantedVoice({ audio: "sub" }, "none"), null);
});
test("the mark is what is heard, never only what was asked for", () => {
  assert.equal(markedVoice({ voices: "sub" }, "dub"), "sub");
  assert.equal(markedVoice({ voices: null }, "dub"), "sub");
  assert.equal(markedVoice({ voices: "dual" }, "dub"), "dub");
  assert.equal(markedVoice(null, "dub"), "dub");
  assert.equal(markedVoice(null, null), null);
});
test("another source never changes the voices by itself", () => {
  assert.deepEqual(nextStream(["dub", "sub"], "sub", voices), { stream: "sub" });
  assert.deepEqual(nextStream(["dub", "dub"], "sub", voices), { lacks: "sub" });
  assert.deepEqual(nextStream(["?"], "dub", voices), { lacks: "dub" });
  assert.deepEqual(nextStream(["dual"], "dub", voices), { stream: "dual" });
  assert.deepEqual(nextStream(["dub"], null, voices), { stream: "dub" });
  assert.equal(nextStream([], "dub", voices), null);
});
test("anything unknown that was saved is no preference", () => {
  assert.equal(mainVoice("dub"), "dub");
  for (const x of [undefined, null, "", "both", 3]) assert.equal(mainVoice(x), "none");
});
