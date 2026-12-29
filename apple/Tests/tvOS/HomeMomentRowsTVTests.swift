import SwiftUI
import XCTest
@testable import Harbor

/// The Home rows for the time of day and for what was finished on the TV, with made-up titles.
@MainActor
final class HomeMomentRowsTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", made: [String] = []
    private let usual = (HomeMoments.titlesFor, HomeMoments.isAllSeen, HomeMoments.goesWith)
    private let run = Int.random(in: 100_000...899_999)

    override func setUp() async throws {
        before = settings.activeProfileID
        try await person()
        HomeMoments.titlesFor = { [self] mood, _ in titles(mood.title) }
        HomeMoments.isAllSeen = { _ in true }
        HomeMoments.goesWith = { [self] thing, _ in titles("After \(thing.name)") }
        HomeMoments.shared.visit = HomeVisit(day(20))
    }
    override func tearDown() async throws {
        (HomeMoments.titlesFor, HomeMoments.isAllSeen, HomeMoments.goesWith) = usual
        try await enter(before)
        made.forEach(settings.deleteProfile)
        HomeMoments.shared.visit = HomeVisit()
    }
    private func person(isKid: Bool = false) async throws {
        made.append(settings.addProfile(name: "Made-up moments", isKid: isKid).id)
        try await enter(made.last!)
    }
    private func enter(_ profile: String) async throws {
        settings.switchProfile(to: profile)
        let file = settings.profileFile("stremio-library.json")
        for _ in 0..<100 where LibraryStore.shared.file != file { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(LibraryStore.shared.file, file)
    }
    private func day(_ hour: Int) -> Date { Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: hour))! }
    nonisolated private func titles(_ name: String) -> [MediaItem] {
        (0..<12).map { MediaItem(id: "tt\(name.hashValue.magnitude % 100_000)\($0)", type: .movie, title: "\(name) \($0)") }
    }
    private func film(_ n: Int) -> MediaItem { MediaItem(id: "tt\(run)\(n)", type: .movie, title: "Made-up film \(n)") }
    private func finish(_ item: MediaItem) { LibraryStore.shared.saveProgress(item: item, episode: nil, position: 7190, duration: 7200, isFinal: true) }

    func testWhatWasFinishedNamesItsRow() async throws {
        let none = try await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertTrue(none.isEmpty)
        finish(film(3))
        XCTAssertTrue(HomeMoments.shared.outdated().contains(HomeMomentRow.finished))
        let row = try await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertGreaterThanOrEqual(row.count, 4)
        XCTAssertEqual(HomeMoments.shared.title(HomeMomentRow.finished), "Because you finished Made-up film 3")
        XCTAssertFalse(HomeMoments.shared.outdated().contains(HomeMomentRow.finished))
    }

    func testAShowStillToWatchHasNoRow() async throws {
        let show = MediaItem(id: "tt\(run)50", type: .series, title: "Made-up show")
        LibraryStore.shared.saveProgress(item: show, episode: Episode(id: show.id + ":1:1", title: "One", season: 1, number: 1), position: 1490, duration: 1500, isFinal: true)
        HomeMoments.isAllSeen = { _ in false }
        let begun = try await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertTrue(begun.isEmpty)
    }

    func testTheSecondRowRepeatsNothingAndAFilmSeenIsLeftOut() async throws {
        let list = (1...20).map(film), first = HomeMoment(day(20)).mood(HomeMomentRow.mood)
        HomeMoments.titlesFor = { mood, _ in mood == first ? Array(list.prefix(8)) : list }
        finish(list[0])
        let main = try await HomeMoments.shared.load(HomeMomentRow.mood), more = try await HomeMoments.shared.load(HomeMomentRow.moreMood)
        XCTAssertFalse(main.isEmpty); XCTAssertFalse(more.isEmpty)
        XCTAssertFalse((main + more).contains { $0.id == list[0].id })
        XCTAssertTrue(Set(main.map(\.id)).isDisjoint(with: more.map(\.id)))
    }

    func testAnotherPersonAndAChild() async throws {
        finish(film(4))
        HomeMoments.goesWith = { [self] thing, _ in try? await person(); return titles("After \(thing.name)") }
        let late = try await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertTrue(late.isEmpty, "the answer came after somebody else took over")
        XCTAssertEqual(HomeMoments.specs(HomeMomentRow.all).count, 3)
        try await person(isKid: true)
        XCTAssertTrue(HomeMoments.specs(HomeMomentRow.all).isEmpty)
        let child = try await HomeMoments.shared.load(HomeMomentRow.mood)
        XCTAssertTrue(child.isEmpty); XCTAssertTrue(HomeMoments.shared.outdated().isEmpty)
    }

    /// The titles stay when nothing answers, and Home never keeps these rows for the next start.
    func testHomeShowsThem() async throws {
        for classic in [true, false] {
            let ids = HomeRowCatalog.specs(classic: classic).map(\.id)
            for id in HomeMomentRow.all { XCTAssertEqual(ids.filter { $0 == id }.count, classic ? 0 : 1, "Classic is the add-ons' rows and nothing else: \(id)") }
            XCTAssertNotEqual(ids.first, HomeMomentRow.finished)
        }
        let other = HomeRowSpec(id: "made-up-usual", title: "Usual", kind: .titles) { [self] in titles("Usual") }
        let home = HomeModel(catalog: { _ in [other] + HomeMoments.specs(HomeMomentRow.all) })
        func section(_ id: String) -> (title: String, count: Int)? { home.sections.first { $0.id == id }.map { ($0.title, $0.items?.count ?? 0) } }
        home.start()
        for _ in 0..<100 where (section(HomeMomentRow.moreMood)?.count ?? 0) == 0 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(section(HomeMomentRow.mood)?.title, HomeMoment(day(20)).mood(HomeMomentRow.mood).title)
        XCTAssertNil(section(HomeMomentRow.finished))
        finish(film(6))
        HomeMoments.titlesFor = { _, _ in throw URLError(.notConnectedToInternet) }
        home.lookAgain()
        for _ in 0..<100 where section(HomeMomentRow.finished) == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(section(HomeMomentRow.finished)?.title, "Because you finished Made-up film 6")
        XCTAssertGreaterThanOrEqual(section(HomeMomentRow.mood)?.count ?? 0, 5)
        // The connection drops while another film is finished: the row stays instead of going away.
        HomeMoments.goesWith = { _, _ in throw URLError(.notConnectedToInternet) }
        finish(film(7))
        home.lookAgain()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(section(HomeMomentRow.finished)?.title, "Because you finished Made-up film 6")
    }
}
