#!/bin/zsh
# The library on a full disk, the sync book beside it, and the iPhone's sports reminders, as real app files on this Mac, without a simulator:
# `run.sh` for all, `run.sh library`, `run.sh book` or `run.sh sports` for one. CODE=<another copy of apple/> tests that one.
set -e; setopt extendedglob
here=${0:A:h}; tests=$here/../..; code=${CODE:-$here/../../..}; app=$code/iOS/Harbor
out=$(mktemp -d); trap 'for name in disk book; do hdiutil detach -quiet $out/$name 2>/dev/null; done; rm -rf $out; for name in library book sports; do defaults delete $name-$$ 2>/dev/null; done; true' EXIT
# macOS keeps the settings of a program by its name, in the real home folder too: a name of its own keeps two runs apart.
sed 's/PierMacTests/Harbor/' $here/../main.swift > $out/main.swift
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
build() {
  local name=$1; shift
  xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -enable-bare-slash-regex -Onone -module-name Harbor \
    -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
    -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
    $out/main.swift "$@" ${=SHIMS} -o $out/$name
}
if [[ ${1:-library} = library ]]; then
  sed '/^import UIKit/d' $app/Core/StorageRestore.swift > $out/StorageRestore.swift
  sed '/^import UIKit/d' $app/Core/LibraryStore.swift > $out/LibraryStore.swift
  { echo import Foundation; sed -n '/^enum LinkValue/,/^}/p' $code/Shared/Remote/LinkSync.swift; sed -n -e '/^struct MediaRef/,/^}/p' -e '/^protocol PlaybackReporting/,/^}/p' $app/Core/Playback.swift; } > $out/Pieces.swift
  build library-$$ $here/{FullPhoneTests,LibrarySavesTests,OrderedSavesTests,LibraryStubs}.swift $out/{StorageRestore,LibraryStore,Pieces}.swift $app/Core/Profiles/ProfileSpace.swift \
    $app/Core/{Support,LibraryTicks,LibraryTwins,WatchSyncRules,StremioChange,Models}.swift $code/Shared/Remote/WatchedTicks.swift
  hdiutil create -quiet -size 12m -fs HFS+ -volname PierSmall $out/small.dmg
  mkdir $out/disk; hdiutil attach -quiet -nobrowse -mountpoint $out/disk $out/small.dmg
  SMALL_DISK=1 CFFIXED_USER_HOME=$out/disk $out/library-$$ FullPhoneTests LibrarySavesTests OrderedSavesTests
fi
if [[ ${1:-book} = book ]]; then
  for file in StorageRestore LibraryStore; do sed '/^import UIKit/d' $app/Core/$file.swift > $out/$file.swift; done
  table=$app/Core/Remote/LinkSyncTable.swift
  { echo import Foundation; echo '@MainActor enum LinkSyncTable {'
    sed -n -e '/static func tail(/p' -e '/static func parts(/p' -e '/MARK: Lists, the watchlist/,/MARK: Themes/p' $table | sed 's/private static var titleLines/static var titleLines/'; echo '}'
    echo '@MainActor extension LinkLine {'; sed -n '/^    func fed(/,/^    }/p' $table; echo '}'
    echo '@MainActor final class LinkCenter { static let shared = LinkCenter(); let choices = LinkTable(LinkSyncTable.titleLines), sealed = LinkTable([]); var space = ProfileSpace.current; var books: (choices: LinkBook, sealed: LinkBook)?'
    sed -n -e '/static let bookFile/p' -e '/MARK: The books/,/The stores are someone else/p' $app/Core/Remote/LinkCenter.swift | sed 's/private func/func/'; echo '}'
    sed -n -e '/^struct MediaRef/,/^}/p' -e '/^protocol PlaybackReporting/,/^}/p' $app/Core/Playback.swift; } > $out/Pieces.swift
  sed -e '/class LinkCenter/,/^}/d' -e '/enum LinkSync /d' $here/LibraryStubs.swift > $out/LibraryStubs.swift
  build book-$$ $here/{BookTests,BookStubs}.swift $out/{StorageRestore,LibraryStore,Pieces,LibraryStubs}.swift $app/Core/Profiles/ProfileSpace.swift \
    $app/Core/{Support,LibraryTicks,LibraryTwins,WatchSyncRules,StremioChange,Models}.swift $code/Shared/Remote/{LinkSync,LinkHold,WatchedTicks}.swift
  hdiutil create -quiet -size 12m -fs HFS+ -volname PierBook $out/book.dmg
  mkdir $out/book; hdiutil attach -quiet -nobrowse -mountpoint $out/book $out/book.dmg
  SMALL_DISK=1 CFFIXED_USER_HOME=$out/book $out/book-$$ BookTests
fi
if [[ ${1:-sports} = sports ]]; then
  sed '/^@MainActor/,/^}/d' $code/Shared/Sports/SportsHome.swift > $out/SportsHome.swift  # without the page's store
  perl -0pe 's/\@MainActor\nenum SportsLiveTV.*?\n\}\n//s' $app/Core/Sports/SportsPlatform.swift > $out/SportsPlatform.swift  # without live TV
  build sports-$$ $here/SportsStubs.swift $tests/iOS/{SportsAlertQueueTests,EsportsAlertsTests}.swift $out/Sports{Home,Platform}.swift $code/Shared/Sports/*~*SportsHome.swift \
    $app/Core/Sports/{SportsBoardStore,SportsFavorites,SportsScheduleFeeds}.swift $app/Features/Sports/{SportsReminders,SportsReminderMenu}.swift $code/Shared/Support/TorrentWords.swift
  mkdir $out/home; CFFIXED_USER_HOME=$out/home $out/sports-$$ SportsAlertQueueTests EsportsAlertsTests
fi
