import XCTest
@testable import Harbor

final class ServiceLogicTests: XCTestCase {
    /// AniSkip's "nobody marked this one" is kept; a failure is asked again, and so is an old "no mapping" (d196).
    func testAFailedSkipAnswerIsNoAnswer() {
        func answer(_ status: Int, _ text: String = "") -> IntegrationResponse { IntegrationResponse(status: status, headers: [:], data: Data(text.utf8)) }
        XCTAssertEqual(SkipSegmentService.aniSkipCount(answer(404)), 0)
        for status in [429, 500, 503] { XCTAssertNil(SkipSegmentService.aniSkipCount(answer(status))) }
        XCTAssertEqual(SkipSegmentService.aniSkipCount(answer(200, #"{"found":true,"results":[{"interval":{"startTime":10,"endTime":100},"skipType":"op"}]}"#)), 1)
        XCTAssertEqual(SkipSegmentCache.found(in: ["1": 0, "2": 20]), ["2": 20])
    }

    /// The Mac's eight-character codes were cut to six, which opened somebody else's room.
    @MainActor func testALongRoomCodeIsNotCut() {
        let store = TogetherStore.shared
        XCTAssertEqual(store.interpret("abc123"), .code("ABC123"))
        XCTAssertEqual(store.interpret("ABC 123"), .code("ABC123"))
        XCTAssertNil(store.interpret("ABCDEFGH"))
        XCTAssertNil(store.interpret("ABCD-EFGH"))
        XCTAssertEqual(TogetherCode.typed("abcd-efgh"), "ABCDEFGH")
        XCTAssertFalse(store.join(code: "ABCD-EFGH"))
        XCTAssertFalse(store.isInRoom)
    }

    /// A plain day, or exactly midnight UTC, is that day for everybody. A real time is the viewer's own.
    @MainActor func testReleaseDaysAroundTheWorld() throws {
        for (name, timed) in [("America/Chicago", 11), ("Europe/Berlin", 12), ("Asia/Tokyo", 12)] {
            let zone = try XCTUnwrap(TimeZone(identifier: name))
            var here = Calendar(identifier: .gregorian)
            here.timeZone = zone
            for (text, day) in [("2025-01-12", 12), ("2025-01-12T00:00:00Z", 12), ("2025-01-12T00:00:00.000Z", 12), ("2025-01-12T02:00:00.000Z", timed)] {
                for read in [AnimeText.date(text), MetadataDates.parse(text), StremioMetaMapping.date(.string(text)), J.date(text)] {
                    let date = try XCTUnwrap(read)
                    XCTAssertEqual(here.component(.day, from: date.releaseDay(in: zone)), day, "\(text) in \(name)")
                    XCTAssertTrue(DetailFormat.date(date, in: zone).contains("\(day)"), "\(text) in \(name)")
                    XCTAssertEqual(date.releaseDay(in: zone).releaseDay(in: zone), date.releaseDay(in: zone))
                }
                let row = try XCTUnwrap(IntegrationDates.localDay(text, in: zone))
                XCTAssertEqual(row.day, "2025-01-\(day)", "\(text) in the calendar in \(name)")
                XCTAssertEqual(row.at != nil, text.contains("T02"), "a time only when there is one")
            }
            // Late in the evening in London is the next day in Asia, and New Year's Day stays in its year.
            XCTAssertEqual(IntegrationDates.localDay("2025-01-11T20:00:00Z", in: zone)?.day, name.hasPrefix("Asia") ? "2025-01-12" : "2025-01-11")
            XCTAssertEqual(here.component(.year, from: try XCTUnwrap(AnimeText.date("2025-01-01")).releaseDay(in: zone)), 2025)
            // Out from midnight here on, not from the evening before.
            XCTAssertEqual(try XCTUnwrap(AnimeText.date("2025-01-12")).releaseDay(in: zone), here.date(from: DateComponents(year: 2025, month: 1, day: 12)))
        }
    }

    /// 8 PM in New York is midnight UTC in summer. Another episode with a time shows that this midnight is one too.
    @MainActor func testAMidnightIsATimeWhenTheShowHasTimes() throws {
        let cases: [(written: [String], days: [String: [String]])] = [
            // Summer time ends in between: midnight UTC, then 1 AM UTC, both 8 PM in New York.
            (["2026-10-29T00:00:00.000Z", "2026-11-05T01:00:00.000Z"],
             ["America/Chicago": ["2026-10-28", "2026-11-04"], "Europe/Berlin": ["2026-10-29", "2026-11-05"], "Asia/Tokyo": ["2026-10-29", "2026-11-05"]]),
            // Summer, with one episode of which only the day is known.
            (["2026-07-09T00:00:00Z", "2026-07-16", "2026-07-23T01:30:00Z"],
             ["America/Chicago": ["2026-07-08", "2026-07-16", "2026-07-22"], "Europe/Berlin": ["2026-07-09", "2026-07-16", "2026-07-23"],
              "Asia/Tokyo": ["2026-07-09", "2026-07-16", "2026-07-23"]]),
            // Only midnights, summer and winter: plain days, the same everywhere.
            (["2026-07-09T00:00:00Z", "2026-12-16T00:00:00.000Z"],
             ["America/Chicago": ["2026-07-09", "2026-12-16"], "Europe/Berlin": ["2026-07-09", "2026-12-16"], "Asia/Tokyo": ["2026-07-09", "2026-12-16"]]),
        ]
        for (written, days) in cases {
            let known = EpisodeTimes.known(written)
            let videos = written.enumerated().map { index, text in
                JSONValue.object(["id": .string("tt1:1:\(index + 1)"), "season": .number(1), "episode": .number(Double(index + 1)), "released": .string(text)])
            }
            let episodes = StremioMetaMapping.episodes(videos, metaID: "tt1")
            // Saved and read back, the days stay the same.
            let saved = try JSONDecoder().decode([Episode].self, from: JSONEncoder().encode(episodes))
            for (name, expected) in days {
                let zone = try XCTUnwrap(TimeZone(identifier: name))
                XCTAssertEqual(try saved.map { IntegrationDates.releaseDay(try XCTUnwrap($0.released), in: zone) }, expected, "\(written) in \(name)")
                XCTAssertEqual(written.map { IntegrationDates.localDay($0, timesKnown: known, in: zone)?.day }, expected, "\(written) in the calendar in \(name)")
            }
        }
    }

    /// AniList gives a moment, 9:00 in Tokyo here. Its midnight UTC is no plain day, also when all other episodes only have days.
    @MainActor func testAniListsMomentAtMidnightIsNoPlainDay() throws {
        let at = Date(timeIntervalSince1970: 1_784_505_600) // 2026-07-20T00:00:00Z
        for others in ["2026-07-13", "2026-07-13T00:00:00Z", "2026-07-13T15:00:00Z"] {
            var drafts = [AnimeEpisodeDraft(number: 1, seasonNumber: 1, title: "Part", synopsis: "", airdate: others),
                          AnimeEpisodeDraft(number: 2, seasonNumber: 1, title: "Part", synopsis: "", airdate: "2026-07-20")]
            drafts[1].airsAt = at
            let made = AnimeEpisodeBuilder.finish(drafts, kitsuID: 1).episodes
            let released = try XCTUnwrap(JSONDecoder().decode([Episode].self, from: JSONEncoder().encode(made)).last?.released)
            for (name, day) in [("America/Chicago", "2026-07-19"), ("Europe/Berlin", "2026-07-20"), ("Asia/Tokyo", "2026-07-20")] {
                let zone = try XCTUnwrap(TimeZone(identifier: name))
                XCTAssertEqual(released.releaseDay(in: zone).timeIntervalSince(at), 0, accuracy: 0.0011, "\(others), \(name)")
                XCTAssertEqual(IntegrationDates.releaseDay(released, in: zone), day, "\(others), \(name)")
            }
            // The other episode keeps its own kind: AniList's time says nothing about it.
            if others != "2026-07-13T15:00:00Z" {
                let chicago = try XCTUnwrap(TimeZone(identifier: "America/Chicago")), first = try XCTUnwrap(made.first?.released)
                XCTAssertEqual(IntegrationDates.releaseDay(first, in: chicago), "2026-07-13", others)
            }
        }
    }

    /// The examples every Pier app has to answer the same (tools/parity/KEYS.md, "Release days").
    @MainActor func testTheSharedReleaseDays() throws {
        struct Examples: Decodable {
            struct Show: Decodable { var name: String, times: [String?], zone: String, days: [String?], outFrom: [String?] }
            var shows: [Show]
        }
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../tools/parity/examples/release-days.json").standardizedFileURL
        let shows = try JSONDecoder().decode(Examples.self, from: Data(contentsOf: file)).shows
        XCTAssertGreaterThan(shows.count, 30)
        for show in shows {
            let zone = try XCTUnwrap(TimeZone(identifier: show.zone)), known = EpisodeTimes.known(show.times), label = "\(show.name), \(show.zone)"
            XCTAssertEqual(show.times.map { IntegrationDates.localDay($0, timesKnown: known, in: zone)?.day }, show.days, "calendar: \(label)")
            let videos = show.times.enumerated().map { index, text in
                JSONValue.object(["id": .string("tt1:1:\(index + 1)"), "season": .number(1), "episode": .number(Double(index + 1)), "released": text.map(JSONValue.string) ?? .null])
            }
            let addon = StremioMetaMapping.episodes(videos, metaID: "tt1")
            let anime = AnimeEpisodeBuilder.finish(show.times.enumerated().map { AnimeEpisodeDraft(number: $0.offset + 1, seasonNumber: 1, title: "Part", synopsis: "", airdate: $0.element) }, kitsuID: 1).episodes
            for made in [addon, anime] {
                // As kept on this Apple TV and read back.
                let episodes = try JSONDecoder().decode([Episode].self, from: JSONEncoder().encode(made))
                XCTAssertEqual(episodes.count, show.times.count, label)
                for (index, episode) in episodes.enumerated() {
                    guard let from = show.outFrom[index] else { XCTAssertNil(episode.released, label); continue }
                    let released = try XCTUnwrap(episode.released), out = try XCTUnwrap(AnimeText.date(from))
                    XCTAssertEqual(IntegrationDates.releaseDay(released, in: zone), show.days[index], label)
                    // A real midnight is marked by a thousandth of a second. Nothing else may differ.
                    XCTAssertEqual(released.releaseDay(in: zone).timeIntervalSince(out), 0, accuracy: 0.0011, label)
                }
            }
        }
    }

    func testAnAddonListedTwiceKeepsItsFirstPlace() {
        XCTAssertEqual(AddonStore.rank(["a", "b", "a", "c"]), ["a": 0, "b": 1, "c": 3])
    }

    func testSportsCalendarsReachIntoTheNewYear() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        func day(_ y: Int, _ m: Int, _ d: Int) throws -> Date { try XCTUnwrap(calendar.date(from: DateComponents(year: y, month: m, day: d))) }
        XCTAssertEqual(SportsBoardStore.years(from: try day(2026, 12, 21), to: try day(2027, 1, 5), calendar: calendar), ["2026", "2027"])
        XCTAssertEqual(SportsBoardStore.years(from: try day(2026, 6, 1), to: try day(2026, 6, 15), calendar: calendar), ["2026"])
    }

    func testReadyMadePairsLeaveOutYourOwnLanguageAndPairs() {
        let first = SublingPreset(target: "es", native: "en")
        let ready = SublingPresetsScreen.readyMade(native: "en", yours: [first])
        XCTAssertEqual(ready.count, 6)
        XCTAssertFalse(ready.contains(first))
        XCTAssertFalse(SublingPresetsScreen.readyMade(native: "fr", yours: []).contains { $0.target == "fr" })
        XCTAssertEqual(SublingPresetsScreen.readyMade(native: "en", yours: [first, SublingPreset(target: "de", native: "en")]), [])
    }

    /// The quiet text of every built-in theme can be read on its light, wherever it stands.
    func testEveryThemesQuietTextReadsOnItsLight() {
        for theme in HarborTheme.presets {
            let page = GroundColor.RGB(theme.canvas), tones = theme.look.tones
            for ground in [tones.hi, tones.mid, tones.lo].map(GroundColor.rgb) {
                XCTAssertGreaterThanOrEqual(GroundColor.RGB(theme.inkMuted, over: page).contrast(ground), 4.4, theme.id)
                XCTAssertGreaterThanOrEqual(GroundColor.RGB(theme.inkSubtle, over: page).contrast(ground), 2.95, theme.id)
            }
        }
    }

    func testThePosterOnThePageComesFirstAndOnlyOnce() throws {
        let page = try XCTUnwrap(URL(string: "https://image.tmdb.org/t/p/w500/a.jpg")), other = try XCTUnwrap(URL(string: "https://image.tmdb.org/t/p/w500/b.jpg"))
        XCTAssertEqual(DetailGalleryViewer.posters(page, others: [other, page]).map(\.absoluteString),
                       ["https://image.tmdb.org/t/p/original/a.jpg", "https://image.tmdb.org/t/p/original/b.jpg"])
        let own = try XCTUnwrap(URL(string: "http://localhost:1/poster/a.jpg"))
        XCTAssertEqual(DetailGalleryViewer.posters(own, others: []), [own])
    }

    func testRoomsKeepTheViewersOrder() {
        let rooms: [RoomID] = [.search, .home, .movies, .shows, .live, .settings]
        XCTAssertEqual(MenuOrder.sorted(rooms, by: []), rooms)
        // Movies went up. Live TV is not named, and Search and Settings never move.
        XCTAssertEqual(MenuOrder.sorted(rooms, by: ["settings", "movies", "home", "shows", "search"]), [.search, .movies, .home, .shows, .live, .settings])
        // A hidden or unknown room in the list changes nothing for the others.
        XCTAssertEqual(MenuOrder.sorted([.home, .movies], by: ["movies", "kids", "gone", "home"]), [.movies, .home])

        let groups: [[RoomID]] = [[.search, .home, .movies], [.library, .books, .settings]]
        XCTAssertEqual(MenuOrder.moving(.movies, by: -1, in: groups, from: ["kids"]), ["movies", "home", "library", "books", "kids"])
        XCTAssertNil(MenuOrder.moving(.home, by: -1, in: groups, from: []), "Search stays first")
        XCTAssertNil(MenuOrder.moving(.books, by: 1, in: groups, from: []), "Settings stays last")
        XCTAssertEqual(TopBarPlan([.home, .movies, .books, .settings], order: ["movies", "home"]).rooms, [.movies, .home])
    }

    func testHiddenNamesAndStoriesComeBackOnceStarted() {
        let episode = Episode(id: "tt1:2:4", title: "The Twist", season: 2, number: 4, overview: "They all did it.")
        XCTAssertEqual(episode.veiled(started: false, names: true, stories: false).title, "Episode 4")
        XCTAssertEqual(episode.veiled(started: false, names: true, stories: false).overview, "They all did it.")
        XCTAssertEqual(episode.veiled(started: false, names: false, stories: true).overview, Episode.hiddenStory)
        XCTAssertEqual(episode.veiled(started: false, names: false, stories: true).title, "The Twist")
        XCTAssertEqual(episode.veiled(started: true, names: true, stories: true), episode)
        XCTAssertNil(Episode(id: "a", title: "b", season: 0, number: 1).veiled(started: false, names: true, stories: true).overview)
        XCTAssertEqual(Episode(id: "a", title: "b", season: 0, number: 1).veiled(started: false, names: true, stories: true).title, "Special 1")
    }

    func testPassedMessagesKeepTheLastHundredAndSayAThingOnce() {
        func notice(_ id: String, _ at: Double) -> PastNotice { PastNotice(id: id, symbol: "bell", title: id, message: "", at: Date(timeIntervalSince1970: at)) }
        var list: [PastNotice] = []
        for i in 0..<130 { list = NoticeLog.adding(notice("sports:\(i)", Double(i)), to: list) }
        XCTAssertEqual(list.count, 100)
        XCTAssertEqual(list.first?.id, "sports:129")
        XCTAssertEqual(list.last?.id, "sports:30")
        list = NoticeLog.adding(notice("sports:50", 500), to: list)
        XCTAssertEqual(list.count, 100)
        XCTAssertEqual(list.first?.at, Date(timeIntervalSince1970: 500))
        XCTAssertEqual(list.filter { $0.id == "sports:50" }.count, 1)
        XCTAssertEqual(NoticeLog.room("sports-live:x"), .sports)
        XCTAssertEqual(NoticeLog.room("live-recording:x"), .live)
        XCTAssertNil(NoticeLog.room("debrid-x"))
    }

    @MainActor func testMultiviewKeepsChannelsOfAPlaylistThatIsOff() {
        XCTAssertEqual(LiveMultiviewLineup.saved(shown: ["a", nil, nil, "d"], missing: [1: "b", 3: "x"]), ["a", "b", "", "d"])
    }

    @MainActor func testMangaKeepsTheMomentsOfAClockThatRunsAhead() {
        let now = 1_800_000_000_000.0, hour = 3_600_000.0
        XCTAssertEqual(MangaShelf.heard(now - hour, now: now), now - hour)
        XCTAssertEqual(MangaShelf.heard(now + hour, now: now), now + hour, "an hour ahead is believed")
        XCTAssertEqual(MangaShelf.heard(now + 25 * hour, now: now), now, "more than a day is not")
        XCTAssertEqual(MangaShelf.later(than: now + hour, now: now), now + hour + 1000, "what is read here next is newer")
        XCTAssertEqual(MangaShelf.later(than: now - hour, now: now), now)
        XCTAssertEqual(MangaShelf.heard(MangaShelf.later(than: now + hour, now: now), now: now), now + hour + 1000)
    }

    /// The real library, with a made-up show that is taken out again.
    @MainActor func testAnEpisodeUpNextOnAnotherDeviceStaysOnContinueWatching() {
        let library = LibraryStore.shared
        let show = MediaItem(id: "tt99990001", type: .series, title: "Made-up Show")
        let one = "tt99990001:1:1", two = "tt99990001:1:2"
        defer { library.mirror.items["tt99990001"] = nil; library.dismissFromContinueWatching(item: show); library.mirror.dismissed["tt99990001"] = nil }
        func card() -> ContinueWatchingEntry? { library.own.continueWatching.first { $0.item.id == show.id } }

        library.adoptProgress(show, video: one, position: 600, duration: 3000, next: false)
        XCTAssertEqual(card()?.episodeID, one)
        XCTAssertEqual(card()?.position, 600)
        XCTAssertEqual(card()?.isUpNext, false)

        library.adoptProgress(show, video: two, position: 0, duration: 0, next: true)
        XCTAssertEqual(card()?.episodeID, two, "the show isn't saved and still stays")
        XCTAssertEqual(card()?.isUpNext, true)
        XCTAssertEqual(card()?.position, 0)
        XCTAssertNil(library.progress(for: show, episodeID: two), "one millisecond isn't a place")
        XCTAssertNil(library.resumePosition(for: show, episodeID: two))

        library.dismissFromContinueWatching(item: show)
        XCTAssertNil(card())
    }

    // MARK: Places saved while offline (BUG 31)

    private func record(_ video: String, at: TimeInterval, offset: Int64, ticked: Set<String> = [], of videos: [StremioVideoRef] = []) -> StremioLibraryItem {
        var record = StremioLibraryItem(id: "tt99990031", type: "series", name: "Made-up Show")
        record.state.lastWatched = StremioDate.string(Date(timeIntervalSince1970: at))
        (record.state.videoID, record.state.timeOffset, record.state.duration) = (video, offset, 3_000_000)
        record.state.watched = StremioWatchedBitfield.encode(ticked, videos: videos)
        return record
    }

    func testAnOlderPlaceSavedOfflineLeavesTheNewerOneAlone() {
        let one = "tt99990031:1:1", five = "tt99990031:1:5", noon: TimeInterval = 1_790_000_000
        var mirror = StremioLibraryMirror()
        mirror.items["tt99990031"] = record(one, at: noon, offset: 600_000)
        let newer = LibraryStore.joined(record(five, at: noon + 3600, offset: 900_000), into: &mirror, changedHere: [.state])
        XCTAssertEqual(newer.state.videoID, five, "watched later on another device")
        XCTAssertEqual(newer.state.timeOffset, 900_000)

        let older = LibraryStore.joined(record(five, at: noon - 3600, offset: 900_000), into: &mirror, changedHere: [.state])
        XCTAssertEqual(older.state.videoID, one, "watched later here")
        XCTAssertEqual(older.state.timeOffset, 600_000)

        // Taken off Continue Watching here after it was watched there.
        mirror.items["tt99990031"]?.state.timeOffset = 0
        mirror.dismissed["tt99990031"] = (noon + 7200) * 1000
        XCTAssertEqual(LibraryStore.joined(record(five, at: noon + 3600, offset: 900_000), into: &mirror, changedHere: [.state]).state.timeOffset, 0)
        mirror.dismissed = [:]
        mirror.unticked = [one: (noon + 7200) * 1000]
        XCTAssertEqual(LibraryStore.joined(record(five, at: noon + 3600, offset: 900_000), into: &mirror, changedHere: [.state]).state.timeOffset, 0)
    }

    func testEpisodesFinishedOnBothDevicesStayWatched() {
        let noon: TimeInterval = 1_790_000_000
        let videos = (1...4).map { StremioVideoRef(Episode(id: "tt99990031:1:\($0)", title: "", season: 1, number: $0)) }
        let ids = videos.map(\.id)
        var mirror = StremioLibraryMirror()
        mirror.videos["tt99990031"] = videos
        mirror.off = ["tt99990031": [ids[2]]]
        mirror.items["tt99990031"] = record(ids[0], at: noon, offset: 0, ticked: [ids[0]], of: videos)
        let joined = LibraryStore.joined(record(ids[3], at: noon + 3600, offset: 900_000, ticked: [ids[1], ids[2]], of: videos), into: &mirror, changedHere: [.state, .watched])
        XCTAssertEqual(joined.state.videoID, ids[3])
        XCTAssertEqual(StremioWatchedBitfield.decode(joined.state.watched, videos: videos), [ids[0], ids[1]], "the third was set to not watched here")
        XCTAssertEqual(mirror.watched["tt99990031"], [ids[0], ids[1]])
    }

    /// The next episode is found when the episode list loads, which can be days after the one before it was finished.
    @MainActor func testAPlaceNotedLateCountsFromWhenItWasWatched() {
        let library = LibraryStore.shared, id = "tt99990031", one = "tt99990031:1:1", two = "tt99990031:1:2"
        let show = MediaItem(id: id, type: .series, title: "Made-up Show")
        let playlists = LinkPlaylistKeys(ready: {}), wasLost = library.isLost
        library.isLost = false
        defer { library.mirror.items[id] = nil; library.dismissFromContinueWatching(item: show); (library.mirror.dismissed[id], library.isLost) = (nil, wasLost) }
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: playlists).filter { $0.key == "watch|" })
        let book = LinkBook()
        func look() {
            let before = book.items
            LinkSync.look(book, table, now: LinkSync.now)
            LinkSyncTable.dateWatching(book, before: before)
        }
        look()
        let watched = Date().addingTimeInterval(-86_400)
        library.adoptProgress(show, video: one, position: 600, duration: 3000, next: false, at: watched)
        look()
        library.adoptProgress(show, video: two, position: 0, duration: 0, next: true, at: watched)
        look()
        let hourLater = (watched.timeIntervalSince1970 + 3600) * 1000
        XCTAssertNotNil(book.items["watch|\(id)|\(two)"])
        XCTAssertLessThan(book.items["watch|\(id)|\(one)"]?.at ?? .infinity, hourLater, "taken over by the next one")
        XCTAssertLessThan(book.items["watch|\(id)|\(two)"]?.at ?? .infinity, hourLater, "it would beat what was watched elsewhere since")
        // Taking it off is a choice of now.
        library.dismissFromContinueWatching(item: show)
        look()
        XCTAssertGreaterThan(book.items["watch|\(id)|\(two)"]?.at ?? 0, hourLater)
        XCTAssertEqual(book.items["watch|\(id)|\(two)"]?.v.isNull, true)
    }

