#!/bin/zsh
# Runs real code of the iPhone app's pages on this Mac, without a simulator:
#   run.sh LeavingAGameTests [folder with the app's code, to try an older one]
# Files that need nothing of a phone are built as they are. From the big pages cut.py takes only the functions a test is
# about. What they ask of the rest of the app stands in each test's file.
set -e
here=${0:A:h}; name=$1; code=${2:-$here/../..}; code=${code:A}
app=$code/iOS/Harbor
typeset -A files
files=(
  LeavingAGameTests "$app/Core/Sports/SportsAddonSources.swift"
  SavedMangaTests ""
  SetupReachTests "$code/Shared/Setup/PierSetupFilm.swift $code/Shared/Setup/PierSetupContent.swift $code/Shared/Subling/SublingFlow.swift"
  StillBannerTests ""
  LargeTextTests "$app/UI/Studio/StudioCards.swift"
  PlayerTitleTests ""
  PinDotsTests "$(echo $code/Shared/Look/GroundColor.swift(N))"
  SettingsRowTests ""
  SourceRowsTests "$(echo $code/Shared/Languages/{Pattern,SourceOrigin,SourceVoice,LanguageBook}.swift(N))"
  PlayerPanelRowTests ""
  SportsButtonsTests ""
  SportsTextTests "$(echo $code/Shared/Sports/*.swift $app/Core/Sports/{SportsBoardStore,SportsFavorites,SportsScheduleFeeds}.swift $code/Shared/Support/TorrentWords.swift(N))"
  UpdateInBetweenTests ""
  PinPageTests ""
  SmallRowsTests ""
  TimeUpTests ""
  LockPageTests ""
  LastSaveTests "$app/Core/Playback.swift $app/Player/YouTubeScreen.swift"
  WhoseAccountTests "$app/Core/Trackers/TrackerHub.swift $app/Core/Trackers/TrackerOutbox.swift $app/Core/Trackers/TrackerSupport.swift"
  # An older copy of the app has no rule for pasted links yet.
  ServerKeyBackupTests "$(echo $code/Shared/Support/ServerAddress.swift(N))"
  PastedLinkTests "$app/Features/Browse/SearchModel.swift $(echo $code/Shared/Support/TorrentWords.swift(N))"
  FirstPageTests "$code/Shared/Setup/PierSetupFilm.swift $code/Shared/Setup/PierSetupContent.swift $code/Shared/Subling/SublingFlow.swift"
)
(( ${+files[$name]} )) || { echo "no test called $name"; exit 2 }
out=$(mktemp -d); trap 'rm -rf $out' EXIT
python3 $here/cut.py $name $code > $out/Cut.swift
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
xcrun --sdk macosx swiftc -j1 -swift-version 5 -Onone -suppress-warnings -module-name PierMacTests \
  -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
  -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
  $here/main.swift $here/$name.swift $out/Cut.swift ${=files[$name]} -o $out/tests
$out/tests $name
