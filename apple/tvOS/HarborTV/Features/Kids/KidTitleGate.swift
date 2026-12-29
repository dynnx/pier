import SwiftUI

/// In front of a title's page and its sources. A child's profile gets past it only when the title was looked up and fits its age;
/// every way to a title ends here, also from a phone, a link or a row that knew too little. Grown-ups pass straight through.
/// What nobody can say the rating of, a grown-up may open with a PIN (BUG 581); what is known to be too old stays shut.
struct KidTitleGate<Content: View>: View {
    let item: MediaItem
    @ViewBuilder let content: () -> Content
    @State private var answer: Answer?
    @State private var tries = 0
    @State private var asksPIN = false
    @FocusState private var isOnButton: Bool
    @Environment(\.theme) private var theme

    /// `unrated`: looked up, and there is no rating.
    enum Answer: Equatable { case fits, refused, unrated, failed }

    var body: some View {
        if !ParentalGate.isActive || KidPasses.shared.has(item) {
            content()
        } else {
            Group {
                switch answer ?? (Self.isKnown(item) ? .fits : nil) {
                case .fits:
                    content()
                case .refused:
                    stop(Self.tooOld, opensWithPIN: false)
                case .unrated:
                    stop(Self.unknown, opensWithPIN: true)
                case .failed:
                    stop(Self.unknown, opensWithPIN: true, retries: true)
                case nil:
                    // Something to stand on, so Back goes a page back (BUG 942).
                    LoadingView(caption: item.title).focusable()
                }
            }
            .task(id: "\(ParentalGate.maxMovieCertification)|\(ParentalGate.maxTVCertification)|\(tries)") {
                answer = nil
                guard !Self.isKnown(item) else { answer = .fits; return }
                guard !ParentalGate.isTooOld(item) else { answer = .refused; return }
                let found = await Self.look(item)
                if !Task.isCancelled { answer = found }
            }
            .fullScreenCover(isPresented: $asksPIN) {
                SettingsPinPad(title: "Open \u{201C}\(item.title)\u{201D}", subtitle: "Enter a grown-up's PIN", expected: SettingsLock.grownUpPINs,
                               onComplete: { _ in asksPIN = false; KidPasses.shared.add(item) }, onCancel: { asksPIN = false })
                    .settingsCoverChrome(theme)
            }
        }
    }

    // The words are the same in every app: swarm/plans/unknown-rating-words.md.
    static var tooOld: String { "This one is for older viewers. Ask a grown-up to switch profiles." }
    static var unknown: String {
        SettingsLock.grownUpPINs.isEmpty ? "Pier doesn't know this title's age rating. Ask a grown-up to switch profiles."
            : "Pier doesn't know this title's age rating. Ask a grown-up to enter the parent PIN."
    }

    private func stop(_ message: String, opensWithPIN: Bool, retries: Bool = false) -> some View {
        let hasPIN = opensWithPIN && !SettingsLock.grownUpPINs.isEmpty
        return VStack(spacing: 0) {
            StatusView(symbol: "hand.raised", title: "Grown-ups only", message: message)
            HStack(spacing: 24) {
                if hasPIN { Button("Enter PIN") { asksPIN = true }.buttonStyle(HarborButtonStyle(.primary)).focused($isOnButton) }
                if retries {
                    Button("Try again") {
                        answer = nil
                        tries += 1
                    }
                    .buttonStyle(HarborButtonStyle(hasPIN ? .secondary : .primary))
                    .focused(ifGiven: hasPIN ? nil : $isOnButton)
                }
                if !hasPIN {
                    Button("Switch profile") { NotificationCenter.default.post(name: .harborShowProfilePicker, object: nil) }
                        .buttonStyle(HarborButtonStyle(retries ? .secondary : .primary))
                        .focused(ifGiven: retries ? nil : $isOnButton)
                }
            }
            .focusSection()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            await FocusKeeper.bring { isOnButton && FocusKeeper.hasFocus || RemoteKeys.isCovered } ask: {
                isOnButton = false
                await Task.yield()
                isOnButton = true
            }
        }
    }

    /// A title already looked up, or listed by TMDB under the age limit.
    static func isKnown(_ item: MediaItem) -> Bool { KidRatings.shared.fits(item) == true && !ParentalGate.isTooOld(item) && ParentalGate.isRated(item) }

