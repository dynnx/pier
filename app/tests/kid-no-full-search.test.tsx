import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople } from "./helpers/two-people.tsx";

const { SearchProvider, useSearchActions, useSearchOpen } =
  await import("../src/lib/search-context.tsx");
const { SearchHotkey } = await import("../src/components/search/search-hotkey.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ParentalProvider } = await import("../src/lib/parental.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");

document.hasFocus = () => true;
let shown = false;
let actions: ReturnType<typeof useSearchActions>;
function Look() {
  shown = useSearchOpen();
  actions = useSearchActions();
  return null;
}

const press = (key: string) =>
  act(async () => {
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key, cancelable: true }));
  });
const WAYS: [string, () => Promise<unknown>][] = [
  ["the search key", () => press("/")],
  ["the key of the search window", () => press("F9")],
  [
    "a phone's remote",
    () => act(async () => window.dispatchEvent(new Event("harbor:open-search"))),
  ],
  ["a button", () => act(async () => actions.setOpen(true))],
];

for (const kept of ["Pier", "Nuvio"] as const) {
  test(`the full search stays shut on a child's profile (${kept})`, async () => {
    twoPeople(kept, { hotkeys: { globalSearchFocus: "/", globalSearchOverlay: "F9" } });
    const close = await mount(
      <ParentalProvider>
        <AuthProvider>
          <TogetherProvider>
            <ViewProvider>
              <SearchProvider>
                <Look />
                <SearchHotkey />
              </SearchProvider>
            </ViewProvider>
          </TogetherProvider>
        </AuthProvider>
      </ParentalProvider>,
    );
    try {
      for (const [name, way] of WAYS) {
        await way();
        assert.ok(shown, `${name} opens it for a grown-up`);
        await act(async () => actions.setOpen(false));
      }
      await act(async () => actions.setOpen(true));
      await open("Sam");
      assert.equal(shown, false, "it closes with the switch");
      for (const [name, way] of WAYS) {
        await way();
        assert.equal(shown, false, `${name} does not open it for a child`);
      }
      await open("Alex");
      assert.equal(shown, false, "nothing asked for by the child opens later");
    } finally {
      await close();
    }
  });
}
