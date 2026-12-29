import Foundation
import Observation

/// What children may see, decided by the age on their profile: under seven, films rated G and shows made for
/// children; from seven, films up to PG. Horror, thrillers and adult titles never.
@MainActor
enum KidsGate {
    nonisolated static let ages = [3, 5, 7, 9, 12]
    private static let ageKey = "kids.age"
    nonisolated private static let excluded = "27,53"

    /// A kid is watching.
    static var isActive: Bool { ProfileStore.shared.active.isKid }

    /// A kid is watching and there is a grown-up's PIN, which everything outside the kids page asks for.
    static var isLocked: Bool { isActive && ProfileStore.shared.hasGrownUpPin }

    /// How a page for grown-ups meets whoever is watching. A child gets past it with a grown-up's PIN. When nobody has one
    /// it stays shut, but never for good: switching to a grown-up's profile opens it, and with only children here it is open.
    enum Door { case open, pin, shut }
    static var door: Door {
        guard isActive else { return .open }
        if isLocked { return .pin }
        return ProfileStore.shared.profiles.contains { !$0.isKid } ? .shut : .open
    }

    /// Where a stream add-on is missing, a child reads this and gets no button: adding one is a grown-up's (BUG 648).
    static var sourceNote: String? { isActive ? "Ask a grown-up to add a source." : nil }

    /// Nothing goes to another Pier or to the TV of the remote: over there no PIN is asked and the daily time isn't counted.
    static var staysHere: Bool { isLocked || (isActive && ProfileStore.shared.kid?.dailyMinutes != nil) }

    /// The age the kids page is for: the kid's own, or the last one a grown-up picked to look at.
    static var age: Int {
        ProfileStore.shared.kid?.age ?? ProfileSpace.current.defaults.object(forKey: ageKey) as? Int ?? 7
    }
    /// The steps in the kids page's row. A child's end at the age a grown-up set for them, whether one has a PIN or not.
    static var agesToPick: [Int] { isActive ? ages.filter { $0 <= age } : ages }
    /// The age that page shows. A child's step is only a filter: it is never saved, and never above their own age.
    static func shownAge(picked: Int?) -> Int { isActive ? min(picked ?? age, age) : picked ?? age }

    /// What a grown-up last looked at. A child's own age is changed where their profile is edited.
    static func setAge(_ age: Int) {
        guard !isActive else { return }
        ProfileSpace.current.defaults.set(age, forKey: ageKey)
    }

    nonisolated static func movieCap(_ age: Int) -> String { age < 7 ? "G" : "PG" }
    nonisolated static func explains(age: Int) -> String {
        age < 7 ? "Movies rated G and shows made for children" : "Movies rated G and PG, and family shows"
    }
    nonisolated static func minutes(_ n: Int) -> String {
        n < 60 ? "\(n) minutes" : n % 60 == 0 ? "\(n / 60) \(n == 60 ? "hour" : "hours")" : "\(n / 60) h \(n % 60) min"
    }

    /// A TMDB list held to the limits for `age`.
    nonisolated static func source(_ kind: String, age: Int, genres: [Int] = [], without: [Int] = [], votes: Int? = nil,
                                   extra: [String: String] = [:]) -> TMDBSource {
        var q = ["sort_by": "popularity.desc", "include_adult": "false",
                 "without_genres": ([excluded] + without.map(String.init)).joined(separator: ",")]
        var genres = genres
        if kind == "movie" {
            q["certification_country"] = "US"
            // TMDB puts "NR" below G.
            q["certification.gte"] = "G"
            q["certification.lte"] = movieCap(age)
            q["primary_release_date.lte"] = today
        } else {
            if age < 7, !genres.contains(10762) { genres.append(10762) }
            q["first_air_date.lte"] = today
        }
        if !genres.isEmpty { q["with_genres"] = genres.map(String.init).joined(separator: ",") }
        if let votes { q["vote_count.gte"] = String(votes) }
        return TMDBSource(path: "/discover/\(kind)", query: q.merging(extra) { _, new in new }, type: kind, kidsAge: age)
    }

    nonisolated private static var today: String { String(ISO8601DateFormatter().string(from: Date()).prefix(10)) }

    // MARK: Titles that come without a certificate

    private static let unsafe: Set<String> = ["action", "biography", "crime", "history", "horror", "romance", "thriller", "war"]

    /// The rule for sources that can't be asked for a certificate: family or children's titles, or animated comedies.
    static func hasKidGenres(_ meta: MetaItem) -> Bool {
        let genres = Set((meta.genres ?? []).map { $0.lowercased() })
        guard genres.isDisjoint(with: unsafe) else { return false }
        return genres.contains("family") || genres.contains("kids") || (genres.contains("animation") && genres.contains("comedy"))
    }

    nonisolated private static let filmOrder = ["G", "PG", "PG-13", "R", "NC-17"]
    nonisolated private static let showOrder = ["TV-Y", "TV-G", "TV-Y7", "TV-PG", "TV-14", "TV-MA"]

    /// A title without a rating, or with one that says nothing such as "NR", isn't for children.
    nonisolated static func allows(certificate: String?, isMovie: Bool, age: Int) -> Bool {
        guard let certificate, let place = (isMovie ? filmOrder : showOrder).firstIndex(of: certificate) else { return false }
        return place <= (isMovie ? (age < 7 ? 0 : 1) : (age < 7 ? 1 : 3))
    }

    /// How a title's rating meets `age`. The one answer that search, a child's lists, links, a title's page and playing all go by.
    nonisolated private static func verdict(_ known: Rating, isMovie: Bool, age: Int) -> Answer {
        guard let certificate = known.certificate else { return .asks }
        return allows(certificate: certificate, isMovie: isMovie, age: age) ? .fits : .tooOld
    }

    /// Search for children: family and children's titles only, each checked against its US certificate.
    static func search(_ text: String) async -> [MetaItem] {
        let key = TMDB.key, age = age
        guard !key.isEmpty, !text.isPastedLink, let json = try? await TMDB.get("/search/multi", ["query": text, "include_adult": "false"], key: key),
              let results = json["results"] as? [[String: Any]] else { return [] }
        let hits = results.filter { r in
            let g = Set((r["genre_ids"] as? [Int]) ?? [])
            guard (r["adult"] as? Bool) != true, g.isDisjoint(with: [27, 53, 80, 10752, 10749]) else { return false }
            return g.contains(10751) || g.contains(10762) || (g.contains(16) && g.contains(35))
        }.compactMap { TMDB.item(from: $0, fallbackType: "movie") }.filter { $0.poster != nil }.prefix(16)
        return await allowed(Array(hits), age: age, key: key)
    }

