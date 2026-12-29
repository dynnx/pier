# Third-party code

The iPhone, iPad and Apple TV apps share one project. Places are counted from the top folder of this repository.

| What | Where | License |
| --- | --- | --- |
| [Harbor](https://github.com/HarborCommunity/Harbor) | The app this is a port of: design, artwork, data files and behaviour | MIT |
| [Subling](https://github.com/dynnx/subling) | `iOS/Harbor/Subling`, `tvOS/HarborTV/Resources/Subling` | MIT |
| [Unicode CLDR/ICU](https://cldr.unicode.org) pinyin table, as Subling ships it | `pinyin-data.js` in Subling's folders | Unicode License v3 |
| Manga extension runtime (TypeScript, cheerio and others) | `MangaExtensions` in both `Resources` folders | Listed in [LICENSES.txt](/iOS/Harbor/Resources/MangaExtensions/LICENSES.txt) |
| Add-on formats (libraries for other apps' extensions) | `AddonFormats` in both `Resources` folders | Listed at the top of each file |
| [Anime4K](https://github.com/bloc97/Anime4K) | `iOS/Harbor/Resources/Anime4K`, `tvOS/HarborTV/Resources/Shaders` | MIT, (c) 2019-2021 bloc97; the text is in each file |
| [MPVKit](https://github.com/mpvkit/MPVKit), LGPL build, 1.0.0 on iPhone and iPad, 1.1.0 on Apple TV | mpv, FFmpeg and the libraries they use, as separate frameworks in the app | LGPL, and each library's own |
| [librqbit](https://github.com/ikatson/rqbit) and other Rust crates, changed copies in places | Torrent playing: `Vendor/torrent-kit` | Apache-2.0, and each crate's own: [THIRD-PARTY.txt](/Vendor/torrent-kit/THIRD-PARTY.txt) |
| [Switzer](https://www.fontshare.com/fonts/switzer) by Indian Type Foundry | The iPhone app's welcome page. The font files are in the finished app but not in this repository | ITF Free Font License: use inside an app is free, passing the files on is not |
| [SponsorBlock](https://sponsor.ajay.app) data (queried live, never bundled) | `Shared/Trailers/SponsorBlock.swift` | CC BY-NC-SA 4.0: free, non-commercial use only, credit to the SponsorBlock community |

Without Switzer the app builds the same, and its welcome page uses the system's font. To have it, download it from
[Fontshare](https://www.fontshare.com/fonts/switzer) and put the weights 400, 500 and 600 as `switzer-400.woff2`, `switzer-500.woff2`
and `switzer-600.woff2` into `iOS/Harbor/Resources/Pictures/fonts`.

The player's source code and build scripts are on [MPVKit's page](https://github.com/mpvkit/MPVKit) and in the
repositories it links to. To use your own build of it, change the package in `Vendor/MPVKit/Package.swift` and build the app again.

Names and logos of streaming services, channels and teams belong to their owners.
