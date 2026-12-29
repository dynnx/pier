#!/bin/zsh
# The app's own cast code against a made-up Chromecast on this Mac. CODE=<another copy of apple/> tests that one.
set -e
here=${0:A:h}; code=${CODE:-$here/../../..}
out=$(mktemp -d); trap 'rm -rf $out' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -keyout $out/key.pem -out $out/cert.pem -days 2 -subj /CN=tv 2>/dev/null
cp $here/../main.swift $out/main.swift
frameworks=$(xcrun --sdk macosx --show-sdk-platform-path)/Developer
xcrun --sdk macosx swiftc -j2 -suppress-warnings -swift-version 5 -Onone -module-name PierMacTests \
  -F $frameworks/Library/Frameworks -I $frameworks/usr/lib -L $frameworks/usr/lib \
  -Xlinker -rpath -Xlinker $frameworks/Library/Frameworks -Xlinker -rpath -Xlinker $frameworks/usr/lib \
  $here/*.swift $out/main.swift $code/Shared/Cast/*.swift $code/Shared/Support/ErrorWords.swift ${=SHIMS} -o $out/pier-cast-tests
TV=$here/tv.py CERT=$out/cert.pem CERTKEY=$out/key.pem $out/pier-cast-tests ChromecastAgainTests
