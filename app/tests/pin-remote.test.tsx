import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

globalThis.sessionStorage ??= window.sessionStorage;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { enterBigPicture, exitBigPicture } = await import("../src/lib/big-picture.tsx");
const { ParentalPinModal } = await import("../src/components/parental-pin-modal.tsx");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { CurfewLockdown } = await import("../src/components/curfew-guard.tsx");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ParentalProvider } = await import("../src/lib/parental.tsx");
const { AppLock } = await import("../src/components/app-lock.tsx");
const { useKidsAge } = await import("../src/lib/kids-age.ts");
const { dispatchTvNav } = await import("../src/lib/keyboard-navigation.ts");
const act = React.act;

type Node = Parameters<ReturnType<typeof createRoot>["render"]>[0];

/** What the page behind the window hears: Big Picture listens on the window like this. */
const heard: string[] = [];
for (const type of ["keydown", "keyup"])
  window.addEventListener(type, (e) => heard.push((e as KeyboardEvent).key), true);

async function show(node: Node) {
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(node));
  heard.length = 0;
  return () => act(async () => root.unmount());
}

const settle = () => new Promise((done) => setTimeout(done, 5));
/** One press on the remote. */
async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    const to = document.activeElement ?? document.body;
    const event = { key, bubbles: true, cancelable: true, ...init };
    to.dispatchEvent(new KeyboardEvent("keydown", event));
    to.dispatchEvent(new KeyboardEvent("keyup", event));
    await settle();
  });
}
const ringed = () => {
  // The window that opened last is the one in front.
  const el = [...document.querySelectorAll<HTMLElement>("[data-window-ring]")].at(-1);
  return el?.textContent || el?.getAttribute("aria-label");
};

const PLACE: Record<string, [number, number]> = { "0": [3, 1] };
for (let d = 1; d <= 9; d += 1) PLACE[d] = [Math.floor((d - 1) / 3), (d - 1) % 3];

/** Types a PIN with the arrows and OK only, from the digit the ring is on. */
async function remote(pin: string) {
  for (const digit of pin) {
    const [row, col] = PLACE[digit];
    let [r, c] = PLACE[ringed()!];
    // 0 stands alone in its row, so the column is walked further up.
    while (r === 3 && row !== 3) (await press("ArrowUp"), (r -= 1));
    while (c !== col) (await press(c < col ? "ArrowRight" : "ArrowLeft"), (c += c < col ? 1 : -1));
    while (r !== row) (await press(r < row ? "ArrowDown" : "ArrowUp"), (r += r < row ? 1 : -1));
    assert.equal(ringed(), digit);
    await press("Enter");
  }
}

const unlock = (tried: string[], open: () => void, cancel: () => void) => (
  <ParentalPinModal
    mode={{ kind: "unlock", onUnlock: open, onCancel: cancel }}
    verify={async (pin) => {
      tried.push(pin);
      return pin === "2468";
    }}
  />
);

test("a remote types the PIN, and the page behind hears nothing", async () => {
  enterBigPicture();
  const tried: string[] = [];
  let opened = 0;
  let closed = 0;
  const close = await show(
    unlock(
      tried,
      () => (opened += 1),
      () => (closed += 1),
    ),
  );
  try {
    assert.equal(ringed(), "1");
    assert.ok(document.activeElement?.hasAttribute("data-window-ring"));
    await remote("1059");
    assert.deepEqual(tried, ["1059"]);
    assert.equal(opened, 0);
    await remote("2468");
    assert.deepEqual(tried, ["1059", "2468"]);
    assert.equal(opened, 1);
    for (const key of ["PageDown", "ContextMenu", "Tab", "m", "MediaPlayPause"]) await press(key);
    await press("Escape");
    assert.equal(closed, 1);
    assert.deepEqual(heard, []);
  } finally {
    await close();
    exitBigPicture();
  }
});

