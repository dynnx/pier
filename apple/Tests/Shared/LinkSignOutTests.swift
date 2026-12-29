@testable import Harbor
import XCTest

/// A sign-in ended on one device while the others keep theirs.
@MainActor
final class LinkSignOutTests: XCTestCase {
    private let start = 1_800_000_000_000.0, key = "key|trakt"
    private var held: LinkValue?

    private var table: LinkTable {
        var line = LinkLine(key: key, read: { self.held.map { [self.key: .string(String($0.data.count))] } ?? [:] },
                            write: { if let value = $0[self.key], !value.isNull { self.held = value } }, load: { _ in self.held })
        line.away = { _ in true }
        return LinkTable([line])
    }
    private func signedIn() -> LinkBook {
        let book = LinkBook()
        held = .string("mine")
        LinkSync.look(book, table, now: start)
        held = nil
        return book
    }
    private func reopened(_ book: LinkBook) -> LinkBook {
        return LinkBook(data: book.takeChanges(), now: start)
    }

    func testASignOutStays() {
        var book = signedIn()
        book.refuse(key)
        LinkSync.look(book, table, now: start + 1000)
        book = reopened(book)
        // What GitHub still holds, and then what another device made of it when it refreshed.
        for (n, sent) in ["mine", "refreshed"].enumerated() {
            LinkSync.merge(book, table, [key: LinkItem(at: start + 5000 * Double(n + 1), v: .string(sent))], now: start + 20_000)
            XCTAssertNil(held, sent)
        }
        XCTAssertEqual(book.items[key]?.at, start + 10_000)
        XCTAssertEqual(book.items[key]?.v, .string(""), "a sign-out never signs the others out")
        XCTAssertTrue(LinkSync.pick(book, table, theirs: [:]) { _ in true }.items.isEmpty)
    }

    func testSigningInAgainCountsAndHearsOfTheOthersAgain() {
        var book = signedIn()
        book.refuse(key)
        LinkSync.look(book, table, now: start + 1000)
        held = .string("again and longer")
        LinkSync.look(book, table, now: start + 2000)
        XCTAssertEqual(LinkSync.pick(book, table, theirs: [key: start]) { _ in true }.items[key]?.v, .string("again and longer"))
        book = reopened(book)
        LinkSync.merge(book, table, [key: LinkItem(at: start + 9000, v: .string("refreshed"))], now: start + 9000)
        XCTAssertEqual(held, .string("refreshed"))
    }

    /// Only a sign-out by hand is kept: a session that broke comes back from the others.
    func testASessionThatBrokeComesBack() {
        let book = signedIn()
        LinkSync.look(book, table, now: start + 1000)
        LinkSync.merge(book, table, [key: LinkItem(at: start + 5000, v: .string("newer"))], now: start + 5000)
        XCTAssertEqual(held, .string("newer"))
    }
}
