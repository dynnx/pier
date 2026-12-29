@testable import Harbor
import XCTest

/// One manga read in two sources was two cards of Continue Reading (BUG 992). With the real store, saved and opened again,
/// in a profile of its own.
@MainActor
final class ReadingCopiesTests: XCTestCase {
    private var first = "", made: [String] = []
    private var store: MangaStore { .shared }
    private var tracking: MangaTracking { .shared }
    private let a = "custom-suwayomi-a~7", b = "custom-suwayomi-b~9", c = "custom-suwayomi-c~4"
    /// The day before, from its start, so that two runs of a day make up the same.
    private let start = (Date().timeIntervalSince1970 / 86_400).rounded(.down) * 86_400_000 - 86_400_000

    override func setUp() async throws {
        TrackerHTTP.pretend = { _, _ in TrackerResponse(status: 404, json: [:] as [String: Any], headers: [:]) }
        first = ProfileStore.shared.activeID
        device()
    }
    override func tearDown() async throws {
        AniListStore.shared.signOut()
        for id in ["custom-suwayomi-b", "custom-suwayomi-c"] where Comics.shared.holds(id) != .manga { Comics.shared.set(.manga, for: id) }
        ProfileStore.shared.switchTo(first)
        for id in made { ProfileStore.shared.delete(id) }
        try? await Task.sleep(for: .milliseconds(30))
        TrackerHTTP.pretend = nil
    }

    /// Another one, with three sources and nothing read.
    @discardableResult
    private func device(kid: KidSettings? = nil) -> String {
        made.append(ProfileStore.shared.add(Profile(id: "", name: "Test copies", kid: kid)).id)
        ProfileStore.shared.switchTo(made.last!)
        let servers = ["a", "b", "c"].map { MangaServer(id: "custom-suwayomi-" + $0, name: $0, baseUrl: "http://127.0.0.1:1/" + $0) }
        XCTAssertTrue(Storage.save(servers, to: ProfileSpace.current.file(MangaPasswords.serversFile)))
        let addon = ForeignAddon(entry: ForeignEntry(format: "mangayomi", id: "test", name: "Test", version: "1", lang: [], types: [], animeOnly: false, nsfw: false, fields: []), fields: [])
        Storage.save([addon], to: ProfileSpace.current.file(ForeignAddons.file))
        shared = ForeignAddons.mangaPrefix + addon.id + "~"
        ForeignAddons.useActiveProfile()
        reopen()
        return made.last!
    }
    /// A source every device has.
    private var shared = ""
    /// Closed and opened again.
    private func reopen() {
        store.flush()
        MangaStore.useActiveProfile()
        MangaTracking.useActiveProfile()
        MangaUpdates.useActiveProfile()
        AniListLibrary.useActiveProfile()
        MangaShelf.shared.openSpace()
    }

    private func read(_ id: String, _ title: String, _ chapter: String?, _ minutes: Double, done: Bool = false) {
        let new = MangaProgressEntry(id: id, title: title, sourceId: SuwayomiID.decodeManga(id)?.sourceId, chapterId: chapter == nil ? "" : id + "~" + chapter!,
                                     chapterNumber: chapter, chapterLabel: "Chapter \(chapter ?? "")", page: done ? 9 : 3, totalPages: 9, updatedAt: start + minutes * 60_000, completed: done)
        store.adopt(progress: store.progress.filter { $0.id != id } + [new], favorites: store.favorites, read: [])
    }
    private func link(_ id: String, _ anilist: Int, _ title: String) { tracking.adopt(anilist, malId: nil, title: title, for: id) }
    private struct Lists: Codable { var userId: Int; var at: Date; var anime: [AniListEntry]; var manga: [AniListEntry] }
    private func listed(_ id: Int, _ title: String, _ progress: Int, _ status: AniListStatus = .current, also: [String] = [], media: String? = "RELEASING", total: Int? = nil) -> AniListEntry {
        AniListEntry(id: id, kind: .manga, status: status, progress: progress, updatedAt: Date(timeIntervalSince1970: start / 1000 - 9e5), title: title, altTitles: also, mediaStatus: media, total: total)
    }
    private func signIn(_ entries: [AniListEntry]) throws {
        AniListStore.shared.adoptShared(.object(["accessToken": .string("test"), "userId": .number(7), "userName": .string("Test"),
                                                 "expiresAt": .number((Date().timeIntervalSince1970 + 9e5) * 1000)]))
        try XCTSkipUnless(AniListStore.shared.isConnected, "This build has no Keychain")
        Storage.save(Lists(userId: 7, at: Date(), anime: [], manga: entries), to: ProfileSpace.current.file("anilist-lists.json"))
        AniListLibrary.useActiveProfile()
        XCTAssertEqual(AniListLibrary.shared.manga.count, entries.count)
    }
    /// The cards as "source:chapter" of the place they open, from left to right.
    private func row(_ side: ReadingSide? = nil) -> [String] {
        ReadingItem.current(side).map { item in
            if case .anilist(let e) = item { return "AniList:\(e.progress)" }
            return item.place.map { short($0.id) + ":" + ($0.chapterNumber ?? "") } ?? ""
        }
    }
    private func short(_ id: String) -> String { id.hasPrefix(shared) ? "s" : id.replacingOccurrences(of: "custom-suwayomi-", with: "").split(separator: "~").first.map(String.init) ?? id }
    private var kept: [String] { store.progress.map { short($0.id) + ":" + ($0.chapterNumber ?? "") }.sorted() }
    private func takeOff(_ n: Int = 0) { ReadingItem.current()[n].takeOffRow() }

