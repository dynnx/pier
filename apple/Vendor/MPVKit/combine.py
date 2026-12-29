"""Replace the tvOS slices of the libraries in artifacts-tvos.tsv with the Apple TV player's own (MPVKit
1.1.0-n9.0.2), leaving every other slice as MPVKit 1.0.0 had it. Slices are copied byte for byte.
Writes Frameworks/<name>.xcframework/.pier-combined so Package.swift knows the job is done."""
import os, plistlib, shutil, sys

root = sys.argv[1]
for line in open(os.path.join(root, "artifacts-tvos.tsv")):
    name = line.split("\t")[0].strip()
    if not name:
        continue
    dst = os.path.join(root, "Frameworks", name + ".xcframework")
    src = os.path.join(root, "tvos", name + ".xcframework")
    marker = os.path.join(dst, ".pier-combined")
    if os.path.exists(marker):
        continue
    with open(os.path.join(dst, "Info.plist"), "rb") as f:
        dplist = plistlib.load(f)
    with open(os.path.join(src, "Info.plist"), "rb") as f:
        splist = plistlib.load(f)
    keep = [l for l in dplist["AvailableLibraries"] if l["SupportedPlatform"] != "tvos"]
    for l in dplist["AvailableLibraries"]:
        if l["SupportedPlatform"] == "tvos":
            shutil.rmtree(os.path.join(dst, l["LibraryIdentifier"]))
    tv = [l for l in splist["AvailableLibraries"] if l["SupportedPlatform"] == "tvos"]
    if not tv:
        sys.exit(f"{name}: the Apple TV download has no tvOS slice")
    for l in tv:
        shutil.copytree(os.path.join(src, l["LibraryIdentifier"]), os.path.join(dst, l["LibraryIdentifier"]), symlinks=True)
    dplist["AvailableLibraries"] = keep + tv
    with open(os.path.join(dst, "Info.plist"), "wb") as f:
        plistlib.dump(dplist, f)
    open(marker, "w").write("tvOS slices from MPVKit 1.1.0-n9.0.2\n")
    print("combined", name)
