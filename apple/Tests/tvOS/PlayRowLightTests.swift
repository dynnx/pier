import XCTest
@testable import Harbor

/// BUG 852: new sources come in above the lit one, and the light stays with it.
@MainActor
final class PlayRowLightTests: XCTestCase {
    private let light = PlayRowLight(), start = Date(timeIntervalSince1970: 1_800_000_000)
    private var lost: [String] = []
    private func at(_ seconds: Double) -> Date { start.addingTimeInterval(seconds) }
    private func move(_ from: String, _ to: String, _ seconds: Double) { light.set(from, false, at: at(seconds)); light.set(to, true, at: at(seconds)) }

    override func setUp() async throws {
        light.onLost = { [unowned self] in lost.append($0) }
        light.listed(["a", "b", "c"], at: at(0))
        light.set("a", true, at: at(1)); move("a", "b", 2); move("b", "c", 3)
        XCTAssertEqual(lost, [])
    }

    func testTheSystemLightsAnotherRow() {
        light.listed(["1", "2", "3", "4", "a", "b", "c"], at: at(10))
        move("c", "1", 10.05)
        XCTAssertEqual(lost, ["c"])
        // It gets the light back, and that isn't a loss for the other one.
        light.wanted = "c"; light.rowLeft("1", at: at(10.1)); light.set("c", true, at: at(10.2)); light.wanted = nil
        XCTAssertEqual(lost, ["c"]); XCTAssertEqual(light.id, "c")
    }
    func testANewRowRightBesideIt() {
        light.listed(["a", "b", "1", "c"], at: at(10))
        move("c", "1", 10.05)
        XCTAssertEqual(lost, ["c"])
    }
    /// BUG 866: the remote goes to a row that only just came. That is the viewer's move.
    func testAPressOntoANewRowCounts() {
        light.listed(["a", "b", "1", "c"], at: at(10))
        light.isPress = true
        move("c", "1", 10.05)
        XCTAssertEqual(lost, []); XCTAssertEqual(light.id, "1")
        // Not when it skips rows: then the system chose.
        light.listed(["1", "2", "3", "4", "5"], at: at(20)); move("1", "4", 20.05)
        XCTAssertEqual(lost, ["1"])
    }
    /// BUG 937: many rows come in steps. The system takes the light to one of an earlier step, right above the lit row.
    func testARowOfAnEarlierStepIsStillNew() {
        light.listed(["4", "a", "b", "c"], at: at(10)); light.isPress = true
        move("c", "b", 10.01); move("b", "a", 10.02)
        light.listed(["3", "4", "a", "b", "c"], at: at(10.03)); light.listed(["2", "3", "4", "a", "b", "c"], at: at(10.05))
        light.isPress = false; move("a", "4", 10.06)
        XCTAssertEqual(lost, ["a"])
        // The viewer's own press onto it counts, and long after the steps it is a row like the others.
        lost = []; light.isPress = true; move("4", "a", 10.07); move("a", "4", 10.08)
        XCTAssertEqual(lost, [])
        light.isPress = false; light.listed(["1", "2", "3", "4", "a", "b", "c"], at: at(20)); move("4", "3", 20.1)
        XCTAssertEqual(lost, [])
    }
    func testTheLitRowKeepsItsPlace() {
        XCTAssertNil(light.place(in: ["a", "b", "c"]))
        light.places = ["c": 0.7]
        XCTAssertEqual(light.place(in: ["1", "2", "a", "b", "c"])?.y, 0.7)
        XCTAssertNil(light.place(in: ["a", "b"]))
        // At the top: with new rows above it there is room for one of them, or Up goes to the filters.
        light.places = ["c": 0.02]
        XCTAssertEqual(light.place(in: ["1", "c"])?.y, 0.25)
        XCTAssertEqual(light.place(in: ["c", "1"])?.y, 0.02)
        light.places = ["c": 1]
        XCTAssertEqual(light.place(in: ["1", "c"])?.y, 0.8)
        // More rows on their way: it goes back to where it was, also when the list was a little off in between.
        light.held = ("c", 0.6)
        XCTAssertEqual(light.place(in: ["1", "c"])?.y, 0.6)
        light.held = ("a", 0.6)
        XCTAssertEqual(light.place(in: ["1", "c"])?.y, 0.8)
    }
    /// The list goes down by just what comes in above the lit row, in the same update as the new rows.
    func testTheListMovesWithTheNewRows() {
        let old = ["header:best", "row:a", "header:hd", "row:b", "header:sd", "row:c"]
        light.places = ["c": 0.6]; light.offset = 40; light.screen = 900
        light.heights = ["header:best": 70, "row:a": 120, "header:hd": 70, "row:b": 120, "row:c": 120]
        XCTAssertNil(light.offset(from: old, to: old + ["row:d"], in: ["a", "b", "c", "d"]), "nothing new above it")
        // Two new rows and a header, and the old best pick went below it.
        let new = ["header:best", "row:1", "header:4k", "row:2", "header:hd", "row:b", "header:sd", "row:c", "row:a"]
        XCTAssertEqual(light.offset(from: old, to: new, in: ["1", "2", "b", "c", "a"]) ?? 0, 40 + 120 + 70, accuracy: 0.01)
        light.spacing = 12
        XCTAssertEqual(light.offset(from: old, to: new, in: ["1", "2", "b", "c", "a"]) ?? 0, 40 + 120 + 70 + 24, accuracy: 0.01)
        // At the top there is room for one row above it.
        light.spacing = 0; light.places = ["c": 0.05]
        XCTAssertEqual(light.offset(from: old, to: new, in: ["1", "2", "b", "c", "a"]) ?? 0, 230 - 0.2 * 780, accuracy: 0.01)
    }
    func testManyNewRowsComeInSteps() {
        func group(_ id: String, _ rows: [String]) -> PlayPickerGroup {
            PlayPickerGroup(id: id, title: id, streams: rows.map { RankedStream.madeUp($0) })
        }
        let new = (0..<50).map { "n\($0)" }, all = [group("best", ["n0"]), group("4k", Array(new.dropFirst())), group("hd", ["a", "b"]), group("sd", ["z"])]
        var shown = [group("best", ["a"]), group("hd", ["b"])], counts: [Int] = []
        while shown != all, counts.count < 9 {
            shown = PlayPickerLine.step(from: shown, to: all, lit: "b", most: 20)
            counts.append(shown.flatMap(\.streams).count)
        }
        XCTAssertEqual(counts, [23, 43, 53]); XCTAssertEqual(shown, all)
        // The nearest first, and all at once when the lit row is above them.
        XCTAssertEqual(PlayPickerLine.step(from: [group("hd", ["b"])], to: all, lit: "b", most: 2).flatMap { $0.streams.map(\.id) }, ["n49", "a", "b", "z"])
        XCTAssertEqual(PlayPickerLine.step(from: [group("best", ["n0"])], to: all, lit: "n0"), all)
    }
    func testTheLitRowIsTakenAwayAndNothingIsLit() {
        light.listed((0..<40).map(String.init) + ["a", "b", "c"], at: at(10))
        light.rowLeft("c", at: at(10.05))
        XCTAssertEqual(lost, ["c"]); XCTAssertNil(light.id)
        // First gone, and only then another one is lit.
        lost = []; light.set("0", true, at: at(10.1))
        XCTAssertEqual(lost, ["c"])
    }
    /// BUG 937: on a busy device the light can be out for a while between the two rows, or go long after the last new row.
    func testTheSystemTakesItsTime() {
        light.listed(["1", "2", "3", "4", "a", "b", "c"], at: at(10))
        light.set("c", false, at: at(10.1)); light.set("2", true, at: at(11.2))
        XCTAssertEqual(lost, ["c"], "out for more than a second")
        lost = []; light.listed(["0", "1", "2", "3", "4", "a", "b", "c"], at: at(20)); move("2", "b", 21.6)
        XCTAssertEqual(lost, ["2"], "a jump well after the new rows")
    }
    func testThePressAfterwardsIsTheViewers() {
        // The light went to a filter while rows came in, and comes back on another row.
        light.listed(["1", "2", "a", "b", "c"], at: at(10)); light.set("c", false, at: at(10.5)); light.moved(byPress: true, upOrDown: true)
        light.set("1", true, at: at(11.5))
        XCTAssertEqual(lost, [])
        // From the menu it comes from the side, much later.
        light.listed(["0", "1", "2", "a", "b", "c"], at: at(20)); light.set("1", false, at: at(20.5)); light.moved(byPress: true, upOrDown: false)
        light.set("a", true, at: at(21.8)); XCTAssertEqual(lost, [])
        light.listed(["9", "0", "1", "2", "a", "b", "c"], at: at(30)); light.set("a", false, at: at(30.5)); light.set("0", true, at: at(40))
        XCTAssertEqual(lost, [])
    }

