// A child who can't play something is told to ask, without the reason and with no way around debrid
// (BUG 747).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, chosen, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

// The kids' loading page draws with it; there is no canvas here.
const canvas = new Proxy({}, { get: () => () => ({ data: [] }), set: () => true });
window.HTMLCanvasElement.prototype.getContext = () => canvas as never;

const { enterBigPicture, exitBigPicture } = await import("../src/lib/big-picture.tsx");
const { DebridStopModal } = await import("../src/components/debrid-stop-modal.tsx");
const { answerDebridStop, askDebridStop, debridStopButtons } =
  await import("../src/lib/debrid/stop-prompt.ts");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AutoExhaustedModal } = await import("../src/views/play-picker/auto-exhausted-modal.tsx");
const { BpAddonsUnreadDialog, BpAutoExhaustedDialog } =
  await import("../src/views/big-picture/bp-stream-dialogs.tsx");
const { AddonsUnreadModal } = await import("../src/views/play-picker/no-sources-modal.tsx");
const { SourceErrorCard } = await import("../src/views/player/source-error-card.tsx");
const { BpSourceError } = await import("../src/views/big-picture/player/bp-source-error.tsx");
const { LocalFileError } = await import("../src/views/player/local-file-error.tsx");
const { playError, translatePickerError, translatePipelineErrorTransport } =
  await import("../src/views/play-picker/picker-utils.ts");
const { torrentDownloadOffered } = await import("../src/views/play-picker/download-via.tsx");
const { AutoPlayTransition } = await import("../src/views/play-picker/auto-play-transition.tsx");
const { directTorrentAgreed, mayGoDirect } = await import("../src/lib/torrent/stremio-stream.ts");
const { prepareTorrentDownload } = await import("../src/lib/download/tv-torrent.ts");
const gate = await import("../src/lib/torrent/direct-gate.ts");
const { profileKey, serializeSettings, SHARED_KEY } =
  await import("../src/lib/settings/profile-store.ts");
const { DEFAULT } = await import("../src/lib/settings/defaults.ts");

const ASK = "This can't be played right now. Ask a grown-up.";
const FILM = { id: "tt901", type: "movie", name: "Paper Boats" } as never;
const HASH = "ab".repeat(20);
/** What older versions of Pier keep. A child could have given either (BUG 770). */
const OLDER_YES = { p2pAutoConsent: true, streamMode: "p2p" } as const;
const page = () => document.body.textContent ?? "";
const buttons = () => [...document.querySelectorAll("button")].map((one) => one.textContent);
const none = () => {};

const stops = [
  { kind: "offline", slug: "rd" },
  { kind: "no-internet", slug: "rd" },
  { kind: "missing", slug: "rd" },
  { kind: "no-account" },
  {
    kind: "account",
    slug: "rd",
    reason: "The key was rejected. Check that it was copied in full.",
  },
  { kind: "refused", slug: "rd", reason: "It sent an answer Pier couldn't read." },
] as const;

for (const tv of [false, true])
  test(`whatever debrid says, a child gets the one sentence (${tv ? "TV" : "computer"})`, async () => {
    twoPeople("Pier", { rdKey: "key" });
    if (tv) enterBigPicture();
    const close = await mount(<DebridStopModal />);
    try {
      await open("Sam");
      for (const stop of stops)
        for (const inVideo of [false, true]) {
          await act(async () => void askDebridStop({ stop, inVideo, canDirect: true } as never));
          assert.equal(document.querySelector("h2")?.textContent, ASK, stop.kind);
          const again = stop.kind === "missing" || stop.kind === "no-account" ? [] : ["Try again"];
          assert.deepEqual(buttons(), [...again, "Back"], stop.kind);
          assert.doesNotMatch(page(), /debrid|key|account|internet|IP address|Report/i, stop.kind);
        }
      await open("Alex");
      assert.ok(buttons().includes("Play without debrid"));
      assert.ok(!page().includes(ASK));
    } finally {
      await act(async () => answerDebridStop("close"));
      await close();
      exitBigPicture();
    }
  });

test("when debrid is back a child can play on, and still never without it", () => {
  for (const inVideo of [false, true]) {
    const request = { stop: { kind: "offline" }, inVideo, canDirect: true } as never;
    assert.deepEqual(
      debridStopButtons({ request, back: true }, true).map((one) => one.label),
      [inVideo ? "Resume" : "Play", "Back"],
    );
  }
});