    /// Those of TMDB's titles that suit `age` by their US certificate. A film without one doesn't, nor a title that can't be
    /// looked up. A show without one stays when TMDB counts it among those for children or families; its page asks.
    static func allowed(_ hits: [MetaItem], age: Int, key: String) async -> [MetaItem] { (try? await sifted(hits, age: age, key: key)) ?? [] }
    /// The same where nobody may take a failure for "there is nothing": when none is left and one couldn't be looked up, that is thrown.
    static func sifted(_ hits: [MetaItem], age: Int, key: String) async throws -> [MetaItem] {
        let answers = await withTaskGroup(of: (Int, Result<Bool, any Error>).self) { group in
            for (i, m) in hits.enumerated() {
                group.addTask { @MainActor in
                    do {
                        let known = try await rating(of: m, key: key)
                        return (i, .success(known.isUnratedFamilyShow || verdict(known, isMovie: m.isMovie, age: age) == .fits))
                    } catch { return (i, .failure(error)) }
                }
            }
            var out: [Int: Result<Bool, any Error>] = [:]
            for await (i, answer) in group { out[i] = answer }
            return out
        }
        let kept = hits.indices.filter { (try? answers[$0]?.get()) == true }.map { hits[$0] }
        if kept.isEmpty { for i in hits.indices { _ = try answers[i]?.get() } }
        return kept
    }

    /// A title's number at TMDB and its US certificate, as far as there are any.
    private struct Rating { var number: Int?, certificate: String?, isUnratedFamilyShow = false }
    /// What was looked up since the app started, or is being looked up. The rows of the kids page share many titles.
    private static var ratings: [String: Task<Rating, any Error>] = [:]

    private static func rating(of m: MetaItem, key: String) async throws -> Rating {
        let name = "\(m.isMovie ? "movie" : "tv")|\(m.id)"
        let task = ratings[name] ?? Task { try await look(up: m, key: key) }
        ratings[name] = task
        do { return try await task.value } catch {
            ratings[name] = nil
            throw error
        }
    }

    private static func look(up m: MetaItem, key: String) async throws -> Rating {
        var number = m.id.hasPrefix("tmdb:") ? m.id.split(separator: ":").last.flatMap { Int($0) } : nil
        if number == nil, let imdb = m.imdb {
            let found = try await ask("/find/\(imdb)", ["external_source": "imdb_id"], key: key)
            number = (found[m.isMovie ? "movie_results" : "tv_results"] as? [[String: Any]])?.first?["id"] as? Int
        }
        guard let number else { return Rating() }
        let rows = try await ask(m.isMovie ? "/movie/\(number)/release_dates" : "/tv/\(number)/content_ratings", key: key)["results"] as? [[String: Any]]
        let us = rows?.first { $0["iso_3166_1"] as? String == "US" }
        if !m.isMovie {
            if let certificate = us?["rating"] as? String, showOrder.contains(certificate) { return Rating(number: number, certificate: certificate) }
            let genres = (try await ask("/tv/\(number)", key: key)["genres"] as? [[String: Any]])?.compactMap { $0["id"] as? Int } ?? []
            return Rating(number: number, isUnratedFamilyShow: genres.contains { [10751, 10762].contains($0) } && !genres.contains(80))
        }
        // A film can have several, one for each release: the strictest counts, and "NR" of a festival says nothing.
        let places = (us?["release_dates"] as? [[String: Any]])?.compactMap { ($0["certification"] as? String).flatMap(filmOrder.firstIndex) }
        return Rating(number: number, certificate: places?.max().map { filmOrder[$0] })
    }

    private static var free = 6, queue: [CheckedContinuation<Void, Never>] = []
    /// A kids page asks about more than a hundred titles, and TMDB turns down too many at once.
    private static func ask(_ path: String, _ query: [String: String] = [:], key: String) async throws -> [String: Any] {
        if free > 0 { free -= 1 } else { await withCheckedContinuation { queue.append($0) } }
        defer { if queue.isEmpty { free += 1 } else { queue.removeFirst().resume() } }
        do { return try await TMDB.get(path, query, key: key) } catch HTTPError.status(429) {
            try await Task.sleep(for: .seconds(2))
            return try await TMDB.get(path, query, key: key)
        }
    }

    // MARK: A title's own page

    /// `asks`: nobody knows its rating, so a grown-up decides. `tooOld`: it is known, and no PIN opens it here.
    enum Answer { case fits, asks, tooOld, failed }
    /// What a grown-up opened since this profile was chosen, for one viewing. Never saved: the next change of person, or closing
    /// Pier, ends it too.
    /// Each is one title, by all its names.
    private static var opened: (visit: Int, titles: [Set<String>]) = (0, [])
    private static var approved: [Set<String>] { opened.visit == ProfileStore.shared.generation ? opened.titles : [] }
    /// Whether a grown-up's word for this one still counts.
    static func isOpened(_ m: MetaItem) -> Bool { isOpened(name(m)) }
    private static func isOpened(_ name: String) -> Bool { approved.contains { $0.contains(name) } }

    /// Whether a child may open this one. Older rows, their own list and what they once started can hold titles that don't fit.
    static func answer(for m: MetaItem) async -> Answer { await look(at: m).answer }
    /// `byPin`: it only fits because a grown-up said so, and only until the video is closed.
    static func look(at m: MetaItem) async -> (answer: Answer, byPin: Bool) {
        guard isActive else { return (.fits, false) }
        if isOpened(m) { return (.fits, true) }
        let key = TMDB.key, age = age
        guard !key.isEmpty else { return (.asks, false) }
        guard let known = try? await rating(of: m, key: key) else { return (.failed, false) }
        if isOpened(name(m, known)) { return (.fits, true) }
        return (verdict(known, isMovie: m.isMovie, age: age), false)
    }

    /// The ids of those that a child's own lists show: all but the ones known to be too old. What can't be looked up stays, and its page asks.
    static func shown(_ metas: [MetaItem]) async -> Set<String> {
        await withTaskGroup(of: String?.self) { group in
            for m in metas { group.addTask { @MainActor in await answer(for: m) == .tooOld ? nil : m.id } }
            var out: Set<String> = []
            for await id in group { if let id { out.insert(id) } }
            return out
        }
    }

