// The TV's rooms that are a grown-up's: no menu shows them on a child's profile, and a button
// elsewhere that leads to one opens the locked page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ReactNode } from "react";
import "./helpers/picker-dom.tsx";

// The Android app on a television. Its own side answers nothing here.
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async () => null,
    transformCallback: () => 0,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  },
  __TAURI_OS_PLUGIN_INTERNALS__: { platform: "android" },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
});
const agent = { value: "Mozilla/5.0 (Linux; Android 14; Google TV)", configurable: true };
for (const place of [globalThis, window])
  Object.defineProperty(place.navigator, "userAgent", agent);

const { mount, open, twoPeople } = await import("./helpers/two-people.tsx");
const { enterBigPicture } = await import("../src/lib/big-picture.tsx");
const { isAndroidTv } = await import("../src/lib/platform.ts");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { ParentalProvider } = await import("../src/lib/parental.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { useBpStudioMenu } = await import("../src/views/big-picture/bp-studio-nav.tsx");
const { useBpTabGate } = await import("../src/views/big-picture/bp-top-bar.tsx");
const { BpMore } = await import("../src/views/big-picture/more/bp-more.tsx");

const NOT_FOR_A_CHILD = {
  "more-account": "Account",
  "more-audiobooks": "Audiobooks",
  "more-books": "Books",
  "more-downloads": "Downloads",
  "more-extensions": "Extensions",
  "more-phone": "Phone remote",
  "more-sites": "Video sites",
  "more-together": "Watch together",
};
type Kind = keyof typeof NOT_FOR_A_CHILD;
const kinds = Object.keys(NOT_FOR_A_CHILD) as Kind[];
const shown = () => document.getElementById("root")!.textContent ?? "";
const around = (page: ReactNode) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ParentalProvider>
          <ViewProvider>{page}</ViewProvider>
        </ParentalProvider>
      </TogetherProvider>
    </AuthProvider>,
  );

for (const kept of ["Pier", "Nuvio"] as const) {
  test(`the TV's menus have the grown-up's rooms on their profile only (${kept})`, async () => {
    twoPeople(kept);
    enterBigPicture();
    assert.ok(isAndroidTv());
    let menu: string[] = [];
    function Menu() {
      menu = useBpStudioMenu(useBpTabGate()).kinds;
      return null;
    }
    const close = await around(
      <>
        <Menu />
        <BpMore />
      </>,
    );
    const inMenu = () => kinds.filter((kind) => menu.includes(kind));
    const inMore = () => kinds.filter((kind) => shown().includes(NOT_FOR_A_CHILD[kind]));
    try {
      assert.deepEqual(inMenu(), kinds);
      assert.deepEqual(inMore(), kinds);
      await open("Sam");
      assert.deepEqual(inMenu(), []);
      assert.deepEqual(inMore(), []);
      assert.ok(menu.includes("more-kids"), "a child keeps their own");
    } finally {
      await close();
    }
  });
}

test("each of them is locked for a child, whatever button leads there", async () => {
  const { BpGrownUpRoom } = await import("../src/views/big-picture/bp-grown-up-room.tsx");
  const { isGrownUpRoom } = await import("../src/views/big-picture/bp-grown-up-rooms.ts");
  for (const kind of kinds) {
    twoPeople("Pier");
    assert.ok(isGrownUpRoom(kind));
    const first = await around(null);
    await open("Sam");
    await first();
    const close = await around(<BpGrownUpRoom kind={kind} />);
    try {
      assert.match(shown(), /This page is locked/, kind);
    } finally {
      await close();
    }
  }
});

test("Big Picture draws those rooms nowhere else", () => {
  const shell = readFileSync(
    new URL("../src/views/big-picture/bp-shell.tsx", import.meta.url),
    "utf8",
  );
  assert.match(shell, /isGrownUpRoom\(route\.kind\) && <BpGrownUpRoom kind=\{route\.kind\} \/>/);
  for (const kind of kinds) assert.ok(!shell.includes(`route.kind === "${kind}" &&`), kind);
  // Neither is Manga in a child's menu, and the phone remote can ask for it.
  assert.match(shell, /<BpGrownUpPage>\s*<BpLocked tab="manga">/);
});
