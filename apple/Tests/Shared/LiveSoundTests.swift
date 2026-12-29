import XCTest
@testable import Harbor

/// Where a live channel's picture is in the sound read for it, and when that second connection has to go.
final class LiveSoundTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000_000)

    private func sound(from v: Double, seconds: Double) -> MadeClock {
        var clock = MadeClock()
        clock.add(seconds, at: v)
        return clock
    }

    func testThePictureIsFoundInTheSound() {
        var place = LiveSoundPlace()
        let until = place.follow(1010, in: sound(from: 1000, seconds: 30), isStill: false, speed: 1, waiting: 5, at: start)
        XCTAssertEqual(place.now ?? -1, 10, accuracy: 0.01)
        XCTAssertEqual(until, 10 + LiveSoundPlace.ahead, accuracy: 0.01)
    }

    /// Two viewers of one channel can have clocks of their own: after six seconds both live edges are laid on each other.
    func testClocksThatDifferAreLaidOnEachOther() {
        var place = LiveSoundPlace()
        let clock = sound(from: 50_000, seconds: 40)
        for second in 0...6 { _ = place.follow(100 + Double(second), in: clock, isStill: false, speed: 1, waiting: 8, at: start + Double(second)) }
        XCTAssertNil(place.now)
        _ = place.follow(107, in: clock, isStill: false, speed: 1, waiting: 8, at: start + 7)
        _ = place.follow(107, in: clock, isStill: false, speed: 1, waiting: 8, at: start + 7.2)
        XCTAssertEqual(place.now ?? -1, 32, accuracy: 0.5, "8 seconds behind the end")
        // The clocks agree again.
        _ = place.follow(50_020, in: clock, isStill: false, speed: 1, waiting: 8, at: start + 8)
        XCTAssertEqual(place.now ?? -1, 20, accuracy: 0.01)
        XCTAssertEqual(place.shift, 0)
    }

    /// An MPEG clock starts again after 26 hours: from 0 for who came later, and on from 2^33 ticks for who was there.
    func testAClockThatStartedAgain() {
        for (picture, first) in [(LiveSoundPlace.wrap + 20, 0.0), (20, LiveSoundPlace.wrap)] {
            var place = LiveSoundPlace()
            let clock = sound(from: first, seconds: 60)
            _ = place.follow(picture, in: clock, isStill: false, speed: 1, waiting: 3, at: start)
            _ = place.follow(picture, in: clock, isStill: false, speed: 1, waiting: 3, at: start + 0.2)
            XCTAssertEqual(place.now ?? -1, 20, accuracy: 0.01)
        }
    }

    /// An advert's clock can start again at the same moment: the nearest place counts.
    func testTheSameMomentTwice() {
        var clock = sound(from: 100, seconds: 30)
        clock.add(30, at: 100)
        var place = LiveSoundPlace()
        var early = sound(from: 100, seconds: 30)
        _ = place.follow(110, in: early, isStill: false, speed: 1, waiting: 3, at: start)
        early = clock
        _ = place.follow(111, in: early, isStill: false, speed: 1, waiting: 3, at: start + 1)
        XCTAssertEqual(place.now ?? -1, 11, accuracy: 0.01)
    }

    func testThePictureComesFirst() {
        let hls = (at: start, format: "hls"), ts = (at: start, format: "mpegts")
        var keeper = LivePictureGuard()
        XCTAssertFalse(keeper.mustGo(opened: nil, isPlaying: false, isHungry: false, at: start), "nothing is read yet")
        XCTAssertTrue(keeper.mustGo(opened: hls, isPlaying: false, isHungry: false, at: start + 5), "just after the second connection")
        XCTAssertFalse(keeper.mustGo(opened: hls, isPlaying: false, isHungry: false, at: start + 60), "small files need no connection of their own")
        XCTAssertTrue(keeper.mustGo(opened: ts, isPlaying: false, isHungry: false, at: start + 600))
    }

    func testAShortWaitIsNoReasonToGo() {
        let ts = (at: start, format: "mpegts")
        var keeper = LivePictureGuard()
        XCTAssertFalse(keeper.mustGo(opened: ts, isPlaying: true, isHungry: true, at: start + 100))
        XCTAssertFalse(keeper.mustGo(opened: ts, isPlaying: true, isHungry: true, at: start + 101))
        XCTAssertFalse(keeper.mustGo(opened: ts, isPlaying: true, isHungry: false, at: start + 101.5))
        XCTAssertFalse(keeper.mustGo(opened: ts, isPlaying: true, isHungry: true, at: start + 102))
        XCTAssertTrue(keeper.mustGo(opened: ts, isPlaying: true, isHungry: true, at: start + 104.1))
        XCTAssertFalse(keeper.mustGo(opened: nil, isPlaying: true, isHungry: true, at: start + 110), "no second connection, so not its fault")
    }

    func testABrokenConnectionIsTriedAgainOnlyWhereThatHelps() {
        XCTAssertTrue(LivePictureGuard.isWorthAnotherTry(opened: (start, "hls"), at: start + 31))
        XCTAssertFalse(LivePictureGuard.isWorthAnotherTry(opened: (start, "hls"), at: start + 10))
        XCTAssertFalse(LivePictureGuard.isWorthAnotherTry(opened: (start, "mpegts"), at: start + 100))
        XCTAssertFalse(LivePictureGuard.isWorthAnotherTry(opened: nil, at: start))
    }
}