    // MARK: The fault

    func testOneMangaInTwoSourcesIsOneCardAtThePlaceReadLast() {
        link(a, 5, "Oni")
        read(a, "Oni", "151", 1)
        read(b, "Oni", "158", 9)
        reopen()
        for side in [nil, ReadingSide.manga] { XCTAssertEqual(row(side), ["b:158"]) }
        XCTAssertEqual(ReadingItem.current().first?.place?.chapterId, b + "~158", "the source read last is the one that opens")
        XCTAssertEqual(kept, ["a:151", "b:158"], "both places stay")
        // The other one read last, though it is behind.
        read(a, "Oni", "152", 20)
        reopen()
        XCTAssertEqual(row(), ["a:152"])
        XCTAssertEqual(kept, ["a:152", "b:158"])
    }

    func testTheCopyThatIsMatchedCanBeTheOneReadLast() {
        link(b, 5, "Oni")
        read(a, "Oni", "151", 1)
        read(b, "Oni", "158", 9)
        XCTAssertEqual(row(), ["b:158"])
    }

    func testTwoCopiesNobodyHasMatchedAreOneCard() throws {
        read(a, "Oni", "151", 1)
        read(b, "O NI", "158", 9)
        reopen()
        XCTAssertEqual(row(), ["b:158"])
        XCTAssertEqual(kept, ["a:151", "b:158"])
        // Its entry is known, but no copy is matched to it.
        link(c, 5, "Oni")
        XCTAssertEqual(row(), ["b:158"])
        try signIn([listed(5, "Oni", 155)])
        XCTAssertEqual(row(), ["b:158"])
        takeOff()
        reopen()
        XCTAssertEqual(row(), [], "the other one doesn't come up in its place")
        XCTAssertEqual(kept, ["a:151"], "but is still there")
    }

    func testCopiesOfOneAniListEntryAreOneCardUnderAnyName() {
        read(a, "Oni", "151", 1)
        read(b, "Demon", "158", 9)
        link(a, 5, "Oni")
        link(b, 5, "Oni")   // matched when its page was opened, after it was read
        XCTAssertEqual(row(), ["b:158"])
    }

    func testACardOfThreeAndAPlaceWithoutAChapter() {
        link(a, 5, "Oni")
        read(a, "Oni", "151", 1)
        read(b, "ONI", "158", 5)
        read(c, "O ni", nil, 9)
        XCTAssertEqual(row(), ["b:158"])
        takeOff()
        XCTAssertEqual(row(), [])
        XCTAssertEqual(kept, ["a:151", "c:"])
    }

    // MARK: Names

    func testOnlyTheSameMainTitleJoins() {
        func cards(_ one: String, _ other: String, matched: Bool) -> Int {
            device()
            if matched { link(a, 5, one) }
            read(a, one, "30", 1)
            read(b, other, "4", 9)
            reopen()
            return row().count
        }
        for (one, other) in [("Oni", "oni"), ("Demon Blade", "Demon  Blade "), ("Demon Blade", "Demon\u{3000}Blade"), ("Working!!", "ＷＯＲＫＩＮＧ ！！"),
                             ("ガールズ", "ｶﾞｰﾙｽﾞ"), ("Café", "Cafe\u{301}"), ("किताब", "किताब"), ("×××HOLiC", "×××holic")] {
            for matched in [true, false] { XCTAssertEqual(cards(one, other, matched: matched), 1, "\(one) / \(other)") }
        }
        for (one, other) in [("किताब", "कुतुब"), ("ที่รัก", "ทู่รัก"), ("Working!!", "Working!!!"), ("×××HOLiC", "Holic"), ("Hero", "Hero²"), ("Oni", "Oni (Colored)"),
                             ("+", "!?"), ("★", "★"), ("Hero", "Boku no Hero"), ("Oni", "Oni 2"), ("Ⅱ", "II"), ("Resume", "Résumé")] {
            for matched in [true, false] { XCTAssertEqual(cards(one, other, matched: matched), 2, "\(one) / \(other)") }
        }
    }

