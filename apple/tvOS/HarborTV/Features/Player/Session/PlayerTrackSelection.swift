import Foundation

/// Which audio and subtitle track to start with, following Harbor's track preferences
/// (track-preferences.ts, subtitles/track-selection.ts).
enum PlayerTrackSelection {
    struct SubtitleOptions {
        var languages: [String]
        var offByDefault = false
        var forcedWhenNativeAudio = false
        var preferSDH = false
    }

    private static func text(_ track: PlayerTrack) -> String { "\(track.title ?? "") \(track.lang ?? "")".lowercased() }

    static func isForced(_ track: PlayerTrack) -> Bool {
        track.isForced || text(track).range(of: #"\bforced\b"#, options: .regularExpression) != nil
    }

    static func isSDH(_ track: PlayerTrack) -> Bool {
        track.isHearingImpaired || text(track).range(of: #"\b(sdh|cc|hearing|hi)\b"#, options: .regularExpression) != nil
    }

    private static func isCommentary(_ track: PlayerTrack) -> Bool {
        text(track).range(of: #"commentary|audio description|descriptive|\bad\b"#, options: .regularExpression) != nil
    }

    /// The language of an audio track: its tag, or a language name leading its title ("Japanese - 5.1").
    static func audioLanguage(_ track: PlayerTrack) -> String {
        let tag = PlayerLanguage.normalize(track.lang)
        if !tag.isEmpty, tag != "und" { return tag }
        guard let title = track.title else { return "" }
        let prefix = title.components(separatedBy: CharacterSet(charactersIn: ":|")).first?
            .components(separatedBy: " - ").first?.trimmingCharacters(in: .whitespaces) ?? ""
        for candidate in [prefix, prefix.replacingOccurrences(of: #"\s*\([^()]*\)$"#, with: "", options: .regularExpression)] {
            if PlayerLanguage.isKnown(candidate) { return PlayerLanguage.normalize(candidate) }
        }
        return ""
    }

    /// The best audio track for the preferred languages, or nil to keep the file's own default.
    static func audio(_ tracks: [PlayerTrack], languages: [String]) -> PlayerTrack? {
        let audio = tracks.filter { $0.kind == .audio }
        // Commentary and audio-description tracks only win when nothing else is left.
        let main = audio.filter { !isCommentary($0) }
        var best: PlayerTrack?
        var bestScore = Int.min
        for track in main.isEmpty ? audio : main where !track.isForced {
            let language = PlayerLanguage.score(audioLanguage(track), preferred: languages)
            guard language >= 0 else { continue }
            let score = language * 10 + (track.isDefault ? 1 : 0)
            if score > bestScore { bestScore = score; best = track }
        }
        return best
    }

    /// The embedded subtitle to start with, or nil for none.
    static func subtitle(_ tracks: [PlayerTrack], audio: PlayerTrack?, options: SubtitleOptions) -> PlayerTrack? {
        let subtitles = tracks.filter { $0.kind == .sub && !$0.isExternal }
        let languages = options.languages
        let nativeAudio = audio.map { PlayerLanguage.score(audioLanguage($0), preferred: languages) >= 0 } ?? false

        if options.offByDefault { return nil }
        if options.forcedWhenNativeAudio && nativeAudio {
            // The audio is already understood: only the forced track (foreign-language lines) is wanted.
            return subtitles.filter { isForced($0) && PlayerLanguage.score($0.lang, preferred: languages) >= 0 }
                .max { PlayerLanguage.score($0.lang, preferred: languages) < PlayerLanguage.score($1.lang, preferred: languages) }
        }

        let eligible = subtitles.filter { !isForced($0) && PlayerLanguage.score($0.lang, preferred: languages) >= 0 }
        return eligible.max { a, b in rank(a, options) < rank(b, options) }
    }

    private static func rank(_ track: PlayerTrack, _ options: SubtitleOptions) -> Int {
        var score = PlayerLanguage.score(track.lang, preferred: options.languages) * 100
        if isSDH(track) == options.preferSDH { score += 20 }
        // Text subtitles can be restyled and resized; bitmap ones cannot.
        if !track.isImageSubtitle { score += 10 }
        if track.isDefault { score += 1 }
        return score
    }

    /// The best external subtitle to load when the file has none in a wanted language.
    static func externalSubtitle(_ offers: [SubtitleOffer], languages: [String]) -> SubtitleOffer? {
        var best: SubtitleOffer?
        var bestScore = 0
        for offer in offers {
            let score = PlayerLanguage.score(offer.lang, preferred: languages)
            // Offers arrive ranked best first, so only a better language replaces an earlier one.
            if score > bestScore { bestScore = score; best = offer }
        }
        return best
    }

    /// "English · 5.1 · E-AC-3" style line for a track row.
    static func label(_ track: PlayerTrack) -> String {
        let language = track.kind == .audio ? audioLanguage(track) : PlayerLanguage.normalize(track.lang)
        return language.isEmpty ? (track.title ?? "Track \(track.id)") : PlayerLanguage.name(language)
    }

    static func detail(_ track: PlayerTrack) -> String? {
        var parts: [String] = []
        if let title = track.title, !title.isEmpty, title.lowercased() != label(track).lowercased() { parts.append(title) }
        if track.kind == .audio {
            if let count = track.channelCount, count > 0 { parts.append(channelLabel(count)) }
        } else {
            if isForced(track) { parts.append("Forced") }
            if isSDH(track) { parts.append("SDH") }
            if track.isExternal { parts.append("External") }
        }
        if let codec = track.codec, !codec.isEmpty { parts.append(codecLabel(codec)) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    struct Row: Identifiable {
        var track: PlayerTrack, title: String, detail: String?
        var id: Int { track.id }
    }

    /// The rows for tracks of one kind. A child reads the language, a number when it comes back, and the kind. What the
    /// file wrote there names sites and groups, so it is only searched for the kind (BUG 804).
    static func rows(_ tracks: [PlayerTrack], forChild: Bool) -> [Row] {
        guard forChild else { return tracks.map { Row(track: $0, title: label($0), detail: detail($0)) } }
        let names = numbered(tracks.map { childLanguage($0.lang, title: $0.title) })
        return zip(tracks, names).map { track, name in
            let channels = track.kind == .audio ? track.channelCount.flatMap { $0 > 0 ? channelLabel($0) : nil } : nil
            return Row(track: track, title: name, detail: childKinds(track.title, isForced: track.isForced,
                                                                     isForHearing: track.isHearingImpaired, channels: channels))
        }
    }

    /// From the tag. Without a usable one, a language is looked for in the title, and only our own list's name
    /// for it is shown. The iPhone does the same (`ChildTrackNames.language`).
    static func childLanguage(_ lang: String?, title: String? = nil) -> String {
        PlayerLanguage.isKnown(lang) ? PlayerLanguage.name(lang) : PlayerLanguage.named(in: title) ?? "Unknown"
    }

    /// "Forced · For the hard of hearing": found in the free text, never quoted from it.
    static func childKinds(_ text: String?, isForced: Bool = false, isForHearing: Bool = false, channels: String? = nil) -> String? {
        func says(_ pattern: String) -> Bool { (text ?? "").range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil }
        return [says("commentary") ? "Commentary" : nil,
                says("audio description|descriptive") ? "Audio description" : nil,
                isForced || says(#"\bforced\b"#) ? "Forced" : nil,
                isForHearing || says(#"\b(sdh|cc|hearing)\b"#) ? "For the hard of hearing" : nil,
                channels].compactMap { $0 }.joined(separator: " · ").nilIfEmpty
    }

    /// "English", "French", "English 2".
    private static func numbered(_ languages: [String]) -> [String] {
        var seen: [String: Int] = [:]
        return languages.map { language in
            seen[language, default: 0] += 1
            return seen[language] == 1 ? language : "\(language) \(seen[language]!)"
        }
    }

    /// Subtitles found online, for the row (`count` of them in this language) and for the phone.
    static func offerRow(_ offer: SubtitleOffer, index: Int, count: Int, forChild: Bool) -> (title: String, detail: String?) {
        let option = count > 1 ? "Option \(index + 1) of \(count)" : nil
        guard forChild else { return (PlayerSession.title(of: offer), option) }
        return (childLanguage(offer.lang, title: offer.label), [option, childKinds(offer.label)].compactMap { $0 }.joined(separator: " · ").nilIfEmpty)
    }

    static func offerLabels(_ offers: [SubtitleOffer], forChild: Bool) -> [String] {
        var seen: [String: Int] = [:]
        return offers.map { offer in
            guard forChild else {
                let language = PlayerLanguage.name(offer.lang), title = PlayerSession.title(of: offer)
                return title == language ? title : "\(language) · \(title)"
            }
            let language = childLanguage(offer.lang, title: offer.label)
            seen[language, default: 0] += 1
            return [language, "Option \(seen[language]!)", childKinds(offer.label)].compactMap { $0 }.joined(separator: " · ")
        }
    }

    static func channelLabel(_ count: Int) -> String {
        switch count {
        case 1: return "Mono"
        case 2: return "Stereo"
        case 6: return "5.1"
        case 8: return "7.1"
        default: return "\(count) ch"
        }
    }

    static func codecLabel(_ codec: String) -> String {
        switch codec.lowercased() {
        case "eac3": return "Dolby Digital+"
        case "ac3": return "Dolby Digital"
        case "truehd": return "Dolby TrueHD"
        case "dts": return "DTS"
        case "aac": return "AAC"
        case "opus": return "Opus"
        case "flac": return "FLAC"
        case "subrip": return "SRT"
        case "hdmv_pgs_subtitle": return "PGS"
        case "dvd_subtitle": return "VobSub"
        case "hevc": return "HEVC"
        case "h264": return "H.264"
        default: return codec.uppercased()
        }
    }
}
