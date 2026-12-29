import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import "./helpers/picker-dom.tsx";

globalThis.sessionStorage ??= window.sessionStorage;
globalThis.CSS ??= { escape: String } as typeof CSS;
Object.assign(globalThis, {
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
  fetch: async () => {
    throw new Error("nothing outside in a test");
  },
});

const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { pinWait } = await import("../src/lib/pin-tries.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { nuvioPinWait } = await import("../src/lib/nuvio/nuvio-profiles.ts");
const { PIN_ELSEWHERE } = await import("../src/lib/pin-needed.ts");
const { ConfirmActionModal } = await import("../src/components/confirm-action-modal.tsx");
const { BpSettings } = await import("../src/views/big-picture/bp-settings.tsx");

const ANN = await hashProfilePassword("1357");
const PARENT = await hashProfilePassword("2468");

const shown = () => document.getElementById("root")!.textContent ?? "";
const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const rowOf = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("#root button")].find((one) =>
    one.textContent!.startsWith(name),
  );
const press = async (name: string) => {
  const row = rowOf(name);
  assert.ok(row, `${name} is not there: ${shown()}`);
  await act(async () => row.click());
};
const type = async (pin: string) => {
  for (const digit of pin) {
    const key = [...document.querySelectorAll<HTMLElement>("[data-bp-key]")].find(
      (one) => one.textContent === digit,
    );
    assert.ok(key, `no PIN pad: ${shown()}`);
    await act(async () => key.click());
  }
  await pause(120);
};

type Now = ReturnType<typeof useProfiles>;
let now: Now;
function Look() {
  now = useProfiles();
  return null;
}
const limitOf = (name: string) => now.profiles.find((one) => one.name === name)!.kid!.curfewMinutes;

/** The TV's settings, opened by Ann or by one of her children, Kim and Lee. */
async function tv(
  pins: { ann?: string; kim?: string; lee?: string; bob?: string },
  look: "studio" | "classic" = "classic",
  open = "ann",
) {
  localStorage.clear();
  localStorage.setItem(
    "harbor.settings.shared",
    JSON.stringify({
      theme:
        look === "studio" ? { preset: "studio-dark" } : { preset: "cool-grey", ownLayouts: true },
    }),
  );
  const base = { avatar: null, passwordHash: null, createdAt: 1, color: "#111", isPrimary: false };
  const kid = (hash?: string) => ({ age: 7, curfewMinutes: null, parentPinHash: hash ?? null });
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: open,
      profiles: [
        { ...base, id: "ann", name: "Ann", isPrimary: true, passwordHash: pins.ann ?? null },
        { ...base, id: "kim", name: "Kim", kid: kid(pins.kim) },
        { ...base, id: "lee", name: "Lee", kid: kid(pins.lee) },
        ...(pins.bob ? [{ ...base, id: "bob", name: "Bob", passwordHash: pins.bob }] : []),
      ],
    }),
  );
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <AuthProvider>
            <Look />
            <BpSettings />
            <ConfirmActionModal />
          </AuthProvider>
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
  await pause(50);
  await press("Setup");
  return () => act(async () => root.unmount());
}

const KIM = "Daily watch time: Kim";
const LEE = "Daily watch time: Lee";
const LINE = "Each device counts its own time.";

for (const look of ["classic", "studio"] as const)
  test(`a grown-up sets how long each child may watch a day on the TV (${look})`, async () => {
    const close = await tv({}, look);
    try {
      assert.match(rowOf(KIM)!.textContent!, /No limit/);
      assert.ok(rowOf(LEE));
      assert.equal(shown().split(LINE).length, 2, "the line stands once, under them");
      await press(KIM);
      for (const one of ["No limit", "30 min", "1 hour", "1½ hr", "2 hr", "3 hr"])
        assert.ok(rowOf(one), one);
      assert.match(shown(), /Each device counts its own time\. Casting is counted when Pier opens/);
      await press("1½ hr");
      assert.equal(limitOf("Kim"), 90, "nobody has a PIN, so nothing is asked");
      assert.equal(limitOf("Lee"), null);
      assert.match(rowOf(KIM)!.textContent!, /1½ hr/);
      await press(KIM);
      await press("No limit");
      assert.equal(limitOf("Kim"), null);
    } finally {
      await close();
    }
  });

