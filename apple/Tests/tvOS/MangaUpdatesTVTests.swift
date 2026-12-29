@testable import Harbor
import XCTest

/// Looking for new chapters on the Apple TV.
@MainActor
final class MangaUpdatesTVTests: XCTestCase {
    private var updates: MangaUpdates { .shared }
    private var before = "", made = ""

    override func setUp() async throws {
        before = AppSettings.shared.activeProfileID
        made = AppSettings.shared.addProfile(name: "Test chapters").id
        AppSettings.shared.switchProfile(to: made)
        try await Task.sleep(for: .milliseconds(150))
    }
    override func tearDown() async throws {
        AppSettings.shared.switchProfile(to: before)
        AppSettings.shared.deleteProfile(id: made)
    }
    private func manga(_ n: Int) -> MangaSummary { MangaSummary(id: MangaID.qualify("test-new", "\(n)"), title: "Made-up \(n)", cover: nil) }
    private func list(_ n: Int, _ language: String = "en") -> [MangaChapter] { (1...n).map { MangaChapter(id: "\(language)\($0)", number: "\($0)", pages: 20, language: language) } }

    private actor Asked {
        var ids: [String] = []
        func add(_ id: String) { ids.append(id) }
        func take() -> [String] { defer { ids = [] }; return ids }
    }

    /// The page is left while the second four are being asked (BUG 257).
    func testALookThatWasCutShortGoesOn() async throws {
        let titles = (1...10).map(manga), asked = Asked(), chapters = list(3)
        XCTAssertNil(updates.checkedAt)
        let slow = Set(titles[4..<8].map(\.id))
        let look = Task {
            await updates.check(titles) { one in
                await asked.add(one.id)
                if slow.contains(one.id) { do { try await Task.sleep(for: .seconds(20)) } catch { return nil } }
                return chapters
            }
        }
        var waits = 0
        while await asked.ids.count < 8, waits < 200 { waits += 1; try await Task.sleep(for: .milliseconds(10)) }
        look.cancel()
        await look.value
        XCTAssertNil(updates.checkedAt, "not all were asked")
        _ = await asked.take()
        await updates.check(titles) { await asked.add($0.id); return chapters }
        let rest = await asked.take()
        XCTAssertEqual(Set(rest), Set(titles[4...].map(\.id)))
        XCTAssertNotNil(updates.checkedAt)
        // One that is asked anew asks all.
        await updates.check(titles) { await asked.add($0.id); return chapters }
        let all = await asked.take()
        XCTAssertEqual(all.count, 10)
    }
    /// Another chapter language is another list: its old chapters aren't news, and its next one is, also below the old mark (BUG 260).
    func testAnotherLanguageStartsOver() async {
        let title = manga(77)
        func news(_ chapters: [MangaChapter]) async -> [String] {
            await updates.check([title]) { _ in chapters }
            return updates.found(title.id).compactMap(\.number)
        }
        func told(_ chapters: [MangaChapter], _ expected: [String], _ line: UInt = #line) async {
            let got = await news(chapters)
            XCTAssertEqual(got, expected, line: line)
        }
        await told(list(50, "en"), [])
        await told(list(80, "es"), [])
        await told(list(81, "es"), ["81"])
        await told(list(51, "en"), [])
        await told(list(52, "en"), ["52"])
        // A list that begins to mix languages, and one that stops again.
        await told(list(53, "en") + list(200, "es"), ["52", "53"])
        await told(list(53, "en") + list(201, "es"), ["52", "53", "201"])
        await told(list(53, "en"), [])
        await told(list(54, "en"), ["54"])
    }
    func testWithoutAConnectionItIsAskedAgain() async {
        await updates.check((1...3).map(manga)) { _ in nil }
        XCTAssertNil(updates.checkedAt)
    }
}
