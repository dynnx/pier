import Foundation

/// Where a source comes from, the one answer for every list (`streams/source-origin.ts`). An add-on that hands over a debrid
/// file as a plain link has no website behind it, so that never counts as online.
enum SourceOrigin: String, Hashable, Sendable {
    /// From a torrent, also through a debrid service; a file of the newsgroups; a web stream or a player page; a link that
    /// doesn't say, with something about it that no website has.
    case torrent, usenet, online, unsure

    var isOnline: Bool { self == .online }
    /// What a row says of it.
    var label: String {
        switch self {
        case .torrent: "Torrent"
        case .usenet: "Usenet"
        case .online: "Online streaming"
        case .unsure: "Source not stated"
        }
    }

    struct Said {
        var infoHash, url, externalURL, youTubeID, nzbURL: String?
        var name, title, details, addonID, addonName, group, file: String?
        var trackers: [String] = []
        var seeders: Int?
        var size: Int64?
    }

    init(_ s: Said) {
        let text = [s.name ?? "", s.title ?? "", s.details ?? ""].joined(separator: "\n"), url = s.url ?? "", group = s.group ?? ""
        let address = URLComponents(string: url), host = address?.host ?? "", path = address?.path ?? ""
        if s.nzbURL?.isEmpty == false || Self.nzb.matches(url) || Self.easynews.matches(host) { self = .usenet; return }
        if s.infoHash?.isEmpty == false || Self.torrentURL.matches(url.isEmpty ? s.externalURL ?? "" : url) || Self.ownEngine(address) { self = .torrent; return }
        // Said in so many words, also by a service that has torrents and usenet both.
        if Self.usenetWord.matches("\(text)\n\(group.replacingOccurrences(of: "|", with: " "))\n\(s.addonName ?? "")") { self = .usenet; return }
        if s.youTubeID?.isEmpty == false { self = .online; return }
        let isWeb = Self.webStream.matches(url)
        if s.trackers.contains(where: { $0.hasPrefix("tracker:") || $0.hasPrefix("dht:") }) || Self.serviceHost.matches(host) || Self.servicePath.matches(path)
            || Self.serviceInGroup.matches(group) || Self.shortName.matches(text) || Self.serviceName.matches(text) || (s.seeders ?? 0) > 0
            || Self.seederMark.matches(text) || Self.torrentWord.matches(text)
            // A quick server of a website can wear a lightning bolt too.
            || (!isWeb && (Self.readyMark.matches(text) || Self.debridMark.matches(text))) { self = .torrent; return }
        if s.externalURL?.isEmpty == false, url.isEmpty { self = .online; return }
        let isLarge = (s.size ?? 0) >= 6 << 30
        // The hash of a torrent is written like this, and some websites' own numbers too.
        if Self.hashPath.matches(path) { self = .unsure; return }
        if isWeb, !isLarge { self = .online; return }
        // Over the plain link of a proxy: a file for sure, only not whose.
        self = isLarge || Self.release.matches("\(text)\n\(s.file ?? "")") || Self.mixed.matches("\(s.addonName ?? "") \(s.addonID ?? "") \(host)") ? .unsure : .online
    }