    func testAPageGetsItsNewAddressOnlyWhenItIsMissing() {
        func page(_ name: String) -> MangaPageRef { MangaPageRef(url: URL(string: "https://example.org/\(name)")!) }
        let old = [page("a?1"), page("b?1"), page("c?1")], new = [page("a?2"), page("b?2"), page("c?1")]
        let (pages, changed) = MangaReaderModel.renewed(old, from: new, missing: [1, 2])
        XCTAssertEqual(pages, [page("a?1"), page("b?2"), page("c?1")])
        XCTAssertEqual(changed, [1], "the same address again is no help")
        XCTAssertEqual(MangaReaderModel.renewed(old, from: Array(new.dropLast()), missing: [1]).changed, [], "another number of pages is another chapter")
    }

    func testAGuideThatRunsOutGoesOnWithTheShortLists() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        func programme(_ title: String, _ from: Double, _ to: Double) -> IPTVProgramme {
            IPTVProgramme(channelKey: "one", title: title, start: now.addingTimeInterval(from * 60), end: now.addingTimeInterval(to * 60))
        }
        let index = IPTVEPGIndex(programmes: ["one": [programme("Old", -60, 10)]], channelMeta: [:], fetchedAt: now, signature: "s")
        XCTAssertTrue(index.isRunningOut(at: now))
        let merged = index.merging(["one": [programme("Old, other times", -30, 10), programme("Next", 10, 90)], "two": [programme("New", 0, 60)]], fetchedAt: now)
        XCTAssertEqual(merged.byChannel["one"]?.map(\.title), ["Old", "Next"])
        XCTAssertEqual(merged.byChannel["two"]?.map(\.title), ["New"])
        XCTAssertFalse(merged.isRunningOut(at: now))
    }

    func testAnAddonRemovedWhileTheAccountWasOutOfReachStaysAway() {
        func addon(_ url: String) -> StremioCollectionAddon { StremioCollectionAddon(transportUrl: url, rawManifest: .object([:])) }
        let account = [addon("a"), addon("b"), addon("c"), addon("elsewhere")]
        func after(_ changes: AddonChange...) -> [String] {
            AddonChange.apply(changes, to: account, rows: ["new": addon("new")]).map(\.transportUrl)
        }
        XCTAssertEqual(after(AddonChange(kind: .removed, url: "b")), ["a", "c", "elsewhere"])
        XCTAssertEqual(after(AddonChange(kind: .moved, url: "c", ahead: ["only here"], behind: ["a", "b"])), ["c", "a", "b", "elsewhere"])
        XCTAssertEqual(after(AddonChange(kind: .moved, url: "a", ahead: ["only here", "c", "b"])), ["b", "c", "a", "elsewhere"], "after the nearest one the account has")
        XCTAssertEqual(after(AddonChange(kind: .moved, url: "b")), ["a", "b", "c", "elsewhere"])
        XCTAssertEqual(after(AddonChange(kind: .added, url: "new", instead: ["b"])), ["a", "new", "c", "elsewhere"])
        XCTAssertEqual(after(AddonChange(kind: .added, url: "new")), ["a", "b", "c", "elsewhere", "new"])
        XCTAssertEqual(after(AddonChange(kind: .added, url: "gone again", instead: ["b"])), ["a", "c", "elsewhere"])
        XCTAssertEqual(after(AddonChange(kind: .added, url: "new"), AddonChange(kind: .removed, url: "new")), ["a", "b", "c", "elsewhere"])
    }

    func testAMarkFromAnotherDeviceEndsWithTheAccount() {
        var marks = AddonMarks(hidden: [AddonMarks.key("b")], order: ["c", "a"], seen: ["me": ["a", "b", "c"]])
        marks.read(["a", "b", "c"], of: "me")
        XCTAssertEqual(marks.order, ["c", "a"])
        XCTAssertTrue(marks.hidden.contains(AddonMarks.key("b")))
        marks.read(["a"], of: "me")
        XCTAssertTrue(marks.hidden.contains(AddonMarks.key("b")), "a list that is short of more than that proves nothing")
        marks.read(["a", "b", "c"], of: "me")
        marks.read(["a", "c"], of: "me")
        XCTAssertTrue(marks.hidden.isEmpty)
        marks.read(["c", "a"], of: "me")
        XCTAssertTrue(marks.order.isEmpty, "picked in the account since")
    }

    /// The real store, signed in to a made-up account that can't be reached or doesn't know the key.
    @MainActor func testARemovalWaitsForItsOwnAccount() async throws {
        let settings = AppSettings.shared, session = settings[.stremioSession], waiting = settings[.waitingAddons], installed = settings[.installedAddons]
        let told = settings[.toldAddons], marks = settings[.addonMarks]
        defer {
            settings[.stremioSession] = session
            settings[.waitingAddons] = waiting
            settings[.toldAddons] = told
            settings[.addonMarks] = marks
            settings[.installedAddons] = installed
            NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        }
        settings[.waitingAddons] = ["someone@example.org": [AddonChange(kind: .removed, url: "x")]]
        settings[.stremioSession] = StremioSession(authKey: "made-up", user: StremioUser(id: "u", email: "me@example.org"))
        let store = AddonStore.shared
        guard let subtitles = store.addons.first(where: { $0.transportUrl == AddonStore.openSubtitlesURL }) else { throw XCTSkip("OpenSubtitles isn't installed") }
        try await store.remove(subtitles)
        XCTAssertEqual(settings[.waitingAddons]["me@example.org"]?.map(\.url), [AddonStore.openSubtitlesURL])
        XCTAssertEqual(settings[.waitingAddons]["someone@example.org"]?.map(\.url), ["x"])
        XCTAssertFalse(store.lastPushSucceeded)
    }

    private func chapters(_ numbers: String...) -> [MangaChapter] {
        numbers.map { MangaChapter(id: "c\($0)", number: $0, title: nil, pages: 10, language: "en", group: nil, published: nil) }
    }

    func testReadRunsNeverSwallowAnUnreadChapter() {
        let list = chapters("1", "2", "2.5", "3", "4", "5")
        var runs = MangaReadRuns(read: ["c1", "c2", "c3", "c5"], of: list)
        XCTAssertEqual(runs.runs, [[1, 2], [3, 3], [5, 5]])
        XCTAssertFalse(runs.has(2.5))
        runs.add(6)
        XCTAssertEqual(runs.runs.last, [5, 6])
        runs.take(5)
        XCTAssertEqual(runs.runs, [[1, 2], [3, 3], [6, 6]])
        runs.take(2)
        XCTAssertEqual(runs.runs.first, [1, 1])
    }

    /// The real store: read, the Caches folder is emptied, and the marks come back.
    @MainActor func testReadChaptersComeBackAfterTheirFileIsGone() async throws {
        let store = MangaLibraryStore.shared, manga = MangaSummary(id: "made-up:1", title: "Made-up")
        let list = chapters("1", "2", "3", "4", "5")
        let file = AppSettings.shared.profileFile("manga-read")
        let before = DiskCache.data.load([String: [String]].self, file), runs = AppSettings.shared[.mangaReadRuns]
        store.knows(list, in: manga.id)
        for index in [0, 1, 2, 4] { store.setRead(list[index], of: manga, true, push: false) }
        try await Task.sleep(for: .seconds(1))
        DiskCache.data.remove(file)
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        try await Task.sleep(for: .seconds(1))
        XCTAssertNil(store.readChapters[manga.id])
        store.knows(list, in: manga.id)
        XCTAssertEqual(store.readChapters[manga.id], ["c1", "c2", "c3", "c5"])
        XCTAssertNil(AppSettings.shared[.mangaReadRuns][manga.id]?.lost)

        try await Task.sleep(for: .seconds(1))
        if let before { DiskCache.data.save(file, before) } else { DiskCache.data.remove(file) }
        AppSettings.shared[.mangaReadRuns] = runs
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        try await Task.sleep(for: .milliseconds(300))
    }
}