    // Films and shows saved on the device play without a connection, when no rating can be looked up. So theirs are kept.
    private static let savedKey = "kids.saved.ratings"
    static func noteRatings(ofSaved metas: [MetaItem]) async {
        let space = ProfileSpace.current, key = TMDB.key
        let old = space.defaults.dictionary(forKey: savedKey) as? [String: String] ?? [:]
        guard isActive, !key.isEmpty, !metas.isEmpty || !old.isEmpty else { return }
        var kept: [String: String] = [:]
        for m in metas {
            if let known = try? await rating(of: m, key: key) { kept[name(m)] = known.certificate } else { kept[name(m)] = old[name(m)] }
        }
        if space == .current, kept != old { space.defaults.set(kept, forKey: savedKey) }
    }
    /// Known to be too old by now, such as after a grown-up lowered the age. The file stays.
    static func isTooOld(saved m: MetaItem) -> Bool {
        let certificate = (ProfileSpace.current.defaults.dictionary(forKey: savedKey) as? [String: String])?[name(m)]
        return isActive && verdict(Rating(certificate: certificate), isMovie: m.isMovie, age: age) == .tooOld
    }

    /// Whether a child may play a download, by what is kept on the phone, so also without a connection (BUG 712). One without a known
    /// rating asks, unless a grown-up gave their PIN for this very file in this profile.
    static func look(atSaved media: MediaRef, file: URL) -> Answer {
        guard isActive else { return .fits }
        let title = media.title, space = ProfileSpace.current
        let certificate = (space.defaults.dictionary(forKey: savedKey) as? [String: String])?[name(title)]
        let answer = verdict(Rating(certificate: certificate), isMovie: title.isMovie, age: age)
        guard answer == .asks else { return answer }
        let isOpen = isOpened(title) || isOpened(MetaItem(id: media.metaId, type: media.type, name: media.name)) || SavedYes.profiles(of: file).contains(space.id)
        return isOpen ? .fits : .asks
    }
    /// Looks up the rating of a download and keeps it. True when a grown-up has just opened that title by another id.
    @discardableResult static func noteRating(ofSaved m: MetaItem) async -> Bool {
        let space = ProfileSpace.current, key = TMDB.key
        guard isActive, !key.isEmpty, let known = try? await rating(of: m, key: key), space == .current else { return false }
        if let certificate = known.certificate {
            var kept = space.defaults.dictionary(forKey: savedKey) as? [String: String] ?? [:]
            kept[name(m)] = certificate
            space.defaults.set(kept, forKey: savedKey)
        }
        return isOpened(name(m, known))
    }

    static let shutTitle = "Grown-ups only"
    /// Why a title's page stays shut. The same words in every app.
    static func why(_ answer: Answer, hasPin: Bool) -> String {
        if answer == .tooOld { return "This one is for older viewers. Ask a grown-up to switch profiles." }
        return "Pier doesn't know this title's age rating. Ask a grown-up to " + (hasPin ? "enter the parent PIN." : "switch profiles.")
    }

    /// Under a child's profile settings, while nothing can be known and nobody can decide.
    static func settingsNote(hasPin: Bool, hasKey: Bool) -> String? {
        hasPin || hasKey ? nil : "Without a parent PIN or a TMDB key, movies and shows can't be opened in this profile."
    }

    /// A grown-up gave their PIN for this title. It stays open for one viewing (BUG 710).
    static func approve(_ m: MetaItem) async {
        let visit = ProfileStore.shared.generation, key = TMDB.key
        let known = key.isEmpty ? nil : try? await rating(of: m, key: key)
        guard visit == ProfileStore.shared.generation else { return }
        opened = (visit, approved + [Set([name(m)] + (known.map { [name(m, $0)] } ?? []))])
        KidsViewing.shared.follow()
    }
    fileprivate static func viewingEnded() { opened.titles = [] }
    /// The open player goes on with another title: only what was said for that one still counts.
    fileprivate static func movedOn(to media: MediaRef?) async {
        guard let media, !approved.isEmpty else { return viewingEnded() }
        // It may go by another id than the page that was opened.
        let names = [media.title, MetaItem(id: media.metaId, type: media.type, name: media.name)]
        var all = Set(names.map { name($0) })
        if !approved.contains(where: { !$0.isDisjoint(with: all) }), !TMDB.key.isEmpty, let known = try? await rating(of: media.title, key: TMDB.key) {
            all.insert(name(media.title, known))
        }
        opened.titles = approved.filter { !$0.isDisjoint(with: all) }
    }

    /// By TMDB's number, for a title goes by another id once it was opened.
    private static func name(_ m: MetaItem, _ known: Rating = Rating()) -> String {
        "\(m.isMovie ? "movie" : "tv")|\(known.number.map { "tmdb:\($0)" } ?? m.id)"
    }
}

/// Whose profile a grown-up opened a download for with their PIN. It is kept on the file itself: it goes when the file goes, a new
/// download starts without, and no sync or backup takes it along. What can't be read opens nothing.
enum SavedYes {
    private static let name = "io.github.dynnx.harbor.opened-for"
    static func profiles(of file: URL) -> [String] {
        let size = getxattr(file.path, name, nil, 0, 0, 0)
        guard size > 0, size < 16_384 else { return [] }
        var data = Data(count: size)
        guard data.withUnsafeMutableBytes({ getxattr(file.path, name, $0.baseAddress, size, 0, 0) }) == size else { return [] }
        return (try? JSONDecoder().decode([String].self, from: data)) ?? []
    }
    static func add(_ profile: String, to file: URL) {
        guard let data = try? JSONEncoder().encode(Set(profiles(of: file) + [profile]).sorted()) else { return }
        _ = data.withUnsafeBytes { setxattr(file.path, name, $0.baseAddress, data.count, 0, 0) }
    }
}

extension MediaRef {
    /// The title it belongs to, to ask for its rating.
    var title: MetaItem { MetaItem(id: imdbId ?? metaId, type: type, name: name) }
}

/// A grown-up's PIN for a title is for one viewing: once the video is closed the page asks again (BUG 710). A pause, the little
/// window, another source or the show's next episode in the same player are still that viewing, and so is a video that broke down.
/// Another title in that player isn't.
@MainActor
@Observable
final class KidsViewing {
    static let shared = KidsViewing()
    /// Goes up when one is over.
    private(set) var ended = 0
    /// What is watched, also while its player is closed on an error message.
    @ObservationIgnored private var viewing: (id: String, imdb: String?)??
    @ObservationIgnored private var isFollowing = false

