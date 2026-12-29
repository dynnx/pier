import XCTest
@testable import Harbor

/// Watched episodes of a Stremio record that were changed here and on another device.
@MainActor
final class StremioTicksTests: XCTestCase {
    private var id = ""
    private var library: LibraryStore { .shared }
    private var show: MediaItem { MediaItem(id: id, type: .series, title: "Made-up Show") }
    private func video(_ n: Int) -> String { "\(id):1:\(n)" }
    private var episodes: [Episode] { (1...6).map { Episode(id: video($0), title: "", season: 1, number: $0) } }
    private var refs: [StremioVideoRef] { episodes.map { StremioVideoRef($0) } }
    private let yesterday = Date().addingTimeInterval(-86_400)
    private func ms(_ hours: Double) -> Double { ((yesterday.timeIntervalSince1970 + hours * 3600) * 1000).rounded() }
    /// The account's answer as it is, instead of records.
    private var rows: [JSONValue]?
    /// Its whole library, as it is when it is asked for the n-th time, and what happens before that answer arrives.
    private var whole: (@MainActor (Int) async throws -> [StremioLibraryItem])?, meanwhile: (@MainActor (Int) async -> Void)?
    private var asked = 0, old: [StremioLibraryItem] = []
    private var wasLost = false, lastPull = Date.distantPast

    override func setUp() async throws {
        id = "tt9997\(Int.random(in: 1000...9999))"
        wasLost = library.isLost
        library.isLost = false
        lastPull = library.lastPull
        library.lastPull = Date()
    }
    override func tearDown() async throws {
        let empty = StremioLibraryMirror(), unticked = library.mirror.unticked, declined = library.mirror.declined, agreed = library.mirror.agreed, off = library.mirror.off
        library.mirror.take(id, from: empty)
        (library.mirror.unticked, library.mirror.declined, library.mirror.agreed, library.mirror.off) = (unticked?.filter { !$0.key.hasPrefix(id) }, declined, agreed?.filter { $0.key != id }, off?.filter { $0.key != id })
        library.mirror.onAccount?.remove(id)
        library.lastPull = lastPull
        library.isLost = wasLost
        library.changed()
    }
    private func field(_ ticked: [Int]) -> String? { StremioWatchedBitfield.encode(Set(ticked.map(video)), videos: refs) }
    private func record(_ n: Int, _ hours: Double, offset: Int64, ticked: [Int]) -> StremioLibraryItem {
        var out = StremioLibraryItem(id: id, type: "series", name: "Made-up Show", removed: true, temp: true, now: StremioDate.string(Date(timeIntervalSince1970: ms(hours) / 1000)))
        out.state.lastWatched = out.mtime
        (out.state.videoID, out.state.timeOffset, out.state.duration) = (video(n), offset, 3_000_000)
        out.state.watched = field(ticked)
        return out
    }
    private func ticks(_ record: StremioLibraryItem) -> [Int] { let all = StremioWatchedBitfield.decode(record.state.watched, videos: refs); return (1...6).filter { all.contains(video($0)) } }
    /// What the library sends after `change`, when the account's record is `remote` by then. It had `known` before.
    private func sent(known: [Int], remote: StremioLibraryItem, change: () -> Void) -> StremioLibraryItem {
        library.mirror.items[id] = record(4, 0, offset: 0, ticked: known)
        library.registerEpisodes(for: show, episodes: episodes)
        change()
        XCTAssertEqual(library.mirror.dirty[id]?.contains(.watched), true)
        return LibraryStore.joined(remote, into: &library.mirror, changedHere: library.mirror.dirty[id] ?? [])
    }

