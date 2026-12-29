import XCTest

/// BUG 874: how a chapter of a book in parts is called. A part's name is left out only where the title begins with it.
final class NovelNameTests: XCTestCase {
    private func names(_ volume: String?, _ titles: String...) -> [String] { titles.map { NovelChapter(key: $0, title: $0, volume: volume).name } }

    func testShortPartNames() {
        XCTAssertEqual(names("I", "Chapter I", "Chapter II", "I", "I. The storm"), ["I, Chapter I", "I, Chapter II", "I, I", "I, I. The storm"])
        XCTAssertEqual(names("II", "Chapter I", "Chapter II"), ["II, Chapter I", "II, Chapter II"])
        XCTAssertEqual(names("A", "Chapter I", "A New Hope"), ["A, Chapter I", "A, A New Hope"])
        XCTAssertEqual(names("1", "Chapter 1", "1"), ["1, Chapter 1", "1, 1"])
    }
    func testOnlyWholeWordsAtTheStartCount() {
        XCTAssertEqual(names("Part I", "Part II: Snow", "The end of Part I", "Chapter I"), ["Part I, Part II: Snow", "Part I, The end of Part I", "Part I, Chapter I"])
        XCTAssertEqual(names("Volume 1", "Volume 10"), ["Volume 1, Volume 10"])
        XCTAssertEqual(names("War", "Warsaw"), ["War, Warsaw"])
    }
    func testATitleThatBeginsWithItsPartStaysAlone() {
        XCTAssertEqual(names("Part I", "Part I", "part i: Snow", "Part I, Chapter I"), ["Part I", "part i: Snow", "Part I, Chapter I"])
        XCTAssertEqual(names("Part One", "Part One: Snow"), ["Part One: Snow"])
        XCTAssertEqual(names("The War", "The War ends"), ["The War ends"])
        XCTAssertEqual(names("第一卷", "第一卷第1章"), ["第一卷第1章"])
    }
    func testWithoutAPart() {
        XCTAssertEqual(names(nil, "Chapter I"), ["Chapter I"])
        XCTAssertEqual(names(" ", "Chapter I"), ["Chapter I"])
    }
}
