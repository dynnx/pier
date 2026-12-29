import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, mount, open, twoPeople } from "./helpers/two-people.tsx";

const { enterBigPicture, pushBigPicture, resetBigPictureToHome, useBigPictureRoute } =
  await import("../src/lib/big-picture.tsx");
const { setBpTvShell } = await import("../src/views/big-picture/bp-logic.ts");
const { BpNoSourcesDialog } = await import("../src/views/big-picture/bp-stream-dialogs.tsx");
const { BpGrownUpPage } = await import("../src/views/big-picture/bp-grown-up-page.tsx");
const { useBpOnboardingGate } = await import("../src/views/big-picture/bp-onboarding.tsx");
const { OnboardingProvider } = await import("../src/lib/onboarding.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");

const { NoSourcesConfiguredModal } = await import("../src/views/play-picker/no-sources-modal.tsx");
const { PickerEmptyLadder } = await import("../src/views/play-picker/picker-empty-ladder.tsx");

const { childMustLeave } = await import("../src/lib/kid-pages.ts");
const { DebridStopModal } = await import("../src/components/debrid-stop-modal.tsx");
const { answerDebridStop, askDebridStop } = await import("../src/lib/debrid/stop-prompt.ts");
const { DEBRID_REASONS, debridStopText } = await import("../src/lib/debrid/stopped.ts");
const { playError, translatePickerError } =
  await import("../src/views/play-picker/picker-utils.ts");

const shown = () => document.getElementById("root")!.textContent ?? "";
const buttons = () => [...document.querySelectorAll("button")].map((one) => one.textContent);
const addons = async () => {
  const all = [...document.querySelectorAll("button")];
  const button = all.find((one) => one.textContent === "Get add-ons");
  assert.ok(button, shown());
  await act(async () => button.click());
};

/** The window for a film without sources, and the add-ons as bp-shell.tsx draws them. */
function Pages() {
  if (useBigPictureRoute().kind !== "more-addons")
    return <BpNoSourcesDialog title="Harbor Lights" onClose={() => {}} />;
  return (
    <BpGrownUpPage>
      <p>Add by link</p>
    </BpGrownUpPage>
  );
}

for (const kept of ["Pier", "Nuvio"] as const)
  test(`"Get add-ons" opens the add-ons for a grown-up only (${kept})`, async () => {
    twoPeople(kept);
    setBpTvShell(true);
    enterBigPicture();
    resetBigPictureToHome();
    const close = await mount(
      <AuthProvider>
        <TogetherProvider>
          <ViewProvider>
            <Pages />
          </ViewProvider>
        </TogetherProvider>
      </AuthProvider>,
    );
    try {
      await addons();
      assert.match(shown(), /Add by link/);
      await act(async () => resetBigPictureToHome());
      await open("Sam");
      assert.match(shown(), /Ask a grown-up to add a source\./);
      assert.deepEqual(buttons(), ["Back"]);
      await act(async () => pushBigPicture({ kind: "more-addons" }));
      assert.match(shown(), /This page is locked/);
      assert.doesNotMatch(shown(), /Add by link/);
    } finally {
      await close();
      setBpTvShell(false);
    }
  });

test("on a computer a child is only told to ask a grown-up when there are no sources", async () => {
  twoPeople("Pier");
  const never = () => {};
  const film = { id: "tt1", type: "movie", name: "Harbor Lights" } as never;
  const list = {
    ...{ meta: film, result: null, addonsSettled: true, pipelineDone: true, streamIds: ["tt1"] },
    ...{ debridCount: 0, addonCount: 1, allCount: 0, rawCount: 0 },
    ...{ strictMode: false, forceShowAll: false, onOpenLibrarySettings: never },
    ...{ onOpenStreamingSettings: never, onShowAll: never, onSearchWider: never },
  };
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <NoSourcesConfiguredModal meta={film} />
          <PickerEmptyLadder {...list} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  try {
    assert.deepEqual(buttons(), ["Browse addons", "Open settings", "Back", "Set up a debrid"]);
    await open("Sam");
    assert.deepEqual(buttons(), ["Back"]);
    assert.equal(shown().split("Ask a grown-up to add a source.").length, 3);
    assert.doesNotMatch(shown(), /debrid|addon/i);
  } finally {
    await close();
  }
});

