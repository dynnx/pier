import * as React from "react";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { useRetryEmpty } = await import("../src/views/discover/use-retry-empty.ts");

test("a page that got nothing asks again: back online, opened again, and while it waits", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  window.setInterval = globalThis.setInterval as never;
  window.clearInterval = globalThis.clearInterval as never;
  let asked = 0;
  let show = (_: { active: boolean; nothing: boolean }) => {};
  function Page() {
    const [state, set] = React.useState({ active: true, nothing: true });
    show = set;
    useRetryEmpty(state.active, state.nothing, () => void asked++);
    return null;
  }
  const page = await renderElement(<Page />);
  assert.equal(asked, 0, "the first opening loads by itself");
  await act(() => window.dispatchEvent(new Event("online")));
  assert.equal(asked, 1);
  t.mock.timers.tick(60_000);
  assert.equal(asked, 3);

  await act(() => show({ active: false, nothing: true }));
  t.mock.timers.tick(300_000);
  window.dispatchEvent(new Event("online"));
  assert.equal(asked, 3, "a page in the back stays quiet");

  await act(() => show({ active: true, nothing: false }));
  assert.equal(asked, 4);
  t.mock.timers.tick(300_000);
  assert.equal(asked, 4, "nothing to wait for");
  await page.unmount();
  window.dispatchEvent(new Event("online"));
  assert.equal(asked, 4);
});

test("an empty queue from a dropped connection is not kept for the day", async () => {
  const source = readFileSync(new URL("../src/lib/feed/pool.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let online = false;
  const film = { id: "tt1", type: "movie", name: "Tideline", poster: "p", background: "b" };
  const films = async () => (online ? [{ ...film, description: "x", releaseInfo: "2020" }] : []);
  const exports: any = {};
  new Function("require", "exports", code)(
    (id: string) =>
      id === "@/lib/cinemeta"
        ? { topMovies: films, topSeries: films }
        : id === "./tags"
          ? {
              DECADES: [],
              LANGUAGES: [],
              MOVIE_GENRES: {},
              dailySeed: () => 1,
              pickRandom: () => [],
              shuffle: (x: unknown) => x,
            }
          : {
              tmdbDiscover: films,
              tmdbMovieRow: films,
              tmdbSeriesRow: films,
              tmdbTrending: films,
            },
    exports,
  );
  assert.equal((await exports.getPool("key")).length, 0);
  online = true;
  await new Promise(setImmediate);
  assert.ok((await exports.getPool("key")).length > 0);
});
