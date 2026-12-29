import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { loadErrorText } = await import("../src/lib/load-error.ts");
const { useStoreThemes } =
  await import("../src/views/settings/theme-panel/custom-themes-section/community-store/use-store-themes.ts");

test("a lost connection says what to do, a reason worth reading stays", () => {
  const plain = "Check your connection and try again.";
  for (const raw of [
    new TypeError("Failed to fetch"),
    new TypeError("Load failed"),
    "error sending request for url (https://demo.invalid/)",
    new DOMException("harbor_fetch exceeded deadline", "TimeoutError"),
  ])
    assert.equal(loadErrorText(raw, "Other"), plain);
  assert.equal(
    loadErrorText(new Error("Your TorBox plan has ended"), "Other"),
    "Your TorBox plan has ended",
  );
  assert.equal(loadErrorText(undefined, "Other"), "Other");
});

test("every system's words for a lost connection are understood (BUG 94)", () => {
  for (const raw of [
    "fetch failed",
    "Connection refused (os error 61)",
    "connection reset by peer",
    "A server with the specified hostname could not be found.",
    "The Internet connection appears to be offline.",
    "The network connection was lost.",
    "Could not connect to the server.",
    "failed to lookup address information: nodename nor servname provided, or not known",
    "No such host is known. (os error 11001)",
    "No connection could be made because the target machine actively refused it. (os error 10061)",
    "getaddrinfo ENOTFOUND demo.invalid",
    "net::ERR_INTERNET_DISCONNECTED",
  ])
    assert.equal(
      loadErrorText(new Error(raw), "Other"),
      "Check your connection and try again.",
      raw,
    );
  // The server was there and said something, so the connection is not the reason.
  for (const said of [
    "TorBox HTTP 503",
    "Metadata fetch failed: 404",
    "Your account was refused",
    "No host with that name in your list",
    "Could not load TorBox cloud",
  ])
    assert.equal(loadErrorText(new Error(said), "Other"), said);
});

test("the shared themes say so too, and load when the connection is back", async (t) => {
  let down = true;
  t.mock.method(globalThis, "fetch", async () => {
    if (down) throw new TypeError("Failed to fetch");
    return Response.json({ themes: [] });
  });
  let now: ReturnType<typeof useStoreThemes>;
  function Page() {
    now = useStoreThemes();
    return null;
  }
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const page = await renderElement(<Page />);
  try {
    await settle();
    assert.equal(now!.error, "Check your connection and try again.");
    down = false;
    await act(() => void window.dispatchEvent(new window.Event("online")));
    await settle();
    assert.equal(now!.error, null);
    assert.ok(now!.data);
  } finally {
    await page.unmount();
  }
});
