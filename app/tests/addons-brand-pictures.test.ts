import assert from "node:assert/strict";
import test from "node:test";
import { brandOf, ownIcon, picturesOf } from "../src/lib/addons-store/brand-pictures.ts";
import { readAppPictures } from "../src/lib/addons-store/app-shots.ts";

test("a service is known by its whole name only", () => {
  assert.equal(brandOf("Twitch")?.name, "Twitch");
  assert.equal(brandOf("MANGA Plus by SHUEISHA")?.name, "MANGA Plus");
  assert.equal(brandOf("webtoons.com")?.name, "WEBTOON");
  for (const other of ["Twitch chat", "My YouTube", "Kickass", "", "مكتبة"])
    assert.equal(brandOf(other), undefined, other);
});

test("an add-on's own pictures come before those of a service", () => {
  const own = "https://a.test/wide.jpg";
  const both = picturesOf({
    name: "Twitch",
    background: own,
    logo: "https://a.test/l.png",
  });
  assert.equal(both.banner?.src, own);
  assert.equal(both.logos.length, 2);
  const plain = picturesOf({
    name: "Some source",
    logo: "https://a.test/l.png",
  });
  assert.equal(plain.banner, undefined);
  assert.deepEqual(plain.logos, ["https://a.test/l.png"]);
  assert.deepEqual(picturesOf({ name: "Some source" }).logos, []);
});

test("a wide picture that is no web address is not asked for", () => {
  for (const background of ["javascript:alert(1)", "file:///etc/hosts", "/wide.jpg", ""])
    assert.equal(picturesOf({ name: "Some source", background }).banner, undefined);
});

test("Pier ships none of the pictures: every one has its owner's address", () => {
  for (const name of ["Twitch", "YouTube", "Kick", "MANGA Plus", "MDBList"]) {
    const { banner, logos } = picturesOf({ name });
    assert.match(banner!.src, /^https:\/\//);
    assert.match(logos[0]!, /^https:\/\//);
  }
});

test("the pictures of an app say their own shape, five at most, and a broken answer has none", () => {
  const shot = (n: number) => `https://is1.mzstatic.com/image/${n}.jpg/392x696bb.jpg`;
  const got = readAppPictures({
    results: [
      {
        screenshotUrls: [1, 2, 3, 4, 5, 6].map(shot),
        artworkUrl512: "https://is1.mzstatic.com/a/512x512bb.jpg",
      },
    ],
  });
  assert.equal(got.shots.length, 5);
  assert.ok(Math.abs(got.shots[0]!.ratio - 392 / 696) < 0.001);
  assert.match(got.shots[0]!.src, /\/338x600bb\.jpg$/);
  assert.ok(got.logo);
  for (const bad of [
    null,
    {},
    { results: [] },
    { results: [{ screenshotUrls: [1, "http://x/1x1.png", "https://x/no"] }] },
  ])
    assert.deepEqual(readAppPictures(bad).shots, []);
});

test("Google's icon service never hears which sites a list names", () => {
  for (const src of [
    "https://www.google.com/s2/favicons?domain=a.test&sz=256",
    "//google.com/s2/favicons?domain=a.test",
    "https://t1.gstatic.com/faviconV2?url=https://a.test",
  ]) {
    assert.equal(ownIcon(src), undefined, src);
    assert.deepEqual(picturesOf({ name: "One", logo: src }).logos, []);
  }
  assert.equal(ownIcon("https://a.test/google.com/s2/i.png"), "https://a.test/google.com/s2/i.png");
});
