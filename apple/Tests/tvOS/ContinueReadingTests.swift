import XCTest
@testable import Harbor

/// BUG 992: one manga read from two sources is one card in Continue reading, also when only one of the copies is known on AniList.
/// Over the real stores of a made-up profile, looking only at what the row shows, what is saved and what other devices are told.
@MainActor
final class ContinueReadingTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var library: MangaLibraryStore { .shared }
    private var home = "", made: [String] = []
    private let start = Date(timeIntervalSince1970: 1_790_000_000), oni = "Made Up Oni"

    override func setUp() async throws { home = settings.activeProfileID; try await fresh() }
    override func tearDown() async throws {
        settings.switchProfile(to: home)
        for one in made { settings.deleteProfile(id: one) }
        try await Task.sleep(for: .milliseconds(100))
    }
    /// A profile with nothing in it.
    private func fresh() async throws {
        let one = settings.addProfile(name: "Made-up \(made.count)").id
        made.append(one)
        settings.switchProfile(to: one)
        for _ in 0..<100 where !library.history.isEmpty || !MangaTracking.shared.links.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(60))
        XCTAssertTrue(library.history.isEmpty && MangaTracking.shared.links.isEmpty)
    }
    /// "one::7" is title 7 of an extension by that name, "al::5" the title from the catalogue without a source.
    private func id(_ short: String) -> String {
        let parts = short.components(separatedBy: "::")
        return parts[0] == "al" ? MangaTracking.unsourced + parts[1] : MangaID.qualify("sx:" + parts[0], MangaID.manga(source: "sx:" + parts[0], manga: parts[1]))
    }
    private func place(_ short: String, _ title: String, _ chapter: String?, _ seconds: Double, done: Bool = false) -> MangaProgressEntry {
        let id = id(short), sourced = MangaID.route(id) != nil
        return MangaProgressEntry(id: id, title: title, cover: nil, chapterID: sourced && chapter != nil ? id + "~" + (chapter ?? "") : "", chapterNumber: chapter, chapterLabel: chapter.map { "Chapter \($0)" } ?? "",
                                  page: 2, totalPages: 20, updatedAt: start.addingTimeInterval(seconds), completed: done)
    }
    private func link(_ short: String, _ al: Int, _ title: String) { MangaTracking.shared.adopt(al, malID: nil, title: title, for: id(short)) }
    private func save(_ places: MangaProgressEntry...) { library.adopt(history: places, follows: library.follows, read: []) }
    private var row: [String] {
        ReadingItem.current().map { item in
            guard let place = library.history.first(where: { "l:" + $0.id == item.id }) else { return item.id }
            let local = MangaID.route(place.id)?.local.replacingOccurrences(of: "sx:", with: "").replacingOccurrences(of: "~", with: "::")
            return "\(local ?? place.id.replacingOccurrences(of: "anilist-", with: "al::")) \(place.chapterNumber ?? "")"
        }
    }

    // MARK: The fault

    /// The user's case: 151 in one source, 158 in another, and a manga in between.
    func testTheSameMangaFromTwoSourcesIsOneCard() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "151", 0), place("s::x", "Between", "34", 100), place("two::9", oni, "158", 200))
        XCTAssertEqual(row, ["two::9 158", "s::x 34"])
        // The other way round, the known copy read last.
        save(place("one::7", oni, "152", 300), place("s::x", "Between", "34", 100), place("two::9", oni, "158", 200))
        XCTAssertEqual(row, ["one::7 152", "s::x 34"])
    }
    func testTheTitleWithoutASourceJoinsTheOneFromASource() {
        save(place("al::5", oni, "151", 0), place("two::9", oni, "158", 200))
        XCTAssertEqual(row, ["two::9 158"])
    }
    /// Neither is known on AniList.
    func testTwoCopiesNobodyMatchedAreOneCard() {
        save(place("one::7", oni, "151", 0), place("two::9", oni, "158", 200))
        XCTAssertEqual(row, ["two::9 158"])
    }
    func testCaseSpacesAndWidthDoNotCount() {
        link("one::7", 5, "Working!!")
        save(place("one::7", "Working!!", "30", 0), place("two::9", "ＷＯＲＫＩＮＧ ！！", "4", 200))
        XCTAssertEqual(row, ["two::9 4"])
    }
    /// One AniList title whose copies go by two names: a copy of each is on its card.
    func testCopiesUnderBothNamesOfATitleAreOnItsCard() {
        link("one::7", 5, "Alpha One"); link("three::7", 5, "Alfa Ichi")
        let places = [place("one::7", "Alpha One", "1", 0), place("three::7", "Alfa Ichi", "2", 10), place("two::7", "Alpha One", "3", 20), place("four::7", "Alfa Ichi", "4", 30)]
        save(places[0], places[1], places[2], places[3])
        XCTAssertEqual(row, ["four::7 4"])
        for _ in 0..<50 { XCTAssertEqual(ReadingCard.cards(places.shuffled(), ReadingNames.current([])).map(\.heads.count), [3]) }
        // Two of one source, whatever their names: nobody can say which it is.
        save(places[0], places[1], places[2], place("two::8", "Alfa Ichi", "4", 30))
        XCTAssertEqual(row, ["two::8 4", "two::7 3", "three::7 2"])
    }
    func testACopyWithoutAChapterDoesNotHideTheOneThatHasIt() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "151", 0), place("two::9", oni, nil, 200))
        XCTAssertEqual(row, ["one::7 151"])
    }

    // MARK: What stays two cards

    func testNamesThatDifferInASignAreTwoManga() async throws {
        for (known, other) in [("किताब", "कुतुब"), ("ที่รัก", "ทู่รัก"), ("Working!!", "Working!!!"), ("×××HOLiC", "Holic"), ("Hero", "Hero²"), ("+", "!?")] {
            try await fresh()
            link("one::7", 5, known)
            save(place("one::7", known, "30", 0), place("two::9", other, "4", 200))
            XCTAssertEqual(row, ["two::9 4", "one::7 30"], known)
        }
    }
    func testNothingJoinsByAnotherNameOrThroughAThird() {
        link("one::7", 5, "Boku no Hero"); link("three::7", 5, "Boku no Hero")
        save(place("one::7", "Boku no Hero", "300", 0), place("two::9", "Hero", "4", 200), place("four::1", "Champion", "9", 100))
        XCTAssertEqual(row, ["two::9 4", "four::1 9", "one::7 300"])
    }
    func testTwoAniListTitlesOfOneNameKeepTheThirdApart() {
        link("one::1", 1, "Orangeade"); link("one::2", 2, "Orangeade")
        save(place("one::1", "Orangeade", "3", 0), place("one::2", "Orangeade", "9", 100), place("two::3", "Orangeade", "5", 200))
        XCTAssertEqual(row, ["two::3 5", "one::2 9", "one::1 3"])
    }
    func testAFollowedTitleOfTheSameNameKeepsThemApart() {
        link("one::7", 5, "Hero")
        let places = [place("one::7", "Hero", "300", 0), place("two::9", "Hero", "4", 200)]
        library.adopt(history: places, follows: [MangaSummary(id: id("two::9"), title: "Hero")], read: [])
        XCTAssertEqual(row, ["two::9 4"], "one of the two is followed")
        library.adopt(history: places, follows: [MangaSummary(id: id("al::8"), title: "HERO")], read: [])
        XCTAssertEqual(row, ["two::9 4", "one::7 300"])
    }
    func testOneSourceWithTwoTitlesHasTwoManga() async throws {
        link("one::1", 1, "Orangeade")
        save(place("one::1", "Orangeade", "3", 0), place("one::2", "Orangeade", "9", 100))
        XCTAssertEqual(row, ["one::2 9", "one::1 3"])
        // Only the match still tells of the first, whose place is on the catalogue's page.
        save(place("al::1", "Orangeade", "4", 200), place("one::2", "Orangeade", "9", 100))
        XCTAssertEqual(row, ["al::1 4", "one::2 9"])
        try await fresh()
        save(place("al::1", "Orangeade", "4", 200), place("one::2", "Orangeade", "9", 100), place("one::3", "Orangeade", "2", 0))
        XCTAssertEqual(row, ["al::1 4", "one::2 9", "one::3 2"])
    }
    func testAComicOrAnUnknownSourceStaysApart() {
        let comic = MangaID.qualify(FreeComicsProvider.sourceID, FreeComicsProvider.sourceID + "~hero"), gone = MangaID.qualify("9876543210", "3~hero")
        func other(_ id: String, _ seconds: Double) -> MangaProgressEntry { var one = place("two::9", "Hero", "9", seconds); one.id = id; return one }
        save(place("al::5", "Hero", "4", 200), other(comic, 100), other(gone, 0))
        XCTAssertEqual(ReadingItem.current().map(\.id), ["l:anilist-5", "l:" + comic, "l:" + gone])
    }

    // MARK: Nothing else changes

    /// Every setting of the profile and the answer a phone and the account get.
    private func all() -> [String] {
        var files: [LibraryTitle.List: CloudFile] = [.follow: CloudFile(), .reading: CloudFile()]
        CloudLibrary.merge(MangaShelf.shared, &files, now: 1_790_100_000_000)
        return [String(decoding: RemoteManga.sync(.object([:])).data, as: UTF8.self), files[.reading]!.text, files[.follow]!.text,
                "\(settings[.mangaProgress])", "\(settings[.mangaFollows])", "\(settings[.mangaCarried])", "\(settings[.mangaRemovals])"]
    }
    func testLookingAtTheRowSavesAndTellsNothing() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "151", 0), place("two::9", oni, "158", 200), place("s::x", "Between", "34", 100))
        let before = all()
        _ = ReadingItem.current(); _ = ReadingItem.current(.manga)
        XCTAssertEqual(all(), before)
        for text in before { print("992told| " + text) }
    }
    /// Read here after the other one: what is told is as in 1060108.
    func testReadingOnTellsWhatItDid() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "151", 0), place("two::9", oni, "158", 200))
        let chapter = MangaChapter(id: id("two::9") + "~159", number: "159", pages: 20, language: "en")
        library.record(manga: library.history[0].summary, chapter: chapter, page: 19, totalPages: 20, tells: false)
        XCTAssertEqual(library.history.map(\.chapterNumber), ["159", "151"], "the other place stays")
        XCTAssertEqual(MangaShelf.shared.told(.reading).map { "\($0.names) \($0.reading?.number ?? "")" }, ["[\"sx:two~9\"] 159", "[\"sx:one~7\", \"a:5\"] 151"])
        XCTAssertNil(settings[.mangaCarried]["a:5"])
    }
    func testTheXOfALinkedTitleTakesItsCopiesAlong() {
        link("one::7", 5, oni)
        save(place("al::5", oni, "158", 0), place("one::7", oni, "3", 100), place("s::x", "Between", "34", 50))
        library.removeFromHistory(id("one::7"))
        XCTAssertEqual(library.history.map(\.title), ["Between"])
        XCTAssertEqual(MangaShelf.shared.removals.times.keys.sorted(), ["r|a:5", "r|sx:one~7"])
    }

    // MARK: Beside AniList

    private func al(_ id: Int, _ title: String, _ progress: Int, _ status: AniListStatus = .current, total: Int? = nil, others: [String] = [], is state: String? = nil) -> AniListEntry {
        AniListEntry(id: id, kind: .manga, status: status, progress: progress, updatedAt: start.addingTimeInterval(500), title: title, altTitles: others, mediaStatus: state, total: total)
    }
    private func cards(_ lists: [AniListEntry]) -> [ReadingCard] { ReadingCard.cards(library.history, ReadingNames.current(lists)) }
    private func row(_ lists: [AniListEntry]) -> [String] {
        ReadingItem.merge(cards(lists), lists.filter { $0.status == .current }, isComic: Comics.knower()).map {
            if case .local(let card) = $0 { return "\(card.entry.chapterNumber ?? "") of \(card.heads.count)" }
            return $0.id
        }
    }
    func testAniListsCardComesOnlyWhenItIsFurtherThanEveryCopy() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "151", 300), place("two::9", oni, "158", 200))
        XCTAssertEqual(row([]), ["151 of 2"], "the place read last")
        XCTAssertEqual(row([al(5, oni, 151)]), ["151 of 2"])
        XCTAssertEqual(row([al(5, oni, 153)]), ["158 of 2"], "the other copy is further than AniList")
        XCTAssertEqual(row([al(5, oni, 158)]), ["158 of 2"])
        XCTAssertEqual(row([al(5, oni, 160)]), ["a:5"])
    }
    /// AniList's other names say that a card without a match is the same title, as before, but never for a comic.
    func testAnotherNameOfAniListsCard() {
        save(place("two::9", "Boku no Hero", "4", 200))
        XCTAssertEqual(row([al(5, "My Hero", 3, others: ["Boku no Hero"])]), ["4 of 1"])
        XCTAssertEqual(row([al(5, "My Hero", 9, others: ["Boku no Hero"])]), ["a:5"])
        var comic = place("two::9", "Hero", "4", 200); comic.id = MangaID.qualify(FreeComicsProvider.sourceID, FreeComicsProvider.sourceID + "~hero")
        save(comic)
        XCTAssertEqual(row([al(5, "Hero", 9)]), ["a:5", "4 of 1"])
    }
    func testAPlannedTitleOfTheSameNameKeepsThemApart() {
        link("one::7", 5, "Hero")
        save(place("one::7", "Hero", "300", 0), place("two::9", "Hero", "4", 200))
        XCTAssertEqual(row([al(8, "HERO", 0, .planning)]), ["4 of 1", "300 of 1"])
    }

    // MARK: Finished

    /// Only what this Apple TV knows: a chapter that was read to its end may have another after it.
    func testAFinishedCopyIsNeverJoined() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "200", 0), place("two::9", oni, "3", 200))
        XCTAssertEqual(row([al(5, oni, 200, .completed)]), ["3 of 1", "200 of 1"], "finished on the list")
        XCTAssertEqual(row([al(5, oni, 200, .repeating)]), ["3 of 2"], "being read again")
        save(place("one::7", oni, "151", 0, done: true), place("two::9", oni, "158", 200, done: true))
        XCTAssertEqual(row([al(5, oni, 158, .paused, total: 158, is: "FINISHED")]), ["158 of 1", "151 of 1"], "the last chapter there is")
        XCTAssertEqual(row([al(5, oni, 158, .paused, total: 200, is: "FINISHED")]), ["158 of 2"])
        // An older place under the match counts too.
        link("three::1", 5, oni)
        save(place("three::1", oni, "158", 0, done: true), place("one::7", oni, "2", 100), place("two::9", oni, "3", 200))
        XCTAssertEqual(row([al(5, oni, 158, .paused, total: 158, is: "FINISHED")]), ["3 of 1", "2 of 1"])
    }
    /// Every evening the newest chapter is read to its end, and nobody has the manga on a list.
    func testCaughtUpWithAWeeklyMangaIsOneCard() {
        for linked in [false, true] {
            if linked { link("one::7", 5, oni) }
            for week in 158..<162 {
                save(place("one::7", oni, "151", 0, done: true), place("two::9", oni, "\(week)", Double(week), done: true))
                XCTAssertEqual(row, ["two::9 \(week)"])
            }
            // Gone back a few chapters in the other source.
            save(place("one::7", oni, "152", 300), place("two::9", oni, "158", 200, done: true))
            XCTAssertEqual(row, ["one::7 152"])
        }
    }

    func testACopyThatIsSaidNotToBeOnAniListStaysApart() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "151", 0), place("two::9", oni, "158", 200))
        var names = ReadingNames.current([])
        names.isNotListed = { $0 == self.id("two::9") }
        XCTAssertEqual(ReadingCard.cards(library.history, names).count, 2)
    }

    // MARK: The X

    /// Whatever the Apple TV can't see of the other copy, a computer's finished mark on it say, stays: only the copy on the card goes.
    /// How the finished copy was saved on the computer: read to its end at 50 or 200, or marked by hand in the middle of 151.
    func testTheXDeletesOnlyTheCopyThatIsShown() async throws {
        for (chapter, done, now) in [("50", true, "60"), ("200", true, "3"), ("151", false, "3")] {
            for linked in ["one::7", "two::9", "neither"] {
                try await fresh()
                if linked != "neither" { link(linked, 5, oni) }
                save(place("one::7", oni, chapter, 0, done: done), place("s::x", "Between", "34", 100), place("two::9", oni, now, 200))
                var files: [LibraryTitle.List: CloudFile] = [.follow: CloudFile(), .reading: CloudFile()]
                CloudLibrary.merge(MangaShelf.shared, &files, now: Date().timeIntervalSince1970 * 1000)
                let read = MangaChapter(id: id("two::9") + "~2", number: "2", pages: 20, language: "en")
                library.setRead(read, of: library.history[0].summary, true, push: false)
                let told = files[.reading]!.text
                let card = cards([])[0]
                XCTAssertEqual(card.heads.count, 2, "\(chapter) \(linked)")
                card.remove([al(5, oni, 153)])
                XCTAssertEqual(row, ["s::x 34"], "no other copy comes up in its stead")
                XCTAssertTrue(library.isRead(read, in: id("two::9")), "what was read stays ticked")
                XCTAssertEqual(library.history.map(\.id), [id("s::x"), id("one::7")], "the other copy stays saved")
                XCTAssertEqual(settings[.aniListHidden], ["5": 153], "AniList's card doesn't come up either")
                let after = all(), keys = MangaShelf.shared.removals.times.keys.sorted()
                CloudLibrary.merge(MangaShelf.shared, &files, now: Date().timeIntervalSince1970 * 1000 + 1000)
                XCTAssertTrue(told.contains(#""id":"sx:one~7""#) && files[.reading]!.text.contains(#""id":"sx:one~7""#), "the account keeps it")
                XCTAssertFalse(files[.reading]!.text.contains(#""id":"sx:two~9""#))
                XCTAssertEqual(row, ["s::x 34"], "nor after a sync")
                // As the X of that one card in 1060108.
                try await fresh()
                if linked != "neither" { link(linked, 5, oni) }
                save(place("one::7", oni, chapter, 0, done: done), place("s::x", "Between", "34", 100), place("two::9", oni, now, 200))
                library.removeFromHistory(id("two::9"))
                XCTAssertEqual(MangaShelf.shared.removals.times.keys.sorted(), keys)
                // The X came at another moment.
                func still(_ texts: [String]) -> [String] { texts.map { $0.replacingOccurrences(of: #"179[5-9]\d{9}(\.\d+)?"#, with: "now", options: .regularExpression) } }
                XCTAssertEqual(still(all()).dropLast(), still(after).dropLast(), "what is saved and told is the same")
            }
        }
    }
    /// The name only counts where nobody has matched any copy: a matched title may be missing from the list, and another manga of that
    /// name be on it.
    func testTheXLeavesAniListsCardOfAnotherManga() async throws {
        func x(_ last: String, _ lists: [AniListEntry]) throws -> [String: Int] {
            let card = try XCTUnwrap(cards([]).first)
            XCTAssertEqual(card.heads.count, 2); XCTAssertEqual(card.entry.id, id(last))
            card.remove(lists)
            return settings[.aniListHidden]
        }
        // One that its source calls by the other manga's name, shown or hidden.
        for last in ["one::7", "two::9"] {
            try await fresh()
            link("one::7", 5, "Demon Blade")
            save(place("one::7", "Kimetsu", "30", last == "one::7" ? 300 : 0), place("two::9", "Demon Blade", "31", 200))
            XCTAssertEqual(try x(last, [al(6, "Kimetsu", 3), al(8, "Alone", 1)]), [:], last)
        }
        // Both go by one name, and the other manga has it among its others.
        for last in ["one::7", "two::9"] {
            try await fresh()
            link("one::7", 5, "Hero")
            save(place("one::7", "Hero", "30", last == "one::7" ? 300 : 0), place("two::9", "Hero", "31", 200))
            XCTAssertEqual(try x(last, [al(6, "Boku no Hero", 3, others: ["Hero"])]), [:], last)
        }
        // The matched one is on the list too, after the other.
        try await fresh()
        link("one::7", 5, "Demon Blade")
        save(place("one::7", "Kimetsu", "30", 300), place("two::9", "Demon Blade", "31", 200))
        XCTAssertEqual(try x("one::7", [al(6, "Kimetsu", 3), al(5, "Demon Blade", 29)]), ["5": 29])
        // Nobody has matched any: by the main name, never by another one.
        let named: [(AniListEntry, [String: Int])] = [(al(6, "HERO", 3), ["6": 3]), (al(6, "Boku no Hero", 3, others: ["Hero"]), [:])]
        for (list, want) in named {
            try await fresh()
            save(place("one::7", "Hero", "30", 0), place("two::9", "Hero", "31", 200))
            XCTAssertEqual(try x("two::9", [al(8, "Alone", 1), list]), want)
        }
        // A card of one copy without a match hides nothing, as in 1060108.
        try await fresh()
        save(place("one::7", "Hero", "30", 0))
        cards([])[0].remove([al(6, "Hero", 3)])
        XCTAssertEqual(settings[.aniListHidden], [:])
    }
    /// The card is back once the other copy is read again, here or elsewhere.
    func testAHiddenCopyIsBackWhenItIsReadAgain() async throws {
        for here in [true, false] {
            try await fresh()
            link("one::7", 5, oni)
            save(place("one::7", oni, "151", 0), place("two::9", oni, "158", 200))
            cards([])[0].remove([])
            XCTAssertEqual(row, [])
            // A place from before the X that comes late is not read again.
            save(place("one::7", oni, "152", 400))
            XCTAssertEqual(row, [])
            if here {
                library.record(manga: library.history[0].summary, chapter: MangaChapter(id: id("one::7") + "~153", number: "153", pages: 20, language: "en"), page: 3, totalPages: 20, tells: false)
            } else {
                var again = place("one::7", oni, "153", 0); again.updatedAt = Date().addingTimeInterval(5); save(again)
            }
            XCTAssertEqual(row, ["one::7 153"])
            // The copy that was taken off is a new one when it is read again.
            var other = place("two::9", oni, "154", 0); other.updatedAt = Date().addingTimeInterval(9)
            save(library.history[0], other)
            XCTAssertEqual(row, ["two::9 154"])
        }
    }
    /// The one taken off is read again: its card says nothing of the hidden one, and its X leaves nothing behind either.
    func testAHiddenCopyDoesNotSpeakForTheCard() {
        link("one::7", 5, oni)
        save(place("one::7", oni, "158", 0), place("two::9", oni, "151", 200))
        cards([])[0].remove([])
        var again = place("two::9", oni, "152", 0); again.updatedAt = Date().addingTimeInterval(5)
        save(place("one::7", oni, "158", 0), again)
        XCTAssertEqual(row([al(5, oni, 155)]), ["a:5"])
        XCTAssertEqual(row([al(5, oni, 150)]), ["152 of 1"])
        cards([])[0].remove([al(5, oni, 150)])
        XCTAssertEqual(row, []); XCTAssertEqual(settings[.aniListHidden], ["5": 150])
        XCTAssertEqual(library.history.map(\.id), [id("one::7")])
    }
    /// Every place under the AniList title of the other copy is hidden with it.
    func testAllPlacesOfAHiddenTitleStayAway() {
        link("one::7", 5, oni); link("three::1", 5, oni)
        save(place("three::1", oni, "140", 0), place("one::7", oni, "151", 100), place("two::9", oni, "158", 200))
        cards([])[0].remove([])
        XCTAssertEqual(row, []); XCTAssertEqual(library.history.count, 2)
        // Copies of one AniList title go together, as in 1060108.
        save(place("three::1", oni, "140", 100), place("one::7", oni, "151", 0))
        cards([]).first?.remove([])
        save(place("three::2", "Other", "1", 0), place("one::2", "Other", "2", 100)); link("three::2", 6, "Other"); link("one::2", 6, "Other")
        cards([])[0].remove([])
        XCTAssertEqual(library.history, [])
    }
    func testWhatIsHiddenIsKeptPerProfileAndNeverLeaves() async throws {
        func fill() { link("one::7", 5, oni); save(place("one::7", oni, "151", 0), place("two::9", oni, "158", 200)) }
        fill(); cards([])[0].remove([])
        let first = settings.activeProfileID, key = "harbor.p.\(first).manga.hiddenCopies"
        XCTAssertNotNil(UserDefaults.standard.object(forKey: key))
        try await fresh(); fill()
        XCTAssertEqual(row, ["two::9 158"], "somebody else's X")
        library.removeFromHistory(id("two::9"))
        XCTAssertEqual(row, ["one::7 151"])
        // As after a restart: everything is read from what was saved.
        settings.switchProfile(to: first)
        for _ in 0..<100 where library.history.count != 1 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(library.history.count, 1); XCTAssertEqual(row, [])
        let code = HarborBackup.newCode()
        var backup = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        try backup.unlock(code)
        XCTAssertNotNil(backup.values["harbor.p.\(first).anilist.links"] ?? backup.values["harbor.p.\(first).manga.progress"] ?? backup.values.first { $0.key.hasPrefix("harbor.p.\(first).") }?.value)
        XCTAssertFalse(backup.values.keys.contains { $0.contains("hiddenCopies") })
        // Nobody can read it: the card is shown.
        settings.switchProfile(to: made.last!)
        UserDefaults.standard.set(Data("nonsense".utf8), forKey: key)
        settings.switchProfile(to: first)
        for _ in 0..<100 where library.history.count != 1 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(row, ["one::7 151"])
    }
    func testTheListOfHiddenCopiesStaysSmall() throws {
        let key = "harbor.p.\(settings.activeProfileID).manga.hiddenCopies"
        func size() -> Int { UserDefaults.standard.object(forKey: key) == nil ? 0 : library.history.filter { place in "\(UserDefaults.standard.object(forKey: key)!)".contains(place.id) || (UserDefaults.standard.data(forKey: key).map { String(decoding: $0, as: UTF8.self).replacingOccurrences(of: "\\/", with: "/").contains(place.id) } ?? false) }.count }
        for n in 0..<3 {
            save(place("one::\(n)", "Manga \(n)", "1", 0), place("two::\(n)", "Manga \(n)", "2", 100))
            cards([])[0].remove([])
            XCTAssertEqual(row, []); XCTAssertEqual(size(), 1)
        }
        let kept = try XCTUnwrap(UserDefaults.standard.data(forKey: key))
        let text = String(decoding: kept, as: UTF8.self)
        XCTAssertTrue(text.contains("one~2")); XCTAssertFalse(text.contains("one~1"), "that copy is gone")
    }
    /// Only the picture is borrowed.
    func testACardWithoutAPictureBorrowsOne() {
        link("one::7", 5, oni)
        var old = place("one::7", oni, "151", 0); old.cover = URL(string: "https://example.invalid/a.jpg")
        save(old, place("two::9", oni, "158", 200))
        let card = cards([])[0]
        XCTAssertEqual(card.cover, old.cover); XCTAssertNil(card.entry.cover); XCTAssertEqual(card.entry.id, id("two::9"))
    }

    // MARK: Many titles

    func testAnyOrderGivesTheSameRow() {
        for (short, title, al) in [("one::7", oni, 5), ("one::1", "Orangeade", 1), ("one::2", "Orangeade", 2)] { link(short, al, title) }
        let places = [place("one::7", oni, "151", 0), place("two::9", oni, "158", 200), place("al::5", oni, "150", 50), place("one::1", "Orangeade", "3", 10), place("one::2", "Orangeade", "9", 20),
                      place("two::3", "Orangeade", "5", 30), place("four::1", "Loose", "1", 40), place("five::1", "loose", "2", 60)]
        let names = ReadingNames.current([])
        let want = ReadingCard.cards(places, names).map { "\($0.entry.id) \($0.heads.count)" }
        XCTAssertEqual(want.count, 5)
        for _ in 0..<200 { XCTAssertEqual(ReadingCard.cards(places.shuffled(), names).map { "\($0.entry.id) \($0.heads.count)" }, want) }
    }
    func testALongLibraryIsQuick() {
        let places = (0..<3000).flatMap { n in ["one", "two"].map { place("\($0)::\(n)", "Made up number \(n)", "\(n % 90 + 1)", Double(n) + ($0 == "one" ? 0 : 0.5)) } }
        var names = ReadingNames()
        let known = Dictionary(uniqueKeysWithValues: (0..<3000).map { (id("one::\($0)"), $0 + 1) })
        names.anilistID = { known[$0] }; names.linked = known.map { ($0.key, $0.value) }
        let from = Date()
        XCTAssertEqual(ReadingCard.cards(places, names).count, 3000)
        let first = Date().timeIntervalSince(from), again = Date()
        _ = ReadingCard.cards(places, names)
        print("992speed| \(first) then \(Date().timeIntervalSince(again))")
        XCTAssertLessThan(first, 1.5)
    }
}
