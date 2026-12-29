<div align="center">

<img src="docs/images/icon.png" width="110" alt="Pier icon">

# Pier for Apple TV

Movies, shows, anime, manga, sports and live TV from the Stremio addons you choose, made for the Siri Remote.

[**Install**](#install) · [**Pier for iPhone and iPad**](https://github.com/dynnx/pier/blob/main/apple/README.md) · [**Pier for Google TV**](https://github.com/dynnx/pier/blob/main/app/README.googletv.md) · [**Pier for Mac**](https://github.com/dynnx/pier/blob/main/app/README.md) · [**Pier for Windows**](https://github.com/dynnx/pier/blob/main/app/README.windows.md) · [**Pier Server**](https://github.com/dynnx/pier/blob/main/server/README.md) · [**Discord**](https://discord.gg/XyCFpTjRcE)

<img src="docs/images/player.jpg" width="90%" alt="Player, with the film Big Buck Bunny">

<img src="docs/images/welcome.jpg" width="44%" alt="Welcome screen"> <img src="docs/images/settings.jpg" width="44%" alt="Settings">

</div>

> [!NOTE]
> Pier is based on [Harbor](https://github.com/HarborCommunity/Harbor) by HarborCommunity (MIT license). It is not the official Harbor. Please report problems with the Apple TV app [here](https://github.com/dynnx/pier/issues), not there.

## The Pier apps

| Device | App | Get it |
| --- | --- | --- |
| Apple TV | **Pier for Apple TV** (you are here) | [Install](#install) |
| Mac | [Pier for Mac](https://github.com/dynnx/pier/blob/main/app/README.md) | [Install](https://github.com/dynnx/pier/blob/main/app/README.md#install) |
| iPhone, iPad | [Pier for iPhone and iPad](https://github.com/dynnx/pier/blob/main/apple/README.md) | [Install](https://github.com/dynnx/pier/blob/main/apple/README.md#install) |
| Google TV, Android TV | [Pier for Google TV](https://github.com/dynnx/pier/blob/main/app/README.googletv.md) | [Install](https://github.com/dynnx/pier/blob/main/app/README.googletv.md#install) |
| Any browser, from your own computer | [Pier Server](https://github.com/dynnx/pier/blob/main/server/README.md) | [Install](https://github.com/dynnx/pier/blob/main/server/README.md#install) |
| Windows | [Pier for Windows](https://github.com/dynnx/pier/blob/main/app/README.windows.md) | [Install](https://github.com/dynnx/pier/blob/main/app/README.windows.md#install) |
| Linux | [Pier Server](https://github.com/dynnx/pier/blob/main/server/README.md), in your browser | [Install](https://github.com/dynnx/pier/blob/main/server/README.md#install) |

Have both Apple apps? Your iPhone becomes the [remote for your Apple TV](#use-your-iphone-as-the-remote).

## Install

You need tvOS 18 or newer. Pier isn't on the App Store, so pick one of these:

| | You need | Best if |
| --- | --- | --- |
| [**A. One command**](#a-one-command-on-a-mac) | A Mac with Xcode 27 | You have a Mac |
| [**B. atvloadly**](#b-atvloadly) | A Mac, a Windows PC or a Linux box with Docker | You want it renewed for you |
| [**C. Sideloadly**](#c-sideloadly) | A Mac | You already use Sideloadly |

A free Apple account is enough for all three. Apple makes apps signed with a free account stop opening after 7 days. atvloadly can renew Pier for you; with the others, install it again and your data stays.

### A. One command, on a Mac

Once, before the first time:

1. Sign in to Xcode: **Xcode > Settings > Accounts**.
2. On the Apple TV, open **Settings > Remotes and Devices > Remote App and Devices** and leave it there.
3. On the Mac, open **Xcode > Window > Devices and Simulators**, pick the Apple TV, press **Pair** and type the code.

Then paste this in Terminal:

```bash
git clone --depth=1 https://github.com/dynnx/pier.git && cd pier/apple && ./install-tv.sh
```

It finds your Apple TV, signs Pier with your account, installs it and opens it. To update later, run `git pull && ./install-tv.sh` in the same folder.

### B. atvloadly

1. Download **[Pier-AppleTV.ipa](https://github.com/dynnx/pier/releases/latest/download/Pier-AppleTV.ipa)**.
2. Set up [atvloadly](https://github.com/bitxeno/atvloadly) on a computer on the same network.
3. On the Apple TV, open **Settings > Remotes and Devices > Remote App and Devices**.
4. In atvloadly, pick the Apple TV and type the code it shows. Then choose the file and press **Install**.

### C. Sideloadly

1. Download **[Pier-AppleTV.ipa](https://github.com/dynnx/pier/releases/latest/download/Pier-AppleTV.ipa)**.
2. On the Apple TV, open **Settings > Remotes and Devices > Remote App and Devices** and leave it there.
3. Open [Sideloadly](https://sideloadly.io) on a Mac on the same network, choose the Apple TV, drag the file in, enter your Apple account and press **Start**.

Sideloadly only reaches an Apple TV without a USB port from a Mac, not from Windows.

## First five minutes

Pier walks you through this the first time. Every step can be skipped.

1. **Sign in to Stremio** to bring your addons and library, or add addons by link.
2. **Add a free [TMDB key](https://www.themoviedb.org/settings/api)** for more rows and better artwork.
3. **Link a debrid service** (Real-Debrid, AllDebrid, Premiumize, Debrid-Link or TorBox) if your addons return torrents. Without one, Pier plays the torrent itself: slower, and other people in it can see your internet address.

Tired of typing with the remote? Pier can take links, keys and text from your phone.

## What's inside

- **Player:** mpv, so nearly every format plays. Subtitles, speed, sleep timer and picture in picture.
- **Your languages:** say once which ones you understand. Pier looks for sources, sound and subtitles in them first.
- **Rooms:** Home, movies, shows, anime, kids, calendar and your library.
- **Catch me up:** back after a long break, Pier tells the story again, only up to where you stopped.
- **Anime:** filler episodes are marked, and skipped if you like, watch order puts seasons and films in the right order, and the manga is one press away.
- **Live TV:** your M3U or Xtream playlists with a programme guide, multiview, "On now" for what is on this minute, and live radio from all over the world. Channels you made from your films and shows on an iPhone or computer play here too, and there are free channel lists you can choose to add.
- **Sports:** what you follow comes first, with live scores, schedules, standings, match pages and esports.
- **Manga** on the big screen.
- **Free books:** Project Gutenberg, Internet Archive, Open Library and Unglue.it, to read on the TV.
- **Together:** watch in sync with friends.
- **Casting** to another Pier, Chromecast, Roku and DLNA.
- **The same on every device:** sign in with GitHub and your profiles, themes, teams and settings follow you. With a passphrase only you know, keys, sign-ins, addons and extensions come along too, encrypted.
- **Your servers and lists:** Plex, Jellyfin, Emby, Trakt, Simkl, AniList and MyAnimeList.
- **Language learning:** [Subling](https://github.com/dynnx/Subling)'s dual subtitles and word look-up, off until you turn it on, in the player under **Subtitles > Subling** or in Settings. Sign in with GitHub under **Settings > Subling** and your words and cards sync with Subling on your other devices.

## Use your iPhone as the remote

1. Install [Pier for iPhone](https://github.com/dynnx/pier/blob/main/apple/README.md).
2. Open Pier on both, on the same Wi-Fi. On the iPhone, open **Settings > TV remote** and choose your TV.
3. Type the code the TV shows. You only do this once.

The remote moves around Pier, types in Search and controls what is playing. Turn on **Play on** your TV's name and the Play buttons on the iPhone start movies, shows and channels on the TV. Pier has to be open on the TV; the remote does not control other apps.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "No Apple TV found" | Same network? Awake? Pair it again in Xcode (option A, steps 2 and 3) |
| Pier won't open after a week | The free signature ran out. Install it again |
| A title has no streams | Add an addon that has it. Pier comes without any sources |
| `install.sh` stops | It says what to fix. The full log is in `tvOS/build/install.log` |

Still stuck? Ask in [PIER Community on Discord](https://discord.gg/XyCFpTjRcE) or [open an issue](https://github.com/dynnx/pier/issues).

## For developers

Open `Pier.xcodeproj` in Xcode 27, pick the scheme `HarborTV` and choose your team under Signing & Capabilities. Use a bundle identifier of your own there, or let `./install.sh` set both up. The player downloads by itself.

- The iPhone, iPad and Apple TV apps share one project: `iOS` and `tvOS` hold what is their own, `Shared` what both use.
- `project.yml` is the source of the Xcode project. After adding files, run `xcodegen generate`.
- `tvOS/scripts/make-ipa.sh` builds the unsigned `.ipa` for a release.

## Credits and license

[MIT](../LICENSE). The design and many ideas come from [Harbor](https://github.com/HarborCommunity/Harbor) and its contributors. Playback is [mpv](https://mpv.io) and FFmpeg through [MPVKit](https://github.com/mpvkit/MPVKit) (LGPL). See [THIRD_PARTY.md](THIRD_PARTY.md).

Pier hosts no media and comes with no content addons. Use it with media you have the right to watch. It is not affiliated with Stremio.
