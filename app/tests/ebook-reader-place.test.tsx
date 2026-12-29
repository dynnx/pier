import assert from "node:assert/strict";
import test from "node:test";
import { renderElement, act } from "./helpers/picker-dom.tsx";

const said: { onstart?: () => void; onend?: () => void; text: string }[] = [];
class FakeUtterance {
  onstart?: () => void;
  onend?: () => void;
  constructor(readonly text: string) {}
}
const speech = {
  speaking: false,
  pending: false,
  getVoices: () => [{ voiceURI: "v", name: "Voice", lang: "en-US", default: true }],
  speak: (one: FakeUtterance) => void said.push(one),
  cancel() {},
  resume() {},
  addEventListener() {},
  removeEventListener() {},
};
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, {
  SpeechSynthesisUtterance: FakeUtterance,
  ResizeObserver: Observer,
  IntersectionObserver: Observer,
  NodeFilter: window.NodeFilter,
});
Object.assign(window, {
  speechSynthesis: speech,
  SpeechSynthesisUtterance: FakeUtterance,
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
const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

test("the place is kept while a chapter is read aloud", async () => {
  const page = await openReader();
  assert.equal(saved(), 0);
  await act(() => button("Play").click());
  for (let at = 0; at < 6; at += 1) {
    await act(() => said.at(-1)!.onstart!());
    if (at < 5) await act(() => said.at(-1)!.onend!());
  }
  assert.match(said.at(-1)!.text, /Paragraph 5/);
  await page.unmount();
  assert.equal(saved(), 5, "closing the book must not send the listener back to the start");
  assert.equal(loadEBookResume("me", "book")!.chapterProgress, 56);
});