    func testANameAMangaIsAlsoKnownAsJoinsNothing() throws {
        link(a, 5, "Boku no Hero")
        read(a, "Boku no Hero", "300", 1)
        read(b, "Hero", "4", 9)
        try signIn([listed(5, "Boku no Hero", 200, also: ["Hero"])])
        XCTAssertEqual(row(), ["b:4", "a:300"])
        // Nor through a third copy that goes by both.
        read(c, "Champion", "20", 12)
        link(c, 5, "Hero Academy")
        XCTAssertEqual(row().sorted(), ["a:300", "b:4"])
    }

    func testTheSourcesOwnNameOfTheMatchedCopyCounts() {
        link(a, 5, "Demon Blade")
        read(a, "Kimetsu", "151", 1)
        read(b, "Demon Blade", "158", 9)
        read(c, "Kimetsu", "160", 12)
        XCTAssertEqual(row(), ["c:160"])
        XCTAssertEqual(ReadingItem.current().first?.others.count, 2)
        // Two titles of one source are two manga, also when each has another of its names.
        read("custom-suwayomi-b~1", "Kimetsu", "7", 15)
        XCTAssertEqual(row().sorted(), ["a:151", "b:158", "b:7", "c:160"])
    }

    // MARK: In doubt

    func testTwoAniListTitlesOfThatNameKeepThemApart() throws {
        for way in 0..<4 {
            device()
            link(a, 5, "Hero")
            read(a, "Hero", "30", 1)
            read(b, "Hero", "4", 9)
            switch way {
            case 0: link(c, 6, "Hero"); read(c, "Hero", "7", 5); XCTAssertEqual(row(), ["b:4", "c:7", "a:30"])
            case 1: link(c, 6, "Hero"); XCTAssertEqual(row(), ["b:4", "a:30"], "only matched, followed or saved")
            case 2: try signIn([listed(6, "Hero", 0, .planning)]); XCTAssertEqual(row(), ["b:4", "a:30"], "only on a list")
            default: try signIn([listed(6, "Champion", 0, .planning, also: ["Hero"])]); XCTAssertEqual(row(), ["b:4"], "its other names don't count")
            }
            AniListStore.shared.signOut()
        }
    }

    func testTwoTitlesOfOneSourceStayTwo() {
        link(a, 5, "Hero")
        read(a, "Hero", "30", 1)
        read("custom-suwayomi-a~8", "Hero", "4", 9)
        read(b, "Hero", "6", 12)
        XCTAssertEqual(row().count, 3)
        // Known only from its match.
        device()
        link(a, 5, "Hero")
        link(b, 5, "Hero")
        read(a, "Hero", "30", 1)
        read("custom-suwayomi-b~1", "Hero", "4", 9)
        XCTAssertEqual(row().count, 2)
        device()
        read(a, "Hero", "30", 1)
        read("custom-suwayomi-a~8", "Hero", "4", 9)
        read(b, "Hero", "6", 12)
        XCTAssertEqual(row(), ["b:6", "a:4", "a:30"], "none of them matched")
    }

