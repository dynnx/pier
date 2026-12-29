import XCTest

/// A child's daily time.
@MainActor
final class KidsClockTests: XCTestCase {
    private var d: UserDefaults { ProfileSpace.current.defaults }

    override func setUp() async throws {
        PlayerViewModel.current = nil
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        KidsClock.shared.beat(inFront: false)
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        ProfileStore.shared.active = Profile(kid: KidSettings(dailyMinutes: 1))
        // The TV is one for all tests: nothing of the last one may be left on it.
        forget(); (tv.takes, tv.sight, tv.heardAt) = (0, .silent, nil)
        clear()
    }
    override func tearDown() async throws {
        dayAge = nil
        clear()
        ProfileStore.shared.active = Profile()
        ProfileSpace.current = ProfileSpace(id: "test-parent")
    }
    private func clear() {
        d.removePersistentDomain(forName: ProfileSpace(id: "test-kid").suite)
        UserDefaults.standard.removeObject(forKey: GrownUpFilms.key)
        KidsClock.shared.tick(0)
        guard let dayAge else { return }
        // Counting makes a day; it gets a beginning of its own.
        KidsClock.shared.tick(1)
        var gmt = Calendar(identifier: .gregorian); gmt.timeZone = .gmt
        let day = SteadyDay(d.string(forKey: "kids.clock.day")!, clock: Date(timeIntervalSince1970: 20_000 * 86400 + dayAge), calendar: gmt)
        d.set(try! JSONEncoder().encode(day), forKey: "kids.clock.steady")
        d.set(0, forKey: "kids.clock.seconds")
        KidsClock.shared.tick(0)
    }
    /// How many seconds ago the day began that is being counted. Nil: by the clock on the wall.
    private var dayAge: Double?
    /// So a test says the same at any time of the day.
    private func dayBegan(_ seconds: Double) { dayAge = seconds; clear() }

    /// Runs somewhere with another date than London has at this moment.
    private func elsewhere(_ run: (_ here: String) -> Void) {
        let hour = Calendar(identifier: .gregorian).dateComponents(in: .gmt, from: Date()).hour!
        setenv("TZ", hour < 12 ? "Etc/GMT+12" : "Etc/GMT-12", 1)
        NSTimeZone.resetSystemTimeZone()
        defer { unsetenv("TZ"); NSTimeZone.resetSystemTimeZone() }
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        run(format.string(from: Date()))
    }

    func testTheDayIsTheOneHere() {
        elsewhere { here in
            KidsClock.shared.tick(15)
            XCTAssertEqual(d.string(forKey: "kids.clock.day"), here)
        }
    }

    func testTimeUsedUpUnderTomorrowsDateCountsTodayAndNotTomorrow() {
        d.set("2999-01-01", forKey: "kids.clock.day")
        d.set(60, forKey: "kids.clock.seconds")
        KidsClock.shared.tick(0)
        XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertNotEqual(d.string(forKey: "kids.clock.day"), "2999-01-01")
        d.set("2001-01-01", forKey: "kids.clock.day")
        KidsClock.shared.tick(0)
        XCTAssertFalse(KidsClock.shared.isUp)
    }

