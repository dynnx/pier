import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act } from "react";
import "./helpers/picker-dom.tsx";

globalThis.sessionStorage ??= window.sessionStorage;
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
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { enterBigPicture, resetBigPictureToHome, pushBigPicture, useBigPictureRoute } =
  await import("../src/lib/big-picture.tsx");
const { BpPerson } = await import("../src/views/big-picture/bp-person.tsx");
const { BpGrownUpPage } = await import("../src/views/big-picture/bp-grown-up-page.tsx");

/** The person page, and the settings as bp-shell.tsx draws them. */
function Pages() {
  const route = useBigPictureRoute();
  if (route.kind === "person") return <BpPerson personId={1} onSelect={() => {}} />;
  if (route.kind !== "settings") return <p>{route.kind}</p>;
  return (
    <BpGrownUpPage>
      <p>All settings</p>
    </BpGrownUpPage>
  );
}
const shown = () => document.getElementById("root")!.textContent ?? "";
const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const press = async (name: string) => {
  const button = [...document.querySelectorAll("button")].find((one) => one.textContent === name);
  assert.ok(button, `${name} is not there: ${shown()}`);
  await act(async () => button.click());
};
const type = async (pin: string) => {
  for (const digit of pin) await press(digit);
  await pause(80);
};

async function tv(
  open: "adult" | "kid",
  parentPinHash: string | null = null,
  more: () => void = () => {},
) {
  localStorage.clear();
  const base = { avatar: null, passwordHash: null, createdAt: 1, color: "#111" };
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: open,
      profiles: [
        { ...base, id: "adult", name: "Ann", isPrimary: true },
        {
          ...base,
          id: "kid",
          name: "Kid",
          isPrimary: false,
          kid: { age: 7, curfewMinutes: null, parentPinHash },
        },
      ],
    }),
  );
  more();
  enterBigPicture();
  resetBigPictureToHome();
  pushBigPicture({ kind: "person", personId: 1 });
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <Pages />
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
  await pause(50);
  // Without a TMDB key the page of a person has this button, also for a child.
  await press("Open Setup");
  return () => act(async () => root.unmount());
}

test("a child who comes to the settings from another page needs the parent PIN", async () => {
  const close = await tv("kid", await hashProfilePassword("2468"));
  try {
    assert.match(shown(), /Parent PIN/);
    assert.doesNotMatch(shown(), /All settings/);
    await type("1111");
    assert.doesNotMatch(shown(), /All settings/);
    await pause(450);
    await type("2468");
    assert.match(shown(), /All settings/);
    // The next time it is asked again.
    await act(async () => void resetBigPictureToHome());
    await act(async () => pushBigPicture({ kind: "settings" }));
    assert.doesNotMatch(shown(), /All settings/);
  } finally {
    await close();
  }
});

test("without a parent PIN the settings stay shut for a child", async () => {
  const close = await tv("kid");
  try {
    assert.match(shown(), /This page is locked/);
    assert.match(shown(), /Ask a grown-up to switch profiles/);
    assert.doesNotMatch(shown(), /All settings/);
  } finally {
    await close();
  }
});

test("a profile that only Nuvio calls a child's stays shut as well", async () => {
  const close = await tv("adult", null, () => {
    localStorage.setItem("harbor.account-provider", "nuvio");
    localStorage.setItem(
      "harbor.nuvio.state.v1",
      JSON.stringify({
        activeProfileIndex: 2,
        profiles: [{ profile_index: 2, name: "Kid", is_kids: true }],
      }),
    );
  });
  try {
    assert.match(shown(), /This page is locked/);
  } finally {
    await close();
  }
});

test("a grown-up goes straight in", async () => {
  const close = await tv("adult");
  try {
    assert.match(shown(), /All settings/);
  } finally {
    await close();
  }
});

test("the TV's settings page is behind it, whatever button leads there", () => {
  const shell = readFileSync(
    new URL("../src/views/big-picture/bp-shell.tsx", import.meta.url),
    "utf8",
  );
  assert.equal(shell.match(/<BpSettings\b/g)?.length, 1);
  assert.match(
    shell,
    /<BpGrownUpPage>\s*<BpLocked tab="settings">\s*<BpSettings open=\{route\.open\} \/>/,
  );
});