    func testCopiesNobodyHasMatchedStayApartInDoubt() throws {
        func both(_ done: Bool = false) { device(); read(a, "Hero", "30", 1); read(b, "Hero", "4", 9, done: done) }
        both()
        XCTAssertEqual(row().count, 1)
        try signIn([listed(6, "Hero", 0, .planning)])
        XCTAssertEqual(row(), ["b:4"], "one AniList title of that name")
        tracking.choose(nil, for: b)
        XCTAssertEqual(row().count, 2, "and one of them isn't it")
        try signIn([listed(6, "Hero", 0, .planning), listed(7, "HERO", 0, .planning)])
        XCTAssertEqual(row().count, 2, "two of that name")
        both(true)
        XCTAssertEqual(row().count, 1)
        read(b, "Hero", "40", 9, done: true)
        try signIn([listed(6, "Hero", 0, .planning, media: "FINISHED", total: 40)])
        XCTAssertEqual(row().count, 2, "its last chapter")
        try signIn([listed(6, "Hero", 0, .completed)])
        XCTAssertEqual(row().count, 2)
        AniListStore.shared.signOut()
        both()
        for holds in [MangaHolds.both, .comics] {
            Comics.shared.set(holds, for: "custom-suwayomi-b")
            XCTAssertEqual(row().count, 2)
        }
        // Three, one of them a comic: the other two are still one.
        read(c, "Hero", "5", 12)
        XCTAssertEqual(row(), ["c:5", "b:4"])
    }

    /// A followed copy's own name counts as one of its AniList title.
    func testAFollowedTitleOfThatNameKeepsThemApart() {
        link(a, 5, "Hero")
        read(a, "Hero", "30", 1)
        read(b, "Hero", "4", 9)
        link(c, 6, "Boku no Hero")
        XCTAssertEqual(row().count, 1)
        store.adopt(progress: store.progress, favorites: [MangaFavEntry(id: c, title: "Hero", addedAt: start)], read: [])
        XCTAssertEqual(row().count, 2)
    }

    func testAnyOrderGivesTheSameRow() {
        link(a, 5, "Demon Blade")
        link("custom-suwayomi-a~1", 6, "Hero")
        for (n, (id, title, chapter)) in [(a, "Kimetsu", "151"), (b, "Demon Blade", "158"), (c, "Kimetsu", "150"), ("custom-suwayomi-a~1", "Hero", "3"), ("custom-suwayomi-b~1", "Hero", "4"),
                                          ("custom-suwayomi-b~2", "Alone", "1"), ("custom-suwayomi-c~2", "alone", "2"), ("custom-suwayomi-c~3", "Hero!", "9")].enumerated() {
            read(id, title, chapter, Double(n), done: id == b)
        }
        let all = store.progress
        func now() -> [String] {
            store.adopt(progress: all.shuffled(), favorites: [], read: [])
            return ReadingItem.current().map { item in ([item.place].compactMap { $0 } + item.others).map(\.id).joined(separator: " ") }
        }
        let want = now()
        XCTAssertEqual(want.count, 4)
        for _ in 0..<100 { XCTAssertEqual(now(), want) }
    }

    func testComicsAndWhatMayBeOneStayApart() {
        link(a, 5, "Hero")
        read(a, "Hero", "30", 1)
        read(b, "Hero", "4", 9)
        XCTAssertEqual(row().count, 1)
        for holds in [MangaHolds.both, .comics] {
            Comics.shared.set(holds, for: "custom-suwayomi-b")
            XCTAssertEqual(row().count, 2)
        }
        Comics.shared.set(.manga, for: "custom-suwayomi-b")
        // Its source is gone.
        read("123456~9", "Hero", "5", 12)
        XCTAssertEqual(row(), ["123456:5", "b:4"])
        // A source that is gone too, but its name tells that it had manga.
        read(MangaExtensionStore.prefix + "somewhere~9", "Hero", "6", 15)
        XCTAssertEqual(row(), [MangaExtensionStore.prefix + "somewhere:6", "123456:5"])
        device()
        link(a, 5, "Hero")
        read(a, "Hero", "30", 1)
        read(FreeComicsSource.serverId + "~hero", "Hero", "4", 9)
        XCTAssertEqual(row().count, 2)
    }

    func testOneThatIsSaidNotToBeOnAniListStaysApart() {
        link(a, 5, "Hero")
        read(a, "Hero", "30", 1)
        read(b, "Hero", "4", 9)
        tracking.choose(nil, for: b)
        XCTAssertEqual(row().count, 2)
    }

