import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
});
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { testResult } = await import("../src/lib/addons-store/tester/store.ts");
const { addonKey } = await import("../src/views/addons/addons-utils.ts");
const { BpAddonManager } = await import("../src/views/big-picture/addons/bp-addon-manager.tsx");

const URL_ = "https://films.example/manifest.json";
const manifest = {
  ...{ id: "films", name: "Films", version: "1.0.0", description: "Films." },
  ...{ resources: ["stream"], types: ["movie"], idPrefixes: ["tt"], catalogs: [] },
};
let hang: ((answer: Response) => void)[] | null = null;
const found = () =>
  Response.json({ streams: [{ name: "x 1080p", title: "x", infoHash: "a".repeat(40) }] });
const answer = async (input: RequestInfo | URL) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.host !== "films.example") return Response.json({}, { status: 404 });
  if (url.pathname === "/manifest.json") return Response.json(manifest);
  if (hang) return new Promise<Response>((done) => hang!.push(done));
  return found();
};
const dialog = () => document.querySelector("[data-bp-dialog]");
const words = () => dialog()?.querySelector('[role="status"]')?.textContent ?? "";
const button = (word: string) =>
  [...(dialog()?.querySelectorAll("button") ?? [])].find((one) => one.textContent!.trim() === word);
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 150 && !ready(); i++) await act(() => wait(10));
  assert.ok(ready(), document.body.textContent!);
};

test("an add-on is tested from its options in TV mode, and the desktop page has the same result", async () => {
  twoPeople("Pier");
  globalThis.fetch = window.fetch = answer as typeof fetch;
  await installFromUrl(URL_);
  const root = document.createElement("div");
  root.setAttribute("data-bp-root", "");
  document.body.append(root);
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <BpAddonManager />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  try {
    const row = () =>
      [...document.querySelectorAll<HTMLElement>("[data-bp-focusable]")].find((one) =>
        /\. Films/.test(one.textContent!),
      );
    await until(() => !!row());
    await act(async () => row()!.click());
    assert.ok(button("Test"), dialog()?.textContent ?? "no dialog");
    hang = [];
    await act(async () => button("Test")!.click());
    assert.match(words(), /Testing/);
    await act(async () => button("Stop the test")!.click());
    await until(() => !!button("Test"));
    // A question under way is shared, so it has to get its answer first.
    for (const done of hang) done(found());
    hang = null;
    await act(() => wait(20));
    await act(async () => button("Test")!.click());
    await until(() => /Good · 8 of 8 films/.test(words()));
    const installed = { manifest, transportUrl: URL_ } as never;
    assert.equal(testResult(`stremio|${addonKey(installed)}`)?.verdict, "good");
    await act(async () => button("Turn off")!.click());
    assert.equal(button("Test")!.getAttribute("aria-disabled"), "true");
  } finally {
    await close();
    root.remove();
  }
});
