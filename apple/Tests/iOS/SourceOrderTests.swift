@testable import Harbor
import XCTest

/// The whole way on the iPhone: what add-ons answer, read and put in order by the languages somebody understands.
final class SourceOrderTests: XCTestCase {
    private func stream(_ name: String, _ title: String, group: String? = nil) -> AddonStream {
        var s = AddonStream(name: name, title: title, url: "https://cdn.test/\(abs(title.hashValue)).mkv")
        (s.addonId, s.addonName) = ("shelf", "Shelf")
        if let group { s.behaviorHints = StreamBehaviorHints(); s.behaviorHints?.bingeGroup = group }
        return s
    }
    private func ranked(_ titles: [String], mine: [String], original: String?, anime: Bool = false) -> RankedStreams {
        var context = StreamContext(kind: "movie", title: "Harbour Lights", year: 2010, isAnime: anime)
        context.originalLanguage = original
        var wanted = StreamPreferences()
        wanted.preferredLanguages = mine
        return StreamEngine.rank(titles.map { stream("Shelf 1080p", $0) }, context: context, preferences: wanted, now: Date(timeIntervalSince1970: 1_800_000_000))
    }
    private let hindi = "Harbour.Lights.2010.2160p.WEB-DL.HINDI.mkv 14 GB", english = "Harbour.Lights.2010.1080p.WEB-DL.ENGLISH.mkv 6 GB"
    private let plain = "Harbour.Lights.2010.720p.WEB-DL.mkv 2 GB"

    func testABetterPictureNeverBeatsALanguageTheyUnderstand() {
        let found = ranked([hindi, plain, english], mine: ["en"], original: "ko")
        XCTAssertEqual(found.all.map(\.stream.title), [english, plain, hindi])
        XCTAssertEqual(found.primary?.stream.title, english)
        XCTAssertEqual(ranked([hindi, plain], mine: ["en"], original: "ko").primary?.stream.title, plain, "the original sound before a dub")
        XCTAssertEqual(ranked([hindi], mine: ["en"], original: "ko").primary?.stream.title, hindi, "better than nothing")
    }
    func testWithoutLanguagesTheOrderIsAsBefore() {
        XCTAssertEqual(ranked([english, hindi], mine: [], original: "ko").primary?.stream.title, hindi)
    }
    func testTheSourceKnowsWhereItIsFrom() {
        let one = StreamParser.parse(stream("✨ 🎟️", "Harbour Lights 2010 2160p REMUX"))
        XCTAssertEqual(one.origin, .torrent)
        XCTAssertEqual(StreamParser.parse(stream("HD-1", "Episode 4 Sub")).voice.languages, [])
    }
}
