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
const { About } = await import("../src/views/addons/browse/about.tsx");

const list = { url: "https://list.test/m.json", name: "A list" };
const show = async (mine: Record<string, unknown>, work: () => Promise<void>, lists = true) => {
  twoPeople("Pier");
  const own = {
    key: "stream|one",
    name: "One",
    family: "script",
    covers: ["video"],
    langs: ["en"],
    about: "What it is for.",
    version: "1.0.0",
    on: true,
    locked: false,
    list,
    hosts: [],
    remove: async () => {},
    ...mine,
  };
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <About
            thing={{ key: "stream|one", mine: own } as never}
            hasList={() => lists}
            onList={() => {}}
          />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  try {
    await work();
  } finally {
    await close();
  }
};
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)];
const words = (what: string) => all(what).map((one) => one.textContent!.trim());
const press = (word: string) =>
  act(async () => {
    const one = all(".ab-panel button, [role=menu] button, [role=menuitem]").find(
      (button) => button.textContent!.trim() === word,
    );
    assert.ok(one, `no button ${word}`);
    one.click();
  });
const main = () => document.querySelector<HTMLElement>(".ab-top-acts > button")!;

test("one that is on says so, and its switch and settings stand under Settings", async () => {
  const turned: boolean[] = [];
  let opened = 0;
  await show({ setOn: (on: boolean) => turned.push(on), settings: () => opened++ }, async () => {
    assert.equal(main().querySelector(".ab-get-word")!.textContent, "Installed");
    assert.equal(main().getAttribute("aria-disabled"), "true");
    const toggle = document.querySelector<HTMLElement>('.ab-panel [role="switch"]')!;
    assert.equal(toggle.getAttribute("aria-checked"), "true");
    await act(async () => toggle.click());
    assert.deepEqual(turned, [false]);
    await press("Settings");
    assert.equal(opened, 1);
  });
});

test("one that is off has turning it on as its main button", async () => {
  const turned: boolean[] = [];
  await show({ on: false, setOn: (on: boolean) => turned.push(on) }, async () => {
    assert.equal(main().textContent, "Turn on");
    assert.match(document.querySelector(".ab-top-by")!.textContent!, /Turned off/);
    await press("Turn on");
    assert.deepEqual(turned, [true]);
  });
});

test("one that waits for a key leads to its settings first", async () => {
  let opened = 0;
  await show({ note: "It needs a key.", setOn: () => {}, settings: () => opened++ }, async () => {
    assert.equal(main().textContent, "Set up");
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /needs a key/);
    await press("Set up");
    assert.equal(opened, 1);
  });
});

test("one that can't be turned on doesn't offer it as the main button", () =>
  show({ on: false, locked: true, note: "Why.", setOn: () => {} }, async () => {
    assert.ok(main().classList.contains("ab-get-big"));
    assert.equal(document.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled, true);
  }));

test("removing asks once more, and says so when it fails", async () => {
  let tries = 0;
  const remove = async () => {
    tries++;
    throw new Error("It is still in use.");
  };
  await show({ remove }, async () => {
    await press("Remove");
    assert.equal(tries, 0);
    await press("Press again to remove");
    await wait();
    assert.equal(tries, 1);
    assert.ok(document.querySelector('[role="alert"]')!.textContent!.length > 0);
  });
});

test("only what is known is shown as a fact", () =>
  show({ version: undefined, langs: [], newVersion: undefined }, async () => {
    assert.deepEqual(words(".ab-facts dt"), ["For", "Made for"]);
    assert.doesNotMatch(document.body.textContent!, /undefined|NaN|Invalid/);
  }));

test("a service has its own wide picture and logo, asked for at the owner's address", () =>
  show({ name: "Twitch", icon: "https://list.test/t.png" }, async () => {
    const wide = document.querySelector<HTMLImageElement>(".ab-wide > img")!;
    assert.match(wide.src, /^https:\/\/play-lh\.googleusercontent\.com\//);
    assert.ok(document.querySelector(".ab-top .ab-icon img"));
    assert.match(document.body.textContent!, /Twitch has nothing to do with this add-on/);
    // It doesn't come: the logo takes its place, and is not there twice.
    await act(async () => void wide.dispatchEvent(new window.Event("error")));
    assert.equal(document.querySelector(".ab-wide > img"), null);
    assert.ok(document.querySelector(".ab-wide .ab-icon img"));
    assert.equal(document.querySelector(".ab-top .ab-icon"), null);
    // Nor does any logo: Pier's own mark.
    for (let tries = 0; tries < 2; tries++) {
      const logo = document.querySelector<HTMLImageElement>(".ab-wide .ab-icon img");
      if (logo) await act(async () => void logo.dispatchEvent(new window.Event("error")));
    }
    assert.ok(document.querySelector(".ab-wide .ab-icon svg"));
  }));

test("one without a picture of its own shows its mark, and borrows nobody's", () =>
  show({ name: "Some source" }, async () => {
    assert.equal(document.querySelector(".ab-wide"), null);
    assert.ok(document.querySelector(".ab-top .ab-icon svg"));
    assert.doesNotMatch(document.body.textContent!, /nothing to do with/);
  }));

test("a list that is gone is named without a way to it", () =>
  show(
    {},
    async () => {
      assert.match(document.body.textContent!, /A list/);
      assert.equal(document.querySelector(".ab-rows .ab-link"), null);
    },
    false,
  ));