/// What is read from the name of a release. The same cases as on the iPhone.
final class StreamReadingTests: XCTestCase {
    private func offer(_ name: String, title: String? = nil) -> StreamOffer {
        StreamOffer(url: "https://example.com/a", name: "Addon", title: title, behaviorHints: .init(filename: name, videoSize: 4_000_000_000))
    }
    private func read(_ name: String, title: String? = nil) -> ParsedStreamFacts { StreamParser.parse(offer(name, title: title), addonName: "Addon") }
    private func candidate(_ name: String, title: String? = nil) -> StreamCandidate {
        StreamCandidate(offer: offer(name, title: title), facts: read(name, title: title),
                        addon: StreamAddonRef(id: "a", name: "Addon", transportUrl: "", priority: 9), returnIndex: 0, key: name)
    }

    func testAWordEndingInEpIsNoEpisode() {
        XCTAssertNil(read("Doctor.Sleep.2019.1080p.BluRay.x264-GRP.mkv").episode)
        XCTAssertEqual(read("Show.Ep.05.1080p.mkv").episode, 5)
        XCTAssertEqual(read("Show.S02EP07.1080p.mkv").episode, 7)
    }

    func testSeasonAndEpisodeMayBeApart() {
        for name in ["Show.S01E05.720p.mkv", "Show.S01.E05.720p.mkv", "Show.S01-E05.720p.mkv", "Show.1x05.720p.mkv"] {
            XCTAssertEqual(read(name).season, 1, name)
            XCTAssertEqual(read(name).episode, 5, name)
        }
    }

