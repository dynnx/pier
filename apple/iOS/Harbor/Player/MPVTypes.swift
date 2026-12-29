import Foundation
import CoreGraphics

// Plain value types shared between the mpv engine and the player UI. Nothing here imports Libmpv.

/// A decoded mpv property value.
enum MPVValue {
    case none
    case flag(Bool)
    case int(Int64)
    case double(Double)
    case string(String)
    /// `MPV_FORMAT_NODE` converted to Foundation values (`[Any]`, `[String: Any]`, `String`, `Int64`, `Double`, `Bool`).
    case node(Any)

    var bool: Bool? { if case .flag(let v) = self { return v }; return nil }
    var double: Double? {
        switch self {
        case .double(let v): return v
        case .int(let v): return Double(v)
        default: return nil
        }
    }
    var int: Int? {
        switch self {
        case .int(let v): return Int(v)
        case .double(let v): return v.isFinite ? Int(v) : nil
        default: return nil
        }
    }
    var string: String? { if case .string(let v) = self { return v }; return nil }
    var array: [[String: Any]]? {
        if case .node(let v) = self { return v as? [[String: Any]] }
        return nil
    }
}

/// Events published by `MPVPlayerEngine` on the main thread.
enum MPVEvent {
    case property(name: String, value: MPVValue)
    case startFile
    case fileLoaded
    /// First frame after a load or a seek is on screen / audio is running.
    case playbackRestart
    /// The file ended without an error (only seen when `keep-open` does not apply, e.g. a stop).
    case endFile
    case endFileError(String)
}

struct PlayerTrack: Identifiable, Hashable {
    enum Kind: String { case video, audio, sub }
    var id: Int
    var kind: Kind
    var title: String?
    var lang: String?
    var codec: String?
    var channels: Int?
    var isDefault = false
    var isForced = false
    var isExternal = false
    var isSelected = false
    var externalFilename: String?
    var width: Int?
    var height: Int?
    var fps: Double?
    /// Its number in the file, as FFmpeg counts.
    var ffIndex: Int?

    init?(node: [String: Any]) {
        guard let id = (node["id"] as? Int64).map(Int.init),
              let kind = (node["type"] as? String).flatMap(Kind.init(rawValue:)) else { return nil }
        self.id = id
        self.kind = kind
        title = (node["title"] as? String)?.nilIfBlank
        lang = (node["lang"] as? String)?.nilIfBlank
        codec = (node["codec"] as? String)?.nilIfBlank
        channels = (node["demux-channel-count"] as? Int64).map(Int.init)
        isDefault = node["default"] as? Bool ?? false
        isForced = node["forced"] as? Bool ?? false
        isExternal = node["external"] as? Bool ?? false
        isSelected = node["selected"] as? Bool ?? false
        externalFilename = (node["external-filename"] as? String).map(HeaderRelay.shared.real)
        width = (node["demux-w"] as? Int64).map(Int.init)
        height = (node["demux-h"] as? Int64).map(Int.init)
        fps = node["demux-fps"] as? Double
        ffIndex = (node["ff-index"] as? Int64).map(Int.init)
    }

    var languageName: String {
        guard let lang else { return "Unknown" }
        return LanguageNames.name(for: lang)
    }

    /// "5.1", "Stereo", "7.1"…
    var channelLabel: String? {
        guard let channels else { return nil }
        switch channels {
        case 1: return "Mono"
        case 2: return "Stereo"
        case 6: return "5.1"
        case 8: return "7.1"
        default: return "\(channels) ch"
        }
    }

    var codecLabel: String? {
        guard let codec else { return nil }
        switch codec.lowercased() {
        case "eac3": return "Dolby Digital+"
        case "ac3": return "Dolby Digital"
        case "truehd": return "TrueHD"
        case "dts": return "DTS"
        case "aac": return "AAC"
        case "opus": return "Opus"
        case "flac": return "FLAC"
        case "mp3": return "MP3"
        case "vorbis": return "Vorbis"
        case "subrip": return "SRT"
        case "ass", "ssa": return "ASS"
        case "hdmv_pgs_subtitle": return "PGS"
        case "dvd_subtitle": return "VobSub"
        case "webvtt": return "WebVTT"
        case "mov_text": return "Text"
        default: return codec.uppercased()
        }
    }
}

