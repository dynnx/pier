@testable import Harbor
import XCTest

/// A book in parts whose chapters begin again at I, from a book extension (BUG 315).
@MainActor
final class NovelPartsTVTests: XCTestCase {
    private func chapters(_ rows: String) throws -> [NovelChapter] {
        ForeignNovelSource.chapters(try JSONDecoder().decode(ForeignJSON.self, from: Data(rows.utf8)).array.compactMap(ForeignChapter.init))
    }

    func testThePartsTellTheChaptersApart() throws {
        let list = try chapters(#"[{"id":"a","title":"Chapter I","volume":"1","volumeTitle":"Book One"},{"id":"b","title":"Chapter I","volume":"2","volumeTitle":"Book Two"},{"id":"c","title":"Chapter I","volume":"3"},{"id":"d","title":"Book Two again","volumeTitle":"Book Two"},{"id":"e","title":"Epilogue"}]"#)
        XCTAssertEqual(list.map(\.name), ["Book One, Chapter I", "Book Two, Chapter I", "Volume 3, Chapter I", "Book Two again", "Epilogue"])
        XCTAssertEqual(list.map(\.title), ["Chapter I", "Chapter I", "Chapter I", "Book Two again", "Epilogue"])
    }
    func testOnePartForAllSaysNothing() throws {
        let list = try chapters(#"[{"id":"a","title":"Chapter I","volumeTitle":"The Book"},{"id":"b","title":"Chapter II","volumeTitle":"The Book"}]"#)
        XCTAssertEqual(list.map(\.name), ["Chapter I", "Chapter II"])
    }

    /// Parts called I and II: the letters are in every chapter's title (BUG 874).
    func testShortPartNamesAreShown() throws {
        let list = try chapters(#"[{"id":"a","title":"Chapter I","volumeTitle":"I"},{"id":"b","title":"Chapter II","volumeTitle":"I"},{"id":"c","title":"Chapter I","volumeTitle":"II"},{"id":"d","title":"Chapter II","volumeTitle":"II"}]"#)
        XCTAssertEqual(list.map(\.name), ["I, Chapter I", "I, Chapter II", "II, Chapter I", "II, Chapter II"])
    }
    func testOnlyWholeWordsAtTheStartCount() {
        func name(_ part: String?, _ title: String) -> String { NovelChapter(key: title, title: title, volume: part).name }
        XCTAssertEqual(name("Part I", "Part II: Snow"), "Part I, Part II: Snow")
        XCTAssertEqual(name("War", "Warsaw"), "War, Warsaw")
        XCTAssertEqual(name("Part One", "Part One: Snow"), "Part One: Snow")
        XCTAssertEqual(name("第一卷", "第一卷第1章"), "第一卷第1章")
        XCTAssertEqual(name(" ", "Chapter I"), "Chapter I")
    }
}
