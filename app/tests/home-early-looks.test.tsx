import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import "./helpers/picker-dom.tsx";

/** What the app asked its own side for, and the answers of a pretend outside site. */
const calls: { cmd: string; args: any }[] = [];
let home: string | null = null;
let status = 302;
const SIZE = ["content-range", "bytes 0-1/9000000000"];
Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (cmd: string, args: any) => {
      calls.push({ cmd, args });
      if (cmd === "playback_home_way") return home;
      if (cmd === "thumbs_set_url") return "session";
      if (cmd === "plugin:http|fetch_send")
        return { status, statusText: "", url: "", headers: [SIZE], rid: 2 };
      return 1;
    },
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
});

const { createRoot } = await import("react-dom/client");
const { useTrickplay } = await import("../src/views/player/hooks/use-trickplay.ts");
const { preflightCheck } = await import("../src/lib/streams/preflight.ts");

const names = () => calls.map((one) => one.cmd);
const asked = () => calls.filter((one) => one.cmd === "plugin:http|fetch");

test("no second player opens the video before the player did (BUG 542)", async () => {
  function Previews({ opened }: { opened: boolean }) {
    const url = "https://site.test/film";
    useTrickplay({ url, enabled: true, opened, playing: false, buffering: false, durationSec: 0 });
    return null;
  }
  const root = createRoot(document.getElementById("root")!);
  const show = (opened: boolean) =>
    act(async () => {
      root.render(<Previews opened={opened} />);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  await show(false);
  assert.ok(!names().some((cmd) => /thumbs_(set|spawn)/.test(cmd)));
  await show(true);
  assert.ok(names().includes("thumbs_spawn_eager"));
  await act(async () => root.unmount());
});

test("the look at a debrid link isn't sent on into the home (BUG 542)", async () => {
  calls.length = 0;
  home = "192.168.1.5:80";
  assert.deepEqual(await preflightCheck("https://site.test/a"), { ok: true, sizeBytes: null });
  assert.equal(asked().length, 1);
  assert.equal(asked()[0].args.clientConfig.maxRedirections, 0);

  // The relay follows by itself, so it isn't asked at all.
  calls.length = 0;
  await preflightCheck("http://127.0.0.1:4000/s/x");
  assert.equal(asked().length, 0);
});

test("a link that stays outside is looked at as before", async () => {
  calls.length = 0;
  home = null;
  await preflightCheck("https://site.test/b");
  assert.equal(asked().length, 2);
  assert.equal(asked()[1].args.clientConfig.maxRedirections, undefined);

  calls.length = 0;
  status = 206;
  const found = await preflightCheck("https://site.test/c");
  assert.deepEqual(found, { ok: true, sizeBytes: 9000000000 });
  assert.equal(asked().length, 1);
  assert.ok(!names().includes("playback_home_way"));
});
