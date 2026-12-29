import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// BUG 384: after a restart, a place chosen before Play was lost.
test("a place chosen while nothing is loaded is where Play starts", () => {
  const source = readFileSync("src/lib/music/player.ts", "utf8");
  const tree = ts.createSourceFile("player.ts", source, ts.ScriptTarget.Latest, true);
  const parts = tree.statements.filter(
    (node) =>
      ts.isFunctionDeclaration(node) &&
      ["seekMusic", "toggleMusicPlayback"].includes(node.name?.text ?? ""),
  );
  const code = ts.transpileModule(parts.map((node) => node.getText(tree)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const state = {
    phase: "paused",
    current: { id: "one" },
    queue: [],
    currentTime: 40,
    duration: 180,
  };
  const sent: string[] = [];
  const scope = {
    state,
    publish: (patch: object) => Object.assign(state, patch),
    getMusicSpeakerState: () => ({ active: false }),
    ownsMusicVideo: () => false,
    isRadioTrack: () => false,
    queueTrackKey: (track: { id: string }) => track.id,
    playMusic: async () => {},
    invoke: async (command: string) => void sent.push(command),
  };
  const api: Record<string, any> = {};
  new Function(
    ...Object.keys(scope),
    "exports",
    `let enginePrimed = false, resumeAt = null, pendingRecommendationEnd = null;
     exports.primed = (value) => { enginePrimed = value; };
     exports.resumeAt = () => resumeAt;
     ${code}`,
  )(...Object.values(scope), api);
  api.seekMusic(95);
  assert.equal(state.currentTime, 95);
  assert.deepEqual(sent, []);
  api.toggleMusicPlayback();
  assert.deepEqual(api.resumeAt(), { key: "one", position: 95 });
  api.primed(true);
  api.seekMusic(12);
  assert.deepEqual(sent, ["music_engine_seek"]);
});
