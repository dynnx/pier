import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import ts from "typescript";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import { ErrorState } from "../src/views/calendar/empty-states.tsx";
import { ProfilesProvider } from "../src/lib/profiles.tsx";
import { DEFAULT } from "../src/lib/settings/defaults.ts";

type Item = { id: string; releaseDate: string };
type Shown = { items: Item[]; loading: boolean; failed: boolean; retry: () => void };
type Asked = { filters: { genres: unknown[]; originCountries: string[] } };

const answers = {
  month: async (_start: string): Promise<Item[]> => [],
  custom: async (_asked: Asked): Promise<Item[]> => [],
};

function loadHook() {
  const code = ts.transpileModule(
    readFileSync(new URL("../src/views/calendar/use-calendar-data.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const mocks: Record<string, unknown> = {
    react: React,
    "@/lib/calendar-coming-up": {},
    "@/lib/calendar-core": {
      monthRangeISO: (year: number, month: number) => ({ start: `${year}-${month + 1}`, end: "" }),
    },
    "@/lib/calendar": {
      fetchCalendarRange: (_key: string, start: string) => answers.month(start),
      fetchCustomCalendar: (asked: Asked) => answers.custom(asked),
    },
  };
  const module = { exports: {} as any };
  new Function("require", "module", "exports", code)(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
  );
  return module.exports.useCalendarData as (args: unknown) => Shown;
}
const useCalendarData = loadHook();

const base = {
  source: "all",
  authKey: null,
  traktConnected: false,
  simklConnected: false,
  settings: { ...DEFAULT, tmdbKey: "key" },
  year: 2026,
  month: 11,
  animeDub: false,
};
let shown: Shown;
let change: (next: Partial<typeof base>) => void;
function Page() {
  const [args, set] = React.useState(base);
  change = (next) => set((now) => ({ ...now, ...next }));
  shown = useCalendarData(args);
  return null;
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));

test("a month that can't be loaded does not keep the month before it on screen", async () => {
  answers.month = async (start) => {
    if (start !== "2026-12") throw new Error("offline");
    return [{ id: "a", releaseDate: "2026-12-05" }];
  };
  const page = await renderElement(<Page />);
  try {
    await settle();
    assert.equal(shown.items.length, 1);
    await act(() => change({ year: 2027, month: 0 }));
    await settle();
    assert.equal(shown.failed, true);
    // The page shows its error only when there is nothing else to show.
    assert.deepEqual(shown.items, []);
    await act(() => change({ year: 2026, month: 11 }));
    await settle();
    assert.equal(shown.items.length, 1);
    assert.equal(shown.failed, false);
  } finally {
    await page.unmount();
  }
});

test("a calendar that could not load tries again on the button and when the connection is back", async () => {
  let down = true;
  let asked = 0;
  answers.month = async () => {
    asked += 1;
    if (down) throw new TypeError("Failed to fetch");
    return [{ id: "a", releaseDate: "2026-12-05" }];
  };
  function Whole() {
    shown = useCalendarData(base);
    return shown.failed ? <ErrorState onRetry={shown.retry} /> : <p>{shown.items.length}</p>;
  }
  const page = await renderElement(
    <ProfilesProvider>
      <Whole />
    </ProfilesProvider>,
  );
  try {
    await settle();
    const text = () => document.body.textContent ?? "";
    assert.match(text(), /Check your connection and try again\./);
    assert.doesNotMatch(text(), /Failed to fetch/);
    const button = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Try again",
    );
    await act(() => button!.click());
    await settle();
    assert.equal(asked, 2);
    assert.match(text(), /Check your connection/);
    down = false;
    await act(() => window.dispatchEvent(new window.Event("online")));
    await settle();
    assert.equal(asked, 3);
    assert.equal(shown.items.length, 1);
    await act(() => window.dispatchEvent(new window.Event("online")));
    await settle();
    assert.equal(asked, 3, "a loaded calendar is left alone");
  } finally {
    await page.unmount();
  }
});

test("every filter of My calendar loads the calendar again", async () => {
  const asked: Asked[] = [];
  answers.custom = async (next) => {
    asked.push(next);
    return [];
  };
  const page = await renderElement(<Page />);
  const filter = (next: Partial<typeof DEFAULT.customCalendar>) => {
    const settings = {
      ...base.settings,
      customCalendar: { ...base.settings.customCalendar, ...next },
    };
    return act(() => change({ source: "custom", settings }));
  };
  try {
    await filter({});
    await settle();
    assert.equal(asked.length, 1);
    await filter({ genres: [{ id: 18, name: "Drama", mediaType: "tv" }] });
    await settle();
    assert.equal(asked.at(-1)?.filters.genres.length, 1, "genres");
    await filter({ originCountries: ["KR"] });
    await settle();
    assert.deepEqual(asked.at(-1)?.filters.originCountries, ["KR"]);
    await filter({ watchProviders: [{ id: 8, name: "Netflix" }] });
    await settle();
    await filter({ mediaTypes: { movie: true, tv: false, anime: false } });
    await settle();
    assert.equal(asked.length, 5);
    await filter({ mediaTypes: { movie: true, tv: false, anime: false } });
    await settle();
    assert.equal(asked.length, 5, "the same filters again load nothing");
  } finally {
    await page.unmount();
  }
});
