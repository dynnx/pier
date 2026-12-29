import Foundation

/// When something that couldn't be had for a download is asked for again.
enum DownloadTries {
    /// Whether an episode of a season nothing was found for is asked for again. `tries` includes this one.
    /// Add-ons that gave no answer say nothing about the episode, but they aren't asked for ever.
    static func asksAgain(asked: Int, failed: Int, tries: Int) -> Bool { failed > 0 && tries < (failed >= asked ? 10 : 3) }

    /// So many episodes in a row without any answer, and the search rests.
    static let silentAtMost = 3
    /// Seconds until it goes on, longer each time.
    static let rests: [Double] = [60, 300, 900, 1800]

    /// Whether a look for a new episode that brought nothing was one: not when it was broken off, or when nobody answered.
    static func counts(asked: Int, failed: Int, isCancelled: Bool) -> Bool { !isCancelled && (asked == 0 || failed < asked) }

    /// Hours until subtitles that weren't there are looked for again: a new release often gets them days later.
    static let subtitleWaits: [Double] = [1, 3, 6, 12, 24, 48, 96, 168]

    /// Whether no file is there in the language wanted most, the first of `languages`.
    static func lacksSubtitles(_ item: DownloadItem, languages: [String]) -> Bool {
        guard let files = item.subtitleFiles, !files.isEmpty else { return true }
        guard let first = languages.first(where: { !$0.isEmpty }).map(two) else { return false }
        return !item.subtitles.contains { files[$0.url] != nil && two($0.lang) == first }
    }
    private static func two(_ code: String) -> String { LanguageNames.twoLetter(String(code.prefix { $0 != "-" })) }

    static func wantsSubtitles(_ item: DownloadItem, languages: [String], now: Date = Date()) -> Bool {
        guard lacksSubtitles(item, languages: languages) else { return false }
        guard let tries = item.subtitleTries, let last = item.subtitlesAskedAt else { return true }
        return tries <= subtitleWaits.count && now.timeIntervalSince(last) >= subtitleWaits[max(tries, 1) - 1] * 3600
    }

    /// Three tracks for each language the user is likely to want.
    static func worthKeeping(_ tracks: [SubtitleTrack], languages: [String]) -> [SubtitleTrack] {
        var langs: [String] = []
        for code in languages where !code.isEmpty {
            if !langs.contains(two(code)) { langs.append(two(code)) }
        }
        return langs.prefix(5).flatMap { lang in tracks.filter { LanguageNames.twoLetter($0.lang) == lang }.prefix(3) }
    }

    /// The tracks a download remembers: those worth keeping first, so a long list doesn't push them out.
    static func remembered(_ tracks: [SubtitleTrack], languages: [String]) -> [SubtitleTrack] {
        let keep = worthKeeping(tracks, languages: languages), known = Set(keep.map(\.url))
        return Array((keep + tracks.filter { !known.contains($0.url) }).prefix(60))
    }
}
