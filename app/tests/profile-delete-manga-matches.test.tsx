import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { getMangaMatch, setMangaMatch } = await import("../src/lib/manga-match.ts");
const { getEBookTracking, saveEBookTracking } = await import("../src/lib/ebook/tracking.ts");
const act = React.act;

let now: ReturnType<typeof useProfiles>;
function Page() {
  now = useProfiles();
  return null;
}

const keys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);

test("a deleted profile's book marks go with it, and nobody else's (BUG 336)", async () => {
  localStorage.clear();
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <ProfilesProvider>
        <Page />
      </ProfilesProvider>,
    ),
  );
  try {
    let sam = "";
    await act(async () => {
      sam = now.createProfile({ name: "Sam", color: "#7dd3fc" }).id;
    });
    const first = now.profiles.find(({ id }) => id !== sam)!.id;
    const mark = async (id: string, progress: number) => {
      await act(async () => now.selectProfile(id));
      const before = new Set(keys());
      await saveEBookTracking({ id: "madeup" } as never, { progress });
      return keys().filter((key) => !before.has(key));
    };
    const theirs = await mark(sam, 7);
    assert.equal(theirs.length, 1);
    await mark(first, 5);
    await act(async () => now.deleteProfile(sam));
    assert.equal(localStorage.getItem(theirs[0]), null);
    assert.equal(getEBookTracking("madeup").progress, 5);
  } finally {
    await act(async () => root.unmount());
  }
});

test("a deleted profile's manga matches go with it, and nobody else's (BUG 534)", async () => {
  localStorage.clear();
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <ProfilesProvider>
        <Page />
      </ProfilesProvider>,
    ),
  );
  try {
    let sam = "";
    await act(async () => {
      sam = now.createProfile({ name: "Sam", color: "#7dd3fc" }).id;
    });
    const first = now.profiles[0].id;
    for (const tracker of ["mal", "anilist"] as const)
      for (const id of [first, sam]) setMangaMatch(id, tracker, "madeup", "7", "Made up");
    await act(async () => now.deleteProfile(sam));
    for (const tracker of ["mal", "anilist"] as const) {
      assert.equal(getMangaMatch(sam, tracker, "madeup"), null, tracker);
      assert.equal(getMangaMatch(first, tracker, "madeup"), "7", tracker);
    }
  } finally {
    await act(async () => root.unmount());
  }
});
