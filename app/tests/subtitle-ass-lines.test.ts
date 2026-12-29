import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { findShownCue, parseSubtitle } from "../src/lib/subtitles/parser.ts";

const ass = (...lines: string[]) =>
  parseSubtitle(
    [
      "[Script Info]",
      "",
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
      ...lines.map((line) => `Dialogue: 0,${line}`),
    ].join("\n"),
  );
const line = (from: number, to: number, text: string) =>
  `0:00:0${from}.00,0:00:0${to}.00,Default,,0,0,0,,${text}`;

test("everything an .ass file says at a moment is shown, signs above (BUG 429)", () => {
  const cues = ass(
    line(1, 5, "Where are you going?"),
    line(2, 4, "Home."),
    line(2, 6, "{\\an8}Station"),
  );
  assert.equal(findShownCue(cues, 1.5)?.text, "Where are you going?");
  assert.equal(findShownCue(cues, 3)?.text, "Station\nWhere are you going?\nHome.");
  assert.equal(findShownCue(cues, 5.5)?.text, "Station");
  assert.equal(findShownCue(cues, 7), null);
});

test("drawings are not words", () => {
  const cues = ass(
    line(1, 5, "{\\p1}m 0 0 l 100 0 100 100{\\p0}"),
    line(1, 5, "{\\pos(3,4)\\p1}m 0 0 l 9 9"),
    line(2, 5, "Before {\\p1}m 1 1{\\p0}after"),
    line(2, 5, "{\\pos(1,2)\\pbo3}Shop"),
  );
  assert.deepEqual(
    cues.map((cue) => cue.text),
    ["Before after", "Shop"],
  );
});

test("copies and single letters of an effect don't fill the screen", () => {
  const cues = ass(
    line(1, 5, "Song"),
    line(1, 5, "Song"),
    line(1, 5, "{\\pos(1,1)}la"),
    ...["one", "two", "three", "four", "five"].map((word) => line(1, 5, `{\\pos(2,2)}${word}`)),
  );
  assert.equal(findShownCue(cues, 2)?.text, "one\ntwo\nthree\nSong");
});

test("other files show one line at a time as before", () => {
  const cues = parseSubtitle(
    "1\n00:00:01,000 --> 00:00:05,000\nlong\n\n2\n00:00:02,000 --> 00:00:03,000\nshort\n",
  );
  assert.equal(findShownCue(cues, 2.5)?.text, "short");
  assert.equal(findShownCue(cues, 4)?.text, "long");
});

test("the browser player uses it for both subtitles", () => {
  const bridge = readFileSync(
    new URL("../src/lib/player/html5/bridge.ts", import.meta.url),
    "utf8",
  );
  assert.equal(bridge.match(/findShownCue\(/g)?.length, 2);
});
