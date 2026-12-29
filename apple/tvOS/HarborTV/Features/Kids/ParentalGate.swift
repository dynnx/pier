import Foundation

// MARK: - Settings

extension SettingKey where Value == String {
    /// Highest US movie certificate a kid profile may see. Upstream's kids space caps discover at "PG".
    static let kidsMaxMovieCertification = SettingKey("kids.maxMovieCertification", default: "PG")
    /// Highest US TV rating a kid profile may see when a title carries one.
    static let kidsMaxTVCertification = SettingKey("kids.maxTVCertification", default: "TV-PG")
}

extension SettingKey where Value == Int {
    /// Age level of the kids space (upstream offers 3, 5, 7, 9 and 12; 7 is its default).
    static let kidsAgeBand = SettingKey("kids.ageBand", default: 7)
    /// The step a child picked on its own Kids page, below its limit; 0 shows everything up to the limit.
    static let kidsAgesShown = SettingKey("kids.agesShown", default: 0)
}

extension SettingKey where Value == [String] {
    /// Rooms a kid profile sees (RoomID raw values). Upstream confines a kid profile to the Kids room.
    static let kidsAllowedRooms = SettingKey("kids.allowedRooms", default: [RoomID.kids.rawValue])
}

// MARK: - Gate

/// What a kid profile (`Profile.isKid`) may see. The rules are upstream's kids filters: movies capped at a US
/// certificate, Horror and Thriller excluded, adult content never, and the stricter genre rule for sources
/// that cannot be capped by certificate (Cinemeta, search results).
enum ParentalGate {
    /// TMDB genre ids upstream excludes from every kids query (`without_genres=27,53`).
    static let excludedGenreIDs = [27, 53]
    /// The same exclusion by name, for items that only carry genre names.
    static let excludedGenres: Set<String> = ["horror", "thriller"]
    /// Genres upstream refuses for Cinemeta-sourced kids rows.
    static let unsafeGenres: Set<String> = ["action", "biography", "crime", "history", "horror", "romance", "thriller", "war"]
    static let ageBands = [3, 5, 7, 9, 12]

    private static let movieOrder = ["G", "PG", "PG-13", "R", "NC-17"]
    private static let tvOrder = ["TV-Y", "TV-G", "TV-Y7", "TV-PG", "TV-14", "TV-MA"]
    /// Rough viewer age behind each US certificate, to compare against numeric certificates from other countries.
    private static let certificateAge: [String: Int] = [
        "G": 0, "PG": 9, "PG-13": 13, "R": 17, "NC-17": 18,
        "TV-Y": 0, "TV-G": 0, "TV-Y7": 7, "TV-PG": 9, "TV-14": 14, "TV-MA": 17,
    ]
    private static let alwaysAdult: Set<String> = ["NC-17", "X", "XXX", "R18", "R18+", "18+", "TV-MA", "AO", "R+", "RX"]
    private static let everyone: Set<String> = ["U", "ALL", "TP", "L", "AL", "ATP"]

    // MARK: Profile state

    /// True while the active profile is a kid profile.
    static var isActive: Bool { AppSettings.shared.activeProfile.isKid }

    /// Adult catalogs and adult search results are never shown to a kid profile, whatever "show adult" says.
    static var includeAdult: Bool { !isActive && AppSettings.shared[.showAdult] }

    /// The age level picked for the kids space, snapped to one of `ageBands`.
    static var ageBand: Int {
        get {
            let stored = AppSettings.shared[.kidsAgeBand]
            return ageBands.min { abs($0 - stored) < abs($1 - stored) } ?? 7
        }
        set { AppSettings.shared[.kidsAgeBand] = newValue }
    }