    /// For the page: a question that ran into its time limit, behind a slow connection or the questions of a room full of rows, says
    /// nothing about the title. It is asked again, and the page stays on loading (BUG 942). A connection that is gone answers at once.
    static func look(_ item: MediaItem, limit: Duration = .seconds(14), most: Duration = .seconds(60),
                     check: (MediaItem) async -> Answer = { await Self.check($0) }) async -> Answer {
        let clock = ContinuousClock(), start = clock.now
        while true {
            let asked = clock.now, answer = await check(item)
            guard answer == .failed, !Task.isCancelled, clock.now - asked >= limit, clock.now - start < most else { return answer }
        }
    }

    static func check(_ item: MediaItem) async -> Answer {
        if PlaylistFilm.isOne(item) {
            // What is learned is kept for the title it was matched with, not for the playlist's entry.
            guard !ParentalGate.isTooOld(item) else { return .refused }
            do {
                guard let title = try await PlaylistFilm.title(of: item) else { return .unrated }
                guard !ParentalGate.isTooOld(title) else { return .refused }
                return isKnown(title) ? .fits : await check(title)
            } catch {
                return .failed
            }
        }
        do {
            let detailed = item.type == .anime || item.isAnimeID
                ? try await AnimeService.detail(for: item).item : try await MetadataService.detail(for: item).item
            if ParentalGate.settle(detailed, card: item) { return ParentalGate.isRated(detailed) || ParentalGate.isRated(item) ? .fits : .unrated }
            return ParentalGate.isTooOld(detailed) || ParentalGate.isTooOld(item) ? .refused : .unrated
        } catch MetadataError.notFound {
            // Also the answer without a connection, so it is no word on the title.
            return ParentalGate.suits(item) && ParentalGate.isRated(item) ? .fits : .failed
        } catch {
            return .failed
        }
    }
}

/// A film or show from a playlist. It comes with a name and an address only, so a child's profile first asks which title it is; what
/// can't be matched has no known rating (BUG 694). Live channels are none of these.
@MainActor
enum PlaylistFilm {
    static func isOne(_ item: MediaItem) -> Bool { item.id.hasPrefix("vod:") }

    /// Changed by the tests only.
    static var search: (MediaItem) async throws -> [MediaItem] = { film in
        guard MetadataService.hasTMDB else { return [] }
        return film.type == .movie ? try await TMDBClient.shared.searchMovies(film.title, year: film.year).items
            : try await TMDBClient.shared.searchShows(film.title, year: film.year).items
    }

    /// Throws when nobody could be asked.
    static func title(of film: MediaItem) async throws -> MediaItem? {
        let readings = readings(of: film, said: film.type == .movie ? await said(film) : nil)
        if film.type == .movie, MetadataService.hasTMDB, let id = await number(film) {
            // A wrong number would open a horror film with another film's rating.
            for all in [false, true] {
                guard let facts = try await facts(id, all) else { return nil }
                if readings.contains(where: { fits($0, facts) }) { return MediaItem(id: "tmdb:\(id)", type: .movie, title: film.title, year: facts.year, tmdbID: id) }
            }
            return nil
        }
        guard readings.contains(where: \.isGuess) else { return film.year == nil ? nil : only(film, among: try await search(film)) }
        // Every reading is looked up, and one film has to be left of them all: "Sea 1999" is the one from that year, and only when there
        // is none the one from the year before or after. A film with the number in its name is always one of them.
        var named: [String: MediaItem] = [:], exact: [String: MediaItem] = [:], near: [String: MediaItem] = [:]
        for reading in readings {
            let years = reading.years.first.map { [$0 - 1, $0, $0 + 1] as [Int?] } ?? [nil]
            for year in years {
                for one in try await search(MediaItem(id: film.id, type: .movie, title: reading.name, year: year))
                where plain(one.title) == plain(reading.name) {
                    if reading.years.isEmpty { named[one.id] = one }
                    else if reading.years.allSatisfy({ $0 == one.year }) { exact[one.id] = one }
                    else if let year = one.year, reading.years.allSatisfy({ abs($0 - year) <= 1 }) { near[one.id] = one }
                }
            }
        }
        let found = named.merging(exact.isEmpty ? near : exact) { one, _ in one }
        return found.count == 1 ? found.values.first : nil
    }

