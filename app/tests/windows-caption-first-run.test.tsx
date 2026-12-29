// BUG 990: on Windows the setup page jumped 32px up and down every 400ms. The caption moved it
// down, then moved the bar that came out behind it instead, then the setup page again, for ever.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { createElement } = await import("react");
const { WindowsCaption } = await import("../src/chrome/windows-caption.tsx");

const MutationObserver = (window as unknown as typeof globalThis).MutationObserver;

type Box = {
  left: number;
  top: number;
  width: number;
  height: number;
  z: number;
};
const WIDE = 1280;

/** A page with one button in the window's corner, laid out as the browser would. */
function page(name: string, box: Box, button: Omit<Box, "z">) {
  const el = document.createElement("div");
  el.dataset.page = name;
  el.style.position = "fixed";
  const control = document.createElement("button");
  el.append(control);
  document.body.append(el);
  const down = () => (el.hasAttribute("data-below-caption") ? 32 : 0);
  const rect = (b: Omit<Box, "z">) => {
    if (el.closest('[style*="display: none"]'))
      return {
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        right: 0,
        bottom: 0,
      };
    const top = b.top + down();
    return {
      ...b,
      top,
      x: b.left,
      y: top,
      right: b.left + b.width,
      bottom: top + b.height,
    };
  };
  el.getBoundingClientRect = () => rect(box) as DOMRect;
  control.getBoundingClientRect = () => rect(button) as DOMRect;
  return { el, control, z: box.z };
}

/** The app keeps a page you left inside a layer it hides, and the page's own style stays as it was. */
function inLayer(p: ReturnType<typeof page>) {
  const layer = document.createElement("div");
  p.el.replaceWith(layer);
  layer.append(p.el);
  return layer;
}
const hidden = (el: Element | null): boolean =>
  !!el &&
  (/display: none|opacity: 0|visibility: hidden/.test(el.getAttribute("style") ?? "") ||
    hidden(el.parentElement));

/** Runs the caption for a while and gives every change of place, by page name. */
async function watch(pages: ReturnType<typeof page>[], ms: number, during?: () => void) {
  Object.defineProperty(window, "innerWidth", {
    value: WIDE,
    configurable: true,
  });
  Object.defineProperty(window, "innerHeight", {
    value: 720,
    configurable: true,
  });
  document.elementsFromPoint = (x: number, y: number) =>
    pages
      .filter((p) => p.el.isConnected && !hidden(p.el))
      .sort((a, b) => b.z - a.z)
      .flatMap((p) => [p.control, p.el])
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
      });
  const moves: string[] = [];
  const seen = new MutationObserver((list) => {
    for (const { target } of list) {
      const el = target as HTMLElement;
      moves.push(`${el.dataset.page} ${el.hasAttribute("data-below-caption") ? "down" : "up"}`);
    }
  });
  for (const p of pages)
    seen.observe(p.el, {
      attributes: true,
      attributeFilter: ["data-below-caption"],
    });
  const { unmount } = await renderElement(createElement(WindowsCaption));
  const wait = () => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
  try {
    await wait();
    if (during) {
      during();
      await wait();
    }
    return {
      moves: [...moves],
      down: pages
        .filter((p) => p.el.hasAttribute("data-below-caption"))
        .map((p) => p.el.dataset.page),
    };
  } finally {
    seen.disconnect();
    await unmount();
    for (const p of pages) (p.el.closest("body > *") ?? p.el).remove();
  }
}

const bar = () =>
  page(
    "bar",
    { left: 0, top: 0, width: WIDE, height: 44, z: 1 },
    { left: WIDE - 46, top: 0, width: 46, height: 44 },
  );
const setup = (z = 110) =>
  page(
    "setup",
    { left: 0, top: 0, width: WIDE, height: 720, z },
    { left: WIDE - 128, top: 12, width: 100, height: 40 },
  );

test("the setup page goes down once and stays there", async () => {
  const { moves, down } = await watch([bar(), setup()], 1500);
  assert.deepEqual(moves, ["setup down"]);
  assert.deepEqual(down, ["setup"]);
});

test("a page that opens over the moved one still gets its room", async () => {
  const over = setup(200);
  over.el.dataset.page = "over";
  over.el.remove();
  const { moves, down } = await watch([bar(), setup(), over], 900, () =>
    document.body.append(over.el),
  );
  assert.deepEqual(down, ["over"]);
  assert.deepEqual(moves, ["setup down", "setup up", "over down"]);
});

test("when the moved page closes, the one behind it gets its turn", async () => {
  const first = setup();
  const { down } = await watch([bar(), first], 900, () => first.el.remove());
  assert.deepEqual(down, ["bar"]);
});

test("a small window that only touches the corner does not start a new tug of war", async () => {
  const corner = page(
    "corner",
    { left: WIDE - 60, top: 0, width: 60, height: 30, z: 300 },
    { left: WIDE - 60, top: 0, width: 60, height: 30 },
  );
  const { moves } = await watch([setup(), corner], 1500);
  assert.ok(moves.length <= 3, moves.join(", "));
});

for (const style of ["display: none", "visibility: hidden", "opacity: 0"])
  test(`a page left behind in a layer with ${style} gives the room back`, async () => {
    const reader = setup();
    const layer = inLayer(reader);
    const { moves, down } = await watch([reader], 900, () => layer.setAttribute("style", style));
    assert.deepEqual(moves, ["setup down", "setup up"]);
    assert.deepEqual(down, []);
  });

test("a page that slid out of the window gives the room back", async () => {
  const reader = setup();
  const { down } = await watch([reader], 900, () => {
    const away = {
      left: WIDE,
      right: WIDE * 2,
      top: 0,
      bottom: 720,
      width: WIDE,
      height: 720,
    };
    reader.el.getBoundingClientRect = () => away as DOMRect;
    reader.control.getBoundingClientRect = () => away as DOMRect;
  });
  assert.deepEqual(down, []);
});

test("a page that opens after the first one was left behind gets its room", async () => {
  const first = setup();
  const layer = inLayer(first);
  const second = setup(50);
  second.el.dataset.page = "second";
  second.el.remove();
  const { down } = await watch([first, second], 900, () => {
    layer.style.display = "none";
    document.body.append(second.el);
  });
  assert.deepEqual(down, ["second"]);
});

test("every screen of the setup moves with it: only the setup itself is tied to the window", () => {
  const folder = "src/components/first-run";
  const tied = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(tsx|css)$/.test(file))
    .flatMap((file) =>
      readFileSync(`${folder}/${file}`, "utf8")
        .split("\n")
        .filter((line) => /["'` ]fixed |position:\s*fixed/.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    );
  assert.equal(tied.length, 1, tied.join("\n"));
  assert.match(tied[0], /^first-run\.tsx/);
});