    /// Only what this phone knows is finished: the other apps never tell it of their own mark.
    func testWhatIsFinishedStaysApart() throws {
        func finished(_ one: String, _ oneDone: Bool, _ other: String, _ otherDone: Bool, _ entries: [AniListEntry] = []) throws -> Int {
            AniListStore.shared.signOut()
            device()
            link(a, 5, "Oni")
            read(a, "Oni", one, 1, done: oneDone)
            read(b, "Oni", other, 9, done: otherDone)
            if !entries.isEmpty { try signIn(entries) }
            return row().count
        }
        // Read to its end in one source, and again from the start in the other.
        for media in ["FINISHED", "CANCELLED"] { XCTAssertEqual(try finished("158", true, "3", false, [listed(5, "Oni", 1, media: media, total: 158)]), 2) }
        XCTAssertEqual(try finished("3", false, "158", true, [listed(5, "Oni", 1, media: "FINISHED", total: 158)]), 2)
        XCTAssertEqual(try finished("151", false, "158", false, [listed(5, "Oni", 1, .completed)]), 2)
        // A chapter read to its end says nothing: caught up with one that comes weekly.
        XCTAssertEqual(try finished("158", true, "3", false), 1)
        XCTAssertEqual(try finished("158", true, "158", true), 1)
        XCTAssertEqual(try finished("151", true, "158", false), 1)
        XCTAssertEqual(try finished("151", false, "158", true, [listed(5, "Oni", 1)]), 1)
        XCTAssertEqual(try finished("151", false, "158", true, [listed(5, "Oni", 1, media: "FINISHED", total: 200)]), 1)
        XCTAssertEqual(try finished("151", false, "158", true), 1)
    }

    // MARK: The X

    /// A computer that has marked a copy finished doesn't say so, and would lose the mark with the place. So the X tells of the copy
    /// shown and of no other: finished at 200 and read again from the start, or at 50 where the other source counts on to 60.
    func testTheXTellsOnlyOfTheCopyShown() {
        let m = "mangadex~one", s = shared + "two"
        for (one, done, other) in [("200", true, "3"), ("151", false, "3"), ("50", true, "60")] {
            for matched in [nil, m, s] {
                func set() -> [LibraryTitle.List: CloudFile] {
                    device()
                    if let matched { link(matched, 5, "Oni") }
                    read(m, "Oni", one, 1, done: done)
                    read(s, "Oni", other, 9)
                    var files: [LibraryTitle.List: CloudFile] = [.follow: CloudFile(), .reading: CloudFile()]
                    sync(&files)
                    return files
                }
                func state(_ files: [LibraryTitle.List: CloudFile]) -> [String: String] {
                    files[.reading]!.items.mapValues { $0["v"]?.isNull == true ? "off" : String(decoding: $0.data, as: UTF8.self) }
                }
                var files = set()
                let before = state(files)
                XCTAssertEqual(row(), ["s:" + other], "\(one) \(matched ?? "")")
                takeOff()
                let names = MangaShelf.shared.removals.times.keys.sorted()
                sync(&files)
                let after = state(files)
                XCTAssertEqual(row(), [])
                XCTAssertEqual(kept, ["mangadex:" + one])
                XCTAssertEqual(before.filter { $0.value != after[$0.key] }.keys.compactMap { after[$0] }, ["off"], "the other one is as it was")
                // As 1.6.1 with the card of that copy.
                files = set()
                store.removeProgress(s)
                XCTAssertEqual(names, MangaShelf.shared.removals.times.keys.sorted())
                sync(&files)
                XCTAssertEqual(state(files).filter { $0.value == "off" }.keys.sorted(), after.filter { $0.value == "off" }.keys.sorted())
            }
        }
    }

    func testAHiddenCopyComesBackWhenItIsReadAgain() {
        var files: [LibraryTitle.List: CloudFile] = [.follow: CloudFile(), .reading: CloudFile()]
        let here = made[0], m = "mangadex~one", s = shared + "two", later = (MangaShelf.now - start) / 60_000 + 5
        link(m, 5, "Oni")
        read(m, "Oni", "151", 1, done: true)
        read(s, "Oni", "158", 9, done: true)
        sync(&files)
        XCTAssertEqual(row(), ["s:158"])
        takeOff()
        sync(&files)
        XCTAssertEqual(row(), [], "nor after a restart")
        let there = device()
        sync(&files)
        XCTAssertEqual(row(), ["mangadex:151"], "only hidden on the one phone")
        // Read elsewhere, but before it was taken off here.
        read(m, "Oni", "152", 30)
        sync(&files)
        use(here)
        sync(&files)
        XCTAssertEqual(kept, ["mangadex:152"])
        XCTAssertEqual(row(), [])
        use(there)
        read(m, "Oni", "153", later)
        sync(&files)
        use(here)
        sync(&files)
        XCTAssertEqual(row(), ["mangadex:153"])
        // The other one too: one card again.
        read(s, "Oni", "159", later + 1)
        XCTAssertEqual(row(), ["s:159"])
        XCTAssertEqual(ReadingItem.current().first?.others.count, 1)
    }

