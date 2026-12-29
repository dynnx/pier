#!/bin/zsh
# Runs a few of the iPhone app's real files on this Mac, without a simulator:
# `run.sh` for everything, or `run.sh KidsClockTests CastProgressTests`. CODE=<another copy of apple/> tests that one.
# What those files need of the rest of the app is in Stubs.swift.
set -e
here=${0:A:h}; code=${CODE:-$here/../..}; app=$code/iOS/Harbor
out=$(mktemp -d); trap 'rm -rf $out' EXIT
# The player's file needs mpv, so only the part under this heading is taken.
{ cat $here/Player.txt; awk '/MARK: Progress reporting/,0' $app/Player/PlayerViewModel.swift } > $out/PlayerViewModel.swift
# The room's own code and what it says, without the connection to the others.
{ awk '/^final class TogetherClient/{exit}1' $code/Shared/Together/TogetherClient.swift; cat $here/RoomClient.txt
  awk '/^\/\/\/ A main-run-loop timer/,0' $code/Shared/Together/TogetherClient.swift } > $out/TogetherClient.swift
awk '/^enum SimpleRoomText/{exit}1' $code/Shared/Together/SimpleRoomSocket.swift > $out/TogetherCode.swift
for name in TogetherStore TogetherPlayerSync; do sed '/^import UIKit/d' $app/Core/Together/$name.swift > $out/$name.swift; done
# What another Pier is told to play.
{ echo 'import Foundation'; awk '/^    var castJob/{exit} /^extension PlayerViewModel/{on=1} on' $app/Core/Remote/HarborCastHost.swift; echo '}'
  awk '/^\/\/\/ What the other Harbor is told/{on=1} on; on&&/^}$/{exit}' $code/Shared/Remote/HarborCast.swift } > $out/HarborCastTitle.swift
# The PIN is kept in memory: nothing here touches this Mac's own keychain.
{ awk '/^\/\/\/ One Keychain item/{exit}1' $app/Features/Parental/ParentalStore.swift; cat $here/PinKeychain.txt } > $out/ParentalStore.swift
# How a TMDB list becomes a row.
{ echo 'import Foundation'; awk '/^struct TMDBSource/{on=1} on; on&&/^}$/{exit}' $app/Features/Home/HomeRails.swift
  awk '/^enum HomeTMDB/{on=1} on; on&&/^}$/{exit}' $app/Features/Home/HomeRails.swift } > $out/HomeTMDB.swift
# How Subling's overlay reads a subtitle file.
{ cat $here/Overlay.txt; awk '/^    private func text\(of file/{on=1} on{print} on&&/^    }$/&&decode{exit} /static func decode/{decode=1}' $app/Subling/SublingOverlay.swift
  echo '}' } > $out/SublingOverlay.swift
# What was left on a TV, without the code that talks to one.
{ echo 'import Foundation'; awk '/^\/\/ MARK: - Left on a TV/,0' $code/Shared/Cast/CastStore.swift } > $out/LeftCast.swift
# How the iPhone keeps the tiles of Home, and the line they travel on.
{ echo 'import Foundation'; echo '@MainActor final class HomeRailsStore {'; echo '    private let d: UserDefaults'
  awk '/^    var savedTiles/{on=1} on; on&&/^    }$/{exit}' $app/Features/Home/HomeRails.swift
  echo '    init(_ d: UserDefaults) { self.d = d'; grep -E '^        savedTiles = ' $app/Features/Home/HomeRails.swift; echo '    }'; echo '}'
  echo '@MainActor enum HomeTilesLine { static func line(_ rails: HomeRailsStore) -> LinkLine {'
  awk '/^        func value\(_ key: String, _ read/{on=1} on; on&&/^        }$/{exit}' $app/Core/Remote/LinkSyncTable.swift
  awk '/value\("key\|home\|tiles"/{on=1; sub("value","return value")} on&&/^            }\),$/{print "            })"; exit} on' $app/Core/Remote/LinkSyncTable.swift
  echo '}}' } > $out/HomeTilesLine.swift
# How the Apple TV keeps them.
sed 's/^enum HomeTileStore/@MainActor &/' $code/tvOS/HarborTV/Features/Home/HomeTileStore.swift > $out/HomeTileStore.swift
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -Onone -module-name PierMacTests \
  -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
  -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
  $here/*.swift $app/Features/Kids/KidsGate.swift $app/Features/Kids/KidsCatalog.swift $app/Core/Playback.swift $app/Core/Books/NovelSource.swift \
  $code/Shared/Support/TorrentWords.swift $app/Core/Profiles/PinTries.swift $app/Core/Remote/TVRemoteCasting.swift \
  $code/Shared/Together/TogetherProtocol.swift $code/Shared/Home/HomeTiles.swift $code/Shared/Remote/{LinkSync,LinkHold}.swift \
  $out/*.swift ${=SHIMS} -o $out/pier-mac-tests
# The first one reads the PIN as the app does when it starts.
names=($here/*Tests.swift(:t:r)); names=(PinLengthTests ${names:#PinLengthTests}); [[ $# -gt 0 ]] && names=($@)
$out/pier-mac-tests $names
