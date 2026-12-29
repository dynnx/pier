@testable import Harbor
import XCTest

/// A book in parts whose chapters begin again at I, from a book extension (BUG 315).
@MainActor
final class NovelPartsTests: XCTestCase {
    private func chapters(_ rows: String) throws -> [NovelChapter] {
        ForeignNovelSource.chapters(try JSONDecoder().decode(ForeignJSON.self, from: Data(rows.utf8)).array.compactMap(ForeignChapter.init))
    }

    func testThePartsTellTheChaptersApart() throws {
        let list = try chapters(#"[{"id":"a","title":"Chapter I","volume":"1","volumeTitle":"Book One"},{"id":"b","title":"Chapter I","volume":"2","volumeTitle":"Book Two"},{"id":"c","title":"Chapter I","volume":"3"},{"id":"d","title":"Book Two again","volumeTitle":"Book Two"},{"id":"e","title":"Epilogue"}]"#)
        XCTAssertEqual(list.map(\.name), ["Book One, Chapter I", "Book Two, Chapter I", "Volume 3, Chapter I", "Book Two again", "Epilogue"])
        XCTAssertEqual(list.map(\.title), ["Chapter I", "Chapter I", "Chapter I", "Book Two again", "Epilogue"])
    }
    /// Parts called I and II: the letters are in every chapter's title (BUG 874).
    func testShortPartNamesAreShown() throws {
        let list = try chapters(#"[{"id":"a","title":"Chapter I","volumeTitle":"I"},{"id":"b","title":"Chapter II","volumeTitle":"I"},{"id":"c","title":"Chapter I","volumeTitle":"II"},{"id":"d","title":"Chapter II","volumeTitle":"II"}]"#)
        XCTAssertEqual(list.map(\.name), ["I, Chapter I", "I, Chapter II", "II, Chapter I", "II, Chapter II"])
    }
    func testOnePartForAllSaysNothing() throws {
        let list = try chapters(#"[{"id":"a","title":"Chapter I","volumeTitle":"The Book"},{"id":"b","title":"Chapter II","volumeTitle":"The Book"}]"#)
        XCTAssertEqual(list.map(\.name), ["Chapter I", "Chapter II"])
    }
}

/// A chapter that takes its time, with the bars hidden: there was no way out of the book until it came (BUG 943).
@MainActor
final class SlowChapterTests: XCTestCase {
    private struct Slow: NovelSource {
        let id = "slow-test", name = "Slow"
        func popular(page: Int) async throws -> [NovelSummary] { [] }
        func search(_ query: String, page: Int) async throws -> [NovelSummary] { [] }
        func detail(_ novel: NovelSummary) async throws -> NovelSummary { novel }
        func chapters(_ novel: NovelSummary) async throws -> [NovelChapter] { (1...3).map { NovelChapter(key: "\($0)", title: "Chapter \($0)") } }
        func content(_ chapter: NovelChapter, of novel: NovelSummary) async throws -> NovelContent {
            if chapter.key == "2" { try await Task.sleep(for: .seconds(4)) }
            return .text("Words of chapter \(chapter.key).")
        }
    }

    func testTheBarsComeWhileAChapterTakesLong() async throws {
        NovelSources.shared.register(Slow())
        defer { NovelSources.shared.remove("slow-test") }
        let novel = NovelSummary(sourceId: "slow-test", key: "made-up", title: "Made up")
        let model = BookReaderModel(book: .novel(novel))
        defer { model.close(); BookStore.shared.remove(novel.id) }
        func wait(_ what: String, _ isSo: () -> Bool) async throws {
            for _ in 0..<200 { if isSo() { return }; try await Task.sleep(for: .milliseconds(50)) }
            XCTFail(what)
        }
        await model.start()
        try await wait("the first chapter") { !model.isLoading }
        XCTAssertFalse(model.isSlow)
        model.show(1)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(model.isLoading); XCTAssertFalse(model.isSlow, "a quick one doesn't make them blink")
        try await wait("the bars") { model.isSlow }
        XCTAssertTrue(model.isLoading)
        try await wait("the second chapter") { !model.isLoading }
        XCTAssertNil(model.error); XCTAssertFalse(model.isSlow, "and they go with it")
        // Turned on before it was there.
        model.show(1); model.show(2)
        try await wait("the third chapter") { !model.isLoading }
        try await Task.sleep(for: .milliseconds(1300))
        XCTAssertFalse(model.isSlow)
    }
}
