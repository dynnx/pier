import Foundation

/// What Live TV's "On now" page shows: the programmes that are on, by kind, each channel once and under a name a
/// person would use. Everything here is for display; the lists stay as they are. The same rules as the computer version.
enum OnNow {
    enum Kind: String, CaseIterable, Sendable {
        case sports, movies, shows, docs, kids, news, music, other

        var title: String {
            switch self {
            case .sports: "Sports"
            case .movies: "Movies"
            case .shows: "Shows"
            case .docs: "Documentaries"
            case .kids: "Kids"
            case .news: "News"
            case .music: "Music"
            case .other: "More on now"
            }
        }

        fileprivate var rank: Double {
            switch self {
            case .sports, .movies: 3
            case .shows, .docs: 2
            case .kids, .other: 1
            case .music, .news: 0
            }
        }
    }

    struct Channel: Hashable, Sendable, Identifiable {
        var id: String
        var name: String
        var group: String?
        var guideID: String?
        /// `tvg-country`.
        var country: String?

        init(id: String, name: String, group: String? = nil, guideID: String? = nil, country: String? = nil) {
            self.id = id
            self.name = name
            self.group = group
            self.guideID = guideID
            self.country = country
        }
    }

    struct Programme: Hashable, Sendable {
        var title: String
        var summary: String?
        var category: String?
        var icon: String?
        var start: Date
        var end: Date

        init(title: String, summary: String? = nil, category: String? = nil, icon: String? = nil, start: Date, end: Date) {
            self.title = title
            self.summary = summary
            self.category = category
            self.icon = icon
            self.start = start
            self.end = end
        }
    }

    struct Label: Hashable, Sendable {
        var name: String
        /// "1080p", "HD", "4K".
        var quality: String?
        var lines = 0
        var country: String?
        /// The list says it does not play everywhere or all day.
        var isLimited = false

        var countryName: String? { country.map { LiveCountryTable.names[$0] ?? $0 } }
    }

    /// A channel ready to be shown.
    struct Listed: Hashable, Sendable {
        var channel: Channel
        var label: Label
        var kind: Kind
        /// Watched before or a favorite.
        var isMine: Bool
        var programmes: [Programme]
    }

    struct Playing: Hashable, Sendable, Identifiable {
        var listed: Listed
        var current: Programme?
        var next: Programme?
        /// What the programme itself is, which may differ from its channel.
        var shows: Kind
        /// From 0 to 1. Missing for an entry that fills most of a day.
        var progress: Double?

        var id: String { listed.channel.id }
        var channel: Channel { listed.channel }
        var label: Label { listed.label }
    }

    struct Row: Sendable, Identifiable {
        var kind: Kind
        var items: [Playing]
        var id: Kind { kind }
    }

    struct Soon: Hashable, Sendable, Identifiable {
        var item: Playing
        var programme: Programme
        var id: String { item.id }
    }

    // MARK: Words

