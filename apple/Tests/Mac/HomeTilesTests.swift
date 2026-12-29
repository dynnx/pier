import XCTest

/// Tiles and tile fields of a newer Pier stay on Home's list and go out as they came (BUG 735). The same cases as the desktop's
/// `tests/home-tiles.test.ts` and `tests/cloud-home-layout.test.ts`.
@MainActor
final class HomeTilesTests: XCTestCase {
    static func json(_ text: String) -> LinkValue { LinkValue(data: Data(text.utf8))! }
    static let newer = json("""
    [{"id":"n1","kind":"clock","size":"tall","zones":["Paris"]},
     {"id":"b","kind":"banner","size":"full","source":"picks","look":"tall"},
     {"id":"r","kind":"row","size":"quarter","source":"tmdb-popular-movies","tint":{"from":"#000"}},
     {"id":"n2","kind":"games","size":"half","source":"mine"},
     {"id":"c","kind":"continue","size":"full"}]
    """)
    static func ids(_ value: LinkValue?) -> [String] { (value?.array ?? []).map { $0["id"]?.string ?? "?" } }

    private let saved = HomeTiles.Saved(newer)
    private func order(_ next: [HomeTile]) -> [String] { Self.ids(saved.editing(next).shared) }

    func testTilesOfANewerAppStayInTheirPlace() {
        let shown = saved.shown
        XCTAssertEqual(shown.map(\.id), ["b", "r", "c"], "they are not shown")
        XCTAssertEqual(saved.editing(shown), saved)
        XCTAssertEqual(saved.shared, Self.newer)
        XCTAssertEqual(order(HomeTiles.move(shown, "c", to: 0)), ["c", "n1", "b", "r", "n2"])
        XCTAssertEqual(order(HomeTiles.move(shown, "b", to: 2)), ["n1", "r", "n2", "c", "b"])
        XCTAssertEqual(order(HomeTiles.remove(shown, "r")), ["n1", "b", "n2", "c"])
        XCTAssertEqual(order([]), ["n1", "n2"])
        let added = HomeTiles.add(shown, HomeTile.Choice(.page, "manga"))
        XCTAssertEqual(order(added.tiles), ["n1", "b", added.id!, "r", "n2", "c"])
        let after = saved.editing(HomeTiles.move(shown, "c", to: 0))
        XCTAssertEqual(after.shown.map(\.id), ["c", "b", "r"], "what is shown is what somebody made")
        XCTAssertEqual(after.list[1], Self.newer.array![0])
    }

    func testATileMovedStepByStepLeavesThemWhereTheyStood() {
        func steps(_ start: String, _ id: String, _ by: Int, _ times: Int) -> [String] {
            var saved = HomeTiles.Saved(.array(start.map { .object(["id": .string("\($0)"), "kind": .string($0 == "Z" ? "clock" : "continue")]) }))
            return (0..<times).map { _ in
                saved = saved.editing(HomeTiles.move(saved.shown, id, to: saved.shown.firstIndex { $0.id == id }! + by))
                return Self.ids(saved.shared).joined()
            }
        }
        XCTAssertEqual(steps("aZbcd", "a", 1, 3), ["bZacd", "bZcad", "bZcda"])
        XCTAssertEqual(steps("aZcb", "a", 1, 2), ["cZab", "cZba"])
        XCTAssertEqual(steps("aZbcd", "d", -1, 3), ["aZbdc", "aZdbc", "dZabc"])
        XCTAssertEqual(steps("aZb", "a", 1, 1), ["bZa"])
    }

