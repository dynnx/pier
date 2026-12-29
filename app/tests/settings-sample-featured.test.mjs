import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const HXH = "tt2098220";
const art = (kind, id) => `https://images.metahub.space/${kind}/${id}/img`;
const show = (id, extras = {}) => ({
  id,
  type: "series",
  name: id,
  poster: art("poster", id),
  background: art("background", id),
  logo: art("logo", id),
  description: `About ${id}`,
  imdbRating: "8.0",
  ...extras,
});
const hunter = show(HXH, { name: "Hunter X Hunter" });
const top = [show("one"), show("two"), show("three"), show("four"), show("five")];

/** The real module, with the network, the settings and the profile made up. */
function open({
  series = async () => top,
  movies = async () => [],
  detail = async (_type, id) => (id === HXH ? hunter : null),
  cinemetaEnabled = true,
  blank = () => false,
} = {}) {
  const state = { kid: null, asked: [] };
  class Image {
    set src(url) {
      this.url = url;
      queueMicrotask(() => this.onload?.());
    }
  }
  const document = {
    createElement: () => {
      let image;
      return {
        getContext: () => ({
          drawImage: (value) => (image = value),
          getImageData: () => ({
            data: new Uint8ClampedArray(32 * 32 * 4).fill(blank(image.url) ? 0 : 160),
          }),
        }),
      };
    },
  };
  const modules = {
    react: {
      useEffect: (run) => void run(),
      useSyncExternalStore: (_subscribe, now) => now(),
    },
    "@/lib/cinemeta": {
      topSeries: series,
      topMovies: movies,
      meta: async (type, id) => {
        state.asked.push(`${type}/${id}`);
        return detail(type, id);
      },
    },
    "@/lib/settings": { useSettings: () => ({ settings: { cinemetaEnabled } }) },
    "@/lib/profiles": { useActiveKid: () => state.kid },
  };
  const code = ts.transpileModule(
    readFileSync(new URL("../src/lib/sample-artwork.ts", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const lib = {};
  new Function("require", "exports", "Image", "document", code)(
    (name) => modules[name] ?? { __esModule: true, default: name },
    lib,
    Image,
    document,
  );
  const settle = async () => {
    lib.useSettingsSamples();
    for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  return { ...lib, state, settle };
}

test("the card style example is Hunter x Hunter (2011), poster and wide art with its logo", async () => {
  const f = open();
  await f.settle();
  assert.equal(f.useSettingsSampleMeta().id, HXH);
  const sample = f.useSampleArtwork();
  assert.equal(sample.poster, hunter.poster);
  assert.equal(sample.background, hunter.background);
  assert.equal(sample.logo, hunter.logo);
  assert.deepEqual(f.state.asked, [`series/${HXH}`]);
});

test("it is there once, also when the popular list has it too", async () => {
  const f = open({ series: async () => [top[0], hunter, ...top.slice(1)] });
  await f.settle();
  const ids = f.useSettingsSamples().map((sample) => sample.id);
  assert.deepEqual(ids, [HXH, "one", "two", "three", "four", "five"]);
});

test("it stays the example when the popular lists don't answer", async () => {
  const f = open({
    series: async () => {
      throw new Error("offline");
    },
  });
  await f.settle();
  assert.equal(f.useSettingsSampleMeta().id, HXH);
  // Previews that show several titles still have several to show.
  assert.ok(f.useSettingsSamples().length >= 4);
});

test("a missing answer or an empty picture leaves today's example", async () => {
  for (const options of [
    { detail: async () => null },
    {
      detail: async () => {
        throw new Error("offline");
      },
    },
    { detail: async () => ({ ...hunter, background: undefined }) },
    { blank: (url) => url.includes(HXH) },
  ]) {
    const f = open(options);
    await f.settle();
    assert.equal(f.useSettingsSampleMeta().id, "one");
  }
});

test("without internet, or with Cinemeta off, the built-in film is the example", async () => {
  const none = async () => [];
  const offline = open({ series: none, movies: none, detail: async () => null });
  await offline.settle();
  assert.equal(offline.useSettingsSampleMeta().name, "The General");
  const off = open({ cinemetaEnabled: false });
  await off.settle();
  assert.equal(off.useSettingsSampleMeta().name, "The General");
  assert.deepEqual(off.state.asked, []);
});

test("a child's profile never gets the TV-14 show as its example", async () => {
  const f = open();
  await f.settle();
  f.state.kid = { age: 7 };
  assert.equal(f.useSettingsSampleMeta().id, "one");
  assert.ok(f.useSettingsSamples().every((sample) => sample.id !== HXH));
  const alone = open({ series: async () => [] });
  await alone.settle();
  alone.state.kid = { age: 7 };
  assert.equal(alone.useSettingsSampleMeta().name, "The General");
});
