// Nothing of Subling is on screen or loads until this person chooses it.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { act, chosen, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";

Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  disconnect() {}
}
Object.assign(globalThis, { MutationObserver: Watcher, ResizeObserver: Watcher });
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { useAvailableNavItems } = await import("../src/chrome/nav-items.tsx");
const { SublingEngine } = await import("../src/components/subling/subling-engine.tsx");
const { startSublingEngine } = await import("../src/lib/subling/state.ts");
const { ExtraControl } = await import("../src/components/player/transport/extra-controls.tsx");
after(() => setTimeout(() => process.exit(), 100));

const Button = ({ ariaLabel }: { ariaLabel?: string }) => (
  <button type="button" data-player-button aria-label={ariaLabel} />
);
function Pier() {
  return (
    <>
      <SettingsProfileBridge />
      <SublingEngine />
      <nav>
        {useAvailableNavItems().map(({ id }) => (
          <a key={id} data-page={id} />
        ))}
      </nav>
      <ExtraControl id="subling" ctx={{ Button: Button as never, iconSize: 20 }} />
    </>
  );
}
const seen = () => ({
  page: !!document.querySelector('[data-page="subling"]'),
  button: !!document.querySelector("[data-player-button]"),
  loaded: !!document.querySelector('iframe[title="Subling"]'),
});
const NOTHING = { page: false, button: false, loaded: false };
const ALL = { page: true, button: true, loaded: true };

test("somebody added to a Pier with Subling sees nothing of it until they choose it", async () => {
  twoPeople("Pier");
  const close = await mount(<Pier />);
  try {
    let id = "";
    await act(async () => {
      id = now.createProfile({ name: "New", color: "#fff" } as never).id;
    });
    await act(async () => void now.selectProfile(id));
    await wait();
    assert.equal(now.activeId, id);
    await act(async () => startSublingEngine());
    assert.deepEqual(seen(), NOTHING);
    await act(async () => void now.selectProfile("alex"));
    await wait();
    assert.deepEqual(seen(), ALL);
    await act(async () => void now.selectProfile(id));
    await wait();
    assert.deepEqual(seen(), NOTHING);
    await act(async () => chosen.update({ sublingInPlayer: true }));
    assert.deepEqual(seen(), ALL);
  } finally {
    await close();
  }
});
