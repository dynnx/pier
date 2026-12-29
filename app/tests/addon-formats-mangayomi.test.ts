import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compose } from "../src/lib/addon-formats/bundle.ts";
import { MANGAYOMI_PRELUDE } from "../src/lib/manga/sources/mangayomi/prelude.ts";
import { inSandbox, type Web } from "./addon-formats-harness.ts";

const META = JSON.stringify({ id: "m", name: "M", lang: "en", baseUrl: "https://m.test" });

// Reads its own filters by position and looks for a "more" button, as published sources do.
const SOURCE = `
class DefaultExtension extends MProvider {
  async search(query, page, filters) {
    const [sort, types] = filters;
    const type = types.state.filter((t) => t.state).map((t) => t.value).join();
    const res = await new Client().get(
      this.source.baseUrl + "/search?q=" + query + "&sort=" + sort.values[sort.state].value + "&type=" + type);
    const doc = new Document(res.body);
    const list = doc.select("a.m").map((a) => ({ name: a.text, link: a.getHref, imageUrl: a.selectFirst("img").getSrc }));
    return { list, hasNextPage: doc.selectFirst("button").text.length > 0 };
  }
  getFilterList() {
    return [
      { name: "Sort", state: 0, values: [{ name: "Best", value: "best" }, { name: "New", value: "new" }] },
      { name: "Type", state: [{ name: "Manga", value: "manga" }, { name: "Manhwa", value: "manhwa" }] },
    ];
  }
}`;

const web: Web = () => ({ body: '<a class="m" href="/one">One</a>' });

test("a search without a tag gets the source's own filters, untouched", async () => {
  const s = inSandbox(compose("mangayomi", SOURCE, META), web);
  await s.call("search", "x", 0, "1:1");
  await s.call("search", "x", 0);
  await s.call("search", "x", 0, "not a tag");
  assert.deepEqual(
    s.asked.map((a) => a.url.split("&").slice(1).join("&")),
    ["sort=best&type=manhwa", "sort=best&type=", "sort=best&type="],
  );
});

test("an element that is not on the page reads as empty", async () => {
  const s = inSandbox(compose("mangayomi", SOURCE, META), web);
  const [one] = await s.call("search", "x", 0);
  assert.equal(one.title, "One");
  assert.equal(one.cover, undefined);
});

test("a source without filters gets an empty list", async () => {
  const source = `class DefaultExtension extends MProvider {
    async search(query, page, filters) { return { list: [{ name: JSON.stringify(filters), link: "/a" }] }; }
  }`;
  const s = inSandbox(compose("mangayomi", source, META), web);
  assert.equal((await s.call("search", "x", 0))[0].title, "[]");
});

// Published sources read a filter the way Mangayomi hands it over: every kind with its own sort of
// state, filled in when the source left it out.
const KINDS = `
class DefaultExtension extends MProvider {
  async search(query, page, filters) {
    const [sort, more, words] = filters;
    const order = sort.values[sort.state.index].value + (sort.state.ascending ? "-up" : "-down");
    const [status, genres, full] = more.state;
    const kind = status.values[status.state].value;
    const picked = genres.state.filter((g) => g.state === 1).map((g) => g.value).join("+");
    const name = [order, kind, picked, full.state === true, words.state.trim() === ""].join(" ");
    return { list: [{ name, link: "/a" }] };
  }
  getFilterList() {
    const option = (name) => ({ type_name: "SelectOption", name, value: name.toLowerCase() });
    return [
      { type_name: "SortFilter", name: "Sort", SORT values: [option("Best"), option("New")] },
      { type_name: "GroupFilter", name: "More", state: [
        { type_name: "SelectFilter", name: "Status", values: [option("Any"), option("Done")] },
        { type_name: "GroupFilter", name: "Genres", state: [
          { type_name: "TriState", name: "Action", value: "action" },
          { type_name: "TriState", name: "Drama", value: "drama" },
        ] },
        { type_name: "CheckBox", name: "Complete", value: "full" },
      ] },
      { type_name: "TextFilter", name: "Words" },
    ];
  }
}`;
const kinds = (sort = "") =>
  inSandbox(compose("mangayomi", KINDS.replace("SORT", sort), META), web);

test("every kind of filter a source left empty starts as Mangayomi starts it", async () => {
  const [one] = await kinds().call("search", "x", 0);
  assert.equal(one.title, "best-down any  false true");
});

test("picking an order keeps the filter readable and its direction", async () => {
  assert.equal((await kinds().call("search", "x", 0, "0:1"))[0].title, "new-down any  false true");
  const up = kinds(`state: { type_name: "SortState", index: 0, ascending: true },`);
  assert.equal((await up.call("popular", 0, "0:1"))[0].title, "new-up any  false true");
});

test("picking something in a group leaves the lists inside it readable", async () => {
  assert.equal((await kinds().call("search", "x", 0, "1:2"))[0].title, "best-down any  true true");
  assert.equal((await kinds().call("search", "x", 0, "1:0"))[0].title, "best-down any  false true");
});

test("a three-way box is switched on with the number sources look for", async () => {
  const source = `class DefaultExtension extends MProvider {
    async search(query, page, [genres]) {
      return { list: [{ name: genres.state.map((g) => g.state).join(), link: "/a" }] };
    }
    getFilterList() {
      return [{ type_name: "GroupFilter", name: "Genres", state: [
        { type_name: "TriState", name: "Action" }, { type_name: "TriState", name: "Drama" },
      ] }];
    }
  }`;
  const s = inSandbox(compose("mangayomi", source, META), web);
  assert.equal((await s.call("search", "", 0, "0:1"))[0].title, "0,1");
});

test("a choice inside a group is offered with its own entries, and picking one counts (d14)", async () => {
  const s = kinds();
  const tags = await s.call("tags");
  assert.deepEqual(JSON.parse(JSON.stringify(tags)), [
    { id: "0:0", name: "Best", group: "Sort" },
    { id: "0:1", name: "New", group: "Sort" },
    { id: "1:0:0", name: "Any", group: "Status" },
    { id: "1:0:1", name: "Done", group: "Status" },
    { id: "1:1:0", name: "Action", group: "Genres" },
    { id: "1:1:1", name: "Drama", group: "Genres" },
    { id: "1:2", name: "Complete", group: "More" },
  ]);
  const got = [];
  for (const tag of tags) got.push((await s.call("search", "x", 0, tag.id))[0].title);
  assert.deepEqual(got, [
    "best-down any  false true",
    "new-down any  false true",
    "best-down any  false true",
    "best-down done  false true",
    "best-down any action false true",
    "best-down any drama false true",
    "best-down any  true true",
  ]);
  assert.equal((await s.call("popular", 0, "1:0:1"))[0].title, "best-down done  false true");
  for (const wrong of ["1:9:1", "9:0:0", "1:2:0", "2:0:0"])
    assert.equal((await s.call("search", "x", 0, wrong))[0].title, "best-down any  false true");
});

test("the iPhone and Apple TV run the same Mangayomi rules", () => {
  const rules = MANGAYOMI_PRELUDE.slice(MANGAYOMI_PRELUDE.indexOf("function __hyKind"));
  for (const app of ["iOS/Harbor", "tvOS/HarborTV"]) {
    const file = new URL(`../../apple/${app}/Resources/AddonFormats/addon-formats.js`, import.meta.url);
    assert.ok(readFileSync(file, "utf8").includes(rules), `${app}: run the add-on formats build again`);
  }
});
