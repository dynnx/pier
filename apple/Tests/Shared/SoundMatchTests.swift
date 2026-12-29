import XCTest
@testable import Harbor

/// Shared/Subling/SoundMatch.swift with the recorded word timings the web apps test with
/// (app/tests/fixtures/subling-sound-words.json, app/tests/subling-sound-match.test.ts).
final class SoundMatchTests: XCTestCase {
    private struct Talk: Decodable {
        struct Item: Decodable { var text: String; var start: Double; var end: Double }
        var lines: [Item]
        var words: [Item]
    }

    private var lines: [SoundMatch.Timed] = []
    private var words: [SoundMatch.Timed] = []
    /// The fixture's lines start about this much before the voice.
    private let lead = 0.2

    override func setUpWithError() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../app/tests/fixtures/subling-sound-words.json").standardizedFileURL
        let talk = try JSONDecoder().decode(Talk.self, from: Data(contentsOf: url))
        lines = talk.lines.map { SoundMatch.Timed(text: $0.text, start: $0.start, end: $0.end) }
        words = talk.words.map { SoundMatch.Timed(text: $0.text, start: $0.start, end: $0.end) }
    }

    private func shown(_ speed: Double, _ delay: Double) -> [SoundMatch.Timed] {
        lines.map { SoundMatch.Timed(text: $0.text, start: speed * $0.start + delay, end: speed * $0.end + delay) }
    }

    func testPieces() {
        XCTAssertEqual(SoundMatch.pieces("<i>Don't</i> go [door slams] to the HARBOR!"), ["dont", "the", "harbor"])
        XCTAssertEqual(SoundMatch.pieces("我们走吧"), ["我们", "们走", "走吧"])
    }

    func testLateLinesMoveEarlier() throws {
        let fit = try XCTUnwrap(SoundMatch.fit(lines: shown(1, 2.4), words: words, from: 0, to: 240))
        XCTAssertEqual(fit.speed, 1)
        XCTAssertEqual(fit.shift, lead - 2.4, accuracy: 0.2)
    }

    func testFrameRateDriftIsFound() throws {
        let speed = 25 / 23.976
        let fit = try XCTUnwrap(SoundMatch.fit(lines: shown(speed, -3), words: words, from: 0, to: 260))
        XCTAssertEqual(fit.speed * speed, 1, accuracy: 1e-3)
        var timeline = SoundTimeline()
        timeline.add(fit)
        let next = try XCTUnwrap(timeline.solve(now: 120))
        XCTAssertEqual(next.speed * speed, 1, accuracy: 1e-3)
        for line in lines { XCTAssertEqual(next.speed * (speed * line.start - 3) + next.delay, line.start, accuracy: 0.5) }
    }

    func testOtherLanguageUsesTheTalking() throws {
        let foreign = shown(1, 3.5).enumerated().map { SoundMatch.Timed(text: "ligne numéro \($0.offset)", start: $0.element.start, end: $0.element.end) }
        let fit = try XCTUnwrap(SoundMatch.fit(lines: foreign, words: words, from: 0, to: 240))
        XCTAssertEqual(fit.method, .talking)
        XCTAssertEqual(fit.shift, -3.5, accuracy: 0.5)
    }

    func testNoiseSaysNothing() {
        var seed: UInt64 = 11
        func next() -> Double { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Double(seed >> 11) / Double(1 << 53) }
        let noise = (0..<200).map { _ -> SoundMatch.Timed in
            let at = next() * 240
            return SoundMatch.Timed(text: words[Int(next() * Double(words.count))].text, start: at, end: at + 0.3)
        }
        XCTAssertNil(SoundMatch.fit(lines: shown(1, 0), words: noise, from: 0, to: 240))
    }

    func testTimelineSetsThenKeeps() throws {
        var timeline = SoundTimeline(SoundMatch.Timing(speed: 1, delay: 2.4))
        timeline.add(try XCTUnwrap(SoundMatch.fit(lines: shown(1, 2.4), words: words, from: 0, to: 240)))
        let next = try XCTUnwrap(timeline.solve(now: 120))
        XCTAssertEqual(next.delay, lead, accuracy: 0.2)
        timeline.applied = next
        timeline.add(try XCTUnwrap(SoundMatch.fit(lines: shown(1, next.delay), words: words, from: 0, to: 240)))
        XCTAssertNil(timeline.solve(now: 150))
    }
}
