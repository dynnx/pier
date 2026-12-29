import XCTest

/// BUG 595: a big old channel list was still being written when the new one came, and ended up over it.
@MainActor
final class OrderedSavesTests: XCTestCase {
    private let file = "ordered.json"
    private let big = (0..<60_000).map { "old \($0)" }
    private var disk: [String]? { Storage.load([String].self, from: file) }

    func testTheNewestStaysWhateverIsStillBeingWritten() async {
        let saves = OrderedSaves()
        for pause in [0, 1, 5, 20, 60] {
            saves.save(big, to: file)
            try? await Task.sleep(for: .milliseconds(pause))
            saves.save(["new"], to: file)
            await saves.finish()
            XCTAssertEqual(disk?.count, 1, "\(pause)")
        }
        for n in 0..<50 { saves.save(["\(n)"], to: file) }
        await saves.finish()
        XCTAssertEqual(disk, ["49"])
        saves.remove(file)
    }

    func testWhatIsTakenAwayDoesNotComeBack() async {
        let saves = OrderedSaves()
        for pause in [0, 1, 5, 20, 60] {
            saves.save(big, to: file)
            try? await Task.sleep(for: .milliseconds(pause))
            saves.remove(file)
            await saves.finish()
            XCTAssertNil(disk, "\(pause)")
        }
        saves.save(big, to: file)
        saves.remove(file)
        saves.save(["again"], to: file)
        await saves.finish()
        XCTAssertEqual(disk, ["again"])
        saves.remove(file)
    }
}
