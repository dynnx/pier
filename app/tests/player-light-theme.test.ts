import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

const light = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
};

test("with a light theme the player keeps light words on its dark page", () => {
  const css = read("index.css");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
    ([, on]) => on.includes('html[data-theme-mode="light"]') && on.includes("[data-harbor-player]"),
  );
  const [[, on, body], [, lifted, colours]] = rules;
  assert.equal(rules.length, 2);
  const value = (name: string) => body.match(new RegExp(`--color-${name}: (#[0-9a-f]{6});`))![1];
  for (const page of ["canvas", "surface", "elevated", "raised"])
    for (const word of ["ink", "ink-muted", "ink-subtle"])
      assert.ok(light(value(word)) - light(value(page)) > 90, `${word} on ${page}`);

  // The TV layout draws its player outside the player's own element.
  for (const [mark, file] of [
    ["data-harbor-player", "views/player.tsx"],
    ["data-bp-player-surface", "views/big-picture/player/bp-player-shell.tsx"],
    ["data-bp-player-page", "views/big-picture/player/bp-connecting.tsx"],
    ["data-bp-player-page", "views/big-picture/player/bp-leave-confirm.tsx"],
  ]) {
    assert.ok(on.includes(`[${mark}]`), mark);
    assert.match(read(file), new RegExp(`\\n\\s+${mark}\\n`), file);
    assert.ok(lifted.includes(`[${mark}]`), mark);
  }

  // A dark accent is the ground under dark words there, so it is lifted. In grey a lightness of L
  // reflects L cubed; 4.5:1 against the page is what small words need.
  const page = (light(value("canvas")) / 255) ** 2.2;
  for (const name of ["accent", "danger"]) {
    const least = colours.match(
      new RegExp(`--color-${name}: oklch\\(from var\\(--page-${name}\\) max\\(l, ([\\d.]+)\\) c h\\)`),
    );
    assert.ok((Number(least?.[1]) ** 3 + 0.05) / (page + 0.05) > 4.5, name);
    assert.ok(css.includes(`--page-${name}: var(--color-${name});`), name);
  }
});
