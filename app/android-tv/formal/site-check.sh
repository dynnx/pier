#!/bin/sh
# Plays videos from two made-up sites with the real HarborPlayer.kt on an Android device or
# emulator, and looks at which site was sent the sign-in. Nothing outside the device is asked,
# and the videos have no sound. Needs ffmpeg and what the Android build downloaded.
#   android-tv/formal/site-check.sh <device, from "adb devices"> [another java folder]
#   android-tv/formal/site-check.sh build [another java folder]     only build it
set -e
cd "$(dirname "$0")"
device=$1
code=$(cd "${2:-../java}" && pwd)
v=2.2.20
sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}
tools=$(ls -d "$sdk"/build-tools/* | tail -1)
android=$(ls "$sdk"/platforms/*/android.jar | tail -1)
jars=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
one() { find "$jars" -name "$1" | sort | tail -1; }
need() { found=$(one "$1"); [ -n "$found" ] || { echo "missing $1: build the Android app once" >&2; exit 2; }; echo "$found"; }
java=${JAVA_HOME:+$JAVA_HOME/bin/}java
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
mkdir "$out/lib" "$out/classes" "$out/dex" "$out/assets"

kotlin=""
for j in "kotlin-compiler-embeddable-$v.jar" "kotlin-stdlib-$v.jar" "kotlin-script-runtime-$v.jar" \
  "kotlin-daemon-embeddable-$v.jar" "kotlin-reflect-1.6.10.jar" "kotlinx-coroutines-core-jvm-1.8.0.jar" "annotations-13.0.jar"; do
  kotlin="$kotlin:$(need "$j")"
done
for a in common container database datasource decoder exoplayer exoplayer-hls extractor; do
  unzip -qp "$(need "media3-$a-1.*.aar")" classes.jar > "$out/lib/$a.jar"
done
unzip -qp "$(need "annotation-experimental-*.aar")" classes.jar > "$out/lib/experimental.jar"
for j in "guava-*-android.jar" "failureaccess-*.jar" "annotation-jvm-*.jar" "collection-jvm-*.jar" "kotlin-stdlib-$v.jar"; do
  cp "$(need "$j")" "$out/lib/"
done
path=$android; for j in "$out"/lib/*.jar; do path="$path:$j"; done

site=""; for f in SiteHttp SiteDataSource; do [ ! -f "$code/$f.kt" ] || site="$site $code/$f.kt"; done
"$java" -cp "${kotlin#:}" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -nowarn -jvm-target 17 \
  -cp "$path" -d "$out/classes" "$code/HarborPlayer.kt" "$code/ReadAhead.kt" "$code/ReadAheadSource.kt" $site \
  SiteCheck.kt SiteCheckStubs.kt SiteCheckWebkit.kt
"$tools/d8" --min-api 26 --lib "$android" --output "$out/dex" $(find "$out/classes" -name "*.class" | sed 's/.*/"&"/' | tr '\n' ' ' | tr -d '"') "$out"/lib/*.jar

(
  cd "$out/assets"
  ffmpeg -v error -nostdin -f lavfi -i testsrc=s=320x180:r=15:d=4 -an -pix_fmt yuv420p -g 15 -movflags +faststart film.mp4
  head -c 16 /dev/zero | tr '\0' k > the.key
  printf 'OTHER/the.key\nthe.key\n' > keys
  ffmpeg -v error -nostdin -i film.mp4 -c copy -hls_time 2 -hls_playlist_type vod -hls_key_info_file keys \
    -hls_base_url OTHER/ -hls_segment_filename 'piece%d.ts' pieces.m3u8
  printf 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n00:00.000 --> 00:03.000\nHello\n' > words.vtt
  printf '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:4,\nOTHER/words.vtt\n#EXT-X-ENDLIST\n' > words.m3u8
  printf '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",AUTOSELECT=YES,DEFAULT=YES,URI="words.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=300000,CODECS="avc1.64000c",SUBTITLES="s"\npieces.m3u8\n' > list.m3u8
  rm keys
)
cat > "$out/AndroidManifest.xml" <<'X'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="app.harbor.sitecheck">
  <uses-permission android:name="android.permission.INTERNET"/>
  <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/>
  <application android:usesCleartextTraffic="true" android:hasCode="true">
    <activity android:name="app.harbor.MainActivity" android:exported="true"/>
  </application>
</manifest>
X
"$tools/aapt2" link -o "$out/a.apk" -I "$android" --manifest "$out/AndroidManifest.xml" -A "$out/assets" \
  --min-sdk-version 26 --target-sdk-version 36
(cd "$out/dex" && zip -q ../a.apk ./*.dex)
"$tools/zipalign" 4 "$out/a.apk" "$out/b.apk"
"${JAVA_HOME:+$JAVA_HOME/bin/}keytool" -genkeypair -keystore "$out/key" -storepass sitecheck -alias k -keyalg RSA -dname CN=check 2>/dev/null
"$tools/apksigner" sign --ks "$out/key" --ks-pass pass:sitecheck "$out/b.apk"
echo "built: $(wc -c < "$out/b.apk") bytes"
[ "$device" != build ] || exit 0

adb="$sdk/platform-tools/adb -s $device"
$adb install -r "$out/b.apk" > /dev/null
$adb logcat -c
$adb shell am start -W -n app.harbor.sitecheck/app.harbor.MainActivity > /dev/null
n=0
until $adb logcat -d -s SiteCheck:I | grep -q DONE; do
  n=$((n + 1)); [ $n -lt 300 ] || { echo "no answer from the device" >&2; break; }
  sleep 3
done
$adb logcat -d -s SiteCheck:I -v raw
$adb logcat -d -s AndroidRuntime:E -v raw | head -20
$adb uninstall app.harbor.sitecheck > /dev/null
$adb logcat -d -s SiteCheck:I | grep -q "DONE 0"