    private struct Words: @unchecked Sendable {
        let expression: NSRegularExpression
        init(_ pattern: String, caseSensitive: Bool = false) {
            expression = try! NSRegularExpression(pattern: pattern, options: caseSensitive ? [] : [.caseInsensitive])
        }
        func match(_ text: String) -> [String?]? {
            guard let found = expression.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
            return (0..<found.numberOfRanges).map { Range(found.range(at: $0), in: text).map { String(text[$0]) } }
        }
        func fits(_ text: String) -> Bool {
            expression.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
        }
        func replace(_ text: String, with new: String) -> String {
            expression.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: new)
        }
        func replace(_ text: String, _ new: ([String?]) -> String?) -> String {
            var out = text
            for found in expression.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
                let parts = (0..<found.numberOfRanges).map { Range(found.range(at: $0), in: text).map { String(text[$0]) } }
                guard let new = new(parts), let range = Range(found.range, in: out) else { continue }
                out.replaceSubrange(range, with: new)
            }
            return out
        }
    }

    private static let adult = Words(#"(?<!\p{L})(xxx|adult(s|os|e|es)?(?! ?swim)|porn\p{L}*|hardcore|nsfw|erot\p{L}*|playboy|brazzers|hustler|dorcel|penthouse|взросл\p{L}*)(?!\p{L})|(?<!\d)18\s*\+|\+\s*18(?!\d)"#)
    /// Words that say more about a group than about a channel: "Sex and the City" is a series.
    private static let notForAll = Words(#"(?<!\p{L})(ppv|vip|sex)(?!\p{L})"#)
    private static let onlySigns = Words(#"^[\s#*\-=._|~>]+$"#)

    /// An adult channel, or a heading written as a channel.
    static func isJunk(_ name: String) -> Bool { adult.fits(name) || onlySigns.fits(name) }
    /// A group of adult or pay-per-view channels.
    static func isJunkGroup(_ group: String) -> Bool { isJunk(group) || notForAll.fits(group) }

    /// "News" before "sports" and "kids" before "movies": "Disney Movies" is for children.
    private static let channelKinds: [(Kind, Words)] = [
        (.kids, Words(#"\b(kids?|cartoons?|disney|nick(elodeon| jr)?|junior(?!\s+\p{L})|baby ?tv|boomerang|cbeebies|kinder|enfants|infantil|animation)\b"#)),
        (.news, Words(#"\b(news|cnn|msnbc|cnbc|bloomberg|newsmax|al\s?jazeera|nachrichten|noticias|weather)\b"#)),
        (.sports, Words(#"\b(sports?|deportes|espn\w*|bein|nfl|nba|mlb|nhl|ufc|wwe|boxing|football|soccer|f[uú]tbol|dazn|golf|tennis|nascar|motogp|formula|eurosport)\b"#)),
        (.docs, Words(#"\b(document\w*|dokumentation\w*|discovery|history|nat\s?geo|national\s?geographic|science|animals?|smithsonian|nature|earth)\b"#)),
        (.movies, Words(#"\b(movies?|cinema|films?|filme|hbo|cinemax|starz|showtime|tcm|mgm|paramount|pel[ií]culas)\b"#)),
        (.music, Words(#"\b(music|musik|m[uú]sica|mtv|vevo|vh1|kerrang|stingray|trace|hits)\b"#)),
        (.shows, Words(#"\b(entertain\w*|series|comedy|drama|lifestyle|reality|unterhaltung|bravo|tlc|tnt|fx|amc|classic)\b"#)),
    ]

    private static let programmeKinds: [(Kind, Words)] = [
        (.kids, Words(#"\b(kids?|child\w*|kinder\w*|cartoons?|enfants|jeunesse|infantil|animat\w*|anima[cç]i\w*)\b"#)),
        (.news, Words(#"\b(news|newscast|nachrichten|noticias|journal|weather|current affairs)\b"#)),
        (.sports, Words(#"\b(sports?|deportes|football|soccer|basketball|baseball|hockey|tennis|golf|motorsport|fu(ß|ss)ball|racing)\b"#)),
        (.docs, Words(#"\b(document\w*|dokument\w*|doku\w*|nature|science|history|wildlife|educational)\b"#)),
        (.movies, Words(#"\b(movies?|films?|spielfilm\w*|pel[ií]culas?|cinema)\b"#)),
        (.music, Words(#"\b(music\w*|musik|m[uú]sica|concert)\b"#)),
        (.shows, Words(#"\b(series|serie|shows?|sitcom|soap|drama|comedy|reality|entertainment|unterhaltung|game show|talk)\b"#)),
    ]

    private static func kind(_ kinds: [(Kind, Words)], _ text: String?) -> Kind? {
        guard let text, !text.isEmpty else { return nil }
        return kinds.first { $0.1.fits(text) }?.0
    }

    /// The channel's kind: by its group first, since the maker of the list chose that.
    static func kind(of channel: Channel) -> Kind {
        kind(channelKinds, channel.group) ?? kind(channelKinds, channel.name) ?? .other
    }

    static func kind(of programme: Programme, on channel: Kind) -> Kind { kind(programmeKinds, programme.category) ?? channel }

    // MARK: Names

    private static let qualityLines = ["8K": 4320, "4K": 2160, "UHD": 2160, "FHD": 1080, "HD": 720, "SD": 480]
    private static let quality = Words(#"^(8k|4k|uhd|fhd|hd|sd|\d{3,4}[pi])$"#)
    private static let codec = Words(#"^(hevc|h\.?26[45]|x26[45]|50fps|60fps)$"#)
    private static let limited = Words(#"geo.?block|not 24|offline|blocked"#)
    private static let alsoWords: Set<String> = ["NO", "IN", "IT", "ME", "IS", "BE", "TO", "SO", "AM", "AT", "MY", "DO"]
    private static let smallQuality = Words("[ᵁᶠ]?ᴴᴰ|ᴿᴬᵂ|⁴ᴷ|⁶⁰ᶠᵖˢ", caseSensitive: true)
    private static let raw = Words(#"\b(HD|FHD|UHD|4K|HEVC) RAW\b"#, caseSensitive: true)
    private static let edges = Words(#"^[\s#*|►▶▷»>•●★◉~_=-]+|[\s#*|►▶▷»>•●★◉~_=-]+$"#)
    private static let spaces = Words(#"\s+"#)
    private static let brackets = Words(#"[(\[{]([^()\[\]{}]*)[)\]}]"#)
    private static let front = Words(#"^(\p{L}{2,14})\s*([:|►▶»•▎]|(?<=\s)-(?=\s))\s*(?=\S)"#)
    private static let shortCode = Words("^[A-Z]{2,3}$", caseSensitive: true)
    private static let lastWord = Words(#"^(.+?)[\s|·-]+(\S+)$"#)
    private static let letter = Words(#"\p{L}"#)
    private static let letterOrDigit = Words(#"[\p{L}\p{N}]"#)
    private static let guideCountry = Words(#"\.([a-z]{2})(?:@.*)?$"#)
    private static let lines = Words(#"\d[pi]$"#)

    private static func decorated(_ name: String) -> String {
        var text = smallQuality.replace(name) { " " + ($0[0] ?? "").precomposedStringWithCompatibilityMapping }
        text = raw.replace(text, with: "$1")
        text = edges.replace(text, with: "")
        return spaces.replace(text, with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// "ESPN (United States) (432p)" is ESPN, in 432p, from the United States.
    static func label(_ channel: Channel) -> Label {
        var label = Label(name: "")
        func note(_ text: String) -> Bool {
            let word = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if quality.fits(word) {
                if label.quality == nil { label.quality = lines.fits(word) ? word.lowercased() : word.uppercased() }
                return true
            }
            if codec.fits(word) { return true }
            if limited.fits(word) { label.isLimited = true; return true }
            guard let code = LiveCountryTable.code(word: word) else { return false }
            if label.country == nil { label.country = code }
            return true
        }
        var name = decorated(String(channel.name.prefix(300)))
        // From the front, so that the first country named wins.
        let inside = brackets.expression.matches(in: name, range: NSRange(name.startIndex..., in: name))
            .compactMap { Range($0.range(at: 1), in: name).map { String(name[$0]) } }
        let noted = Set(inside.filter { note($0) })
        name = brackets.replace(name) { noted.contains($0[1] ?? "") ? " " : nil }.trimmingCharacters(in: .whitespacesAndNewlines)
        // A country in front counts only with a sign behind it, and a dash only after a short code:
        // "IT: Rai 1" and "DE - Kanal", not "It Takes Two", "India - A Love Story" or "France: 24".
        if let found = front.match(name), let whole = found[0], let word = found[1] {
            let rest = String(name.dropFirst(whole.count))
            let fits = found[2] != "-" || (shortCode.fits(word) && !alsoWords.contains(word))
            if fits, letter.fits(rest), let code = LiveCountryTable.code(word: word) {
                if label.country == nil { label.country = code }
                name = rest
            }
        }
        while let last = lastWord.match(name), let word = last[2], let rest = last[1], quality.fits(word) || codec.fits(word) {
            _ = note(word)
            name = rest
        }
        name = decorated(name)
        if label.country == nil {
            label.country = LiveCountryTable.code(group: channel.group)
                ?? channel.country.flatMap { $0.split(whereSeparator: { $0 == ";" || $0 == "," || $0.isWhitespace }).first }
                    .flatMap { LiveCountryTable.code(word: String($0)) }
                ?? channel.guideID.flatMap { guideCountry.match($0)?[1] }.flatMap { LiveCountryTable.code(word: $0) }
        }
        label.name = letterOrDigit.fits(name) ? name : channel.name.trimmingCharacters(in: .whitespacesAndNewlines)
        if let shown = label.quality { label.lines = qualityLines[shown] ?? Int(shown.prefix { $0.isNumber }) ?? 0 }
        return label
    }

    private static let notPlain = Words(#"[^\p{L}\p{N}+&!]+"#)
    private static func plain(_ text: String) -> String { notPlain.replace(text.lowercased(), with: "") }

    // MARK: One channel, once

    private static func guideID(_ item: Listed) -> String? {
        let id = item.channel.guideID?.lowercased().split(separator: "@", omittingEmptySubsequences: false).first.map(String.init) ?? ""
        return id.isEmpty ? nil : id
    }

    /// The guide of one says what is on the other: nothing speaks against them being one channel.
    private static func isSameGuide(_ a: Listed, _ b: Listed) -> Bool {
        guard let one = guideID(a), let other = guideID(b) else { return true }
        return one == other
    }

    /// Two stations with one name, such as local ones, show different programmes.
    private static func isOneStation(_ a: Listed, _ b: Listed) -> Bool {
        if isSameGuide(a, b) || a.programmes.isEmpty || b.programmes.isEmpty { return true }
        func key(_ one: Programme) -> String { "\(Int(one.start.timeIntervalSince1970))|\(plain(one.title))" }
        let shown = Set(a.programmes.prefix(40).map(key))
        return b.programmes.prefix(40).contains { shown.contains(key($0)) }
    }

    private static func isBetter(_ a: Listed, than b: Listed) -> Bool {
        if a.isMine != b.isMine { return a.isMine }
        if a.label.isLimited != b.label.isLimited { return !a.label.isLimited }
        return a.label.lines > b.label.lines
    }

    /// Both are the same channel: the better stream, with a guide that is its own.
    private static func join(_ a: Listed, _ b: Listed) -> Listed {
        var (stream, other) = isBetter(b, than: a) ? (b, a) : (a, b)
        if !stream.programmes.isEmpty || other.programmes.isEmpty { return stream }
        guard isSameGuide(a, b) else { return other }
        stream.programmes = other.programmes
        return stream
    }

    /// Each channel once, where it first stood, played from its best stream: one this person already watches, then one
    /// without a warning in its name, then the sharpest. Equal means the same name and country; one that names no
    /// country joins the only country there is.
    static func onceEach(_ list: [Listed]) -> [Listed] {
        var countries: [String: Set<String>] = [:]
        for item in list { if let country = item.label.country { countries[plain(item.label.name), default: []].insert(country) } }
        var out: [Listed] = []
        var places: [String: [Int]] = [:]
        for item in list {
            let text = plain(item.label.name)
            let name = text.isEmpty ? item.channel.id : text
            let known = countries[name] ?? []
            let key = "\(name)|\(item.label.country ?? (known.count == 1 ? known.first! : ""))"
            if let at = places[key]?.first(where: { isOneStation(out[$0], item) }) {
                out[at] = join(out[at], item)
            } else {
                places[key, default: []].append(out.count)
                out.append(item)
            }
        }
        return out
    }

    /// The names on one page that need their country beside them.
    static func needsCountry(_ labels: [Label]) -> Set<String> {
        var countries: [String: Set<String>] = [:]
        for label in labels { countries[plain(label.name), default: []].insert(label.country ?? "") }
        return Set(labels.filter { (countries[plain($0.name)]?.count ?? 0) > 1 }.map(\.name))
    }

    // MARK: Now

    private static let noTitle = Words(#"^(no (info\w*|data|programme?s?|title|epg|guide)( (info\w*|data|available|found|listings?))*|to be announced|tb[ad]|unknown|n/?a|off[- ]?air|sign[- ]?off|keine (informationen|angaben|daten)\b.*|programme?|sendepause|[^\p{L}\p{N}]*)$"#)
    private static let filler = Words(#"^(paid program\w*|infomercials?|teleshopping|teleshop|dauerwerbesendung|home shopping)$"#)
    private static let tooLong: TimeInterval = 6 * 3600

    private static func isFiller(_ programme: Programme) -> Bool {
        filler.fits(programme.title.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// False for "No information" and for a guide that only repeats the channel's name.
    static func isProgramme(_ programme: Programme, _ label: Label) -> Bool {
        let title = programme.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return !title.isEmpty && !noTitle.fits(title) && plain(title) != plain(label.name)
    }

    static func playing(_ listed: Listed, at now: Date) -> Playing {
        let list = listed.programmes
        var current = list.last { $0.start <= now && now < $0.end }
        var next = list.first { $0.start >= (current?.end ?? now) }
        // A guide that ended long ago, or starts another day, says nothing.
        if let known = current, !isProgramme(known, listed.label) { current = nil }
        if let known = next, !isProgramme(known, listed.label) || known.start.timeIntervalSince(now) > 86_400 { next = nil }
        let length = current.map { $0.end.timeIntervalSince($0.start) } ?? 0
        return Playing(listed: listed, current: current, next: next,
                       shows: current.map { kind(of: $0, on: listed.kind) } ?? listed.kind,
                       progress: current.flatMap { length > 0 && length <= tooLong ? min(1, max(0, now.timeIntervalSince($0.start) / length)) : nil })
    }

    /// What follows on that channel, without entries that say nothing.
    static func later(_ item: Playing, at now: Date, limit: Int) -> [Programme] {
        let from = item.current?.end ?? now
        return Array(item.listed.programmes.lazy.filter { $0.start >= from && isProgramme($0, item.label) }.prefix(limit))
    }

    private static func weight(_ item: Playing, _ now: Date) -> Double {
        guard let current = item.current else { return item.listed.isMine ? -20 : -30 }
        var weight = item.shows.rank
        if item.listed.isMine { weight += 4 }
        if current.icon != nil { weight += 4 }
        if current.summary?.isEmpty == false { weight += 1 }
        if current.end.timeIntervalSince(now) >= 600 { weight += 2 }
        if item.progress == nil { weight -= 8 }
        if isFiller(current) { weight -= 12 }
        return weight
    }

    private static func sameProgramme(_ item: Playing) -> String {
        guard let current = item.current else { return item.id }
        let title = plain(current.title)
        return "\(title.isEmpty ? current.title : title)|\(Int(current.start.timeIntervalSince1970))"
    }

    private static func withProgrammesFirst(_ items: [Playing]) -> [Playing] {
        items.filter { $0.current != nil } + items.filter { $0.current == nil }
    }

    /// The programmes for the big picture and the list beside it. No channel name and no programme twice, and no more
    /// than two of a kind while there is something else. A channel without a programme only comes after every one that has one.
    static func pickLead(_ items: [Playing], at now: Date, count: Int) -> [Playing] {
        let ranked = items.enumerated().map { (item: $0.element, at: $0.offset, weight: weight($0.element, now)) }
            .sorted { $0.weight != $1.weight ? $0.weight > $1.weight : $0.at < $1.at }.map(\.item)
        var out: [Playing] = []
        var names = Set<String>()
        var kinds: [Kind: Int] = [:]
        for strict in [true, false] {
            for item in ranked where out.count < count {
                let name = plain(item.label.name), programme = sameProgramme(item)
                if names.contains(name) || names.contains(programme) { continue }
                if strict, item.current == nil || kinds[item.shows, default: 0] >= 2 { continue }
                names.formUnion([name, programme])
                kinds[item.shows, default: 0] += 1
                out.append(item)
            }
        }
        return withProgrammesFirst(out)
    }

    /// Keeps what is on top until its programme ends, so that nothing changes under the finger or the focus.
    static func keepLead(_ before: [Playing], _ fresh: [Playing], _ items: [Playing]) -> [Playing] {
        guard let first = before.first, first.current != nil || fresh.first?.current == nil else { return fresh }
        let byID = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let kept: [Playing?] = before.map { old in
            guard let item = byID[old.id] else { return nil }
            // A place without a programme is free as soon as there is one to show.
            if item.current == nil, fresh.first?.current != nil { return nil }
            return item.current?.start == old.current?.start && item.current?.title == old.current?.title ? item : nil
        }
        let used = Set(kept.compactMap { $0 }.flatMap { [$0.id, sameProgramme($0)] })
        var spare = fresh.filter { !used.contains($0.id) && !used.contains(sameProgramme($0)) }[...]
        var out = kept.compactMap { $0 ?? spare.popFirst() }
        while out.count < fresh.count, let next = spare.popFirst() { out.append(next) }
        return withProgrammesFirst(out)
    }

    /// One row for each kind that has at least three programmes on.
    static func rows(_ items: [Playing], limit: Int = 24, least: Int = 3) -> [Row] {
        var rows: [Kind: [Playing]] = [:]
        var seen = Set<String>()
        for item in items where item.current != nil && seen.insert(sameProgramme(item)).inserted { rows[item.shows, default: []].append(item) }
        // Too few for a row of their own are not lost.
        for kind in Kind.allCases where kind != .other && (rows[kind]?.count ?? 0) < least {
            if let few = rows.removeValue(forKey: kind) { rows[.other, default: []] += few }
        }
        return Kind.allCases.compactMap { kind in
            guard let list = rows[kind], !list.isEmpty else { return nil }
            let real = list.filter { !isFiller($0.current!) }, rest = list.filter { isFiller($0.current!) }
            return Row(kind: kind, items: Array((real + rest).prefix(limit)))
        }
    }

    /// What begins within the hour, soonest first. Another part of what is on is not news.
    static func startingSoon(_ items: [Playing], at now: Date, limit: Int) -> [Soon] {
        var seen = Set<String>()
        var found: [(soon: Soon, rank: Double)] = []
        for (at, item) in items.enumerated() {
            guard let programme = item.next, programme.start > now, programme.start.timeIntervalSince(now) <= 3600, !isFiller(programme) else { continue }
            let text = plain(programme.title), title = text.isEmpty ? programme.title : text
            if let current = item.current, plain(current.title) == title { continue }
            guard seen.insert(title).inserted else { continue }
            found.append((Soon(item: item, programme: programme),
                          (item.listed.isMine ? 4 : 0) + kind(of: programme, on: item.listed.kind).rank - Double(at) / 10_000))
        }
        return found.sorted { $0.rank > $1.rank }.prefix(limit).map(\.soon).sorted { $0.programme.start < $1.programme.start }
    }

    /// Said to be for children, or nothing said at all.
    private static func isForChildren(_ programme: Programme) -> Bool {
        guard let category = programme.category?.trimmingCharacters(in: .whitespacesAndNewlines), !category.isEmpty else { return true }
        return kind(programmeKinds, category) == .kids
    }

    /// On a child's profile only children's channels are put forward, and only such programmes.
    static func forChild(_ items: [Playing]) -> [Playing] {
        items.filter { $0.listed.kind == .kids && ($0.current.map(isForChildren) ?? true) }.map {
            var item = $0
            if let next = item.next, !isForChildren(next) { item.next = nil }
            item.listed.programmes.removeAll { !isForChildren($0) }
            return item
        }
    }

    // MARK: The lists

    /// All channels by kind, in the order of the list. Done once for a list, away from the screen.
    static func index(_ channels: [Channel]) -> [Kind: [Channel]] {
        enum Group { case junk, kind(Kind?) }
        var out: [Kind: [Channel]] = [:]
        var groups: [String: Group] = [:]
        for channel in channels {
            let name = channel.group ?? ""
            let group: Group
            if let known = groups[name] { group = known } else {
                group = !name.isEmpty && isJunkGroup(name) ? .junk : .kind(kind(channelKinds, name))
                groups[name] = group
            }
            guard case .kind(let kind) = group, !isJunk(channel.name) else { continue }
            out[kind ?? Self.kind(channelKinds, channel.name) ?? .other, default: []].append(channel)
        }
        return out
    }

    private static let withGuide = 40
    private static let withoutGuide = 12
    /// A guide full of old programmes is not read to its end.
    private static let tries = 400

    /// The few hundred channels the page works with: this person's own first, then for each kind the first ones with a
    /// guide and a few without.
    /// Lets the screen draw in between: a guide by name is slow to search.
    @MainActor
    static func gather(_ index: [Kind: [Channel]], mine: [Channel], shown: Set<String>? = nil, at now: Date, programmes: (Channel) -> [Programme]) async -> [Listed] {
        // A favorite in a group that was hidden stays hidden here too.
        let mine = shown.map { shown in mine.filter { shown.contains($0.id) } } ?? mine
        var listed: [Listed] = []
        var seen = Set<String>()
        func add(_ channel: Channel, _ kind: Kind, mine: Bool, _ programmes: [Programme]) {
            guard seen.insert(channel.id).inserted else { return }
            listed.append(Listed(channel: channel, label: label(channel), kind: kind, isMine: mine, programmes: programmes))
        }
        for channel in mine where !isJunkGroup(channel.group ?? "") && !isJunk(channel.name) {
            add(channel, kind(of: channel), mine: true, programmes(channel))
        }
        var without: [(Channel, Kind)] = []
        for kind in Kind.allCases {
            var full = 0, empty = 0, tries = tries
            for channel in index[kind] ?? [] where !seen.contains(channel.id) {
                if full >= withGuide || tries <= 0 { break }
                tries -= 1
                if tries.isMultiple(of: 40) { await Task.yield() }
                if Task.isCancelled { return [] }
                let list = programmes(channel)
                if let last = list.last, last.end > now {
                    add(channel, kind, mine: false, list)
                    full += 1
                } else if empty < withoutGuide {
                    without.append((channel, kind))
                    empty += 1
                }
            }
        }
        for (channel, kind) in without { add(channel, kind, mine: false, []) }
        return onceEach(listed)
    }

    /// Everything the page shows at one moment.
    struct Page: Sendable {
        var lead: [Playing] = []
        var soon: [Soon] = []
        var rows: [Row] = []
        /// Names two channels share, so their country is shown.
        var needsCountry: Set<String> = []
        var isEmpty: Bool { lead.isEmpty }
        var top: [Playing] { Array(lead.prefix(OnNow.topCount)) }
        var beside: [Playing] { Array(lead.dropFirst(OnNow.topCount)) }

        /// The country only where two would read the same.
        func name(_ label: Label) -> String {
            guard needsCountry.contains(label.name), let country = label.countryName else { return label.name }
            return "\(label.name), \(country)"
        }
    }

    /// Four in the big picture, five beside or under it.
    static let topCount = 4
    static let leadCount = 9
    /// How far ahead a programme is of use to this page.
    static let window: TimeInterval = 12 * 3600

    /// "1h 24m left"
    static func left(_ programme: Programme, at now: Date) -> String {
        "\(duration(max(1, Int((programme.end.timeIntervalSince(now) / 60).rounded(.up))))) left"
    }
    /// "in 20 min"
    static func until(_ date: Date, at now: Date) -> String {
        "in \(max(1, Int((date.timeIntervalSince(now) / 60).rounded(.up)))) min"
    }
    private static func duration(_ minutes: Int) -> String {
        minutes < 60 ? "\(minutes)m" : minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m"
    }

    static func page(_ listed: [Listed], at now: Date, isChild: Bool, before: [Playing]) -> Page {
        var items = listed.map { playing($0, at: now) }
        if isChild { items = forChild(items) }
        let lead = keepLead(before, pickLead(items, at: now, count: leadCount), items)
        return Page(lead: lead, soon: startingSoon(items, at: now, limit: 8), rows: rows(items),
                    needsCountry: needsCountry(items.map(\.label)))
    }
}
