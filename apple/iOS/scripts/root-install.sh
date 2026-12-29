#!/bin/zsh
# Puts Pier on your iPhone or iPad. In the public repo this is ./install.sh; the work is done by iOS/install.sh.
#   ./install.sh --help   shows the choices
set -e
cd "${0:A:h}"
# A copy from before the project moved kept your signing choice here. Take it along, so nothing is asked twice.
[ -f Config/Local.xcconfig ] && [ ! -f iOS/Config/Local.xcconfig ] && cp Config/Local.xcconfig iOS/Config/Local.xcconfig
exec ./iOS/install.sh "$@"
