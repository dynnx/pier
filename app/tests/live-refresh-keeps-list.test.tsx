import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom";

const { createRoot } = await import("react-dom/client");
const { RefreshFailed } = await import("../src/views/live/refresh-failed");
const { useIptvPlaylist } = await import("../src/views/live/hooks/use-iptv-playlist");
type Source = NonNullable<Parameters<typeof useIptvPlaylist>[0]>;

let asked: string[] = [];
let names: string[] = [];
let answers = true;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  asked.push(String(input));
  if (!answers) return new Response("", { status: 503 });
  return new Response(
    ["#EXTM3U", ...names.map((n) => `#EXTINF:-1,${n}\nhttp://tv.example/${n}.m3u8`)].join("\n"),
  );
}) as typeof fetch;

const source = (id: string): Source => ({
  id,
  name: id,
  kind: "m3u",
  url: `http://lists.example/${id}.m3u`,
  epgUrl: "http://lists.example/guide.xml",
});
const wait = () => new Promise((done) => setTimeout(done, 20));

test("a refresh that fails keeps the channels, and one press is one download (BUG 467)", async () => {
  let live!: ReturnType<typeof useIptvPlaylist>;
  const View = ({ id }: { id: string }) => {
    live = useIptvPlaylist(source(id));
    return <RefreshFailed failed={live.failed !== null} className="" />;
  };
  const root = createRoot(document.getElementById("root")!);
  const open = (id: string) =>
    act(async () => {
      root.render(<View id={id} />);
      await wait();
    });
  const press = () =>
    act(async () => {
      live.refresh();
      await wait();
    });
  const channels = () =>
    live.state.kind === "ready" ? live.state.playlist.channels.map((c) => c.name) : live.state.kind;

  const said = () => document.getElementById("root")!.textContent;

  names = ["News"];
  await open("two");
  await open("one");
  assert.deepEqual(channels(), ["News"]);

  answers = false;
  await press();
  assert.deepEqual(channels(), ["News"]);
  assert.match(live.failed ?? "", /503/);
  assert.equal(live.refreshing, false);
  assert.equal(said(), "Couldn't refresh the channels. Showing the last ones.");

  answers = true;
  names = ["News", "Sport"];
  await press();
  assert.deepEqual(channels(), ["News", "Sport"]);
  assert.equal(live.failed, null);
  assert.equal(said(), "");

  asked = [];
  await open("two");
  await open("one");
  assert.deepEqual(asked, []);
  await act(() => root.unmount());
});