    func testAPictureSizeIsNoEpisode() {
        let film = read("Movie.2020.1920x1080.WEB-DL.AAC5.1x264-GRP.mkv")
        XCTAssertNil(film.season)
        XCTAssertNil(film.episode)
        XCTAssertEqual(film.resolution, .p1080)
        XCTAssertEqual(read("Movie.2020.3840x2160.WEB-DL.mkv").resolution, .uhd)
        XCTAssertNil(read("Movie.2004.720x480.DVDRip.mkv").episode)
    }

    func testTelesyncByItsShortName() {
        XCTAssertEqual(read("Movie.2026.TS.1080p.x264.mkv").source, .ts)
        XCTAssertEqual(read("Movie.2026.TC.mkv").source, .tc)
        XCTAssertEqual(read("Movie (2026) TS 720p.mkv").source, .ts)
        XCTAssertNotEqual(read("Movie.2026.1080p.ts").source, .ts)
        XCTAssertNotEqual(read("Movie.2026.ts", title: "1080p stream").source, .ts)
    }

    func testWordsOfATitleAreNoLanguage() {
        XCTAssertEqual(read("Iron.Man.2008.1080p.BluRay.mkv", title: "Iron Man (2008)").languages, [])
        XCTAssertEqual(read("It.2017.1080p.BluRay.mkv").languages, [])
        XCTAssertEqual(read("It.2017.iTA.1080p.BluRay.mkv").languages, ["Italian"])
        XCTAssertEqual(read("The.Italian.Job.2003.ENG.1080p.mkv").languages, ["English"])
        XCTAssertEqual(read("Iron.Man.German.DL.2008.1080p.mkv").languages, ["German"])
        XCTAssertEqual(read("Cam.2018.1080p.WEB-DL.mkv").source, .webDL)
        XCTAssertEqual(read("Movie.HDCAM.2026.mkv").source, .cam)
    }