    /// The link of a torrent engine: Pier's own, a streaming server's or TorrServer's.
    private static func ownEngine(_ address: URLComponents?) -> Bool {
        guard let address else { return false }
        let isHere = ["127.0.0.1", "localhost", "::1", "[::1]"].contains(address.host ?? "")
        if isHere || address.port == 11470 || address.port == 12470, hashPath.matches(address.path) { return true }
        return address.path.range(of: #"/stream(/|$)"#, options: .regularExpression) != nil
            && address.queryItems?.contains { $0.name == "link" && $0.value.map(hash.matches) == true } == true
    }

    private static let service = "real-?debrid|torbox|all-?debrid|premiumize|debrid-?link|offcloud|easydebrid|put\\.?io|debrider|pikpak|seedr|stremthru"
    private static let serviceName = Pattern.word(service.replacingOccurrences(of: "-?", with: #"[\s_-]?"#))
    private static let serviceInGroup = Pattern(#"(?:^|\|)(?:"# + service + #")(?:\||$)"#)
    private static let serviceHost = Pattern(#"(?:^|\.)(?:real-debrid\.(?:com|cloud)|torbox\.(?:app|cx)|tb-cdn\.\w+|alldebrid\.com|debrid\.it|premiumize\.me|energycdn\.com|debrid-link\.(?:com|fr)|debrid\.link|offcloud\.com|easydebrid\.com|put\.io|debrider\.app|pikpak\.com|seedr\.cc)$"#)
    private static let servicePath = Pattern("/(?:" + service + ")(?:/|$)")
    /// The short names between brackets or before a mark: [RD+], TRB ⚡.
    private static let shortName = Pattern(#"(?m)\[(?:RD|AD|PM|DL|TB|TRB|OC|ED|ST|P\.?IO|PKP|SDR|QB-WD)(?:[^\p{L}\d\]][^\]]*)?\]|(?<![\p{L}\d])(?:RD|AD|PM|DL|TB|TRB|OC|ED|ST|PKP|SDR|QB-WD)\s*(?:[+⚡✅⏳⬇❌]|🔻)|\((?:RD|AD|PM|TB|TRB|OC|ED)\+?\)|^(?:RD|AD|PM|TB|TRB)(?=\s|$)"#, capitals: true)
    /// Marks of the usual layouts for "ready at a debrid service" or "not yet".
    private static let readyMark = Pattern(#"🎫|🎟|\(Instant\b|⚡\x{FE0F}?\s*(?:Ready|instant)\b|❌\s*Not\s+Ready\b|\b(?:un)?cached\b|🧲"#)
    private static let debridMark = Pattern(#"\[(?:realdebrid|real-debrid|torbox|alldebrid|all-debrid|premiumize|debridlink|debrid-link|easydebrid|offcloud|rd|ad|pm|dl|tb|trb|oc|ed|putio)(?:\+|⚡|✅|⬇|⏳|\]|\s)|\b(?:rd|ad|pm|dl|tb|oc)\s*download\b|[⬇⏳⌛⏬☁⚡✅]|🔽"#)
    private static let seederMark = Pattern(#"👤\s*\d|👥\s*\d|🌱\s*\d|(?<![\p{L}\d])(?:seed(?:er)?s?|peers)\s*[:=]?\s*\d|(?<![\p{L}\d])S:\s*\d+\s+[PL]:\s*\d"#)
    private static let torrentWord = Pattern.word("torrents?|magnet|p2p")
    private static let usenetWord = Pattern.word("usenet|nzb(?:geek|dav)?|nntp|easynews|newshosting|sabnzbd|altmount")
    /// Add-ons that hand over torrents, usenet and web links all the same way.
    private static let mixed = Pattern("aiostreams|torrentio|comet|mediafusion|stremthru|jackettio|streamfusion|knightcrawler|elfhosted|debridio|torbox|annatar|torrent|peerflix|zilean|prowlarr|jackett|debrid")
    /// How releases of files are named: no website calls its stream that.
    private static let release = Pattern(#"\b(?:remux|blu-?ray|bdrip|brrip|bdremux|web-?dl|webrip|dvdrip|hdtv)\b|\b[xh]\.?26[45]-[a-z\d]{2,}\b"#)
    private static let webStream = Pattern(#"\.(?:m3u8|mpd)(?:[?#]|$)|/(?:hls|dash|manifest|playlist)(?:/|$|\?)"#)
    private static let nzb = Pattern(#"\.nzb(?:[?#]|$)"#)
    private static let easynews = Pattern(#"(?:^|\.)easynews\.com$"#)
    private static let torrentURL = Pattern("^(?:magnet|torrent):")
    private static let hash = Pattern("[0-9a-f]{40}")
    private static let hashPath = Pattern(#"/[0-9a-f]{40}(?:/|$)"#)
}

/// The lists a source can stand in.
enum SourceKind: String, CaseIterable, Hashable, Sendable {
    case all, torrents, online
    var title: String { self == .all ? "All" : self == .torrents ? "Torrents" : "Online streaming" }
    /// Usenet stands with the torrents: both are files that a service fetches. So does what doesn't say where it is from.
    /// With torrents switched off only online is left, so what doesn't say stands there; otherwise it would be nowhere.
    func holds(_ origin: SourceOrigin, torrentsOff: Bool = false) -> Bool {
        self == .all || (self == .online) == (origin.isOnline || (torrentsOff && origin == .unsure))
    }
}

/// A name in words: pictures and flags dropped, nothing left hanging. Empty when there were only pictures.
enum SourceName {
    static func words(_ name: String?) -> String {
        var out = String.UnicodeScalarView()
        for character in name ?? "" {
            let scalars = character.unicodeScalars
            let isPicture = scalars.contains { $0.properties.isEmojiPresentation || (0x1F1E6...0x1F1FF).contains($0.value) || $0.value == 0x20E3 || $0.value == 0xFE0F }
                || (scalars.first.map { $0.properties.isEmoji && $0.value > 0x2000 } ?? false)
            if isPicture { out.append(" ") } else { out.append(contentsOf: scalars.filter { !(0x200B...0x200D).contains($0.value) && $0.value != 0xFEFF && $0.value != 0x2060 }) }
        }
        let joined = brackets.dropped(from: String(out)).split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let left = joined.trimmingCharacters(in: CharacterSet(charactersIn: " |·•:,;/_–—-"))
        return left.contains { $0.isLetter || $0.isNumber } ? left : ""
    }
    /// The place a stream comes from: the first line of its name without the size of its picture, else its add-on.
    static func server(_ name: String?, addon: String?) -> String {
        let line = quality.dropped(from: (name ?? "").split(separator: "\n", omittingEmptySubsequences: false).first.map(String.init) ?? "", for: "")
        let words = words(line), other = self.words(addon)
        return !words.isEmpty ? words : other.isEmpty ? addon ?? "" : other
    }
    private static let brackets = Pattern(#"\(\s*\)|\[\s*\]"#)
    private static let quality = Pattern(#"\b(\d{3,4}p|4k)\b"#)
}
