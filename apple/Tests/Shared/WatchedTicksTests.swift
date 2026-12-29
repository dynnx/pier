@testable import Harbor
import XCTest

/// The examples every Pier app runs, from tools/parity/examples.
final class WatchedTicksTests: XCTestCase {
    private func examples() throws -> LinkValue {
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../tools/parity/examples/seen.json").standardizedFileURL
        return try XCTUnwrap(LinkValue(data: Data(contentsOf: file)))
    }
    private func each(_ list: String, _ body: (LinkValue, String) -> Void) throws {
        guard case .array(let rows)? = try examples()[list] else { return XCTFail("no \(list)") }
        XCTAssertFalse(rows.isEmpty)
        for row in rows { body(row, row["name"]?.string ?? row["video"]?.string ?? "") }
    }
    private func ticks(_ value: LinkValue?) -> WatchedTicks.Ticks { (value?.object ?? [:]).compactMapValues(\.number) }
    private func shelf(_ value: LinkValue?) -> WatchedTicks.Shelf { (value?.object ?? [:]).mapValues { ticks($0) } }
    private func texts(_ value: LinkValue?) -> [String] {
        guard case .array(let rows)? = value else { return [] }
        return rows.compactMap(\.string)
    }

    func testJoining() throws {
        try each("join") { row, name in
            XCTAssertEqual(WatchedTicks.join(ticks(row["a"]), ticks(row["b"])), ticks(row["expected"]), name)
            XCTAssertEqual(WatchedTicks.join(ticks(row["b"]), ticks(row["a"])), ticks(row["expected"]), name)
        }
    }

    func testPlaces() throws {
        try each("videos") { row, name in
            let place = WatchedTicks.place(of: name)
            XCTAssertEqual(place?.key, row["key"]?.string, name)
            XCTAssertEqual(place?.episode, row["episode"]?.string, name)
            if let place { XCTAssertEqual(WatchedTicks.video(place.key, place.episode).flatMap(WatchedTicks.place(of:))?.key, place.key, name) }
        }
    }

    func testTimesOfChanges() throws {
        try each("changes") { row, name in
            XCTAssertEqual(WatchedTicks.changed(from: row["held"]?.number, now: row["now"]?.number ?? 0), row["expected"]?.number, name)
        }
    }

    func testStores() throws {
        let now = try XCTUnwrap(try examples()["now"]?.number)
        try each("stores") { row, name in
            XCTAssertEqual(WatchedTicks.stamped(shelf(row["known"]), watched: texts(row["watched"]), unticked: texts(row["unticked"]), now: now,
                                                first: row["first"] == .bool(true)), shelf(row["expected"]), name)
        }
    }

    func testRounds() throws {
        try each("rounds") { row, name in
            var file = (row["file"]?.object ?? [:]).mapValues { $0["v"] ?? .null }
            let round = WatchedTicks.round(file, shelf(row["local"]))
            let expected = row["news"]?.object ?? [:]
            XCTAssertEqual(round.news.mapValues(\.value), expected.mapValues { $0["v"] ?? .null }, name)
            XCTAssertEqual(round.news.mapValues(\.at), expected.compactMapValues { $0["at"]?.number }, name)
            XCTAssertEqual(round.local, shelf(row["localAfter"]), name)
            XCTAssertEqual(round.stopped, row["stopped"] == .bool(true), name)
            // A second round finds nothing left to do.
            file.merge(round.news.mapValues(\.value)) { $1 }
            XCTAssertTrue(WatchedTicks.round(file, round.local).news.isEmpty, name)
        }
    }

    // MARK: In a file

    @MainActor func testAnOlderTickStillGoesIntoTheFile() throws {
        var file = try CloudFile(Data(#"{"format":"harbor-sync","v":1,"items":{"seen|tt1|1":{"at":90000,"v":{"e":{"1":90},"by":"later"}},"new|thing":{"at":5,"v":7}}}"#.utf8))
        let round = file.join(["seen|tt1|1": ["2": 40]], now: 100_000)
        XCTAssertEqual(round.local, ["seen|tt1|1": ["1": 90, "2": 40]])
        XCTAssertEqual(file.items["seen|tt1|1"]?["v"], .object(["e": .object(["1": .number(90), "2": .number(40)]), "by": .string("later")]))
        XCTAssertEqual(file.items["new|thing"]?["v"], .number(7))
        let held = file
        _ = file.join(round.local, now: 100_000)
        XCTAssertEqual(file, held)
    }

    /// The oldest go from the file only, and the file then stays as it is.
    @MainActor func testAFullFileKeepsTheNewest() {
        let here = WatchedTicks.Shelf(uniqueKeysWithValues: (1...5).map { ("seen|tt\($0)", ["0": Double($0 * 10)]) })
        var file = CloudFile()
        let round = file.join(here, now: 100_000, max: 3)
        XCTAssertEqual(round.local, here)
        XCTAssertEqual(Set(file.items.keys), ["seen|tt3", "seen|tt4", "seen|tt5"])
        let held = file
        _ = file.join(round.local, now: 100_000, max: 3)
        XCTAssertEqual(file, held)
    }
}

@MainActor
final class LongListTests: XCTestCase {
    func testAFullListRemovesNothing() {
        let held = Array(1...620), sent = [900] + Array(1...499)
        XCTAssertEqual(LinkSync.list(sent, held: held, cut: sent.count >= LinkSync.listMax, id: { $0 }), sent + Array(500...620))
        // A shorter one is all there is, but for what never went out.
        XCTAssertEqual(LinkSync.list([1, 2], held: held, cut: false, id: { $0 }), [1, 2] + Array(501...620))
        XCTAssertEqual(LinkSync.list([1, 2], held: Array(1...500), cut: false, id: { $0 }), [1, 2])
    }
}