    func follow() {
        guard !isFollowing else { return }
        isFollowing = true
        let playing = withObservationTracking { PlayerPresenter.shared.current } onChange: {
            Task { @MainActor in
                KidsViewing.shared.isFollowing = false
                KidsViewing.shared.follow()
            }
        }
        if let playing {
            let now = playing.media.map { (id: "\($0.type)|\($0.metaId)", imdb: $0.imdbId) }
            if let viewing, !Self.isSame(viewing, now) {
                Task {
                    await KidsGate.movedOn(to: playing.media)
                    ended += 1
                }
            }
            viewing = .some(now)
        } else if viewing != nil, !PlayerPresenter.shared.lastFailed {
            KidsGate.viewingEnded()
            ended += 1
            viewing = nil
        }
    }
    private static func isSame(_ a: (id: String, imdb: String?)?, _ b: (id: String, imdb: String?)?) -> Bool {
        guard let a, let b else { return false }
        return a.id == b.id || a.imdb != nil && a.imdb == b.imdb
    }
}

/// How long a kid has watched today, against the limit on their profile.
@MainActor
@Observable
final class KidsClock {
    static let shared = KidsClock()
    private(set) var isUp = false
    /// A child is here and nothing may start any more today.
    var blocks: Bool { isUp && ProfileStore.shared.kid != nil }

    private var d: UserDefaults { ProfileSpace.current.defaults }
    /// By the calendar on the wall here; the plain ISO style gives London's.
    private var today: String { day?.name ?? Date().formatted(Date.ISO8601FormatStyle(timeZone: .autoupdatingCurrent).year().month().day()) }
    /// The day that is being counted, until it is over.
    private var day: SteadyDay? { lastDay.flatMap { $0.isOn() && $0.name == d.string(forKey: "kids.clock.day") ? $0 : nil } }
    private var lastDay: SteadyDay? { d.data(forKey: "kids.clock.steady").flatMap { try? JSONDecoder().decode(SteadyDay.self, from: $0) } }
    /// A day still to come was written by London's calendar, or before a flight west: that time was watched today.
    private func keepDay() {
        for key in ["kids.clock.day", "kids.clock.extraDay"] where (d.string(forKey: key) ?? "") > today { d.set(today, forKey: key) }
    }

    private var seconds: Int {
        get { d.string(forKey: "kids.clock.day") == today ? d.integer(forKey: "kids.clock.seconds") : 0 }
        set {
            let today = today
            if day == nil { d.set(try? JSONEncoder().encode(SteadyDay(today, after: lastDay)), forKey: "kids.clock.steady") }
            d.set(today, forKey: "kids.clock.day"); d.set(newValue, forKey: "kids.clock.seconds")
        }
    }
    /// Extra time a grown-up gave today.
    private var extra: Int {
        get { d.string(forKey: "kids.clock.extraDay") == today ? d.integer(forKey: "kids.clock.extra") : 0 }
        set { d.set(today, forKey: "kids.clock.extraDay"); d.set(newValue, forKey: "kids.clock.extra") }
    }

    /// The seconds there are today.
    private var allowance: Double { Double((ProfileStore.shared.kid?.dailyMinutes ?? 0) * 60 + extra) }

    func tick(_ passed: Int) {
        guard ProfileStore.shared.kid?.dailyMinutes != nil else { isUp = false; return }
        keepDay()
        if passed > 0, !isUp { seconds += passed }
        isUp = Double(seconds) >= allowance
    }

    // MARK: What counts

    /// A film on another screen than the player's own.
    struct Film {
        var url: URL
        /// How far it has got, and when that was heard.
        var place: Double
        var heard: ContinuousClock.Instant
        var isPlaying: Bool
        var isLive = false
        /// The device it is on, unless that is the system's player.
        var tv: String?
    }
    /// The system's own player, for AirPlay video and its picture in picture. Pier's stands still meanwhile.
    struct SystemPlayer {
        var space: ProfileSpace
        /// Nil once it is gone.
        var film: @MainActor () -> Film?
        var stop: @MainActor () -> Void
    }
    @ObservationIgnored var systemPlayer: SystemPlayer?
    @ObservationIgnored private var last: (at: ContinuousClock.Instant, space: ProfileSpace, counts: Bool, film: Film?)?
    /// What was watched and didn't make a whole second yet.
    @ObservationIgnored private var rest = 0.0
    /// The phone slept and the TV hasn't said yet how far the film got: ask again soon.
    @ObservationIgnored private(set) var isWaiting = false

    /// Called every few seconds while a child is here, and whenever the app comes and goes. The time since the last call
    /// counts by what was going on then: Pier in front, a video running behind another app, or a film on the TV.
    func beat(inFront: Bool, now: ContinuousClock.Instant = .now) {
        let film = film(now: now), before = rest, wasHere = last?.space == .current, passed = last.map { max((now - $0.at) / .seconds(1), 0) } ?? 0
        isWaiting = false
        if sleptFrom == nil, sending == .current, let loading, min(passed, loading.away) > 20 { sleptFrom = Double(seconds) + rest }
        if let last, last.space == .current {
            let passed = max((now - last.at) / .seconds(1), 0)
            if passed <= 20 {
                if last.counts { rest += passed }
            } else if let before = last.film {
                // Nobody looked for a while: the phone slept, or somebody else had it. The TV may have been stopped meanwhile,
                // so only as much counts as the film moved on. What became of it when the TV can't say any more: it played on,
                // or locking the phone would be the way around the limit. A grown-up can give time back.
                if let film, film.url == before.url {
                    isWaiting = now - film.heard > .seconds(10)
                    if !isWaiting { rest += LeftCast.today(film.isLive ? (last.counts ? passed : 0) : LeftCast.moved(from: before.place, to: film.place), ago: passed, sinceMidnight) }
                } else if let end = CastStore.shared.ended, end.url == before.url, end.tv == nil || end.tv == before.tv, !end.isLost || left?.trace.url != end.url {
                    // One that Pier only lost sight of is asked for below, and counts there.
                    rest += LeftCast.today(LeftCast.moved(from: before.place, to: end.place) + end.unseen, ago: passed, sinceMidnight)
                }
            } else if last.counts {
                // The phone slept.
                rest += 20
            }
        }
        if !isWaiting { last = (now, .current, film?.isPlaying == true || inFront || isPlayingHere, film) }
        if wasHere, rest > before, sending == .current, sleptFrom == nil { loading?.countedHere() }
        if !isWaiting { followTV(passed: wasHere ? passed : nil, counted: rest - before) }
        checkNetwork()
        stopOwed()
        askUnheard()
        settle()
    }