test("a grown-up's PIN is asked each time, and a wrong one or Back changes nothing", async () => {
  const close = await tv({ ann: ANN });
  try {
    // Ann typed her PIN to come in. The child may hold the remote by now.
    await act(async () => void now.selectProfile("ann", { unlocked: true }));
    assert.ok(now.sessionUnlockedIds.has("ann"));
    await press(KIM);
    await press("30 min");
    assert.equal(limitOf("Kim"), null, "not before the PIN");
    await type("0000");
    assert.equal(limitOf("Kim"), null);
    await pause(450);
    await act(async () =>
      document.querySelector<HTMLElement>("[data-bp-key][aria-label='Back']")!.click(),
    );
    assert.equal(limitOf("Kim"), null);
    await press("30 min");
    await type("1357");
    assert.equal(limitOf("Kim"), 30);
    assert.match(rowOf(KIM)!.textContent!, /30 min/);
    await press(KIM);
    await press("2 hr");
    assert.equal(limitOf("Kim"), 30, "asked again");
    await type("1357");
    assert.equal(limitOf("Kim"), 120);
    await press(KIM);
    await press("2 hr");
    assert.ok(rowOf(KIM), "the same time again asks nothing");
  } finally {
    await close();
  }
});

test("another child's parent PIN is asked too, and any of the PINs will do", async () => {
  const close = await tv({ lee: PARENT });
  try {
    await press(KIM);
    await press("1 hour");
    assert.equal(limitOf("Kim"), null);
    await type("2468");
    assert.equal(limitOf("Kim"), 60);
  } finally {
    await close();
  }
  const both = await tv({ ann: ANN, lee: PARENT });
  try {
    for (const [pin, name, minutes] of [
      ["2468", "1 hour", 60],
      ["1357", "3 hr", 180],
    ] as const) {
      await press(LEE);
      await press(name);
      await type(pin);
      assert.equal(limitOf("Lee"), minutes);
    }
    assert.equal(now.profiles[2].kid!.parentPinHash, PARENT, "the PIN itself stays");
  } finally {
    await both();
  }
});

test("wrong PINs wait here as everywhere", async () => {
  const close = await tv({ ann: ANN });
  try {
    await press(KIM);
    await press("30 min");
    for (let i = 0; i < 5; i += 1) {
      await type("0000");
      await pause(420);
    }
    assert.ok(pinWait(ANN) > 0);
    assert.match(shown(), /Too many/);
    assert.equal(limitOf("Kim"), null);
  } finally {
    await close();
  }
});

const FIRST = "A grown-up's PIN was set on another device. Set one for Ann here first.";

test("with a grown-up's PIN only on another device a limit stays, and Pier says why", async () => {
  const close = await tv({ bob: PIN_ELSEWHERE });
  const said = () => document.body.textContent!.includes(FIRST);
  try {
    await press(KIM);
    for (const time of ["30 min", "2 hr"]) {
      await press(time);
      assert.equal(limitOf("Kim"), null, time);
      assert.ok(said(), document.body.textContent!);
      const ok = [...document.querySelectorAll("button")].filter((one) => one.textContent === "OK");
      assert.equal(ok.length, 1);
      await act(async () => ok[0].click());
      await pause(50);
      assert.ok(!said());
      assert.ok(rowOf("1 hour"), "the choices stay open");
    }
    // Once Ann has one here, hers is asked.
    await act(async () => now.updateProfile("ann", { passwordHash: ANN }));
    await press("1 hour");
    assert.ok(!said());
    assert.equal(limitOf("Kim"), null);
    await type("1357");
    assert.equal(limitOf("Kim"), 60);
  } finally {
    await close();
  }
});

test("a parent PIN here is asked for all the same", async () => {
  const close = await tv({ bob: PIN_ELSEWHERE, lee: PARENT });
  try {
    await press(KIM);
    await press("1 hour");
    assert.ok(!document.body.textContent!.includes(FIRST));
    assert.equal(limitOf("Kim"), null);
    await type("2468");
    assert.equal(limitOf("Kim"), 60);
  } finally {
    await close();
  }
});

test("a child sees no such rows", async () => {
  const close = await tv({}, "classic", "kim");
  try {
    assert.doesNotMatch(shown(), /Daily watch time/);
  } finally {
    await close();
  }
});