extension PlayerTrack {
    /// This track in a list read anew: the very same one, else one that says the same in another file of the video.
    func twin(in tracks: [PlayerTrack]) -> PlayerTrack? {
        let same = tracks.filter { $0.kind == kind && $0.lang == lang && $0.isExternal == isExternal && $0.isForced == isForced }
        return same.first { $0.id == id && $0.title == title }
            ?? same.first { $0.title == title && (title != nil || lang != nil) }
            ?? (lang == nil ? nil : same.first)
    }
}

/// What somebody set by hand for the video on screen. The engine starts every load afresh, so it is set again when the
/// same video has to be opened once more or comes from another source.
struct HandPicked {
    enum Subtitle: Equatable {
        case off
        case track(PlayerTrack)
        /// A file of its own, by its address.
        case file(String)

        init(_ track: PlayerTrack?) {
            self = track.map { track in track.isExternal ? track.externalFilename.map(Self.file) ?? .track(track) : .track(track) } ?? .off
        }
    }
    struct Delays: Equatable {
        var audio, subtitle, subtitleSpeed: Double
        /// They only fit the source they were set on.
        var source: String?
    }
    var audio: PlayerTrack?
    var subtitle: Subtitle?
    var secondSubtitle: Subtitle?
    var delays: Delays?
}

struct PlayerChapter: Identifiable, Hashable {
    var id: Int
    var title: String
    var time: Double
}

enum AspectMode: String, CaseIterable, Identifiable {
    case fit, fill, stretch
    var id: String { rawValue }
    var title: String {
        switch self {
        case .fit: "Fit"
        case .fill: "Fill"
        case .stretch: "Stretch"
        }
    }
    var symbol: String {
        switch self {
        case .fit: "rectangle.arrowtriangle.2.inward"
        case .fill: "rectangle.arrowtriangle.2.outward"
        case .stretch: "arrow.up.left.and.arrow.down.right"
        }
    }
    var next: AspectMode {
        switch self {
        case .fit: .fill
        case .fill: .stretch
        case .stretch: .fit
        }
    }
}

/// One line of the playback statistics overlay.
/// Track names as a child reads them: the language, a number when it comes back, and the kind. What a file, an
/// addon or a website wrote there names sites and groups, so it is only searched for the kind (BUG 804).
enum ChildTrackNames {
    /// From the tag. Without a usable one, a language is looked for in the title, and only our own list's name
    /// for it is shown. The Apple TV does the same (`PlayerTrackSelection.childLanguage`).
    static func language(_ lang: String?, title: String? = nil) -> String {
        let tagged = tagged(lang)
        return tagged == "Unknown" ? code(namedIn: title).map(self.tagged) ?? tagged : tagged
    }

