// BUG 638 and 643: keys and sign-ins stay out of the backup Android makes by itself.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const app = join(import.meta.dirname, "..");
const read = (path) => readFileSync(join(app, path), "utf8").replace(/<!--[\s\S]*?-->/g, "");
const rules = (path) => read(`android-tv/res/xml/${path}.xml`);
const included = (text) =>
  [...text.matchAll(/<include domain="root" path="([^"]+)" \/>/g)].map(([, path]) => path);
const within = (text, tag) => text.split(`<${tag}>`)[1].split(`</${tag}>`)[0];

test("only the file without keys is backed up, on old and new Android, to the cloud and to a new device", () => {
  const written = /with_file_name\("([^"]+)"\), &content/.exec(
    read("src-tauri/src/settings_store.rs"),
  )[1];
  // One <include> leaves out everything that is not named.
  assert.deepEqual(included(rules("backup_rules")), [written]);
  const fresh = rules("data_extraction_rules");
  for (const way of ["cloud-backup", "device-transfer"])
    assert.deepEqual(included(within(fresh, way)), [written], way);
});

test("the app's manifest names both lists, also when it is made ready twice", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pier-android-backup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(app, "android-tv"), join(root, "android-tv"), { recursive: true });
  const main = join(root, "src-tauri/gen/android/app/src/main");
  mkdirSync(join(main, "res/values"), { recursive: true });
  writeFileSync(
    join(main, "res/values/strings.xml"),
    '<resources><string name="app_name">Pier</string></resources>',
  );
  const manifest = join(main, "AndroidManifest.xml");
  writeFileSync(
    manifest,
    `<manifest>
    <application
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:theme="@style/Theme.harbor">
        <activity
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"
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
  writeFileSync(join(main, "../../../build.gradle.kts"), "kotlin-gradle-plugin:1.9.25\n");
  writeFileSync(
    join(main, "../../build.gradle.kts"),
    '        getByName("release") {\n        }\ndependencies {\n}\n',
  );
  for (let i = 0; i < 2; i++) {
    const run = spawnSync(process.execPath, [join(root, "android-tv/apply.mjs")]);
    assert.equal(run.status, 0, String(run.stderr));
    const text = readFileSync(manifest, "utf8");
    assert.equal(text.split('android:fullBackupContent="@xml/backup_rules"').length, 2);
    assert.equal(text.split('android:dataExtractionRules="@xml/data_extraction_rules"').length, 2);
  }
  for (const name of ["backup_rules", "data_extraction_rules"])
    assert.ok(readFileSync(join(main, `res/xml/${name}.xml`), "utf8"));
});