    func testATitleIsNoTrailer() {
        var asked = StreamTrustOptions(kind: .series, expectedTitle: "Extras", expectedSeason: 1, expectedEpisode: 2)
        func refused(_ name: String) -> String? { StreamTrust.apply([candidate(name)], asked).rejected.first?.1 }
        XCTAssertNil(refused("Extras.S01E02.1080p.WEB-DL.mkv"))
        XCTAssertEqual(refused("Extras.S01E02.Trailer.1080p.mkv"), "trailer-or-extra")
        asked.expectedTitle = "Another Show"
        XCTAssertEqual(refused("Another.Show.S01E02.Extras.1080p.mkv"), "trailer-or-extra")
    }

    func testASequelMayBeNamedInTheDescription() {
        let asked = StreamTrustOptions(kind: .movie, expectedTitle: "Cars 3", expectedYear: 2017)
        var one = candidate("Cars.2017.1080p.WEB-DL.mkv")
        XCTAssertEqual(StreamTrust.apply([one], asked).rejected.first?.1, "filename-missing-sequel")
        one.offer.description = "Cars 3 (2017)"
        XCTAssertNil(StreamTrust.apply([one], asked).rejected.first?.1)
    }

    func testASeriesCarriesAnyYearItRan() {
        let begun = Date(timeIntervalSince1970: 1_303_000_000), aired = Date(timeIntervalSince1970: 1_428_800_000) // 2011, 2015
        func penalty(_ year: Int, series: Bool = true) -> Bool {
            let asked = StreamScoreOptions(releaseDate: begun, episodeDate: aired, isSeries: series)
            let one = candidate("Show.\(year).S05E01.1080p.WEB-DL.mkv")
            return StreamScoring.score(one, asked, StreamScoring.corpusStats([one], asked)).reasons.contains { $0.signal.hasPrefix("year-") }
        }
        XCTAssertFalse(penalty(2011))
        XCTAssertFalse(penalty(2015))
        XCTAssertTrue(penalty(1999))
        XCTAssertTrue(penalty(2015, series: false))
    }

