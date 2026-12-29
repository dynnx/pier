@testable import Harbor
import XCTest

/// The examples every Pier app runs, from tools/parity/examples/books.json.
final class BookNamesTests: XCTestCase {
    private func rows(_ list: String) throws -> [LinkValue] {
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../tools/parity/examples/books.json").standardizedFileURL
        let all = try XCTUnwrap(LinkValue(data: Data(contentsOf: file)))
        guard case .array(let rows)? = all[list], !rows.isEmpty else { throw NSError(domain: "no \(list)", code: 1) }
        return rows
    }

    func testNames() throws {
        let all = try rows("names")
        XCTAssertGreaterThanOrEqual(all.count, 28)
        for row in all {
            let from = row["from"]?.string ?? "", item = row["item"]?.string ?? "", expected = row["book"]?.string
            let name = BookNames.Library(rawValue: from).flatMap { BookNames.shared($0, item: item, plugin: row["plugin"]?.string) }
            XCTAssertEqual(name, expected, "\(from) \(item)")
            guard let expected else { continue }
            let back = try XCTUnwrap(BookNames.parts(expected), expected)
            XCTAssertEqual(BookNames.shared(back.library, item: back.item, plugin: back.plugin), expected)
        }
    }

    func testPlaces() throws {
        func place(_ value: LinkValue?) -> BookNames.Place? { value?["p"]?.number.map { BookNames.Place(fraction: $0, at: value?["at"]?.number ?? 0) } }
        let all = try rows("places")
        XCTAssertGreaterThanOrEqual(all.count, 8)
        for row in all {
            XCTAssertEqual(BookNames.newer(try XCTUnwrap(place(row["incoming"])), than: place(row["held"])), place(row["after"]), row["name"]?.string ?? "")
        }
    }

    func testANameFromElsewhereIsCheckedToo() {
        for name in ["", "gutenberg:", "gutenberg:012", "server:42", "ln:royalroad", "ln:a:https://site.example/1", "archive:a/b", "gutenberg:1\n", "ln:x:fiction/1;session=abc"] {
            XCTAssertNil(BookNames.parts(name), name)
        }
    }
}
