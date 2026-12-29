import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const HEIGHT = 800;
const NOTE = { width: 300, height: 40 };
type Box = { left: number; right: number; top: number; bottom: number; fixed?: boolean };

let buttons: Box[] = [];
let width = 1280;
let asked = 0;
let note: { style: Record<string, string>; textContent: string } | null = null;

const g = globalThis as Record<string, unknown>;
g.window = {
  innerHeight: HEIGHT,
  get innerWidth() {
    return width;
  },
};
g.getComputedStyle = (el: { fixed?: boolean }) => ({
  position: el.fixed ? "fixed" : "static",
  cursor: "auto",
});
g.document = {
  documentElement: {
    get clientWidth() {
      return width;
    },
  },
  createElement: () => {
    const style: Record<string, string> = {};
    Object.defineProperty(style, "cssText", {
      set: (css: string) => {
        for (const part of css.split(";")) {
          const at = part.indexOf(":");
          style[part.slice(0, at)] = part.slice(at + 1);
        }
      },
    });
    return {
      style,
      textContent: "",
      setAttribute() {},
      remove() {
        note = null;
      },
      getBoundingClientRect: () => {
        const left = (width * Number.parseFloat(style.left)) / 100 - NOTE.width / 2;
        return { left, right: left + NOTE.width, ...NOTE };
      },
    };
  },
  body: {
    append(el: typeof note) {
      note = el;
    },
  },
  elementsFromPoint: (x: number, y: number) => {
    asked += 1;
    return buttons
      .filter((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)
      .map((b) => ({
        ...b,
        parentElement: null,
        closest: () => b,
        getBoundingClientRect: () => ({ height: b.bottom - b.top }),
      }));
  },
};

const { tell } = await import("../src/lib/server/notice.ts");

/** The buttons the note stands on. */
function under(): Box[] {
  assert.ok(note);
  const left = (width * Number.parseFloat(note.style.left)) / 100 - NOTE.width / 2;
  const bottom = HEIGHT - Number.parseFloat(note.style.bottom);
  assert.ok(left >= 0 && left + NOTE.width <= width, "all of it is on the page");
  return buttons.filter(
    (b) =>
      b.left < left + NOTE.width &&
      b.right > left &&
      b.top < bottom &&
      b.bottom > bottom - NOTE.height,
  );
}

afterEach(() => {
  tell(null);
  buttons = [];
  width = 1280;
});

test("the note stays low when nothing is there, and a click goes through it", () => {
  tell("Not saved");
  assert.equal(note?.style.bottom, "20px");
  assert.equal(note?.style["pointer-events"], "none");
});

test("the note moves above the player's buttons and its thin time line", () => {
  buttons = [
    { left: 0, right: 1280, top: 740, bottom: 790, fixed: true },
    { left: 0, right: 1280, top: 722, bottom: 728, fixed: true },
  ];
  tell("Not saved");
  assert.deepEqual(under(), []);
});

test("next to a full column of buttons the note goes to the side", () => {
  buttons = [{ left: 260, right: 700, top: 0, bottom: 800 }];
  tell("Not saved");
  assert.deepEqual(under(), []);
});

test("on a phone full of posters the note at least leaves the buttons that stay there", () => {
  width = 390;
  const bar = { left: 0, right: 390, top: 700, bottom: 800, fixed: true };
  buttons = [{ left: 0, right: 390, top: 0, bottom: 800 }, bar];
  tell("Not saved");
  assert.equal(under().includes(bar), false);
});

test("the note comes back onto the page when the window gets smaller", () => {
  buttons = [{ left: 260, right: 700, top: 0, bottom: 800 }];
  tell("Not saved");
  buttons = [];
  width = 390;
  tell("Not saved");
  under();
});

test("a page full of posters is not searched point by point again and again", () => {
  buttons = [{ left: 0, right: 1280, top: 0, bottom: 800 }];
  tell("Not saved");
  asked = 0;
  tell("Not saved");
  assert.ok(asked < 1000, `${asked} points`);
});
