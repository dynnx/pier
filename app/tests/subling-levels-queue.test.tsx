// Two titles are asked for by one person, and another one opens Pier before the second had its turn.
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { useWorkerHere } from "./helpers/words-worker.ts";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

useWorkerHere();
twoPeople("Pier");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { useLevelChecks } = await import("../src/lib/subling/use-levels.ts");
const { countsOf } = await import("../src/lib/subling/met.ts");
after(() => setTimeout(() => process.exit(), 100));

const srt = Array.from(
  { length: 100 },
  (_, i) => `${i + 1}\n00:00:01,000 --> 00:00:09,000\nun chat noir\n`,
).join("\n");
const held: (() => void)[] = [];
globalThis.fetch = window.fetch = (async (input: string | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("tt0000001")) await new Promise<void>((done) => held.push(done));
  if (url.includes("subtitles/movie"))
    return Response.json({
      subtitles: [{ id: "1", url: "https://subs5.strem.io/en/download/file/1", lang: "fre" }],
    });
  if (url.includes("download/file")) return new Response(srt);
  return Response.json({}, { status: 404 });
}) as typeof fetch;

let checks: ReturnType<typeof useLevelChecks>;
function Page() {
  checks = useLevelChecks("fr");
  return null;
}

test("a title that waits its turn is not looked up for the next person", async () => {
  await mount(
    <AuthProvider>
      <Page />
    </AuthProvider>,
  );
  await wait(50);
  let last: Promise<unknown> = Promise.resolve();
  await act(async () => {
    void checks.check({ id: "tt0000001", type: "movie", name: "One" });
    last = checks.check({ id: "tt0000002", type: "movie", name: "Grown-up film" });
  });
  while (!held.length) await wait(20);
  await open("Sam");
  // Another search of the first title may still start; none of them waits any more.
  held.push = (done) => (done(), 0);
  await act(async () => {
    for (const done of held) done();
    await last;
  });
  const titles = async (who: string) =>
    (await countsOf(who, "fr")).map((row) => row.place.title.name);
  assert.deepEqual(await titles("alex"), ["One"]);
  assert.deepEqual(await titles("sam"), []);
});