test("the ring reaches the X, a digit is taken back, and numbers still type", async () => {
  enterBigPicture();
  let closed = 0;
  const tried: string[] = [];
  const close = await show(
    unlock(
      tried,
      () => {},
      () => (closed += 1),
    ),
  );
  try {
    await press("9");
    await press("9");
    await press("Backspace");
    assert.equal(closed, 0);
    for (const digit of "246") await press(digit);
    assert.deepEqual(tried, ["9246"]);
    await press("ArrowUp");
    assert.equal(ringed(), "Cancel");
    await press("ArrowUp");
    assert.equal(ringed(), "Cancel");
    await press("Enter", { repeat: true });
    assert.equal(closed, 0, "the OK that opened the window is still held");
    await press("Enter");
    assert.equal(closed, 1);
    await press("Backspace");
    assert.equal(closed, 2);
    // A phone or a controller used as the remote.
    await act(async () => dispatchTvNav("back"));
    assert.equal(closed, 3);
    assert.deepEqual(heard, []);
  } finally {
    await close();
    exitBigPicture();
  }
});

test("the key that closed the window does not go on in the page", async () => {
  enterBigPicture();
  const close = await show(
    unlock(
      [],
      () => {},
      () => {},
    ),
  );
  const down = (repeat: boolean) =>
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, repeat }),
    );
  await act(async () => void down(false));
  await close();
  try {
    down(true);
    down(true);
    assert.deepEqual(heard, []);
    document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
    down(false);
    assert.deepEqual(heard, ["Escape", "Escape"]);
  } finally {
    exitBigPicture();
  }
});

test("outside Big Picture the field has the focus, and keys go where they went", async () => {
  const close = await show(
    unlock(
      [],
      () => {},
      () => {},
    ),
  );
  try {
    await act(() => new Promise((done) => setTimeout(done, 40)));
    assert.equal(document.activeElement?.tagName, "INPUT");
    assert.equal(ringed(), undefined);
    await press("ArrowDown");
    assert.deepEqual(heard, ["ArrowDown", "ArrowDown"]);
  } finally {
    await close();
  }
});

type Profiles = ReturnType<typeof useProfiles>;
let now: Profiles;
let ages: ReturnType<typeof useKidsAge>;
function Page() {
  now = useProfiles();
  ages = useKidsAge();
  return null;
}

function household(kid: object, defaultProfileId = "") {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(
    "harbor.settings.shared",
    JSON.stringify({ profilePromptInterval: "never", defaultProfileId }),
  );
  const base = { avatar: null, color: "#7dd3fc", shareStremioWith: null, passwordHash: null };
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      profiles: [
        { ...base, id: "adult", name: "Alex", isPrimary: true, kid: null, createdAt: 1 },
        { ...base, id: "kid", name: "Robin", isPrimary: false, kid, createdAt: 2 },
      ],
      activeId: "kid",
    }),
  );
}
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
const provider = (more: Node = null) => (
  <ProfilesProvider>
    <Page />
    {more}
  </ProfilesProvider>
);
const title = () => document.querySelector('[role="dialog"]')?.getAttribute("aria-label");
const robin = () => now.profiles.find((one) => one.id === "kid")!;

/** The window that sends the child to a grown-up. It has one button and no number pad. */
function note() {
  const box = document.querySelector('[role="dialog"]');
  if (!box?.textContent?.includes("open the profile “Alex” and edit “Robin” there")) return false;
  assert.equal(box.querySelector("input"), null);
  assert.ok(![...box.querySelectorAll("button")].some((one) => /^[0-9]$/.test(one.textContent!)));
  return true;
}

test("a remote gets from the waiting profile to the list, and sets nothing", async () => {
  household({ ...KID, pinNeeded: true });
  enterBigPicture();
  const close = await show(provider());
  try {
    assert.ok(note());
    assert.equal(title(), "Grown-ups only");
    assert.equal(ringed(), "Choose a profile");
    for (const digit of "24682468") await press(digit);
    assert.equal(robin().kid?.parentPinHash, null);
    await press("Escape");
    assert.equal(now.pickerOpen, true, "Back leads to the list and not into the profile");
    await act(async () => now.closePicker());
    assert.ok(note());
    await press("ArrowUp");
    assert.equal(ringed(), "Cancel");
    await press("ArrowDown");
    assert.equal(ringed(), "Choose a profile");
    await press("Enter");
    assert.equal(note(), false);
    assert.equal(now.pickerOpen, true);
    assert.deepEqual(heard, []);
  } finally {
    await close();
    exitBigPicture();
  }
});

