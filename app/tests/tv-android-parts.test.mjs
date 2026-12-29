import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const parts = join(import.meta.dirname, "../android-tv");
const CHANGES =
  "orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode";

/** The pieces of a freshly generated Tauri project that apply.mjs edits. */
function project(t, changes = CHANGES) {
  const root = mkdtempSync(join(tmpdir(), "pier-android-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(parts, join(root, "android-tv"), { recursive: true });
  const app = join(root, "src-tauri/gen/android/app");
  mkdirSync(join(app, "src/main/res/values"), { recursive: true });
  const manifest = join(app, "src/main/AndroidManifest.xml");
  writeFileSync(
    join(app, "src/main/res/values/strings.xml"),
    '<resources><string name="app_name">Harbor</string></resources>',
  );
  writeFileSync(
    manifest,
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:theme="@style/Theme.harbor">
        <activity
            android:configChanges="${changes}"
            android:launchMode="singleTask"
            android:name=".MainActivity">
        </activity>

        <provider
          android:name="androidx.core.content.FileProvider">
        </provider>
    </application>
</manifest>
`,
  );
  writeFileSync(
    join(app, "../build.gradle.kts"),
    'classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:1.9.25")\n',
  );
  writeFileSync(
    join(app, "build.gradle.kts"),
    '        getByName("release") {\n        }\ndependencies {\n}\n',
  );
  const apply = () =>
    spawnSync(process.execPath, [join(root, "android-tv/apply.mjs")], { encoding: "utf8" });
  return { apply, read: () => readFileSync(manifest, "utf8") };
}

test("a controller, another text size or another picture mode does not restart the TV app", (t) => {
  const p = project(t);
  const first = p.apply();
  assert.equal(first.status, 0, first.stderr);
  const once = p.read();
  const named = /android:configChanges="([^"]*)"/.exec(once)[1].split("|");
  for (const one of [
    ...CHANGES.split("|"),
    "navigation",
    "touchscreen",
    "density",
    "fontScale",
    "layoutDirection",
    "colorMode",
  ])
    assert.ok(named.includes(one), one);
  assert.equal(new Set(named).size, named.length, "none twice");
  assert.equal(p.apply().status, 0);
  assert.equal(p.read(), once, "a second run changes nothing");
});

test("the build stops when Tauri writes that line differently", (t) => {
  const p = project(t, "orientation|keyboard");
  const answer = p.apply();
  assert.notEqual(answer.status, 0);
  assert.match(answer.stderr, /configChanges/);
});