test("a grown-up's PIN that Nuvio keeps opens it too", async () => {
  const { anyGrownUpPin } = await import("../src/lib/any-grown-up-pin.ts");
  const fetched = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) =>
    String(url).includes("verify_profile_pin")
      ? Response.json([{ unlocked: String(init?.body).includes("1357"), retry_after_seconds: 0 }])
      : Response.json([])) as typeof fetch;
  const check = anyGrownUpPin([
    { id: "nuvio-1", isPrimary: true, passwordHash: "pin-protected" },
    { id: "nuvio-2", kid: { parentPinHash: PARENT } },
  ])!;
  try {
    localStorage.clear();
    saveNuvioState({
      session: { access_token: "made-up", user: { id: "acc-limits" } },
      profiles: [{ profile_index: 1, name: "Ann", pin_enabled: true }],
      activeProfileIndex: 1,
    } as never);
    assert.equal(await check("0000"), false);
    assert.equal(await check("1357"), true);
    // Either PIN is right, and none of these counts as a wrong one for the other.
    for (let i = 0; i < 7; i += 1) assert.equal(await check("2468"), true, `try ${i}`);
    assert.equal(nuvioPinWait(1), 0);
    for (let i = 0; i < 5; i += 1) assert.equal(await check("0000"), false);
    assert.ok(check.wait!() > 0);
  } finally {
    globalThis.fetch = fetched;
  }
  assert.equal(
    anyGrownUpPin([
      { id: "a", isPrimary: true },
      { id: "b", kid: { parentPinHash: null } },
    ]),
    null,
  );
});

test("a PIN that is still to be set here shuts nobody out, and a kept one still counts", async () => {
  const { anyGrownUpPin } = await import("../src/lib/any-grown-up-pin.ts");
  const { PIN_ELSEWHERE, PIN_NEEDED } = await import("../src/lib/pin-needed.ts");
  const { KEPT_PIN_KEY, settleKeptPins } = await import("../src/lib/kept-pin.ts");
  const ann = (passwordHash: string | null) => ({
    id: "a",
    name: "Ann",
    isPrimary: true,
    passwordHash,
  });
  const kim = (parentPinHash: string | null) => ({ id: "k", name: "Kim", kid: { parentPinHash } });
  localStorage.clear();
  for (const waiting of [PIN_NEEDED, PIN_ELSEWHERE]) {
    assert.equal(anyGrownUpPin([ann(waiting), kim(null)]), null);
    assert.equal(await anyGrownUpPin([ann(waiting), kim(PARENT)])!("2468"), true);
  }
  // Another device took away the only grown-up with a PIN: Pier keeps it, and it is still asked for.
  settleKeptPins([ann(null), kim(null)], [ann(ANN), kim(null)]);
  assert.ok(localStorage.getItem(KEPT_PIN_KEY));
  const check = anyGrownUpPin([ann(null), kim(null)])!;
  assert.equal(await check("0000"), false);
  assert.equal(await check("1357"), true);
  // It is of Pier's own people, so with Nuvio's open nobody is asked for it.
  const nuvio = [
    { id: "nuvio-1", isPrimary: true, passwordHash: null },
    { id: "nuvio-2", kid: { parentPinHash: null } },
  ];
  assert.equal(anyGrownUpPin(nuvio), null);
  localStorage.clear();
});

test("the page for any grown-up's PIN does not open by itself when the child's PIN is on another device", async () => {
  const { PIN_ELSEWHERE } = await import("../src/lib/pin-needed.ts");
  const { BpGrownUpPin } = await import("../src/views/big-picture/bp-who-is-watching-pin.tsx");
  let opened = 0;
  const check = async (pin: string) => pin === "1357";
  const root = createRoot(document.getElementById("root")!);
  for (const passwordHash of [PIN_ELSEWHERE, null]) {
    await act(async () =>
      root.render(
        <SettingsProvider>
          <ProfilesProvider>
            <BpGrownUpPin
              child={{ id: "k", name: "Kim", passwordHash, kid: { parentPinHash: null } } as never}
              check={check}
              onCancel={() => {}}
              onSuccess={() => (opened += 1)}
            />
          </ProfilesProvider>
        </SettingsProvider>,
      ),
    );
    assert.match(shown(), /Grown-ups only/);
    assert.equal(opened, 0);
  }
  await type("0000");
  assert.equal(opened, 0);
  await pause(600);
  await type("1357");
  assert.equal(opened, 1);
  await act(async () => root.unmount());
});
