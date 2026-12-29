// BUG 799: a place an account brought, or the one kept when debrid stops, belonged to nobody. It
// stayed for everybody after its owner had signed out.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

const { useRef } = await import("react");
const { purgeStremioAccountData } = await import("../src/lib/auth.tsx");
const { readResumeEntry, readResumeMs, saveResumeBatch, saveResumeMs } =
  await import("../src/lib/resume.ts");
const { emptySnapshot } = await import("../src/lib/player/bridge.ts");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { answerDebridStop, getDebridStop } = await import("../src/lib/debrid/stop-prompt.ts");
const { useDebridStop } = await import("../src/views/player/hooks/use-debrid-stop.ts");

const PEOPLE = "harbor.profiles.v1";
/** Alex and Sam. `shares`: Sam uses Alex's Stremio sign-in. */
function start(shares: boolean) {
  twoPeople("Pier");
  localStorage.removeItem("harbor.resume");
  const state = JSON.parse(localStorage.getItem(PEOPLE)!);
  Object.assign(state.profiles[1], { kid: null, shareStremioWith: shares ? "alex" : null });
  localStorage.setItem(PEOPLE, JSON.stringify(state));
}
const open = (activeId: string) => {
  const state = JSON.parse(localStorage.getItem(PEOPLE)!);
  localStorage.setItem(PEOPLE, JSON.stringify({ ...state, activeId }));
};
const places = () => ["tt1", "tt2", "tt3", "tt4"].map((id) => readResumeMs(id));

test("places from a Stremio account go with its sign-in, all others stay", () => {
  start(false);
  // As before this version: nobody knows whose it is.
  saveResumeMs("tt1", 100_000);
  open("alex");
  saveResumeBatch([{ id: "tt2", ms: 200_000, t: 1000 }]);
  saveResumeBatch([{ id: "tt4", ms: 400_000, t: 1000, source: "simkl" }]);
  open("sam");
  saveResumeBatch([{ id: "tt3", ms: 300_000, t: 1000 }]);
  purgeStremioAccountData("alex", null);
  assert.deepEqual(places(), [100_000, 0, 300_000, 400_000]);
  purgeStremioAccountData("sam", null);
  assert.deepEqual(places(), [100_000, 0, 0, 400_000]);
});

test("who only uses the sign-in leaves the account's places to the one it belongs to", () => {
  start(true);
  open("sam");
  saveResumeBatch([{ id: "tt2", ms: 200_000, t: 1000 }]);
  purgeStremioAccountData("sam", null);
  open("alex");
  assert.equal(readResumeMs("tt2"), 200_000);
  // Watched here since: that one is Sam's own.
  open("sam");
  const rest = [undefined, undefined, undefined, undefined, undefined] as const;
  saveResumeMs("tt2", 250_000, ...rest, "sam");
  purgeStremioAccountData("alex", null);
  assert.equal(readResumeMs("tt2"), 250_000);
});

test("the place kept when debrid stops belongs to who is watching", async () => {
  start(false);
  open("sam");
  let died = () => false;
  const down = async () => ({ ok: false, code: "network-error" });
  const debrid = new Proxy(
    { slug: "realdebrid", name: "RD" },
    {
      get: (own, name) => own[name as keyof typeof own] ?? (name === "then" ? undefined : down),
    },
  );
  const src = {
    url: "https://film.invalid/a",
    meta: { id: "tt5", type: "movie", name: "Film" },
    streamRef: { infoHash: "a".repeat(40) },
  };
  function Player() {
    const bridgeRef = useRef({ pause: () => {} });
    const nothing = async () => {};
    const rest = { active: true, canPick: true, pickAnother: nothing, leave: nothing };
    const snap = { ...emptySnapshot, status: "playing", positionSec: 900, durationSec: 3600 };
    const more = { captureExitSnapshot: nothing, onReopened: nothing, debrids: [debrid] };
    died = useDebridStop({ bridgeRef, src, snap, ...rest, ...more } as any).linkDied;
    return null;
  }
  const close = await mount(<Player />);
  try {
    await act(async () => setPlaybackClock(900, 900));
    await wait(1200);
    await act(async () => assert.ok(died()));
    for (let i = 0; i < 50 && !getDebridStop(); i++) await wait(50);
    assert.ok(getDebridStop(), "the dialog is open");
    assert.equal(readResumeMs("tt5"), 900_000);
    const own = JSON.parse(localStorage.getItem("harbor.resume.private.v1.sam") ?? "{}");
    assert.equal(own.tt5?.ms, 900_000, "Sam's own store has it");
    purgeStremioAccountData("sam", null);
    assert.equal(readResumeEntry("tt5"), null);
  } finally {
    await act(async () => answerDebridStop("close"));
    await close();
  }
});
