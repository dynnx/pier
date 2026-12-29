import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { setThemePreview, useHeldInPreview, useThemePreview } = await import(
  "../src/lib/theme-preview.ts"
);

// As Settings does it: the frame around Theme Studio follows the layout that is on.
let opened = 0;
function Studio() {
  React.useEffect(() => void opened++, []);
  return null;
}
function Settings({ worn }: { worn: string }) {
  const layout = useThemePreview()?.layout ?? worn;
  const studio = useHeldInPreview(layout === "studio");
  return studio ? (
    <main>
      <Studio />
    </main>
  ) : (
    <div>
      <Studio />
    </div>
  );
}

test("trying another layout in Theme Studio leaves the studio open", async () => {
  const root = createRoot(document.getElementById("root")!);
  const show = (worn: string) => React.act(async () => root.render(<Settings worn={worn} />));
  const preview = (layout: "studio" | "topdock" | "rail" | null) =>
    React.act(async () => setThemePreview(layout && { layout, bokeh: false }));
  await show("studio");
  await preview("studio");
  await preview("topdock");
  await preview("rail");
  assert.equal(opened, 1);
  // Saved and closed, Settings takes the new layout.
  await show("rail");
  assert.equal(opened, 1);
  await preview(null);
  assert.equal(opened, 2);
  await React.act(async () => root.unmount());
});

test("Settings is the one that holds its frame", () => {
  const settings = readFileSync(new URL("../src/views/settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /const studio = useHeldInPreview\(useIsStudio\(\)\);/);
});