    /// The step the Kids page shows. A child's own pick only narrows that page: it never changes the limit or the age (BUG 609).
    static var shownAgeBand: Int {
        get {
            let picked = AppSettings.shared[.kidsAgesShown]
            return isActive && picked > 0 ? min(picked, ageBand) : ageBand
        }
        set {
            if isActive { AppSettings.shared[.kidsAgesShown] = newValue < ageBand ? newValue : 0 } else { ageBand = newValue }
        }
    }
    /// The steps to pick from there: for a child none above its limit.
    static var ageSteps: [Int] { isActive ? ageBands.filter { $0 <= ageBand } : ageBands }

    /// The movie certificate cap in force: the parent's setting, lowered further by a young age band.
    static var maxMovieCertification: String { maxMovieCertification(at: ageBand) }
    static func maxMovieCertification(at ageBand: Int) -> String {
        let setting = normalized(AppSettings.shared[.kidsMaxMovieCertification])
        let limit = movieOrder.firstIndex(of: setting) ?? 1
        let band: Int
        switch ageBand {
        case ..<7: band = 0
        case ..<12: band = 1
        default: band = 2
        }
        return movieOrder[min(limit, band)]
    }

    /// The TV rating cap in force.
    static var maxTVCertification: String {
        let setting = normalized(AppSettings.shared[.kidsMaxTVCertification])
        let limit = tvOrder.firstIndex(of: setting) ?? 3
        let band: Int
        switch ageBand {
        case ..<7: band = 1
        case ..<12: band = 2
        default: band = 3
        }
        return tvOrder[min(limit, band)]
    }

    /// Little kids (under 7) only get shows TMDB files under its Kids genre.
    static var kidsGenreOnlyTV: Bool { kidsGenreOnlyTV(at: ageBand) }
    static func kidsGenreOnlyTV(at ageBand: Int) -> Bool { ageBand < 7 }

    // MARK: Rooms

    /// The rooms a kid profile sees, in sidebar order. Every room for other profiles.
    static var allowedRooms: [RoomID] {
        guard isActive else { return RoomID.allCases }
        let allowed = Set(AppSettings.shared[.kidsAllowedRooms])
        let rooms = RoomID.allCases.filter { allowed.contains($0.rawValue) }
        return rooms.contains(.kids) ? rooms : [.kids] + rooms
    }

    static func allows(room: RoomID) -> Bool {
        let settings = AppSettings.shared
        if room == .live, settings[.hideLiveTV] { return false }
        if room == .anime || room == .manga, hidesAnime { return false }
        return !isActive || allowedRooms.contains(room)
    }

    /// Anime and manga are switched off for this profile: their rooms, rows and search results.
    static var hidesAnime: Bool { AppSettings.shared[.hideAnimeAndManga] }

    /// Leaves out what the profile does not want to see in rows that mix everything.
    static func visible(_ items: [MediaItem]) -> [MediaItem] {
        let items = suited(items)
        return hidesAnime ? items.filter { $0.type != .anime && !$0.isAnimeID } : items
    }

    // MARK: Titles

    /// Whether the active profile may see `item` on its own lists: My Library, Continue Watching, a server's. A title nobody knows a
    /// rating of stays there and its page asks; what is known to be too old is only hidden, never taken off. Always true outside a kid profile.
    static func allows(_ item: MediaItem) -> Bool { !isActive || !isTooOld(item) }

    /// The one rule for lists, a title's page, search, links and playing (BUG 609): what the card says, or what was learned about it
    /// anywhere, is above the limit.
    static func isTooOld(_ item: MediaItem) -> Bool { !isKidSafe(item) || KidRatings.shared.facts(item).contains { !isKidSafe($0) } }

    /// `allows` plus upstream's rule for sources without certificates: no unsafe genre, and the title must be
    /// Family (or Kids), or Animation that is also Comedy.
    static func allowsStrictly(_ item: MediaItem) -> Bool {
        guard isActive else { return true }
        return !isTooOld(item) && hasKidGenres(item)
    }

