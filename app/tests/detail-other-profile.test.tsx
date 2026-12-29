import assert from "node:assert/strict";
import { test } from "node:test";
import "./helpers/picker-dom.tsx";

// Another profile took over an open title page and saw the first one's ticks and place.
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { usePageRecord } = await import("../src/views/detail/use-page-record.ts");

test("another profile starts with an empty page, and the same one keeps it", async () => {
  const root = createRoot(document.getElementById("root")!);
  let page: ReturnType<typeof usePageRecord>;
  function Page({ id, account }: { id: string; account: string | null }) {
    page = usePageRecord(id, account);
    return null;
  }
  const show = (id: string, account: string | null) =>
    React.act(async () => root.render(<Page id={id} account={account} />));
  const fill = () =>
    React.act(async () => {
      page.setLibraryItem({ _id: "tt100", state: { timeOffset: 1 } } as any);
      page.setStremioWatched(new Set(["1:1"]));
      page.setNuvioEpisodeProgress({ season: 1, episode: 2, t: 1 });
    });
  const held = () => [
    page.libraryItem?._id ?? null,
    page.stremioWatched.size,
    page.nuvioEpisodeProgress?.episode ?? null,
  ];
  await show("tt100", "first");
  await fill();
  await show("tt100", "first");
  assert.deepEqual(held(), ["tt100", 1, 2]);
  await show("tt100", "second");
  assert.deepEqual(held(), [null, 0, null]);
  await fill();
  await show("tt100", null);
  assert.deepEqual(held(), [null, 0, null]);
  await fill();
  await show("tt200", null);
  assert.deepEqual(held(), [null, 0, null]);
  await React.act(async () => root.unmount());
});
