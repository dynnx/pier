#!/bin/zsh
# The Apple TV's sync book and the saving of its library, as real app code on this Mac, without a simulator, on a small disk of its own.
# CODE=<another copy of apple/> tests that one.
set -e
here=${0:A:h}; code=${CODE:-$here/../../..}; app=$code/tvOS/HarborTV
out=$(mktemp -d); trap 'hdiutil detach -quiet $out/disk 2>/dev/null; rm -rf $out; defaults delete tvbook-$$ 2>/dev/null; true' EXIT
cat > $out/main.swift <<'END'
import XCTest
setvbuf(stdout, nil, _IONBF, 0)
let suite = XCTestSuite(forTestCaseClass: TVBookTests.self)
suite.run()
exit(suite.testRun!.executionCount > 0 && suite.testRun!.hasSucceeded ? 0 : 1)
END
{ echo import Foundation; echo import os
  sed -n '/^enum LibraryFile {/,/^}/p' $app/Services/Stremio/LibraryStore.swift
  sed -n '/^final class DiskCache/,/^}/p' $app/Core/Net/HTTP.swift
  echo '@MainActor final class LibraryStore: LibraryBase { static let shared = LibraryStore()'
  sed -n '/^    func saveNow() {/,/^    private func tellSaved/p' $app/Services/Stremio/LibraryStore.swift | sed 's/@ObservationIgnored //'
  sed -n '/^    private func tellSaved/,/^    }/p' $app/Services/Stremio/LibraryStore.swift | tail -n +2; echo '}'
  echo '@MainActor final class RemoteSync { static let shared = RemoteSync(); static var profile: String { AppSettings.shared.activeProfileID }'
  echo '  static let secrets = Secrets(); let choices = LinkTable([LinkSyncTable.line, LinkSyncTable.watch]); var books: (profile: String, choices: LinkBook, sealed: LinkBook)?'
  echo '  struct Secrets { func read(_: String) -> String? { nil }; func write(_: String, _: String) {}; func clear(_: String) {} }'
  sed -n '/MARK: The books/,/private func changeProfile/p' $app/Services/Remote/RemoteSync.swift | sed -e '$d' -e 's/private func/func/' -e 's/private static func/static func/'
  echo '  var switchedAt = Date(), looking: Task<Void, Never>?, settled: String?; static let profileSettles = 1.5'
  sed -n -e '/MARK: Changes here/,/What came in for the title/p' -e '/^    private func retry/,/^    }/p' $app/Services/Remote/RemoteSync.swift | sed '/What came in for the title/d'; echo '}'
} > $out/Pieces.swift
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -enable-bare-slash-regex -Onone -module-name Harbor \
  -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
  -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
  $out/main.swift $here/{Stubs,TVBookTests}.swift $out/Pieces.swift $code/Shared/Remote/{LinkSync,LinkHold}.swift -o $out/tvbook-$$
hdiutil create -quiet -size 12m -fs HFS+ -volname PierTVBook $out/disk.dmg
mkdir $out/disk; hdiutil attach -quiet -nobrowse -mountpoint $out/disk $out/disk.dmg
SMALL_DISK=1 CFFIXED_USER_HOME=$out/disk $out/tvbook-$$
