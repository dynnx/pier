// "Switch profile" on a title's shut page (BUG 581) is no way out of a child's profile (BUG 594).
import assert from "node:assert/strict";
import test from "node:test";
import { act, click, fill, now, start } from "./helpers/profile-editor.tsx";

window.Element.prototype.scrollTo = () => {};
globalThis.fetch = window.fetch = async () => Response.json({ error: "not here" }, { status: 404 });
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { KidsDetailView } = await import("../src/views/kids-detail.tsx");

const film = { id: "tt0000001", type: "movie" as const, name: "A film" };
const says = (text: string) => document.body.textContent!.includes(text);

async function shutPage(pin: string | null) {
  const close = await start(
    [
      { id: "alex", name: "Alex" },
      { id: "kim", name: "Kim", passwordHash: pin && (await hashProfilePassword(pin)) },
      { id: "robin", name: "Robin", kid: { age: 7, curfewMinutes: null, parentPinHash: null } },
    ],
    "robin",
    {},
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <KidsDetailView meta={film} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await act(async () => now.closePicker());
  await act(() => new Promise((done) => setTimeout(done, 60)));
  assert.ok(says("Pier doesn't know this title's age rating. Ask a grown-up to switch profiles."));
  await click("Switch profile");
  await click("Switch to Alex");
  return close;
}

test("a grown-up without a PIN is only reached with another grown-up's", async () => {
  const close = await shutPage("1357");
  try {
    assert.equal(now.activeProfile?.name, "Robin");
    assert.ok(says("Only a grown-up can do this. Enter Kim's PIN."));
    const fields = document.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]');
    await fill([...fields].at(-1)!, "1357");
    assert.equal(now.activeProfile?.name, "Alex");
  } finally {
    await close();
  }
});

test("where no grown-up has a PIN nobody is locked in", async () => {
  const close = await shutPage(null);
  try {
    assert.equal(now.activeProfile?.name, "Alex");
  } finally {
    await close();
  }
});
