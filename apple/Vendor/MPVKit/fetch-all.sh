#!/bin/zsh
# Gets the player libraries for both apps (run once after a fresh checkout; Xcode cannot build without them).
#   iPhone: the LGPL iOS subset of MPVKit 1.0.0 (artifacts.tsv)      -> Frameworks/
#   Apple TV: MPVKit 1.1.0-n9.0.2 for the 8 libraries that differ (artifacts-tvos.tsv) -> tvos/
# Then combine.py puts the Apple TV slices of those 8 into Frameworks/, so each app links exactly the
# player it shipped with before the merge. The other 20 libraries are the same file in both versions.
set -e
cd "$(dirname "$0")"
mkdir -p zips Frameworks tvos
tr "\t" "\n" < artifacts.tsv | xargs -n 3 -P 10 ./fetch.sh
tr "\t" "\n" < artifacts-tvos.tsv | xargs -n 3 -P 8 sh -c './fetch.sh "$0" "$1" "$2" tvos'
python3 -I combine.py "$PWD"
