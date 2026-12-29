import XCTest
@testable import Harbor

/// A child's profile and the age limit: what rows may show (BUG 248) and what a title's page lets through (BUG 247).
@MainActor
final class KidRatingTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", child = "", band = 0

    override func setUp() async throws {
        before = settings.activeProfileID
        child = settings.addProfile(name: "Made-up child", isKid: true).id
        settings.switchProfile(to: child)
        try await libraryFollows()
        band = settings[.kidsAgeBand]
        settings[.kidsAgeBand] = 7
        settings[.kidsMaxMovieCertification] = "PG"
        settings[.kidsMaxTVCertification] = "TV-PG"
    }

    override func tearDown() async throws {
        settings[.kidsAgeBand] = band
        settings.switchProfile(to: before)
        settings.deleteProfile(id: child)
        try await libraryFollows()
    }

    /// The library follows a change of profile a moment later.
    private func libraryFollows() async throws {
        let library = LibraryStore.shared
        for _ in 0..<100 where library.file != settings.profileFile("stremio-library.json") { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(library.file, settings.profileFile("stremio-library.json"))
    }

    private func title(_ type: MediaType = .movie, _ genres: [String] = [], _ rating: String? = nil, id: Int = Int.random(in: 900_000_000...999_999_999)) -> MediaItem {
        MediaItem(id: "tmdb:\(id)", type: type, title: "Made-up \(id)", genres: genres, certification: rating, tmdbID: id)
    }

    func testRowsKeepOnlyWhatIsKnownToFit() {
        let family = title(.movie, ["Family", "Animation"]), drama = title(.movie, ["Drama"]), empty = title(.series)
        let rated = title(.movie, ["Action"], "PG"), older = title(.movie, ["Comedy"], "PG-13"), unrated = title(.movie, ["Comedy"], "NR")
        let toddler = title(.series, ["Drama"], "TV-Y7"), crime = title(.series, ["Family", "Crime"]), adult = title(.anime, ["Comedy"], "R+")
        let all = [family, drama, empty, rated, older, unrated, toddler, crime, adult]
        for list in [ParentalGate.suited(all), ParentalGate.visible(all)] { XCTAssertEqual(list.map(\.id), [family, rated, toddler].map(\.id)) }
        settings.switchProfile(to: before)
        if !ParentalGate.isActive { XCTAssertEqual(ParentalGate.suited(all).count, all.count, "a grown-up's rows stay as they are") }
    }

    /// A list row carries no certificate. What TMDB listed under the cap fits until the title itself says otherwise.
    func testWhatTMDBListedUnderTheCapFitsUntilLookedUp() {
        let kept = settings[.tmdbKey]
        settings[.tmdbKey] = "made-up"
        defer { settings[.tmdbKey] = kept }
        let film = title(.movie, ["Action"])
        XCTAssertFalse(ParentalGate.suits(film))
        KidRatings.shared.listed([film])
        XCTAssertTrue(ParentalGate.suits(film)); XCTAssertTrue(KidTitleGate<Never>.isKnown(film))
        settings[.kidsAgeBand] = 5
        XCTAssertFalse(ParentalGate.suits(film), "listed for PG says nothing about G")
        settings[.kidsAgeBand] = 7
        var looked = film; looked.certification = "PG-13"
        XCTAssertFalse(ParentalGate.settle(looked, card: film))
        KidRatings.shared.listed([film])
        XCTAssertFalse(ParentalGate.suits(film), "refused stays refused")
    }

    func testAPageOpensOnlyForAKnownRatingThatFits() {
        func opens(_ genres: [String], _ rating: String?, _ type: MediaType = .movie) -> Bool { ParentalGate.settle(title(type, genres, rating)) }
        XCTAssertTrue(opens(["Action"], "PG")); XCTAssertTrue(opens(["Drama"], "TV-Y7", .series)); XCTAssertTrue(opens(["Drama"], "6")); XCTAssertTrue(opens(["Family"], nil))
        XCTAssertFalse(opens(["Drama"], nil)); XCTAssertFalse(opens(["Drama"], "NR")); XCTAssertFalse(opens(["Drama"], "PG-13")); XCTAssertFalse(opens(["Family"], "R"))
        XCTAssertFalse(opens(["Horror"], "PG")); XCTAssertFalse(opens([], "TV-MA", .series)); XCTAssertFalse(opens(["Drama"], "16"))
        // The details came in another language: the card's own genres still count, both ways.
        XCTAssertTrue(ParentalGate.settle(title(.movie, ["Familie"]), card: title(.movie, ["Family"])))
        XCTAssertFalse(ParentalGate.settle(title(.movie, ["Grusel"], "PG"), card: title(.movie, ["Horror"])))
    }

    /// The caps win over whatever a row, a service page or a saved list asks TMDB for.
    func testEveryQueryIsCapped() {
        let asked = ["with_genres": "28", "without_genres": "18", "certification": "R", "certification.gte": "R", "certification.lte": "NC-17",
                     "certification_country": "DE", "include_adult": "true", "page": "3"]
        let film = ParentalGate.capped(asked, kind: .movie)
        XCTAssertEqual(film, ["with_genres": "28", "without_genres": "18,27,53", "certification.gte": "G", "certification.lte": "PG", "certification_country": "US", "include_adult": "false", "page": "3"])
        XCTAssertEqual(ParentalGate.capped(film, kind: .movie), film)
        XCTAssertEqual(ParentalGate.capped([:], kind: .tv)["with_genres"], "10762|10751"); XCTAssertEqual(ParentalGate.capped(["with_genres": "35"], kind: .tv)["with_genres"], "35")
        settings[.kidsAgeBand] = 3
        XCTAssertEqual(ParentalGate.capped([:], kind: .movie)["certification.lte"], "G")
        XCTAssertEqual(ParentalGate.capped(["with_genres": "35"], kind: .tv)["with_genres"], "35,10762"); XCTAssertEqual(ParentalGate.capped(["with_genres": "35|18"], kind: .tv)["with_genres"], "10762")
    }

    /// BUG 581: TMDB ranks "NR" below G, so every film list needs a lower limit too, also the Kids room's, which has every profile.
    func testNoFilmListAsksForUnratedFilms() {
        var query = TMDBDiscoverQuery()
        ParentalGate.applyKidCaps(to: &query, kind: .movie)
        XCTAssertEqual(query.parameters(kind: .movie, defaultRegion: "US", defaultAdult: false)["certification.gte"], "G")
        XCTAssertEqual(query.parameters(kind: .movie, defaultRegion: "US", defaultAdult: false)["certification.lte"], "PG")
    }

    /// BUG 581: with TMDB at hand a film's rating can be known, so "Family" alone is no word on it. Shows go by their genres.
    func testAFilmWithoutAKnownRatingStaysAway() {
        let kept = settings[.tmdbKey]
        settings[.tmdbKey] = "made-up"
        defer { settings[.tmdbKey] = kept }
        XCTAssertTrue(MetadataService.hasTMDB)
        let film = title(.movie, ["Family"]), unrated = title(.movie, ["Family"], "NR"), show = title(.series, ["Family"]), rated = title(.movie, ["Family"], "G")
        XCTAssertEqual(ParentalGate.suited([film, unrated, show, rated]).map(\.id), [show, rated].map(\.id))
        XCTAssertFalse(ParentalGate.settle(film)); XCTAssertFalse(ParentalGate.settle(unrated)); XCTAssertTrue(ParentalGate.settle(show)); XCTAssertTrue(ParentalGate.settle(rated))
        // TMDB listed it between G and PG: known.
        let listed = title(.movie, ["Family"])
        KidRatings.shared.listed([listed])
        XCTAssertTrue(ParentalGate.suits(listed))
    }

    /// Without a TMDB key a film's genres still list it, but its page counts as unrated; a rating of its own opens it.
    func testWithoutAKeyAFilmsPageIsUnrated() {
        let kept = settings[.tmdbKey]
        defer { settings[.tmdbKey] = kept }
        settings[.tmdbKey] = ""
        XCTAssertFalse(MetadataService.hasTMDB)
        let film = title(.movie, ["Family"]), show = title(.series, ["Family"]), rated = title(.movie, ["Family"], "G")
        for item in [film, show, rated] { XCTAssertTrue(ParentalGate.settle(item)); XCTAssertTrue(ParentalGate.suits(item)) }
        XCTAssertFalse(KidTitleGate<Never>.isKnown(film))
        XCTAssertTrue(KidTitleGate<Never>.isKnown(show)); XCTAssertTrue(KidTitleGate<Never>.isKnown(rated))
        settings[.tmdbKey] = "made-up"
        XCTAssertFalse(ParentalGate.opensNoFilms)
    }

    /// Without a key an empty Kids page says what helps; without an answer it is the connection.
    func testAnEmptyKidsPageWithoutAKey() {
        XCTAssertEqual(KidsRoomModel.phaseWithoutKey(answered: true, isEmpty: true), .needsKey)
        XCTAssertEqual(KidsRoomModel.phaseWithoutKey(answered: true, isEmpty: false), .ready)
        guard case .failed = KidsRoomModel.phaseWithoutKey(answered: false, isEmpty: true) else { return XCTFail("nobody answered") }
    }

    /// A list whose titles are hidden from a child isn't empty (BUG 636).
    func testAListWithHiddenTitlesIsNotEmpty() throws {
        let store = CustomListsStore.shared, old = title(.movie, ["Action"], "R"), fine = title(.movie, ["Family"], "G")
        store.adopt("made-up-636", CustomList(id: "made-up-636", name: "Made-up", items: [old]))
        defer { store.delete("made-up-636") }
        let list = try XCTUnwrap(store.list("made-up-636"))
        XCTAssertTrue(KidShelf.shared.shown(list).items.isEmpty); XCTAssertEqual(KidShelf.shared.hidden(in: list.id), 1)
        store.adopt("made-up-636", CustomList(id: "made-up-636", name: "Made-up", items: [fine]))
        XCTAssertEqual(KidShelf.shared.hidden(in: list.id), 0, "then it can be deleted")
        settings.switchProfile(to: before)
        if !ParentalGate.isActive { XCTAssertEqual(KidShelf.shared.hidden(in: list.id), 0) }
        settings.switchProfile(to: child)
    }

    /// Add-ons are a grown-up's: a child is sent to one, not to a locked page (BUG 648).
    func testAChildWithoutSourcesIsSentToAGrownUp() {
        XCTAssertEqual(StreamPickerView.noSources(for: "Made-up"), "Ask a grown-up to add a source.")
        XCTAssertEqual(StreamPickerView.noSourcesAction, "Go back")
        settings.switchProfile(to: before)
        if !ParentalGate.isActive { XCTAssertTrue(StreamPickerView.noSources(for: "Made-up").contains("Install one in Add-ons")) }
        settings.switchProfile(to: child)
    }

    /// The Kids page has the child's Continue Watching row, by the rules of its other lists (BUG 637).
    func testTheKidsPageHasTheChildsContinueWatching() {
        let library = LibraryStore.shared, check = KidShelf.shared.check
        KidShelf.shared.check = { _ in .failed }
        defer { KidShelf.shared.check = check }
        XCTAssertTrue(KidsRoomView.watching().isEmpty, "no row for an empty list")
        let unknown = MediaItem(id: "tt99990711", type: .movie, title: "Made-up 1"), old = MediaItem(id: "tt99990712", type: .movie, title: "Made-up 2")
        for item in [unknown, old] { library.saveProgress(item: item, episode: nil, position: 3000, duration: 7200, isFinal: true) }
        XCTAssertEqual(KidsRoomView.watching().count, 2)
        var looked = old; looked.certification = "R"
        _ = ParentalGate.settle(looked, card: old)
        XCTAssertEqual(KidsRoomView.watching().compactMap { if case .library(let entry) = $0 { entry.item.id } else { nil } }, [unknown.id])
        XCTAssertEqual(library.own.continueWatching.count, 2, "nothing is taken off")
        settings.switchProfile(to: before)
        if !ParentalGate.isActive { XCTAssertTrue(KidsRoomView.watching().isEmpty, "a grown-up's titles don't belong on this page") }
        settings.switchProfile(to: child)
    }

    /// The words follow whether a grown-up has a PIN here.
    func testTheLineSaysWhoCanHelp() throws {
        guard SettingsLock.grownUpPINs.isEmpty else { throw XCTSkip("a grown-up here has a PIN") }
        XCTAssertTrue(KidTitleGate<Never>.unknown.hasSuffix("switch profiles."))
        var parent = settings.addProfile(name: "Made-up parent", isKid: false)
        parent.pin = "4821"; settings.updateProfile(parent)
        defer { settings.deleteProfile(id: parent.id) }
        XCTAssertTrue(KidTitleGate<Never>.unknown.hasSuffix("enter the parent PIN."))
        XCTAssertFalse(ParentalGate.opensNoFilms)
    }

    /// A media server's lists: what the server rates too old is away, what it doesn't rate is listed (and looked up before it plays).
    func testAServersListsHideWhatItRatesTooOld() throws {
        func json(_ fields: [String: String]) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(fields)) }
        let plex = PlexClient(connection: MediaServerConnection(id: "made-up", provider: .plex, name: "Made-up", origin: "http://127.0.0.1:9", userID: "1", token: "")), jellyfin = MediaBrowserClient(connection: MediaServerConnection(id: "made-up", provider: .jellyfin, name: "Made-up", origin: "http://127.0.0.1:9", userID: "1", token: ""))
        func film(_ rating: String?) throws -> [MediaServerEntry] {
            [try XCTUnwrap(plex.entry(json(["type": "movie", "ratingKey": "1", "title": "Made-up"].merging(rating.map { ["contentRating": $0] } ?? [:]) { $1 }))),
             try XCTUnwrap(jellyfin.entry(json(["Type": "Movie", "Id": "1", "Name": "Made-up"].merging(rating.map { ["OfficialRating": $0] } ?? [:]) { $1 })))]
        }
        for rating in ["R", "PG-13", "TV-MA", "de/16", "DE-16", "gb/15", "NC-17"] { XCTAssertEqual(MediaServerEntry.suited(try film(rating)).count, 0, rating) }
        for rating in ["G", "PG", "TV-Y", "de/6", "DE-6", "Not Rated", nil] { XCTAssertEqual(MediaServerEntry.suited(try film(rating)).count, 2, rating ?? "none") }
        XCTAssertFalse(ParentalGate.suits(try film(nil)[0].mediaItem), "listed, but not known to fit")
        XCTAssertTrue(ParentalGate.suits(try film("PG")[0].mediaItem))
        // An episode without a rating has its show's, and a show that is too old takes every episode along.
        let show = try XCTUnwrap(plex.entry(json(["type": "show", "ratingKey": "2", "title": "Made-up", "contentRating": "TV-MA"])))
        for rating in ["TV-Y", ""] {
            var episode = try XCTUnwrap(plex.entry(json(["type": "episode", "ratingKey": "3", "title": "One", "contentRating": rating])))
            XCTAssertEqual(MediaServerEntry.suited([episode]).count, 1)
            episode.takeRating(of: show)
            XCTAssertEqual(MediaServerEntry.suited([episode]).count, 0)
        }
        // The server says too old, whatever a look-up says.
        XCTAssertFalse(ParentalGate.settle(title(.movie, [], "PG"), card: title(.movie, [], "R")))
        settings.switchProfile(to: before)
        if !ParentalGate.isActive { XCTAssertEqual(MediaServerEntry.suited(try film("R")).count, 2) }
    }

    /// A grown-up's PIN opens a title without a rating, for this child only. It changes no list, and a rating that is too old counts for more.
    func testAPassIsForThisChildAndNotForWhatIsTooOld() {
        let film = title(), passes = KidPasses.shared
        XCTAssertFalse(passes.has(film))
        passes.add(film)
        XCTAssertTrue(passes.has(film)); XCTAssertFalse(ParentalGate.suits(film)); XCTAssertFalse(passes.has(title()))
        var older = film; older.certification = "R"
        XCTAssertFalse(passes.has(older))
        let other = settings.addProfile(name: "Another child", isKid: true).id
        defer { settings.deleteProfile(id: other) }
        settings.switchProfile(to: other)
        XCTAssertFalse(passes.has(film))
        settings.switchProfile(to: child)
    }

    /// The PIN is for one viewing: closed means asked again. Another source, a trailer, the little window and a video that broke down
    /// are none (BUG 710).
    func testAPassIsForOneViewing() async {
        let film = title(), passes = KidPasses.shared, player = PlayerPresenter.shared
        defer { player.dismiss(); PlayerPiP.shared.detached = false; passes.lastFailed = false }
        func has() async -> Bool { for _ in 0..<20 { await Task.yield() }; try? await Task.sleep(for: .milliseconds(30)); return passes.has(film) }
        func request(_ name: String, _ kind: PlaybackRequest.Kind = .video) -> PlaybackRequest {
            var request = PlaybackRequest(kind: kind, url: URL(fileURLWithPath: "/nowhere/\(name).mp4"), title: name)
            request.item = film
            return request
        }
        var isOpen = true
        passes.add(film)
        for (step, why) in [({ player.play(request("trailer", .trailer)) }, "a trailer"), ({ player.dismiss() }, "after it"), ({ player.play(request("one")) }, "it plays"),
                            ({ player.replace(with: request("two")) }, "another source"), ({ PlayerPiP.shared.detached = true; player.dismiss() }, "in the corner"),
                            ({ player.play(request("two")); PlayerPiP.shared.detached = false }, "and back"),
                            ({ passes.lastFailed = true; player.dismiss() }, "it broke down"), ({ player.play(request("three")) }, "another source")] as [(() -> Void, String)] {
            step()
            isOpen = await has()
            XCTAssertTrue(isOpen, why)
        }
        player.dismiss()
        isOpen = await has()
        XCTAssertFalse(isOpen, "closed")
        passes.add(film)
        player.play(request("four")); _ = await has()
        PlayerPiP.shared.detached = true; player.dismiss(); _ = await has()
        PlayerPiP.shared.detached = false
        isOpen = await has()
        XCTAssertFalse(isOpen, "closed in the corner")
    }

    /// Another title in the same open player ends it, the show's next episode doesn't (BUG 710).
    func testAPassIsNotForAnotherTitleInTheOpenPlayer() async {
        let show = title(.series, id: 910_000_001), one = title(id: 910_000_002), two = title(id: 910_000_003), passes = KidPasses.shared, player = PlayerPresenter.shared
        defer { player.dismiss(); passes.lastFailed = false }
        func settle() async { for _ in 0..<20 { await Task.yield() }; try? await Task.sleep(for: .milliseconds(30)) }
        func play(_ item: MediaItem?, _ name: String) async {
            var request = PlaybackRequest(url: URL(fileURLWithPath: "/nowhere/\(name).mp4"), title: name)
            request.item = item
            player.play(request)
            await settle()
        }
        for item in [show, one, two] { passes.add(item) }
        await play(show, "first")
        await play(show, "second")
        XCTAssertTrue(passes.has(show), "the next episode")
        XCTAssertTrue(passes.has(one), "not used yet")
        await play(one, "one")
        XCTAssertFalse(passes.has(show), "a film plays now")
        XCTAssertTrue(passes.has(one), "it was opened itself")
        XCTAssertFalse(passes.has(two))
        passes.lastFailed = true; player.dismiss()
        await settle()
        XCTAssertTrue(passes.has(one), "it broke down")
        await play(two, "two")
        XCTAssertFalse(passes.has(one), "something else instead")
        passes.add(one)
        await play(nil, "channel")
        XCTAssertFalse(passes.has(one), "a channel")
    }

    // MARK: Films from a playlist (BUG 694)

    /// What the playlist says itself makes nothing fit: without a match a grown-up's PIN decides, also for its "Family" shows.
    func testAPlaylistsOwnWordOpensNothing() async {
        let kept = settings[.tmdbKey]
        settings[.tmdbKey] = ""
        defer { settings[.tmdbKey] = kept }
        let show = IPTVVodSeries(id: "vod:series:made-up:1", playlistID: "made-up", title: "Made-up show", year: 2020, genre: "Family, Kids").mediaItem
        let film = IPTVVodMovie(id: "vod:made-up::xtvod::1", playlistID: "made-up", title: "Made-up film", year: 2020, url: "http://127.0.0.1/1.mp4").mediaItem
        for item in [show, film] {
            let answer = await KidTitleGate<Never>.check(item)
            XCTAssertEqual(answer, .unrated, item.title)
            KidPasses.shared.add(item)
            XCTAssertTrue(KidPasses.shared.has(item))
        }
        let other = IPTVVodMovie(id: "vod:made-up::xtvod::2", playlistID: "made-up", title: "Made-up film", year: 2020, url: "http://127.0.0.1/2.mp4").mediaItem
        XCTAssertFalse(KidPasses.shared.has(other), "the PIN is for that one film")
        let horror = IPTVVodSeries(id: "vod:series:made-up:2", playlistID: "made-up", title: "Made-up scare", year: 2020, genre: "Horror").mediaItem
        let refused = await KidTitleGate<Never>.check(horror)
        XCTAssertEqual(refused, .refused)
    }

    /// A match with a known rating decides, both ways, and nobody to ask is no answer.
    func testAPlaylistFilmThatCanBeMatchedGoesByItsRating() async {
        let kept = settings[.tmdbKey], search = PlaylistFilm.search
        settings[.tmdbKey] = "made-up"
        defer { settings[.tmdbKey] = kept; PlaylistFilm.search = search }
        func entry(_ number: Int) -> MediaItem {
            IPTVVodMovie(id: "vod:made-up::xtvod::69\(number)", playlistID: "made-up", title: "Made-up Caf\u{E9} \(number)", year: 2020, url: "http://127.0.0.1/\(number).mp4").mediaItem
        }
        for (number, rating, right) in [(1, "G", KidTitleGate<Never>.Answer.fits), (2, "R", .refused)] {
            var known = title()
            (known.title, known.year) = ("Made-up cafe \(number)", 2020)
            var looked = known; looked.certification = rating
            _ = ParentalGate.settle(looked, card: known)
            PlaylistFilm.search = { _ in [known] }
            let answer = await KidTitleGate<Never>.check(entry(number))
            XCTAssertEqual(answer, right)
            XCTAssertNil(KidRatings.shared.fits(entry(number)), "kept for the title, not for the playlist's entry")
        }
        PlaylistFilm.search = { _ in throw URLError(.notConnectedToInternet) }
        let failed = await KidTitleGate<Never>.check(entry(3))
        XCTAssertEqual(failed, .failed)
    }

    /// Only the same name in the same year, and only one of them.
    func testAPlaylistFilmIsMatchedOnlyWhenItIsSure() {
        func film(_ name: String, _ year: Int?) -> MediaItem { MediaItem(id: "tmdb:\(name.count)\(year ?? 0)", type: .movie, title: name, year: year) }
        let kids = film("Frozen Lake", 2013), scare = film("Frozen Lake", 2010), more = film("Frozen Lake 2", 2013)
        XCTAssertEqual(PlaylistFilm.only(film("FROZEN LAKE", 2013), among: [scare, more, kids])?.id, kids.id)
        XCTAssertNil(PlaylistFilm.only(film("Frozen Lake", nil), among: [kids]), "without a year it could be the other one")
        XCTAssertNil(PlaylistFilm.only(film("Frozen Lake", 2013), among: [kids, kids]))
        XCTAssertNil(PlaylistFilm.only(film("Frozen", 2013), among: [kids, more]))
        XCTAssertNil(PlaylistFilm.only(film("...", 2013), among: [film("!", 2013)]))
    }

    /// The provider's own TMDB number counts only for a film of that name and year: a wrong one would lend a scary film a harmless rating.
    func testAProvidersNumberHasToFitTheFilm() async {
        let kept = settings[.tmdbKey], number = PlaylistFilm.number, facts = PlaylistFilm.facts, search = PlaylistFilm.search
        settings[.tmdbKey] = "made-up"
        defer { settings[.tmdbKey] = kept; (PlaylistFilm.number, PlaylistFilm.facts, PlaylistFilm.search) = (number, facts, search) }
        let right = title()
        var looked = right; looked.certification = "G"
        _ = ParentalGate.settle(looked, card: right)
        let names = ["The Made-up Fox & Friends", "Le Renard invent\u{E9}"], more = ["Der erfundene Fuchs"]
        PlaylistFilm.number = { _ in right.tmdbID }
        PlaylistFilm.facts = { _, all in PlaylistFilm.Facts(names: names + (all ? more : []), year: 2020) }
        PlaylistFilm.search = { _ in XCTFail("the number was refused"); return [] }
        var entries = 0
        func answer(_ name: String, _ year: Int?) async -> KidTitleGate<Never>.Answer {
            entries += 1
            return await KidTitleGate<Never>.check(IPTVVodMovie(id: "vod:made-up::xtvod::71\(entries)", playlistID: "made-up", title: IPTVTitle.clean(name), year: year, url: "http://127.0.0.1/1.mp4").mediaItem)
        }
        for (name, year, wanted) in [("Made-up Nightmare", 2020, .unrated), ("The Made-up Fox", 2020, .unrated), ("The Made-up Fox & Friends", 2017, .unrated),
                                     ("Made-up Nightmare", nil, .unrated), ("THE MADE UP FOX AND FRIENDS", 2020, .fits), ("EN - The Made-up Fox & Friends (2021) 4K", 2021, .fits),
                                     ("FR | Le renard invente [1080p]", 2019, .fits), ("Der erfundene Fuchs", 2020, .fits), ("Le Renard invent\u{E9}", nil, .fits),
                                     ("DE - Der erfundene Fuchs (2020) 1080p", 2020, .fits), ("Der erfundene Fuchs German Dubbed", 2020, .fits), ("Made-up Fox & Friends", 2020, .fits),
                                     ("Made-up Fox & Friends", nil, .unrated), ("Le Renard invent\u{E9} 2", nil, .unrated), ("Le Renard invent\u{E9} noir", nil, .unrated)]
            as [(String, Int?, KidTitleGate<Never>.Answer)] {
            let given = await answer(name, year)
            XCTAssertEqual(given, wanted, "\(name) \(year ?? 0)")
        }
        PlaylistFilm.facts = { _, _ in PlaylistFilm.Facts(names: names, year: nil) }
        for (name, wanted) in [(names[0], .fits), ("Made-up Fox & Friends", .unrated)] as [(String, KidTitleGate<Never>.Answer)] {
            let undated = await answer(name, 2020)
            XCTAssertEqual(undated, wanted, "TMDB has no year: the whole name decides")
        }
        XCTAssertEqual(PlaylistFilm.words("Rocky II: The Don\u{2019}t & \u{C6}on", articles: false), ["rocky", "2", "dont", "aeon"])
        PlaylistFilm.facts = { _, _ in nil }
        let unknown = await answer(names[0], 2020)
        XCTAssertEqual(unknown, .unrated, "no such number")
        PlaylistFilm.facts = { _, _ in throw URLError(.notConnectedToInternet) }
        let failed = await answer(names[0], 2020)
        XCTAssertEqual(failed, .failed, "the PIN, or another try")
    }

    /// BUG 717: a number at the end is the year only where that fits. The lists are read by the app's own code.
    func testANumberAtTheEndIsTheYearOnlyWhereItFits() async throws {
        let kept = settings[.tmdbKey], old = (PlaylistFilm.number, PlaylistFilm.facts, PlaylistFilm.search, PlaylistFilm.said)
        settings[.tmdbKey] = "made-up"
        defer { settings[.tmdbKey] = kept; (PlaylistFilm.number, PlaylistFilm.facts, PlaylistFilm.search, PlaylistFilm.said) = old }
        let client = XtreamClient(XtreamCredentials(base: "http://127.0.0.1", username: "a", password: "b"))
        func film(_ name: String, _ year: Int?) throws -> IPTVVodMovie {
            var row: [String: Any] = ["stream_id": "1", "name": name]
            if let year { row["year"] = String(year) }
            return try XCTUnwrap(IPTVVodBuilder.movies([row], categories: [:], client: client, playlistID: "made-up").first)
        }
        let films = [("Blade Runner 2049", 2017), ("1917", 2019), ("2012", 2009), ("Wonder Woman 1984", 2020), ("Paper Boats", 2011), ("Blade Runner", 1982)]
            .enumerated().map { MediaItem(id: "tmdb:\($0.offset + 1)", type: .movie, title: $0.element.0, year: $0.element.1, tmdbID: $0.offset + 1) }
        let right: [(String, Int?, Int)] = [("Blade Runner 2049", nil, 0), ("Blade Runner 2049", 2049, 0), ("1917", nil, 1), ("2012", nil, 2), ("Wonder Woman 1984", nil, 3),
                                            ("Blade.Runner.2049.2017.1080p", nil, 0), ("1917 (2019)", nil, 1), ("Wonder.Woman.1984.2020", nil, 3),
                                            ("EN - Wonder Woman 1984 German", 2020, 3), ("Paper Boats 2012", nil, 4), ("Blade Runner 1982", nil, 5)]
        let wrong: [(String, Int?, Int)] = [("Paper Boats 2049", nil, 4), ("Paper Boats 1999", nil, 4), ("1918", nil, 1), ("Blade Runner 2048", nil, 0), ("Blade Runner 2049", 2030, 0),
                                            ("Wonder Woman 1984 (2017)", nil, 3), ("2012", 2020, 2), ("Blade Runner 2049", nil, 5), ("Blade Runner 1982", nil, 0)]
        PlaylistFilm.facts = { id, _ in PlaylistFilm.Facts(names: [films[id - 1].title], year: films[id - 1].year) }
        for (name, year, index) in right + wrong {
            let entry = try film(name, year), isRight = right.contains { $0.0 == name && $0.1 == year && $0.2 == index }
            PlaylistFilm.said = { _ in entry.said.map { ($0, entry.saidYear) } }
            PlaylistFilm.number = { _ in index + 1 }
            PlaylistFilm.search = { _ in XCTFail("the provider gave a number"); return [] }
            let byNumber = try await PlaylistFilm.title(of: entry.mediaItem)
            XCTAssertEqual(byNumber?.tmdbID, isRight ? index + 1 : nil, "\(name) \(year ?? 0)")
            guard isRight || !right.contains(where: { $0.0 == name && $0.1 == year }) else { continue } // the search finds the other film
            // Without a number: a search by name. It finds every film whose name begins that way, of the year asked for.
            PlaylistFilm.number = { _ in nil }
            PlaylistFilm.search = { asked in films.filter { $0.title.lowercased().hasPrefix(asked.title.lowercased()) && (asked.year == nil || $0.year == asked.year) } }
            let byName = try await PlaylistFilm.title(of: entry.mediaItem)
            XCTAssertEqual(byName?.tmdbID, isRight ? index + 1 : nil, "by name: \(name) \(year ?? 0)")
        }
        // Two of the same name, a year apart: the one from the year said, never the other.
        PlaylistFilm.number = { _ in nil } // the pairs above may end with a number
        let seas = [1998, 1999].map { MediaItem(id: "tmdb:\($0)", type: .movie, title: "Sea", year: $0, tmdbID: $0) }
        PlaylistFilm.search = { asked in seas.filter { $0.title == asked.title && (asked.year == nil || $0.year == asked.year) } }
        for (name, id) in [("Sea 1998", 1998), ("Sea 1999", 1999), ("Sea 2000", 1999), ("Sea 1997", 1998), ("Sea 2001", nil)] as [(String, Int?)] {
            let entry = try film(name, nil)
            PlaylistFilm.said = { _ in entry.said.map { ($0, nil) } }
            let sea = try await PlaylistFilm.title(of: entry.mediaItem)
            XCTAssertEqual(sea?.tmdbID, id, name)
        }
        // Two films fit, or one of the searches fails: nobody knows.
        let entry = try film("Paper Boats 2012", nil)
        PlaylistFilm.said = { _ in entry.said.map { ($0, nil) } }
        let twin = MediaItem(id: "tmdb:9", type: .movie, title: "Paper Boats", year: 2012, tmdbID: 9), third = MediaItem(id: "tmdb:10", type: .movie, title: "Paper Boats 2012", year: 2015, tmdbID: 10)
        PlaylistFilm.search = { asked in [films[4], twin, third].filter { $0.title == asked.title && (asked.year == nil || $0.year == asked.year) } }
        let two = try await PlaylistFilm.title(of: entry.mediaItem)
        XCTAssertNil(two)
        PlaylistFilm.search = { asked in [films[4], third].filter { $0.title == asked.title && (asked.year == nil || $0.year == asked.year) } }
        let mixed = try await PlaylistFilm.title(of: entry.mediaItem)
        XCTAssertNil(mixed, "one of 2011, and one with the number in its name")
        PlaylistFilm.search = { asked in if asked.year == nil { throw URLError(.notConnectedToInternet) }; return [films[4]] }
        let failed = await KidTitleGate<Never>.check(entry.mediaItem)
        XCTAssertEqual(failed, .failed)
        // An older saved list has no such name yet and is read as before.
        PlaylistFilm.said = { _ in nil }; PlaylistFilm.number = { _ in 5 }
        let before = try await PlaylistFilm.title(of: entry.mediaItem)
        XCTAssertEqual(before?.tmdbID, 5)
        XCTAssertNil(try film("Paper Boats (2012) 4K", nil).said, "a year in brackets is a year")
    }

    // MARK: One limit everywhere (BUG 609)

    /// Each age step through a list, a search, a link and playing: what is known to be too old is away in all of them.
    func testEveryAgeStepHasOneLimitForListsPageSearchAndLinks() async throws {
        let films = ["G", "PG", "PG-13", "R"], shows = ["TV-Y", "TV-G", "TV-Y7", "TV-PG", "TV-14", "TV-MA"]
        let fits: [Int: Set<String>] = [3: ["G", "TV-Y", "TV-G"], 5: ["G", "TV-Y", "TV-G"], 7: ["G", "PG", "TV-Y", "TV-G", "TV-Y7"],
                                        9: ["G", "PG", "TV-Y", "TV-G", "TV-Y7"], 12: ["G", "PG", "PG-13", "TV-Y", "TV-G", "TV-Y7", "TV-PG"]]
        settings[.kidsMaxMovieCertification] = "R"; settings[.kidsMaxTVCertification] = "TV-14"
        let kept = settings[.tmdbKey], check = KidShelf.shared.check
        settings[.tmdbKey] = "made-up"; KidShelf.shared.check = { _ in .failed }
        defer { settings[.tmdbKey] = kept; KidShelf.shared.check = check }
        for rating in films + shows {
            // The card in the library says nothing; the title was looked up once.
            let card = title(films.contains(rating) ? .movie : .series, ["Comedy"])
            var looked = card; looked.certification = rating
            _ = ParentalGate.settle(looked, card: card)
            for (age, right) in fits.sorted(by: { $0.key < $1.key }) {
                settings[.kidsAgeBand] = age
                let isRight = right.contains(rating), text = "\(rating) at \(age)"
                XCTAssertEqual(KidShelf.shared.shown([card]).count == 1, isRight, "library, " + text)
                XCTAssertEqual(ParentalGate.allows(card), isRight, "Continue Watching, " + text)
                XCTAssertEqual(ParentalGate.suited([looked]).count == 1, isRight, "search, " + text)
                XCTAssertEqual(ParentalGate.settle(looked, card: card), isRight, "page, " + text)
                XCTAssertEqual(KidTitleGate<Never>.isKnown(card) && !ParentalGate.isTooOld(card), isRight, "link and playing, " + text)
                KidPasses.shared.add(card)
                XCTAssertEqual(KidPasses.shared.has(card), isRight, "no PIN opens it, " + text)
            }
        }
    }

    /// My Library, a list and Continue Watching hide it in the child's view. The saved things stay as they are.
    func testATooOldTitleIsHiddenAndNeverTakenOff() async throws {
        let library = LibraryStore.shared, lists = CustomListsStore.shared
        let old = MediaItem(id: "tt99990609", type: .movie, title: "Made-up old"), unknown = MediaItem(id: "tt99990610", type: .movie, title: "Made-up unknown")
        for film in [old, unknown] {
            library.add(film)
            library.saveProgress(item: film, episode: nil, position: 3000, duration: 7200, isFinal: true)
        }
        let list = lists.create(name: "Made-up list", adding: old)
        _ = lists.toggle(unknown, in: list.id)
        var looked = old; looked.certification = "R"
        _ = ParentalGate.settle(looked, card: old)
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { ["watch|", "watchlist|"].contains($0.key) }), book = LinkBook()
        LinkSync.look(book, table, now: LinkSync.now)
        let model = LibraryRoomModel()
        model.filter = .all
        func ids(_ section: LibraryRoomSection) -> [String] { model.entries(for: section).map(\.item.id).sorted() }
        for section in [LibraryRoomSection.saved, .continueWatching, .history] { XCTAssertEqual(ids(section), [unknown.id], "\(section)") }
        let saved = try XCTUnwrap(lists.list(list.id))
        XCTAssertEqual(model.entries(in: saved).map(\.item.id), [unknown.id])
        XCTAssertEqual(KidShelf.shared.shown(library.continueWatching).map(\.item.id), [unknown.id])
        // Nothing went, here or for the other devices.
        XCTAssertEqual(Set(saved.items.map(\.id)), [old.id, unknown.id])
        XCTAssertEqual(Set(library.own.continueWatching.map(\.item.id)), [old.id, unknown.id])
        LinkSync.look(book, table, now: LinkSync.now + 1000)
        XCTAssertEqual(book.items.filter(\.value.v.isNull).map(\.key), [])
        // A higher limit brings it back.
        settings[.kidsAgeBand] = 12; settings[.kidsMaxMovieCertification] = "R"
        var teen = old; teen.certification = "PG-13"
        _ = ParentalGate.settle(teen, card: old)
        XCTAssertEqual(ids(.saved), [old.id, unknown.id].sorted())
    }

    /// What was learned is still known after a new start.
    func testARatingIsRemembered() {
        let film = title()
        var looked = film; looked.certification = "R"
        _ = ParentalGate.settle(looked, card: film)
        KidRatings.shared.save()
        XCTAssertTrue(KidRatings().hasFacts(film)); XCTAssertFalse(KidRatings().hasFacts(title()))
        XCTAssertEqual(KidRatings().facts(film).first?.certification, "R")
    }

    /// Lists look up what they don't know, once.
    func testAListLooksUpWhatItShows() async throws {
        let kept = settings[.tmdbKey], shelf = KidShelf.shared, check = shelf.check
        settings[.tmdbKey] = "made-up"
        defer { settings[.tmdbKey] = kept; shelf.check = check }
        let films = (1...9).map { _ in title() }, old = films[4].id
        shelf.check = { film in
            var looked = film; looked.certification = film.id == old ? "R" : "G"
            return ParentalGate.settle(looked, card: film) ? .fits : .refused
        }
        XCTAssertEqual(shelf.shown(films).count, 9)
        for _ in 0..<100 where shelf.shown(films).count == 9 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(shelf.shown(films).map(\.id), films.map(\.id).filter { $0 != old })
    }

    // MARK: The "Ages" row on Kids

    /// Only a filter up to the limit: it never writes the limit or the age, with or without a PIN and with or without a saved limit.
    func testAgesOnKidsIsOnlyAFilter() {
        settings.reset(.kidsAgeBand)
        for limit in [nil, 9, 12, 3] as [Int?] {
            settings[.kidsAgesShown] = 0
            if let limit { settings[.kidsAgeBand] = limit }
            let counts = limit ?? 7, card = settings.value(.kidsAgeBand, of: child)
            XCTAssertEqual(ParentalGate.ageSteps, ParentalGate.ageBands.filter { $0 <= counts })
            let cap = ParentalGate.maxMovieCertification
            for step in ParentalGate.ageBands {
                let model = KidsRoomModel()
                model.setAgeBand(step)
                XCTAssertEqual(ParentalGate.shownAgeBand, min(step, counts))
                XCTAssertEqual(KidsRoomModel().ageBand, min(step, counts), "still so after a new start")
                XCTAssertEqual(ParentalGate.ageBand, counts); XCTAssertEqual(ParentalGate.maxMovieCertification, cap)
                XCTAssertEqual(settings.isChosen(.kidsAgeBand), limit != nil, "nothing is saved as a limit"); XCTAssertEqual(settings.value(.kidsAgeBand, of: child), card)
            }
        }
        // Back at the limit it follows the limit.
        settings[.kidsAgeBand] = 7; ParentalGate.shownAgeBand = 5; ParentalGate.shownAgeBand = 7
        settings[.kidsAgeBand] = 9
        XCTAssertEqual(ParentalGate.shownAgeBand, 9)
        // A grown-up's Kids page keeps its own step.
        settings.switchProfile(to: before)
        if !ParentalGate.isActive { XCTAssertEqual(ParentalGate.ageSteps, ParentalGate.ageBands) }
    }

    /// The lower step reaches TMDB: the child's own cap doesn't put it back up.
    func testALowerStepIsAskedFor() {
        var query = TMDBDiscoverQuery()
        ParentalGate.applyKidCaps(to: &query, kind: .movie, ageBand: 5)
        let asked = ParentalGate.capped(query.parameters(kind: .movie, defaultRegion: "US", defaultAdult: false), kind: .movie)
        XCTAssertEqual(asked["certification.lte"], "G")
        XCTAssertEqual(ParentalGate.maxMovieCertification, "PG")
    }

    func testAChildNeverAsksForAdultTitles() {
        let kept = settings[.showAdult]
        settings[.showAdult] = true
        defer { settings[.showAdult] = kept }
        XCTAssertFalse(TMDBClient.shared.includeAdult)
    }

    /// A room shows what its host plays, whatever the age (BUG 263). The relay here is an address nobody answers at.
    func testARoomNeverComesAlongIntoAChildsProfile() {
        let store = TogetherStore.shared, relay = store.relayURL
        defer { store.leave(); store.relayURL = relay }
        store.relayURL = "ws://127.0.0.1:9"
        XCTAssertNil(store.createRoom()); XCTAssertFalse(store.join(code: "ABCDEF")); XCTAssertFalse(store.isInRoom)
        _ = store.handleDeepLink(URL(string: "harbor://together?harbor-relay=ws%3A%2F%2F127.0.0.1%3A9&harbor-room=ABCDEF")!)
        XCTAssertNil(store.pendingLink)
        XCTAssertFalse(TopBarPlan(RoomID.allCases).more.contains(.together))
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { settings.deleteProfile(id: grownUp) }
        settings.switchProfile(to: grownUp)
        XCTAssertTrue(TopBarPlan(RoomID.allCases).more.contains(.together))
        XCTAssertNotNil(store.createRoom()); XCTAssertTrue(store.isInRoom)
        settings.switchProfile(to: child)
        XCTAssertFalse(store.isInRoom); XCTAssertNil(store.rejoinCode)
    }

    /// The open profile itself is made a child's: nobody switches, and the room is left all the same (BUG 700).
    func testARoomIsLeftWhenTheOpenProfileBecomesAChilds() async throws {
        let store = TogetherStore.shared, relay = store.relayURL
        let open = settings.addProfile(name: "Made-up open one").id
        defer { store.leave(); store.relayURL = relay; settings.switchProfile(to: child); settings.deleteProfile(id: open) }
        store.relayURL = "ws://127.0.0.1:9"
        settings.switchProfile(to: open)
        for way in [{ self.settings.updateProfile($0) }, { self.settings.adopt([$0]) }] as [(Profile) -> Void] {
            var profile = try XCTUnwrap(settings.profiles.first { $0.id == open })
            profile.isKid = false
            way(profile)
            XCTAssertNotNil(store.createRoom())
            _ = store.handleDeepLink(URL(string: "harbor://together?harbor-relay=ws%3A%2F%2F127.0.0.1%3A9&harbor-room=ABCDEF")!)
            XCTAssertNotNil(store.pendingLink)
            profile.isKid = true
            way(profile)
            try await Task.sleep(for: .milliseconds(100))
            XCTAssertFalse(store.isInRoom); XCTAssertNil(store.rejoinCode); XCTAssertNil(store.pendingLink)
        }
    }

    // MARK: What the rules left out (BUG 726)

    /// Whoever asks, a child's search keeps the filter and the recordings rule; a grown-up's goes as far as asked.
    func testAChildsSearchIsNeverWidened() {
        let model = StreamPickerModel(item: title(), episode: nil, episodes: [], autoPlay: false)
        defer { model.feed?.cancel() }
        let own = StreamPreferences.current()
        for level in [StreamFilterLevel.balanced, .off] {
            model.refresh(filterLevel: level)
            XCTAssertEqual(model.filterLevel, own.filterLevel, "\(level)")
            XCTAssertEqual(model.feed?.preferences.hideCinemaRecordings, own.hideCinemaRecordings, "\(level)")
            XCTAssertNil(model.widenedTo); XCTAssertFalse(model.showsRecordings)
        }
        model.refresh(recordings: true)
        XCTAssertEqual(model.feed?.preferences.hideCinemaRecordings, own.hideCinemaRecordings)

        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { settings.deleteProfile(id: grownUp) }
        settings.switchProfile(to: grownUp)
        model.refresh(filterLevel: .balanced)
        XCTAssertEqual(model.filterLevel, .balanced); XCTAssertEqual(model.widenedTo, .balanced)
        model.refresh(filterLevel: .off)
        XCTAssertEqual(model.filterLevel, .off); XCTAssertEqual(model.feed?.preferences.hideCinemaRecordings, false)
        settings.switchProfile(to: child)
    }

    /// A source the rules left out is known as such, so a child can't start it; one from the list is not.
    func testWhatWasLeftOutIsKnown() throws {
        let film = MediaItem(id: "tt9900726", type: .movie, title: "Made-up Harbour", year: 2010, imdbID: "tt9900726")
        func candidate(_ name: String) -> StreamCandidate {
            let offer = StreamOffer(url: "https://example.com/a", name: "Addon", behaviorHints: .init(filename: name, videoSize: 4_000_000_000))
            return StreamCandidate(offer: offer, facts: StreamParser.parse(offer, addonName: "Addon"),
                                   addon: StreamAddonRef(id: "a", name: "Addon", transportUrl: "", priority: 9), returnIndex: 0, key: name)
        }
        let right = candidate("Made-up.Harbour.2010.1080p.BluRay.x264-GRP.mkv"), other = candidate("Something.Else.2010.1080p.BluRay.x264-GRP.mkv")
        let context = StreamRequestContext(item: film, episode: nil, preferences: StreamPreferences())
        let both = StreamPipeline.run([right, other], context: context)
        XCTAssertEqual(both.streams.map(\.id), [right.key])
        XCTAssertFalse(both.allWasHidden)
        XCTAssertFalse(both.leftOut(try XCTUnwrap(both.streams.first)))
        XCTAssertTrue(both.leftOut(try XCTUnwrap(both.rejected.first?.stream)))
        XCTAssertTrue(StreamPipeline.run([other], context: context).allWasHidden)
        XCTAssertFalse(StreamPipeline.run([], context: context).allWasHidden, "no answer at all is not something hidden")

        // A saved filter that matches nothing: a grown-up still gets everything, a child nothing.
        var filtered = StreamPreferences()
        filtered.activeFilter = StreamCustomFilter(name: "Sharp", resolution: [.uhd])
        XCTAssertTrue(StreamPreferences.current().isForChild, "a child is watching")
        for isChild in [false, true] {
            filtered.isForChild = isChild
            let found = StreamPipeline.run([right], context: StreamRequestContext(item: film, episode: nil, preferences: filtered))
            XCTAssertEqual(found.streams.isEmpty, isChild); XCTAssertEqual(found.allWasHidden, isChild); XCTAssertEqual(found.preferenceFellBack, !isChild)
            XCTAssertEqual(found.hidden.map(\.reason), isChild ? ["custom-filter"] : [])
            XCTAssertEqual(found.filterHidesAll, isChild)
        }
        filtered.isForChild = true
        XCTAssertFalse(StreamPipeline.run([other], context: StreamRequestContext(item: film, episode: nil, preferences: filtered)).filterHidesAll,
                       "without the filter there would be nothing either")
    }

    /// The line beside the list doesn't tell a child that something was left out (BUG 750).
    func testAChildIsNotToldHowManyWereHidden() {
        var sharp = StreamPreferences()
        sharp.activeFilter = StreamCustomFilter(name: "Sharp", resolution: [.uhd]); sharp.isForChild = true
        let film = MediaItem(id: "tt9900750", type: .movie, title: "Made-up Harbour", year: 2010, imdbID: "tt9900750")
        let offer = StreamOffer(url: "https://example.com/a", name: "Addon", behaviorHints: .init(filename: "Made-up.Harbour.2010.1080p.BluRay.x264-GRP.mkv", videoSize: 4_000_000_000))
        let one = StreamCandidate(offer: offer, facts: StreamParser.parse(offer, addonName: "Addon"),
                                  addon: StreamAddonRef(id: "a", name: "Addon", transportUrl: "", priority: 9), returnIndex: 0, key: "one")
        let found = StreamPipeline.run([one], context: StreamRequestContext(item: film, episode: nil, preferences: sharp))
        XCTAssertTrue(found.allWasHidden)
        XCTAssertEqual(StreamPickerModel.summary(found, shown: 0, isLoading: false), "No sources")
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { settings.switchProfile(to: child); settings.deleteProfile(id: grownUp) }
        settings.switchProfile(to: grownUp)
        XCTAssertEqual(StreamPickerModel.summary(found, shown: 0, isLoading: false), "No sources · 1 hidden")
    }

    /// A grown-up's own filter would hide nearly everything from the child their profile is made into, here or on another device.
    func testAGrownUpsFilterIsNotAChilds() throws {
        let sharp = StreamCustomFilter(name: "Sharp", resolution: [.uhd])
        let here = settings.addProfile(name: "Made-up Mum").id, there = settings.addProfile(name: "Made-up Dad").id, open = settings.addProfile(name: "Made-up Robin").id
        defer { settings.switchProfile(to: child); for id in [here, there, open] { settings.deleteProfile(id: id) } }
        settings.switchProfile(to: open)
        for id in [here, there, open] {
            settings.set(.streamCustomFilters, [sharp], of: id); settings.set(.streamActiveFilterID, sharp.id, of: id); settings.set(.streamBandwidthMbps, 7, of: id)
        }
        let new = settings.addProfile(name: "Made-up Kim", isKid: true).id
        XCTAssertEqual(settings.value(.streamActiveFilterID, of: new), "", "a new child starts without")
        settings.deleteProfile(id: new)
        for id in [here, open] {
            var turned = try XCTUnwrap(settings.profiles.first { $0.id == id })
            turned.name += "!"; settings.updateProfile(turned)
            XCTAssertEqual(settings.value(.streamActiveFilterID, of: id), sharp.id, "a grown-up keeps it")
            turned.isKid = true; settings.updateProfile(turned)
            XCTAssertEqual(settings.value(.streamActiveFilterID, of: id), "")
            turned.isKid = false; settings.updateProfile(turned)
            XCTAssertEqual(settings.value(.streamActiveFilterID, of: id), "", "it doesn't come back")
        }
        var shared = try XCTUnwrap(TVCloudHome.shared.profiles.first { $0.id == there })
        shared.age = 7; TVCloudHome.shared.update(shared)
        XCTAssertEqual(settings.profiles.first { $0.id == there }?.isKid, true)
        for id in [here, there, open] {
            XCTAssertEqual(settings.value(.streamActiveFilterID, of: id), "")
            XCTAssertEqual(settings.value(.streamBandwidthMbps, of: id), 7, "the other wishes stay")
        }
    }

    /// A list opened a moment ago isn't shown again once the filter was turned on, changed or turned off.
    func testAListIsMadeAgainWhenTheFilterChanged() {
        let cache = PlayStreamCache.shared
        let film = MediaItem(id: "tt9900727", type: .movie, title: "Made-up Harbour", imdbID: "tt9900727")
        var sharp = StreamCustomFilter(name: "Sharp", resolution: [.uhd])
        var last: PlayStreamFeed?
        defer { last?.cancel(); settings[.streamActiveFilterID] = ""; settings[.streamCustomFilters] = [] }
        func isMadeAgain() -> Bool {
            let new = cache.feed(for: film, episode: nil), again = new !== last
            XCTAssertEqual(new.preferences.activeFilter, StreamPreferences.current().activeFilter)
            if again { last?.cancel() }
            last = new
            return again
        }
        settings[.streamCustomFilters] = [sharp]
        XCTAssertTrue(isMadeAgain()); XCTAssertFalse(isMadeAgain(), "kept as long as nothing changed")
        settings[.streamActiveFilterID] = sharp.id
        XCTAssertNil(cache.existingFeed(for: film, episode: nil))
        XCTAssertTrue(isMadeAgain(), "turned on"); XCTAssertFalse(isMadeAgain())
        sharp.resolution = [.p1080]; settings[.streamCustomFilters] = [sharp]
        XCTAssertTrue(isMadeAgain(), "changed"); XCTAssertFalse(isMadeAgain())
        // The button, on another film's page.
        let model = StreamPickerModel(item: title(), episode: nil, episodes: [], autoPlay: false)
        model.turnOffChildsFilter(); model.feed?.cancel()
        XCTAssertTrue(isMadeAgain(), "turned off"); XCTAssertFalse(isMadeAgain())
    }

    /// For the child who is watching and nobody else, and no sync brings it back.
    func testTheFilterIsTurnedOffForThisChildOnly() {
        let sharp = StreamCustomFilter(name: "Sharp", resolution: [.uhd]), age = settings[.kidsAgeBand]
        let sister = settings.addProfile(name: "Made-up sister", isKid: true).id, grownUp = settings.addProfile(name: "Made-up grown-up").id
        let model = StreamPickerModel(item: title(), episode: nil, episodes: [], autoPlay: false)
        defer { model.feed?.cancel(); settings.switchProfile(to: child); for id in [sister, grownUp] { settings.deleteProfile(id: id) }; settings[.streamActiveFilterID] = ""; settings[.streamCustomFilters] = [] }
        for id in [child, sister, grownUp] { settings.set(.streamCustomFilters, [sharp], of: id); settings.set(.streamActiveFilterID, sharp.id, of: id) }
        settings.switchProfile(to: grownUp)
        model.turnOffChildsFilter()
        XCTAssertEqual(settings[.streamActiveFilterID], sharp.id, "nobody turns it off for a grown-up here")
        settings.switchProfile(to: child)
        XCTAssertNotNil(StreamPreferences.current().activeFilter)
        model.turnOffChildsFilter()
        XCTAssertNil(StreamPreferences.current().activeFilter); XCTAssertTrue(StreamPreferences.current().isForChild)
        XCTAssertNotNil(model.feed, "the list is asked for again"); XCTAssertNil(model.feed?.preferences.activeFilter)
        XCTAssertEqual(settings.value(.streamActiveFilterID, of: sister), sharp.id)
        XCTAssertEqual(settings[.kidsAgeBand], age); XCTAssertEqual(settings.activeProfile.isKid, true)
        XCTAssertNil(TVCloudHome.shared.openChoices(), "a child's settings are not synced")
    }
}