    /// Writes down what was watched, and ends it all when the time is up.
    private func settle() {
        tick(Int(rest))
        rest -= rest.rounded(.down)
        if isUp {
            // First, for it hands its place to Pier's player.
            if let system = systemPlayer, system.space == .current { systemPlayer = nil; system.stop() }
            PlayerPresenter.shared.closeNow()
            if hasTV {
                // The TV may not hear it, and says nothing then.
                if let trace = CastStore.shared.trace { owe(trace) }
                Task { await CastStore.shared.stop(); stopOwed() }
            }
        }
    }

    // MARK: A stop that is owed

    /// Films the TV was told to stop when the time was up, until it says that they are off (BUG 833). None of this counts as watched.
    /// Kept on the phone: Pier may be closed before the Wi-Fi is back. The next day begins without them.
    private struct Owed: Codable { var day: String, films: [CastTrace] }
    private static let owedKey = "kids.clock.owed"
    private var owed: [CastTrace] {
        get { d.data(forKey: Self.owedKey).flatMap { try? JSONDecoder().decode(Owed.self, from: $0) }.flatMap { $0.day == today ? $0.films : nil } ?? [] }
        set { d.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(Owed(day: today, films: newValue)), forKey: Self.owedKey) }
    }
    @ObservationIgnored private var stopping: Task<Void, Never>?

    private func owe(_ film: CastTrace) { if film.canTell { owed = owed.filter { $0.id != film.id } + [film] } }

    private func stopOwed() {
        let films = owed, space = ProfileSpace.current
        guard stopping == nil, !films.isEmpty else { return }
        stopping = Task {
            defer { stopping = nil }
            for film in films {
                let sight = await CastStore.shared.look(for: film)
                guard space == .current else { return }
                guard sight != .silent, owed.contains(where: { $0.isSame(as: film) }) else { continue }
                // It stays until the TV itself says that it is off.
                if case .on = sight, isUp { await CastStore.shared.stop(film); continue }
                owed.removeAll { $0.isSame(as: film) }
                // A grown-up gave more time since: it counts on, like one that Pier lost sight of.
                if case .on = sight, ProfileStore.shared.kid?.dailyMinutes != nil, !lost.contains(where: { $0.trace.isSame(as: film) }) { behind.append(LeftCast(film)) }
            }
        }
    }

    /// A TV was just given something from here. What anybody's stop was meant for is off, and the new film may have the same address.
    /// `before`: who had sent the last one. What the TV plays from here on is only this person's (BUG 861).
    func castBegan(by space: ProfileSpace, after before: ProfileSpace?) {
        let sent = sending == space && space == .current ? loading : nil
        sending = nil
        if let last, last.space != space { self.last = nil }
        guard let trace = CastStore.shared.trace else { return }
        let tv = trace.id, whose = space == .current ? ProfileStore.shared.kid : ProfileStore.shared.profiles.first { $0.id == space.id }?.kid
        give(tv, to: space, after: before)
        GrownUpFilms.began(trace, isGrownUps: whose == nil)
        if let sent, sent.trace.id == tv, let from = slept(sent) {
            loading = nil
            noAnswer(sent, sleptFrom: from)
        }
    }

    /// From here on that TV is this person's, or nobody's. The notes about other TVs stay. `sent`: it was only sent so far. What was
    /// somebody else's there then rests, and nothing of it counts until the TV itself shows it again (BUG 871).
    private func give(_ tv: String, to space: ProfileSpace?, after before: ProfileSpace?, sent: CastTrace? = nil) {
        let isGrownUps = ProfileStore.shared.kid == nil
        // Nobody could tell it from the child's own, and a grown-up's film is never stopped.
        func isTheirs(_ film: CastTrace) -> Bool { sent.map { isGrownUps && film.looksLike($0) } ?? true }
        for profile in ProfileStore.shared.profiles {
            let owner = ProfileSpace(id: profile.id), d = owner.defaults
            if owner == space, sent != nil { continue }
            let films = owner == space ? [] : letGo(of: tv, owner, wasLast: owner == before)
            let all: [Unheard] = Self.read(Self.unheardKey, d) ?? []
            var kept = all.filter { $0.film.trace.id != tv }
            if sent != nil {
                kept += all.filter { $0.film.trace.id == tv && !$0.counts && !isTheirs($0.film.trace) }.map { var one = $0; one.isResting = true; return one }
                for film in films where !isTheirs(film.trace) && !kept.contains(where: { $0.film.trace.isSame(as: film.trace) }) {
                    kept.append(Unheard(film: film, last: film, day: d.string(forKey: "kids.clock.day") ?? "", seconds: Double(d.integer(forKey: "kids.clock.seconds")), isResting: true))
                }
            }
            if !all.isEmpty || !kept.isEmpty { Self.write(kept.isEmpty ? nil : kept.suffix(8), Self.unheardKey, d) }
            if var owed: Owed = Self.read(Self.owedKey, d), owed.films.contains(where: { $0.id == tv && isTheirs($0) }) {
                owed.films.removeAll { $0.id == tv && isTheirs($0) }
                Self.write(owed.films.isEmpty ? nil : owed, Self.owedKey, d)
            }
        }
    }
    private static func read<T: Decodable>(_ key: String, _ d: UserDefaults) -> T? { d.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
    private static func write<T: Encodable>(_ value: T?, _ key: String, _ d: UserDefaults) { d.set(value.flatMap { try? JSONEncoder().encode($0) }, forKey: key) }

    /// Somebody else has that TV now, so nothing of this person's is on it any more. What it had on until then counts first, like when
    /// the TV doesn't say (BUG 861). Returns the films that were not over.
    private func letGo(of tv: String, _ owner: ProfileSpace, wasLast: Bool) -> [LeftCast] {
        let d = owner.defaults
        func film(_ key: String) -> LeftCast? { d.data(forKey: key).flatMap { try? JSONDecoder().decode(LeftCast.self, from: $0) } }
        let last = d.data(forKey: "kids.clock.steady").flatMap { try? JSONDecoder().decode(SteadyDay.self, from: $0) }, name = d.string(forKey: "kids.clock.day")
        let isOn = last.map { $0.isOn() && $0.name == name } == true
        let day = isOn ? last! : SteadyDay(Date().formatted(Date.ISO8601FormatStyle(timeZone: .autoupdatingCurrent).year().month().day()), after: last)
        let sinceMidnight = isOn ? day.passed() : Date().timeIntervalSince(Calendar.current.startOfDay(for: Date()))
        let seconds = name == day.name ? d.integer(forKey: "kids.clock.seconds") : 0
        // Several TVs at once are the same time.
        var watched = 0.0, films: [LeftCast] = []
        // `already`: what counted since then for another reason.
        func goOn(_ film: LeftCast, already: Double = 0) {
            var film = film
            let away = film.away
            watched = max(watched, LeftCast.today(film.goOn(away), ago: away, sinceMidnight) - already)
            if !film.isOver, !films.contains(where: { $0.trace.isSame(as: film.trace) }) { films.append(film) }
        }
        if let left = film(Self.leftKey) {
            // It may be known how far that got, and only now: the next end is another person's.
            let end = CastStore.shared.ended.flatMap { wasLast && !$0.isLost && $0.isEnd(of: left) ? $0 : nil }
            if let end { watched = left.ended(at: end.place, unseen: end.unseen, sinceMidnight: sinceMidnight) } else if left.trace.id == tv { goOn(left) }
            if end != nil || left.trace.id == tv { d.removeObject(forKey: Self.leftKey) }
        }
        if let loading = film(Self.loadingKey), loading.trace.id == tv {
            if GrownUpFilms.claim(loading) != .theirs { goOn(loading) }
            d.removeObject(forKey: Self.loadingKey)
        }
        // The next look would have counted it.
        if let all: [Unheard] = Self.read(Self.unheardKey, d) {
            all.filter { $0.counts && $0.last.trace.id == tv }.forEach { goOn($0.last, already: max(Double(seconds) - ($0.day == day.name ? $0.tried ?? $0.seconds : 0), 0)) }
        }
        if let all = d.data(forKey: Self.behindKey).flatMap({ try? JSONDecoder().decode([LeftCast].self, from: $0) }) {
            all.filter { $0.trace.id == tv }.forEach { goOn($0) }
            let others = all.filter { $0.trace.id != tv }
            d.set(others.isEmpty ? nil : try? JSONEncoder().encode(others), forKey: Self.behindKey)
        }
        guard watched >= 1 else { return films }
        // Never more than was left of the day's time.
        let extra = d.string(forKey: "kids.clock.extraDay") == day.name ? d.integer(forKey: "kids.clock.extra") : 0
        let limit = ProfileStore.shared.profiles.first { $0.id == owner.id }?.kid?.dailyMinutes
        let open = limit.map { max(Double($0 * 60 + extra - seconds), 0) } ?? watched
        if !isOn { d.set(try? JSONEncoder().encode(day), forKey: "kids.clock.steady"); d.set(day.name, forKey: "kids.clock.day") }
        d.set(seconds + Int(min(watched, open)), forKey: "kids.clock.seconds")
        return films
    }

    // MARK: A film that the TV is still loading

    private static let loadingKey = "kids.clock.loading"
    /// Kept on the phone from the moment it is sent: closing Pier while the TV loads doesn't end it (BUG 833).
    private var loading: LeftCast? {
        get { d.data(forKey: Self.loadingKey).flatMap { try? JSONDecoder().decode(LeftCast.self, from: $0) } }
        set { d.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.loadingKey) }
    }
    /// Whose film is on its way right now.
    @ObservationIgnored private var sending: ProfileSpace?

    /// The phone slept while the TV was loading. What had been counted before that (BUG 873).
    @ObservationIgnored private var sleptFrom: Double?
    /// Nobody was looking for so long, so the film may have run meanwhile: like after closing Pier.
    private func slept(_ film: LeftCast) -> Double? { sleptFrom ?? (film.away > Self.startTakes ? Double(seconds) + rest : nil) }

    func sending(_ news: CastSending, for space: ProfileSpace) {
        switch news {
        case .refused: GrownUpFilms.answered(isRefused: true)
        case .unanswered: GrownUpFilms.answered(isRefused: false)
        default: break
        }
        // Pier itself ended whatever was on there, and nobody's goes on.
        if case .stopped(let tv) = news { GrownUpFilms.over(on: tv); return give(tv, to: nil, after: nil) }
        let sent = space == .current ? loading : nil, isSending = sending == space
        var stays = false
        space.defaults.removeObject(forKey: Self.loadingKey)
        sending = nil
        defer { if !stays { sleptFrom = nil } }
        guard case .loading(let film) = news else {
            if case .unanswered = news, let sent { noAnswer(sent, sleptFrom: slept(sent)) }
            return
        }
        // The last one who sends decides, also when the TV never answers. Only somebody who is let in.
        let store = ProfileStore.shared
        if space == .current, !store.isPicking {
            if let last, last.space != space { self.last = nil }
            // What this person sent there before is still asked about, until the TV takes this one.
            give(film.id, to: space, after: PlayerViewModel.castSpace, sent: film)
        }
        if space == .current, !store.isPicking { if store.kid == nil { GrownUpFilms.sent(film) } else { GrownUpFilms.childSent(film) } }
        guard film.canTell, space == .current, store.kid?.dailyMinutes != nil else { return }
        sending = space
        // The phone slept during the first try: it counts from there (BUG 873).
        if isSending, var first = sent, first.trace.isSame(as: film), let from = slept(first) {
            first.sentAgain(film)
            (loading, sleptFrom, stays) = (first, from, true)
        } else {
            loading = LeftCast(sent: film, limit: allowance)
        }
    }

    /// Pier was closed before it heard how that went: the TV is asked, like about any that Pier lost sight of. When it can't say, the
    /// time counts: a limit must have no way around it (BUG 862).
    private func takeOver() {
        guard sending != .current, var film = loading else { return }
        let claim = GrownUpFilms.claim(film)
        if claim == .inDoubt { film.isInDoubt = true }
        let tv = CastStore.shared, isHere = hasTV && tv.trace?.isSame(as: film.trace) == true
        if isHere || tv.ended.map({ $0.isEnd(of: film) && !$0.isLost }) == true {
            return loading = nil
        }
        if claim == .theirs { loading = nil; return needProof(film) }
        let known = behind + [left].compactMap { $0 }
        if !known.contains(where: { $0.trace.isSame(as: film.trace) && $0.away <= film.away }) {
            behind = known.filter { !$0.trace.isSame(as: film.trace) }
            left = film
        }
        if !isStarting(film) { loading = nil }
    }
    /// Until it shows the first picture a TV says that nothing is on.
    private func isStarting(_ film: LeftCast) -> Bool { loading.map { $0.trace.isSame(as: film.trace) && $0.away <= Self.startTakes } == true }

    /// Films that were sent, and the TV never answered (BUG 834). One may be on all the same, so its TV is asked until it says. Nothing
    /// of it counts before that: most often the TV was only off.
    private struct Unheard: Codable {
        var film: LeftCast
        /// The same when it was last tried.
        var last: LeftCast
        /// What had been counted on that day when it was sent.
        var day: String, seconds: Double
        /// The same when it was last tried.
        var tried: Double?
        /// Somebody else sent something there since. Only the TV itself can say that this one is on (BUG 871).
        var isResting: Bool?
        /// The phone slept while the TV loaded it. The TV has until then, in seconds since it was sent, to say how far it is; after that
        /// the time counts (BUG 873).
        var waits: Double?
        /// The TV showed a grown-up's just before, the very same film. This one only counts if its place says that it is the child's
        /// (BUG 880).
        var needsProof: Bool?

        /// It counts, whether the TV says anything or not.
        var counts: Bool { isResting != true && (last.isCutOff == true || waits != nil) }
    }
    private static let unheardKey = "kids.clock.unheard"
    private var unheard: [Unheard] {
        get { d.data(forKey: Self.unheardKey).flatMap { try? JSONDecoder().decode([Unheard].self, from: $0) } ?? [] }
        set { d.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: Self.unheardKey) }
    }
    @ObservationIgnored private var hearing: Task<Void, Never>?

    private func needProof(_ film: LeftCast) {
        guard !unheard.contains(where: { $0.film.trace.isSame(as: film.trace) }) else { return }
        var film = film
        film.isInDoubt = true
        unheard = (unheard + [Unheard(film: film, last: film, day: today, seconds: Double(seconds) + rest, isResting: true, needsProof: true)]).suffix(8)
    }
    private func noAnswer(_ film: LeftCast, sleptFrom: Double?) {
        let claim = GrownUpFilms.claim(film)
        guard claim != .theirs else { return needProof(film) }
        var all = unheard, film = film
        film.isInDoubt = claim == .inDoubt ? true : nil
        let now = sleptFrom ?? Double(seconds) + rest, waits = sleptFrom == nil ? nil : film.away + Self.startTakes
        film.checkNetwork(isStarting: true)
        // Tried again: the TV may have had it since the first time.
        if let at = all.firstIndex(where: { $0.film.trace.isSame(as: film.trace) }) {
            (all[at].last, all[at].tried) = (film, now)
            (all[at].isResting, all[at].waits, all[at].needsProof, all[at].film.isInDoubt) = (nil, waits, nil, film.isInDoubt)
        } else {
            all.append(Unheard(film: film, last: film, day: today, seconds: now, waits: waits))
        }
        unheard = all.suffix(8)
    }
    /// The phone left its Wi-Fi while the TV may have been starting the film, so Pier can't hear that it plays: then the time counts,
    /// like after closing Pier. When only the TV is silent it doesn't (BUG 870).
    private func checkNetwork() {
        if sending == .current, var film = loading { film.checkNetwork(isStarting: true); loading = film }
        let all = unheard
        guard !all.isEmpty else { return }
        unheard = all.map { var one = $0; if one.isResting != true { one.last.checkNetwork(isStarting: one.last.away <= Self.startTakes) }; return one }
    }
    private func askUnheard() {
        guard hearing == nil, ProfileStore.shared.kid?.dailyMinutes != nil else { return }
        // Over by now, whatever became of it.
        let all = unheard, asked = all.filter { $0.counts || $0.last.away < $0.last.longest }
        if asked.count < all.count { unheard = asked }
        guard !asked.isEmpty else { return }
        let space = ProfileSpace.current
        hearing = Task {
            defer { hearing = nil }
            for one in asked {
                let isCutOff = one.counts && one.last.isCutOff == true, sight = isCutOff ? .silent : await CastStore.shared.look(for: one.film.trace)
                guard space == .current else { return }
                guard var held = unheard.first(where: { $0.film.trace.isSame(as: one.film.trace) }) else { continue }
                var isOn = false, isKnown = false, film = held.counts ? held.last : held.film
                switch sight {
                case .on where held.needsProof == true || film.isInDoubt == true:
                    let whose = GrownUpFilms.whose(held.film, sight)
                    if whose == .theirs || whose == .inDoubt && held.needsProof == true {
                        if held.film.away > Self.startTakes { unheard.removeAll { $0.film.trace.isSame(as: held.film.trace) } }
                        continue
                    }
                    (isOn, isKnown) = (true, true)
                case .on: (isOn, isKnown) = (true, true)
                case _ where held.isResting == true: continue
                case _ where !isCutOff && held.waits != nil && (sight == .silent || sight == .gone(at: nil)):
                    if held.last.away <= held.waits ?? 0 { continue }
                    (isOn, isKnown) = (sight == .silent, true)
                case .silent:
                    guard isCutOff else { continue }
                    (isOn, isKnown) = (true, true)
                case .gone(let place):
                    if held.last.away <= Self.startTakes { continue }
                    isKnown = place != nil
                case .failed: break
                }
                if isKnown {
                    let watched = film.settle(sight, away: film.away, sinceMidnight: sinceMidnight)
                    // The time in front of Pier since then has counted already, or on another TV.
                    let since = max(Double(seconds) + rest - (held.day == today ? (held.counts ? held.tried : nil) ?? held.seconds : 0), 0)
                    rest += max(min(watched - since, allowance - Double(seconds) - rest), 0)
                }
                if isOn {
                    behind = (behind + [left].compactMap { $0 }).filter { !$0.trace.isSame(as: held.film.trace) }
                    left = film
                    // Back in the Wi-Fi within seconds: the TV may still say that nothing is on.
                    if isCutOff, sending != .current, loading == nil, held.last.away <= Self.startTakes { loading = held.last }
                }
                unheard.removeAll { $0.film.trace.isSame(as: held.film.trace) }
                settle()
            }
        }
    }
    /// So long a TV may say that nothing is on, until the first picture.
    private static let startTakes = 45.0

    // MARK: A TV that Pier has lost sight of

    private static let leftKey = "kids.clock.tv"
    /// Kept on the phone: Pier may be swiped away, or the Wi-Fi switched off, and the TV plays on.
    private var left: LeftCast? {
        get { d.data(forKey: Self.leftKey).flatMap { try? JSONDecoder().decode(LeftCast.self, from: $0) } }
        set { d.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.leftKey) }
    }
    /// TVs that still had something on when the child sent the next film to another one.
    private var behind: [LeftCast] {
        get { d.data(forKey: Self.behindKey).flatMap { try? JSONDecoder().decode([LeftCast].self, from: $0) } ?? [] }
        set { d.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: Self.behindKey) }
    }
    private static let behindKey = "kids.clock.tvs"
    /// The TVs are being asked what became of their films while nobody looked. Until they answer nothing of that time counts.
    @ObservationIgnored private(set) var isAsking = false
    @ObservationIgnored private var question: Task<Void, Never>?
    /// Counted up to the last call, so only what passed since then is open.
    @ObservationIgnored private var isFollowed = false
    /// What counted already of the time they are asked about.
    @ObservationIgnored private var counted = 0.0

    /// What Pier has no contact with: the last film, unless it is the one that is on now, and those before it.
    private var lost: [LeftCast] { (behind + [left].compactMap { $0 }).filter(isLost) }
    private func isLost(_ film: LeftCast) -> Bool { !hasTV || CastStore.shared.trace?.isSame(as: film.trace) == false }

    /// `passed`: since the last call, nil when that was somebody else's or never. `counted`: what of it counts already.
    private func followTV(passed: Double?, counted: Double) {
        guard ProfileStore.shared.kid?.dailyMinutes != nil else { return }
        takeOver()
        if let film = left, let end = CastStore.shared.ended, end.isEnd(of: film), !end.isLost, isLost(film) {
            // It is known how that ended.
            if passed == nil { rest += film.ended(at: end.place, unseen: end.unseen, sinceMidnight: sinceMidnight) }
            left = nil
        }
        if hasTV, let trace = CastStore.shared.trace {
            if var film = left, film.trace.isSame(as: trace), passed == nil || isAsking && film.away > 20 {
                // It played on while somebody else was here, or was sent again before the TV had answered.
                let away = film.away
                let watched = isAsking || trace.isLive ? LeftCast.today(film.goOn(away), ago: away, sinceMidnight) : film.ended(at: trace.place, unseen: 0, sinceMidnight: sinceMidnight)
                rest += max(min(watched - counted, allowance - Double(seconds) - rest), 0)
            }
            // Another TV may go on with the film before. One that was given the next film has stopped that one, but it may have
            // to say yet what it did while nobody looked.
            behind = lost.filter { isAsking || $0.trace.id != trace.id }
            left = LeftCast(trace)
        }
        guard !lost.isEmpty else {
            (isFollowed, isAsking) = (hasTV, false)
            return
        }
        if isFollowed, let passed, passed <= 20 {
            // Two TVs at once are the same time, and so is Pier in front.
            var most = 0.0
            follow { film in
                most = max(most, film.goOn(passed))
                return !film.isOver
            }
            rest += max(most - counted, 0)
        } else {
            if !isAsking { self.counted = 0 }
            (isFollowed, isAsking) = (false, true)
            self.counted += counted
        }
        askTVs()
    }

    /// Changes each of them, and forgets those that `change` says no to.
    private func follow(_ change: (inout LeftCast) -> Bool) {
        behind = behind.compactMap { var film = $0; return !isLost(film) || change(&film) ? film : nil }
        if var film = left, isLost(film) { left = change(&film) ? film : nil }
    }

    private func askTVs() {
        guard question == nil else { return }
        let films = lost.map(\.trace), space = ProfileSpace.current
        question = Task {
            var sights: [CastTrace.Sight] = []
            await withTaskGroup(of: (Int, CastTrace.Sight).self) { group in
                for (i, trace) in films.enumerated() { group.addTask { @MainActor in (i, await CastStore.shared.look(for: trace)) } }
                var told: [Int: CastTrace.Sight] = [:]
                for await (i, sight) in group { told[i] = sight }
                sights = films.indices.map { told[$0] ?? .silent }
            }
            question = nil
            guard space == .current else { return isAsking = false }
            let wasAsking = isAsking
            var most = 0.0, on: [CastTrace] = []
            if wasAsking, var film = left, !isLost(film), let i = films.firstIndex(where: { $0.isSame(as: film.trace) }) {
                // The child sent it there once more before the TV had answered. What it did until then counts all the same.
                most = film.settle(sights[i], away: film.away, sinceMidnight: sinceMidnight)
                left = film
            }
            follow { film in
                guard let i = films.firstIndex(where: { $0.isSame(as: film.trace) }) else { return true }
                // It was the grown-up's all along. The child's may still be loading.
                if film.isInDoubt == true, GrownUpFilms.whose(film, sights[i]) == .theirs { return isStarting(film) }
                most = max(most, film.settle(sights[i], away: wasAsking ? film.away : 0, sinceMidnight: sinceMidnight))
                switch sights[i] {
                case .on: if film.isInDoubt != true { on.append(film.trace) }
                case .gone: return isStarting(film)
                case .failed: return false
                case .silent: break
                }
                return !film.isOver
            }
            // Never more than was left of the day's time.
            if wasAsking { rest += max(min(most - counted, allowance - Double(seconds) - rest), 0) }
            (isAsking, isFollowed, counted) = (false, true, 0)
            settle()
            if isUp {
                follow { film in !on.contains { $0.isSame(as: film.trace) } }
                for trace in on { owe(trace); await CastStore.shared.stop(trace) }
                stopOwed()
            }
        }
    }

    private var sinceMidnight: Double { day?.passed() ?? Date().timeIntervalSince(Calendar.current.startOfDay(for: Date())) }

    /// The TV plays what this child sent there; a grown-up's film is left alone.
    private var hasTV: Bool { CastStore.shared.isCasting && PlayerViewModel.castSpace == .current }

    private func film(now: ContinuousClock.Instant) -> Film? {
        let tv = CastStore.shared
        guard hasTV, let media = tv.media else { return systemPlayer.flatMap { $0.space == .current ? $0.film() : nil } }
        return Film(url: media.url, place: tv.position, heard: tv.heardAt ?? now, isPlaying: !tv.isPaused, isLive: media.isLive, tv: tv.trace?.id)
    }

    private var isPlayingHere: Bool {
        guard let player = PlayerViewModel.current else { return false }
        return !player.closed && !player.isPaused && !player.hasEnded
    }

    func addTime(minutes: Int) {
        guard let limit = ProfileStore.shared.kid?.dailyMinutes else { return }
        extra = max(seconds - limit * 60, 0) + minutes * 60
        tick(0)
    }
}
