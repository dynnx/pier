import type { Addon } from "@/lib/addons";
import type { AddonCover } from "../link-kind";

/** What a title of a test is. "lists" are an add-on's own lists, tried by their names. */
export type TestKind =
  | "anime"
  | "films"
  | "series"
  | "manga"
  | "comics"
  | "books"
  | "live"
  | "sites"
  | "lists";

/** What was counted for a title. */
export type TestUnit = "streams" | "chapters" | "subtitles" | "titles" | "results" | "details";

/** Why nothing came. The words for each stand with the page. */
export type TestReason =
  | "offline"
  | "key"
  | "blocked"
  | "busy"
  | "slow"
  | "down"
  | "changed"
  | "failed"
  | "empty"
  | "unsupported";

export type TitleResult = {
  title: string;
  kind: TestKind;
  found: boolean;
  count: number;
  unit: TestUnit;
  /** The best picture among the streams, only when one of them names it. */
  best?: string;
  dub?: boolean;
  sub?: boolean;
  ms: number;
  /** Set when it was not a plain "it doesn't have that". */
  why?: TestReason;
};

/** What an add-on's own lists hold. It never says how many there are in all, so this is counted. */
export type CatalogSize = {
  lists: number;
  counted: number;
  titles: number;
};

export type Verdict = "good" | "okay" | "weak" | "none" | "key" | "unsupported";

export type TestResult = {
  at: number;
  verdict: Verdict;
  why?: TestReason;
  titles: TitleResult[];
  /** Titles the test did not get to. */
  left: number;
  /** Why it did not: the time was up, or the add-on refused or stopped answering. */
  stopped?: "time" | "refused";
  catalog?: CatalogSize;
  /** Languages of the subtitles it had. */
  langs?: string[];
};

/** One row of the page, which is all a test is told. The key can hold an address with a key in it. */
export type TestTarget = {
  key: string;
  name: string;
  covers: AddonCover[];
  /** Only for Stremio add-ons: those of an account are kept nowhere else. */
  addon?: Addon;
};

export type TestAnswer = {
  count: number;
  unit: TestUnit;
  best?: string;
  dub?: boolean;
  sub?: boolean;
  langs?: string[];
  why?: TestReason;
};

export class TestFailure extends Error {
  readonly why: TestReason;
  constructor(why: TestReason) {
    super(why);
    this.name = "TestFailure";
    this.why = why;
  }
}
