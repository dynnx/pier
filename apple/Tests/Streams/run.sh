#!/bin/zsh
# How both apps read and order sources, on this Mac and without a simulator: the real files of each app, one after the other.
# `run.sh MyLanguagesTests` for one class. The Apple TV's order needs its whole app: SourceOrderTests of Tests/tvOS runs in the simulator.
set -e
here=${0:A:h}; code=${CODE:-$here/../..}
out=$(mktemp -d); trap 'rm -rf $out' EXIT
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
build() {
  xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -Onone -D DEBUG -module-name Harbor \
    -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
    -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
    $out/main.swift $code/Shared/Languages/*.swift $code/Shared/Remote/{LinkSync,LinkHold}.swift $here/../Shared/{MainVoice,MyLanguages,SourceOrigin}Tests.swift $@
}
sed 's/PierMacTests/Harbor/' $here/../Mac/main.swift > $out/main.swift
names=($@); [[ $# -gt 0 ]] || names=(MainVoiceTests MyLanguagesTests SourceOriginTests SourceOrderTests)
app=$code/iOS/Harbor/Core
{ cat $app/Models.swift; echo 'extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }; extension Int64 { var byteString: String { "\(self)" } }' } > $out/Models.swift
build $here/../iOS/SourceOrderTests.swift $out/Models.swift $app/StreamEngine/{StreamCustomFilter,StreamEngine,StreamParser,StreamRegex,StreamScoring,StreamTrust,StreamTypes}.swift -o $out/ios
echo "iPhone"; $out/ios $names
app=$code/tvOS/HarborTV
awk '/^struct StreamCustomFilter/{on=1} /^}/{if(on){print;exit}} BEGIN{print "import Foundation"} on' $app/Services/Streams/StreamSettings.swift > $out/Filter.swift
awk '/^struct PlaybackRequest/{off=1} !off; /^}/{off=0}' $app/Core/Models/Models.swift > $out/Models.swift
echo 'enum ParentalGate { static let isActive = false }' >> $out/Filter.swift
build $out/Filter.swift $out/Models.swift $app/Services/Streams/{StreamParser,StreamParserLanguages,StreamModels,StreamRx,StreamTitleParser,StreamAnimeFilename,StreamCacheFlags}.swift -o $out/tvos
echo "Apple TV"; $out/tvos ${names:#SourceOrderTests}
