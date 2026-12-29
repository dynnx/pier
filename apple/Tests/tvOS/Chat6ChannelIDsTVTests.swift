@testable import Harbor
import XCTest

/// Separate tester, BUG 236: lists that change more than one thing at a time.
final class Chat6ChannelIDsTVTests: XCTestCase {
    private typealias IDs = IPTVChannelIDs

    /// Made by the app's own parser.
    private func list(_ rows: [(id: String, name: String, url: String)]) -> IDs.Numbered {
        var parser = M3UParser(playlistID: "pl-6")
        parser.consume(Data(("#EXTM3U\n" + rows.map { "#EXTINF:-1 tvg-id=\"\($0.id)\",\($0.name)\n\($0.url)\n" }.joined()).utf8))
        parser.finish()
        return IDs.number(parser.drain())
    }
    private func saved(_ list: IDs.Numbered, _ row: Int) -> (String, IDs.Saved) {
        (list.channels[row].id, IDs.Saved(name: list.channels[row].name, url: list.channels[row].url))
    }

    /// Many providers put a new key in every address at each download. That alone moves nothing.
    func testNewAddressesForAllMoveNothing() {
        let rows = [("cnn.us", "CNN"), ("cnn.us", "CNN 4K"), ("", "Local"), ("", "Local")]
        let before = list(rows.enumerated().map { ($1.0, $1.1, "http://tv.example/key1/\($0)") })
        let after = list(rows.enumerated().map { ($1.0, $1.1, "http://tv.example/key2/\($0)") })
        XCTAssertEqual(before.channels.map(\.id), after.channels.map(\.id))
        XCTAssertEqual(Set(before.channels.map(\.id)).count, 4)
        let all = Dictionary(uniqueKeysWithValues: rows.indices.map { saved(before, $0) })
        XCTAssertEqual(IDs.renames(all, in: after, isSame: false), [:])
    }

    /// Two of the same name change places: both stars go with their addresses, and neither is lost.
    func testTwoOfOneNameChangePlaces() {
        let a = ("local.us", "Local", "http://tv.example/a"), b = ("local.us", "Local", "http://tv.example/b")
        let before = list([a, b]), after = list([b, a])
        let first = saved(before, 0), second = saved(before, 1)
        let new = IDs.renames([first.0: first.1, second.0: second.1], in: after, isSame: false)
        let moved = IDs.renamed([first.0, second.0], new)
        XCTAssertEqual(moved.count, 2)
        XCTAssertEqual(moved.map { id in after.channels.first { $0.id == id }?.url }, [a.2, b.2])
    }

    /// The channel is missing from one download and there again in the next.
    func testAChannelThatIsAwayForOneDownloadComesBack() {
        let cnn = ("cnn.us", "CNN", "http://tv.example/c"), sd = ("cnn.us", "CNN SD", "http://tv.example/s"), fox = ("fox.us", "Fox", "http://tv.example/f")
        let before = list([fox, cnn, sd]), star = saved(before, 1)
        XCTAssertEqual(IDs.renames([star.0: star.1], in: list([fox, sd]), isSame: false), [:], "it isn't put on the SD one")
        let again = list([sd, fox, cnn])
        XCTAssertEqual(IDs.renames([star.0: star.1], in: again, isSame: false), [:])
        XCTAssertEqual(again.channels.first { $0.id == star.0 }?.name, "CNN")
    }
}
