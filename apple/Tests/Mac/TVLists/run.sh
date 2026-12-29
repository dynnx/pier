#!/bin/zsh
# The Apple TV's own lists, their settings and their sync, as real app code on this Mac, without a simulator.
# CODE=<another copy of apple/> tests that one. ONLY=<a test's name>.
set -e
here=${0:A:h}; code=${CODE:-$here/../../..}; app=$code/tvOS/HarborTV
out=$(mktemp -d); trap 'rm -rf $out; defaults delete tvlists-$$ 2>/dev/null; true' EXIT
cat > $out/main.swift <<'END'
import XCTest
setvbuf(stdout, nil, _IONBF, 0)
let suite = XCTestSuite(forTestCaseClass: TVListsTests.self), all = XCTestSuite(name: "TVLists")
for test in suite.tests { let only = ProcessInfo.processInfo.environment["ONLY"] ?? ""; if only.isEmpty || test.name.contains(only + "]") { all.addTest(test) } }
all.run()
exit(all.testRun!.executionCount > 0 && all.testRun!.hasSucceeded ? 0 : 1)
END
{ echo import Foundation; echo import Observation
  sed -n '/^final class DiskCache/,/^}/p' $app/Core/Net/HTTP.swift
  sed -n -e '/^enum MediaType/,/^}/p' -e '/^struct MediaItem/,/^}/p' $app/Core/Models/Models.swift
  sed -e 's/Bundle.main.bundleIdentifier ?? ""/ProcessInfo.processInfo.processName/' -e '/^import/d' $app/Core/Store/CustomListsStore.swift
  echo '@MainActor enum LinkSyncTable {'; echo '    private static func tail(_ key: String) -> String { String(key[key.index(after: key.firstIndex(of: "|")!)...]) }'
  sed -n '/^    private static func isTitle/,/^    private static func milliseconds/p' $app/Services/Remote/LinkSyncTable.swift | sed '$d'
  sed -n '/^        func row(_ item: MediaItem)/,/^        }/p' $app/Services/Remote/LinkSyncTable.swift | sed 's/^        func/        static func/'
  echo '    static var list: LinkLine {'
  sed -n '/^            LinkLine(key: "list|"/,/^            LinkLine(key: "watchlist|"/p' $app/Services/Remote/LinkSyncTable.swift | sed -e '$d' -e 's/\.defaultsKey\]),$/.defaultsKey])/'
  echo '    }'; echo '}'
} > $out/Pieces.swift
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -enable-bare-slash-regex -O -module-name Harbor \
  -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
  -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
  $out/main.swift $here/{Stubs,TVListsTests}.swift $out/Pieces.swift $code/Shared/Remote/{LinkSync,LinkHold}.swift -o $out/tvlists-$$
mkdir $out/home; CFFIXED_USER_HOME=$out/home $out/tvlists-$$ & tests=$!
# Never more than 4 GB of this Mac's memory.
while kill -0 $tests 2>/dev/null; do
  sleep 2
  kilobytes=$(ps -o rss= -p $tests || echo 0)
  if (( kilobytes > 4194304 )); then echo "more than 4 GB, stopped"; kill -9 $tests; fi
done
wait $tests