    /// The name only counts where nobody has matched any copy: a matched one may be missing from the list, and another manga of
    /// that name be on it.
    func testTheXLeavesAniListsCardOfAnotherManga() throws {
        func shows(_ entry: Int) -> Bool { AniListLibrary.shared.continueReading.contains { $0.id == entry } }
        // Both matched, one after it was read.
        read(a, "Hero", "30", 1)
        read(b, "Hero", "31", 9)
        link(a, 5, "Hero")
        link(b, 5, "Hero")
        try signIn([listed(6, "Hero", 3)])
        XCTAssertEqual(ReadingItem.current().first { $0.place != nil }?.others.count, 1)
        takeOff(try XCTUnwrap(ReadingItem.current().firstIndex { $0.place != nil }))
        XCTAssertTrue(shows(6))
        // One that its source calls by the other manga's name, shown or hidden.
        for last in [a, b] {
            AniListStore.shared.signOut()
            device()
            link(a, 5, "Demon Blade")
            read(a, "Kimetsu", "30", last == a ? 20 : 1)
            read(b, "Demon Blade", "31", 9)
            try signIn([listed(6, "Kimetsu", 3), listed(7, "Alone", 1)])
            let n = try XCTUnwrap(ReadingItem.current().firstIndex { $0.place?.id == last })
            takeOff(n)
            XCTAssertTrue(shows(6), last)
        }
        // Nobody has matched any.
        AniListStore.shared.signOut()
        device()
        read(a, "Hero", "30", 1)
        read(b, "Hero", "31", 9)
        try signIn([listed(6, "Hero", 3)])
        takeOff()
        XCTAssertFalse(shows(6))
        XCTAssertEqual(row(), [])
    }

    /// A hidden copy still tells which manga it is, but not where to read on.
    func testAHiddenCopyBesideAniList() throws {
        let later = (MangaShelf.now - start) / 60_000 + 5
        link(a, 5, "Oni")
        read(a, "Oni", "170", 1)
        read(b, "Oni", "158", 9)
        try signIn([listed(5, "Champion", 150)])
        XCTAssertEqual(row(), ["b:158"])
        takeOff()
        XCTAssertEqual(row(), [], "AniList's card is only known by the other copy")
        read(b, "Oni", "160", later)
        XCTAssertEqual(row(), ["b:160"])
        try signIn([listed(5, "Champion", 159)])
        XCTAssertEqual(row(), ["b:160"], "still one manga")
        try signIn([listed(5, "Champion", 165)])
        XCTAssertEqual(row(), ["AniList:165"], "the 170 of the hidden one doesn't count")
        read(b, "Oni", "166", later + 1)
        XCTAssertEqual(row(), ["b:166"])
        takeOff()
        XCTAssertEqual(row(), [])
        XCTAssertEqual(kept, ["a:170"])
    }

    /// Read here it is on the row whatever the clock says.
    func testReadingItHereBringsItBack() {
        read(a, "Oni", "151", 1)
        ProfileSpace.current.defaults.set([a: MangaShelf.now + 9e7], forKey: hiddenKey)
        reopen()
        XCTAssertEqual(row(), [])
        store.record(manga: MangaSummary(id: a, title: "Oni", cover: nil, serverId: "custom-suwayomi-a"), chapter: MangaChapter(id: a + "~152", chapter: "152", pages: 9, language: "en"), page: 1, totalPages: 9, completed: false)
        XCTAssertEqual(row(), ["a:152"])
        reopen()
        XCTAssertEqual(row(), ["a:152"])
    }

    private let hiddenKey = "manga.offRow"
    private var hidden: [String] { (ProfileSpace.current.defaults.dictionary(forKey: hiddenKey) ?? [:]).keys.sorted() }

    func testWhatIsHiddenIsOfOneProfile() {
        func fill() { read(a, "Oni", "151", 1); read(b, "Oni", "158", 9) }
        let one = made[0]
        fill()
        let two = device()
        fill()
        let child = device(kid: KidSettings())
        fill()
        XCTAssertEqual(row(), ["b:158"])
        use(one)
        takeOff()
        XCTAssertEqual(row(), [])
        XCTAssertEqual(hidden, [a])
        for other in [two, child] {
            use(other)
            XCTAssertEqual(row().first, "b:158")
            XCTAssertEqual(hidden, [])
        }
        takeOff()
        XCTAssertEqual(kept, ["a:151"])
        use(two)
        XCTAssertEqual(row(), ["b:158"])
        use(one)
        XCTAssertEqual(row(), [])
    }

