import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync, readdirSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/* "What's new" is only in Pier Beta. This is the normal Pier, where nothing says it is the beta. */

const src = decodeURIComponent(new URL("../src/", import.meta.url).pathname);
const sources = (readdirSync(src, { recursive: true }) as string[]).filter(
  (file) => /\.tsx?$/.test(file) && !file.includes("i18n/locales/"),
);

test("nothing of it is drawn or opened", async () => {
  const gate = (await import("../src/lib/whats-new/beta-only.tsx")) as Record<string, unknown>;
  for (const name of ["WhatsNewButton", "WhatsNewSection", "WhatsNewView"])
    assert.equal(
      renderToStaticMarkup(
        createElement(gate[name] as ComponentType<{ active: boolean }>, { active: true }),
      ),
      "",
      name,
    );
  const { openable } = gate as { openable: (view: string) => string };
  assert.equal(openable("whats-new"), "home");
  assert.equal(openable("music"), "music");
});

test("its button, page, pictures and switch are only reached through the one gate", () => {
  const inside =
    /^(lib\/whats-new\/|views\/whats-new\.tsx|views\/settings\/whats-new-|components\/whats-new)/;
  for (const file of sources) {
    if (inside.test(file)) continue;
    for (const [, from] of readFileSync(src + file, "utf8").matchAll(
      /(?:from |import\()"([^"]*whats-new[^"]*)"/g,
    ))
      assert.equal(from, "@/lib/whats-new/beta-only", file);
  }
  const gate = readFileSync(`${src}lib/whats-new/beta-only.tsx`, "utf8");
  assert.deepEqual(
    [...gate.matchAll(/^import .* from "(.*)";/gm)].map(([, from]) => from),
    ["react", "@/lib/pier-beta", "./seen"],
  );
});

test("Settings search doesn't know it", async () => {
  const { useNavSearch } = await import("../src/views/settings/nav.tsx");
  const found = (text: string) => {
    let labels: string[] = [];
    renderToStaticMarkup(
      createElement(() => {
        labels = (useNavSearch(text).optionMatches ?? []).map((option) => option.label);
        return null;
      }),
    );
    return labels;
  };
  assert.ok(found("backup").includes("Backup & restore"));
  for (const text of ["what's new", "whats new", "new features", "gift", "whatsNew"])
    assert.ok(!found(text).includes("whatsNew.title"), text);
});

test("the settings, which sync and are backed up, have nothing of it", async () => {
  const { DEFAULT, NEW_INSTALL } = await import("../src/lib/settings/defaults.ts");
  const { loadStoredSettings } = await import("../src/lib/settings/load.ts");
  const names = [DEFAULT, NEW_INSTALL, loadStoredSettings()].flatMap((one) => Object.keys(one));
  assert.deepEqual(
    names.filter((name) => /whats/i.test(name)),
    [],
  );
  // What Beta remembers stays in a place of its own, and normal Pier writes nothing there.
  const { readSeen } = (await import("../src/lib/whats-new/seen.ts")) as {
    readSeen: () => unknown;
  };
  await import("../src/lib/whats-new/beta-only.tsx");
  readSeen();
  assert.equal(localStorage.getItem("pier.whats-new"), null);
});
