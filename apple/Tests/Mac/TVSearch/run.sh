#!/bin/zsh
# What the Apple TV's search fields ask of others, as real app code on this Mac, without a simulator and without a connection.
# CODE=<another copy of apple/> tests that one.
set -e
here=${0:A:h}; code=${CODE:-$here/../../..}; app=$code/tvOS/HarborTV; out=$(mktemp -d); trap 'rm -rf $out' EXIT
cat > $out/main.swift <<'END'
import XCTest
setvbuf(stdout, nil, _IONBF, 0)
let suite = XCTestSuite(forTestCaseClass: PastedLinkTVTests.self)
suite.run()
print("\(suite.testRun!.executionCount) tests, \(suite.testRun!.totalFailureCount) failures")
exit(suite.testRun!.executionCount > 0 && suite.testRun!.hasSucceeded ? 0 : 1)
END
# One function of a type, word for word.
part() { echo "extension $1 {"; awk -v s="    $3" 'index($0,s)==1{on=1} on; on&&/^    }$/{exit}' $app/$2 | sed 's/^    private /    /'; echo '}' }
{ echo import Foundation
  for type in 'enum SearchText' 'struct SearchDeduper' 'struct SearchTitleAnswer'; do sed -n "/^$type/,/^}/p" $app/Features/Search/SearchSources.swift; done
  part AddonClient Services/Stremio/AddonClient.swift 'static func search(query'
  part CinemetaClient Services/Metadata/CinemetaClient.swift 'static func search(_ type'
  part TMDBClient Services/Metadata/TMDBEndpoints.swift 'func searchMulti('
  part TMDBClient Services/Metadata/TMDBEndpoints.swift 'func searchPeople('
  part KitsuClient Services/Anime/KitsuClient.swift 'static func search(_ text'
  part AnimeCatalog Services/Anime/AnimeRail.swift 'static func search(_ text'
  part MangaCatalog Services/Manga/MangaCatalog.swift 'static func search(_ query'
  part MangaDirectory Services/Manga/MangaDirectory.swift 'static func search(_ text'
  part Comics Services/Manga/Comics.swift 'static func search(_ text' | sed 's/^    static func/    @MainActor &/'
  part MangaUpdatesClient Services/Manga/MangaUpdatesClient.swift 'static func search(_ query'
  part AniListAPI Services/Integrations/AniList/AniListEntry.swift 'static func search(_ text'
  part BookLibrary Services/Books/BookLibrary.swift 'private static func find('
  part MediaServerStore Services/Integrations/MediaServer/MediaServerStore.swift 'nonisolated static func search('
  part AudiobookshelfClient Services/OwnServers/AudiobookshelfClient.swift 'func search('
  part AddonCatalogIndex Services/Stremio/AddonCatalogIndex.swift 'static func search(query'
  part BookServerPage Features/Books/BooksRoomView.swift 'private func search()'
  part NovelPage Features/Books/NovelViews.swift 'private func more()'
} > $out/Pieces.swift
rule=($code/Shared/Support/TorrentWords.swift(N))   # an older copy of the app has none
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -Onone -module-name Harbor \
  -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
  -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
  $out/main.swift $here/{Stubs,PastedLinkTVTests}.swift $out/Pieces.swift $app/Features/Search/SearchRoomModel.swift $rule -o $out/tvsearch
$out/tvsearch