    /// The profile-independent rule behind `allows`, used by the Kids room for every profile.
    static func isKidSafe(_ item: MediaItem) -> Bool {
        let genres = Set(item.genres.map { $0.trimmingCharacters(in: .whitespaces).lowercased() })
        if !genres.isDisjoint(with: excludedGenres) { return false }
        if genres.contains("adult") || genres.contains("erotica") || genres.contains("hentai") { return false }
        guard let raw = item.certification?.nilIfEmpty else { return true }
        return certificate(raw, isWithinCapFor: item.type)
    }

    // MARK: Titles a list or a page may show a child

    /// A row, a grid or a banner for the active profile. A child sees only what is known to fit.
    static func suited(_ items: [MediaItem]) -> [MediaItem] { isActive ? items.filter(fits) : items }

    static func suits(_ item: MediaItem) -> Bool { !isActive || fits(item) }

    /// A film's rating can be known wherever TMDB answers, so there its genres are no stand-in for one (BUG 581). Shows can't be listed
    /// by rating, and without a TMDB key nothing can: there the genres decide.
    static func needsRating(_ item: MediaItem) -> Bool { item.type == .movie && MetadataService.hasTMDB }
    /// Whether a page may open on what is known. Without a TMDB key every film without a rating of its own counts as unknown.
    static func isRated(_ item: MediaItem) -> Bool { item.type != .movie || MetadataService.hasTMDB || hasRating(item) }
    /// A child's profile here opens no film at all: nothing knows a rating, and no grown-up can answer for one.
    static var opensNoFilms: Bool { SettingsLock.grownUpPINs.isEmpty && !MetadataService.hasTMDB }
    private static func isVouchedFor(_ item: MediaItem) -> Bool { hasRating(item) || (!needsRating(item) && hasKidGenres(item)) }

    /// What a card says decides: its rating, else what is known about the title, else its genres. A card that says nothing does not fit.
    private static func fits(_ item: MediaItem) -> Bool {
        !isTooOld(item) && (KidRatings.shared.fits(item) ?? isVouchedFor(item))
    }

    /// The word on a title whose details were looked up, remembered for its cards. `card` adds the genres the list gave it.
    static func settle(_ detailed: MediaItem, card: MediaItem? = nil) -> Bool {
        var item = detailed
        item.genres += card?.genres ?? []
        // A media server's own rating: it stands in for a missing one, and too old there is too old.
        if !hasRating(item), let card, hasRating(card) { item.certification = card.certification }
        let fits = isKidSafe(item) && (card.map(isKidSafe) ?? true) && (isVouchedFor(item) || (card.flatMap(KidRatings.shared.fits) ?? false))
        let all = [detailed] + (card.map { [$0] } ?? [])
        KidRatings.shared.remember(all, fits: fits)
        if hasRating(item) || !isKidSafe(item) { KidRatings.shared.note(item, for: all) }
        return fits
    }

    /// For the few films of a search, which can't be asked for by rating: looks up those whose rating isn't known, then keeps what fits.
    static func lookedUp(_ films: [MediaItem]) async -> [MediaItem] {
        guard isActive else { return films }
        await withTaskGroup(of: Void.self) { group in
            for film in films where needsRating(film) && !hasRating(film) && isKidSafe(film) && KidRatings.shared.fits(film) == nil {
                group.addTask { _ = await KidTitleGate<Never>.check(film) }
            }
        }
        return suited(films)
    }

    /// Whether the certificate says anything: "NR", "Unrated" and unknown schemes don't.
    static func hasRating(_ item: MediaItem) -> Bool {
        guard let raw = item.certification?.nilIfEmpty else { return false }
        let cert = normalized(raw)
        return certificateAge[cert] != nil || alwaysAdult.contains(cert) || everyone.contains(cert) || cert.contains(where: \.isNumber)
    }

