import XCTest
@testable import Harbor

final class AutoDownloadTests: XCTestCase {
    private let calendar: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = .gmt; return c }()
    /// Noon.
    private let now = Date(timeIntervalSince1970: 1_797_854_400)

    private func video(_ episode: Int, season: Int = 1, id: String? = nil) throws -> Video {
        try JSONDecoder().decode(Video.self, from: Data(#"{"id":"\#(id ?? "tt1:\(season):\(episode)")","season":\#(season),"episode":\#(episode)}"#.utf8))
    }
    private func show() -> AutoDownloadShow {
        AutoDownloadShow(meta: MetaItem(id: "tt1", type: "series", name: "The Quiet Pier"), since: now, resolution: Resolution.p1080.rawValue)
    }
    private func download(_ state: DownloadItem.State, byHand: Bool = false) -> DownloadItem {
        var item = DownloadItem(id: "a", media: MediaRef(metaId: "tt1", type: "series", videoId: "tt1:1:1", name: "Pier"), sourceURL: "https://example.com/a.mkv")
        item.state = state
        item.onlyWifi = byHand ? nil : true
        return item
    }
    private func hours(_ h: Double) -> Date { now.addingTimeInterval(h * 3600) }

    func testOnlyWhatCameOutSince() throws {
        let list = [(video: try video(1), airs: hours(-40)), (video: try video(2), airs: hours(-12)), (video: try video(3), airs: hours(2)),
                    (video: try video(1, season: 0), airs: hours(-1)), (video: try video(2, id: "other"), airs: hours(-1))]
        // Earlier on the first day counts; a special, a later episode and the same one twice don't.
        XCTAssertEqual(show().due(list, now: now, calendar: calendar) { _ in nil }.map(\.id), ["tt1:1:2"])
    }

    func testOneThatIsThereOrWasDeletedIsLeftAlone() throws {
        var show = show()
        let list = [(video: try video(1), airs: hours(-1))]
        for state in [DownloadItem.State.completed, .downloading, .paused] {
            XCTAssertTrue(show.due(list, now: now, calendar: calendar) { _ in download(state) }.isEmpty)
        }
        show.taken = ["S1E1"]
        XCTAssertTrue(show.due(list, now: now, calendar: calendar) { _ in nil }.isEmpty)
    }

    func testAFailedOneIsTriedAgainAfterAWaitAndNotForever() throws {
        var show = show()
        let one = try video(1), list = [(video: one, airs: hours(-1))]
        show.taken = ["S1E1"]
        show.tried(one, now: now)
        XCTAssertTrue(show.due(list, now: hours(0.5), calendar: calendar) { _ in download(.failed) }.isEmpty)
        XCTAssertEqual(show.due(list, now: hours(1), calendar: calendar) { _ in download(.failed) }.count, 1)
        show.tried(one, now: hours(1))
        XCTAssertTrue(show.due(list, now: hours(3), calendar: calendar) { _ in download(.failed) }.isEmpty)
        XCTAssertEqual(show.due(list, now: hours(4), calendar: calendar) { _ in download(.failed) }.count, 1)
        while show.attempts["S1E1"]!.count <= AutoDownloadShow.waits.count { show.tried(one, now: hours(4)) }
        XCTAssertTrue(show.due(list, now: hours(5000), calendar: calendar) { _ in download(.failed) }.isEmpty)
    }

    func testAStoppedDownloadSomeoneStartedIsLeftAlone() throws {
        let list = [(video: try video(1), airs: hours(-1))]
        XCTAssertTrue(show().due(list, now: now, calendar: calendar) { _ in download(.failed, byHand: true) }.isEmpty)
        XCTAssertEqual(show().due(list, now: now, calendar: calendar) { _ in download(.failed) }.count, 1)
    }

    func testAWholeSeasonAtOnceComesInParts() throws {
        let list = try (1...12).reversed().map { (video: try video($0), airs: hours(-1)) }
        XCTAssertEqual(show().due(list, now: now, calendar: calendar) { _ in nil }.compactMap(\.episode), [1, 2, 3, 4, 5])
    }

    func testAnOlderDownloadListStillOpens() throws {
        var item = DownloadItem(id: "a", media: MediaRef(metaId: "tt1", type: "series", videoId: "tt1:1:1", name: "Pier"), sourceURL: "https://example.com/a.mkv")
        XCTAssertNil(try JSONDecoder().decode(DownloadItem.self, from: JSONEncoder().encode(item)).onlyWifi)
        item.onlyWifi = true
        XCTAssertEqual(try JSONDecoder().decode(DownloadItem.self, from: JSONEncoder().encode(item)).onlyWifi, true)
    }
}
