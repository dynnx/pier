import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

Object.assign(globalThis, {
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
});
const { followPierAccount } = await import("../src/lib/subling/account.ts");
const { ownSubling } = await import("../src/lib/subling/owner.ts");
const { signedIn } = await import("../src/lib/cloud/session.ts");
const { loadSecrets } = await import("../src/lib/secret-store.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { BpGitHub } = await import("../src/views/big-picture/phone/bp-github.tsx");

test("the TV says whose words go with the account, and has nothing to press", async () => {
  twoPeople("Pier");
  await loadSecrets();
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <BpGitHub />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  const row = () => document.querySelector<HTMLElement>('[data-bp-restore-key="github:subling"]');
  try {
    await act(async () => {
      signedIn({ login: "kim", name: null, picture: null } as never, "made-up");
      ownSubling();
      followPierAccount(false);
    });
    await wait();
    assert.ok(row(), "their own words have the row they always had");
    assert.doesNotMatch(row()!.textContent!, /goes with/);
    assert.ok(row()!.getAttribute("aria-disabled") !== "true");

    await open("Sam");
    await wait();
    assert.equal(
      row()?.textContent,
      "Subling words" +
        "This account goes with Alex's words. Sign in for yours in Subling's settings.",
    );
    assert.equal(row()!.getAttribute("aria-disabled"), "true");
  } finally {
    await close();
  }
});