test("the TV's add-ons page is behind it, whatever button leads there", () => {
  const shell = readFileSync(
    new URL("../src/views/big-picture/bp-shell.tsx", import.meta.url),
    "utf8",
  );
  assert.equal(shell.match(/<BpAddonManager\b/g)?.length, 1);
  assert.match(shell, /<BpGrownUpPage>\s*<BpAddonManager \/>/);
});

test("a first setup that was never finished waits for a grown-up", async () => {
  twoPeople("Pier");
  let setup = false;
  function Gate() {
    setup = useBpOnboardingGate(true).open;
    return null;
  }
  const close = await mount(
    <OnboardingProvider>
      <Gate />
    </OnboardingProvider>,
  );
  try {
    assert.ok(setup);
    await open("Sam");
    assert.equal(setup, false);
    await open("Alex");
    assert.ok(setup);
  } finally {
    await close();
  }
});

test("no button in a child's list of sources leads to Settings (BUG 664)", () => {
  const picker = readFileSync(new URL("../src/views/play-picker.tsx", import.meta.url), "utf8");
  // The only way there from a saved filter: its notice, which is about a grown-up's filter.
  assert.equal(picker.split('openSettings("streamFilters")').length, 2);
  assert.match(picker, /\{activeStreamFilter &&[^{}]*\(\s*<ActiveFilterHint/);
  assert.match(picker, /activeStreamFilter = useMemo\(\(\) => \{\s*if \(kidProfile\) return null;/);
  assert.match(picker, /torrentsDisabled\(\) && !kidProfile &&/);
  // The pages with "Browse add-ons" and "Connect now" are not a child's: the app leads back to Kids.
  const pages = ["addons", "settings", "streaming", "discover"];
  assert.deepEqual(
    pages.filter((page) => !childMustLeave(page, null)),
    [],
  );
  const own = ["kids", "meta", "picker", "grid", "folder-hub", "collection"];
  assert.deepEqual(
    own.filter((page) => childMustLeave(page, null)),
    [],
  );
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /if \(kid && childMustLeave\(topKind, player\)\) setView\("kids"\);/);
});

for (const tv of [false, true])
  test(`a child isn't sent to Settings for a torrent that can't be played (${tv ? "TV" : "computer"}, BUG 664)`, async () => {
    twoPeople("Pier");
    if (tv) {
      setBpTvShell(true);
      enterBigPicture();
    }
    const close = await mount(<DebridStopModal />);
    const page = () => document.body.textContent ?? "";
    const stop = { kind: "no-account" } as never;
    try {
      await act(async () => void askDebridStop({ stop, inVideo: false, canDirect: false }));
      assert.match(page(), /in Settings/);
      await open("Sam");
      assert.match(page(), /This can't be played right now\. Ask a grown-up\./);
      assert.doesNotMatch(page(), /in Settings/);
    } finally {
      await act(async () => answerDebridStop("close"));
      await close();
      setBpTvShell(false);
    }
  });

test("the sources page says the same to a child, and a grown-up keeps the way to repair it", () => {
  const same = (text: string) => text;
  for (const code of [
    "direct-torrent-disabled",
    "no-debrid-configured",
    "remote-server-unreachable",
    "remote-server-unreachable-strict",
    "unauthorized",
    "not-premium",
    "traffic-limit",
    "addon-not-configured",
  ]) {
    assert.doesNotMatch(translatePickerError(same, playError(code)), /grown-up/, code);
    assert.equal(
      translatePickerError(same, playError(code), true),
      "This can't be played right now. Ask a grown-up.",
    );
  }
  for (const page of ["play-picker.tsx", "big-picture/bp-streams.tsx"])
    assert.match(
      readFileSync(new URL(`../src/views/${page}`, import.meta.url), "utf8"),
      /translatePickerError\(t, [\w.]+, (!!kidProfile|child), \w+\)/,
    );
});

test("a child isn't sent to the debrid sign-in or its key either", () => {
  const same = (text: string) => text;
  for (const reason of Object.values(DEBRID_REASONS)) {
    const say = (child: boolean) =>
      debridStopText(
        { kind: "account", slug: "rd", reason },
        { inVideo: false, canDirect: false, child },
        same,
      );
    assert.equal(say(false).title, "Check your debrid sign-in");
    assert.ok(say(false).text.includes(reason));
    assert.deepEqual(say(true), {
      title: "This can't be played right now. Ask a grown-up.",
      text: "",
    });
  }
});
