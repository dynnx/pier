import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { act, renderElement, source } from "./helpers/picker-dom";
import type { ScoredStream } from "../src/lib/streams/types";

const { HandList, HandFiles } = await import("../src/views/play-picker/hand-list");
const { setNowPlaying } = await import("../src/lib/anime-source");

const all = <T extends HTMLElement>(css: string) => [...document.querySelectorAll<T>(css)];
const rows = () => all("[data-source-row]");
const plays = () => all<HTMLButtonElement>("[data-hand-play]");
const draw = (streams: ScoredStream[], more: object = {}) =>
  renderElement(
    <HandList
      streams={streams}
      isAnime
      audioFirst={null}
      lastPlayed={null}
      failed={new Set()}
      onPlay={() => {}}
      {...more}
    />,
  );
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => source(`Show - 04 v${i} [Subbed].mkv`));

test("3, 30 and 300 sources: a long group is short until asked, and the focus goes on", async () => {
  for (const [n, first] of [
    [3, 3],
    [30, 8],
    [300, 8],
  ]) {
    const page = await draw(many(n));
    assert.equal(rows().length, first);
    if (n > first) {
      const more = all<HTMLButtonElement>("[data-hand-group] > button")[0];
      await act(() => more.click());
      await act(() => new Promise((r) => setTimeout(r, 60)));
      assert.equal(rows().length, n);
      assert.equal(document.activeElement, plays()[first]);
    }
    await page.unmount();
  }
});

test("each row plays its own source, also where two say the same", async () => {
  const [a] = many(1);
  const b = { ...a };
  const played: ScoredStream[] = [];
  const page = await draw([a, b], { onPlay: (s: ScoredStream) => played.push(s) });
  await act(() => plays()[1].click());
  assert.ok(played.length === 1 && played[0] === b);
  await page.unmount();
});

test("the one that plays is marked, and only that one", async () => {
  const list = many(3);
  setNowPlaying(list[1] as never);
  const page = await draw(list);
  assert.deepEqual(
    rows().map((r) => r.getAttribute("aria-current")),
    [null, "true", null],
  );
  setNowPlaying(null);
  await page.unmount();
});

test("a source that says nothing of its voices gets no voice icon", async () => {
  const page = await draw([source("Show - 04.mkv", { audioLanguages: [] })]);
  assert.equal(all("[data-voice-icon]").length, 0);
  await page.unmount();
});

test("a file name is there only once asked for", async () => {
  const page = await draw(many(1));
  assert.ok(!document.body.textContent!.includes("v0"));
  await act(() => all<HTMLButtonElement>("[aria-pressed]")[0].click());
  assert.ok(document.body.textContent!.includes("v0"));
  await page.unmount();
});

test("an own file shows its voices only where its name says them", async () => {
  const file = (id: string, filename: string) =>
    ({ id, filename, path: `/v/${filename}`, title: "Show" }) as never;
  const page = await renderElement(
    <HandFiles
      entries={[file("1", "Show 04 [Dub].mkv"), file("2", "Show 04.mkv")]}
      onPlay={() => {}}
    />,
  );
  assert.deepEqual(
    rows().map((r) => r.querySelector("[data-voice]")?.getAttribute("data-voice") ?? null),
    ["dub", null],
  );
  await page.unmount();
});

test("the one that plays is seen in a short group, and marked once among equal ones", async () => {
  const list = many(30);
  list.push({ ...list[20] });
  setNowPlaying(list[20] as never);
  const page = await draw(list);
  assert.equal(rows().length, 9);
  assert.equal(all("[aria-current]").length, 1);
  setNowPlaying(null);
  await page.unmount();
});

test("a list that was opened stays open when more is found and the groups change", async () => {
  const quiet = Array.from({ length: 30 }, (_, i) =>
    source(`Show - 04 v${i}.mkv`, { audioLanguages: [] }),
  );
  let add = () => {};
  const Grows = () => {
    const [list, setList] = React.useState(quiet);
    add = () => setList((l) => [...many(1), ...l]);
    return (
      <HandList
        streams={list}
        isAnime
        audioFirst={null}
        lastPlayed={null}
        failed={new Set()}
        onPlay={() => {}}
      />
    );
  };
  const page = await renderElement(<Grows />);
  await act(() => all<HTMLButtonElement>("[data-hand-group] > button")[0].click());
  await act(() => add());
  assert.equal(rows().length, 31);
  await page.unmount();
});

test("with a language chosen the list still opens, dubs first", async () => {
  const both = [source("Show - 04 [Subbed].mkv"), source("Show - 04 [English Dub].mkv")];
  const page = await draw(both, { audioFirst: "English" });
  assert.equal(rows().length, 2);
  assert.deepEqual(
    all("[data-hand-group]").map((group) => group.getAttribute("data-hand-group")),
    ["dub", "sub"],
  );
  await page.unmount();
});