    // MARK: A number that may be the year or a part of the name (BUG 717)

    static var said: (MediaItem) async -> (name: String, year: Int?)? = { IPTVVodStore.shared.said(ofMovie: $0.id) }

    /// One way to read an entry: its name, and every year that has to fit. `isGuess`: the provider's name can be read in more than one way.
    struct Reading: Equatable { var name: String, years: [Int], isGuess = false }

    /// "Wonder Woman 1984" is a film of that name from any year, or "Wonder Woman" from 1984. Any other year the provider says has to fit too.
    static func readings(of film: MediaItem, said: (name: String, year: Int?)?) -> [Reading] {
        guard let said else { return unique([film.title, cleaned(film.title)].map { Reading(name: $0, years: film.year.map { [$0] } ?? []) }) }
        let whole = IPTVTitle.clean(said.name, keepingYear: true)
        return unique([whole, withoutTags(whole)].flatMap { text -> [Reading] in
            var name = text, others = IPTVTitle.bracketYears(said.name) + (said.year.map { [$0] } ?? [])
            // "Wonder Woman 1984 2020": the last one is the year.
            if let last = IPTVTitle.numberAtEnd(name), IPTVTitle.numberAtEnd(last.rest) != nil { name = last.rest; others.append(last.number) }
            guard let end = IPTVTitle.numberAtEnd(name) else {
                guard let inside = IPTVTitle.year(in: name) else { return [Reading(name: name, years: others, isGuess: true)] }
                return [Reading(name: name, years: others.filter { $0 != inside }, isGuess: true),
                        Reading(name: IPTVTitle.withoutFirstYear(name), years: [inside] + others, isGuess: true)]
            }
            others.removeAll { $0 == end.number }
            let titled = Reading(name: name, years: others, isGuess: true)
            return end.rest.isEmpty ? [titled] : [titled, Reading(name: end.rest, years: [end.number] + others, isGuess: true)]
        })
    }
    private static func unique(_ readings: [Reading]) -> [Reading] {
        readings.reduce(into: []) { if !words($1.name, articles: true).isEmpty, !$0.contains($1) { $0.append($1) } }
    }

    // MARK: The provider's own number

    /// What TMDB says of a number: the original title, the one in the app's language, its translations, and the year.
    struct Facts { var names: [String], year: Int? }
    static var number: (MediaItem) async -> Int? = { await IPTVVodStore.shared.tmdbID(ofMovie: $0.id) }
    /// `all`: with the other titles too, which TMDB keeps apart. Nil when there is no such number; throws when nobody could be asked.
    static var facts: (_ id: Int, _ all: Bool) async throws -> Facts? = { id, all in
        struct Others: Decodable { struct One: Decodable { var title: String? }; var titles: [One]? }
        do {
            let film = try await TMDBClient.shared.details(kind: .movie, id: id, append: .translations)
            let others: Others? = all ? try await TMDBClient.shared.get("movie/\(id)/alternative_titles", ttl: TMDBClient.TTL.detail) : nil
            let translated = film.translations?.translations?.compactMap { $0.data?.title } ?? []
            return Facts(names: [film.displayTitle, film.originalDisplayTitle] + translated + (others?.titles?.compactMap(\.title) ?? []),
                         year: film.date.flatMap { Int($0.prefix(4)) })
        } catch MetadataError.notFound {
            return nil
        }
    }

    /// All words of one of its names, and the year at most one off. The rule is the same in every app (BUG 694). When a side has no year
    /// the name alone decides, and then "the" and "a" count too.
    static func fits(_ reading: Reading, _ facts: Facts) -> Bool {
        if let year = facts.year { guard reading.years.allSatisfy({ abs($0 - year) <= 1 }) else { return false } }
        else if reading.isGuess, !reading.years.isEmpty { return false }
        let articles = facts.year == nil || reading.years.isEmpty, mine = words(reading.name, articles: articles)
        return !mine.isEmpty && facts.names.contains { words($0, articles: articles) == mine }
    }

