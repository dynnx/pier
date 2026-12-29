#!/bin/zsh
# Puts Pier on your Apple TV. In the public repo this is ./install.sh; the work is done by tvOS/install.sh.
#   ./install.sh --help   shows the choices
set -e
cd "${0:A:h}"
# A copy from before the project moved kept your signing choice here. Take it along, so nothing is asked twice.
[ -f Config/Local.xcconfig ] && [ ! -f tvOS/Config/Local.xcconfig ] && cp Config/Local.xcconfig tvOS/Config/Local.xcconfig
exec ./tvOS/install.sh "$@"
