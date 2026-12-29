// The chips above "Today's matches" in Live TV: a readable name for each, and only leagues that
// can bring games there.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import "./_localstorage-stub.ts";
import { LEAGUES, getLeagueLabel, DEFAULT_SPORTS_LEAGUES } from "../src/lib/sports/espn-leagues.ts";
import * as personalization from "../src/lib/sports/personalization.ts";

const { outputText } = ts.transpileModule(
  readFileSync(new URL("../src/views/live/studio/studio-matches.tsx", import.meta.url), "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  },
);
let asked: string[] = [];
function chips(settings: object): { label: string; selected: boolean }[] {
  const out: { label: string; selected: boolean }[] = [];
  const blank = () => null;
  const mocks: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsx,
    "lucide-react": new Proxy({}, { get: () => blank }),
    "@/components/studio": new Proxy(
      {
        Chip: (chip: { label: string; selected: boolean }) => {
          out.push({ label: chip.label, selected: chip.selected });
          return null;
        },
      } as Record<string, unknown>,
      { get: (own, name: string) => own[name] ?? blank },
    ),
    "@/lib/i18n": { useT: () => (text: string) => text, useUiLanguage: () => "en" },
    "@/lib/settings": { useSettings: () => ({ settings, update: blank }) },
    "@/lib/view": { useView: () => ({ openMatchDetail: blank, setView: blank }) },
    "@/lib/sports/espn": { LEAGUES, getLeagueLabel, DEFAULT_SPORTS_LEAGUES },
    "@/lib/sports/personalization": personalization,
    "@/lib/sports/hide-scores": { useCoveredScores: (games: unknown) => games },
    "@/lib/sports/iptv-match": {},
    "../live-home/sports/sports-customize-modal": {},
    "./use-studio-sports": {
      useStudioSports: ({ leagues }: { leagues: string[] }) => {
        asked = leagues;
        return { games: [], loading: false, refreshing: false, refresh: blank };
      },
    },
  };
  const part = { exports: {} as any };
  new Function("require", "module", "exports", outputText)(
    (name: string) => {
      assert.ok(name in mocks, `Missing mock: ${name}`);
      return mocks[name];
    },
    part,
    part.exports,
  );
  renderToStaticMarkup(<part.exports.StudioMatches channels={[]} nowMs={0} onWatch={blank} />);
  return out;
}

test("boxing and esports picks show no chip with their inner name", () => {
  const settings = { sportsLeagues: ["EPL", "CS2", "VALORANT"], sportsMainSports: true };
  const known = new Set(["All", ...LEAGUES.map(getLeagueLabel)]);
  const labels = chips(settings).map((chip) => chip.label);
  assert.deepEqual(
    labels.filter((label) => !known.has(label)),
    [],
  );
  assert.ok(labels.length > 10);
});

test("a chip that is gone and was the last choice goes back to All", () => {
  localStorage.setItem("harbor.sports.league", "BOXING");
  const shown = chips({ sportsLeagues: ["EPL"], sportsMainSports: true });
  assert.deepEqual(
    shown.filter((chip) => chip.selected).map((chip) => chip.label),
    ["All"],
  );
  assert.ok(asked.includes("EPL"));
});
