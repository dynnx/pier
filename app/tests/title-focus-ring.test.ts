import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
/** The rules for any focused element, with the focus itself taken as given. */
const rules = [...css.matchAll(/([^{};]+)\{([^{}]*outline:[^{}]*)\}/g)]
  .map(([, selector, body]) => ({ selector: selector.trim(), body }))
  .filter(({ selector }) =>
    /^(html:not\(|\.harbor-settings-shell )[\s\S]*:focus-visible/.test(selector),
  )
  .map(({ selector, body }) => ({
    selector: selector.replaceAll(":focus-visible", ":not(html)"),
    body,
  }));

const { document } = new JSDOM(`<main>
  <h1 id="page" tabindex="-1">Music</h1>
  <button id="control">Add</button>
  <div class="harbor-settings-shell">
    <h2 id="settings" tabindex="-1">Restore this backup?</h2>
    <a id="link" href="#">More</a>
  </div>
  <div data-bp-root><button id="card" data-bp-tile data-bp-focus="true"></button>
    <button id="chip" data-bp-chip data-bp-focus="true"></button></div>
  <div data-bp-root data-bp-studio><button id="studio" data-bp-tile data-bp-focus="true"></button></div>
</main>`).window;

/** What the last matching rule says, `!important` before the others. */
const ringOn = (id: string) => {
  const hits = rules.filter(({ selector }) => document.getElementById(id)!.matches(selector));
  const last = hits.filter(({ body }) => body.includes("!important")).at(-1) ?? hits.at(-1);
  return !!last && !/outline:\s*none/.test(last.body);
};

test("a title that takes the focus has no ring, a control keeps it (BUG 702)", () => {
  assert.ok(rules.length >= 2);
  assert.equal(ringOn("control"), true);
  assert.equal(ringOn("link"), true);
  assert.equal(ringOn("page"), false);
  assert.equal(ringOn("settings"), false);
});

test("a card on the TV page has only the ring of its own (BUG 769)", () => {
  assert.equal(ringOn("card"), false);
  for (const id of ["chip", "studio"]) assert.equal(ringOn(id), true, `${id} stays as it was`);
});

test("the ring of a card shows no dark line of the card's own border (BUG 769)", () => {
  const css = readFileSync(
    new URL("../src/views/big-picture/bp-tokens.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    css,
    /\[data-bp-root\]:not\(\[data-bp-studio\]\) \[data-bp-tile\]\[data-bp-focus="true"\] \{\s*border-color: var\(--color-accent\);/,
  );
});