    func testAChangedTileKeepsWhatElseItHas() {
        let was = Self.newer.array![2].object!
        let named = saved.editing(HomeTiles.rename(saved.shown, "r", "Mine"))
        XCTAssertEqual(named.list[2], .object(was.merging(["name": .string("Mine")]) { $1 }))
        let back = named.editing(HomeTiles.resize(HomeTiles.rename(named.shown, "r", ""), "r", .third))
        XCTAssertEqual(back.list[2], .object(was.merging(["size": .string("third")]) { $1 }))
        let looked = saved.editing(HomeTiles.look(HomeTiles.look(saved.shown, "b", .slim), "r", .wide))
        XCTAssertEqual([looked.list[1]["look"], looked.list[2]["look"], looked.list[2]["size"]], [.string("slim"), .string("wide"), .string("quarter")])
        let other = saved.editing(HomeTiles.swap(saved.shown, "r", HomeTile.Choice(.continue)))
        XCTAssertEqual(other.list[2], Self.json(#"{"id":"r","kind":"continue","size":"full"}"#), "another tile starts anew")
    }

    func testANewTileGetsAnIdOfItsOwn() {
        let made = HomeTiles.Saved(Self.json(#"[{"id":"t1","kind":"clock"}]"#)).editing([HomeTile(id: "t1", kind: .continue)])
        XCTAssertEqual(made.list.count, 2)
        XCTAssertEqual(Set(Self.ids(made.shared)).count, 2)
        XCTAssertEqual(made.editing(made.shown), made)
    }

    func testOnlyTilesWithoutAnAddressTravel() {
        let odd = HomeTiles.Saved(Self.json(#"[{"id":"x","kind":"clock","picture":{"at":"https://example.com/key.png"}},"row",null,{"id":"c","kind":"continue"}]"#))
        XCTAssertEqual(Self.ids(odd.shared), ["c"])
        XCTAssertNil(HomeTiles.Saved(Self.json(#"[{"id":"x","kind":"row","source":"https://example.com/a"}]"#)).shared)
        XCTAssertEqual(HomeTiles.Saved().taking(.array(odd.list)).list, [Self.json(#"{"id":"c","kind":"continue"}"#)])
    }

    func testTheIPhoneKeepsAndSendsThem() {
        let name = "pier.mac-tests.home-tiles", d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        defer { d.removePersistentDomain(forName: name) }
        let store = HomeRailsStore(d), line = HomeTilesLine.line(store), key = "key|home|tiles"
        XCTAssertNil(line.read()?[key])
        line.write([key: Self.newer])
        XCTAssertEqual(store.tiles.map(\.id), ["b", "r", "c"])
        XCTAssertEqual(line.read()?[key], Self.newer)
        XCTAssertEqual(HomeRailsStore(d).savedTiles, store.savedTiles, "also after a new start")
        line.write([key: .string("no list")])
        XCTAssertEqual(line.read()?[key], Self.newer)

        let undo = store.savedTiles
        store.tiles.removeAll { $0.id == "r" }
        XCTAssertEqual(Self.ids(line.read()?[key]), ["n1", "b", "n2", "c"])
        XCTAssertEqual(HomeRailsStore(d).savedTiles, store.savedTiles)
        store.savedTiles = undo
        XCTAssertEqual(line.read()?[key], Self.newer, "undo gives the whole tile back")

        let fewer = LinkValue.array(Array(Self.newer.array!.dropFirst(2)))
        line.write([key: fewer])
        XCTAssertEqual(line.read()?[key], fewer, "what another device took off is gone")
        XCTAssertEqual(store.tiles.map(\.id), ["r", "c"])
        line.write([key: .null])
        XCTAssertNil(line.read()?[key])
        XCTAssertTrue(HomeRailsStore(d).savedTiles.list.isEmpty)
    }

    func testTheAppleTVKeepsAndSendsThem() {
        AppSettings.texts = [:]
        defer { AppSettings.texts = [:] }
        XCTAssertTrue(HomeTileStore.syncValue.isNull)
        HomeTileStore.applySynced(Self.newer)
        XCTAssertEqual(HomeTileStore.tiles.map(\.id), ["b", "r", "c"])
        XCTAssertEqual(HomeTileStore.syncValue, Self.newer)
        HomeTileStore.applySynced(.string("no list"))
        XCTAssertEqual(HomeTileStore.syncValue, Self.newer)

        let undo = HomeTileStore.saved
        HomeTileStore.tiles = HomeTiles.resize(HomeTiles.move(HomeTileStore.tiles, "r", to: 0), "r", .half)
        XCTAssertEqual(Self.ids(HomeTileStore.syncValue), ["n1", "r", "b", "n2", "c"])
        XCTAssertEqual(HomeTileStore.syncValue.array?[1]["tint"], Self.newer.array![2]["tint"], "a changed tile keeps its other fields")
        HomeTileStore.tiles = []
        XCTAssertEqual(Self.ids(HomeTileStore.syncValue), ["n1", "n2"])
        HomeTileStore.saved = undo
        XCTAssertEqual(HomeTileStore.syncValue, Self.newer, "undo gives everything back")

        HomeTileStore.applySynced(.array(Array(Self.newer.array!.dropFirst(2)) + [Self.json(#"{"id":"x","kind":"clock","picture":"https://example.com/key.png"}"#)]))
        XCTAssertEqual(Self.ids(HomeTileStore.syncValue), ["r", "n2", "c"], "what another device took off is gone, and an address stays out")
        HomeTileStore.applySynced(.null)
        XCTAssertTrue(HomeTileStore.syncValue.isNull)
        XCTAssertEqual(AppSettings.shared[.homeTiles], "")
    }
}