    func testTheViewerMovesAndIsLeftAlone() {
        light.listed(["1", "2", "3", "4", "a", "b", "c"], at: at(10))
        move("c", "b", 10.2); move("b", "a", 10.4); move("a", "4", 10.6)
        XCTAssertEqual(lost, [])
        // To a filter and back, to another row.
        light.set("4", false, at: at(20)); light.listed(["0", "1", "2", "3", "4", "a", "b", "c"], at: at(21)); light.set("0", true, at: at(21.5))
        XCTAssertEqual(lost, [])
    }
}

/// BUG 919: a page that was loading asks for the light until its button has it, unless the viewer moved the light meanwhile.
@MainActor
final class PageLightTests: XCTestCase {
    private var asked = 0
    private func bring(turns: Int = 30, moves: () -> Int = { 0 }, isThere: () -> Bool) async {
        await FocusKeeper.bring(turns: turns, pause: 1, moves: moves, isThere: isThere) { asked += 1 }
    }

    func testAsksUntilItIsThere() async {
        // The system's menu holds the light longer than the second the page asked before.
        await bring { asked == 25 }
        XCTAssertEqual(asked, 25)
    }
    func testNothingToDo() async { await bring { true }; XCTAssertEqual(asked, 0) }
    func testTheViewerDecides() async { await bring(moves: { asked < 3 ? 7 : 8 }) { false }; XCTAssertEqual(asked, 3) }
    func testItEnds() async { await bring(turns: 12) { false }; XCTAssertEqual(asked, 12) }
}

private extension RankedStream {
    static func madeUp(_ id: String) -> RankedStream {
        RankedStream(id: id, offer: StreamOffer(infoHash: String(repeating: "a", count: 40)), facts: ParsedStreamFacts(), score: 0, reasons: [],
                     tier: .p1080, titleLine: id, detailLine: "", addon: StreamAddonRef(id: "a", name: "Addon", transportUrl: "", priority: 0),
                     addonReturnIndex: 0, isCached: true)
    }
}
