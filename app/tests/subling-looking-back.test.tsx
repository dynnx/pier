// A press on a line of the word journey plays that moment. It is not going on watching: the saved
// place stays until somebody gets past it.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { PlayerSnapshot } from "../src/lib/player/bridge.ts";
import { act, mount, twoPeople } from "./helpers/two-people.tsx";

const { emptySnapshot } = await import("../src/lib/player/bridge.ts");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { readResumeMs, saveResumeMs } = await import("../src/lib/resume.ts");
const { useResumeAutosave } = await import("../src/views/player/hooks/use-resume-autosave.ts");
const { useSavedSnap } = await import("../src/views/player/hooks/use-looking-back.ts");
const { useState } = await import("react");
after(() => setTimeout(() => process.exit(), 100));

const film = { id: "tt55", type: "movie", name: "Film" };
let show: (snap: PlayerSnapshot | null) => void;
function Player({ snap, startAsked }: { snap: PlayerSnapshot; startAsked: boolean }) {
  const src = { url: "https://film.invalid/1", meta: film, startAsked } as any;
  const kept = useSavedSnap(src, undefined, undefined, snap);
  useResumeAutosave({ src, snap: kept } as any);
  return null;
}
function Page({ startAsked }: { startAsked: boolean }) {
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null);
  show = setSnap;
  return snap && <Player snap={snap} startAsked={startAsked} />;
}

async function watch(startAsked: boolean, ...seconds: number[]) {
  const close = await mount(<Page startAsked={startAsked} />);
  const loading = { ...emptySnapshot, status: "loading" as const };
  await act(async () => show(loading));
  await act(async () => setPlaybackClock(0, 0));
  for (const at of seconds) {
    await act(async () => setPlaybackClock(at, at));
    await act(async () =>
      show({ ...loading, status: "playing", durationSec: 7200, positionSec: at }),
    );
  }
  await act(async () => show(null));
  await close();
}

test("looking at a moment leaves the saved place alone", async () => {
  twoPeople("Pier");
  saveResumeMs(film.id, 5_400_000);
  await watch(true, 300, 330);
  assert.equal(readResumeMs(film.id), 5_400_000);
  await watch(false, 300, 330);
  assert.equal(readResumeMs(film.id), 330_000, "going on by hand still saves");
});

test("who gets past the saved place is watching again", async () => {
  twoPeople("Pier");
  saveResumeMs(film.id, 600_000);
  await watch(true, 550, 590, 640, 700);
  assert.equal(readResumeMs(film.id), 700_000);
});

test("a film seen to the end does not come back as started", async () => {
  twoPeople("Pier");
  await watch(true, 300, 330);
  assert.equal(readResumeMs(film.id), 0);
});