    /// Upstream's `dropUnsafeCinemetaKids` genre test.
    static func hasKidGenres(_ item: MediaItem) -> Bool {
        let genres = Set(item.genres.map { $0.trimmingCharacters(in: .whitespaces).lowercased() })
        guard genres.isDisjoint(with: unsafeGenres) else { return false }
        return genres.contains("family") || genres.contains("kids") || (genres.contains("animation") && genres.contains("comedy"))
    }

    /// Upstream's `dropUnreleased`: nothing dated after today, nothing from a future year.
    static func isReleased(_ item: MediaItem, now: Date = Date()) -> Bool {
        if let date = item.releaseDate { return date.releaseDay() <= now }
        guard let year = item.year else { return true }
        return year <= Calendar(identifier: .gregorian).component(.year, from: now)
    }

    static func certificate(_ raw: String, isWithinCapFor type: MediaType) -> Bool {
        let cert = normalized(raw)
        if alwaysAdult.contains(cert) { return false }
        if everyone.contains(cert) { return true }
        if let index = movieOrder.firstIndex(of: cert) {
            return index <= (movieOrder.firstIndex(of: maxMovieCertification) ?? 1)
        }
        if let index = tvOrder.firstIndex(of: cert) {
            return index <= (tvOrder.firstIndex(of: maxTVCertification) ?? 3)
        }
        let cap = type == .movie ? maxMovieCertification : maxTVCertification
        let capAge = certificateAge[cap] ?? 9
        let digits = cert.drop { !$0.isNumber }.prefix { $0.isNumber }
        if let age = Int(digits) { return age <= max(capAge, 6) }
        // "NR", "Unrated" and unknown schemes say nothing; upstream never checks a card's own certificate.
        return true
    }

    private static func normalized(_ raw: String) -> String {
        raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased().replacingOccurrences(of: "TV ", with: "TV-")
    }

    // MARK: Queries

    /// TMDB ranks "NR" below G, so a ceiling alone also lists films without a rating (BUG 581).
    private static let lowestMovieCertification = "G"

    /// Applies upstream's kids caps to a TMDB discover query: US certificate ceiling for movies, Horror and
    /// Thriller excluded, adult off.
    static func applyKidCaps(to query: inout TMDBDiscoverQuery, kind: TMDBKind, ageBand: Int = ParentalGate.ageBand) {
        query.includeAdult = false
        for id in excludedGenreIDs where !query.excludedGenres.contains(id) { query.excludedGenres.append(id) }
        if kind == .movie {
            query.extra["certification_country"] = "US"
            query.extra["certification.gte"] = lowestMovieCertification
            query.extra["certification.lte"] = maxMovieCertification(at: ageBand)
        } else if kidsGenreOnlyTV(at: ageBand), !query.genres.contains(10762) {
            query.genres.append(10762)
            query.matchAnyGenre = false
        }
    }

    /// The same caps on the finished parameters of any discover query, whoever wrote them.
    static func capped(_ parameters: [String: String], kind: TMDBKind) -> [String: String] {
        var p = parameters
        p["include_adult"] = "false"
        var excluded = (p["without_genres"] ?? "").split(whereSeparator: { ",|".contains($0) }).map(String.init)
        for id in excludedGenreIDs.map(String.init) where !excluded.contains(id) { excluded.append(id) }
        p["without_genres"] = excluded.joined(separator: ",")
        if kind == .movie {
            p["certification"] = nil
            p["certification.gte"] = lowestMovieCertification
            p["certification_country"] = "US"
            // A lower limit that was asked for stays: the child's own pick on the Kids page.
            let limit = movieOrder.firstIndex(of: maxMovieCertification) ?? 1
            let asked = parameters["certification_country"] == "US" ? parameters["certification.lte"].flatMap { movieOrder.firstIndex(of: normalized($0)) } : nil
            p["certification.lte"] = movieOrder[min(asked ?? limit, limit)]
        } else if kidsGenreOnlyTV {
            let asked = p["with_genres"] ?? ""
            if asked.isEmpty || asked.contains("|") { p["with_genres"] = "10762" }
            else if !asked.split(separator: ",").contains("10762") { p["with_genres"] = asked + ",10762" }
        } else if (p["with_genres"] ?? "").isEmpty {
            p["with_genres"] = "10762|10751"
        }
        return p
    }

