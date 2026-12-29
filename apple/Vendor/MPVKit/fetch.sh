#!/bin/zsh
# Downloads one MPVKit artifact (resumable), verifies its checksum and unzips it into $4 (default Frameworks).
name=$1; url=$2; sum=$3; dest=${4:-Frameworks}
cd "$(dirname "$0")"
mkdir -p zips "$dest"
[ -d "$dest/$name.xcframework" ] && exit 0
z="zips/$dest-$name.zip"
for try in 1 2 3 4 5 6; do
  curl -sL --retry 3 -C - -o "$z" "$url"
  if [ "$(shasum -a 256 "$z" | cut -d' ' -f1)" = "$sum" ]; then
    unzip -qo "$z" -d "$dest" && rm -f "$z" && echo "ok $dest/$name" && exit 0
  fi
  got=$(stat -f%z "$z" 2>/dev/null)
  echo "retry $name (try $try, $got bytes)"
done
echo "FAILED $name"; exit 1
