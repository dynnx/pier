import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act } from "./helpers/picker-dom";

registerHooks({
  resolve: (name, context, next) =>
    name === "@/lib/view" && context.parentURL?.includes("rating-modal")
      ? {
          url: "data:text/javascript,export const useView = () => ({ openSettings() {} });",
          format: "module",
          shortCircuit: true,
        }
      : next(name, context),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
for (const on of [globalThis, window])
  Object.assign(on, { IntersectionObserver: Watcher, ResizeObserver: Watcher });

type Sent = { itemKey: string; score: number; review?: string; spoiler?: boolean };
let sent: Sent[] = [];
let there: object[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith("/social/ratings/me")) return Response.json({ ratings: there });
  if (!url.endsWith("/social/ratings")) return new Response("{}", { status: 404 });
  sent.push(JSON.parse(String(init?.body)));
  return Response.json({ ...sent.at(-1), at: new Date().toISOString() });
}) as typeof fetch;

const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store");
const auth = await import("../src/lib/theme-auth");
const { getRating, setRatingLocal } = await import("../src/lib/ratings/store");
const { RatingModal } = await import("../src/components/ratings/rating-modal");
const film = { itemKey: "tt1", mediaType: "movie" as const, title: "A film" };

/** Opens the window on a rating with a review, does something in it and saves. */
async function change(by: string | undefined, step: (box: HTMLTextAreaElement) => void) {
  localStorage.clear();
  sent = [];
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ activeId: "p2", profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }] }),
  );
  auth.reloadSession(true);
  auth.applyAuthResult({ token: "token-b", user: { id: "b", username: "b", handle: "b" } });
  setRatingLocal({ ...film, score: 9, review: "Long review", updatedAt: 5, by });
  const root = createRoot(document.getElementById("root")!);
  await act(() =>
    root.render(
      <SettingsProvider>
        <RatingModal target={film} onClose={() => {}} />
      </SettingsProvider>,
    ),
  );
  const press = (name: RegExp) =>
    [...document.querySelectorAll("button")]
      .find((b) => name.test(`${b.getAttribute("aria-label") ?? ""}${b.textContent}`))!
      .click();
  await act(async () => press(/^6 \/ 10$/));
  await act(async () => step(document.querySelector("textarea")!));
  await act(async () => {
    press(/^Save changes$/);
    await new Promise((done) => setTimeout(done, 20));
  });
  await act(() => root.unmount());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].score, 6);
  return sent[0].review;
}
const type = (text: string) => (box: HTMLTextAreaElement) => {
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
    box,
    text,
  );
  box.dispatchEvent(new window.Event("input", { bubbles: true }));
};

test("only the score is changed: an old review goes out under nobody's name (BUG 327)", async () => {
  there = [];
  assert.ok(!(await change(undefined, () => {})));
  assert.equal(getRating("tt1")?.review, "Long review");
});

test("only the score is changed: the account keeps the review it has there", async () => {
  there = [{ ...film, score: 8, review: "Own", at: "2020-01-01T00:00:00Z" }];
  assert.equal(await change(undefined, () => {}), "Own");
});

test("one's own review stays, and what is typed or taken out counts", async () => {
  there = [];
  assert.equal(await change("b", () => {}), "Long review");
  assert.equal(await change(undefined, type("Mine now")), "Mine now");
  assert.ok(!(await change("b", type(""))));
});