/** The word comes in while Robin is watching. */
async function told() {
  await act(
    async () =>
      void applyRoster({
        replaceWith: readLocalRoster().map((one) =>
          one.id === "kid" ? { ...one, kid: { ...one.kid!, pinWanted: true } } : one,
        ),
        dropLocalIds: [],
        syncIdByLocalId: {},
      }),
  );
}

test("a kid's profile that is always open goes on, and a grown-up's opens from it", async () => {
  household(KID);
  const close = await show(provider());
  try {
    await told();
    assert.equal(robin().kid?.pinWanted, true);
    assert.equal(title(), undefined, "nothing in the way of who is watching");
    await act(async () => void now.selectProfile("adult"));
    assert.equal(title(), undefined);
    assert.equal(now.activeId, "adult");
    assert.equal(robin().kid?.pinWanted, true, "it still waits");
  } finally {
    await close();
  }
});

test("its age stays until a grown-up has set the PIN", async () => {
  household({ ...KID, pinWanted: true });
  enterBigPicture();
  const close = await show(provider());
  try {
    // Ages has nothing above the limit, and a lower step is no change a grown-up has to make.
    assert.deepEqual(ages.ages, [3, 5, 7]);
    await act(async () => ages.setAge(9));
    assert.equal(ages.age, 7);
    await act(async () => ages.setAge(5));
    assert.equal(ages.age, 5);
    assert.equal(note(), false);
    assert.equal(robin().kid?.age, 7);
    assert.equal(now.activeId, "kid");
  } finally {
    await close();
    exitBigPicture();
  }
});

test("its settings stay shut, and a restart is no way out", async () => {
  household({ ...KID, pinWanted: true }, "adult");
  const close = await show(provider());
  try {
    assert.equal(now.activeId, "kid");
    await act(async () => now.openPicker({ kind: "edit", profileId: "kid" }));
    assert.ok(note());
    await press("Escape");
    assert.equal(title(), undefined);
    assert.deepEqual(now.pickerView, { kind: "list" });
  } finally {
    await close();
  }
});

test("when time is up a remote enters the PIN or goes to the profiles", async () => {
  household({ age: 7, curfewMinutes: 1, parentPinHash: await hashProfilePassword("2468") });
  enterBigPicture();
  let done = 0;
  let left = 0;
  const TimeUp = () => (
    <CurfewLockdown
      profile={useProfiles().activeProfile!}
      onUnlock={() => (done += 1)}
      onSwitch={() => (left += 1)}
    />
  );
  const close = await show(provider(<TimeUp />));
  try {
    assert.equal(ringed(), "Enter PIN");
    await press("Escape");
    await press("ArrowDown");
    assert.equal(ringed(), "Switch profile");
    await press("Enter");
    assert.equal(left, 1);
    await press("ArrowUp");
    await press("Enter");
    assert.equal(title(), "Grown-ups only");
    await press("Escape");
    assert.equal(title(), undefined);
    await press("Enter");
    await remote("2468");
    assert.equal(done, 1);
    assert.deepEqual(heard, []);
  } finally {
    await close();
    exitBigPicture();
  }
});

test("the cover of a locked Pier keeps the remote too", async () => {
  household(KID);
  const state = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
  state.activeId = "adult";
  state.profiles[0].passwordHash = await hashProfilePassword("2468");
  localStorage.setItem("harbor.profiles.v1", JSON.stringify(state));
  const settings = JSON.parse(localStorage.getItem("harbor.settings.shared")!);
  for (const key of ["harbor.settings.shared", "harbor.settings", "harbor.settings.adult"])
    localStorage.setItem(key, JSON.stringify({ ...settings, appLock: true }));
  enterBigPicture();
  const close = await show(
    provider(
      <SettingsProvider>
        <ParentalProvider>
          <AppLock />
        </ParentalProvider>
      </SettingsProvider>,
    ),
  );
  const cover = () => document.querySelector("[data-app-lock]");
  try {
    assert.ok(cover());
    await act(settle);
    assert.equal(title(), "Enter your PIN");
    await press("Escape");
    assert.equal(ringed(), "Enter PIN");
    for (const key of ["ArrowDown", "Escape", "PageDown"]) await press(key);
    assert.ok(cover());
    await press("Enter");
    await remote("2468");
    assert.equal(cover(), null);
    assert.deepEqual(heard, []);
  } finally {
    await close();
    exitBigPicture();
  }
});