    /// BUG 558: with the date set forward the day was new.
    func testADateSetForwardGivesNoNewDay() throws {
        KidsClock.shared.tick(60)
        XCTAssertTrue(KidsClock.shared.isUp)
        // The clock says another day than the one that is being counted.
        let kept = try XCTUnwrap(d.data(forKey: "kids.clock.steady").flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any], "only a date was kept")
        func count(as name: String, over: Bool = false) throws {
            var day = kept, ends = try XCTUnwrap(kept["ends"] as? [String: Any])
            day["name"] = name
            if over { ends["up"] = 0 }
            day["ends"] = ends
            d.set(try JSONSerialization.data(withJSONObject: day), forKey: "kids.clock.steady")
            d.set(name, forKey: "kids.clock.day")
            KidsClock.shared.tick(0)
        }
        try count(as: "2001-01-01")
        XCTAssertTrue(KidsClock.shared.isUp, "that day isn't over")
        try count(as: "2001-01-01", over: true)
        XCTAssertFalse(KidsClock.shared.isUp)
    }

    func testADayEndsAtTheMidnightThatWasAhead() {
        let start = Calendar.current.startOfDay(for: Date(timeIntervalSince1970: 1_800_000_000)), clock = start + 20 * 3600
        let day = SteadyDay("a", now: SteadyMoment(boot: "a", up: 1000), clock: clock)
        XCTAssertTrue(day.isOn(SteadyMoment(boot: "a", up: 1000 + 4 * 3600 - 1)))
        XCTAssertFalse(day.isOn(SteadyMoment(boot: "a", up: 1000 + 4 * 3600)))
        XCTAssertFalse(day.isOn(SteadyMoment(boot: "b", up: 5)), "after a restart the clock is asked")
        XCTAssertEqual(day.passed(SteadyMoment(boot: "a", up: 1060)), 20 * 3600 + 60)
    }

    /// BUG 573: with the clock at 23:00 before the first look of the day, the day was over an hour later.
    func testAClockSetToTheEveningEndsNoDayEarly() {
        let midnight = Calendar.current.startOfDay(for: Date(timeIntervalSince1970: 1_800_000_000))
        func at(_ hours: Double, _ boot: String = "a") -> SteadyMoment { SteadyMoment(boot: boot, up: 100_000 + hours * 3600) }
        let last = SteadyDay("a", now: at(-4), clock: midnight - 4 * 3600)
        XCTAssertEqual(last.ends, at(0))
        XCTAssertEqual(SteadyDay("b", after: last, now: at(8), clock: midnight + 23 * 3600).ends.up, at(24).up, accuracy: 0.01)
        XCTAssertEqual(SteadyDay("b", after: last, now: at(56), clock: midnight + 23 * 3600).ends.up, at(72).up, accuracy: 0.01, "days without a look")
        XCTAssertEqual(SteadyDay("b", after: last, now: at(8), clock: midnight + 8 * 3600).ends.up, at(24).up, accuracy: 0.01)
        XCTAssertEqual(SteadyDay("b", after: last, now: SteadyMoment(boot: "b", up: 60), clock: midnight + 23 * 3600).ends.up, 3660, accuracy: 0.01, "after a restart")
    }
    private var begun = 0   // Days with new time.
    /// The days one after the other, each looked at once: `hour` after the end of the first, in a zone that is `zone` hours ahead of
    /// it, with a clock that is `off` hours wrong. Says after how many hours each ends.
    private func days(_ looks: [(hour: Double, zone: Double, off: Double)]) -> [Double] {
        func calendar(_ zone: Double) -> Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(secondsFromGMT: Int(zone * 3600))!; return c }
        func at(_ hours: Double) -> SteadyMoment { SteadyMoment(boot: "a", up: 1_000_000 + hours * 3600) }
        let midnight = calendar(0).startOfDay(for: Date(timeIntervalSince1970: 1_800_000_000))
        func name(_ clock: Date, _ zone: Double) -> String {
            clock.formatted(Date.ISO8601FormatStyle(timeZone: TimeZone(secondsFromGMT: Int(zone * 3600))!).year().month().day())
        }
        let first = midnight - 4 * 3600
        var last = SteadyDay(name(first, 0), now: at(-4), clock: first, calendar: calendar(0))
        XCTAssertEqual(last.ends, at(0))
        return looks.map { look in
            let clock = midnight + (look.hour + look.off) * 3600
            // As `KidsClock` does it: a day that is still on is not begun again.
            if !last.isOn(at(look.hour)) {
                let date = name(clock, look.zone)
                if date != last.name { begun += 1 }
                last = SteadyDay(date, after: last, now: at(look.hour), clock: clock, calendar: calendar(look.zone))
            }
            return ((last.ends.up - 1_000_000) / 36).rounded() / 100
        }
    }

    /// The day went on to end at the midnight of the zone the phone came from, every day.
    func testAfterAFlightTheDayEndsAtTheMidnightHere() {
        // Eight hours west: midnight is at 8. What was watched before that is the same date and still counts.
        XCTAssertEqual(days([(1, -8, 0), (7.5, -8, 0), (24, -8, 0), (48, -8, 0)]), [8, 8, 32, 56])
        XCTAssertEqual(days([(1, -3, 0), (20, -3, 0), (30, -3, 0)]), [3, 27, 51])
        // First looked at on the next date there.
        XCTAssertEqual(days([(9, -8, 0), (33, -8, 0)]), [32, 56])
        // East: midnight is at 19, 43 …
        XCTAssertEqual(days([(3, 5, 0), (30, 5, 0), (50, 5, 0)]), [19, 43, 67])
        XCTAssertEqual(days([(100, 5, 0)]), [115])
    }
    /// The zone can be changed by hand, too: there and back brings no more days than there are.
    func testZonesThereAndBackBringNoDayMore() {
        for zone in stride(from: -12.0, through: 14, by: 1) {
            var looks: [(hour: Double, zone: Double, off: Double)] = []
            for i in 0..<(10 * 24) { looks.append((Double(i) + 0.5, i / 12 % 2 == 0 ? zone : 0, 0)) }
            begun = 0; _ = days(looks)
            XCTAssertLessThanOrEqual(begun, 11, "\(zone)")
        }
    }
    /// A clock that was wrong and is put right: a day later it is believed. One that is set forward every morning brings nothing.
    func testAClockThatWasPutRightIsBelievedAgain() {
        XCTAssertEqual(days([(8, 0, 15), (30, 0, 15), (60, 0, 0), (90, 0, 0)]), [24, 57, 81, 96])
        for off in stride(from: -11.0, through: 23, by: 1) {
            var looks: [(hour: Double, zone: Double, off: Double)] = []
            for i in 0..<(10 * 24) { looks.append((Double(i) + 0.5, 0, i / 12 % 2 == 0 ? off : 0)) }
            begun = 0; _ = days(looks)
            XCTAssertLessThanOrEqual(begun, 11, "\(off)")
        }
    }
    func testSummerTimeMakesNoLongDay() throws {
        var calendar = Calendar(identifier: .gregorian); calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let midnight = try XCTUnwrap(calendar.date(from: DateComponents(year: 2027, month: 3, day: 14)))
        func at(_ hours: Double) -> SteadyMoment { SteadyMoment(boot: "a", up: 100_000 + hours * 3600) }
        let last = SteadyDay("a", now: at(-4), clock: midnight - 4 * 3600, calendar: calendar)
        XCTAssertEqual(SteadyDay("b", after: last, now: at(8), clock: midnight + 8 * 3600, calendar: calendar).ends.up, at(23).up, accuracy: 0.01)
    }
    /// How long a day has been on: what was watched before it began is not taken from it.
    func testADayAfterAFlightKnowsWhenItBegan() {
        var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let midnight = calendar.startOfDay(for: Date(timeIntervalSince1970: 1_800_000_000))
        func at(_ hours: Double) -> SteadyMoment { SteadyMoment(boot: "a", up: 1_000_000 + hours * 3600) }
        let last = SteadyDay("a", now: at(-4), clock: midnight - 4 * 3600, calendar: calendar)
        calendar.timeZone = TimeZone(secondsFromGMT: -8 * 3600)!
        let long = SteadyDay("b", after: last, now: at(1), clock: midnight + 3600, calendar: calendar)
        XCTAssertEqual(long.ends.up, at(32).up, accuracy: 0.01)
        XCTAssertEqual(long.passed(at(2)), 2 * 3600, accuracy: 0.01)
        XCTAssertEqual(SteadyDay("a", after: last, now: at(1), clock: midnight + 3600, calendar: calendar).passed(at(2)), 26 * 3600, accuracy: 0.01)
        calendar.timeZone = TimeZone(secondsFromGMT: 5 * 3600)!
        XCTAssertEqual(SteadyDay("b", after: last, now: at(3), clock: midnight + 3 * 3600, calendar: calendar).passed(at(4)), 4 * 3600, accuracy: 0.01)
    }

    /// The same through the clock itself: what the last day says is kept.
    func testTheNextDayKnowsTheLastOne() throws {
        KidsClock.shared.tick(1)
        func kept() throws -> SteadyDay { try JSONDecoder().decode(SteadyDay.self, from: XCTUnwrap(d.data(forKey: "kids.clock.steady"))) }
        // The last day ended two hours ago, whatever the clock says now.
        var day = try kept()
        let now = SteadyMoment.now
        let shift = Date().timeIntervalSince(Calendar.current.startOfDay(for: Date())) < 4 * 3600 ? 10.0 : 2
        try XCTSkipUnless(now.up > shift * 3600)
        day.name = "2001-01-01"; day.ends.up = now.up - shift * 3600
        d.set(try JSONEncoder().encode(day), forKey: "kids.clock.steady")
        d.set("2001-01-01", forKey: "kids.clock.day")
        KidsClock.shared.tick(1)
        XCTAssertEqual(try kept().ends.up, now.up + (24 - shift) * 3600, accuracy: 5)
    }

    // MARK: What counts

    private let start = ContinuousClock.now
    private func beat(_ seconds: Double, inFront: Bool) { KidsClock.shared.beat(inFront: inFront, now: start + .seconds(seconds)) }
    private var counted: Int { d.integer(forKey: "kids.clock.seconds") }

    func testAVideoBehindAnotherAppCounts() {
        let player = PlayerViewModel(film: "tt1")
        PlayerViewModel.current = player
        beat(0, inFront: true)
        for i in 1...3 { beat(Double(i) * 15, inFront: false) }
        XCTAssertEqual(counted, 45)
        XCTAssertFalse(player.closed)
        beat(60, inFront: false)
        XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertTrue(player.closed, "it stops there too")
    }

    func testAPausedVideoOrNoneDoesNotCountThere() {
        let player = PlayerViewModel(film: "tt1")
        PlayerViewModel.current = player
        player.pause()
        beat(0, inFront: true)
        beat(5, inFront: false)
        beat(20, inFront: false)
        beat(40, inFront: true)
        XCTAssertEqual(counted, 5)
        player.close()
        beat(45, inFront: false)
        beat(3600, inFront: true)
        XCTAssertEqual(counted, 10, "a night's sleep is no watching")
    }

    func testTheNextChildStartsWithTheirOwnTime() {
        beat(0, inFront: true)
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        d.removePersistentDomain(forName: ProfileSpace(id: "test-parent").suite)
        beat(15, inFront: true)
        XCTAssertEqual(counted, 0)
        d.removePersistentDomain(forName: ProfileSpace(id: "test-parent").suite)
    }

    // MARK: The TV

    private var tv: CastStore { .shared }
    private func cast(at place: Double = 1000) -> PlayerViewModel {
        let player = PlayerViewModel(film: "tt1")
        PlayerViewModel.current = player
        tv.media = CastMedia(url: player.currentURL)
        tv.playerState = .playing
        tv.duration = 6000
        tv.position = place
        tv.heardAt = nil
        player.castStarted()
        return player
    }

    func testAFilmOnTheTVCountsWhileThePhoneSleepsAndIsStopped() async {
        let player = cast()
        defer { tv.media = nil }
        beat(0, inFront: false)
        tv.position += 40
        beat(40, inFront: true)
        XCTAssertEqual(counted, 40)
        XCTAssertTrue(tv.isCasting)
        tv.position += 21
        beat(61, inFront: true)
        XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertTrue(player.closed)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(tv.isCasting)
    }

    /// The child leaves the player: the cast goes on, so the time does too.
    func testTheTVCountsAndIsStoppedWithoutAPlayer() async {
        cast().close()
        defer { tv.media = nil }
        PlayerViewModel.current = nil
        beat(0, inFront: false)
        for second in [15.0, 30, 45] { beat(second, inFront: false) }
        XCTAssertEqual(counted, 45)
        beat(60, inFront: false)
        XCTAssertTrue(KidsClock.shared.isUp, "the page that says so is up")
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(tv.isCasting)
    }

    func testAPausedFilmDoesNotCount() {
        _ = cast()
        defer { tv.media = nil }
        tv.playerState = .paused
        beat(0, inFront: false)
        beat(15, inFront: false)
        beat(3600, inFront: false)
        XCTAssertEqual(counted, 0)
    }

    /// The first call after the sleep comes before the TV was asked again: what it said before says nothing about the time since.
    func testAfterASleepTheTVIsAskedFirst() throws {
        dayBegan(20 * 3600)
        _ = cast()
        defer { tv.media = nil }
        beat(0, inFront: true)
        tv.heardAt = start + .seconds(14)
        tv.position += 14
        beat(3600, inFront: true)
        XCTAssertEqual(counted, 0)
        XCTAssertTrue(KidsClock.shared.isWaiting)
        tv.heardAt = start + .seconds(3602)
        tv.position = 1030
        tv.playerState = .paused
        beat(3602, inFront: true)
        XCTAssertEqual(counted, 30, "it was paused with the TV's own remote after half a minute")
        XCTAssertFalse(KidsClock.shared.isWaiting)
    }

    /// A film of 100 minutes, stopped after 30 seconds, and the phone comes back hours later.
    func testAFilmStoppedMeanwhileCountsAsFarAsItGot() async throws {
        dayBegan(20 * 3600)
        _ = cast()
        beat(0, inFront: true)
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        tv.position = 1030
        await tv.stop()
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        beat(7200, inFront: true)
        XCTAssertEqual(counted, 30)
        XCTAssertFalse(KidsClock.shared.isUp)
    }

    /// BUG 513: the phone slept, and on waking the TV has no trace of the film any more. A whole one was free that way.
    func testAFilmNobodyCanSayTheEndOfCounts() throws {
        dayBegan(20 * 3600)
        _ = cast()
        defer { tv.media = nil }
        beat(0, inFront: true)
        tv.ended = CastEnded(url: tv.media!.url, place: 1014, unseen: 46)
        tv.media = nil
        beat(9000, inFront: true)
        XCTAssertEqual(counted, 60)
        XCTAssertTrue(KidsClock.shared.isUp)
    }

    /// Never more than the time that passed.
    func testOnlyTheTimeAwayCounts() {
        _ = cast()
        defer { tv.media = nil }
        beat(0, inFront: true)
        tv.ended = CastEnded(url: tv.media!.url, place: 1014, unseen: 4000)
        tv.media = nil
        beat(30, inFront: true)
        XCTAssertEqual(counted, 30)
    }

    /// A film watched to its end last evening, with the phone asleep until the next morning.
    func testLastEveningsFilmIsNotTakenFromThisMorning() {
        let today = 9 * 3600.0
        dayBegan(today)
        defer { tv.media = nil }
        for isOver in [false, true] {
            clear()
            limit(300)
            _ = cast()
            beat(0, inFront: true)
            tv.position = 4000
            if isOver { tv.ended = CastEnded(url: tv.media!.url, place: 4000); tv.media = nil }
            beat(today + 5000, inFront: true)
            XCTAssertEqual(counted, 0, "over \(isOver)")
        }
    }

    func testAFilmStartedAgainAtTheTVCounts() throws {
        dayBegan(20 * 3600)
        _ = cast()
        defer { tv.media = nil }
        beat(0, inFront: true)
        tv.position = 40
        beat(3600, inFront: true)
        XCTAssertEqual(counted, 40)
    }

    // MARK: A TV that Pier has lost sight of (BUG 549)

    private static let leftKey = "kids.clock.tv"
    private func turnBack(_ seconds: Double, _ key: String = leftKey) throws -> Data {
        var left = try XCTUnwrap(d.data(forKey: key).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any], "nothing was written down")
        var at = try XCTUnwrap(left["at"] as? [String: Any])
        at["up"] = try XCTUnwrap(at["up"] as? Double) - seconds
        left["at"] = at
        left["clock"] = try XCTUnwrap(left["clock"] as? Double) - seconds
        return try JSONSerialization.data(withJSONObject: left)
    }
    /// Pier is closed while the TV plays, and opened again after `seconds`. Memory is empty then; what is on the phone stays.
    private func reopen(after seconds: Double, _ sight: CastTrace.Sight, wait: Bool = true) async throws {
        tv.media = nil
        tv.ended = nil
        PlayerViewModel.castSpace = nil
        tv.sight = sight
        let kept = try turnBack(seconds)
        // A new start of the app knows of nobody.
        d.removeObject(forKey: Self.leftKey)
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        KidsClock.shared.beat(inFront: false, now: start)
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        d.set(kept, forKey: Self.leftKey)
        beat(1, inFront: true)
        if wait { await settled() }
    }
    private func settled() async {
        for _ in 0..<50 where KidsClock.shared.isAsking { try? await Task.sleep(for: .milliseconds(10)) }
        try? await Task.sleep(for: .milliseconds(30))
    }
    private func limit(_ minutes: Int) { ProfileStore.shared.active = Profile(kid: KidSettings(dailyMinutes: minutes)) }

    func testAFilmThatPlayedOnWhilePierWasClosedCountsAndIsStopped() async throws {
        dayBegan(20 * 3600)
        _ = cast()
        defer { tv.media = nil; tv.isStopped = false; tv.sight = .silent }
        beat(0, inFront: true)
        try await reopen(after: 120, .on(place: 1100, isPlaying: true))
        XCTAssertEqual(counted, 60, "100 seconds, and never more than there was left")
        XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertTrue(tv.isStopped)
        XCTAssertNil(d.data(forKey: Self.leftKey))
    }

    func testWhatTheTVSaysGoesBeforeAGuess() async throws {
        dayBegan(20 * 3600)
        defer { tv.media = nil; tv.isStopped = false; tv.sight = .silent }
        for (sight, expected) in [(CastTrace.Sight.on(place: 1030, isPlaying: false), 30), (.gone(at: 1040), 40), (.gone(at: nil), 3600), (.silent, 3600)] {
            clear()
            limit(300)
            _ = cast()
            beat(0, inFront: true)
            try await reopen(after: 3600, sight)
            XCTAssertEqual(Double(counted), Double(expected), accuracy: 1, "\(sight)")
            XCTAssertFalse(tv.isStopped)
        }
    }

    func testNoMoreThanTheRestOfTheFilmAndTwoHoursOfAChannel() async throws {
        dayBegan(20 * 3600)
        defer { tv.media = nil; tv.sight = .silent }
        for (isLive, place, expected) in [(false, 5900.0, 100), (true, 0, 7200)] {
            clear()
            limit(600)
            _ = cast(at: place)
            tv.media?.isLive = isLive
            beat(0, inFront: true)
            try await reopen(after: 12000, .silent)
            XCTAssertEqual(Double(counted), Double(expected), accuracy: 1)
            XCTAssertNil(d.data(forKey: Self.leftKey), "and never again")
        }
    }

    func testAPausedFilmStaysFreeAndYesterdayToo() async throws {
        defer { tv.media = nil; tv.sight = .silent }
        limit(300)
        _ = cast()
        tv.playerState = .paused
        beat(0, inFront: false)
        try await reopen(after: 30, .silent)
        XCTAssertEqual(counted, 0)
        clear()
        _ = cast(at: 5000)
        beat(0, inFront: false)
        try await reopen(after: 86400 + 5000, .silent)
        XCTAssertEqual(counted, 0, "it was over before midnight")
    }

    /// The Wi-Fi is off for a while with Pier open. The cast is called over, and the TV plays on.
    func testAfterLostWiFiItCountsOnAndIsStoppedWhenTheTVIsBack() async {
        _ = cast()
        defer { tv.media = nil; tv.isStopped = false; tv.sight = .silent }
        beat(0, inFront: false)
        beat(15, inFront: false)
        tv.ended = CastEnded(url: tv.media!.url, place: 1000, unseen: 15, isLost: true)
        tv.media = nil
        beat(30, inFront: false)
        await settled()
        beat(45, inFront: false)
        await settled()
        XCTAssertEqual(counted, 45)
        XCTAssertFalse(tv.isStopped)
        tv.sight = .on(place: 1045, isPlaying: true)
        beat(60, inFront: false)
        await settled()
        XCTAssertEqual(counted, 60)
        XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertTrue(tv.isStopped)
        // In front the time counts once, not twice.
        clear()
        limit(300)
        tv.sight = .silent
        _ = cast()
        beat(70, inFront: true)
        tv.ended = CastEnded(url: tv.media!.url, place: 1000, isLost: true)
        tv.media = nil
        for second in [80.0, 90, 100] { beat(second, inFront: true); await settled() }
        XCTAssertEqual(counted, 30)
    }

    /// The phone sleeps with a cast on, and on waking the TV can't be found: that time counts once, and what the TV says goes first.
    func testSleepAndThenALostTVCountsOnce() async throws {
        dayBegan(20 * 3600)
        defer { tv.media = nil; tv.sight = .silent }
        for (sight, expected) in [(CastTrace.Sight.silent, 1812), (.on(place: 2812, isPlaying: true), 1812), (.gone(at: 1600), 600)] {
            clear()
            limit(300)
            tv.sight = sight
            tv.heardAt = nil
            _ = cast()
            beat(0, inFront: false)
            tv.heardAt = start
            beat(1800, inFront: false)
            XCTAssertTrue(KidsClock.shared.isWaiting)
            d.set(try turnBack(1812), forKey: Self.leftKey)
            tv.ended = CastEnded(url: tv.media!.url, place: 1000, unseen: 1812, isLost: true)
            tv.media = nil
            beat(1812, inFront: false)
            await settled()
            XCTAssertEqual(Double(counted), Double(expected), accuracy: 1, "\(sight)")
        }
        tv.heardAt = nil
    }

    /// Pier was closed for an hour, and the child sends the next film before the TV has answered.
    func testTheNextFilmDoesNotHideTheHourBefore() async throws {
        dayBegan(20 * 3600)
        defer { tv.media = nil; tv.sight = .silent; tv.takes = 0 }
        limit(300)
        _ = cast()
        beat(0, inFront: true)
        tv.takes = 0.1
        try await reopen(after: 3600, .silent, wait: false)
        XCTAssertTrue(KidsClock.shared.isAsking)
        _ = cast()
        tv.media?.url = URL(string: "http://film.invalid/next.mp4")!
        beat(3, inFront: true)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(Double(counted), 3602, accuracy: 2)
        XCTAssertFalse(KidsClock.shared.isAsking)
        XCTAssertNotNil(d.data(forKey: Self.leftKey), "the next one is followed")
    }

    // MARK: A second TV (BUG 610)

    private func forget() { (tv.media, tv.ended, tv.id, tv.sights, tv.stopped, tv.isStopped, tv.playerState) = (nil, nil, "tv", [:], [], false, .playing) }
    /// The first TV plays on out of reach, and the child sends another film to a second one.
    private func castToASecondTV() async {
        _ = cast()
        beat(0, inFront: false)
        tv.ended = CastEnded(url: tv.media!.url, place: 1000, isLost: true)
        tv.media = nil
        beat(10, inFront: false)
        await settled()
        tv.id = "second"
        _ = cast(at: 0)
        tv.media?.url = URL(string: "http://film.invalid/next.mp4")!
        beat(20, inFront: false)
        await settled()
    }

    func testTheFirstTVCountsAfterASecondOneStopped() async {
        defer { forget() }
        limit(300)
        await castToASecondTV()
        XCTAssertEqual(counted, 20, "two TVs at once are the same time")
        beat(30, inFront: false); await settled()
        XCTAssertEqual(counted, 30)
        tv.playerState = .paused
        beat(35, inFront: false); await settled()
        beat(45, inFront: false); await settled()
        XCTAssertEqual(counted, 45, "the second one is paused, the first plays")
        await tv.stop()
        beat(55, inFront: false); await settled()
        beat(65, inFront: false); await settled()
        XCTAssertEqual(counted, 65)
        tv.sights["tv"] = .gone(at: nil)
        beat(70, inFront: false); await settled()
        let sofar = counted
        beat(85, inFront: false); await settled()
        XCTAssertEqual(counted, sofar, "nothing plays any more")
    }

    func testBothTVsStopWhenTheTimeIsUp() async {
        defer { forget() }
        await castToASecondTV()
        tv.sights["tv"] = .on(place: 1020, isPlaying: true)
        for second in [35.0, 50, 65] { beat(second, inFront: false); await settled() }
        XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertEqual(tv.stopped, ["tv"])
        XCTAssertNil(tv.media, "the second one")
    }

    /// Pier was closed for an hour with both on: before midnight all of it counts, and after it only what came since (BUG 729).
    func testTwoTVsOverMidnightCountFromMidnightAndStopOnTime() async throws {
        for (age, isUp) in [(20 * 3600.0, true), (300, false)] {
            forget()
            limit(10)
            dayBegan(age)
            await castToASecondTV()
            let before = counted
            var films = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(d.data(forKey: "kids.clock.tvs"))) as? [[String: Any]])
            var at = try XCTUnwrap(films[0]["at"] as? [String: Any]); at["up"] = try XCTUnwrap(at["up"] as? Double) - 3600
            films[0]["at"] = at
            d.set(try JSONSerialization.data(withJSONObject: films), forKey: "kids.clock.tvs")
            tv.sights = ["tv": .on(place: 4620, isPlaying: true), "second": .gone(at: 600)]
            try await reopen(after: 3600, .silent)
            XCTAssertEqual(KidsClock.shared.isUp, isUp, "\(age)")
            XCTAssertEqual(tv.stopped, isUp ? ["tv"] : [], "\(age)")
            if isUp { XCTAssertEqual(counted, 600, "never more than there was left"); continue }
            XCTAssertEqual(Double(counted - before), 300, accuracy: 5, "last evening's part is not taken from today")
            for i in 1...10 { beat(1 + Double(i) * 15, inFront: false); await settled() }
            XCTAssertFalse(KidsClock.shared.isUp)
            for i in 11...20 { beat(1 + Double(i) * 15, inFront: false); await settled() }
            XCTAssertTrue(KidsClock.shared.isUp, "the new day's ten minutes are over")
            XCTAssertEqual(tv.stopped, ["tv"])
        }
        forget()
    }

    /// Pier was closed with both on.
    func testAfterAnHourWithPierClosedBothAreAskedAndTheTimeCountsOnce() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(300)
        await castToASecondTV()
        let kept = try XCTUnwrap(d.data(forKey: "kids.clock.tvs")), before = counted
        var films = try XCTUnwrap(JSONSerialization.jsonObject(with: kept) as? [[String: Any]])
        XCTAssertEqual(films.count, 1)
        var at = try XCTUnwrap(films[0]["at"] as? [String: Any]); at["up"] = try XCTUnwrap(at["up"] as? Double) - 3600
        films[0]["at"] = at
        d.set(try JSONSerialization.data(withJSONObject: films), forKey: "kids.clock.tvs")
        tv.sights = ["tv": .on(place: 4620, isPlaying: true), "second": .gone(at: 600)]
        try await reopen(after: 3600, .silent)
        XCTAssertEqual(Double(counted - before), 3600, accuracy: 5)
        XCTAssertNil(d.data(forKey: Self.leftKey), "the second one is over"); XCTAssertNotNil(d.data(forKey: "kids.clock.tvs"))
    }

    /// The TV answers slowly, and the page looks again meanwhile.
    func testASlowAnswerStillCountsTheTimeAway() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.takes = 0; tv.sight = .silent }
        limit(300)
        _ = cast()
        beat(0, inFront: false)
        tv.takes = 0.2
        try await reopen(after: 3600, .silent, wait: false)
        beat(3, inFront: true)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(Double(counted), 3602, accuracy: 3)
    }

    /// The child sends the same film to the TV once more before the TV has said how far it got (BUG 610).
    func testTheSameFilmSentAgainBeforeTheAnswerStillCountsTheTimeAway() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.takes = 0; tv.sight = .silent }
        for beatFirst in [false, true] {
            forget(); d.removeObject(forKey: "kids.clock.seconds")
            limit(300)
            _ = cast()
            beat(0, inFront: false)
            tv.takes = 0.2
            try await reopen(after: 3600, .on(place: 4600, isPlaying: true), wait: false)
            _ = cast(at: 4600)
            if beatFirst { beat(3, inFront: true) }
            try await Task.sleep(for: .milliseconds(400))
            beat(6, inFront: true); beat(16, inFront: true); await settled()
            XCTAssertEqual(Double(counted), 3612, accuracy: 8, "beat first \(beatFirst)")
        }
    }

    /// The child's film plays on while a grown-up's profile is open, and still does when the child is back.
    func testAFilmThatPlayedOnForSomebodyElseCountsWhenTheChildIsBack() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(300)
        _ = cast()
        beat(0, inFront: false)
        d.set(try turnBack(600), forKey: Self.leftKey)
        ProfileSpace.current = ProfileSpace(id: "test-parent"); beat(1, inFront: true)
        ProfileSpace.current = ProfileSpace(id: "test-kid"); tv.position = 1600
        beat(2, inFront: true); await settled()
        XCTAssertEqual(Double(counted), 600, accuracy: 3)
    }

    // MARK: The system's player

    private func openInSystemPlayer(_ player: PlayerViewModel) -> (film: @MainActor () -> KidsClock.Film?, set: (Double, Bool) -> Void, stopped: () -> Bool) {
        var place = 1000.0, isPlaying = true, stopped = false
        player.pause()
        let film: @MainActor () -> KidsClock.Film? = { KidsClock.Film(url: player.currentURL, place: place, heard: .now + .seconds(9999), isPlaying: isPlaying) }
        KidsClock.shared.systemPlayer = .init(space: player.space, film: film) { stopped = true; player.seek(to: place) }
        return (film, { place = $0; isPlaying = $1 }, { stopped })
    }

    func testAirPlayVideoAndItsPictureInPictureCountAndAreStopped() {
        let player = PlayerViewModel(film: "tt1")
        PlayerViewModel.current = player
        defer { KidsClock.shared.systemPlayer = nil }
        let system = openInSystemPlayer(player)
        beat(0, inFront: true)
        beat(15, inFront: false)
        beat(30, inFront: false)
        XCTAssertEqual(counted, 30)
        system.set(1015, false)
        beat(30, inFront: false)
        beat(45, inFront: false)
        XCTAssertEqual(counted, 30, "a pause is no watching")
        system.set(1015, true)
        beat(45, inFront: false)
        system.set(1050, true)
        beat(80, inFront: false)
        XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertTrue(system.stopped())
        XCTAssertTrue(player.closed)
        XCTAssertEqual(player.position, 1050, "its place is kept")
        XCTAssertNil(KidsClock.shared.systemPlayer)
    }

    func testAGrownUpsPictureInPictureIsLeftAlone() {
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        let system = openInSystemPlayer(PlayerViewModel(film: "tt1"))
        defer { KidsClock.shared.systemPlayer = nil }
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        beat(0, inFront: false)
        beat(15, inFront: false)
        XCTAssertEqual(counted, 0)
        KidsClock.shared.tick(60)
        beat(16, inFront: false)
        XCTAssertFalse(system.stopped())
    }

    func testAGrownUpsFilmOnTheTVIsLeftAlone() async {
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        let player = cast()
        player.close()
        defer { CastStore.shared.media = nil }
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        beat(0, inFront: false)
        beat(40, inFront: false)
        XCTAssertEqual(counted, 0)
        d.set(60, forKey: "kids.clock.seconds")
        d.set("2999-01-01", forKey: "kids.clock.day")
        beat(41, inFront: true)
        XCTAssertTrue(KidsClock.shared.isUp)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertTrue(CastStore.shared.isCasting)
    }

    // MARK: A stop that didn't reach the TV (BUG 833)

    private static let owedKey = "kids.clock.owed"
    /// The Wi-Fi goes off seconds before the time is up, and the cast isn't called over yet.
    private func stoppedInVain() async {
        _ = cast()
        for i in 0...4 { beat(Double(i) * 15, inFront: false) }
        XCTAssertTrue(KidsClock.shared.isUp)
        await settled(); XCTAssertNil(tv.media)
        beat(75, inFront: true); await settled()
        XCTAssertEqual(tv.stopped, [])
    }

    func testAStopThatDidNotReachTheTVIsSentAgain() async {
        defer { forget() }
        await stoppedInVain()
        let before = counted
        tv.sight = .on(place: 1075, isPlaying: true)
        for i in 6...9 { beat(Double(i) * 15, inFront: true); await settled() }
        XCTAssertEqual(tv.stopped, ["tv"], "once, for then it is off")
        XCTAssertEqual(counted, before, "the time is counted as ever")
        XCTAssertNil(d.data(forKey: Self.owedKey))
    }
    /// The stop is sent once more when the TV answered, but plays on.
    func testItIsKeptUntilTheTVSaysItIsOff() async {
        defer { forget() }
        await stoppedInVain()
        for i in 6...7 { tv.sight = .on(place: 1075, isPlaying: true); beat(Double(i) * 15, inFront: true); await settled() }
        XCTAssertEqual(tv.stopped, ["tv", "tv"])
    }
    func testItIsSentAlsoAfterPierWasClosed() async {
        defer { forget() }
        await stoppedInVain()
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        KidsClock.shared.beat(inFront: false, now: start)
        tv.ended = nil; PlayerViewModel.castSpace = nil
        tv.sight = .on(place: 1100, isPlaying: true)
        await settled(); XCTAssertEqual(tv.stopped, [], "nobody else's business")
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        beat(1, inFront: true); await settled()
        XCTAssertEqual(tv.stopped, ["tv"])
    }
    func testWhatAnotherPersonPutOnSinceIsLeftAlone() async {
        defer { forget() }
        await stoppedInVain()
        // Something else is on.
        tv.sight = .gone(at: nil)
        beat(90, inFront: true); await settled()
        tv.sight = .on(place: 5, isPlaying: true)
        beat(105, inFront: true); await settled()
        XCTAssertEqual(tv.stopped, [])
        // The very same film, sent by a grown-up from this phone.
        clear(); forget()
        tv.sight = .silent
        await stoppedInVain()
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        _ = cast()
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        tv.sight = .on(place: 5, isPlaying: true)
        for i in 6...8 { beat(Double(i) * 15, inFront: true); await settled() }
        XCTAssertEqual(tv.stopped, [])
        XCTAssertNotNil(tv.media)
    }
    func testTheNextDayBeginsWithoutIt() async throws {
        defer { forget() }
        await stoppedInVain()
        var kept = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(d.data(forKey: Self.owedKey))) as? [String: Any])
        kept["day"] = "2026-01-01"
        d.set(try JSONSerialization.data(withJSONObject: kept), forKey: Self.owedKey)
        tv.sight = .on(place: 1100, isPlaying: true)
        beat(90, inFront: true); await settled()
        XCTAssertEqual(tv.stopped, [])
    }
    /// It isn't stopped then, but counts on and is stopped at the end of that.
    func testMoreTimeGivenMeanwhile() async {
        defer { forget() }
        await stoppedInVain()
        KidsClock.shared.addTime(minutes: 1)
        let before = counted
        tv.sight = .on(place: 1090, isPlaying: true)
        beat(90, inFront: false); await settled()
        XCTAssertEqual(tv.stopped, []); XCTAssertFalse(KidsClock.shared.isUp)
        for i in 7...8 { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(Double(i) * 15, inFront: false); await settled() }
        XCTAssertGreaterThanOrEqual(counted - before, 30)
        for i in 9...12 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(Double(i) * 15, inFront: false); await settled() }
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }

    // MARK: Closed while the TV is still loading (BUG 833)

    private static let loadingKey = "kids.clock.loading"
    private func trace(at place: Double) -> CastTrace { CastTrace(url: URL(string: "http://film.invalid/film.mp4")!, place: place, duration: 6000, isPlaying: true, isLive: false) }
    /// Sent to the TV, Pier is closed before it answers, and opened again after `seconds`.
    private func closedWhileLoading(for seconds: Double, _ sight: CastTrace.Sight) async throws {
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        beat(0, inFront: true)
        XCTAssertNil(d.data(forKey: Self.leftKey), "it is still being sent")
        let kept = try turnBack(seconds, Self.loadingKey)
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        KidsClock.shared.sending(.refused, for: .current)
        KidsClock.shared.beat(inFront: false, now: start)
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        d.set(kept, forKey: Self.loadingKey)
        tv.sight = sight
        beat(1, inFront: true); await settled()
    }

    func testAFilmThatWasStillLoadingWhenPierWasClosedCountsAndIsStopped() async throws {
        dayBegan(20 * 3600); limit(10)
        defer { forget() }
        try await closedWhileLoading(for: 300, .on(place: 1290, isPlaying: true))
        XCTAssertEqual(Double(counted), 290, accuracy: 2)
        XCTAssertNil(d.data(forKey: Self.loadingKey))
        for i in 1...22 where !KidsClock.shared.isUp { tv.sight = .on(place: 1290 + Double(i) * 15, isPlaying: true); beat(1 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(Double(counted), 600, accuracy: 16)
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// Until the first picture a TV says that nothing is on.
    func testOpenedAgainWhileItStillLoads() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        try await closedWhileLoading(for: 5, .gone(at: nil))
        XCTAssertLessThan(counted, 10)
        beat(16, inFront: true); await settled()
        for i in 2...6 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(1 + Double(i) * 15, inFront: true); await settled() }
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    func testOneThatNeverStartedIsForgotten() async throws {
        dayBegan(20 * 3600); limit(10)
        defer { forget() }
        try await closedWhileLoading(for: 60, .gone(at: nil))
        XCTAssertLessThanOrEqual(counted, 61)
        XCTAssertNil(d.data(forKey: Self.loadingKey)); XCTAssertNil(d.data(forKey: Self.leftKey))
    }
    func testAStartThatFailedOrWentWellLeavesNothingBehind() async {
        defer { forget() }
        limit(10)
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        KidsClock.shared.sending(.refused, for: .current)
        XCTAssertNil(d.data(forKey: Self.loadingKey))
        beat(0, inFront: false); await settled()
        XCTAssertNil(d.data(forKey: Self.leftKey))
        // It plays: from here it counts like any other.
        KidsClock.shared.sending(.loading(CastTrace(url: PlayerViewModel(film: "tt1").currentURL, place: 1000, duration: 6000, isPlaying: true, isLive: false)), for: .current)
        _ = cast()
        for i in 1...3 { beat(Double(i) * 15, inFront: false); await settled() }
        XCTAssertNil(d.data(forKey: Self.loadingKey)); XCTAssertNotNil(d.data(forKey: Self.leftKey))
        XCTAssertEqual(counted, 30)
        // Nobody else's film is written down.
        ProfileStore.shared.active = Profile()
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        XCTAssertNil(d.data(forKey: Self.loadingKey))
    }

    // MARK: Sent, and the TV never answered (BUG 834)

    private static let unheardKey = "kids.clock.unheard"
    /// The Wi-Fi goes off right after the film was sent. Pier stays open.
    private func sentWithoutAnswer() {
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        KidsClock.shared.sending(.unanswered, for: .current)
        XCTAssertNil(d.data(forKey: Self.loadingKey))
        beat(0, inFront: false)
    }
    private func turnBackUnheard(_ seconds: Double) throws {
        let all = try XCTUnwrap(d.data(forKey: Self.unheardKey).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [[String: Any]], "nothing was written down")
        let earlier: [[String: Any]] = try all.map { one in
            var kept = one
            for name in ["film", "last"] {
                var film = try XCTUnwrap(kept[name] as? [String: Any]), at = try XCTUnwrap(film["at"] as? [String: Any])
                at["up"] = try XCTUnwrap(at["up"] as? Double) - seconds
                film["at"] = at; film["clock"] = try XCTUnwrap(film["clock"] as? Double) - seconds
                kept[name] = film
            }
            return kept
        }
        d.set(try JSONSerialization.data(withJSONObject: earlier), forKey: Self.unheardKey)
    }

    func testAFilmThatIsOnAfterAllCountsAndIsStopped() async throws {
        dayBegan(20 * 3600); limit(10)
        defer { forget() }
        sentWithoutAnswer(); await settled()
        for i in 1...4 { beat(Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(counted, 0, "nobody knows whether it is on")
        try turnBackUnheard(300)
        tv.sight = .on(place: 1290, isPlaying: true)
        beat(75, inFront: false); await settled()
        XCTAssertEqual(Double(counted), 290, accuracy: 2)
        XCTAssertNil(d.data(forKey: Self.unheardKey))
        for i in 6...30 where tv.stopped.isEmpty { tv.sight = .on(place: 1290 + Double(i - 5) * 15, isPlaying: true); beat(Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(Double(counted), 600, accuracy: 16)
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// The child looked at Pier meanwhile: that time isn't taken twice.
    func testTheTimeInFrontOfPierCountsOnce() async throws {
        dayBegan(20 * 3600); limit(10)
        defer { forget() }
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        KidsClock.shared.sending(.unanswered, for: .current)
        beat(0, inFront: true); await settled()
        for i in 1...8 { beat(Double(i) * 15, inFront: true); await settled() }
        XCTAssertEqual(counted, 120)
        try turnBackUnheard(120)
        tv.sight = .on(place: 1118, isPlaying: true)
        beat(135, inFront: true); await settled()
        XCTAssertEqual(Double(counted), 135, accuracy: 2)
    }
    /// The TV was only off, or it is somebody else's film by now.
    func testATVThatWasOffTakesNoTime() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        sentWithoutAnswer(); await settled()
        try turnBackUnheard(1800)
        for i in 1...6 { beat(Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(counted, 0); XCTAssertNotNil(d.data(forKey: Self.unheardKey))
        tv.sight = .gone(at: nil)
        beat(105, inFront: false); await settled()
        XCTAssertNil(d.data(forKey: Self.unheardKey))
        tv.sight = .on(place: 5, isPlaying: true)
        beat(120, inFront: false); await settled()
        XCTAssertEqual(counted, 0); XCTAssertEqual(tv.stopped, [])
    }
    /// Nobody answered, so the child tried another TV, and the same film once more. All of them are asked.
    func testASecondTryDoesNotHideTheFirst() async throws {
        dayBegan(20 * 3600); limit(10)
        defer { forget() }
        func send(_ id: String) {
            var film = trace(at: 1000)
            film.id = id
            KidsClock.shared.sending(.loading(film), for: .current); KidsClock.shared.sending(.unanswered, for: .current)
        }
        send("tv"); send("second")
        beat(0, inFront: false); await settled()
        try turnBackUnheard(300)
        send("tv")
        // Just tried again: that nothing is on isn't believed yet.
        tv.sights = ["tv": .gone(at: nil), "second": .silent]
        beat(15, inFront: false); await settled()
        // Both play the same five minutes.
        tv.sights = ["tv": .on(place: 1290, isPlaying: true), "second": .on(place: 1280, isPlaying: true)]
        beat(30, inFront: false); await settled()
        XCTAssertEqual(Double(counted), 290, accuracy: 2)
        XCTAssertNil(d.data(forKey: Self.unheardKey))
        for i in 3...35 where tv.stopped.count < 2 {
            let more = Double(i - 2) * 15
            tv.sights = ["tv": .on(place: 1290 + more, isPlaying: true), "second": .on(place: 1280 + more, isPlaying: true)]
            beat(Double(i) * 15, inFront: false); await settled()
        }
        XCTAssertEqual(Double(counted), 600, accuracy: 16); XCTAssertEqual(tv.stopped.sorted(), ["second", "tv"])
        // A film that one of them does take ends only the asking of that one.
        forget()
        send("tv"); send("second")
        _ = cast()
        let left = try XCTUnwrap(d.data(forKey: Self.unheardKey).flatMap { try JSONSerialization.jsonObject(with: $0) } as? [[String: Any]])
        XCTAssertEqual(left.count, 1)
    }
    // MARK: Whose film it is, and on which TV (BUG 861, 862, 863)

    private func asParent(_ run: () async -> Void) async {
        ProfileSpace.current = ProfileSpace(id: "test-parent"); ProfileStore.shared.active = Profile()
        await run()
        ProfileSpace.current = ProfileSpace(id: "test-kid"); limit(300)
    }
    /// The contact with the child's film is lost, and a grown-up starts the very same one on that TV.
    func testAGrownUpsFilmAfterALostOneIsNotTheChilds() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(300)
        _ = cast()
        beat(0, inFront: false)
        tv.ended = CastEnded(url: tv.media!.url, place: 1000, isLost: true); tv.media = nil
        beat(10, inFront: false); await settled()
        XCTAssertNotNil(d.data(forKey: Self.leftKey))
        let before = counted
        await asParent { _ = cast(at: 0) }
        XCTAssertNotNil(tv.media)
        tv.sight = .on(place: 1500, isPlaying: true)
        for i in 1...3 { beat(600 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(counted, before)
        // The time is up while it plays, here and after Pier was closed.
        d.set(300 * 60, forKey: "kids.clock.seconds"); beat(660, inFront: false); await settled()
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, []); XCTAssertNotNil(tv.media)
    }
    /// The same for films on more than one TV, and for one that was still loading: only what was on the grown-up's TV is over.
    func testOnlyTheTVOfTheGrownUpIsLetGo() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(300)
        await castToASecondTV()
        XCTAssertNotNil(d.data(forKey: "kids.clock.tvs"))
        tv.id = "tv"
        KidsClock.shared.sending(.loading(trace(at: 0)), for: .current)
        await asParent { _ = cast(at: 0) }
        XCTAssertNil(d.data(forKey: "kids.clock.tvs")); XCTAssertNil(d.data(forKey: Self.loadingKey))
        XCTAssertNotNil(d.data(forKey: Self.leftKey), "the second one is still the child's")
    }
    /// The child's film was on, and the grown-up's took its place: that one counts as far as it got, and nothing of the other.
    func testAGrownUpTakesOverTheTV() async throws {
        dayBegan(20 * 3600)
        for isLooking in [false, true] {
            forget(); clear(); limit(300)
            _ = cast()
            beat(0, inFront: false)
            d.set(try turnBack(300), forKey: Self.leftKey)
            tv.position = 1300
            await tv.stop()
            await asParent {
                _ = cast(at: 1300)
                if isLooking { beat(301, inFront: true) }
                tv.position = 4300
                await tv.stop()
            }
            beat(3300, inFront: false); await settled()
            XCTAssertEqual(Double(counted), 300, accuracy: 2, "parent looks \(isLooking)")
            XCTAssertNil(d.data(forKey: Self.leftKey))
        }
        forget()
    }
    /// The same film to the same TV, which never answers: it is the grown-up's from the moment it was sent. Only a grown-up who is let in
    /// can do that, and only for that TV.
    func testTheLastOneWhoSendsDecidesAlsoWithoutAnAnswer() async throws {
        dayBegan(20 * 3600)
        defer { forget(); ProfileStore.shared.isPicking = false }
        for (isPicking, isChild) in [(false, false), (true, false), (false, true)] {
            forget(); clear(); limit(300)
            _ = cast()
            beat(0, inFront: false)
            d.set(try turnBack(300), forKey: Self.leftKey)
            tv.position = 1300
            let film = try XCTUnwrap(tv.trace)
            await tv.stop()
            if isChild {
                KidsClock.shared.sending(.loading(film), for: ProfileSpace(id: "test-parent"))
                KidsClock.shared.sending(.unanswered, for: ProfileSpace(id: "test-parent"))
                XCTAssertNotNil(d.data(forKey: Self.leftKey), "a child is here"); continue
            }
            await asParent {
                ProfileStore.shared.isPicking = isPicking
                KidsClock.shared.sending(.loading(film), for: .current)
                KidsClock.shared.sending(.unanswered, for: .current)
                ProfileStore.shared.isPicking = false
            }
            if isPicking { XCTAssertNotNil(d.data(forKey: Self.leftKey), "nobody is let in"); continue }
            XCTAssertEqual(Double(counted), 300, accuracy: 2, "as far as it was known then")
            XCTAssertNil(d.data(forKey: Self.leftKey))
        }
    }
    /// Lost, loading and unanswered films of the child on that TV as well; and the time that is up later doesn't stop it.
    func testAGrownUpsUnansweredFilmIsNeitherCountedNorStopped() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(300)
        await castToASecondTV()
        tv.id = "tv"
        var film = trace(at: 0); film.url = PlayerViewModel(film: "tt1").currentURL
        KidsClock.shared.sending(.loading(film), for: .current); KidsClock.shared.sending(.unanswered, for: .current)
        XCTAssertNotNil(d.data(forKey: "kids.clock.tvs")); XCTAssertNotNil(d.data(forKey: Self.unheardKey))
        tv.ended = CastEnded(url: tv.media!.url, place: 0, isLost: true, tv: "second"); tv.media = nil
        await asParent {
            KidsClock.shared.sending(.loading(film), for: .current)
            KidsClock.shared.sending(.unanswered, for: .current)
        }
        XCTAssertNil(d.data(forKey: "kids.clock.tvs")); XCTAssertNil(d.data(forKey: Self.unheardKey))
        XCTAssertNotNil(d.data(forKey: Self.leftKey), "the second one is still the child's")
        tv.sights = ["tv": .on(place: 900, isPlaying: true), "second": .on(place: 0, isPlaying: true)]
        d.set(300 * 60, forKey: "kids.clock.seconds")
        for i in 1...3 { beat(600 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(tv.stopped, ["second"])
    }
    /// Pier was closed while the TV was loading. When the TV can't say what became of the film, the time counts, at most to its end:
    /// also when it was switched off right away. (A grown-up can give time back.)
    func testClosedWhileLoadingCountsWhenTheTVCantSay() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        for sight in [CastTrace.Sight.silent, .gone(at: nil)] {
            for (away, expected) in [(900.0, 900.0), (7000, 5000)] {
                forget(); clear(); limit(300)
                try await closedWhileLoading(for: away, sight)
                beat(16, inFront: false); await settled()
                XCTAssertEqual(Double(counted), expected, accuracy: 20, "\(sight), \(away)")
            }
        }
    }
    /// It said that it couldn't play the film: then nothing of it was watched.
    func testALoadErrorTakesNoTime() async throws {
        dayBegan(20 * 3600); limit(300)
        defer { forget() }
        try await closedWhileLoading(for: 900, .failed)
        for i in 1...3 { beat(1 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(counted, 15, "only that in front of Pier"); XCTAssertNil(d.data(forKey: Self.leftKey)); XCTAssertNil(d.data(forKey: Self.loadingKey))
        // One that was seen playing before that is another matter.
        forget(); clear(); limit(300)
        _ = cast(); beat(0, inFront: false)
        try await reopen(after: 600, .failed)
        XCTAssertEqual(Double(counted), 600, accuracy: 3)
    }
    /// A film that tells no length: up to what the day has left, and nothing of the next one.
    func testAFilmWithoutALengthCountsUpToTheLimit() async throws {
        dayBegan(20 * 3600); limit(180)
        defer { forget() }
        var film = trace(at: 0); film.duration = 0
        KidsClock.shared.sending(.loading(film), for: .current)
        let kept = try turnBack(5 * 3600, Self.loadingKey)
        ProfileSpace.current = ProfileSpace(id: "test-parent"); KidsClock.shared.sending(.refused, for: .current); KidsClock.shared.beat(inFront: false, now: start)
        ProfileSpace.current = ProfileSpace(id: "test-kid"); d.set(kept, forKey: Self.loadingKey)
        beat(1, inFront: false); await settled()
        XCTAssertEqual(counted, 180 * 60); XCTAssertTrue(KidsClock.shared.isUp)
        XCTAssertNil(d.data(forKey: Self.leftKey), "nothing is left for tomorrow")
    }
    /// The seconds in front of Pier while the TV loads have counted already.
    func testTheTimeWhileItLoadsCountsOnce() async throws {
        dayBegan(20 * 3600); limit(300)
        defer { forget() }
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        beat(0, inFront: true)
        d.set(try turnBack(15, Self.loadingKey), forKey: Self.loadingKey)
        beat(15, inFront: true)
        let film = try JSONDecoder().decode(LeftCast.self, from: XCTUnwrap(d.data(forKey: Self.loadingKey)))
        XCTAssertEqual(counted, 15); XCTAssertLessThan(film.away, 2)
    }
    /// The child's film is out of reach for 90 minutes, or Pier was closed, and a brother with a limit of his own sends something to
    /// that TV, or a grown-up does. The child's time counts first.
    func testWhoeverSendsNextTheTimeBeforeCounts() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        for minutes in [60, nil] {
            for isClosed in [false, true] {
                for isAnswered in [true, false] {
                    forget(); clear(); limit(300); tv.sight = .silent
                    _ = cast(at: 0); beat(0, inFront: false)
                    if !isClosed { tv.ended = CastEnded(url: tv.media!.url, place: 0, isLost: true); tv.media = nil; beat(10, inFront: false); await settled() }
                    let before = counted, kid = d
                    d.set(try turnBack(5400), forKey: Self.leftKey)
                    if isClosed { (tv.media, tv.ended, PlayerViewModel.castSpace) = (nil, nil, nil) }
                    ProfileSpace.current = ProfileSpace(id: "test-parent")
                    ProfileStore.shared.active = Profile(id: "test-parent", kid: minutes.map { KidSettings(dailyMinutes: $0) })
                    if isAnswered { _ = cast(at: 0); await tv.stop() } else {
                        KidsClock.shared.sending(.loading(trace(at: 0)), for: .current); KidsClock.shared.sending(.unanswered, for: .current)
                    }
                    XCTAssertNil(kid.data(forKey: Self.leftKey))
                    ProfileSpace.current = ProfileSpace(id: "test-kid"); limit(300)
                    tv.sight = .on(place: 3000, isPlaying: true)
                    for i in 0...1 { beat(5412 + Double(i) * 15, inFront: false); await settled() }
                    XCTAssertEqual(Double(counted - before), 5400, accuracy: 3, "limit \(minutes ?? 0), closed \(isClosed), answered \(isAnswered)")
                    XCTAssertEqual(tv.stopped, [])
                }
            }
        }
    }
    /// The film of yesterday evening: only what was after midnight is today's.
    func testOfYesterdaysFilmOnlyTodaysPartCounts() async throws {
        dayBegan(600); limit(300)
        defer { forget(); dayAge = nil }
        _ = cast(at: 0); beat(0, inFront: false)
        tv.ended = CastEnded(url: tv.media!.url, place: 0, isLost: true); tv.media = nil
        d.set(try turnBack(5400), forKey: Self.leftKey)
        await asParent { _ = cast(at: 0) }
        XCTAssertEqual(Double(counted), 600, accuracy: 3)
    }
    func testOneThatWasStoppedAfterLoadingCountsAsFarAsItGot() async throws {
        dayBegan(20 * 3600); limit(300)
        defer { forget() }
        try await closedWhileLoading(for: 900, .gone(at: 1600))
        XCTAssertEqual(Double(counted), 600, accuracy: 2)
        beat(16, inFront: false); await settled()
        XCTAssertEqual(Double(counted), 615, accuracy: 3); XCTAssertNil(d.data(forKey: Self.leftKey))
    }
    /// Written by 1.6.0's successors before this: the film was taken over already and is still loading.
    func testWhatAnOlderPierKeptIsReadAsBefore() async throws {
        dayBegan(20 * 3600); limit(300)
        defer { forget() }
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        d.set(try turnBack(600, Self.loadingKey), forKey: Self.leftKey)
        KidsClock.shared.sending(.refused, for: .current)
        ProfileSpace.current = ProfileSpace(id: "test-parent"); KidsClock.shared.beat(inFront: false, now: start)
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        d.set(try XCTUnwrap(d.data(forKey: Self.leftKey)), forKey: Self.loadingKey)
        tv.sight = .on(place: 1590, isPlaying: true)
        beat(1, inFront: false); await settled()
        XCTAssertEqual(Double(counted), 590, accuracy: 2)
        XCTAssertNil(d.data(forKey: Self.loadingKey)); XCTAssertNotNil(d.data(forKey: Self.leftKey))
    }
    /// The first TV is out of reach, the same film is started on a second one and stopped there within seconds.
    func testTheSameFilmStoppedOnASecondTVDoesNotHideTheFirst() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(2)
        _ = cast()
        beat(0, inFront: false)
        tv.ended = CastEnded(url: tv.media!.url, place: 1000, isLost: true); tv.media = nil
        beat(10, inFront: false); await settled()
        tv.id = "second"
        _ = cast(at: 0)
        await tv.stop()
        for i in 1...9 { tv.sights["tv"] = .on(place: 1000 + 10 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// It was stopped there before, and is sent once more without an answer: the earlier end says nothing about this one.
    func testAnEarlierEndIsNotTheEndOfTheNextOne() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(2)
        let player = cast()
        beat(0, inFront: false)
        await tv.stop()
        beat(5, inFront: false); await settled()
        let film = CastTrace(url: player.currentURL, place: 1000, duration: 6000, isPlaying: true, isLive: false)
        player.close()
        KidsClock.shared.sending(.loading(film), for: .current); KidsClock.shared.sending(.unanswered, for: .current)
        for i in 1...12 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(5 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }

    // MARK: The phone left its own network while the TV was loading (BUG 870)

    /// Sent, and `after` it the phone has no Wi-Fi or another one. Pier stays open.
    private func sentAndGone(to networks: [String] = [], at when: String) async throws {
        OwnNetwork.read = { ["en0 192.168.1.20"] }
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        beat(0, inFront: false)
        if when == "loading" { OwnNetwork.read = { networks }; beat(1, inFront: false) }
        if when == "back" { OwnNetwork.read = { networks }; beat(1, inFront: false); OwnNetwork.read = { ["en0 192.168.1.20"] } }
        if when == "answer" { OwnNetwork.read = { networks } }
        KidsClock.shared.sending(.unanswered, for: .current)
        beat(2, inFront: false); await settled()
        if when == "after" { OwnNetwork.read = { networks }; beat(4, inFront: false); await settled() }
    }
    func testAFilmCountsWhenThePhoneLeftItsWiFiWhileTheTVLoads() async throws {
        dayBegan(20 * 3600)
        defer { forget(); OwnNetwork.read = OwnNetwork.addresses }
        for when in ["loading", "answer", "after"] {
            for networks in [[], ["en0 10.0.0.7"]] {
                forget(); clear(); limit(2)
                try await sentAndGone(to: networks, at: when)
                for i in 1...12 { beat(4 + Double(i) * 15, inFront: false); await settled() }
                XCTAssertTrue(KidsClock.shared.isUp, "\(when), \(networks)"); XCTAssertEqual(Double(counted), 120, accuracy: 16)
                XCTAssertEqual(tv.stopped, [], "nobody hears it")
            }
        }
        // At most the rest of the film.
        forget(); clear(); limit(300)
        try await sentAndGone(at: "loading")
        d.set(try turnBack(7000), forKey: Self.leftKey); d.removeObject(forKey: Self.loadingKey)
        beat(20, inFront: false); await settled()
        XCTAssertEqual(Double(counted), 5000, accuracy: 3)
    }
    /// It is back: the TV says how far the film is, and is stopped when the time is up.
    func testBackInTheWiFiTheTVIsAskedAndStopped() async throws {
        dayBegan(20 * 3600)
        defer { forget(); OwnNetwork.read = OwnNetwork.addresses }
        limit(2)
        try await sentAndGone(to: ["en0 10.0.0.7"], at: "back")
        // Until the first picture a TV says that nothing is on.
        tv.sight = .gone(at: nil)
        for i in 1...2 { beat(4 + Double(i) * 15, inFront: false); await settled() }
        for i in 3...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(4 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertTrue(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// The phone slept, and is in no Wi-Fi any more when it wakes up: the film is over by then.
    func testThePhoneSleptWithoutItsWiFi() async throws {
        dayBegan(20 * 3600)
        defer { forget(); OwnNetwork.read = OwnNetwork.addresses }
        limit(300)
        try await sentAndGone(at: "never")
        try turnBackUnheard(9000)
        OwnNetwork.read = { [] }
        for i in 1...3 { beat(9000 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(Double(counted), 5000, accuracy: 3)
    }
    /// Only the TV is silent, or the phone leaves long after that, or it was in no network to begin with: nothing counts.
    func testASilentTVStillTakesNoTime() async throws {
        dayBegan(20 * 3600)
        defer { forget(); OwnNetwork.read = OwnNetwork.addresses }
        for when in ["never", "later", "without"] {
            forget(); clear(); limit(300)
            if when == "without" {
                OwnNetwork.read = { [] }
                KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current); KidsClock.shared.sending(.unanswered, for: .current)
                beat(2, inFront: false); await settled()
            } else { try await sentAndGone(at: "never") }
            // One more network is none less.
            OwnNetwork.read = { when == "without" ? [] : ["en0 192.168.1.20", "en5 10.0.0.7"] }
            beat(10, inFront: false); await settled()
            try turnBackUnheard(60)
            beat(12, inFront: false); await settled()
            if when == "later" { OwnNetwork.read = { [] } }
            for i in 1...6 { beat(15 + Double(i) * 15, inFront: false); await settled() }
            XCTAssertEqual(counted, 0, when); XCTAssertNotNil(d.data(forKey: Self.unheardKey), when)
        }
    }
    func testTheTimeInFrontOfPierCountsOnceWithoutTheWiFi() async throws {
        dayBegan(20 * 3600)
        defer { forget(); OwnNetwork.read = OwnNetwork.addresses }
        limit(300)
        OwnNetwork.read = { ["en0 192.168.1.20"] }
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        beat(0, inFront: true)
        for i in 1...2 { beat(Double(i) * 15, inFront: true) }
        OwnNetwork.read = { [] }
        KidsClock.shared.sending(.unanswered, for: .current)
        for i in 3...8 { beat(Double(i) * 15, inFront: true); await settled() }
        XCTAssertEqual(Double(counted), 120, accuracy: 2)
    }

    /// A TV that changed its port is tried twice, and the sleep was during the first try.
    func testASleepBeforeTheSecondTryCounts() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        for isAnswered in [true, false] {
            forget(); clear(); limit(300)
            KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
            beat(0, inFront: false); beat(1, inFront: false)
            d.set(try turnedBack("kids.clock.loading", 6100), forKey: "kids.clock.loading")
            beat(6101, inFront: false)
            KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
            beat(6102, inFront: false)
            tv.sight = .on(place: 5000, isPlaying: true)
            if isAnswered { _ = cast(at: 1000); tv.position = 5000 } else { KidsClock.shared.sending(.unanswered, for: .current) }
            for i in 0...2 { beat(6103 + Double(i), inFront: false); await settled() }
            XCTAssertEqual(Double(counted), 4000, accuracy: 25, "answered \(isAnswered)")
        }
    }

    // MARK: The very same film as the grown-up's (BUG 875)

    /// A grown-up's film plays on a TV that nobody hears any more, and then the child is here.
    private func grownUpHas(_ film: CastTrace) {
        ProfileSpace.current = ProfileSpace(id: "test-parent"); let minutes = ProfileStore.shared.kid?.dailyMinutes; ProfileStore.shared.active = Profile(id: "test-parent")
        let player = cast(at: film.place)
        tv.media?.url = film.url; player.castStarted()
        tv.ended = CastEnded(url: film.url, place: film.place, isLost: true, tv: "tv"); tv.media = nil
        GrownUpFilms.left(film.url, on: "tv", at: film.place)
        ProfileSpace.current = ProfileSpace(id: "test-kid"); limit(minutes ?? 0)
    }
    private func grownUpSends(_ film: CastTrace, _ answer: CastSending) {
        ProfileSpace.current = ProfileSpace(id: "test-parent"); let minutes = ProfileStore.shared.kid?.dailyMinutes; ProfileStore.shared.active = Profile(id: "test-parent")
        KidsClock.shared.sending(.loading(film), for: .current); KidsClock.shared.sending(answer, for: .current)
        ProfileSpace.current = ProfileSpace(id: "test-kid"); limit(minutes ?? 0)
    }
    /// The TV is back, and plays on from where it was.
    private func playsOn(from second: Double = 10) async {
        for i in 1...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(second + Double(i) * 15, inFront: false); await settled() }
    }
    func testTheSameFilmSentToALostTVStaysTheGrownUps() async throws {
        dayBegan(20 * 3600)
        defer { forget(); OwnNetwork.read = { ["en0 192.168.1.20"] } }
        for way in ["unanswered", "twice", "closed", "network", "seen on", "seen paused", "never answered", "refused"] {
            forget(); clear(); limit(2); tv.sight = .silent; OwnNetwork.read = { ["en0 192.168.1.20"] }
            if way == "never answered" || way == "refused" { grownUpSends(trace(at: 1000), .unanswered) } else { grownUpHas(trace(at: 1000)) }
            if way == "refused" { grownUpSends(trace(at: 1000), .refused) }
            if way == "seen paused" { tv.sight = .on(place: 1000, isPlaying: false) }
            if way == "seen on" { tv.sight = .on(place: 1000, isPlaying: true) }
            await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
            if way == "closed" { try await closedWhileLoading(for: 60, .on(place: 1060, isPlaying: true)) } else {
                for _ in 0..<(way == "twice" ? 2 : 1) {
                    KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current); beat(0, inFront: false)
                    if way == "network" { OwnNetwork.read = { [] } }
                    KidsClock.shared.sending(.unanswered, for: .current)
                }
                if way == "network" { beat(5, inFront: false); await settled(); OwnNetwork.read = { ["en0 192.168.1.20"] } }
            }
            await playsOn()
            XCTAssertEqual(tv.stopped, [], way)
            // Only a TV that shows it keeps it the grown-up's. In doubt the time counts.
            if way == "seen on" { XCTAssertLessThan(counted, 30, way) } else { XCTAssertTrue(KidsClock.shared.isUp, "\(way) \(counted)") }
        }
    }
    /// It was over, another TV had it, the child's own send arrived, or it can't be on any more.
    func testAGrownUpsFilmThatIsOverHidesNothing() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        for how in ["over", "stopped", "gone", "failed", "elsewhere", "another", "long ago", "arrived"] {
            forget(); clear(); limit(2)
            tv.sight = .silent
            var film = trace(at: 1000)
            if how == "another" { film.url = URL(string: "http://film.invalid/another.mp4")! }
            grownUpHas(film)
            switch how {
            case "over": GrownUpFilms.over(film.url, on: "tv")
            case "stopped": KidsClock.shared.sending(.stopped("tv"), for: .current)
            case "gone", "failed": tv.sight = how == "gone" ? .gone(at: nil) : .failed; await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
            case "elsewhere": UserDefaults.standard.set(String(decoding: try XCTUnwrap(UserDefaults.standard.data(forKey: GrownUpFilms.key)), as: UTF8.self).replacingOccurrences(of: "\"tv\"", with: "\"second\"").data(using: .utf8), forKey: GrownUpFilms.key)
            case "long ago":
                var all = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(UserDefaults.standard.data(forKey: GrownUpFilms.key))) as? [[String: Any]]), at = try XCTUnwrap(all[0]["at"] as? [String: Any])
                at["up"] = try XCTUnwrap(at["up"] as? Double) - 10_100
                all[0]["at"] = at
                UserDefaults.standard.set(try JSONSerialization.data(withJSONObject: all), forKey: GrownUpFilms.key)
            default: break
            }
            if how == "arrived" { _ = cast(); beat(0, inFront: false); XCTAssertNil(UserDefaults.standard.data(forKey: GrownUpFilms.key)); tv.ended = CastEnded(url: try XCTUnwrap(tv.media).url, place: 1000, isLost: true); tv.media = nil; beat(10, inFront: false); await settled() } else {
                KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current); beat(0, inFront: false); KidsClock.shared.sending(.unanswered, for: .current)
            }
            await playsOn()
            XCTAssertTrue(KidsClock.shared.isUp, how); XCTAssertEqual(tv.stopped, ["tv"], how)
        }
    }

    /// BUG 880: the TV had it on just before, or was silent, and then shows a place. Only the child's film can be there, only the
    /// grown-up's, or it can't be said: then what was known before decides.
    func testThePlaceSaysWhoseFilmItIs() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        for wasSeen in [true, false] { for isClosed in [true, false] {
            for (name, place, counts) in [("the child's", 290.0, true), ("the grown-up's", 1300, false), ("jumped back", 600, !wasSeen), ("both", 1300, !wasSeen)] {
                forget(); clear(); limit(10); tv.sight = .silent
                grownUpHas(trace(at: 1000))
                if wasSeen { tv.sight = .on(place: 1000, isPlaying: true) }
                await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
                try turnGrownUpsBack(300)
                var film = trace(at: 1000)
                film.place = name == "both" ? 1000 : 0
                if isClosed {
                KidsClock.shared.sending(.loading(film), for: .current); beat(0, inFront: true)
                let kept = try turnBack(300, Self.loadingKey)
                KidsClock.shared.sending(.refused, for: .current)
                d.set(kept, forKey: Self.loadingKey)
                } else {
                    KidsClock.shared.sending(.loading(film), for: .current); beat(0, inFront: false); KidsClock.shared.sending(.unanswered, for: .current)
                    try turnBackUnheard(300)
                }
                for i in 0..<3 { tv.sight = .on(place: place + Double(i) * 15, isPlaying: true); beat(1 + Double(i) * 15, inFront: false); await settled() }
                let what = "\(name), seen \(wasSeen), closed \(isClosed): \(counted)"
                XCTAssertEqual(counted > 200, counts, what); XCTAssertEqual(tv.stopped, [], what)
                if !counts { XCTAssertLessThan(counted, 60, what) }
            }
        } }
    }
    /// The child skips ahead, so its place proves nothing. The next time the TV shows that film, it isn't taken for the grown-up's
    /// again: that one would be somewhere else by now.
    func testAChildsOwnFilmIsNotTakenForTheGrownUpsAgain() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        forget(); clear(); limit(600); tv.sight = .silent
        grownUpHas(trace(at: 1000)); tv.sight = .on(place: 1000, isPlaying: true)
        var counts: [Int] = []
        for round in 0..<4 {
            await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
            let before = counted
            var film = trace(at: 1000)
            film.place = 0
            KidsClock.shared.sending(.loading(film), for: .current); beat(0, inFront: false); KidsClock.shared.sending(.unanswered, for: .current)
            try turnGrownUpsBack(600); try turnBackUnheard(600)
            for i in 0..<3 { tv.sight = .on(place: 750 + Double(i) * 15, isPlaying: true); beat(Double(round) * 60 + 1 + Double(i) * 15, inFront: false); await settled() }
            counts.append(counted - before)
        }
        XCTAssertLessThan(counts[0], 60, "nobody can tell yet: \(counts)")
        XCTAssertGreaterThan(try XCTUnwrap(counts.dropFirst().min()), 500, "\(counts)"); XCTAssertEqual(tv.stopped, [])
    }
    private func turnGrownUpsBack(_ seconds: Double) throws {
        let held = try XCTUnwrap(UserDefaults.standard.data(forKey: GrownUpFilms.key))
        var all = try XCTUnwrap(JSONSerialization.jsonObject(with: held) as? [[String: Any]])
        for i in all.indices {
            var at = try XCTUnwrap(all[i]["at"] as? [String: Any])
            at["up"] = try XCTUnwrap(at["up"] as? Double) - seconds
            all[i]["at"] = at; all[i]["clock"] = try XCTUnwrap(all[i]["clock"] as? Double) - seconds
        }
        UserDefaults.standard.set(try JSONSerialization.data(withJSONObject: all), forKey: GrownUpFilms.key)
    }

    // MARK: Somebody else's film never arrives (BUG 871)

    private var others: CastTrace { CastTrace(url: URL(string: "http://film.invalid/others.mp4")!, place: 0, duration: 5000, isPlaying: true, isLive: false) }
    /// The child's film is on, out of reach, and somebody else sends another one there.
    private func sendOver(_ answer: CastSending?, child: Bool = false, _ film: CastTrace? = nil) async throws {
        tv.sight = .silent; _ = cast(at: 1000); beat(0, inFront: false)
        let url = try XCTUnwrap(tv.media).url
        tv.ended = CastEnded(url: url, place: 1000, isLost: true); tv.media = nil
        beat(10, inFront: false); await settled()
        let minutes = ProfileStore.shared.kid?.dailyMinutes
        ProfileSpace.current = ProfileSpace(id: "test-parent"); ProfileStore.shared.active = Profile(id: "test-parent", kid: child ? KidSettings() : nil)
        KidsClock.shared.sending(.loading(film ?? others), for: .current)
        XCTAssertNil(d(of: "test-kid").data(forKey: Self.leftKey))
        if let answer { KidsClock.shared.sending(answer, for: .current) }
        ProfileSpace.current = ProfileSpace(id: "test-kid"); limit(minutes ?? 0)
        tv.shows = url
    }
    private func d(of id: String) -> UserDefaults { ProfileSpace(id: id).defaults }

    func testTheChildsFilmGoesOnWhenAnotherOneNeverArrives() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.shows = nil }
        for isChild in [false, true] {
            for answer in [CastSending.refused, .unanswered] {
                forget(); clear(); limit(2)
                try await sendOver(answer, child: isChild)
                for i in 1...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, inFront: false); await settled() }
                XCTAssertTrue(KidsClock.shared.isUp, "\(answer)"); XCTAssertEqual(tv.stopped, ["tv"]); XCTAssertEqual(Double(counted), 120, accuracy: 16)
            }
        }
    }
    /// Nothing counts on a guess. Once the TV shows the child's film again, the time since the other one was sent does, up to its end.
    func testTheChildsFilmRestsUntilTheTVShowsIt() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.shows = nil }
        // It had moved on by 10 seconds before that.
        for (place, right) in [(2500.0, 1490.0), (6000, 4990)] {
            forget(); clear(); limit(300)
            try await sendOver(.unanswered)
            let before = counted
            tv.sight = .silent
            for i in 1...3 { beat(10 + Double(i) * 15, inFront: false); await settled() }
            tv.sight = .gone(at: nil); beat(70, inFront: false); await settled()
            XCTAssertEqual(counted, before)
            try turnBackUnheard(place - 1000)
            tv.sight = .on(place: place, isPlaying: true); beat(85, inFront: false); await settled()
            XCTAssertEqual(Double(counted - before), right, accuracy: 3)
        }
        // The time in front of Pier meanwhile was the same time.
        forget(); clear(); limit(300)
        try await sendOver(.unanswered)
        let before = counted
        tv.sight = .silent
        for i in 1...10 { beat(10 + Double(i) * 15, inFront: true); await settled() }
        try turnBackUnheard(140)
        tv.sight = .on(place: 1140, isPlaying: true); beat(175, inFront: true); await settled()
        XCTAssertEqual(Double(counted - before), 150, accuracy: 4)
    }
    /// What ac7f found: 4810 seconds for a film that was not on.
    func testAFilmThatIsNotOnTakesNoTimeAfterAnothersSend() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.shows = nil }
        for name in ["refused", "unanswered", "stopped", "two tries"] {
            forget(); clear(); limit(300)
            let first = others
            try await sendOver(name == "refused" ? .refused : .unanswered)
            let before = counted
            if name == "two tries" || name == "stopped" {
                await asParent {
                    if name == "stopped" { return KidsClock.shared.sending(.stopped("tv"), for: .current) }
                    var film = first; film.url = URL(string: "http://film.invalid/second.mp4")!
                    KidsClock.shared.sending(.loading(film), for: .current); KidsClock.shared.sending(.unanswered, for: .current)
                }
                limit(300)
            }
            XCTAssertEqual(d.data(forKey: Self.unheardKey) == nil, name == "stopped")
            for key in [Self.unheardKey, Self.leftKey, "kids.clock.tvs"] where d.data(forKey: key) != nil { d.set(try turnedBack(key, 4800), forKey: key) }
            (tv.shows, tv.sight) = name == "two tries" ? (first.url, .on(place: 4700, isPlaying: true)) : (nil, .gone(at: nil))
            for i in 0...1 { beat(4810 + Double(i) * 15, inFront: false); await settled() }
            XCTAssertEqual(counted, before, name); XCTAssertEqual(tv.stopped, [])
        }
    }
    /// The grown-up's first try was the child's film, the second was another one.
    func testEveryFilmAGrownUpTriedIsTheirs() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.shows = nil }
        limit(2)
        var film = others; film.url = PlayerViewModel(film: "tt1").currentURL
        try await sendOver(.unanswered, film)
        await asParent { KidsClock.shared.sending(.loading(others), for: .current); KidsClock.shared.sending(.unanswered, for: .current) }
        limit(2)
        for i in 1...14 { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(tv.stopped, []); XCTAssertLessThan(counted, 20)
    }
    /// The child's own next film was refused, and Pier stopped the TV: what was on it before is over, and counts up to then.
    func testWhatPierStoppedForTheChildsOwnFilmIsOver() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(300)
        tv.sight = .silent; _ = cast(at: 1000); beat(0, inFront: false)
        tv.ended = CastEnded(url: try XCTUnwrap(tv.media).url, place: 1000, isLost: true); tv.media = nil
        beat(10, inFront: false); await settled()
        d.set(try turnedBack(Self.leftKey, 600), forKey: Self.leftKey)
        KidsClock.shared.sending(.loading(others), for: .current); KidsClock.shared.sending(.refused, for: .current); KidsClock.shared.sending(.stopped("tv"), for: .current)
        let before = counted
        XCTAssertEqual(Double(before), 610, accuracy: 3)
        XCTAssertNil(d.data(forKey: Self.leftKey))
        tv.sight = .gone(at: nil)
        for i in 0...1 { beat(4810 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(counted, before)
    }

    // MARK: The phone slept while the TV was loading (BUG 873)

    /// Everything a film was written down with, `seconds` earlier.
    private func turnedBack(_ key: String, _ seconds: Double) throws -> Data {
        func back(_ any: Any) -> Any {
            if let all = any as? [Any] { return all.map(back) }
            guard var one = any as? [String: Any] else { return any }
            if var at = one["at"] as? [String: Any], let up = at["up"] as? Double { at["up"] = up - seconds; one["at"] = at; one["clock"] = (one["clock"] as? Double ?? 0) - seconds; return one }
            for (key, value) in one { one[key] = back(value) }
            return one
        }
        return try JSONSerialization.data(withJSONObject: back(JSONSerialization.jsonObject(with: XCTUnwrap(d.data(forKey: key)))))
    }
    /// Sent, asleep for `seconds`, then the answer. `beatFirst`: the clock looks before the answer comes.
    private func sentAndSlept(_ seconds: Double, _ answer: CastSending?, beatFirst: Bool, inFront: Bool = false) async throws {
        KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
        beat(0, inFront: inFront); beat(1, inFront: inFront)
        d.set(try turnedBack("kids.clock.loading", seconds), forKey: "kids.clock.loading")
        if beatFirst { beat(seconds + 1, inFront: inFront) }
        if let answer { KidsClock.shared.sending(answer, for: .current) }
        if !beatFirst { beat(seconds + 1, inFront: inFront) }
        await settled()
    }
    func testAFilmCountsWhenThePhoneSleptWhileTheTVLoads() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        for beatFirst in [true, false] {
            for sight in [CastTrace.Sight.gone(at: nil), .silent, .on(place: 3000, isPlaying: true), .gone(at: 2500)] {
                forget(); clear(); limit(300); tv.sight = sight
                try await sentAndSlept(6100, .unanswered, beatFirst: beatFirst)
                // Right after it woke up the Wi-Fi may be off yet, and a TV that only gets the film now says that nothing is on.
                if sight == .gone(at: nil) || sight == .silent { XCTAssertLessThan(counted, 25, "\(sight)"); try turnBackUnheard(50) }
                beat(6120, inFront: false); await settled()
                let right = switch sight { case .on: 2000.0; case .gone(at: 2500): 1500.0; default: 5000.0 }
                XCTAssertEqual(Double(counted), right, accuracy: 25, "\(sight), beat first \(beatFirst)")
            }
        }
        // In front of Pier when it fell asleep: once, not twice.
        forget(); clear(); limit(300); tv.sight = .on(place: 3000, isPlaying: true)
        try await sentAndSlept(6100, .unanswered, beatFirst: true, inFront: true)
        beat(6120, inFront: true); await settled()
        XCTAssertEqual(Double(counted), 2000, accuracy: 3)
        // A TV that was only off, and nobody slept.
        forget(); clear(); limit(300); tv.sight = .gone(at: nil)
        try await sentAndSlept(10, .unanswered, beatFirst: false); try turnBackUnheard(6000)
        beat(20, inFront: false); await settled()
        XCTAssertLessThan(counted, 25)
        // It said no.
        forget(); clear(); limit(300); tv.sight = .gone(at: nil)
        try await sentAndSlept(6100, .refused, beatFirst: true); beat(6120, inFront: false); await settled()
        XCTAssertLessThan(counted, 25)
    }
    /// The TV took it, which is only heard after the sleep: how far it is on the TV decides.
    func testTheTVsOwnPlaceDecidesAfterASleep() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        for beatFirst in [true, false] {
            for (place, right) in [(1003.0, 3.0), (5000, 4000)] {
                forget(); clear(); limit(300)
                KidsClock.shared.sending(.loading(trace(at: 1000)), for: .current)
                beat(0, inFront: false); beat(1, inFront: false)
                d.set(try turnedBack("kids.clock.loading", 6100), forKey: "kids.clock.loading")
                if beatFirst { beat(6101, inFront: false) }
                tv.sight = .on(place: place, isPlaying: true); _ = cast(at: 1000)
                tv.position = place
                beat(6102, inFront: false); await settled(); beat(6104, inFront: false); await settled()
                XCTAssertEqual(Double(counted), right, accuracy: 25, "beat first \(beatFirst)")
            }
        }
    }
    /// It was Pier that ended it after the sleep: until then it counts.
    func testWhatPierStoppedAfterASleepCountsUntilThen() async throws {
        dayBegan(20 * 3600)
        defer { forget() }
        limit(300); tv.sight = .gone(at: nil)
        try await sentAndSlept(3000, nil, beatFirst: true)
        KidsClock.shared.sending(.unanswered, for: .current); KidsClock.shared.sending(.stopped("tv"), for: .current)
        XCTAssertEqual(Double(counted), 3000, accuracy: 25)
        XCTAssertNil(d.data(forKey: Self.unheardKey))
    }
    /// It was slow, and did take the other film: that one is nobody's of the child.
    func testOneThatArrivesAfterAllIsNotTheChilds() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.shows = nil }
        limit(2)
        try await sendOver(.unanswered)
        let before = counted
        tv.shows = others.url; tv.sight = .on(place: 20, isPlaying: true)
        for i in 1...14 { beat(10 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(counted, before); XCTAssertFalse(KidsClock.shared.isUp); XCTAssertEqual(tv.stopped, [])
        XCTAssertNil(d.data(forKey: Self.leftKey)); XCTAssertNil(d.data(forKey: "kids.clock.tvs"))
    }
    /// A grown-up sent the very film that the child had on. Nobody can tell whose it is, so it is the grown-up's.
    func testAGrownUpsSameFilmIsNeverStopped() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.shows = nil }
        for answer in [CastSending.unanswered, .refused] {
            forget(); clear(); limit(2)
            var film = others; film.url = PlayerViewModel(film: "tt1").currentURL
            try await sendOver(answer, film)
            for i in 1...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, inFront: false); await settled() }
            XCTAssertEqual(tv.stopped, []); XCTAssertLessThan(counted, 20)
        }
    }
    /// The time was up and the TV had not heard the stop yet.
    func testAStopThatIsOwedStays() async throws {
        defer { forget(); tv.shows = nil }
        await stoppedInVain()
        let url = PlayerViewModel(film: "tt1").currentURL, minutes = ProfileStore.shared.kid?.dailyMinutes
        XCTAssertNotNil(d.data(forKey: "kids.clock.owed"))
        ProfileSpace.current = ProfileSpace(id: "test-parent"); ProfileStore.shared.active = Profile()
        KidsClock.shared.sending(.loading(others), for: .current)
        KidsClock.shared.sending(.unanswered, for: .current)
        ProfileSpace.current = ProfileSpace(id: "test-kid"); limit(minutes ?? 0)
        tv.stopped = []; tv.shows = url; tv.sight = .on(place: 1500, isPlaying: true)
        beat(300, inFront: false); await settled()
        XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// Pier was closed before the TV answered the other one; and one that the TV did take leaves nothing of the child's.
    func testClosedBeforeTheOtherOneWasAnsweredAndOneThatIsTaken() async throws {
        dayBegan(20 * 3600)
        defer { forget(); tv.shows = nil }
        limit(2)
        try await sendOver(nil)
        // What the next start of Pier finds.
        for i in 1...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, inFront: false); await settled() }
        XCTAssertEqual(tv.stopped, ["tv"])
        forget(); clear(); limit(2); tv.shows = nil
        try await sendOver(nil)
        ProfileSpace.current = ProfileSpace(id: "test-parent"); ProfileStore.shared.active = Profile()
        _ = cast(at: 0)
        XCTAssertNil(d(of: "test-kid").data(forKey: Self.unheardKey)); XCTAssertNil(d(of: "test-kid").data(forKey: "kids.clock.tvs"))
        ProfileSpace.current = ProfileSpace(id: "test-kid"); limit(2)
    }
    /// The real addresses of this Mac: something, in the form the clock compares.
    func testTheNetworksAreReadFromTheSystem() {
        for one in OwnNetwork.addresses() { XCTAssertTrue(one.hasPrefix("en") && one.split(separator: " ").count == 2 && !one.contains(" 169.254."), one) }
        XCTAssertEqual(OwnNetwork.addresses(), OwnNetwork.addresses())
    }

    func testSentAgainOrLongAgoItIsForgotten() async throws {
        defer { forget() }
        sentWithoutAnswer(); await settled()
        _ = cast()
        XCTAssertNil(d.data(forKey: Self.unheardKey), "that TV has its film now")
        forget()
        sentWithoutAnswer(); await settled()
        try turnBackUnheard(10_001)
        tv.sight = .on(place: 1290, isPlaying: true)
        beat(15, inFront: false); await settled()
        XCTAssertNil(d.data(forKey: Self.unheardKey)); XCTAssertEqual(tv.stopped, [])
    }

    func testAVideoFoundTooLateDoesNotOpen() {
        let request = PlayerViewModel(film: "tt1").request
        defer { PlayerPresenter.shared.current = nil }
        PlayerPresenter.shared.current = nil
        KidsClock.shared.tick(60)
        PlayerPresenter.shared.play(request)
        XCTAssertNil(PlayerPresenter.shared.current)
        KidsClock.shared.addTime(minutes: 30)
        PlayerPresenter.shared.play(request)
        XCTAssertNotNil(PlayerPresenter.shared.current)
    }
}
