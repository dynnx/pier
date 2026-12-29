@testable import Harbor
import XCTest

final class SharedBookNamesTests: XCTestCase {
    private func addon(_ id: String, format: String = "lnreader") -> ForeignAddon {
        ForeignAddon(entry: ForeignEntry(format: format, id: id, name: "Test", version: "1", lang: [], types: [], animeOnly: false, nsfw: false, fields: []), fields: [])
    }
    private func book(_ library: FreeLibrary, _ item: String) -> BookToRead {
        .book(BookItem(id: "\(library.serverId)~\(item)", serverId: library.serverId, title: "Test", file: item))
    }

    func testFreeLibrariesThereAndBack() {
        for (library, item, name) in [(FreeLibrary.gutenberg, "1342", "gutenberg:1342"), (.archive, "prideprejudice00aust_2", "archive:prideprejudice00aust_2"),
                                      (.openLibrary, "OL66554W", "openlibrary:OL66554W"), (.unglueit, "81834", "unglue:81834")] {
            let mine = book(library, item)
            XCTAssertEqual(mine.sharedName(addons: []), name)
            XCTAssertEqual(BookToRead.localID(name, addons: []), mine.id)
        }
        XCTAssertEqual(FreeLibrary.allCases.count, 4, "a new library needs a shared name, or the choice to have none")
    }

    func testNovelsNeedTheirAddOn() {
        let here = addon("royalroad"), own = addon("royalroad", format: "harbor-ebook")
        let novel = BookToRead.novel(NovelSummary(sourceId: ForeignAddons.novelPrefix + here.id, key: "fiction/21220/mother", title: "Test"))
        XCTAssertEqual(novel.sharedName(addons: [here]), "ln:royalroad:fiction/21220/mother")
        XCTAssertEqual(BookToRead.localID("ln:royalroad:fiction/21220/mother", addons: [here]), novel.id)
        XCTAssertNil(novel.sharedName(addons: []))
        XCTAssertNil(BookToRead.localID("ln:royalroad:fiction/21220/mother", addons: [own]))
        let other = BookToRead.novel(NovelSummary(sourceId: ForeignAddons.novelPrefix + own.id, key: "fiction/1", title: "Test"))
        XCTAssertNil(other.sharedName(addons: [own]))
    }

    func testAServersBookStaysHere() {
        XCTAssertNil(BookToRead.book(BookItem(id: "komga-1~42", serverId: "komga-1", title: "Test", file: "42")).sharedName(addons: []))
        XCTAssertNil(BookToRead.localID("anilist:30013", addons: []))
    }
}