    func testAListThatCannotBeReadHidesNothing() {
        for wrong in ["x", [a: "x"], Data([1])] as [Any] {
            device()
            read(a, "Oni", "151", 1)
            read(b, "Oni", "158", 9)
            takeOff()
            XCTAssertEqual(row(), [])
            ProfileSpace.current.defaults.set(wrong, forKey: hiddenKey)
            reopen()
            XCTAssertEqual(row(), ["a:151"])
        }
    }

    func testTheListOfWhatIsHiddenStaysSmall() {
        read(a, "Oni", "151", 1)
        read(b, "Oni", "158", 9)
        takeOff()
        XCTAssertEqual(hidden, [a])
        read(a, "Oni", "152", (MangaShelf.now - start) / 60_000 + 5)
        read(b, "Hero", "1", 1)
        read(c, "Hero", "2", 9)
        takeOff(1)
        XCTAssertEqual(row(), ["a:152"])
        XCTAssertEqual(hidden, [b], "the one read again is off it")
    }

    // MARK: Beside AniList

    func testAniListOnlyStandsInWhenItIsFurtherThanEveryCopy() throws {
        for (progress, expected) in [(100, "a:152"), (152, "a:152"), (153, "b:158"), (158, "b:158"), (160, "AniList:160")] {
            AniListStore.shared.signOut()
            device()
            link(a, 5, "Oni")
            read(b, "Oni", "158", 1)
            read(a, "Oni", "152", 9)
            try signIn([listed(5, "Oni", progress)])
            XCTAssertEqual(row(), [expected], "AniList at \(progress)")
            XCTAssertEqual(kept, ["a:152", "b:158"])
        }
    }

    /// Its other names say that a copy nobody has matched is the same title, as before, but never of a comic.
    func testAniListsCardAndACopyNobodyHasMatched() throws {
        read(a, "Boku no Hero", "3", 1)
        read(b, "Boku no Hero", "4", 9)
        try signIn([listed(5, "My Hero", 9, also: ["Boku no Hero"])])
        XCTAssertEqual(row(), ["AniList:9"])
        try signIn([listed(5, "My Hero", 3, also: ["Boku no Hero"])])
        XCTAssertEqual(row(), ["b:4"])
        device()
        read(FreeComicsSource.serverId + "~hero", "My Hero", "4", 9)
        try signIn([listed(5, "My Hero", 9)])
        XCTAssertEqual(row().count, 2)
    }

    func testTakingItOffTakesEveryCopyAndAniListsCard() throws {
        link(a, 5, "Oni")
        read(a, "Oni", "151", 1)
        read(b, "Oni", "158", 9)
        store.setRead(a, a + "~150", true)
        store.setRead(b, b + "~157", true)
        try signIn([listed(5, "Oni", 100)])
        XCTAssertEqual(row(), ["b:158"])
        takeOff()
        reopen()
        XCTAssertEqual(row(), [], "neither the other copy nor AniList's card comes up")
        XCTAssertEqual(kept, ["a:151"])
        XCTAssertEqual(store.readChapters, [a: [a + "~150"], b: [b + "~157"]], "read chapters stay ticked")
    }

    // MARK: Two devices

    private func sync(_ files: inout [LibraryTitle.List: CloudFile]) {
        CloudLibrary.merge(MangaShelf.shared, &files, now: MangaShelf.now)
        reopen()
    }
    private func use(_ id: String) {
        store.flush()
        ProfileStore.shared.switchTo(id)
        reopen()
    }

    /// Both places reach the other device, one card there too, and the copy shown is taken off there with this one.
    func testTwoDevices() {
        var files: [LibraryTitle.List: CloudFile] = [.follow: CloudFile(), .reading: CloudFile()]
        let here = made[0], m = "mangadex~one", s = shared + "two"
        link(m, 5, "Oni")
        read(m, "Oni", "151", 1)
        read(s, "Oni", "158", 9)
        XCTAssertEqual(row(), ["s:158"])
        sync(&files)
        let there = device()
        sync(&files)
        XCTAssertEqual(row(), ["s:158"])
        XCTAssertEqual(kept, ["mangadex:151", "s:158"])
        read(m, "Oni", "152", 20)
        sync(&files)
        use(here)
        sync(&files)
        XCTAssertEqual(row(), ["mangadex:152"])
        XCTAssertEqual(kept, ["mangadex:152", "s:158"])
        takeOff()
        sync(&files)
        XCTAssertEqual(row(), [])
        use(there)
        sync(&files)
        XCTAssertEqual(row(), ["s:158"])
        XCTAssertEqual(kept, ["s:158"])
    }

