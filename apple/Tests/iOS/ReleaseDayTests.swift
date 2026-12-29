@testable import Harbor
import XCTest

/// Days that come without a time, read in America.
final class ReleaseDayTests: XCTestCase {
    private var newYork: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "America/New_York")!; return c }
    private func day(_ date: Date?) -> Int? { date.map { newYork.component(.day, from: $0) } }
    private func show(_ released: String...) -> MetaItem {
        var meta = MetaItem(id: "tt1", type: "series", name: "Test show")
        meta.videos = released.enumerated().map { Video(id: "tt1:1:\($0.offset + 1)", title: "Part", season: 1, episode: $0.offset + 1, released: $0.element) }
        return meta
    }

    func testAFilmsDayIsNotTheDayBefore() {
        XCTAssertEqual(day(DateParsing.release("2026-12-16", calendar: newYork)), 16)
        XCTAssertEqual(day(DateParsing.release("2026-12-16T00:00:00.000Z", calendar: newYork)), 16)
        XCTAssertEqual(day(DateParsing.release("2026-12-16T00:00:00Z", calendar: newYork)), 16)
    }

    /// Komga and Kavita, read in Chicago: the first of May was shown as the last of April.
    func testAChapterOnAnOwnServerKeepsItsDay() {
        var chicago = Calendar(identifier: .gregorian)
        chicago.timeZone = TimeZone(identifier: "America/Chicago")!
        for text in ["2024-05-01", "2024-05-01T00:00:00", "2024-05-01T00:00:00Z", "2024-05-01T00:00:00.0000000"] {
            let date = DateParsing.release(server: text, calendar: chicago)
            XCTAssertEqual(date.map { chicago.dateComponents([.year, .month, .day, .hour], from: $0) }, DateComponents(year: 2024, month: 5, day: 1, hour: 0), text)
        }
        XCTAssertEqual(DateParsing.release(server: "2024-05-01T10:00:00.1234567", calendar: chicago), DateParsing.parse("2024-05-01T10:00:00Z"))
        for none in ["0001-01-01T00:00:00", "", nil] as [String?] { XCTAssertNil(DateParsing.release(server: none, calendar: chicago)) }
    }

    func testATimeStaysATime() {
        XCTAssertEqual(DateParsing.release("2026-12-16T02:00:00.000Z", calendar: newYork), DateParsing.parse("2026-12-16T02:00:00.000Z"))
        XCTAssertEqual(day(DateParsing.release("2026-12-16T02:00:00.000Z", calendar: newYork)), 15)
    }

    func testAShowWithOnlyDaysKeepsThem() {
        let meta = show("2026-12-09T00:00:00.000Z", "2026-12-16T00:00:00.000Z")
        XCTAssertEqual(meta.videos?.map { day(meta.airs($0, calendar: newYork)) }, [9, 16])
    }

    /// 8 PM in New York is midnight in London for half the year; the other episodes show that times are known.
    func testAnEveningShowKeepsItsEvening() {
        let meta = show("2026-10-29T00:00:00.000Z", "2026-11-05T01:00:00.000Z")
        XCTAssertEqual(meta.videos?.map { day(meta.airs($0, calendar: newYork)) }, [28, 4])
    }

    /// Only a day is that day everywhere. A real time is the viewer's own day: 2 AM in London on the 12th is still the
    /// evening of the 11th in America. The calendar's days follow the same rule.
    @MainActor func testADayAndATimeAroundTheWorld() throws {
        for (zone, timed) in [("America/New_York", 11), ("America/Los_Angeles", 11), ("Europe/Paris", 12), ("Asia/Tokyo", 12)] {
            var here = Calendar(identifier: .gregorian)
            here.timeZone = try XCTUnwrap(TimeZone(identifier: zone))
            for (released, expected) in [("2026-01-12", 12), ("2026-01-12T00:00:00.000Z", 12), ("2026-01-12T02:00:00Z", timed), ("2026-01-12T02:00:00.000Z", timed)] {
                let meta = show(released), aired = try XCTUnwrap(meta.airs(XCTUnwrap(meta.videos?.first), calendar: here))
                XCTAssertEqual(here.component(.day, from: aired), expected, "\(released) in \(zone)")
                let days = CalendarModel.build([(LibraryEntry(id: meta.id, type: meta.type, name: meta.name), meta)], calendar: here, now: aired)
                XCTAssertEqual(days.map { here.component(.day, from: $0.date) }, [expected], "\(released) in the calendar in \(zone)")
            }
        }
        // Late in the evening in London is already the next day in Asia.
        var tokyo = Calendar(identifier: .gregorian)
        tokyo.timeZone = try XCTUnwrap(TimeZone(identifier: "Asia/Tokyo"))
        XCTAssertEqual(DateParsing.release("2026-01-11T20:00:00Z", calendar: tokyo).map { tokyo.component(.day, from: $0) }, 12)
    }

    /// The examples every Pier app runs, tools/parity/examples/release-days.json: the day shown, the day in the calendar, and out now.
    @MainActor func testTheSharedExamples() throws {
        struct Examples: Decodable { struct Show: Decodable { var name: String, times: [String?], zone: String, days: [String?], outFrom: [String?] }; var shows: [Show] }
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../tools/parity/examples/release-days.json").standardizedFileURL
        let shows = try JSONDecoder().decode(Examples.self, from: Data(contentsOf: file)).shows
        XCTAssertGreaterThan(shows.count, 30)
        for row in shows {
            var here = Calendar(identifier: .gregorian)
            here.timeZone = try XCTUnwrap(TimeZone(identifier: row.zone))
            func text(_ date: Date) -> String { let p = here.dateComponents([.year, .month, .day], from: date); return String(format: "%04d-%02d-%02d", p.year!, p.month!, p.day!) }
            var meta = MetaItem(id: "tt1", type: "series", name: "Test show")
            meta.videos = row.times.enumerated().map { Video(id: "tt1:1:\($0.offset + 1)", title: "Part", season: 1, episode: $0.offset + 1, released: $0.element) }
            let videos = try XCTUnwrap(meta.videos)
            for (i, video) in videos.enumerated() {
                let why = "\(row.name), \(row.zone), \(row.times[i] ?? "no date")"
                XCTAssertEqual(meta.airs(video, calendar: here).map(text), row.days[i], why)
                guard let from = try row.outFrom[i].map({ try XCTUnwrap(DateParsing.parse($0)) }) else { XCTAssertTrue(meta.isOut(video, calendar: here), why); continue }
                XCTAssertTrue(meta.isOut(video, calendar: here, now: from), why)
                XCTAssertFalse(meta.isOut(video, calendar: here, now: from.addingTimeInterval(-1)), why)
                XCTAssertEqual(meta.out(of: videos, calendar: here, now: from).contains { $0.id == video.id }, true, why)
                let days = CalendarModel.build([(LibraryEntry(id: meta.id, type: meta.type, name: meta.name), meta)], calendar: here, now: from)
                XCTAssertEqual(days.first { $0.episodes.contains { $0.videoId == video.id } }.map { text($0.date) }, row.days[i], "calendar: " + why)
            }
        }
    }

    /// A source that gives a real moment keeps it, also at exactly midnight in London or here. Only a day keeps to its day.
    @MainActor func testAMomentAtMidnightIsNotADay() throws {
        // 00:00 in London is the evening before in Chicago, the small hours in Berlin and 9:00 in Tokyo. The last column is midnight there.
        for (zone, dayThere, hour, midnight) in [("America/Chicago", 11, 18, "2026-01-12T06:00:00Z"), ("Europe/Berlin", 12, 1, "2026-01-11T23:00:00Z"),
                                                 ("Asia/Tokyo", 12, 9, "2026-01-11T15:00:00Z")] {
            var here = Calendar(identifier: .gregorian)
            here.timeZone = try XCTUnwrap(TimeZone(identifier: zone))
            let utc = try XCTUnwrap(DateParsing.parse("2026-01-12T00:00:00Z")), local = try XCTUnwrap(DateParsing.parse(midnight))
            let now = local.addingTimeInterval(-5 * 86_400)
            XCTAssertEqual(here.component(.day, from: utc), dayThere, zone)
            XCTAssertEqual(here.component(.hour, from: utc), hour, zone)
            for moment in [utc, local] {
                let made = try XCTUnwrap(CalendarFeeds.dated([TraktDated(meta: show(), date: moment, season: 1, episode: 1, title: "Part")], .trakt).first)
                XCTAssertEqual(made.date, moment, zone)
                XCTAssertNotNil(made.time, zone)
                let told = NotificationsStore.reminders(from: [.init(date: here.startOfDay(for: moment), episodes: [made])], lead: .oneHour, now: now, calendar: here)
                XCTAssertEqual(told.map(\.fireDate), [moment.addingTimeInterval(-3600)], zone)
            }
            // The same digits from a source that only knows days.
            let meta = show("2026-01-12T00:00:00.000Z")
            let days = CalendarModel.build([(LibraryEntry(id: meta.id, type: meta.type, name: meta.name), meta)], calendar: here, now: now)
            XCTAssertEqual(days.first?.episodes.first?.date, local, zone)
            XCTAssertEqual(days.first?.episodes.map { $0.time == nil }, [true], zone)
            let told = NotificationsStore.reminders(from: days, lead: .oneHour, now: now, calendar: here)
            XCTAssertEqual(told.map(\.fireDate), [local.addingTimeInterval(9 * 3600)], zone)
        }
        // Beside real times midnight in London is a time as well.
        let evening = show("2026-10-29T00:00:00.000Z", "2026-11-05T01:00:00.000Z", "2026-11-12")
        XCTAssertEqual(evening.videos?.map { evening.isDayOnly($0) }, [false, false, true])
    }

    @MainActor func testAReminderForADayComesInTheMorning() throws {
        let today = Calendar.current.startOfDay(for: Date()), day = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: 3, to: today))
        let episode = CalendarModel.Episode(id: "a", show: show(), tag: "S1E1", title: "Part", date: day, dayOnly: true)
        let made = NotificationsStore.reminders(from: [.init(date: day, episodes: [episode])], lead: .oneHour)
        XCTAssertEqual(made.first?.fireDate, Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: day))
        XCTAssertEqual(made.first?.body.hasSuffix("comes out today."), true)
    }
}

