import SwiftUI
import XCTest
@testable import Harbor

/// The Home rows for the time of day and for what was finished, with made-up titles.
@MainActor
final class HomeMomentRowsTests: XCTestCase {
    private var first = "", made: [String] = []
    private var library: LibraryStore { .shared }
    private let usual = (HomeMoments.titlesFor, HomeMoments.isAllSeen, HomeMoments.goesWith)
    private let run = Int.random(in: 100_000...899_999)

    override func setUp() async throws {
        first = ProfileStore.shared.activeID
        person()
        HomeMoments.titlesFor = { [self] mood, _ in titles(mood.title) }
        HomeMoments.isAllSeen = { _, _ in true }
        HomeMoments.goesWith = { [self] in titles("After \($0.name)") }
        HomeMoments.shared.visit = HomeVisit(day(20))
    }
    override func tearDown() async throws {
        (HomeMoments.titlesFor, HomeMoments.isAllSeen, HomeMoments.goesWith) = usual
        HomeModel.pretend = nil
        ProfileStore.shared.switchTo(first)
        for id in made { ProfileStore.shared.delete(id) }
        HomeMoments.shared.visit = HomeVisit()
    }
    private func person(kid: KidSettings? = nil) {
        made.append(ProfileStore.shared.add(Profile(id: "", name: "Test moments", kid: kid)).id)
        ProfileStore.shared.switchTo(made.last!)
    }
    /// A Wednesday.
    private func day(_ hour: Int) -> Date { Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: hour))! }
    nonisolated private func titles(_ name: String) -> [MetaItem] {
        (0..<12).map { MetaItem(id: "tt\(name.hashValue.magnitude % 100_000)\($0)", type: "movie", name: "\(name) \($0)") }
    }
    private func film(_ n: Int) -> MetaItem { MetaItem(id: "tt\(run)\(n)", type: "movie", name: "Made-up film \(n)") }
    private func finish(_ meta: MetaItem) { library.setWatched(true, meta: meta, videoIds: [meta.id]) }

    func testTheRowSaysWhatTimeItIs() async {
        let evening = await HomeMoments.shared.load(HomeMomentRow.mood), said = HomeMoments.shared.title(HomeMomentRow.mood)
        XCTAssertGreaterThanOrEqual(evening.count, 5)
        XCTAssertEqual(said, HomeMoment(day(20)).mood(HomeMomentRow.mood).title)
        HomeMoments.shared.visit.left(day(20))
        XCTAssertFalse(HomeMoments.shared.visit.came(day(20).addingTimeInterval(60)), "a minute away changes nothing")
        HomeMoments.shared.visit.left(day(20))
        XCTAssertTrue(HomeMoments.shared.visit.came(day(32)))
        _ = await HomeMoments.shared.load(HomeMomentRow.mood)
        XCTAssertNotEqual(HomeMoments.shared.title(HomeMomentRow.mood), said)
    }

    func testTheSecondRowRepeatsNothingAndAFilmSeenIsLeftOut() async {
        let seen = film(1), list = (1...20).map(film)
        HomeMoments.titlesFor = { mood, _ in mood == HomeMoment(self.day(20)).mood(HomeMomentRow.mood) ? Array(list.prefix(8)) : list }
        finish(seen)
        let main = await HomeMoments.shared.load(HomeMomentRow.mood), more = await HomeMoments.shared.load(HomeMomentRow.moreMood)
        XCTAssertFalse(main.isEmpty); XCTAssertFalse(more.isEmpty)
        XCTAssertFalse((main + more).contains { $0.id == seen.id })
        XCTAssertTrue(Set(main.map(\.id)).isDisjoint(with: more.map(\.id)))
    }

    func testWhatWasFinishedNamesItsRow() async {
        let none = await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertTrue(none.isEmpty)
        finish(film(3))
        XCTAssertTrue(HomeMoments.shared.outdated().contains(HomeMomentRow.finished))
        let row = await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertGreaterThanOrEqual(row.count, 4)
        XCTAssertEqual(HomeMoments.shared.title(HomeMomentRow.finished), "Because you finished Made-up film 3")
        XCTAssertFalse(HomeMoments.shared.outdated().contains(HomeMomentRow.finished), "it isn't looked up again for nothing")
    }

    func testAShowStillToWatchHasNoRow() async {
        let show = MetaItem(id: "tt\(run)50", type: "series", name: "Made-up show")
        library.setWatched(true, meta: show, videoIds: [show.id + ":1:1"])
        HomeMoments.isAllSeen = { _, _ in false }
        let begun = await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertTrue(begun.isEmpty)
    }

    func testAnotherPersonAndAChild() async {
        finish(film(4))
        HomeMoments.goesWith = { [self] thing in person(); return titles("After \(thing.name)") }
        let late = await HomeMoments.shared.load(HomeMomentRow.finished)
        XCTAssertTrue(late.isEmpty, "the answer came after somebody else took over")
        person(kid: KidSettings())
        XCTAssertFalse(HomeModel().outline().map(\.id).contains { HomeMomentRow.all.contains($0) })
        let child = await HomeMoments.shared.load(HomeMomentRow.mood)
        XCTAssertTrue(child.isEmpty); XCTAssertTrue(HomeMoments.shared.outdated().isEmpty)
    }

    func testHomeShowsThem() async throws {
        let ids = HomeModel().outline().map(\.id)
        for id in HomeMomentRow.all { XCTAssertEqual(ids.filter { $0 == id }.count, 1, id) }
        let model = HomeModel()
        HomeModel.pretend = { [self] in HomeMomentRow.all.contains($0) ? await HomeMoments.shared.load($0) : titles($0) }
        await model.load(filter: .all)
        model.lookAgain()
        for id in [HomeMomentRow.mood, HomeMomentRow.moreMood] { model.request(id) }
        for _ in 0..<100 where model.rows.first(where: { $0.id == HomeMomentRow.moreMood })?.metas.isEmpty != false { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.visibleRows.first { $0.id == HomeMomentRow.mood }?.title, HomeMoment(day(20)).mood(HomeMomentRow.mood).title)
        XCTAssertFalse(model.visibleRows.contains { $0.id == HomeMomentRow.finished }, "nothing was finished yet")
        finish(film(6))
        model.lookAgain()
        for _ in 0..<100 where !model.visibleRows.contains(where: { $0.id == HomeMomentRow.finished }) { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.visibleRows.first { $0.id == HomeMomentRow.finished }?.title, "Because you finished Made-up film 6")
    }
}
