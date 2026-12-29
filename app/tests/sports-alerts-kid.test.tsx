import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";

/** The alerts loop with everything around it made up: what is asked for, and what is sent. */
async function run(kid: object | null, postponed: string[] = []) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const asked: Record<string, boolean> = {};
  const sent: string[] = [];
  const reminder = {
    id: "game",
    name: "A v B",
    league: "Cup",
    startMs: Date.now() + 60_000,
    attempted: {},
    sent: {},
    failed: [],
  };
  const consent = { status: "accepted" };
  const watch = (name: string) => (on: boolean) => void (asked[name] = on);
  const deps: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/profiles": { useActiveKid: () => kid },
    "@/lib/settings": {
      useSettings: () => ({ settings: { webhooks: { discordUrl: "", telegramUrl: "made-up" } } }),
    },
    "@/lib/calendar": {
      fireWebhook: async (channel: string) => (sent.push(channel), { ok: true }),
    },
    "@/lib/sports/alert-sink": {
      sendSportsAlert: async () => (sent.push("screen"), true),
    },
    "./sports-alert-loops": {
      checkReminders: async () => {},
      startsIn: () => "soon",
      useTeamReminders: watch("teams"),
      useCloseGameAlerts: watch("close"),
      useLiveAlerts: watch("twitch"),
      useScoreAlerts: watch("scores"),
    },
    "@/lib/i18n": { t: (text: string) => text },
    "@/lib/sports/event-date": { formatSportsEventDate: () => "today" },
    "@/lib/i18n/store": { getUiLanguage: () => "en" },
    "@/lib/sports/reminders": {
      readSportsReminders: () => [reminder],
      saveSportsReminder: () => true,
    },
    "@/lib/sports/reminder-state": {
      dueReminderChannels: () => (postponed.length ? [] : ["desktop", "telegram"]),
      postponedChannels: () => postponed,
      postponedMessage: () => "postponed",
      reminderMessage: () => "soon",
      reminderToCheck: () => false,
    },
    "@/lib/sports/consent": {
      getSportsConsentSnapshot: () => consent,
      getSportsConsentServerSnapshot: () => consent,
      subscribeSportsConsent: () => () => {},
    },
  };
  const output = ts.transpileModule(
    readFileSync("src/components/sports-reminder-loop.tsx", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const module = { exports: {} as any };
  new Function("require", "module", "exports", output)(
    (name: string) => {
      assert.ok(name in deps, `unexpected dependency ${name}`);
      return deps[name];
    },
    module,
    module.exports,
  );
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => {
    root.render(React.createElement(module.exports.SportsReminderLoop, { scores: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  act(() => root.unmount());
  return { asked, sent };
}

test("a child is not shown a parent's games and channels; the parent's own Telegram is told", async () => {
  const { asked, sent } = await run({ age: 7 });
  assert.deepEqual(asked, { teams: false, close: false, twitch: false, scores: false });
  assert.deepEqual(sent, ["telegram"]);
});

test("a grown-up is shown them as before", async () => {
  const { asked, sent } = await run(null);
  assert.deepEqual(asked, { teams: true, close: true, twitch: true, scores: true });
  assert.deepEqual(sent, ["screen", "telegram"]);
});

test("nor that one of those games was postponed", async () => {
  const both = ["desktop", "telegram"];
  assert.deepEqual((await run({ age: 7 }, both)).sent, ["telegram"]);
  assert.deepEqual((await run(null, both)).sent, ["screen", "telegram"]);
});
