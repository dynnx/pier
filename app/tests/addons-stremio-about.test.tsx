import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
});
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { StremioAboutView } = await import("../src/views/addons/studio/stremio-about.tsx");

type One = Parameters<typeof StremioAboutView>[0];
const show = async (more: Partial<One>, work: (did: string[]) => Promise<void>) => {
  twoPeople("Pier");
  const did: string[] = [];
  const does = (what: string) => () => void did.push(what);
  const one: One = {
    name: "Harbour",
    kind: "Community · Torrents",
    facts: [
      ["Stars", null],
      ["Version", "1.0.0"],
    ],
    warnings: [],
    stats: [["ID", "id.harbour"]],
    installed: false,
    busy: null,
    configurable: false,
    plain: true,
    failed: false,
    install: does("install"),
    remove: does("remove"),
    configure: does("configure"),
    copy: (kind) => void did.push(kind),
    rate: does("rate"),
    onSite: does("site"),
    address: { shown: false, text: "https://x.test/…/manifest.json", toggle: does("reveal") },
    alike: [],
    installedIds: new Set(),
    onOpen: () => {},
    onInstallAddon: async () => {},
    ...more,
  };
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <StremioAboutView {...one} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  try {
    await work(did);
  } finally {
    await close();
  }
};
const buttons = () => [...document.querySelectorAll<HTMLElement>(".ab-panel button")];
const press = (word: string) =>
  act(async () => {
    const one = buttons().find((button) => button.textContent!.trim() === word);
    assert.ok(one, `no button ${word}`);
    one.click();
  });
const main = () => document.querySelector<HTMLElement>(".ab-top-acts > button")!.textContent!;

test("every way to its address and its site stays in sight", () =>
  show({ configurable: true }, async (did) => {
    for (const word of [
      "Copy URL",
      "stremio:// link",
      "On Stremio-Addons",
      "Rate",
      "Set up on its own page",
      "Reveal",
    ])
      await press(word);
    assert.deepEqual(did, ["https", "stremio", "site", "rate", "configure", "reveal"]);
  }));

test("one that has to be set up first leads there, any other installs", async () => {
  await show({ configurable: true, plain: false }, async (did) => {
    await press("Set up");
    assert.deepEqual(did, ["configure"]);
  });
  await show({}, async (did) => {
    await press("Install");
    assert.deepEqual(did, ["install"]);
  });
});

test("one that is off is turned on by its main button and by the switch", async () => {
  const turned: boolean[] = [];
  const off = { target: { key: "stremio|x", name: "Harbour", covers: [] }, on: false };
  await show({ installed: true, test: off, setOn: (on) => turned.push(on) }, async () => {
    assert.equal(main(), "Turn on");
    await press("Turn on");
    const toggle = document.querySelector<HTMLElement>('.ab-panel [role="switch"]')!;
    assert.equal(toggle.getAttribute("aria-checked"), "false");
    await act(async () => toggle.click());
    assert.deepEqual(turned, [true, true]);
  });
});

test("what the site doesn't tell is left out, and removing takes two presses", () =>
  show({ installed: true }, async (did) => {
    assert.match(main(), /Installed/);
    assert.deepEqual(
      [...document.querySelectorAll(".ab-facts dt")].map((one) => one.textContent),
      ["Version"],
    );
    await press("Remove");
    assert.deepEqual(did, []);
    await press("Press again to remove");
    assert.deepEqual(did, ["remove"]);
  }));
