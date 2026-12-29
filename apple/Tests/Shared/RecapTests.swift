@testable import Harbor
import XCTest

/// As `tests/recap.test.ts`: only what was seen is told.
final class RecapTests: XCTestCase {
    private typealias Ep = Recap.Episode
    private func ep(_ season: Int, _ episode: Int, _ change: (inout Ep) -> Void = { _ in }) -> Ep {
        let at = "\(season)-\(episode)"
        var out = Ep(season: season, episode: episode, name: "Name of \(at)", overview: "Story of \(at). Second line of \(at). Third line of \(at).",
                     still: "https://image.tmdb.org/t/p/w300/pic-\(at).jpg", isWatched: false)
        change(&out)
        return out
    }
    private func all(_ count: Int, season: Int = 1) -> [Ep] { (1...count).map { ep(season, $0) } }
    private func seen(_ list: [Ep], _ isSeen: (Ep) -> Bool) -> [Ep] { list.map { var out = $0; out.isWatched = isSeen($0); return out } }
    private func shown(_ recap: Recap?) -> String { recap.map { "\($0.upTo.label) " + $0.parts.map { "\($0.title ?? "") \($0.still ?? "") \($0.text)" }.joined(separator: "|") } ?? "" }

    func testOnlyWatchedEpisodesAndNothingAfterTheLast() throws {
        let list = all(10) + all(10, season: 2)
        let recap = try XCTUnwrap(Recap.build(seen(list) { $0.season == 1 && $0.episode <= 6 }))
        XCTAssertEqual(recap.upTo, .init(season: 1, episode: 6))
        XCTAssertEqual(recap.parts.map(\.place.episode), [3, 4, 5, 6])
        for one in list where one.season == 2 || one.episode > 6 {
            let at = "\(one.season)-\(one.episode)"
            for word in ["of \(at).", "Name of \(at) ", "pic-\(at).jpg"] { XCTAssertFalse(shown(recap).contains(word), word) }
        }
        XCTAssertFalse(shown(Recap.build(seen(all(10)) { $0.episode <= 6 && $0.episode != 5 })).contains("1-5"), "skipped on the way")
    }
    func testGoingOnFromAnEarlierEpisodeStopsBeforeIt() throws {
        let list = seen(all(10)) { $0.episode <= 8 }
        func going(_ number: Int, _ isStrict: Bool) -> Int? { Recap.build(list, going: { $0.episode == number }, isStrict: isStrict)?.upTo.episode }
        XCTAssertEqual(going(4, true), 3)
        XCTAssertFalse(shown(Recap.build(list, going: { $0.episode == 4 }, isStrict: true)).contains("1-4"))
        XCTAssertEqual(going(8, true), 7, "being played, so not told although it was seen before")
        XCTAssertEqual(going(8, false), 8, "on the page the finished one is told")
        XCTAssertEqual(going(4, false), 8, "another device got further")
        XCTAssertNil(going(77, true)); XCTAssertEqual(going(77, false), 8)
        XCTAssertNil(going(1, true), "nothing before it")
    }
    func testOneEpisodeTickedFarAheadIsNotThePlace() {
        let list = seen((1...5).flatMap { all(8, season: $0) }) { $0.season == 1 && $0.episode <= 5 || $0.season == 5 && $0.episode == 1 }
        let next: (Ep) -> Bool = { $0.season == 5 && $0.episode == 2 }
        XCTAssertEqual(Recap.build(list)?.upTo, .init(season: 1, episode: 5))
        XCTAssertEqual(Recap.build(list, going: next)?.upTo, .init(season: 1, episode: 5))
        XCTAssertEqual(Recap.build(list, going: next, isStrict: true)?.upTo.season, 5, "whoever goes on there has seen it")
        XCTAssertEqual(Recap.build(seen(all(10)) { $0.episode <= 3 || $0.episode == 7 })?.upTo.episode, 7)
        XCTAssertEqual(Recap.build(seen(all(20)) { $0.episode <= 3 || (14...15).contains($0.episode) })?.upTo.episode, 15)
    }
    func testSpecialsNeverCount() {
        XCTAssertEqual(Recap.build(seen([ep(0, 1), ep(0, 9)] + all(6)) { $0.season == 0 || $0.episode <= 2 })?.upTo, .init(season: 1, episode: 2))
        let anime = [ep(1, 1), ep(1, 2) { ($0.labelSeason, $0.labelEpisode) = (0, 4) }, ep(1, 3)]
        XCTAssertEqual(Recap.build(seen(anime) { $0.episode <= 2 })?.upTo.episode, 1)
    }
    func testAnimeKeepsItsNumbersAndEntries() {
        let one = all(30).map { e in ep(1, e.episode) { ($0.labelSeason, $0.labelEpisode, $0.absolute) = (e.episode <= 12 ? 1 : 2, e.episode <= 12 ? e.episode : e.episode - 12, e.episode) } }
        XCTAssertEqual(Recap.build(seen(one) { $0.episode <= 15 })?.upTo.label, "S2 E3 (15)")
        let first = all(12).map { e in ep(1, e.episode) { $0.entry = "kitsu:1"; $0.name = "A\(e.episode)" } }
        let second = all(12).map { e in ep(1, e.episode) { $0.entry = "kitsu:2"; $0.overview = "Later \(e.episode). More."; ($0.labelSeason, $0.labelEpisode) = (2, e.episode) } }
        let start = Recap.build(seen(first + second) { $0.entry == "kitsu:1" }, going: { $0.entry == "kitsu:2" && $0.episode == 1 }, isStrict: true)
        XCTAssertEqual(start?.upTo.episode, 12); XCTAssertFalse(shown(start).contains("Later"))
    }
    func testWhatIsSharedWithMoreThanWasSeenIsDropped() {
        let list = [ep(1, 1) { $0.overview = "The show in one line." }, ep(1, 2) { $0.overview = "TBA"; $0.name = "Episode 2" },
                    ep(1, 3) { $0.still = "https://image.tmdb.org/t/p/original/show.jpg?x=1"; $0.name = "Episode 3" },
                    ep(1, 4) { $0.overview = "Both parts at once."; $0.still = "https://x.test/both.jpg" }, ep(1, 5) { $0.overview = "Both  parts at once."; $0.still = "https://x.test/both.jpg" }]
        let recap = Recap.build(seen(list) { $0.episode <= 4 }, showTexts: ["The show in  one line."], showArt: ["https://image.tmdb.org/t/p/w1280/show.jpg"])
        XCTAssertEqual(recap?.upTo.episode, 4); XCTAssertEqual(recap?.parts.map(\.place.episode), [3])
        XCTAssertNil(recap?.parts[0].still); XCTAssertNil(recap?.parts[0].title)
    }
    func testNothingToTell() {
        XCTAssertNil(Recap.build([])); XCTAssertNil(Recap.build(seen(all(5)) { _ in false })); XCTAssertNil(Recap.build(seen(all(5)) { _ in true }))
        XCTAssertNil(Recap.build(seen(all(5).map { e in ep(1, e.episode) { $0.overview = nil } }) { $0.episode < 3 }))
    }
    func testShortAndHowEarlierSeasonsEnded() {
        let recap = Recap.build(seen(all(10) + all(10, season: 2) + all(10, season: 3)) { $0.season < 3 || $0.episode <= 6 })
        XCTAssertEqual(recap?.parts.map(\.id), ["S1 E10", "S2 E10", "S3 E3", "S3 E4", "S3 E5", "S3 E6"])
        XCTAssertEqual(recap?.parts.last?.text, "Story of 3-6. Second line of 3-6. Third line of 3-6."); XCTAssertEqual(recap?.parts[2].text, "Story of 3-3. Second line of 3-3.")
    }
    func testThousandsOfEpisodesAreQuick() {
        let start = Date()
        XCTAssertEqual(Recap.build(seen(all(4000)) { $0.episode <= 3999 })?.parts.count, 4)
        XCTAssertLessThan(Date().timeIntervalSince(start), 1.5)
    }
    func testANumberIsNoName() {
        for name in ["Episode 4", "Folge 12", "第4話", "серия 3", "7", "#7", "4화"] { XCTAssertTrue(Recap.isGenericName(name), name) }
        for name in ["Episode of the Lost", "24 Hours", "Seven"] { XCTAssertFalse(Recap.isGenericName(name), name) }
    }
    func testTheOfferNeedsALongBreakAndTheRightEpisode() async {
        let list = seen(all(10)) { $0.episode <= 6 }, long = Date(timeIntervalSinceNow: -40 * 86_400), short = Date(timeIntervalSinceNow: -25 * 86_400)
        let page = await RecapOffer.make(list, last: short, away: Recap.pageBreak, going: 6)
        XCTAssertEqual(page?.recap.upTo.episode, 6)
        let soon = await RecapOffer.make(list, last: short, away: Recap.playerBreak, going: 6, isStrict: true)
        XCTAssertNil(soon)
        let never = await RecapOffer.make(list, last: nil, away: Recap.pageBreak)
        XCTAssertNil(never)
        let player = await RecapOffer.make(list, last: long, away: Recap.playerBreak, going: 3, isStrict: true)
        XCTAssertEqual(player?.recap.upTo.episode, 3)
        let lost = await RecapOffer.make(list, last: long, away: Recap.playerBreak, going: nil, isStrict: true)
        XCTAssertNil(lost)
    }
    func testSentencesAndBreaks() {
        XCTAssertEqual(Recap.sentences("彼は去った。彼女は残った。"), ["彼は去った。", "彼女は残った。"])
        let now = Date(timeIntervalSince1970: 1_800_000_000), us = Locale(identifier: "en_US")
        func back(_ days: Double) -> Date { now.addingTimeInterval(-days * 86_400) }
        XCTAssertFalse(Recap.isLongBreak(since: nil, Recap.pageBreak, now: now)); XCTAssertFalse(Recap.isLongBreak(since: back(20), Recap.pageBreak, now: now))
        XCTAssertTrue(Recap.isLongBreak(since: back(22), Recap.pageBreak, now: now)); XCTAssertFalse(Recap.isLongBreak(since: back(-1), Recap.pageBreak, now: now))
        XCTAssertEqual([22, 120, 400, 900].map { Recap.ago(back($0), now: now, locale: us) }, ["3 weeks ago", "4 months ago", "last year", "2 years ago"])
    }
}
