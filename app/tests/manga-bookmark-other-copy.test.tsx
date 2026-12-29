// A bookmark still leads to its chapter after the source changed or the chapter got a new id, and
// says so when the open copy doesn't have it (BUG 379).
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import * as React from "react";

const { createRoot } = await import("react-dom/client");
const { bookmarkedChapter } = await import("../src/lib/manga/other-copies.ts");
const { addMangaBookmark } = await import("../src/lib/manga-bookmarks.ts");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { BookmarksPanel } = await import("../src/views/manga/manga-reader/reader-bookmarks.tsx");

const chapter = (id: string, number: string | null, language = "en") => ({
  id,
  chapter: number,
  language,
  pages: 10,
});
const saved = (chapterId: string, chapterNumber: string | null, chapterLabel = "") => ({
  chapterId,
  chapterNumber,
  chapterLabel,
});

test("the chapter is found by its id, and else by its number in the language that is read", () => {
  const list = [
    chapter("new::1", "1"),
    chapter("new::2-de", "2", "de"),
    chapter("new::2", "02"),
    chapter("new::3", "3"),
  ];
  assert.equal(bookmarkedChapter(list, saved("new::3", "1"), "en"), 3);
  assert.equal(bookmarkedChapter(list, saved("old::2", "2"), "en"), 2);
  assert.equal(bookmarkedChapter(list, saved("old::2", "2"), "de"), 1);
  assert.equal(bookmarkedChapter(list, saved("old::3", null, "Chapter 3"), "en"), 3);
  assert.equal(bookmarkedChapter(list, saved("old::9", "9"), "en"), -1);
  assert.equal(bookmarkedChapter(list, saved("old::x", null, "Extra"), "en"), -1);
  for (const label of ["Volume 2 extra", "Extra 2", "2nd birthday", "2 friends"])
    assert.equal(bookmarkedChapter(list, saved("old::x", null, label), "en"), -1, label);
  for (const label of [
    "Vol. 1 Ch. 2",
    "2",
    "02 - Part 3",
    "第2話",
    "Chapter 2: Part 3",
    "Chapter 2 The end",
    "Глава 2",
  ])
    assert.equal(bookmarkedChapter(list, saved("old::x", null, label), "en"), 2, label);
  const extra = { ...chapter("new::x", null), title: "Volume 9 extra" };
  assert.equal(bookmarkedChapter([...list, extra], saved("old::9", "9"), "en"), -1);
});

test("a bookmark whose chapter is not in the open copy says so", async () => {
  const place = {
    ...saved("old::9", "9", "Chapter 9"),
    mangaId: "m",
    title: "A manga",
    page: 4,
    totalPages: 10,
  };
  let pid = "default";
  const Panel = () => {
    pid = useProfiles().activeId ?? "default";
    return (
      <BookmarksPanel
        mangaId="m"
        current={place}
        canPick={false}
        onPickPage={() => {}}
        onJump={() => false}
        onClose={() => {}}
      />
    );
  };
  const root = createRoot(document.getElementById("root")!);
  await React.act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <Panel />
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
  await React.act(async () => void addMangaBookmark(pid, place));
  try {
    const line = [...document.querySelectorAll("button")].find((b) =>
      b.textContent!.includes("Chapter 9 ·"),
    )!;
    await React.act(async () => line.click());
    assert.match(line.textContent!, /This chapter could not be loaded from this source\./);
  } finally {
    await React.act(async () => root.unmount());
  }
});
