import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

globalThis.sessionStorage ??= window.sessionStorage;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { pinWait } = await import("../src/lib/pin-tries.ts");
const { BpWhoIsWatching } = await import("../src/views/big-picture/bp-who-is-watching.tsx");
const act = React.act;

const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
let open: string | null = null;
let closed = 0;
function Faces() {
  open = useProfiles().activeId;
  return <BpWhoIsWatching onClose={() => (closed += 1)} />;
}

/** The faces on the TV while the child's profile is open. */
async function faces(hash: string, own: string | null = null) {
  localStorage.clear();
  closed = 0;
  const base = { avatar: null, passwordHash: null, createdAt: 1 };
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: "kid",
      profiles: [
        { ...base, id: "adult", name: "Ann", color: "#111", isPrimary: true, passwordHash: own },
        {
          ...base,
          id: "kid",
          name: "Kid",
          color: "#222",
          isPrimary: false,
          kid: { age: 7, curfewMinutes: null, parentPinHash: hash },
        },
      ],
    }),
  );
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <ProfilesProvider>
        <Faces />
      </ProfilesProvider>,
    ),
  );
  return () => act(async () => root.unmount());
}
const press = (el: HTMLElement | null | undefined) => {
  assert.ok(el);
  return act(async () => el.click());
};
const face = (id: string) => document.querySelector<HTMLElement>(`[data-bp-who-id="${id}"]`);
const heading = () => document.querySelector("[data-bp-who] h2")?.textContent;
async function type(pin: string) {
  for (const digit of pin)
    await press(
      [...document.querySelectorAll<HTMLElement>("[data-bp-key]")].find(
        (key) => key.textContent === digit,
      ),
    );
  await pause(60);
}

test("on the TV the parent PIN is asked once, and then the other profile opens", async () => {
  const close = await faces(await hashProfilePassword("2468"));
  try {
    await press(face("adult"));
    assert.equal(heading(), "Parent PIN");
    await type("2468");
    await pause(800);
    assert.equal(open, "adult");
    assert.equal(closed, 1);
  } finally {
    await close();
  }
});

test("a profile with its own PIN asks for that one after the parent PIN", async () => {
  const close = await faces(await hashProfilePassword("2468"), await hashProfilePassword("1357"));
  try {
    await press(face("adult"));
    await type("2468");
    assert.equal(heading(), "Enter Ann's PIN");
    assert.equal(open, "kid");
    await type("1357");
    await pause(500);
    assert.equal(open, "adult");
  } finally {
    await close();
  }
});

test("wrong parent PINs on the TV count with those typed elsewhere", async () => {
  const hash = await hashProfilePassword("2468");
  const { tryPin } = await import("../src/lib/pin-tries.ts");
  const close = await faces(hash);
  try {
    for (let i = 0; i < 4; i += 1) await tryPin("0000", hash);
    await press(face("adult"));
    await type("1111");
    assert.ok(pinWait(hash) > 0);
    assert.match(document.body.textContent!, /Too many tries/);
    await type("2468");
    assert.equal(open, "kid");
  } finally {
    await close();
  }
});
