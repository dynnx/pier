# Subling in Pier

Subling's language-learning overlay (dual subtitles, word colours, lookup cards, play modes,
subtitle browser) running over Pier's player. Subling's own code runs unchanged in web views;
Pier feeds it the player's state and lets its touches through.

Off by default: Settings → Subtitles & audio, or the player's subtitles panel. No web view exists while it is off.

## What is vendored, and from where

Source: the Subling repo (MIT), commit `e2f09eb`, version 2.81.0.

| Here | From Subling | Changed? |
| --- | --- | --- |
| `SublingWeb/` | `dist/mac/Web` after `node scripts/build.mjs mac` | only the app's name, in `mac/mpv-glue.js` and `mac/overlay.html` |
| `Runtime/SublingRuntime.swift` | `ios/Subling/Runtime/SublingRuntime.swift` | yes, marked `Harbor:` |
| `Runtime/StorageStore.swift` | `ios/Subling/Runtime/StorageStore.swift` | storage folder; the GitHub sign-in (`local.syncConfig`) kept in the Keychain (`SublingSignIn.swift`), not the file |
| `Runtime/WebScheme.swift` | `ios/Subling/Runtime/WebScheme.swift` | bundle folder name (`SublingWeb`) |
| `Runtime/NetBridge.swift` | `ios/Subling/Runtime/NetBridge.swift` | no |
| `Runtime/JSONValue.swift` | `ios/Shared/JSONValue.swift` | no |

Changes to `SublingRuntime.swift` (search for `Harbor:`): created on first use and released by
`shutdownIfIdle()` when no player and no page needs it; no demo mode or old-token migration; the
hidden engine web view sits invisibly in the key window; plain strings instead of the app's
string catalogue.

Subling's data is kept apart from Pier's, in `Application Support/Subling/` inside the app's container.

## Pier's own files

- `SublingOverlay.swift`: the transparent web view over the video; sends time, pause, speed,
  duration, tracks and subtitle lines from mpv to the page (`mac/mpv-glue.js` protocol) and
  takes seek / pause / speed back. Hides mpv's subtitles while it is up. Touches go to the page
  only inside the rectangles the page reports.
- `SublingHarborScript.swift`: a content script added after Subling's: phone viewport, room for
  Pier's controls, the touch rectangles, and the line's buttons in one row beside the line (or just
  above it when there is no room; the same code is in `app/public/subling/host/overlay.js`).
- `Made/`: subtitles made from the sound. `SublingEars.swift` answers Subling's `ios/ios-ears.js`; the other three files
  are the Apple TV app's (read the sound, listen with Apple's recognizer). Nothing is downloaded without a yes.
  For films it is "Make subtitles from the sound" in Subling's subtitles menu.
- `PlayerViewModel+Subling.swift`: on/off and the player commands the page may give.
- `SublingSignIn.swift`: Subling's GitHub sign-in in the Keychain, shared sealed with the other devices as `key|subling`, and where the
  words are. Each profile has its own of both; the first one kept what everybody shared, the others went on with a copy of the words.
- `SublingPages.swift`: its part of Settings → Subtitles & audio and Subling's pages (Home, Words, Cards, Reader, Settings).

Hooks elsewhere in Pier: `AppSettings.sublingEnabled`, `PlayerViewModel` (`subling`,
`updateSubling()`, events passed on in `handle(_:)`, torn down in `close()`), `PlayerScreen`
(the overlay layer), `MorePanel` (the toggle), `MPVPlayerEngine` (observes `sub-text`,
`sub-start`, `sub-end`), `project.yml` (`SublingWeb` as a folder resource).

## Refreshing

1. In the Subling repo: `node scripts/build.mjs mac` (set `SUBLING_DIST=<folder>` to build
   somewhere other than `dist/`).
2. Replace `SublingWeb/` with the new `mac/Web` folder (`scripts/update-subling.sh` does this and puts the name Pier in).
3. Compare the five runtime files with Subling's and bring changes over, keeping the `Harbor:` edits.
4. `xcodegen generate`, build, and play something with a subtitle. `SublingOverlay.scripts()` reads
   the script list from `SublingWeb/mac/app.json`, so new content scripts are picked up by themselves.

## Not carried over

Card audio (cards get the picture and the line), Subling's keyboard shortcuts. No overlay in picture in picture (mpv draws the subtitles there) or in multiview.

## Live channels

`SublingChannelEars.swift` reads the channel's sound over a second connection and `SublingLiveScript.swift` puts the lines
into Subling's page. The rules (following the picture, the picture comes first) are the Apple TV's, shared in
`Shared/Subling/LiveSound.swift`. What goes back to a line (replay, loop, dictation, shadowing) isn't offered. Nothing is
read in the background, in picture in picture or while casting.
In the simulator, which has no speech recognition: `-debugRoute live:<url>` with `HARBOR_FAKE_EARS=<url of a JSON script>`.

## Saying the line

Shadowing and "Say it" in dictation record, listen and play in the app (`SublingVoice.swift`); `SublingSpeakScript.swift`
puts those steps into Subling's page. `-sublingTake <sound file>` stands in for the microphone in the simulator.

## Debugging (debug builds)

`-sublingEnabled YES -debugRoute "play:<url>" -playerDebug "wait=8,slstate"` logs the overlay's
state; other steps: `subling=0|1`, `slpress=<css selector>@<n>`, `slpoint=x:y`, `hit=x:y`, `sid=N`.
`-debugSubs "es|<url>,en|<url>"` adds external subtitles; `-debugRoute subling[:home|words|cards|reader|settings]`
opens the settings page or one of Subling's pages; `-sublingLog YES` logs every line sent.
