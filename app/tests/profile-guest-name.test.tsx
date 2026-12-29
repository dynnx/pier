import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");

let name: string | undefined;
function Page() {
  name = useProfiles().activeProfile?.name;
  return null;
}
async function open(): Promise<string | undefined> {
  const root = createRoot(document.getElementById("root")!);
  await React.act(async () =>
    root.render(
      <ProfilesProvider>
        <Page />
      </ProfilesProvider>,
    ),
  );
  await React.act(async () => root.unmount());
  return name;
}
test("a guest keeps their number each time Pier opens, until there is a real name", async () => {
  localStorage.clear();
  const first = await open();
  assert.match(first ?? "", /^Guest \d+$/);
  assert.equal(await open(), first);
  assert.equal(await open(), first);
  localStorage.setItem("harbor.together.name", "Robin");
  assert.equal(await open(), "Robin");
});