test("when no source starts by itself, a child is told to ask and can go back", async () => {
  twoPeople("Pier");
  let went = 0;
  const pages = [
    <AutoExhaustedModal meta={FILM} triedCount={3} onBrowseManually={none} />,
    <BpAutoExhaustedDialog
      title="Paper Boats"
      triedCount={3}
      onBrowse={none}
      onBack={() => went++}
    />,
  ];
  for (const one of pages) {
    const close = await mount(
      <AuthProvider>
        <TogetherProvider>
          <ViewProvider>{one}</ViewProvider>
        </TogetherProvider>
      </AuthProvider>,
    );
    try {
      await open("Alex");
      assert.match(page(), /debrid key/);
      assert.ok(buttons().length > 1);
      await open("Sam");
      assert.equal(document.querySelector("h2")?.textContent, ASK);
      assert.deepEqual(buttons(), ["Back"]);
      assert.doesNotMatch(page(), /debrid|addon|Report|Browse/i);
      if (one === pages[1]) {
        await act(async () => document.querySelector("button")!.click());
        assert.equal(went, 1);
      }
    } finally {
      await close();
    }
  }
});

test("add-ons that don't answer are nothing a child reads about (BUG 757)", async () => {
  twoPeople("Pier");
  for (const saving of [false, true])
    for (const One of [AddonsUnreadModal, BpAddonsUnreadDialog]) {
      const close = await mount(
        <AuthProvider>
          <TogetherProvider>
            <ViewProvider>
              <One saving={saving} onAgain={none} onClose={none} />
            </ViewProvider>
          </TogetherProvider>
        </AuthProvider>,
      );
      try {
        await open("Alex");
        assert.match(page(), /Couldn't load your add-ons.*Check your connection and try again\./);
        await open("Sam");
        const words = saving ? "This can't be downloaded right now. Ask a grown-up." : ASK;
        assert.equal(document.querySelector("h2")?.textContent, words);
        assert.deepEqual(buttons().filter(Boolean), ["Try again", "Back"]);
        assert.doesNotMatch(page(), /add-?on|connection/i);
      } finally {
        await close();
      }
    }
});

test("a source that fails in the player says no more than that to a child", async () => {
  twoPeople("Pier");
  const error = { status: 403, host: "films.example", exhausted: false } as never;
  const same = { error, reason: null, onlySource: true, onChoose: none, onRetry: none };
  for (const card of [
    <SourceErrorCard {...same} child />,
    <SourceErrorCard {...same} reason="The owner blocked it" child />,
    <BpSourceError {...same} child />,
  ]) {
    const close = await mount(card);
    try {
      assert.equal(document.querySelector("h2")?.textContent, ASK);
      assert.deepEqual([...buttons()].sort(), ["Back", "Try again"]);
      assert.doesNotMatch(page(), /403|films\.example|provider|owner/);
    } finally {
      await close();
    }
  }
  const player = readFileSync(new URL("../src/views/player.tsx", import.meta.url), "utf8");
  assert.match(player, /onlySource: onlySource \|\| isKid,\s*child: isKid,/);
  const close = await mount(
    <LocalFileError
      path="/Films/Paper.Boats.mkv"
      errorSourceKey={"Something broke" as never}
      errorDetail="demuxer failed"
      onBack={none}
      onRetry={none}
    />,
  );
  try {
    assert.match(page(), /demuxer failed/);
    await open("Sam");
    assert.equal(document.querySelector("h2")?.textContent, ASK);
    assert.deepEqual(buttons(), ["Back", "Try again"]);
    assert.doesNotMatch(page(), /demuxer|Paper|broke/);
  } finally {
    await close();
  }
});

test("no message on the sources page names a service or a fault to a child", () => {
  const same = (text: string) => text;
  const source = readFileSync(
    new URL("../src/views/play-picker/picker-utils.ts", import.meta.url),
    "utf8",
  );
  const from = source.indexOf("export function translatePickerError");
  const codes = [...source.slice(from).matchAll(/^ {4}case "([a-z-]+)":/gm)].map((one) => one[1]);
  assert.ok(codes.length > 20, String(codes.length));
  const plain: Record<string, RegExp> = {
    aborted: /Cancelled/,
    "engine-not-ready": /Connecting/,
    "youtube-download": /not downloaded/,
  };
  // This one counts episodes and names nothing.
  for (const code of new Set(codes.filter((one) => one !== "download-season-partial"))) {
    const said = translatePickerError(same, playError(code), true);
    assert.match(said, plain[code] ?? /^This can't be played right now\. Ask a grown-up\.$/, code);
  }
  assert.equal(translatePickerError(same, { kind: "pipeline", detail: "HTTP 500" }, true), ASK);
  assert.equal(translatePipelineErrorTransport(same, "HTTP 500", true), ASK);
});

test("nothing plays or saves a torrent without debrid for a child, whatever was picked before", async () => {
  for (const kept of ["Pier", "Nuvio"] as const) {
    twoPeople(kept, { rdKey: "key" });
    gate.__resetDirectYesForTest();
    // What a grown-up picked last under "Download with" is kept for this device.
    localStorage.setItem("pier.download.via", "p2p");
    const close = await mount(<p />);
    try {
      assert.equal(torrentDownloadOffered(), true, "a grown-up may");
      gate.agreeToDirect("tt901||", HASH);
      assert.equal(gate.directAllowedFor(HASH), true);
      await open("Sam");
      assert.equal(torrentDownloadOffered(), false, kept);
      assert.equal(gate.neverWithoutDebrid(), true);
      assert.equal(gate.directAllowedFor(HASH), false);
      await open("Alex");
      gate.agreeToDownload(HASH);
      await open("Sam");
      assert.equal(gate.directAllowedFor(HASH), true, "a grown-up's own download goes on");
      assert.equal(gate.directAllowedFor("cd".repeat(20)), false);
    } finally {
      await close();
    }
  }
});

test("without debrid a child's torrents wait for a grown-up's yes in the settings", async () => {
  for (const kept of ["Pier", "Nuvio"] as const)
    for (const agreed of [{}, OLDER_YES, { torrentYes: true }]) {
      twoPeople(kept, agreed);
      gate.__resetDirectYesForTest();
      const yes = "torrentYes" in agreed;
      const close = await mount(<p />);
      try {
        assert.equal(gate.neverWithoutDebrid(), false, "a grown-up is asked as before");
        assert.equal(gate.directAllowedFor(HASH), true);
        await open("Sam");
        assert.equal(gate.neverWithoutDebrid(), !yes, kept);
        assert.equal(gate.directAllowedFor(HASH), yes);
        // Without a debrid service the question would come next. Here it can't.
        assert.equal(mayGoDirect([]), yes);
        assert.equal(directTorrentAgreed(), yes);
        // What a grown-up is saving goes on, also after Pier was closed.
        const torrent = { infoHash: HASH, fileIdx: 0 } as never;
        if (!yes) assert.deepEqual(await prepareTorrentDownload(torrent, []), { problem: "wait" });
        gate.agreeToDownload(HASH);
        assert.equal(gate.directAllowedFor(HASH), true);
      } finally {
        await close();
      }
    }
});

test("a child can't say yes to torrents by choosing how sources are shown", () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  assert.match(read("views/play-picker.tsx"), /const modeSwitch = onlyKind !== "online" &&\s+!isDownload &&\s+!kidProfile &&/);
  const tv = read("views/big-picture/bp-stream-chips.tsx");
  assert.match(tv, /\(child\s*\? \[\]\s*: \[\s*\{ id: "addons"[^\]]*id: "p2p"/);
  assert.match(tv, /if \(!child\) s\.setStreamMode\("both"\)/);
});

test("while a source starts, a child isn't told what it waits for", async () => {
  twoPeople("Pier");
  const close = await mount(
    <AutoPlayTransition meta={FILM} resolving onCancel={none} waitingFor="Real-Debrid" />,
  );
  try {
    assert.match(page(), /Waiting for Real-Debrid/);
    await open("Sam");
    assert.match(page(), /Opening…/);
    assert.doesNotMatch(page(), /Real-Debrid|Keeping the source/);
  } finally {
    await close();
  }
});

test("switching torrents off takes back the yes to them (BUG 752)", async () => {
  for (const off of [{ torrentsDisabled: true }, { directTorrentStream: false }]) {
    twoPeople("Pier", { torrentYes: true, ...OLDER_YES });
    const close = await mount(<p />);
    try {
      assert.equal(directTorrentAgreed(), true);
      await act(async () => chosen.update({ neverWithoutDebrid: false }));
      assert.equal(chosen.settings.torrentYes, true, "other settings leave it alone");
      gate.agreeToDownload(HASH);
      await act(async () => chosen.update(off));
      await act(async () => chosen.update({ torrentsDisabled: false, directTorrentStream: true }));
      assert.equal(chosen.settings.torrentYes, false);
      assert.equal(chosen.settings.streamMode, "both");
      assert.equal(directTorrentAgreed(), false);
      await open("Sam");
      assert.equal(gate.directAllowedFor(HASH), false);
    } finally {
      await close();
    }
  }
});

test("they are off for everybody on this device then, and no child decides that (BUG 752)", async () => {
  const yes = { torrentYes: true, ...OLDER_YES } as const;
  const other = profileKey("p_abcd_efgh");
  const held = () => JSON.parse(localStorage.getItem(other)!);
  twoPeople("Pier", yes);
  localStorage.setItem(other, serializeSettings({ ...DEFAULT, ...yes } as typeof DEFAULT));
  const close = await mount(<p />);
  try {
    await act(async () => chosen.update({ playerShellId: DEFAULT.playerShellId }));
    assert.equal(held().torrentYes, true, "other settings leave it alone");
    await open("Sam");
    await act(async () => chosen.update({ torrentsDisabled: true }));
    assert.equal(held().torrentYes, true);
    await open("Alex");
    await act(async () => chosen.update({ torrentsDisabled: true }));
    assert.equal(held().torrentYes, false);
    assert.equal(held().streamMode, "both");
    assert.equal(held().torrentsDisabled, false, "whether they are on stays each one's own");
  } finally {
    await close();
  }
});

const written = {
  "Pier 1.6.0": JSON.parse(
    readFileSync(new URL("./fixtures/settings-1.6.0.json", import.meta.url), "utf8"),
  ),
  "this Pier": JSON.parse(serializeSettings({ ...DEFAULT, ...OLDER_YES })),
};
for (const [by, settings] of Object.entries(written))
  test(`a yes from before is asked again once, also where torrents were off: ${by} (BUG 770)`, async () => {
    assert.equal(settings.p2pAutoConsent, true);
    const held = () => JSON.parse(localStorage.getItem(SHARED_KEY)!);
    for (const off of [{}, { torrentsDisabled: true }, { directTorrentStream: false }]) {
      twoPeople("Pier", { ...settings, ...off });
      let close = await mount(<p />);
      try {
        await act(async () =>
          chosen.update({ torrentsDisabled: false, directTorrentStream: true }),
        );
        assert.equal(directTorrentAgreed(), false, JSON.stringify(off));
        assert.equal(chosen.settings.torrentYes, false);
        await open("Sam");
        assert.equal(mayGoDirect([]), false, "a child isn't asked and doesn't start one");
        await open("Alex");
        await act(async () => chosen.update({ torrentYes: true }));
        await wait(400);
        await close();
        close = await mount(<p />);
        assert.equal(directTorrentAgreed(), true, "the new yes is kept");
        assert.equal(held().p2pAutoConsent, true, "an older Pier still finds its answer");
      } finally {
        await close();
      }
    }
  });

test("a yes that is found next to torrents that are off is forgotten (BUG 770)", async () => {
  for (const off of [{ torrentsDisabled: true }, { directTorrentStream: false }]) {
    twoPeople("Pier", { torrentYes: true, ...off });
    const close = await mount(<p />);
    try {
      assert.equal(directTorrentAgreed(), false);
      await act(async () => chosen.update({ torrentsDisabled: false, directTorrentStream: true }));
      await wait(400);
      assert.equal(directTorrentAgreed(), false);
    } finally {
      await close();
    }
  }
});

test("a file or a home server that doesn't start keeps its own words from a child", () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  assert.match(
    read("views/big-picture/bp-streams.tsx"),
    /text=\{child \? t\(CHILD_CANT_PLAY\) : homeServerError\}/,
  );
  const cards = read("views/library/local-tab/card-actions.tsx");
  assert.match(cards, /action === "play" && childIsOpen\(\)\) return t\(CHILD_CANT_PLAY\)/);
  assert.equal(cards.match(/alertDialog\(actionProblem\(/g)?.length, 2);
});
