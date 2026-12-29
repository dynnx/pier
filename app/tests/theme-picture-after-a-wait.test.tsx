import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// The icons come in through Vite, which isn't here.
const ICONS = new URL("../src/views/settings/set-icon.tsx", import.meta.url).href;
const FONTS = new URL("../src/lib/font-storage.ts", import.meta.url).href;
registerHooks({
  // Moving icons draw on a canvas as soon as they are loaded, and there is none here.
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
  load: (url, context, next) =>
    url === FONTS
      ? {
          format: "module",
          shortCircuit: true,
          source: `export const saveFontData = async () => {};
            export const deleteFontData = async () => {};
            export const loadFontData = async () => null;
            export const allFontData = async () => ({});`,
        }
      : url === ICONS
        ? {
            format: "module",
            shortCircuit: true,
            source:
              "export const SetIcon = () => null; export const setIconComponent = () => SetIcon;",
          }
        : next(url, context),
});

const people = await import("./helpers/two-people.tsx");
const { act, mount, open, twoPeople, wait } = people;
const { useCustomFonts } = await import("../src/lib/custom-fonts.ts");
const { ThemePanel } = await import("../src/views/settings/theme-panel.tsx");

/** A picture that is read when the test says so. */
const PICTURE = "data:image/png;base64,AAAA";
let read: (() => void) | undefined;
Object.assign(globalThis, {
  FileReader: class {
    result = PICTURE;
    onload?: () => void;
    readAsDataURL() {
      read = () => this.onload?.();
    }
  },
});

async function choosePicture() {
  read = undefined;
  const field = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
  Object.defineProperty(field, "files", {
    configurable: true,
    value: [{ name: "a.png" }],
  });
  await act(async () => void field.dispatchEvent(new Event("change", { bubbles: true })));
  assert.ok(read, "it is being read");
}
const isRead = async () => {
  await act(async () => read!());
  await wait();
};

test("a theme chosen while the picture is read stays chosen", async () => {
  twoPeople("Pier");
  const close = await mount(<ThemePanel />);
  try {
    await choosePicture();
    const { theme } = people.chosen.settings;
    const other = {
      preset: "custom",
      backgroundDim: 0.35,
      fontPair: theme.fontPair,
    } as const;
    await act(async () => people.chosen.update((now) => ({ theme: { ...now.theme, ...other } })));
    await isRead();
    const after = people.chosen.settings.theme;
    assert.equal(after.backgroundImage, PICTURE);
    assert.equal(after.preset, "custom");
    assert.equal(after.backgroundDim, 0.35);
  } finally {
    await close();
  }
});

for (const kept of ["Pier", "Nuvio"] as const)
  test(`a picture is not put on the profile that was opened meanwhile (${kept})`, async () => {
    twoPeople(kept);
    const close = await mount(<ThemePanel />);
    try {
      await choosePicture();
      await open("Sam");
      await isRead();
      assert.equal(people.chosen.settings.theme.backgroundImage, null);
      // It can be chosen there as well, by whoever is there now.
      await choosePicture();
      await isRead();
      assert.equal(people.chosen.settings.theme.backgroundImage, PICTURE);
    } finally {
      await close();
    }
  });

for (const switched of [false, true])
  test(`a font that was read ${switched ? "stays off the profile opened meanwhile" : "is kept"}`, async () => {
    Object.assign(globalThis, {
      FontFace: class {
        constructor(public family: string) {}
        async load() {}
      },
    });
    Object.assign(document, { fonts: new Set() });
    twoPeople("Pier");
    let fonts!: ReturnType<typeof useCustomFonts>;
    const Fonts = () => ((fonts = useCustomFonts()), null);
    const close = await mount(<Fonts />);
    try {
      let id: string | null | undefined;
      const file = { name: "Hand.ttf", size: 9 } as File;
      await act(async () => void fonts.addFont(file).then((made) => (id = made)));
      if (switched) await open("Sam");
      await isRead();
      assert.equal(typeof id, switched ? "object" : "string");
      assert.equal((people.chosen.settings.customFonts ?? []).length, switched ? 0 : 1);
    } finally {
      await close();
    }
  });