    /// Two hundred made-up days. What is saved and sent is printed, to be laid beside what 1.6.1 sends: the row is only looked at,
    /// and a card of one copy is taken off as before.
    func testLookingAtTheRowChangesNothingSaved() {
        var seed: UInt64 = 7
        func roll(_ n: Int) -> Int { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Int(seed >> 33) % n }
        let ids = ["mangadex~1", shared + "1", a, "mangadex~2", shared + "2", b, shared + "3", "mangadex~9", shared + "9"], names = ["Oni", "ONI", "Hero", "Hero!", "Oni"]
        var sum: UInt64 = 0xcbf29ce484222325, files: [LibraryTitle.List: CloudFile] = [.follow: CloudFile(), .reading: CloudFile()], off = 0, sent = 0
        func note(_ text: String) { for byte in text.utf8 { sum = (sum ^ UInt64(byte)) &* 0x100000001b3 } }
        for day in 0..<200 {
            // A new pair of lists every ten days: what is taken off is taken off now, and all of this was read yesterday.
            if day % 10 == 0 {
                device()
                files = [.follow: CloudFile(), .reading: CloudFile()]
            }
            for step in 0..<6 {
                let id = ids[roll(ids.count)]
                switch roll(5) {
                case 0: id.hasSuffix("9") && id != b ? link(id, id == "mangadex~9" ? 90 : 91, "Alone " + id) : link(id, 5 + roll(2), names[roll(names.count)])
                case 1 where day % 10 > 5:
                    // Alone on its card in every version.
                    let alone = roll(2) == 0 ? "mangadex~9" : shared + "9"
                    guard let n = ReadingItem.current().firstIndex(where: { $0.place?.id == alone }) else { break }
                    takeOff(n)
                    off += 1
                default: read(id, id.hasSuffix("9") && id != b ? "Alone " + id : names[roll(names.count)], "\(1 + roll(200))", Double(day * 10 + step), done: roll(3) == 0)
                }
                _ = ReadingItem.current()
                _ = ReadingItem.current(.manga)
            }
            for title in MangaShelf.shared.told(.reading) { sent += 1; note(title.value(.reading).description(at: title.at)) }
            CloudLibrary.merge(MangaShelf.shared, &files, now: start + 86_400_000)
            note(kept.joined() + store.readChapters.keys.sorted().joined())
            for (key, value) in files[.reading]!.items.sorted(by: { $0.key < $1.key }) {
                note(key + (value["v"]?.isNull == true ? " off" : String(decoding: value.data, as: UTF8.self)))
            }
        }
        print("R992 SENT \(sum) for \(sent) titles, \(off) taken off")
        XCTAssertGreaterThan(off, 5)
        XCTAssertGreaterThan(sent, 300)
    }

    func testAThousandTitlesAreQuick() {
        for n in 0..<400 { link("mangadex~\(n)", 1000 + n, "Title \(n)") }
        let new = (0..<3000).map { n in
            MangaProgressEntry(id: n < 400 ? "mangadex~\(n)" : "custom-suwayomi-\(n % 2 == 0 ? "b" : "c")~\(n)", title: "Title \(n < 800 ? n % 400 : n)", chapterId: "x", chapterNumber: "\(n)",
                               chapterLabel: "", page: 1, totalPages: 9, updatedAt: start + Double(n), completed: false)
        }
        store.adopt(progress: new, favorites: [], read: [])
        XCTAssertEqual(ReadingItem.current().count, 2600)
        let clock = ContinuousClock(), took = clock.measure { for _ in 0..<20 { _ = ReadingItem.current() } }
        print("R992 TIME \(took / 20)")
        XCTAssertLessThan(took / 20, .milliseconds(60))
    }
}

private extension LinkValue {
    func description(at: Double) -> String { String(decoding: data, as: UTF8.self) + "\(at)" }
}

// MARK: As 1.6.1 has it, this part is another one

private extension ReadingItem {
    var place: MangaProgressEntry? { if case .local(let e, _) = self { e } else { nil } }
    var others: [MangaProgressEntry] { if case .local(_, let also) = self { also } else { [] } }
    @MainActor func takeOffRow() { if case .local(let e, let also) = self { ReadingItem.takeOff(e, also: also) } }
}
