import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, {
  ResizeObserver: Observer,
  IntersectionObserver: Observer,
  NodeFilter: window.NodeFilter,
});
Object.assign(window, {
  ResizeObserver: Observer,
  __HARBOR_SERVER__: { page: "p", version: "1", ffmpeg: false },
});
window.HTMLElement.prototype.scrollIntoView = () => {};

const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { HarborReader } = await import("../src/views/ebook/harbor-reader.tsx");
const { loadEBookProgress, loadEBookResume } = await import("../src/lib/ebook/reader-state.ts");

const chapter = { id: "c1", title: "One", chapter: "1" } as never;
const text = Array.from({ length: 10 }, (_, at) => `Paragraph ${at} of the lamp story.`);

async function openReader() {
  const page = await renderElement(
    <ProfilesProvider>
      <ContextMenuProvider>
        <HarborReader
          profile="me"
          bookId="book"
          bookTitle="The Lamp"
          chapter={chapter}
          content={{ text: text.join("\n\n") } as never}
          direction="ltr"
          volumes={[{ volume: "1", label: "One", chapters: [chapter] }]}
          onSelectChapter={() => {}}
          pdfView={{ fit: "page", zoom: 1 } as never}
          onPdfViewChange={() => {}}
          onClose={() => {}}
        />
      </ContextMenuProvider>
    </ProfilesProvider>,
  );
  // The reader goes to the saved place a moment after it opens.
  await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
  return page;
}
const saved = () => loadEBookProgress("me", "book", "c1:harbor");

test("the place follows a finger on the text", async () => {
  const page = await openReader();
  const lines = [...document.querySelectorAll<HTMLElement>("[data-reader-line]")];
  assert.equal(lines.length, 10);
  let root = lines[0].parentElement!;
  while (!root.className.includes("overflow-y-auto")) root = root.parentElement!;
  // A window of 500 with ten paragraphs of 200 below each other.
  const rect = (top: number, height: number) =>
    ({ top, height, bottom: top + height, left: 0, right: 600, width: 600 }) as DOMRect;
  let at = 0;
  Object.defineProperties(root, {
    scrollTop: { get: () => at, set: (value: number) => (at = value) },
    clientHeight: { get: () => 500 },
    scrollHeight: { get: () => 2000 },
  });
  root.getBoundingClientRect = () => rect(0, 500);
  lines.forEach((line, i) => (line.getBoundingClientRect = () => rect(i * 200 - at, 200)));
  const scrollTo = async (top: number) => {
    at = top;
    await act(async () => {
      root.dispatchEvent(new window.Event("scroll"));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  };

  await scrollTo(900);
  assert.equal(saved(), 0, "a jump the reader makes itself does not move the place");

  await act(() => void root.dispatchEvent(new window.Event("pointerdown", { bubbles: true })));
  await scrollTo(900);
  assert.equal(saved(), 4);
  await scrollTo(1000);
  assert.equal(saved(), 5);
  await scrollTo(1050);
  assert.equal(saved(), 5, "stays while its paragraph is on the screen");
  await scrollTo(1500);
  assert.equal(saved(), 9, "the end of the chapter is the last paragraph");
  await scrollTo(450);
  assert.equal(saved(), 2, "and back up");
  await page.unmount();
  assert.equal(saved(), 2);
});