    func testAWantedLanguageMustBeAmongThoseNamed() {
        XCTAssertFalse(StreamPipeline.matchesLanguages(read("Movie.2020.ITA.FRENCH.1080p.mkv"), ["English"]))
        XCTAssertTrue(StreamPipeline.matchesLanguages(read("Movie.2020.MULTI.1080p.mkv"), ["English"]))
        XCTAssertTrue(StreamPipeline.matchesLanguages(read("Movie.2020.ENG.1080p.mkv"), ["English"]))
    }

    /// One row fails: what it showed stays, and it is filled when the source answers again.
    @MainActor func testAHomeRowWithoutAnAnswerKeepsItsTitles() async throws {
        final class Source { var down = false; var name = "Old" }
        let source = Source(), classic = AppSettings.shared[.homeClassicMode]
        AppSettings.shared[.homeClassicMode] = true
        defer { AppSettings.shared[.homeClassicMode] = classic }
        func row(_ id: String, fails: Bool) -> HomeRowSpec {
            HomeRowSpec(id: id, title: id, kind: .titles) {
                if fails, source.down { throw URLError(.notConnectedToInternet) }
                return (1...6).map { MediaItem(id: "tt9999\(id.count)\($0)", type: .movie, title: "\(source.name) \($0)") }
            }
        }
        let home = HomeModel(catalog: { _ in [row("made-up-a", fails: true), row("made-up-bb", fails: false)] })
        func title(_ id: String) -> String? { home.sections.first { $0.id == id }?.items?.first?.title }
        home.start()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(title("made-up-a"), "Old 1")

        source.down = true
        source.name = "New"
        home.rebuild()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(title("made-up-a"), "Old 1", "no answer keeps what was there")
        XCTAssertEqual(title("made-up-bb"), "New 1")
        XCTAssertFalse(home.failed)

        source.down = false
        home.retryMissed()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(title("made-up-a"), "New 1")
        XCTAssertEqual(title("made-up-bb"), "New 1")
    }