    /// Without the tags for language, quality and year. The playlist's reader took most of them off already.
    private static func cleaned(_ name: String) -> String { withoutTags(IPTVTitle.clean(name)) }
    private static func withoutTags(_ name: String) -> String {
        var parts = name.split(separator: " ")
        while parts.count > 1, ["english", "german", "french", "multi", "dual", "dubbed", "subbed", "extended", "remastered"].contains(parts[parts.count - 1].lowercased()) { parts.removeLast() }
        return parts.joined(separator: " ")
    }
    private static let numerals: [String: String] = {
        let words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"], roman = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"]
        return Dictionary(uniqueKeysWithValues: [words, roman].flatMap { $0.enumerated().map { ($0.element, String($0.offset + 1)) } })
    }()
    static func words(_ name: String, articles: Bool) -> [String] {
        var text = ""
        for scalar in name.lowercased().decomposedStringWithCompatibilityMapping.unicodeScalars where scalar.properties.generalCategory != .nonspacingMark {
            if scalar == "\u{E6}" { text += "ae" } else if "'\u{2019}\u{2018}`".unicodeScalars.contains(scalar) { continue }
            else { text.unicodeScalars.append(CharacterSet.alphanumerics.contains(scalar) ? scalar : " ") }
        }
        return text.split(separator: " ").map { numerals[String($0)] ?? String($0) }.filter { $0 != "and" && (articles || !["the", "a", "an"].contains($0)) }
    }

    /// Without case, accents, punctuation and spaces.
    static func plain(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil).filter { $0.isLetter || $0.isNumber }
    }

    /// The same name and the same year, and only one of that kind: a remake may be for quite another age.
    static func only(_ film: MediaItem, among found: [MediaItem]) -> MediaItem? {
        let name = plain(film.title)
        guard !name.isEmpty, let year = film.year else { return nil }
        let same = found.filter { $0.year == year && plain($0.title) == name }
        return same.count == 1 ? same[0] : nil
    }
}

/// Titles without a known rating that a grown-up opened with a PIN: for this child, and for one viewing. Once the video is closed the
/// page asks again (BUG 710). A pause, the little window, another source or the show's next episode in the same player are still that
/// viewing, and so is a video that broke down. Another title in that player isn't. Lists go on leaving them out.
@Observable @MainActor
final class KidPasses {
    static let shared = KidPasses()
    /// Each is one title, by all its names.
    private var passes: [Set<String>] = []

    /// The last video was closed on its error message.
    @ObservationIgnored var lastFailed = false
    /// What is watched, also while its player is closed on an error message. Empty for something that is no title.
    @ObservationIgnored private var viewing: Set<String>?
    @ObservationIgnored private var isFollowing = false

    func add(_ item: MediaItem) {
        passes.append(Set(Self.keys(item)))
        follow()
    }
    /// In the full player or in the corner. A trailer uses up nothing.
    private static var playing: Set<String>? {
        let pip = PlayerPiP.shared
        guard let request = PlayerPresenter.shared.current.map({ $0.kind == .trailer ? nil : $0 }) ?? (pip.detached ? pip.session?.request : nil) else {
            return pip.detached ? shared.viewing ?? [] : nil
        }
        return Set(request.item.map(keys) ?? [])
    }
    private func follow() {
        guard !isFollowing else { return }
        isFollowing = true
        let playing = withObservationTracking { Self.playing } onChange: {
            Task { @MainActor in
                KidPasses.shared.isFollowing = false
                KidPasses.shared.follow()
            }
        }
        if let playing {
            lastFailed = false
            if let viewing, viewing.isDisjoint(with: playing) { passes.removeAll { $0.isDisjoint(with: playing) } }
            viewing = playing
        } else if viewing != nil, !lastFailed {
            passes = []
            viewing = nil
        }
    }
    /// A rating that has come to light since, and is too old, counts for more.
    func has(_ item: MediaItem) -> Bool { passes.contains { !$0.isDisjoint(with: Self.keys(item)) } && !ParentalGate.isTooOld(item) }

    private static func keys(_ item: MediaItem) -> [String] {
        [item.id.lowercased(), item.imdbID?.lowercased(), item.tmdbID.map { "tmdb:\($0)" }].compactMap { $0 }
            .map { "\(AppSettings.shared.activeProfileID)|\(item.type == .movie)|\($0)" }
    }
}
