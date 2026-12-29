#!/bin/zsh
# What is in the Apple TV's backup file, made with the app's own code on this Mac, without a simulator.
# CODE=<another copy of apple/> tests that one.
set -e
here=${0:A:h}; code=${CODE:-$here/../../..}; app=$code/tvOS/HarborTV; store=$app/Core/Store; out=$(mktemp -d); trap 'rm -rf $out' EXIT
cat > $out/main.swift <<'END'
import XCTest
setvbuf(stdout, nil, _IONBF, 0)
let suite = XCTestSuite(forTestCaseClass: ServerKeyBackupTVTests.self)
suite.run()
print("\(suite.testRun!.executionCount) tests, \(suite.testRun!.totalFailureCount) failures")
exit(suite.testRun!.executionCount > 0 && suite.testRun!.hasSucceeded ? 0 : 1)
END
# The file itself, word for word, without putting one in place.
{ echo 'import CryptoKit\nimport Foundation'
  # The server's address in the settings: its row and its connection test.
  awk '/^struct SettingsValueSpec /{on=1} on && /^    var route: /{print "}"; exit} on' $app/Features/Settings/SettingsValueEditor.swift
  echo '@MainActor extension SettingsDebridSection {'; awk '/^    static var serverSpec: /{on=1} on; on && /^    }$/{exit}' $app/Features/Settings/SettingsDebridSection.swift; echo '}'
  awk '/^struct HarborBackup: /{on=1} on && /^    \/\/\/ Puts the backup in place/{cut=1} on && !cut; cut && /^    }$/{cut=0} on && /^}$/{exit}' $store/HarborBackup.swift
} > $out/Pieces.swift
rule=($code/Shared/Support/ServerAddress.swift(N))   # an older copy of the app has none
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -Onone -module-name Harbor \
  -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
  -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
  $out/main.swift $here/ServerKeyBackupTVTests.swift $out/Pieces.swift $rule -o $out/tvbackup
$out/tvbackup
