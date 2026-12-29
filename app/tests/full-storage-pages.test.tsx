// Remembering how a list looks must not take the page down when the storage is full.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { renderElement } from "./helpers/picker-dom.tsx";

const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { ChapterList } = await import("../src/views/manga/manga-detail/chapter-list.tsx");

test("a manga still lists its chapters when nothing more can be saved", async (t) => {
  t.mock.method(Object.getPrototypeOf(localStorage), "setItem", () => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  });
  const page = await renderElement(
    <ProfilesProvider>
      <ChapterList
        chapters={[{ id: "a", chapter: "12", title: "Low Tide", lang: "en" }] as never}
        langs={[{ code: "en", count: 1 }]}
        selectedLang="en"
        onSelectLang={() => {}}
        onRead={() => {}}
        mangaId="fixture"
      />
    </ProfilesProvider>,
  );
  assert.match(document.body.textContent ?? "", /Low Tide/);
  await page.unmount();
});

test("no page saves a choice while it opens without expecting a full storage", () => {
  const bare = globSync("src/{views,components}/**/*.tsx").filter((path) =>
    /useEffect\(\(\) => (\{\s*)?localStorage\.setItem/.test(readFileSync(path, "utf8")),
  );
  assert.deepEqual(bare, []);
});