    // MARK: PIN

    /// The PINs that open what a grown-up guards.
    static var parentPINs: Set<String> { SettingsLock.parentPINs }
    static var hasParentPIN: Bool { !parentPINs.isEmpty }
}

/// What is known about titles for a child: films TMDB listed under the certificate cap, and titles whose details were looked up.
/// Those are kept per cap, only while the app runs. The ratings themselves (`facts`) hold for every limit and are kept on disk, so a
/// child's lists don't show for a moment, or without a connection, what was already known to be too old.
final class KidRatings: @unchecked Sendable {
    static let shared = KidRatings()
    private static let file = "kid-ratings.json"
    private static let most = 4000
    private let lock = NSLock()
    private var known: [String: Bool] = [:]
    private var facts: [String: Fact]

    struct Fact: Codable, Equatable { var type: MediaType; var rating: String?; var genres: [String] }

    /// Not private for the tests: another one is what a new start finds.
    init() { facts = DiskCache.data.load([String: Fact].self, Self.file) ?? [:] }

    /// What was learned about a title, as titles to ask the rule about.
    func facts(_ item: MediaItem) -> [MediaItem] {
        let keys = Self.titles(item)
        return lock.withLock { keys.compactMap { facts[$0] } }
            .map { MediaItem(id: item.id, type: $0.type, title: "", genres: $0.genres, certification: $0.rating) }
    }

    /// Whether a look-up said anything about this title already.
    func hasFacts(_ item: MediaItem) -> Bool {
        let keys = Self.titles(item)
        return lock.withLock { keys.contains { facts[$0] != nil } }
    }

    fileprivate func note(_ found: MediaItem, for items: [MediaItem]) {
        let fact = Fact(type: found.type, rating: found.certification?.nilIfEmpty, genres: found.genres), keys = items.flatMap(Self.titles)
        let isNew = lock.withLock {
            guard keys.contains(where: { facts[$0] != fact }) else { return false }
            if facts.count > Self.most { facts = [:] }
            for key in keys { facts[key] = fact }
            return true
        }
        if isNew { Task { @MainActor in KidShelf.shared.learned() } }
    }

    func save() {
        let now = lock.withLock { facts }
        DiskCache.data.save(Self.file, now)
    }

    private static func titles(_ item: MediaItem) -> [String] { ids(item).map { "\(item.type == .movie ? "movie" : "show")|\($0)" } }
    private static func ids(_ item: MediaItem) -> Set<String> {
        Set([item.id.lowercased(), item.imdbID?.lowercased(), item.tmdbID.map { "tmdb:\($0)" }].compactMap { $0 })
    }

    func fits(_ item: MediaItem) -> Bool? {
        let keys = Self.keys(item)
        return lock.withLock {
            let words = keys.compactMap { known[$0] }
            return words.isEmpty ? nil : !words.contains(false)
        }
    }

    func remember(_ items: [MediaItem], fits: Bool) {
        let keys = items.flatMap(Self.keys)
        lock.withLock { for key in keys { known[key] = fits } }
    }

    /// Films TMDB listed under the cap. A title that was looked up and refused stays refused.
    func listed(_ items: [MediaItem]) {
        let keys = items.flatMap(Self.keys)
        lock.withLock { for key in keys where known[key] == nil { known[key] = true } }
    }

    private static func keys(_ item: MediaItem) -> [String] {
        let cap = item.type == .movie ? "movie|\(ParentalGate.maxMovieCertification)" : "show|\(ParentalGate.maxTVCertification)|\(ParentalGate.kidsGenreOnlyTV)"
        return ids(item).map { "\(cap)|\($0)" }
    }
}