    private static func tagged(_ lang: String?) -> String {
        let raw = (lang ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        let head = raw.split(whereSeparator: { "-_".contains($0) }).first.map(String.init) ?? ""
        let code = byName[raw] ?? LanguageNames.iso3to2[head] ?? head
        guard (2...3).contains(code.count), !["und", "mul", "mis", "zxx"].contains(code),
              let name = Locale.current.localizedString(forLanguageCode: code) else { return "Unknown" }
        return name.capitalized
    }

    /// "Forced · For the hard of hearing": found in the free text, never quoted from it.
    static func kinds(in text: String?, isForced: Bool = false, channels: String? = nil) -> String {
        func says(_ pattern: String) -> Bool {
            (text ?? "").range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
        }
        return [says("commentary") ? "Commentary" : nil,
                says("audio description|descriptive") ? "Audio description" : nil,
                isForced || says(#"\bforced\b"#) ? "Forced" : nil,
                says(#"\b(sdh|cc|hearing)\b"#) ? "For the hard of hearing" : nil,
                channels].compactMap { $0 }.joined(separator: " · ")
    }

    /// "English", "French", "English 2".
    static func numbered(_ languages: [String]) -> [String] {
        var seen: [String: Int] = [:]
        return languages.map { language in
            seen[language, default: 0] += 1
            return seen[language] == 1 ? language : "\(language) \(seen[language]!)"
        }
    }

    /// The Apple TV's tracks on this phone. A grown-up may be watching there, then its labels carry the file's own words.
    static func remote(_ tracks: [TVRemoteTrack]) -> [TVRemoteTrack] {
        let parts = tracks.map { $0.label.components(separatedBy: " · ") }
        let names = numbered(parts.map { part in
            let first = (part.first ?? "").replacingOccurrences(of: #" \d+$"#, with: "", options: .regularExpression)
            return first.hasSuffix(" (Latin America)") || first.hasSuffix(" (Brazil)")
                ? language(first.components(separatedBy: " (").first)
                : language(byName[first.lowercased()], title: part.joined(separator: " · "))
        })
        return zip(tracks, zip(parts, names)).map { track, words in
            let channels = words.0.first { $0.range(of: #"^(Mono|Stereo|5\.1|7\.1|\d{1,2} ch)$"#, options: .regularExpression) != nil }
            let kinds = kinds(in: track.label, channels: channels)
            return TVRemoteTrack(id: track.id, label: kinds.isEmpty ? words.1 : words.1 + " · " + kinds, selected: track.selected)
        }
    }

    /// "english" → "en".
    private static let byName: [String: String] = {
        let english = Locale(identifier: "en")
        // The languages the Apple TV's list has beyond ours.
        let more = "ml kn mr gu pa ur or as ne si my km lo ps ku az ka hy kk uz bs ga eu gl cy mt sq mk be sw am af ha yo ig zu tl".split(separator: " ").map(String.init)
        var names = Dictionary((LanguageNames.iso3to2.values + more).compactMap { code in
            english.localizedString(forLanguageCode: code).map { ($0.lowercased(), code) }
        }, uniquingKeysWith: { a, _ in a })
        names["filipino"] = "fil"
        return names.merging(ownNames) { a, _ in a }
    }()
    /// The same in both apps: languages that name themselves in a title.
    private static let ownNames = ["deutsch": "de", "français": "fr", "francais": "fr", "español": "es", "espanol": "es", "italiano": "it",
                                   "português": "pt", "portugues": "pt", "nederlands": "nl", "svenska": "sv", "polski": "pl", "türkçe": "tr",
                                   "русский": "ru", "українська": "uk", "日本語": "ja", "한국어": "ko", "中文": "zh", "العربية": "ar", "עברית": "he"]
    /// The language a track's title names, when the title holds nothing else but words about the track: "Japanese - 5.1".
    /// "The Italian Job" and any release name have more, and two languages can't be told apart: both give nil (BUG 810).
    private static func code(namedIn text: String?) -> String? {
        guard var rest = text?.lowercased() else { return nil }
        // A site or a group in brackets says nothing about the language, unless it names one.
        for part in rest.matches(of: /\[[^\[\]]*\]/).reversed() where !words(String(rest[part.range])).contains(where: { byName[$0] != nil }) {
            rest.replaceSubrange(part.range, with: " ")
        }
        rest = rest.replacingOccurrences(of: #"\d+ ?kb(ps|/s)|\bfor the\b"#, with: " ", options: .regularExpression)
        var found: Set<String> = []
        for word in words(rest) {
            if let name = byName[word] { found.insert(name) } else if !plain.contains(word), word.count > 2 || Int(word) == nil { return nil }
        }
        return found.count == 1 ? found.first : nil
    }
    private static func words(_ text: String) -> [String] { text.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init) }
    /// What a track's title may say beside its language.
    private static let plain = Set("""
        audio track sound subtitle subtitles sub subs caption captions closed dub dubbed dubs original main default external forced full
        sdh cc hearing impaired deaf hard of and commentary descriptive description stereo mono surround atmos dolby digital plus dts hd
        ma truehd aac ac3 eac3 dd ddp flac opus mp3 pcm ch channel channels srt ass ssa pgs vobsub signs songs dialogue
        latin america american brazil brazilian european castilian canadian british us uk simplified traditional
        """.split(whereSeparator: \.isWhitespace).map(String.init))
}

struct PlayerStat: Identifiable, Hashable {
    var id: String { label }
    var label: String
    var value: String
}

extension String {
    var nilIfBlank: String? {
        let t = trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}