/// What the widget makes of ESPN's answer for one team.
final class WidgetScheduleTests: XCTestCase {
    private func events(_ json: String, _ status: Int = 200) throws -> Int? {
        let response = try XCTUnwrap(HTTPURLResponse(url: URL(string: "https://scores.invalid")!, statusCode: status, httpVersion: nil, headerFields: nil))
        return SportsWidgetSchedule.events(Data(json.utf8), response)?.count
    }
    /// An error isn't an empty season: the game that was shown stays.
    func testAnErrorIsNotAnEmptySchedule() throws {
        XCTAssertNil(try events(#"{"code":503,"message":"Service unavailable"}"#, 503))
        XCTAssertNil(try events(#"{"events":[]}"#, 429))
        XCTAssertNil(try events(#"{"code":404,"message":"Not found"}"#))
        XCTAssertNil(try events(#"{"events":{"error":true}}"#))
        XCTAssertNil(try events("<html>", 200))
        XCTAssertEqual(try events(#"{"events":[]}"#), 0)
        XCTAssertEqual(try events(#"{"events":[{"id":"1"},{"id":"2"}]}"#), 2)
    }
}

@MainActor
final class DiscoveryQueueTests: XCTestCase {
    private let run = UUID().uuidString
    private func card(_ n: Int, poster: Bool) -> MetaItem {
        var meta = MetaItem(id: "queue-\(run)-\(n)", type: "movie", name: "Queue \(run) \(n)")
        if poster { meta.poster = "https://example.com/\(n).jpg" }
        return meta
    }

    /// Pages with nothing to show must not leave the queue waiting for ever.
    func testItLooksPastPagesWithNothingNew() async {
        let queue = DiscoveryQueueModel { page in (0..<5).map { self.card(page * 10 + $0, poster: page > 6) } }
        await queue.loadIfNeeded()
        XCTAssertEqual(queue.cards.count, 5)
        XCTAssertFalse(queue.exhausted)
    }

    func testItSaysSoWhenThereIsNothing() async {
        let queue = DiscoveryQueueModel { page in [self.card(page, poster: false)] }
        await queue.loadIfNeeded()
        XCTAssertTrue(queue.cards.isEmpty)
        XCTAssertTrue(queue.exhausted)
    }
}
