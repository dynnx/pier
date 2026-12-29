import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const page = (file) =>
  new JSDOM(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).window.document;
const flat = (text) => text.replace(/\s+/g, " ");
const frames = (doc) =>
  [
    ...flat(doc.querySelector("style").textContent).matchAll(
      /@keyframes pierWave\w+ \{(.*?\}) \}/g,
    ),
  ].map((m) => m[0]);

test("the TV loads with the same logo and the same three waves as the computer", () => {
  const tv = page("index-tv.html");
  const computer = page("index.html");
  assert.equal(
    tv.querySelector("#boot > .boot-mark path").getAttribute("d"),
    computer.querySelector("#harbor-boot > svg path").getAttribute("d"),
  );
  const waves = tv.querySelector("#boot > #pier-waves");
  assert.equal(waves.querySelectorAll("b svg").length, 3);
  assert.equal(
    tv.getElementById("pier-wave").getAttribute("d"),
    computer.getElementById("pier-wave").getAttribute("d"),
  );
  assert.equal(frames(tv).length, 6);
  assert.deepEqual(frames(tv), frames(computer));
  assert.ok(
    frames(tv).every((f) => !/opacity|width|left|top|filter/.test(f)),
    "only transforms",
  );
});

test("somebody's own picture keeps the ring and has no waves", () => {
  const css = flat(page("index-tv.html").querySelector("style").textContent);
  assert.match(css, /#harbor-custom-boot-art ~ #pier-waves \{ display: none; \}/);
  assert.match(css, /#harbor-custom-boot-art ~ \.boot-spin \{ display: block; \}/);
});