    /// Home stays open for days: it asks for its rows once a day again, and what is there stays meanwhile (BUG 250).
    @MainActor func testHomeMakesItsRowsForTheNewDay() async throws {
        final class Source { var name = "Old"; var asked = 0 }
        let source = Source(), classic = AppSettings.shared[.homeClassicMode]
        AppSettings.shared[.homeClassicMode] = true
        defer { AppSettings.shared[.homeClassicMode] = classic }
        let row = HomeRowSpec(id: "made-up-day", title: "Row", kind: .titles) {
            source.asked += 1
            return (1...6).map { MediaItem(id: "tt9997\($0)", type: .movie, title: "\(source.name) \($0)") }
        }
        let home = HomeModel(catalog: { _ in [row] })
        func title() -> String? { home.sections.first { $0.id == "made-up-day" }?.items?.first?.title }
        home.start()
        try await Task.sleep(for: .milliseconds(400))
        home.refreshForNewDay()
        XCTAssertEqual(source.asked, 1, "the same day")
        source.name = "New"
        let tomorrow = Date().addingTimeInterval(86_400)
        home.refreshForNewDay(tomorrow)
        XCTAssertEqual(title(), "Old 1", "it stays until the new one is in")
        home.refreshForNewDay(tomorrow)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(title(), "New 1")
        XCTAssertEqual(source.asked, 2)
    }

    /// A service's row tells Home when nothing came. The films alone are better than no row (d154).
    func testAServiceRowWithoutAnAnswerIsAFailure() async throws {
        @Sendable func films() async throws -> [MediaItem] { (1...3).map { MediaItem(id: "tt9996\($0)", type: .movie, title: "Film \($0)") } }
        @Sendable func nothing() async throws -> [MediaItem] { throw URLError(.notConnectedToInternet) }
        let half = try await StreamingServiceCatalog.halves(films, nothing)
        XCTAssertEqual(half.count, 3)
        do { _ = try await StreamingServiceCatalog.halves(nothing, nothing); XCTFail("no answer looks like an empty list") } catch {}
    }

    /// The banner's rows failed at the start: once they answer, the banner comes too (d154).
    @MainActor func testTheBannerComesBackWithItsRows() async throws {
        final class Source { var down = true }
        let source = Source(), settings = AppSettings.shared, classic = settings[.homeClassicMode]
        settings[.homeClassicMode] = false
        defer { settings[.homeClassicMode] = classic }
        try XCTSkipUnless(HomeBanner.isWanted && HomeBanner.source == nil, "this profile has no banner of its own")
        let row = HomeRowSpec(id: "made-up-hero", title: "Row", kind: .titles, heroRank: 1) {
            if source.down { throw URLError(.notConnectedToInternet) }
            return (1...8).map { MediaItem(id: "tt9995\($0)", type: .movie, title: "Film \($0)", poster: URL(string: "https://example.org/\($0).jpg")) }
        }
        let feed = settings[.homeHeroFeed]
        settings[.homeHeroFeed] = HomeBanner.Feed.classic.rawValue
        defer { settings[.homeHeroFeed] = feed }
        let home = HomeModel(catalog: { _ in [row] })
        home.rebuild()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertTrue(home.hero.isEmpty)
        source.down = false
        home.retryMissed()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertFalse(home.hero.isEmpty)
    }

    /// An add-on that is in the account twice gives the same row twice.
    @MainActor func testHomeTakesTheSameRowTwice() async throws {
        let classic = AppSettings.shared[.homeClassicMode]
        AppSettings.shared[.homeClassicMode] = true
        defer { AppSettings.shared[.homeClassicMode] = classic }
        func row(_ id: String) -> HomeRowSpec {
            HomeRowSpec(id: id, title: id, kind: .titles) { (1...6).map { MediaItem(id: "tt9998\(id.count)\($0)", type: .movie, title: "Film \($0)") } }
        }
        let home = HomeModel(catalog: { _ in [row("made-up-a"), row("made-up-bb"), row("made-up-a")] })
        home.start()
        // Past the moment the rows are kept for the next start.
        try await Task.sleep(for: .seconds(3))
        XCTAssertEqual(home.sections.map(\.id).filter { $0.hasPrefix("made-up") }.sorted(), ["made-up-a", "made-up-bb"])
        XCTAssertEqual(home.sections.first { $0.id == "made-up-a" }?.items?.count, 6)
    }

    func testAnAddonThatIsThereTwiceMovesAsOne() {
        func addon(_ url: String) -> StremioCollectionAddon { StremioCollectionAddon(transportUrl: url, rawManifest: .object([:])) }
        func after(_ change: AddonChange) -> [String] {
            AddonChange.apply([change], to: ["a", "a", "b", "c"].map(addon), rows: [:]).map(\.transportUrl)
        }
        XCTAssertEqual(after(AddonChange(kind: .moved, url: "a", ahead: ["b"], behind: ["c"])), ["b", "a", "c"])
        XCTAssertEqual(after(AddonChange(kind: .moved, url: "a")), ["a", "b", "c"])
        XCTAssertEqual(after(AddonChange(kind: .removed, url: "a")), ["b", "c"])
    }

