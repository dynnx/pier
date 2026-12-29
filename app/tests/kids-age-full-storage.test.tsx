// The kids' pages open on a full storage too, also when an old age is still waiting (BUG 102).
import assert from "node:assert/strict";
import test from "node:test";
import { renderElement } from "./helpers/picker-dom.tsx";

const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { useKidsAge } = await import("../src/lib/kids-age.ts");

function Age() {
  return <p>{`for ${useKidsAge().age}`}</p>;
}
/** The helper starts with an empty storage, so the old age is put back just before the page reads it. */
function WithOldAge({ full }: { full: boolean }) {
  if (localStorage.getItem("harbor.kids.age") === null)
    localStorage.setItem("harbor.kids.age", "5");
  noRoom = full;
  return (
    <ProfilesProvider>
      <Age />
    </ProfilesProvider>
  );
}
let noRoom = false;

test("an old age that can't be taken over yet doesn't take the page down", async (t) => {
  const storage = Object.getPrototypeOf(localStorage);
  const save = storage.setItem;
  t.mock.method(storage, "setItem", function (this: Storage, key: string, value: string) {
    if (noRoom) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    save.call(this, key, value);
  });
  const page = await renderElement(<WithOldAge full />);
  assert.match(document.body.textContent ?? "", /for 5/);
  assert.equal(localStorage.getItem("harbor.kids.age.adopted"), null);
  await page.unmount();

  // Once there is room, it is taken over after all.
  noRoom = false;
  const again = await renderElement(<WithOldAge full={false} />);
  assert.equal(localStorage.getItem("harbor.kids.age.adopted"), "1");
  await again.unmount();
});