    func testJ1TicksFromAnotherDeviceStayWhenThisOneWatchedLast() {
        var mirror = StremioLibraryMirror()
        mirror.videos[id] = refs
        mirror.items[id] = record(5, 2, offset: 2_950_000, ticked: [5])
        let joined = LibraryStore.joined(record(4, 1, offset: 2_950_000, ticked: [1, 2, 3, 4]), into: &mirror, changedHere: [.state, .watched])
        XCTAssertEqual(joined.state.videoID, video(5))
        XCTAssertEqual(ticks(joined), [1, 2, 3, 4, 5])
    }
    /// The saved library couldn't be read; an episode is finished before the account has answered.
    func testJ2AnEpisodeTickedAfterTheLibraryWasLostKeepsTheAccountsTicks() {
        library.isLost = true
        library.registerEpisodes(for: show, episodes: episodes)
        library.markWatched(item: show, episode: episodes[4], watched: true)
        var mirror = library.mirror
        let flags = StremioDirtyFlags([.state, .watched])
        let joined = LibraryStore.joined(record(4, 1, offset: 600_000, ticked: [1, 2, 3]), into: &mirror, changedHere: flags)
        XCTAssertEqual(ticks(joined), [1, 2, 3, 5], "what goes to the account")
        XCTAssertEqual(mirror.dirty[id] ?? flags, flags)
    }
    func testJ3StartedAgainElsewhereAfterFinishingHere() {
        var mirror = StremioLibraryMirror()
        mirror.videos[id] = refs
        mirror.items[id] = record(1, 1, offset: 2_950_000, ticked: [1])
        let joined = LibraryStore.joined(record(1, 2, offset: 400_000, ticked: []), into: &mirror, changedHere: [.state, .watched])
        XCTAssertEqual(joined.state.timeOffset, 400_000)
        XCTAssertEqual(ticks(joined), [1])
    }
    func testJ4AnOldUntickDoesNotTakeOffALaterFinishElsewhere() {
        var mirror = StremioLibraryMirror()
        mirror.videos[id] = refs
        mirror.unticked = [video(3): ms(-500)]
        mirror.items[id] = record(1, 1, offset: 2_950_000, ticked: [1])
        let joined = LibraryStore.joined(record(3, 2, offset: 2_950_000, ticked: [3]), into: &mirror, changedHere: [.state, .watched])
        XCTAssertEqual(ticks(joined), [1, 3])
    }

    func testNotWatchedHereAfterTheOtherDeviceWatchedStaysOff() {
        let out = sent(known: [1, 2, 3], remote: record(4, 1, offset: 0, ticked: [1, 2, 3, 4])) {
            library.markWatched(item: show, episode: episodes[1], watched: false)
        }
        XCTAssertEqual(ticks(out), [1, 3, 4])
        XCTAssertEqual(library.mirror.watched[id], [video(1), video(3), video(4)])
    }
    func testNotWatchedOnTheOtherDeviceIsNotUndoneByATickHere() {
        let out = sent(known: [1, 2, 3], remote: record(3, 1, offset: 0, ticked: [1, 3])) {
            library.markWatched(item: show, episode: episodes[4], watched: true)
        }
        XCTAssertEqual(ticks(out), [1, 3, 5])
    }
    func testAWholeShowSetToNotWatchedAndOneTickedAgain() {
        let remote = record(4, 1, offset: 0, ticked: [1, 2, 3, 4])
        XCTAssertEqual(ticks(sent(known: [1, 2, 3], remote: remote) { library.markWatched(item: show, episode: nil, watched: false) }), [])
        library.mirror.dirty[id] = nil
        XCTAssertEqual(ticks(sent(known: [1, 2, 3], remote: remote) {
            library.markWatched(item: show, episode: nil, watched: false)
            library.markWatched(item: show, episode: episodes[0], watched: true)
        }), [1])
    }
    func testClearedHistoryReachesTheAccount() {
        let remote = record(4, 1, offset: 0, ticked: [1, 2, 3, 4])
        XCTAssertEqual(ticks(sent(known: [1, 2, 3], remote: remote) { library.clearHistory(for: show) }), [])
        // Also when the episode list was never loaded here.
        var mirror = StremioLibraryMirror()
        mirror.items[id] = record(4, 0, offset: 0, ticked: [])
        mirror.items[id]?.state.watched = nil
        mirror.unticked = [id: ms(2)]
        XCTAssertNil(LibraryStore.joined(remote, into: &mirror, changedHere: [.state, .watched]).state.watched)
    }
    func testMarksThatCannotBeReadHereAreLeftAsTheyAre() {
        let remote = record(4, 1, offset: 0, ticked: [1, 2, 3, 4])
        // No episode list.
        var mirror = StremioLibraryMirror()
        mirror.items[id] = record(5, 2, offset: 0, ticked: [5])
        mirror.watched[id] = [video(5)]
        XCTAssertEqual(LibraryStore.joined(remote, into: &mirror, changedHere: .all).state.watched, remote.state.watched)
        XCTAssertEqual(mirror.pendingWatched[id], [video(5)], "waits for the list")
        // A list that lacks the episode the account's marks are counted from.
        var other = remote
        other.state.watched = "\(id):9:9:9:" + (remote.state.watched?.components(separatedBy: ":").last ?? "")
        mirror.videos[id] = refs
        mirror.pendingWatched = [:]
        XCTAssertEqual(LibraryStore.joined(other, into: &mirror, changedHere: .all).state.watched, other.state.watched)
        XCTAssertEqual(mirror.pendingWatched[id], [video(5)])
    }
    func testAnAccountWithoutMarksDoesNotTakeOurs() {
        var remote = record(4, 3, offset: 0, ticked: [])
        remote.state.watched = nil
        XCTAssertEqual(ticks(sent(known: [1, 2], remote: remote) { library.markWatched(item: show, episode: episodes[4], watched: true) }), [1, 2, 5])
    }
    /// The first tick was sent but the answer never came. The second one starts from what the account has by then.
    func testASecondRoundOnlyAddsWhatWasChangedHere() {
        _ = sent(known: [1], remote: record(2, 1, offset: 0, ticked: [1, 2])) { library.markWatched(item: show, episode: episodes[4], watched: true) }
        library.mirror.items[id]?.state.watched = field([1, 2, 5])
        XCTAssertEqual(ticks(LibraryStore.joined(record(3, 2, offset: 0, ticked: [2, 3]), into: &library.mirror, changedHere: [.state, .watched])), [2, 3, 5])
    }
    func testAPlaceSavedHereTakesTheMarksOverForTheNextTick() {
        library.mirror.items[id] = record(4, 2, offset: 900_000, ticked: [1])
        library.registerEpisodes(for: show, episodes: episodes)
        _ = LibraryStore.joined(record(3, 1, offset: 0, ticked: [2, 3]), into: &library.mirror, changedHere: [.state])
        XCTAssertEqual(library.mirror.watched[id], [video(2), video(3)])
    }