    func testTheCalendarLooksAtTheSeasonThatWasRunning() throws {
        func seasons(_ text: String, _ year: Int, _ month: Int) throws -> [Int] {
            CalendarService.seasons(of: try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)), in: CalendarWindow(year: year, month: month)).sorted()
        }
        let show = """
        {"last_episode_to_air": {"season_number": 3}, "next_episode_to_air": null, "seasons": [
          {"season_number": 0, "air_date": "2026-02-20"}, {"season_number": 1, "air_date": "2025-01-05"},
          {"season_number": 2, "air_date": "2026-01-10"}, {"season_number": 3, "air_date": "2026-10-01"}, {"season_number": 4, "air_date": null}]}
        """
        XCTAssertEqual(try seasons(show, 2026, 3), [2, 3], "season 2 runs from January into March")
        XCTAssertEqual(try seasons(show, 2026, 10), [2, 3])
        XCTAssertEqual(try seasons(show, 2025, 1), [1, 3])
        XCTAssertEqual(try seasons(show, 2024, 1), [3])
    }

    /// BUG 793: a season goes on after the next one started. The dates are the ones of the computer app's test.
    func testTheCalendarLooksAtASeasonTheNextOneOverlaps() throws {
        func seasons(_ text: String, _ year: Int, _ month: Int) throws -> [Int] {
            CalendarService.seasons(of: try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)), in: CalendarWindow(year: year, month: month)).sorted()
        }
        let show = """
        {"last_episode_to_air": {"season_number": 3}, "next_episode_to_air": null, "seasons": [
          {"season_number": 1, "air_date": "2026-01-07", "episode_count": 12}, {"season_number": 2, "air_date": "2026-02-04", "episode_count": 2},
          {"season_number": 3, "air_date": "2026-10-07", "episode_count": 2}]}
        """
        XCTAssertEqual(try seasons(show, 2026, 3), [1, 2, 3], "season 1 has an episode a week until March 25")
        XCTAssertEqual(try seasons(show, 2026, 4), [2, 3], "it is over by then")

        let long = """
        {"seasons": [{"season_number": 1, "air_date": "2025-01-08", "episode_count": 300}, {"season_number": 2, "air_date": "2026-01-07", "episode_count": 12}]}
        """
        XCTAssertEqual(try seasons(long, 2026, 3), [1, 2], "no longer than twelve weeks past the next one's start")
        XCTAssertEqual(try seasons(long, 2026, 4), [2])
    }

    /// What one person's Pier account brought, or what they signed in to here, never goes into the next one's account.
    func testASublingSignInStaysWithItsPierAccount() {
        var kept: [String: String] = [:]
        let secrets = SublingSecrets(read: { kept[$0] }, write: { kept[$0] = $1 })
        func value(_ token: String, _ login: String) -> LinkValue { .object(["token": .string(token), "login": .string(login)]) }
        func shared(_ pier: String?) -> LinkValue? { SublingStorage.sharedSignIn(profile: "p", pier: pier, secrets: secrets) }

        XCTAssertTrue(SublingStorage.adoptSignIn(value("one", "ann"), profile: "p", pier: "ann", secrets: secrets))
        XCTAssertEqual(shared("Ann"), value("one", "ann"))
        XCTAssertNil(shared("bob"))
        XCTAssertNil(shared("bob"), "asking doesn't make it theirs")
        XCTAssertEqual(shared("ann"), value("one", "ann"))
        XCTAssertEqual(shared(nil), value("one", "ann"), "a phone linked without an account gets it as before")

        XCTAssertFalse(SublingStorage.adoptSignIn(value("two", "bob"), profile: "p", pier: "bob", secrets: secrets), "one that is here stays")
        // Signed out, then Bob's own.
        kept = kept.filter { $0.key.hasPrefix("owner.") }
        XCTAssertTrue(SublingStorage.adoptSignIn(value("two", "bob"), profile: "p", pier: "bob", secrets: secrets))
        XCTAssertEqual(shared("bob"), value("two", "bob"))
        XCTAssertNil(shared("ann"))

        // Signed in by hand with another GitHub name: it belongs to whoever is signed in to Pier at the time.
        let account = kept.first { $0.value.contains("two") && !$0.key.hasPrefix("owner.") }?.key ?? ""
        kept[account] = kept[account]?.replacingOccurrences(of: "two", with: "three").replacingOccurrences(of: "bob", with: "ann-words")
        XCTAssertEqual(shared("ann"), value("three", "ann-words"))
        XCTAssertNil(shared("bob"))
        XCTAssertEqual(shared("ann-words"), value("three", "ann-words"), "their own, by its name")
        XCTAssertFalse(kept.filter { $0.key.hasPrefix("owner.") }.values.contains { $0.contains("three") }, "the note holds no sign-in")
    }

    /// A service that hands out a guide which ended long ago.
    @MainActor func testAnOldGuideDoesNotReplaceABetterOne() async throws {
        let site = try MadeUpSite(), store = IPTVEPGStore.shared, id = "made-up-guide"
        defer { site.stop(); store.clear(id) }
        let now = Date(), format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "UTC")
        format.dateFormat = "yyyyMMddHHmmss"
        func guide(_ rows: (String, Double, Double)...) -> Data {
            let programmes = rows.map { title, from, to in
                "<programme start=\"\(format.string(from: now.addingTimeInterval(from * 60))) +0000\" stop=\"\(format.string(from: now.addingTimeInterval(to * 60))) +0000\" channel=\"one\"><title>\(title)</title></programme>"
            }
            return Data("<?xml version=\"1.0\"?><tv><channel id=\"one\"><display-name>One</display-name></channel>\(programmes.joined())</tv>".utf8)
        }
        let old = guide(("Yesterday", -300, -240)), good = guide(("On now", -60, 120), ("Later", 120, 240))
        let short = """
        {"epg_listings": [{"title": "\(Data("From the short list".utf8).base64EncodedString())", "description": "",
          "start_timestamp": "\(Int(now.timeIntervalSince1970) - 1800)", "stop_timestamp": "\(Int(now.timeIntervalSince1970) + 7200)"}]}
        """
        final class Guide: @unchecked Sendable { var data = Data() }
        let given = Guide()
        given.data = good
        site.answer = { $0.path.contains("get_short_epg") ? MadeUpSite.Answer(body: Data(short.utf8)) : MadeUpSite.Answer(body: given.data) }
        var shortAsked: Int { site.requests.filter { $0.path.contains("get_short_epg") }.count }

        var playlist = IPTVPlaylist(id: id, name: "Made up", kind: .xtream)
        playlist.xtream = .init(server: site.url("").absoluteString, username: "someone", password: "secret")
        playlist.epgURL = site.url("/guide.xml").absoluteString
        let channel = IPTVChannel(id: "\(id)::xt::7", tvgID: "one", name: "One", logo: nil, group: nil, url: "http://127.0.0.1:9/7")
        func titleNow() -> String? { store.now(for: channel)?.title }

        await store.refresh(playlist: playlist, channels: [channel], force: true)
        XCTAssertEqual(titleNow(), "On now")
        given.data = old
        await store.refresh(playlist: playlist, channels: [channel], force: true)
        XCTAssertEqual(titleNow(), "On now", "what is known beyond the old guide stays")
        XCTAssertEqual(store.next(for: channel)?.title, "Later")
        XCTAssertEqual(shortAsked, 0)

        store.clear(id)
        await store.refresh(playlist: playlist, channels: [channel], force: true)
        XCTAssertEqual(titleNow(), "From the short list", "nothing better was there")
        XCTAssertEqual(shortAsked, 1)

        // The next start: the old guide comes from disk and counts as fresh.
        store.clearMemory()
        await store.refresh(playlist: playlist, channels: [channel])
        XCTAssertEqual(titleNow(), "From the short list")
    }

    @MainActor func testAListGoesOnAfterAPageThatFailed() async {
        final class Source { var down = false; var asked: [Int] = [] }
        let source = Source(), list = BrowsePagedList()
        list.reset { page in
            source.asked.append(page)
            if source.down { throw URLError(.notConnectedToInternet) }
            return page > 2 ? [] : (1...3).map { MediaItem(id: "tt9997\(page)\($0)", type: .movie, title: "Film \($0)") }
        }
        await list.loadMore()
        source.down = true
        await list.loadMore()
        XCTAssertEqual(list.items.count, 3)
        XCTAssertNotNil(list.failure)
        XCTAssertFalse(list.isFinished)
        source.down = false
        await list.loadMore()
        XCTAssertEqual(list.items.count, 6)
        XCTAssertNil(list.failure)
        await list.loadMore()
        XCTAssertTrue(list.isFinished)
        XCTAssertEqual(source.asked, [1, 2, 2, 3], "the page that failed is asked for again")
    }
}
