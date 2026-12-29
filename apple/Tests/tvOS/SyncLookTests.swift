import XCTest
@testable import Harbor

/// What was watched elsewhere against what is noted here: late notes, a lost library, and what the account brings back.
@MainActor
final class SyncLookTests: XCTestCase {
    private var id = ""
    private var library: LibraryStore { .shared }
    private var show: MediaItem { MediaItem(id: id, type: .series, title: "Made-up Show") }
    private func video(_ n: Int) -> String { "\(id):1:\(n)" }
    private var episodes: [Episode] { (1...6).map { Episode(id: video($0), title: "", season: 1, number: $0) } }
    private var refs: [StremioVideoRef] { episodes.map { StremioVideoRef($0) } }
    private let yesterday = Date().addingTimeInterval(-86_400)
    private func ms(_ hours: Double) -> Double { ((yesterday.timeIntervalSince1970 + hours * 3600) * 1000).rounded() }
    private var wasLost = false
    private var session = StremioSession.signedOut
    private let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { ["watch|", "watchlist|"].contains($0.key) })
    private var card: ContinueWatchingEntry? { library.own.continueWatching.first { $0.item.id == id } }

    override func setUp() async throws {
        id = "tt9998\(Int.random(in: 1000...9999))"
        // Signed out, whatever this simulator was used for before: a lost library would wait for the account.
        session = AppSettings.shared[.stremioSession]
        AppSettings.shared[.stremioSession] = .signedOut
        wasLost = library.isLost
        library.isLost = false
    }
    override func tearDown() async throws {
        library.mirror.items[id] = nil; library.mirror.watched[id] = nil; library.mirror.videos[id] = nil
        library.mirror.dismissed[id] = nil; library.mirror.dirty[id] = nil
        for n in 1...6 { library.mirror.resume[video(n)] = nil; library.mirror.unticked?[video(n)] = nil }
        AppSettings.shared[.stremioSession] = session
        library.isLost = wasLost
        library.changed()
    }
    /// As `RemoteSync.lookAtChoices`.
    private func look(_ book: LinkBook) {
        let before = book.items
        LinkSync.look(book, table, now: LinkSync.now)
        LinkSyncTable.dateWatching(book, before: before)
    }
    private func row(_ position: Double, next: Bool = false) -> LinkValue {
        var row: [String: LinkValue] = ["type": .string("series"), "name": .string("Made-up Show"), "poster": .string(""), "position": .number(position), "duration": .number(next ? 0 : 3000)]
        if next { row["next"] = .bool(true) }
        return .object(row)
    }
    private func finishedOffline() -> LinkBook {
        let book = LinkBook(); look(book)
        library.registerEpisodes(for: show, episodes: episodes)
        library.adoptProgress(show, video: video(1), position: 600, duration: 3000, next: false, at: yesterday.addingTimeInterval(-600))
        look(book)
        library.adoptProgress(show, video: video(1), position: 2950, duration: 3000, next: false, at: yesterday)
        library.registerEpisodes(for: show, episodes: episodes)
        look(book)
        XCTAssertEqual(card?.episodeID, video(2)); XCTAssertEqual(card?.isUpNext, true)
        return book
    }

    // BUG 31
    func testA1FinishedOfflineThenANewerPlaceArrives() {
        let book = finishedOffline()
        XCTAssertLessThan(book.items["watch|\(id)|\(video(2))"]?.at ?? .infinity, ms(0.5))
        XCTAssertLessThan(book.items["watch|\(id)|\(video(1))"]?.at ?? .infinity, ms(0.5))
        LinkSync.merge(book, table, ["watch|\(id)|\(video(5))": LinkItem(at: ms(1), v: row(700))], now: LinkSync.now)
        XCTAssertEqual(card?.episodeID, video(5)); XCTAssertEqual(card?.position, 700)
        look(book); let settled = book.items; look(book)
        XCTAssertEqual(book.items, settled, "it settles")
        XCTAssertEqual(book.items["watch|\(id)|\(video(5))"]?.at, ms(1))
        XCTAssertLessThan(book.items["watch|\(id)|\(video(2))"]?.at ?? .infinity, ms(1), "the old next episode stays older, so it loses everywhere")
    }
    func testA2StartedAgainElsewhereAfterFinishingHere() {
        let book = finishedOffline()
        LinkSync.merge(book, table, ["watch|\(id)|\(video(1))": LinkItem(at: ms(1), v: row(400))], now: LinkSync.now)
        XCTAssertEqual(card?.episodeID, video(1)); XCTAssertEqual(card?.position, 400)
        look(book); look(book)
        XCTAssertEqual(book.items["watch|\(id)|\(video(1))"], LinkItem(at: ms(1), v: row(400)))
        XCTAssertEqual(card?.position, 400)
    }
    func testA3StartedAgainHereAfterFinishingEverywhere() {
        let book = finishedOffline()
        library.adoptProgress(show, video: video(1), position: 400, duration: 3000, next: false, at: yesterday.addingTimeInterval(7200))
        look(book)
        LinkSync.merge(book, table, ["watch|\(id)|\(video(1))": LinkItem(at: ms(1), v: .null), "watch|\(id)|\(video(2))": LinkItem(at: ms(1), v: row(0, next: true))], now: LinkSync.now)
        look(book)
        XCTAssertEqual(card?.episodeID, video(1)); XCTAssertEqual(card?.position, 400)
        XCTAssertEqual(book.items["watch|\(id)|\(video(1))"]?.v.isNull, false)
        XCTAssertLessThan(book.items["watch|\(id)|\(video(1))"]?.at ?? .infinity, ms(3))
    }

    // The Stremio side of it.
    private func record(_ n: Int, _ hours: Double, offset: Int64, ticked: [Int]) -> StremioLibraryItem {
        var out = StremioLibraryItem(id: id, type: "series", name: "Made-up Show", removed: true, temp: true, now: StremioDate.string(Date(timeIntervalSince1970: ms(hours) / 1000)))
        out.state.lastWatched = out.mtime
        (out.state.videoID, out.state.timeOffset, out.state.duration) = (video(n), offset, 3_000_000)
        out.state.watched = StremioWatchedBitfield.encode(Set(ticked.map(video)), videos: refs)
        return out
    }
    // The library file itself.
    private func reopen(copyToo: Bool = true, _ change: (URL) throws -> Void) async throws {
        let file = library.file, url = DiskCache.data.directory.appendingPathComponent(file)
        library.saveNow()
        if copyToo { DiskCache.data.remove(DiskCache.copy(file)) }
        try change(url)
        library.file = ""   // so that it isn't saved again first
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        for _ in 0..<50 where library.file.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(library.file, file)
    }
    private func lose(_ change: (URL) throws -> Void) async throws {
        let book = LinkBook(); look(book)
        library.add(show)
        library.adoptProgress(show, video: video(3), position: 700, duration: 3000, next: false, at: yesterday)
        look(book)
        let known = book.items
        XCTAssertNotNil(known["watchlist|" + id]); XCTAssertNotNil(known["watch|\(id)|\(video(3))"])
        try await reopen(change)
        XCTAssertTrue(library.isLost); XCTAssertNil(library.mirror.items[id])
        // A look that comes first tells nobody anything.
        look(book)
        XCTAssertEqual(book.items, known, "nothing told before it is handed back")
        LinkSyncTable.handBackLibrary(book)
        look(book); look(book)
        XCTAssertEqual(library.mirror.items[id]?.isBookmarked, true)
        XCTAssertEqual(card?.episodeID, video(3)); XCTAssertEqual(card?.position, 700)
        XCTAssertEqual(book.items.filter { $0.value.v.isNull && known[$0.key]?.v.isNull != true }.map(\.key), [], "removals nobody made")
        XCTAssertLessThan(book.items["watch|\(id)|\(video(3))"]?.at ?? .infinity, ms(0.5))
    }
    func testF1HalfWritten() async throws { try await lose { let data = try Data(contentsOf: $0); try data.prefix(data.count / 2).write(to: $0) } }
    func testF2Empty() async throws { try await lose { try Data().write(to: $0) } }
    func testF3CannotBeOpened() async throws { try await lose { try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: $0.path) } }
    func testF4Gone() async throws { try await lose { try FileManager.default.removeItem(at: $0) } }

    /// Damaged or gone on an Apple TV that was never in sync: the marks come back with the rest, and nobody is told anything (BUG 788).
    func testF5TheCopyBringsTheMarksToo() async throws {
        let film = MediaItem(id: id + "9", type: .movie, title: "Made-up Film"), book = LinkBook()
        defer { library.mirror.items[film.id] = nil; library.mirror.dirty[film.id] = nil }
        library.registerEpisodes(for: show, episodes: episodes)
        library.add(show)
        for n in [1, 2, 3] { library.markWatched(item: show, episode: episodes[n - 1], watched: true) }
        library.markWatched(item: show, episode: episodes[1], watched: false)
        library.markWatched(item: film, episode: nil, watched: true)
        look(book)
        let known = book.items, ticks = library.openTicks()
        for change: (URL) throws -> Void in [{ try FileManager.default.removeItem(at: $0) }, { try Data(#"{"items":{"tt"#.utf8).write(to: $0) }] {
            try await reopen(copyToo: false, change)
            LinkSyncTable.handBackLibrary(book)
            XCTAssertFalse(library.isLost)
            XCTAssertEqual(library.mirror.watched[id], [video(1), video(3)])
            XCTAssertEqual(library.mirror.items[film.id]?.isWatchedTitle, true)
            XCTAssertEqual(library.openTicks(), ticks, "no other device hears of a new tick")
            look(book)
            XCTAssertEqual(book.items.mapValues(\.v), known.mapValues(\.v), "nor of anything else")
        }
        // Emptied by the system, copy and all: that is still a loss.
        try await reopen { try FileManager.default.removeItem(at: $0) }
        XCTAssertTrue(library.isLost)
        library.isLost = false
    }

    /// One of the two can't be written, as when the storage is full: the newest that could be is what the next start reads.
    func testF6TheNewestWinsWhenOneOfTheTwoCannotBeWritten() async throws {
        let other = MediaItem(id: id + "8", type: .movie, title: "Made-up Film"), book = LinkBook(), file = library.file, copy = DiskCache.copy(file)
        func locked(_ name: String, _ on: Bool) throws { try FileManager.default.setAttributes([.immutable: on], ofItemAtPath: DiskCache.data.directory.appendingPathComponent(name).path) }
        func held(_ name: String, _ id: String) -> Bool? { DiskCache.data.load(StremioLibraryMirror.self, name)?.items[id]?.isBookmarked }
        defer {
            for name in [file, copy] { try? locked(name, false) }
            library.mirror.items[other.id] = nil; library.mirror.dirty[other.id] = nil
        }
        library.add(show); library.saveNow(); look(book)
        try locked(copy, true)
        try await Task.sleep(for: .milliseconds(20))
        library.remove(show); library.add(other); library.saveNow(); look(book)
        XCTAssertEqual(held(file, other.id), true); XCTAssertNil(held(copy, other.id), "the older copy stays")
        let known = book.items, off = "watchlist|" + id, on = "watchlist|" + other.id
        XCTAssertEqual(known[off]?.v.isNull, true); XCTAssertEqual(known[on]?.v.isNull, false)
        try await reopen(copyToo: false) { _ in }
        XCTAssertFalse(library.isLost)
        XCTAssertEqual(library.mirror.items[other.id]?.isBookmarked, true, "the file is the newer one")
        // Now the file is damaged and only the older copy is left: what the sync knows is newer, and nobody hears of anything.
        try await reopen(copyToo: false) { try Data().write(to: $0) }
        XCTAssertTrue(library.isLost)
        // Closed, or another profile opened, before the sync came to it: the next start still knows.
        try await reopen(copyToo: false) { _ in }
        XCTAssertTrue(library.isLost)
        LinkSyncTable.handBackLibrary(book); look(book); look(book)
        XCTAssertFalse(library.isLost)
        XCTAssertEqual(library.mirror.items[other.id]?.isBookmarked, true)
        XCTAssertNotEqual(library.mirror.items[id]?.isBookmarked, true, "what was taken off stays off")
        XCTAssertEqual(book.items[off]?.v.isNull, true); XCTAssertEqual(book.items[on]?.v.isNull, false)
        try locked(copy, false)
        library.saveNow()
        XCTAssertEqual(held(copy, other.id), true)
        try locked(file, true)
        library.remove(other); library.saveNow()
        XCTAssertEqual(held(file, other.id), true); XCTAssertEqual(held(copy, other.id), true, "never ahead of the file")
    }

    /// A whole file that isn't a library counts as damaged: the copy is read and stays.
    func testF6AListInsteadOfALibraryIsDamaged() async throws {
        let copy = DiskCache.data.directory.appendingPathComponent(DiskCache.copy(library.file))
        library.registerEpisodes(for: show, episodes: episodes)
        library.markWatched(item: show, episode: episodes[0], watched: true)
        library.saveNow()
        // Read after the save that `reopen` makes: every save may put the same things in another order.
        var kept = Data()
        try await reopen(copyToo: false) { kept = try Data(contentsOf: copy); try Data("[]".utf8).write(to: $0) }
        XCTAssertTrue(library.isLost)
        XCTAssertEqual(library.mirror.watched[id], [video(1)])
        XCTAssertFalse(kept.isEmpty)
        XCTAssertEqual(try Data(contentsOf: copy), kept)
    }

    /// A large book is stored without what the library has. When that is lost too, the title comes in again from the others.
    func testG1LostWithALargeBook() async throws {
        var book = LinkBook(); look(book)
        library.add(show)
        look(book)
        let key = "watchlist|" + id, known = try XCTUnwrap(book.items[key])
        for n in 0...LinkSync.maxItems { book.items["watchlist|made-up-\(n)"] = LinkItem(at: 1, v: .null) }
        book = LinkBook(data: try XCTUnwrap(book.takeChanges(brief: true)), now: LinkSync.now)
        XCTAssertEqual(book.items[key]?.v, LinkBook.inStore)
        try await reopen { try FileManager.default.removeItem(at: $0) }
        XCTAssertTrue(library.isLost)
        LinkSyncTable.handBackLibrary(book)
        look(book)
        XCTAssertNil(book.items[key], "not known here any more, and not called taken off")
        LinkSync.merge(book, table, [key: known], now: LinkSync.now)
        XCTAssertEqual(library.mirror.items[id]?.isBookmarked, true)
        XCTAssertEqual(library.mirror.items[id]?.name, "Made-up Show")
    }

    /// After the loss the account brings a place from yesterday the book doesn't know. It is still from yesterday.
    func testH1APlaceTheAccountBroughtBackIsNotFromNow() {
        let book = LinkBook(); look(book)
        library.adoptProgress(show, video: video(1), position: 600, duration: 3000, next: false, at: yesterday)
        look(book)
        library.isLost = true
        library.mirror.items[id] = record(3, 2, offset: 900_000, ticked: [1, 2])
        library.changed()
        LinkSyncTable.handBackLibrary(book)
        look(book)
        XCTAssertEqual(card?.episodeID, video(3))
        XCTAssertLessThan(book.items["watch|\(id)|\(video(3))"]?.at ?? .infinity, ms(3), "it would beat what was watched elsewhere since")
        LinkSync.merge(book, table, ["watch|\(id)|\(video(5))": LinkItem(at: ms(5), v: row(700))], now: LinkSync.now)
        XCTAssertEqual(card?.episodeID, video(5), "watched later on another device")
    }

    /// The library was lost and the account, that knows the title since `hours`, brought it back. `known`: what the book says of it.
    private func broughtBack(_ hours: Double, _ given: LinkBook? = nil, known: [String: LinkItem], change: () -> Void = {}) -> LinkBook {
        let book = given ?? LinkBook(); look(book)
        library.isLost = true
        for (key, item) in known { book.items[key] = item }
        var there = record(3, hours, offset: 900_000, ticked: [1, 2])
        (there.removed, there.temp) = (false, false)
        library.mirror.items[id] = there; library.mirror.dirty[id] = nil
        change()
        library.changed()
        LinkSyncTable.handBackLibrary(book); look(book); look(book)
        return book
    }
    private var title: String { "watchlist|" + id }
    private var place: String { "watch|\(id)|\(video(3))" }
    private var off: [String: LinkItem] { [title: LinkItem(at: ms(3), v: .null), place: LinkItem(at: ms(3), v: .null)] }
    private var isListed: Bool? { library.mirror.items[id]?.isBookmarked }

    // BUG 860
    /// Taken off here, and the library lost before the account heard of it: neither the title nor its place comes back.
    func testJ1TakenOffHereBeforeTheAccountHeardOfIt() {
        let book = broughtBack(2, known: off)
        XCTAssertEqual(isListed, false); XCTAssertNil(card)
        XCTAssertEqual(book.items[title], off[title], "told as it was"); XCTAssertEqual(book.items[place]?.v.isNull, true)
        XCTAssertNotNil(library.mirror.dirty[id], "the account hears of it now")
    }
    func testJ2PutOnAgainInStremioLaterStays() {
        let book = broughtBack(4, known: off)
        XCTAssertEqual(isListed, true); XCTAssertEqual(card?.episodeID, video(3))
        XCTAssertEqual(book.items[title]?.v.isNull, false)
    }
    func testJ3PutOnAgainOnAnotherDeviceLaterStays() {
        let book = broughtBack(2, known: off)
        let on = LinkValue.object(["type": .string("series"), "name": .string("Made-up Show"), "poster": .string("")])
        LinkSync.merge(book, table, [title: LinkItem(at: ms(4), v: on)], now: LinkSync.now); look(book)
        XCTAssertEqual(isListed, true)
        XCTAssertEqual(book.items[title]?.at, ms(4))
    }
    func testJ4PutOnAgainHereBeforeTheLossStays() {
        let on = LinkValue.object(["type": .string("series"), "name": .string("Made-up Show"), "poster": .string("")])
        let book = broughtBack(2, known: [title: LinkItem(at: ms(5), v: on), place: LinkItem(at: ms(5), v: row(900))])
        XCTAssertEqual(isListed, true); XCTAssertEqual(card?.position, 900)
        XCTAssertEqual(book.items[title]?.v.isNull, false)
    }
    /// A batch of removals nobody made is held back, also after a loss.
    func testJ5AHeldBackRemovalIsNotApplied() {
        let book = LinkBook(); look(book)
        let batch = [title, title + "1", title + "2", title + "3", title + "4"].reduce(into: [:]) { $0[$1] = LinkItem(at: ms(3), v: .null) }
        LinkSync.merge(book, table, batch, now: LinkSync.now)
        XCTAssertNotNil(book.held[title]); XCTAssertNil(book.items[title])
        _ = broughtBack(2, book, known: [:])
        XCTAssertEqual(isListed, true); XCTAssertNil(library.mirror.dirty[id], "nor sent")
    }
    /// The series went on to the next episode, and a large book only had a note of that place. The one before it stays, until another
    /// device sends the next one.
    func testJ7TheEpisodeBeforeAnUnknownOneStays() {
        let next = "watch|\(id)|\(video(4))"
        let book = broughtBack(2, known: [place: LinkItem(at: ms(3), v: .null), next: LinkItem(at: ms(3), v: LinkBook.inStore)])
        XCTAssertEqual(card?.episodeID, video(3)); XCTAssertNil(library.mirror.dirty[id]); XCTAssertNil(library.mirror.dismissed[id])
        LinkSync.merge(book, table, [next: LinkItem(at: ms(3), v: row(700))], now: LinkSync.now); look(book)
        XCTAssertEqual(card?.episodeID, video(4)); XCTAssertEqual(card?.position, 700)
    }
    /// A book that can't be read knows nothing, and another profile's says nothing about this library.
    func testJ6NoBookOrAnotherProfilesTakesNothingOff() {
        _ = broughtBack(2, LinkBook(data: Data("{".utf8), now: LinkSync.now), known: [:])
        XCTAssertEqual(isListed, true); XCTAssertNil(library.mirror.dirty[id])
        let file = library.file
        _ = broughtBack(2, known: off) { library.file = "another-" + file }
        library.file = file
        XCTAssertTrue(library.isLost, "still to be handed back")
        XCTAssertEqual(isListed, true); XCTAssertNil(library.mirror.dirty[id])
    }

    // BUG 635
    /// Closed right after something came in: the next start knows it as the others told it, and tells nobody the old state.
    func testI1ClosedRightAfterAChangeFromAnotherDevice() async throws {
        let isPast = AppGates.isPastGates
        AppGates.isPastGates = true
        defer { AppGates.isPastGates = isPast }
        try await Task.sleep(for: .seconds(1.6))
        library.registerEpisodes(for: show, episodes: episodes)
        library.add(show)
        library.adoptProgress(show, video: video(1), position: 600, duration: 3000, next: false, at: yesterday)
        let (open, choices) = RemoteSync.shared.openForCloud()
        RemoteSync.shared.closeForCloud()
        library.saveNow()
        XCTAssertFalse(library.isUnsaved)
        let saved = "watchlist|" + id, place = "watch|\(id)|\(video(1))", off = LinkSync.now + 5
        LinkSync.merge(open, choices, [saved: LinkItem(at: off, v: .null), place: LinkItem(at: ms(1), v: row(900))], now: LinkSync.now)
        XCTAssertTrue(library.isUnsaved)
        RemoteSync.shared.closeForCloud()
        let key = "harbor.p.\(AppSettings.shared.activeProfileID).link.book"
        func book() -> LinkBook { LinkBook(data: UserDefaults.standard.data(forKey: key)?.unpacked, now: LinkSync.now) }
        XCTAssertNotEqual(book().items[saved]?.at, off, "the book isn't ahead of the library")
        // It comes after the library's file (BUG 800).
        for _ in 0..<200 where book().items[saved]?.at != off { try await Task.sleep(for: .milliseconds(20)) }
        // Closed here: only what is stored is left.
        library.saveTask?.cancel(); library.saveTask = nil
        let file = library.file
        library.file = ""
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        for _ in 0..<50 where library.file.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(library.file, file)
        let stored = book()
        XCTAssertEqual(stored.items[saved]?.at, off)
        look(stored); look(stored)
        XCTAssertEqual(stored.items[saved], LinkItem(at: off, v: .null), "the title doesn't come back everywhere")
        XCTAssertEqual(stored.items[place]?.at, ms(1), "the old place isn't the newest")
        XCTAssertEqual(card?.position, 900)
        XCTAssertNotEqual(library.mirror.items[id]?.isBookmarked, true)
    }

    // BUG 848
    /// Pier is stopped after the library's file and before the book, while the exchange is still under way.
    func testI5WhatCameInKeepsItsTimeWhenTheBookIsBehind() async throws {
        let isPast = AppGates.isPastGates
        AppGates.isPastGates = true
        defer { AppGates.isPastGates = isPast }
        try await Task.sleep(for: .seconds(1.6))
        library.registerEpisodes(for: show, episodes: episodes)
        library.add(show)
        library.adoptProgress(show, video: video(1), position: 600, duration: 3000, next: false, at: yesterday)
        let (open, choices) = RemoteSync.shared.openForCloud()
        library.saveNow()
        RemoteSync.shared.closeForCloud()
        let saved = "watchlist|" + id, place = "watch|\(id)|\(video(1))", off = LinkSync.now + 5
        let key = "harbor.p.\(AppSettings.shared.activeProfileID).link."
        let behind = try XCTUnwrap(UserDefaults.standard.data(forKey: key + "book"))
        LinkSync.merge(open, choices, [saved: LinkItem(at: off, v: .null, byHand: true), place: LinkItem(at: off, v: .null, byHand: true)], now: LinkSync.now)
        let note = try XCTUnwrap(UserDefaults.standard.data(forKey: key + "coming"))
        library.saveNow()
        RemoteSync.shared.closeForCloud()
        XCTAssertNil(UserDefaults.standard.data(forKey: key + "coming"), "the book has it")
        try await reopen { _ in }

        let stored = LinkBook(data: behind.unpacked, now: LinkSync.now)
        stored.noted(note.unpacked, now: LinkSync.now)
        try await Task.sleep(for: .milliseconds(50))
        look(stored)
        XCTAssertEqual(stored.items[saved]?.at, off, "told as taken off just now"); XCTAssertEqual(stored.items[saved]?.v, .null)
        XCTAssertEqual(stored.items[place]?.v, .null); XCTAssertLessThanOrEqual(stored.items[place]?.at ?? .infinity, off)
        LinkSync.merge(stored, table, [saved: LinkItem(at: off + 10, v: row(0))], now: LinkSync.now)
        XCTAssertEqual(library.mirror.items[id]?.isBookmarked, true, "put on again elsewhere")
    }

    /// What a change from another device costs with a very large library: beside the screen since BUG 800.
    func testI2HowLongALargeLibraryTakesToWrite() throws {
        library.add(show)
        var large = library.mirror
        let one = try XCTUnwrap(large.items[id])
        for number in 0..<3000 { large.items["tt\(77_000_000 + number)"] = one }
        let file = "large-library-test.json", start = Date()
        DiskCache.data.save(file, large)
        let took = Date().timeIntervalSince(start)
        print("LARGE LIBRARY 3000 titles: \(Int(took * 1000)) ms, \((DiskCache.data.read(file)?.count ?? 0) / 1024) KB")
        XCTAssertNotNil(DiskCache.data.read(file))
        DiskCache.data.remove(file)
    }

    // BUG 800
    /// What waits for the library's file runs when the file has everything, also what came meanwhile, and at once when Pier is left.
    func testI3WhatWaitsForTheLibrary() async throws {
        // A look an earlier test left behind would save in between, and only the last one that waits for the file is told. Before
        // somebody is picked no look goes on, and what still waits is let through first.
        let isPast = AppGates.isPastGates
        AppGates.isPastGates = false
        defer { AppGates.isPastGates = isPast }
        await library.saveAndWait()
        library.add(show); library.saveNow()
        func held() -> Double? { DiskCache.data.load(StremioLibraryMirror.self, library.file)?.resume[video(1)]?.position }
        func place(_ at: Double) { library.adoptProgress(show, video: video(1), position: at, duration: 3000, next: false, at: Date()) }
        place(600)
        var seen: [Double?] = []
        library.onceSaved { seen.append(held()) }
        XCTAssertEqual(seen, [], "not on the main thread")
        place(700)
        for _ in 0..<100 where seen.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(seen, [700])
        library.onceSaved { seen.append(held()) }
        XCTAssertEqual(seen, [700, 700], "nothing waits")
        place(800)
        library.onceSaved { seen.append(held()) }
        library.saveNow()
        XCTAssertEqual(seen, [700, 700, 800])
        place(900)
        await library.saveAndWait()
        XCTAssertEqual(held(), 900); XCTAssertFalse(library.isUnsaved)
    }

    /// The open profile is deleted while its book waits for the library's file: nothing of it is written again.
    func testI4TheOpenProfileIsDeletedWhileItsBookWaits() async throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, isPast = AppGates.isPastGates
        RemoteSync.shared.install()
        AppGates.isPastGates = true
        let gone = settings.addProfile(name: "Made-up").id
        func keys() -> [String] { UserDefaults.standard.dictionaryRepresentation().keys.filter { $0.contains(gone) } }
        do {
            defer { settings.switchProfile(to: before); settings.deleteProfile(id: gone); AppGates.isPastGates = isPast }
            settings.switchProfile(to: gone)
            // The stores follow a moment later.
            try await Task.sleep(for: .seconds(1.8))
            library.add(show)
            _ = RemoteSync.shared.openForCloud()
            RemoteSync.shared.closeForCloud()
            XCTAssertTrue(library.isUnsaved, "the book waits")
            settings.deleteProfile(id: gone)
            try await Task.sleep(for: .seconds(3))
            XCTAssertEqual(keys(), [])
        }
        // Back in the profile the other tests use, with its own library.
        try await Task.sleep(for: .seconds(1.8))
    }

    // BUG 521
    /// The show is on screen while the iPhone tells of a place further on; then the player closes.
    private func whileItIsOpen(_ meanwhile: () -> Void) async throws {
        let isPast = AppGates.isPastGates
        AppGates.isPastGates = true
        defer { AppGates.isPastGates = isPast }
        try await Task.sleep(for: .seconds(1.6))
        library.registerEpisodes(for: show, episodes: episodes)
        library.adoptProgress(show, video: video(1), position: 600, duration: 3000, next: false, at: yesterday)
        let (book, choices) = RemoteSync.shared.openForCloud()
        // Nothing plays: the player only shows its card.
        var request = PlaybackRequest(url: URL(fileURLWithPath: "/nowhere"), title: "Made-up Show")
        (request.item, request.episode, request.debridStop) = (show, episodes[0], DebridStop(kind: .missing))
        PlayerPresenter.shared.play(request)
        LinkSync.merge(book, choices, ["watch|\(id)|\(video(5))": LinkItem(at: ms(1), v: row(700))], now: LinkSync.now)
        XCTAssertEqual(card?.episodeID, video(1), "it stays while it is on screen")
        try await Task.sleep(for: .seconds(0.5))
        meanwhile()
        PlayerPresenter.shared.dismiss()
        try await Task.sleep(for: .seconds(2.5))
    }
    /// BUG 884: taken off by hand elsewhere at the first episode, while it is at the second here.
    private func takenOffElsewhere(at hours: Double, byHand: Bool = true) -> LinkBook {
        let book = LinkBook(); look(book)
        library.adoptProgress(show, video: video(2), position: 600, duration: 3000, next: false, at: yesterday)
        look(book)
        LinkSync.merge(book, table, ["watch|\(id)|\(video(1))": LinkItem(at: ms(hours), v: .null, byHand: byHand)], now: LinkSync.now)
        look(book)
        return book
    }
    func testK1ASeriesTakenOffElsewhereAtAnotherEpisodeGoes() {
        let book = takenOffElsewhere(at: 1)
        XCTAssertNil(card)
        XCTAssertEqual(book.items["watch|\(id)|\(video(2))"], LinkItem(at: ms(1) - 1, v: .null, byHand: true))
        LinkSync.merge(book, table, ["watch|\(id)|\(video(3))": LinkItem(at: ms(2), v: row(700))], now: LinkSync.now)
        XCTAssertEqual(card?.episodeID, video(3), "watched again after that")
    }
    func testK2WatchedAfterThatOrNotByHandStays() {
        XCTAssertEqual(takenOffElsewhere(at: -1).items["watch|\(id)|\(video(2))"]?.v.isNull, false)
        XCTAssertEqual(card?.episodeID, video(2))
        XCTAssertEqual(takenOffElsewhere(at: 1, byHand: false).items["watch|\(id)|\(video(2))"]?.v.isNull, false)
        XCTAssertEqual(card?.episodeID, video(2))
    }

    /// The last episode that ended here says nothing about the series, but taken off here it does.
    func testK3OnlyTakenOffHereIsByHand() {
        let last = "watch|\(id)|\(video(6))", book = LinkBook(); look(book)
        library.registerEpisodes(for: show, episodes: episodes)
        library.adoptProgress(show, video: video(6), position: 600, duration: 3000, next: false, at: yesterday)
        look(book)
        // Played to the end here: one that only came in past this device's limit isn't finished (BUG 614).
        library.saveProgress(item: show, episode: episodes[5], position: 2950, duration: 3000, isFinal: true, episodes: episodes)
        look(book)
        XCTAssertNil(card)
        XCTAssertEqual(book.items[last]?.v.isNull, true); XCTAssertEqual(book.items[last]?.byHand, false)
        library.adoptProgress(show, video: video(6), position: 600, duration: 3000, next: false)
        look(book)
        XCTAssertEqual(book.items[last]?.v.isNull, false)
        library.dismissFromContinueWatching(item: show)
        look(book)
        XCTAssertEqual(book.items[last]?.v.isNull, true); XCTAssertEqual(book.items[last]?.byHand, true)
    }

    func testJ1APlaceThatCameWhileThePlayerWasOpen() async throws {
        try await whileItIsOpen {}
        XCTAssertEqual(card?.episodeID, video(5)); XCTAssertEqual(card?.position, 700)
        XCTAssertEqual(RemoteSync.shared.openForCloud().book.items["watch|\(id)|\(video(5))"]?.at, ms(1), "still from when it was watched")
    }
    func testJ2APlaceWatchedOnHereStays() async throws {
        try await whileItIsOpen { library.adoptProgress(show, video: video(1), position: 760, duration: 3000, next: false, at: Date()) }
        XCTAssertEqual(card?.episodeID, video(1)); XCTAssertEqual(card?.position, 760)
    }
}