    // MARK: What is really sent

    private func json(_ record: StremioLibraryItem) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(record)) }
    /// Pushes to a made-up account. `read` answers for its records, `sent` takes what is written.
    private func push(read: @escaping @MainActor () async throws -> [StremioLibraryItem], sent: @escaping @MainActor (StremioLibraryItem) async throws -> Void) async {
        await withAccount(read: read, sent: sent) { await library.flush() }
    }
    private func withAccount(read: @escaping @MainActor () async throws -> [StremioLibraryItem], sent: @escaping @MainActor (StremioLibraryItem) async throws -> Void,
                             _ work: () async -> Void) async {
        let session = AppSettings.shared[.stremioSession]
        StremioAPI.standIn = { [id] method, body in
            switch method {
            case "datastoreMeta":
                guard let whole = self.whole else { throw URLError(.notConnectedToInternet) }
                self.asked += 1
                self.old = try await whole(self.asked)
                return .object(["result": .array(self.old.map { .array([.string($0.id), .string("\(self.asked)")]) })])
            case "datastoreGet":
                if body["all"]?.bool == true {
                    let answer = self.old
                    // What is done while this answer is on its way.
                    await self.meanwhile?(self.asked)
                    return .object(["result": .array(try answer.map(self.json))])
                }
                if let rows = self.rows { return .object(["result": .array(rows)]) }
                return .object(["result": .array(try await read().map(self.json))])
            case "datastorePut":
                for row in body["changes"]?.array ?? [] {
                    let record = try JSONDecoder().decode(StremioLibraryItem.self, from: JSONEncoder().encode(row))
                    if record.id == id { try await sent(record) }
                }
                return .object(["result": .object(["success": .bool(true)])])
            default: throw URLError(.notConnectedToInternet)
            }
        }
        AppSettings.shared[.stremioSession] = StremioSession(authKey: "made-up", user: StremioUser(id: "made-up", email: "someone@example.com"))
        await work()
        AppSettings.shared[.stremioSession] = session
        StremioAPI.standIn = nil
    }

    func testNothingIsSentWhileTheAccountCannotBeRead() async {
        library.mirror.items[id] = record(4, 0, offset: 0, ticked: [])
        library.registerEpisodes(for: show, episodes: episodes)
        library.markWatched(item: show, episode: episodes[4], watched: true)
        var writes: [StremioLibraryItem] = []
        await push(read: { throw URLError(.timedOut) }, sent: { writes.append($0) })
        XCTAssertEqual(writes, [], "our own copy never goes out unread")
        XCTAssertEqual(library.mirror.dirty[id]?.contains(.watched), true, "and is still to be sent")
        await push(read: { [self.record(4, 1, offset: 0, ticked: [1, 2, 3, 4])] }, sent: { writes.append($0) })
        XCTAssertEqual(writes.map(ticks), [[1, 2, 3, 4, 5]])
        XCTAssertNil(library.mirror.dirty[id])
        XCTAssertNil(library.mirror.agreed?[id])
    }
    func testAnEpisodeTickedWhileTheAccountIsReadIsNotLost() async {
        library.mirror.items[id] = record(1, 0, offset: 0, ticked: [1])
        library.registerEpisodes(for: show, episodes: episodes)
        library.adoptProgress(show, video: video(2), position: 600, duration: 3000, next: false)
        var writes: [StremioLibraryItem] = []
        await push(read: {
            self.library.markWatched(item: self.show, episode: self.episodes[5], watched: true)
            return [self.record(1, 1, offset: 0, ticked: [1, 3])]
        }, sent: { writes.append($0) })
        XCTAssertEqual(writes.map(ticks), [[1, 3, 6]])
        XCTAssertEqual(ticks(library.mirror.items[id] ?? record(1, 0, offset: 0, ticked: [])), [1, 3, 6])
    }

    // MARK: Not watched, said quickly, on a slow account, with other clocks

    /// Ticks and unticks `gap` ms apart while an answer takes 0.3 s, until everything is sent. Gives what the account has then.
    private func slowly(_ start: StremioLibraryItem, gap: Int = 100, clock: Double = 0, after write: Int = 0, elsewhere: ((inout StremioLibraryItem) -> Void)? = nil,
                        taps: [(episode: Int, watched: Bool)]) async -> [Int] {
        (library.mirror.dirty[id], library.mirror.videos[id], library.mirror.watched[id]) = (nil, nil, nil)
        library.mirror.items[id] = start
        library.registerEpisodes(for: show, episodes: episodes)
        var account = start, writes = 0, writing = 0
        account.state.lastWatched = StremioDate.string(Date().addingTimeInterval(clock))
        account.mtime = account.state.lastWatched ?? account.mtime
        await withAccount(read: {
            try await Task.sleep(for: .milliseconds(300))
            return [account]
        }, sent: { record in
            writing += 1
            XCTAssertEqual(writing, 1, "one write at a time")
            try await Task.sleep(for: .milliseconds(300))
            writing -= 1
            writes += 1
            account = record
            if writes == write { elsewhere?(&account) }
        }) {
            // The first change goes out at once; the others come while it is under way.
            library.markWatched(item: show, episode: episodes[taps[0].episode - 1], watched: taps[0].watched)
            let first = Task { await library.flush() }
            for tap in taps.dropFirst() {
                try? await Task.sleep(for: .milliseconds(gap))
                library.markWatched(item: show, episode: episodes[tap.episode - 1], watched: tap.watched)
            }
            await first.value
            for _ in 0..<10 where library.mirror.dirty[id] != nil { await library.flush() }
        }
        XCTAssertNil(library.mirror.dirty[id], "all sent")
        XCTAssertNil(library.mirror.off?[id])
        XCTAssertEqual(ticks(library.mirror.items[id] ?? start), ticks(account), "both sides agree")
        return ticks(account)
    }
    func testThreeSetToNotWatchedQuicklyAllLeaveTheAccount() async {
        // While the account is read, while it is written (350 ms), and after the first round.
        for gap in [100, 175, 350, 700] {
            let left = await slowly(record(4, 1, offset: 0, ticked: [1, 2, 3, 4]), gap: gap, taps: [(1, false), (2, false), (3, false)])
            XCTAssertEqual(left, [4], "\(gap) ms apart")
        }
    }
    func testTickedByMistakeAndTakenBackAtOnce() async {
        for gap in [0, 100, 350] {
            var left = await slowly(record(2, 1, offset: 0, ticked: [1, 2]), gap: gap, taps: [(5, true), (5, false)])
            XCTAssertEqual(left, [1, 2], "\(gap) ms apart")
            left = await slowly(record(2, 1, offset: 0, ticked: [1, 2]), gap: gap, taps: [(5, true), (2, false)])
            XCTAssertEqual(left, [1, 5], "\(gap) ms apart")
            left = await slowly(record(2, 1, offset: 0, ticked: [1, 2]), gap: gap, taps: [(1, false), (1, true), (1, false), (1, true)])
            XCTAssertEqual(left, [1, 2], "\(gap) ms apart")
        }
    }
    func testNotWatchedCountsWithAnotherClockAhead() async {
        let left = await slowly(record(4, 1, offset: 0, ticked: [1, 2, 3]), clock: 120, taps: [(2, false)])
        XCTAssertEqual(left, [1, 3])
    }
    func testNotWatchedCountsWhenAnotherDeviceSavedAPlaceJustBefore() async {
        // Before the first write, and between two of them.
        var left = await slowly(record(4, 1, offset: 700_000, ticked: [1, 2, 3]), clock: 1, taps: [(2, false)])
        XCTAssertEqual(left, [1, 3])
        left = await slowly(record(4, 1, offset: 0, ticked: [1, 2, 3]), gap: 400, after: 1, elsewhere: { account in
            account.state.lastWatched = StremioDate.string(Date().addingTimeInterval(5))
            account.state.timeOffset = 800_000
            account.state.watched = self.field([2, 3, 4])
        }, taps: [(1, false), (3, false)])
        XCTAssertEqual(left, [2, 4], "and the other device's new mark stays")
    }
    func testATitleSetToNotWatchedStaysSoWithAnotherClockAhead() async {
        // The episode the show stands at, finished there.
        var there = record(4, 1, offset: 0, ticked: [1, 2, 3, 4])
        there.state.flaggedWatched = 1
        let left = await slowly(there, clock: 120, taps: [(4, false)])
        XCTAssertEqual(left, [1, 2, 3])
        XCTAssertEqual(library.mirror.items[id]?.state.flaggedWatched, 0)
        XCTAssertFalse(library.isWatched(item: show, episode: episodes[3]))
        // A movie has no list, only its state.
        let movie = MediaItem(id: id, type: .movie, title: "Made-up Movie")
        library.mirror.take(id, from: StremioLibraryMirror())
        var seen = StremioLibraryItem(id: id, type: "movie", name: "Made-up Movie", removed: false, temp: false, now: StremioDate.string(yesterday))
        (seen.state.flaggedWatched, seen.state.timesWatched, seen.state.lastWatched) = (1, 2, seen.mtime)
        library.mirror.items[id] = seen
        library.markWatched(item: movie, episode: nil, watched: false)
        seen.state.lastWatched = StremioDate.string(Date().addingTimeInterval(120))
        var writes: [StremioLibraryItem] = []
        await push(read: { [seen] }, sent: { writes.append($0) })
        XCTAssertEqual(writes.map(\.isWatchedTitle), [false])
        XCTAssertNil(library.mirror.off?[id])
    }
    func testASignedOutLibraryTakesNothingOffTheAccountItIsPutInto() {
        var mirror = StremioLibraryMirror()
        mirror.items[id] = record(4, 0, offset: 0, ticked: [1, 2])
        mirror.off = [id: [id, video(3)]]
        mirror.agreed = [id: field([1, 2, 3]) ?? ""]
        mirror.enter("made-up")
        XCTAssertTrue(mirror.adoptLocal)
        XCTAssertEqual(mirror.off, [id: []])
        XCTAssertNil(mirror.agreed)
    }
    func testAWriteThatIsRefusedKeepsWhatWasTakenOff() async {
        library.mirror.items[id] = record(4, 1, offset: 0, ticked: [1, 2, 3])
        library.registerEpisodes(for: show, episodes: episodes)
        library.markWatched(item: show, episode: episodes[1], watched: false)
        let there = record(4, 2, offset: 0, ticked: [1, 2, 3])
        await push(read: { [there] }, sent: { _ in throw URLError(.timedOut) })
        XCTAssertEqual(library.mirror.off?[id], [video(2)])
        library.markWatched(item: show, episode: episodes[5], watched: true)
        var writes: [StremioLibraryItem] = []
        await push(read: { [there] }, sent: { writes.append($0) })
        XCTAssertEqual(writes.map(ticks), [[1, 3, 6]])
        XCTAssertNil(library.mirror.off?[id])
    }
    func testANewerFinishElsewhereStaysOnceTheOldNotWatchedWasSent() async {
        library.mirror.items[id] = record(4, 0, offset: 0, ticked: [1, 2, 3])
        library.registerEpisodes(for: show, episodes: episodes)
        library.markWatched(item: show, episode: episodes[2], watched: false)
        await push(read: { [self.record(4, 0, offset: 0, ticked: [1, 2, 3])] }, sent: { _ in })
        library.markWatched(item: show, episode: episodes[4], watched: true)
        var writes: [StremioLibraryItem] = []
        await push(read: { [self.record(3, 2, offset: 0, ticked: [1, 2, 3])] }, sent: { writes.append($0) })
        XCTAssertEqual(writes.map(ticks), [[1, 2, 3, 5]])
    }

    // MARK: An answer without the title

    func testAnAnswerWithoutAKnownTitleIsNotWrittenOn() async {
        library.mirror.items[id] = record(4, 0, offset: 0, ticked: [1, 2, 3])
        library.registerEpisodes(for: show, episodes: episodes)
        library.mirror.noteOnAccount([id])
        library.markWatched(item: show, episode: episodes[4], watched: true)
        library.adoptProgress(show, video: video(6), position: 600, duration: 3000, next: false)
        library.markWatched(item: show, episode: episodes[0], watched: false)
        var writes: [StremioLibraryItem] = []
        let stateless = JSONValue.object(["_id": .string(id), "type": .string("series"), "name": .string("Made-up Show")])
        for answer in [[], [.null], [stateless], [.object(["_id": .string(id), "state": .null])]] as [[JSONValue]] {
            rows = answer
            await push(read: { [] }, sent: { writes.append($0) })
            XCTAssertEqual(writes, [])
            XCTAssertEqual(library.mirror.dirty[id]?.contains(.watched), true, "still to be sent")
        }
        rows = nil
        // The account has one more by now, and the title is saved there.
        var there = record(4, 1, offset: 0, ticked: [1, 2, 3, 4])
        (there.removed, there.temp) = (false, false)
        await push(read: { [there] }, sent: { writes.append($0) })
        XCTAssertEqual(writes.map(ticks), [[2, 3, 4, 5]])
        XCTAssertEqual(writes.map(\.removed), [false])
        XCTAssertNil(library.mirror.dirty[id])
    }
    func testATitleTheAccountDoesNotHaveIsStillSent() async {
        library.registerEpisodes(for: show, episodes: episodes)
        library.mirror.items[id] = nil
        library.add(show)
        var writes: [StremioLibraryItem] = []
        // Before the account has said what it has, nothing goes out.
        library.lastPull = .distantPast
        await push(read: { [] }, sent: { writes.append($0) })
        XCTAssertEqual(writes, [])
        library.lastPull = Date()
        await push(read: { [] }, sent: { writes.append($0) })
        XCTAssertEqual(writes.map(\.id), [id])
        XCTAssertNil(library.mirror.dirty[id])
        // From then on it is known to be there.
        library.remove(show)
        await push(read: { [] }, sent: { writes.append($0) })
        XCTAssertEqual(writes.count, 1)
        XCTAssertNotNil(library.mirror.dirty[id])
    }
    /// A library saved by an older version didn't note which titles the account has.
    func testATitleKnownFromAnOlderVersionIsNotWrittenOnEither() async {
        library.mirror.items[id] = record(4, 0, offset: 0, ticked: [1, 2, 3])
        library.registerEpisodes(for: show, episodes: episodes)
        var writes: [StremioLibraryItem] = []
        await withAccount(read: { [] }, sent: { writes.append($0) }) {
            library.markWatched(item: show, episode: episodes[4], watched: true)
            await library.flush()
        }
        XCTAssertEqual(writes, [])
        XCTAssertNotNil(library.mirror.dirty[id])
    }

    // MARK: Changed and sent while the account's library is being read

    /// Reads the library, with `change` made and sent before the answer is there. `account` starts as `record` and `other`.
    /// `fails`: the second reading doesn't get through.
    private func readDuring(_ start: StremioLibraryItem, other: StremioLibraryItem? = nil, fails: Bool = false, everyTime: Bool = false, change: @escaping @MainActor () -> Void) async {
        library.mirror.items[id] = start
        library.registerEpisodes(for: show, episodes: episodes)
        library.mirror.dirty[id] = nil
        var account = start
        (asked, old) = (0, [])
        whole = { n in
            if fails, n > 1 { throw URLError(.timedOut) }
            return [account] + (other.map { [$0] } ?? [])
        }
        meanwhile = { n in
            guard n == 1 || everyTime else { return }
            change()
            await self.library.flush()
        }
        defer { (whole, meanwhile) = (nil, nil) }
        await withAccount(read: { [account] }, sent: { account = $0 }) {
            await library.refresh(force: true)
            XCTAssertNil(library.mirror.dirty[id], "it was sent")
            shownAtOnce = library.mirror.items[id].map(ticks) ?? []
            // The second reading runs by itself.
            for _ in 0..<40 { try? await Task.sleep(for: .milliseconds(10)) }
        }
    }
    private var shownAtOnce: [Int] = []

    func testAnOldAnswerDoesNotTakeBackATickThatWasJustSent() async {
        await readDuring(record(2, 1, offset: 0, ticked: [1, 2])) { self.library.markWatched(item: self.show, episode: self.episodes[4], watched: true) }
        XCTAssertEqual(shownAtOnce, [1, 2, 5], "not for a moment either")
        XCTAssertTrue(library.isWatched(item: show, episode: episodes[4]))
        XCTAssertEqual(asked, 2, "asked once more")
    }
    func testAnOldAnswerDoesNotBringBackAnUntick() async {
        await readDuring(record(2, 1, offset: 0, ticked: [1, 2])) { self.library.markWatched(item: self.show, episode: self.episodes[0], watched: false) }
        XCTAssertEqual(shownAtOnce, [2])
        XCTAssertFalse(library.isWatched(item: show, episode: episodes[0]))
        XCTAssertEqual(library.mirror.watched[id], [video(2)])
    }
    func testAnOldAnswerDoesNotTakeAPlaceBack() async {
        await readDuring(record(2, 1, offset: 300_000, ticked: [1])) {
            self.library.adoptProgress(self.show, video: self.video(3), position: 900, duration: 3000, next: false)
        }
        XCTAssertEqual(library.mirror.items[id]?.state.videoID, video(3))
        XCTAssertEqual(library.mirror.items[id]?.state.timeOffset, 900_000)
    }
    func testATitleThatWasNotSentTakesTheAnswer() async {
        let other = "tt9998\(Int.random(in: 1000...9999))"
        var there = StremioLibraryItem(id: other, type: "movie", name: "Other", removed: false, temp: false, now: StremioDate.string(yesterday))
        there.state.timeOffset = 700_000
        await readDuring(record(2, 1, offset: 0, ticked: [1, 2]), other: there) { self.library.markWatched(item: self.show, episode: self.episodes[4], watched: true) }
        XCTAssertEqual(library.mirror.items[other]?.state.timeOffset, 700_000)
        library.mirror.take(other, from: StremioLibraryMirror())
        library.mirror.onAccount?.remove(other)
        // Nothing was sent: no second reading, and the answer counts.
        await readDuring(record(2, 1, offset: 0, ticked: [1, 2])) {}
        XCTAssertEqual(asked, 1)
    }
    func testASecondReadingThatFailsLeavesTheTick() async {
        await readDuring(record(2, 1, offset: 0, ticked: [1, 2]), fails: true) { self.library.markWatched(item: self.show, episode: self.episodes[4], watched: true) }
        XCTAssertEqual(asked, 2)
        XCTAssertEqual(library.mirror.watched[id], [video(1), video(2), video(5)])
        XCTAssertNil(library.lastSignature, "the next one reads it all")
    }
    func testItNeverGoesRound() async {
        var n = 0
        await readDuring(record(2, 1, offset: 0, ticked: [1, 2]), everyTime: true) {
            n += 1
            self.library.markWatched(item: self.show, episode: self.episodes[4], watched: n % 2 == 1)
        }
        XCTAssertEqual(asked, 2)
        XCTAssertEqual(library.mirror.watched[id], [video(1), video(2)])
    }
}
