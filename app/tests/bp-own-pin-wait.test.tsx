import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

globalThis.CSS ??= { escape: String } as typeof CSS;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { pinWait, tryPin } = await import("../src/lib/pin-tries.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { nuvioPinWait, verifyNuvioPin } = await import("../src/lib/nuvio/nuvio-profiles.ts");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { BpWhoPin } = await import("../src/views/big-picture/bp-who-is-watching-pin.tsx");
const act = React.act;

/** Nobody is asked. */
globalThis.fetch = async () => Response.json({ error: "not here" }, { status: 404 });

const RIGHT = "2468";
const realNow = Date.now;
let later = 0;
Date.now = () => realNow() + later;
// A wait counts in running time, which goes on with the clock here.
const realRun = performance.now.bind(performance);
performance.now = () => realRun() + later;

let opened = 0;

/** The PIN pad of the TV's "Who's watching". */
async function pad(id: string, hash: string) {
  opened = 0;
  const profile = {
    id,
    name: "Ann",
    avatar: null,
    color: "#111",
    passwordHash: hash,
    createdAt: 1,
    isPrimary: true,
  };
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <BpWhoPin profile={profile} onCancel={() => {}} onSuccess={() => (opened += 1)} />
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
  return () => act(async () => root.unmount());
}

async function type(pin: string) {
  for (const digit of pin)
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>("[data-bp-key]")]
        .find((key) => key.textContent === digit)!
        .click(),
    );
  await act(() => new Promise<void>((done) => setTimeout(done, 60)));
}

/** The seconds the pad says are left, or 0 when it takes a PIN. */
const says = () => Number(/Try again in (\d+)/.exec(document.body.textContent!)?.[1] ?? 0);
const near = (seconds: number, wait: number) =>
  assert.ok(seconds > wait - 3 && seconds <= wait, `${seconds} seconds, not about ${wait}`);

test("five wrong own PINs on the TV give 30 seconds, and the sixth gives a minute", async () => {
  localStorage.clear();
  const hash = await hashProfilePassword(RIGHT);
  const close = await pad("ann", hash);
  try {
    for (let i = 1; i <= 4; i += 1) {
      await type("0000");
      assert.equal(says(), 0, `a wait after ${i}`);
    }
    await type("0000");
    near(says(), 30);
    later += 31_000;
    await act(() => new Promise<void>((done) => setTimeout(done, 600)));
    assert.equal(says(), 0);
    await type("0000");
    near(says(), 60);
  } finally {
    await close();
  }
});

test("leaving the pad or closing Pier ends no wait, and the right PIN is refused in it", async () => {
  localStorage.clear();
  const hash = await hashProfilePassword(RIGHT);
  let close = await pad("ann", hash);
  for (let i = 0; i < 3; i += 1) await type("0000");
  await close();
  close = await pad("ann", hash);
  await type("0000");
  await type("0000");
  await close();
  // Pier as it starts again knows only what is stored.
  const again = "../src/lib/pin-tries.ts?start=1";
  assert.ok(((await import(again)) as typeof import("../src/lib/pin-tries.ts")).pinWait(hash) > 0);
  close = await pad("ann", hash);
  try {
    near(says(), 30);
    await type(RIGHT);
    assert.equal(opened, 0);
    later += 31_000;
    await act(() => new Promise<void>((done) => setTimeout(done, 600)));
    await type(RIGHT);
    assert.equal(opened, 1);
  } finally {
    await close();
  }
  close = await pad("ann", hash);
  try {
    await type("0000");
    assert.equal(says(), 0, "the right PIN did not start the count again");
  } finally {
    await close();
  }
});

test("wrong own PINs count together with those typed elsewhere in Pier", async () => {
  localStorage.clear();
  const hash = await hashProfilePassword(RIGHT);
  for (let i = 0; i < 4; i += 1) await tryPin("0000", hash);
  let close = await pad("ann", hash);
  await type("0000");
  near(says(), 30);
  assert.ok(pinWait(hash) > 0);
  await close();

  localStorage.clear();
  close = await pad("ann", hash);
  await type("0000");
  await close();
  for (let i = 0; i < 4; i += 1) await tryPin("0000", hash);
  assert.ok(pinWait(hash) > 0, "the try on the TV was not counted");
});

test("a Nuvio profile waits on the TV for as long as everywhere else", async () => {
  localStorage.clear();
  const fetched = globalThis.fetch;
  globalThis.fetch = async () => Response.json([{ unlocked: false, retry_after_seconds: 0 }]);
  localStorage.setItem("harbor.account-provider", "nuvio");
  saveNuvioState({
    session: { access_token: "made-up", user: { id: "acc-tv" } },
    profiles: [{ profile_index: 2, name: "Ann", pin_enabled: true }],
    activeProfileIndex: 1,
  } as never);
  for (let i = 0; i < 4; i += 1) await verifyNuvioPin(2, "0000");
  const close = await pad("nuvio-2", "nuvio");
  try {
    assert.equal(says(), 0);
    await type("0000");
    assert.ok(nuvioPinWait(2) > 0);
    near(says(), 30);
  } finally {
    await close();
    globalThis.fetch = fetched;
  }
});
