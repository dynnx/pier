@testable import Harbor
import XCTest

/// What a slow source finally brings opens only where it was asked for, and over nothing else (BUG 259).
@MainActor
final class LateReaderTests: XCTestCase {
    private var wasPast = false
    override func setUp() async throws { wasPast = AppGates.isPastGates; AppGates.isPastGates = true; PlayerPresenter.shared.dismiss() }
    override func tearDown() async throws { AppGates.isPastGates = wasPast; PlayerPresenter.shared.dismiss() }

    private func entry() -> MangaProgressEntry {
        MangaProgressEntry(id: MangaID.qualify("test-late", "1"), title: "Made-up", cover: nil, chapterID: "c1", chapterNumber: "1", chapterLabel: "Ch. 1",
                           page: 3, totalPages: 20, updatedAt: Date())
    }
    /// What opened: the reader, or the title's page.
    private func resume(_ chapters: [MangaChapter]?, meanwhile: @escaping @MainActor (BookOpening) -> Void) async throws -> [String] {
        let state = BookOpening(), entry = entry()
        var opened: [String] = []
        state.run(entry.id) {
            try await ReadingItem.resume(entry, chapters: { _ in
                // As a source that doesn't notice that nobody waits any more.
                await Task.detached { try? await Task.sleep(for: .milliseconds(120)) }.value
                guard let chapters else { throw URLError(.timedOut) }
                return chapters
            }, read: { _ in opened.append("reader") }, page: { _ in opened.append("page") })
        }
        XCTAssertEqual(state.id, entry.id)
        try await Task.sleep(for: .milliseconds(30))
        meanwhile(state)
        try await Task.sleep(for: .milliseconds(250))
        XCTAssertFalse(state.isBusy); XCTAssertNil(state.id); XCTAssertNil(state.problem)
        return opened
    }

    func testOnlyWhereItWasAskedFor() async throws {
        let chapters = [MangaChapter(id: "c1", number: "1", pages: 20, language: "en")]
        for answer in [chapters, nil] {
            let kind = answer == nil ? "page" : "reader"
            var opened = try await resume(answer) { _ in }
            XCTAssertEqual(opened, [kind])
            opened = try await resume(answer) { $0.cancel() }
            XCTAssertEqual(opened, [], "the page was left")
            opened = try await resume(answer) { _ in PlayerPresenter.shared.play(PlaybackRequest(url: URL(string: "http://127.0.0.1:9/a.mp4")!, title: "Film")) }
            XCTAssertEqual(opened, [], "a film plays")
            PlayerPresenter.shared.dismiss()
            opened = try await resume(answer) { _ in AppGates.isPastGates = false }
            XCTAssertEqual(opened, [], "somebody else is being chosen")
            AppGates.isPastGates = true
        }
    }

    /// Marking an audiobook as finished opens nothing, and is done also when its page is left.
    func testWhatOpensNothingIsFinished() async throws {
        let state = BookOpening()
        var isDone = false
        state.run(opens: false) { try await Task.sleep(for: .milliseconds(60)); isDone = true }
        state.cancel()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(isDone); XCTAssertFalse(state.isBusy)
    }

    /// Asked for again at once after leaving: the first answer changes nothing for the second.
    func testAskedAgain() async throws {
        let state = BookOpening()
        state.run("1") { await Task.detached { try? await Task.sleep(for: .milliseconds(60)) }.value }
        state.cancel()
        state.run("2") { try await Task.sleep(for: .milliseconds(200)) }
        try await Task.sleep(for: .milliseconds(110))
        XCTAssertEqual(state.id, "2")
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertNil(state.id)
    }
}
