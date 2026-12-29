// On the TV the page of sources belongs to the shell, so leaving playback alone did not close it:
// "Connecting" stayed on screen for good once a channel had nothing left that plays.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { OwnTune } from "../src/lib/own-channels/tune.ts";

const left = { playback: 0, page: 0 };
Object.assign(globalThis, { left });
registerHooks({
  resolve: (what, context, next) =>
    what === "@/lib/view" && !context.parentURL?.startsWith("data:")
      ? {
          url: `data:text/javascript,${encodeURIComponent(`export * from "@/lib/view";
            export const useView = () => ({ exitPlayback() { left.playback++; }, openPicker() {} });`)}`,
          format: "module",
          shortCircuit: true,
        }
      : next(what, context),
});
const { usePassedOver } = await import("../src/views/play-picker/use-passed-over.ts");
const { ownChannel, saveOwnChannel } = await import("../src/lib/own-channels/store.ts");
const { tuneIn } = await import("../src/lib/own-channels/tune.ts");

test("a channel with nothing left that plays closes the page of sources too", async () => {
  twoPeople("Pier");
  const now = Date.now();
  saveOwnChannel({
    id: "one1",
    name: "Harbor films",
    seed: 1,
    count: true,
    source: { kind: "titles" },
    at: now,
    lineups: [
      {
        since: now - 600_000,
        order: "order",
        items: [{ i: "tt1000001", t: "movie", n: "Harbor film", m: 60 }],
      },
    ],
  });
  const tune = tuneIn(ownChannel("one1")!, now) as OwnTune;
  function Page() {
    usePassedOver({ tune, nothing: true, leave: () => left.page++ });
    return null;
  }
  const close = await mount(<Page />);
  try {
    await wait(1_800);
    assert.deepEqual(left, { playback: 1, page: 1 });
  } finally {
    await close();
  }
});
