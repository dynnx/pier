import UIKit
import XCTest
@testable import Harbor

/// A child's daily time on the Apple TV (BUG 554). The numbers of the count are those of the iPhone's own tests
/// (Tests/Mac/KidsClockTests.swift), so the two can't drift apart.
@MainActor
final class KidsClockTests: XCTestCase {
    /// Another TV in the house.
    private final class OtherTV: KidsTV {
        var film: KidsClock.Film?, ended: CastEnded?
        var length = 6000.0, sight = CastTrace.Sight.silent, isStopped = false, takes = 0.0
        /// Which one it is, and what others answer that were left behind.
        var id = "tv", sights: [String: CastTrace.Sight] = [:], stopped: [String] = []
        var trace: CastTrace? {
            film.map { CastTrace(kind: .dlna, id: id, name: "Made-up TV", controlURL: nil, url: $0.url, place: $0.place, duration: length, isPlaying: $0.isPlaying, isLive: $0.isLive) }
        }
        /// The address it has on. Nil: whatever it is asked about.
        var shows: URL?
        func look(for trace: CastTrace) async -> CastTrace.Sight {
            if takes > 0 { try? await Task.sleep(for: .seconds(takes)) }
            if let shows, shows != trace.url, sight != .silent { return .gone(at: nil) }
            return sights[trace.id] ?? sight
        }
        func stop(_ trace: CastTrace) async {
            isStopped = true; stopped.append(trace.id)
            if sights[trace.id] == nil { sight = .gone(at: nil) } else { sights[trace.id] = .gone(at: nil) }
        }
        func stop() async {
            if let film { ended = CastEnded(url: film.url, place: film.place, tv: id) }
            film = nil
        }
    }

    private var settings: AppSettings { .shared }
    private let defaults = UserDefaults.standard
    private var before = "", mine: [String] = [], pins: [String: String] = [:], wasPast = false
    private var grownUp = "", child = "", tv = OtherTV(), clock: KidsClock!, plays = false
    private let start = ContinuousClock.now

    override func setUp() async throws {
        KidsClock.shared.pause()
        wasPast = AppGates.isPastGates
        AppGates.isPastGates = true
        before = settings.activeProfileID
        pins = Dictionary(uniqueKeysWithValues: settings.profiles.map { ($0.id, $0.pin) })
        for profile in settings.profiles { give(profile.id, "") }
        grownUp = add("Grown-up", kid: false)
        child = add("Child", kid: true)
        settings.switchProfile(to: child)
        settings[.kidsDailyMinutes] = 1
        (tv, plays) = (OtherTV(), false)
        defaults.removeObject(forKey: GrownUpFilms.key)
        newClock()
    }
    override func tearDown() async throws {
        PlayerPresenter.shared.dismiss()
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        mine = []
        for (id, pin) in pins { give(id, pin) }
        defaults.removeObject(forKey: PinTries.key)
        clock.tick(0)
        AppGates.isPastGates = wasPast
        KidsClock.shared.start()
    }
    private func add(_ name: String, kid: Bool) -> String {
        let id = settings.addProfile(name: name, isKid: kid).id
        mine.append(id)
        return id
    }
    private func give(_ id: String, _ pin: String) {
        guard var one = settings.profiles.first(where: { $0.id == id }) else { return }
        one.pin = pin
        settings.updateProfile(one)
    }
    /// As a new start of Pier: what was in memory is gone, what is on the Apple TV stays.
    private func newClock() {
        clock = KidsClock(tv: tv) { [unowned self] in plays }
        clock.pressed(now: start)
        clock.tick(0)
    }
    private func clear() {
        defaults.removeObject(forKey: KidsClock.key(child))
        UserDefaults.standard.removeObject(forKey: GrownUpFilms.key)
        (tv.film, tv.ended, tv.sight, tv.isStopped, tv.takes, tv.length) = (nil, nil, .silent, false, 0, 6000)
        (tv.id, tv.sights, tv.stopped) = ("tv", [:], [])
        newClock()
    }
    private func limit(_ minutes: Int) { settings[.kidsDailyMinutes] = minutes; clock.tick(0) }

    /// What the clock itself wrote down.
    private func kept(of who: String? = nil) -> [String: Any] {
        defaults.data(forKey: KidsClock.key(who ?? child)).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any] ?? [:]
    }
    private func change(_ change: (inout [String: Any]) throws -> Void) throws {
        var all = kept()
        XCTAssertFalse(all.isEmpty, "nothing was written down")
        try change(&all)
        defaults.set(try JSONSerialization.data(withJSONObject: all), forKey: KidsClock.key(child))
    }
    private var counted: Int { kept()["seconds"] as? Int ?? 0 }
    private var isFollowing: Bool { kept()["cast"] != nil }

    /// `isActive`: somebody is in front of Pier. Without it nothing but a video or a cast counts.
    private func beat(_ seconds: Double, isActive: Bool) {
        if isActive { clock.pressed(now: start + .seconds(seconds)) }
        clock.beat(isActive: isActive, now: start + .seconds(seconds))
    }
    /// Whether that long ago was still today: these tests may run at night.
    private func wasToday(_ seconds: Double) -> Bool { Date().timeIntervalSince(Calendar.current.startOfDay(for: Date())) > seconds + 60 }
    private var request: PlaybackRequest {
        // Nothing plays: the player only shows its card.
        var request = PlaybackRequest(url: URL(fileURLWithPath: "/nowhere"), title: "Made-up Film")
        request.debridStop = DebridStop(kind: .missing)
        return request
    }

    // MARK: Used up

    func testNothingStartsWhenTheTimeIsUsedUp() {
        clock.tick(60)
        XCTAssertTrue(clock.isUp)
        PlayerPresenter.shared.play(request)
        XCTAssertNil(PlayerPresenter.shared.current, "from a page, the next episode, a link")
        RemoteOpener.shared.open(type: .movie, id: "tt1", title: "Made-up Film", poster: nil, videoID: nil, position: nil)
        XCTAssertNil(PlayerPresenter.shared.current)
        XCTAssertEqual(RemoteOpener.shared.openChannel(name: "Made-up", guideID: nil), KidsClock.closedNote)
        clock.addTime(minutes: 30)
        PlayerPresenter.shared.play(request)
        XCTAssertNotNil(PlayerPresenter.shared.current)
    }

    /// A film goes on when the open profile is changed, but not when it becomes a child's, here or by sync (BUG 700).
    func testAFilmEndsWhenTheOpenProfileBecomesAChilds() async throws {
        func profile(_ id: String, _ change: (inout Profile) -> Void) throws -> Profile {
            var profile = try XCTUnwrap(settings.profiles.first { $0.id == id })
            change(&profile)
            return profile
        }
        func isPlaying() async throws -> Bool {
            try await Task.sleep(for: .milliseconds(100))
            return PlayerPresenter.shared.current != nil
        }
        let open = settings.addProfile(name: "Made-up open one").id, other = settings.addProfile(name: "Made-up other").id
        defer { settings.switchProfile(to: child); settings.deleteProfile(id: open); settings.deleteProfile(id: other) }
        let saves: [(Profile) -> Void] = [{ self.settings.updateProfile($0) }, { self.settings.adopt([$0]) }]
        for save in saves {
            settings.switchProfile(to: open)
            save(try profile(open) { $0.isKid = false })
            PlayerPresenter.shared.play(request)
            save(try profile(open) { $0.name = "Made-up new name" })
            save(try profile(other) { $0.isKid = true })
            var goesOn = try await isPlaying()
            XCTAssertTrue(goesOn, "another name, and another profile")
            save(try profile(open) { $0.isKid = true })
            goesOn = try await isPlaying()
            XCTAssertFalse(goesOn)
        }
    }

    /// The rest of what a grown-up left open: the channels side by side, the pages in the rooms, Settings after its PIN, and a film a
    /// phone asked for a moment ago (BUG 700).
    func testNothingAGrownUpOpenedStaysForTheChild() async throws {
        let open = settings.addProfile(name: "Made-up open one").id
        defer { settings.switchProfile(to: child); settings.deleteProfile(id: open) }
        var heard: [Notification.Name: Int] = [:]
        let ears = [AppGates.closing, .harborNowAChild].map { name in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in heard[name, default: 0] += 1 }
        }
        defer { ears.forEach(NotificationCenter.default.removeObserver) }
        func save(_ isKid: Bool, _ way: (Profile) -> Void) async throws {
            var profile = try XCTUnwrap(settings.profiles.first { $0.id == open })
            profile.isKid = isKid
            way(profile)
            try await Task.sleep(for: .milliseconds(100))
        }
        settings.switchProfile(to: open)
        for way in [{ self.settings.updateProfile($0) }, { self.settings.adopt([$0]) }] as [(Profile) -> Void] {
            try await save(false, way)
            heard = [:]
            SettingsLock.shared.unlock()
            RemoteOpener.shared.open(type: .movie, id: "tt99900001", title: "Made-up film", poster: nil, videoID: nil, position: nil)
            let asker = AppGates.who
            try await save(true, way)
            XCTAssertEqual(heard, [AppGates.closing: 1, .harborNowAChild: 1])
            XCTAssertNotEqual(AppGates.who, asker, "what plays after a wait sees that somebody else is here")
            let phone = PlaybackMonitor.shared.stateJSON()
            XCTAssertNil(phone["opening"]); XCTAssertNil(phone["openError"], "given up, not failed")
            XCTAssertEqual(SettingsLock.shared.door, .shut, "the PIN given for Settings was a grown-up's")
        }
    }

    func testTheTimeRunsOutDuringAFilm() {
        PlayerPresenter.shared.play(request)
        plays = true
        for second in [0.0, 15, 30, 45] { beat(second, isActive: false) }
        XCTAssertEqual(counted, 45)
        XCTAssertNotNil(PlayerPresenter.shared.current)
        XCTAssertFalse(KidsTimePage.shared.isShown)
        beat(60, isActive: false)
        XCTAssertNil(PlayerPresenter.shared.current)
        XCTAssertTrue(KidsTimePage.shared.isShown)
        // "Who's watching?" is the way out, and coming back from it without choosing anybody isn't.
        AppGates.isPastGates = false
        XCTAssertFalse(KidsTimePage.shared.isShown)
        AppGates.isPastGates = true
        XCTAssertTrue(KidsTimePage.shared.isShown)
        clock.addTime(minutes: 30)
        XCTAssertFalse(KidsTimePage.shared.isShown)
    }

    /// What closes underneath hands the remote back to the app's own window.
    func testThePageKeepsTheRemote() async throws {
        KidsClock.shared.start()
        clock.tick(60)
        XCTAssertTrue(KidsTimePage.shared.isShown)
        PlayerWindow.main?.makeKey()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(PlayerWindow.main?.isKeyWindow, false)
    }

    func testExtraTimeIsFromNowOnAndForTodayOnly() throws {
        clock.tick(300)
        clock.addTime(minutes: 30)
        XCTAssertFalse(clock.isUp)
        clock.tick(30 * 60 - 1)
        XCTAssertFalse(clock.isUp)
        clock.tick(1)
        XCTAssertTrue(clock.isUp)
        try endDay()
        clock.tick(0)
        clock.tick(60)
        XCTAssertTrue(clock.isUp, "yesterday's extra time is gone")
    }

    func testWhoseLimitItIs() {
        clock.tick(60)
        let other = add("Other child", kid: true)
        settings.switchProfile(to: other)
        clock.tick(0)
        XCTAssertFalse(clock.isUp, "no limit was set for this one")
        settings[.kidsDailyMinutes] = 1
        beat(0, isActive: true); beat(15, isActive: true)
        XCTAssertEqual(kept(of: other)["seconds"] as? Int, 15)
        XCTAssertEqual(counted, 60)
        settings.switchProfile(to: grownUp)
        settings[.kidsDailyMinutes] = 1
        beat(30, isActive: true); beat(45, isActive: true); beat(60, isActive: true); beat(75, isActive: true); beat(90, isActive: true)
        XCTAssertTrue(kept(of: grownUp).isEmpty, "a grown-up is never counted")
        XCTAssertFalse(KidsClock.isClosed)
        settings.switchProfile(to: child)
        clock.tick(0)
        XCTAssertTrue(KidsClock.isClosed)
    }

    /// The sync may make the child an ordinary profile for a while.
    func testTheLimitOutlivesAChangeOfTheProfile() throws {
        clock.tick(60)
        for isKid in [false, true] {
            var one = try XCTUnwrap(settings.profiles.first { $0.id == child })
            one.isKid = isKid
            settings.updateProfile(one)
            clock.tick(0)
            XCTAssertEqual(clock.isUp, isKid)
        }
    }

    // MARK: Setting and backup

    func testTheLimitIsSavedAndInTheBackupTheCountIsNot() throws {
        XCTAssertEqual(SettingKey<Int>.kidsDailyMinutes.name, "kids.dailyMinutes")
        XCTAssertEqual(KidsClock.choices.map(KidsClock.label), ["No limit", "30 minutes", "1 hour", "1 h 30 min", "2 hours", "3 hours"])
        limit(90)
        clock.tick(20)
        settings.cache = [:]
        XCTAssertEqual(settings[.kidsDailyMinutes], 90)
        let names = try HarborBackup.current(code: nil).values.keys
        XCTAssertTrue(names.contains("harbor.p.\(child).kids.dailyMinutes"))
        XCTAssertFalse(names.contains { $0.contains(KidsClock.keptName) }, "or a restore gives a new day")
    }

    // MARK: The day

    private func endDay() throws {
        try change {
            var day = try XCTUnwrap($0["day"] as? [String: Any]), ends = try XCTUnwrap(day["ends"] as? [String: Any])
            ends["up"] = 0
            (day["ends"], day["name"]) = (ends, "2001-01-01")
            $0["day"] = day
        }
    }

    func testADateSetForwardOrBackGivesNoNewDay() throws {
        clock.tick(60)
        for name in ["2001-01-01", "2999-01-01"] {
            try change { var day = try XCTUnwrap($0["day"] as? [String: Any]); day["name"] = name; $0["day"] = day }
            clock.tick(0)
            XCTAssertTrue(clock.isUp, "that day isn't over")
        }
        // After a restart of the Apple TV the clock is asked, and a date before the last day counted stays that day.
        try change {
            var day = try XCTUnwrap($0["day"] as? [String: Any]), ends = try XCTUnwrap(day["ends"] as? [String: Any])
            ends["boot"] = "another start"
            day["ends"] = ends
            $0["day"] = day
        }
        clock.tick(0)
        XCTAssertTrue(clock.isUp)
        try endDay()
        clock.tick(0)
        XCTAssertFalse(clock.isUp, "a new day")
    }

    /// BUG 573: with the clock at 23:00 before the first look of the day, the day was over an hour later.
    func testAClockSetToTheEveningEndsNoDayEarly() {
        let midnight = Calendar.current.startOfDay(for: Date(timeIntervalSince1970: 1_800_000_000))
        func at(_ hours: Double, _ boot: String = "a") -> SteadyMoment { SteadyMoment(boot: boot, up: 100_000 + hours * 3600) }
        let last = SteadyDay("a", now: at(-4), clock: midnight - 4 * 3600)
        XCTAssertEqual(last.ends, at(0))
        XCTAssertEqual(SteadyDay("b", after: last, now: at(8), clock: midnight + 23 * 3600).ends.up, at(24).up, accuracy: 0.01)
        XCTAssertEqual(SteadyDay("b", after: last, now: at(8), clock: midnight + 8 * 3600).ends.up, at(24).up, accuracy: 0.01)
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

    func testANewStartKeepsTheCount() {
        beat(0, isActive: true); beat(15, isActive: true)
        newClock()
        beat(100, isActive: true); beat(110, isActive: true)
        XCTAssertEqual(counted, 25)
    }

    // MARK: What counts

    func testAGapCountsAsTwentySecondsAndTheHomeScreenNothing() {
        limit(300)
        beat(0, isActive: true)
        beat(3600, isActive: true)
        XCTAssertEqual(counted, 20)
        beat(3605, isActive: false)
        beat(3620, isActive: false)
        beat(3640, isActive: true)
        XCTAssertEqual(counted, 25)
    }

    func testNobodyThereForFiveMinutes() {
        limit(300)
        func watch(from first: Int) { for second in stride(from: first, through: first + 900, by: 15) { clock.beat(isActive: true, now: start + .seconds(second)) } }
        watch(from: 0)
        XCTAssertEqual(counted, 315, "until the first look after five minutes")
        plays = true
        watch(from: 900)
        XCTAssertEqual(counted, 315 + 900, "a film needs nobody at the remote")
        plays = false
        clock.beat(isActive: true, now: start + .seconds(1800))
        cast()
        watch(from: 1800)
        XCTAssertEqual(counted, 315 + 900 + 900, "nor does a cast")
    }

    func testNothingCountsAtWhoIsWatching() {
        AppGates.isPastGates = false
        beat(0, isActive: true); beat(15, isActive: true)
        XCTAssertEqual(counted, 0)
    }

    // MARK: Another TV

    private func cast(at place: Double = 1000) {
        tv.film = KidsClock.Film(url: URL(string: "http://film.invalid/one.mp4")!, place: place, isPlaying: true, tv: tv.id)
        clock.castBegan(by: settings.activeProfileID)
    }
    private func settled() async {
        for _ in 0..<50 where clock.isAsking { try? await Task.sleep(for: .milliseconds(10)) }
        try? await Task.sleep(for: .milliseconds(30))
    }
    private func turnBack(_ seconds: Double) throws {
        try change {
            var left = try XCTUnwrap($0["cast"] as? [String: Any], "no note of the cast"), at = try XCTUnwrap(left["at"] as? [String: Any])
            at["up"] = try XCTUnwrap(at["up"] as? Double) - seconds
            left["at"] = at
            left["clock"] = try XCTUnwrap(left["clock"] as? Double) - seconds
            $0["cast"] = left
        }
    }
    /// Pier is closed while the other TV plays, and opened again after `seconds`.
    private func reopen(after seconds: Double, _ sight: CastTrace.Sight, wait: Bool = true) async throws {
        (tv.film, tv.ended, tv.sight) = (nil, nil, sight)
        try turnBack(seconds)
        newClock()
        beat(1, isActive: true)
        if wait { await settled() }
    }

    func testAFilmOnAnotherTVCountsAndIsStopped() async {
        cast()
        beat(0, isActive: false)
        tv.film?.place += 40
        beat(40, isActive: true)
        XCTAssertEqual(counted, 40)
        XCTAssertNotNil(tv.film)
        tv.film?.place += 21
        beat(61, isActive: true)
        XCTAssertTrue(clock.isUp)
        await settled()
        XCTAssertNil(tv.film)
    }

    func testAPausedFilmAndAGrownUpsDoNotCount() async {
        cast()
        tv.film?.isPlaying = false
        beat(0, isActive: false); beat(15, isActive: false); beat(3600, isActive: false)
        XCTAssertEqual(counted, 0)
        tv.film?.isPlaying = true
        clock.castBegan(by: grownUp)
        beat(3601, isActive: false); beat(3616, isActive: false)
        XCTAssertEqual(counted, 0)
        clock.tick(60)
        beat(3617, isActive: false)
        XCTAssertTrue(clock.isUp)
        await settled()
        XCTAssertNotNil(tv.film, "a grown-up's film is left alone")
    }

    func testAfterASleepTheTVIsAskedFirst() throws {
        try XCTSkipUnless(wasToday(3602))
        cast()
        beat(0, isActive: true)
        tv.film?.heard = start + .seconds(14)
        tv.film?.place = 1014
        beat(3600, isActive: true)
        XCTAssertEqual(counted, 0)
        XCTAssertTrue(clock.isWaiting)
        tv.film?.heard = start + .seconds(3602)
        tv.film?.place = 1030
        tv.film?.isPlaying = false
        beat(3602, isActive: true)
        XCTAssertEqual(counted, 30)
        XCTAssertFalse(clock.isWaiting)
    }

    func testAFilmThatPlayedOnWhilePierWasClosedCountsAndIsStopped() async throws {
        try XCTSkipUnless(wasToday(120))
        cast()
        beat(0, isActive: true)
        try await reopen(after: 120, .on(place: 1100, isPlaying: true))
        XCTAssertEqual(counted, 60, "100 seconds, and never more than there was left")
        XCTAssertTrue(clock.isUp)
        XCTAssertTrue(tv.isStopped)
        XCTAssertFalse(isFollowing)
    }

    func testWhatTheTVSaysGoesBeforeAGuess() async throws {
        try XCTSkipUnless(wasToday(3600))
        for (sight, expected) in [(CastTrace.Sight.on(place: 1030, isPlaying: false), 30.0), (.gone(at: 1040), 40), (.gone(at: nil), 3600), (.silent, 3600)] {
            clear(); limit(300); cast()
            beat(0, isActive: true)
            try await reopen(after: 3600, sight)
            XCTAssertEqual(Double(counted), expected, accuracy: 1, "\(sight)")
            XCTAssertFalse(tv.isStopped)
        }
    }

    func testNoMoreThanTheRestOfTheFilmAndTwoHoursOfAChannel() async throws {
        try XCTSkipUnless(wasToday(5 * 3600))
        for (isLive, place, expected) in [(false, 5900.0, 100.0), (true, 0, 7200)] {
            clear(); limit(600); cast(at: place)
            tv.film?.isLive = isLive
            beat(0, isActive: true)
            try await reopen(after: 5 * 3600, .silent)
            XCTAssertEqual(Double(counted), expected, accuracy: 1)
            XCTAssertFalse(isFollowing, "and never again")
        }
    }

    func testYesterdayStaysYesterday() async throws {
        limit(300); cast(at: 5000)
        beat(0, isActive: false)
        try await reopen(after: 86400 + 5000, .silent)
        XCTAssertEqual(counted, 0, "it was over before midnight")
        // The same without closing Pier: the Apple TV slept until the morning.
        let today = Date().timeIntervalSince(Calendar.current.startOfDay(for: Date()))
        for isOver in [false, true] {
            clear(); limit(300); cast()
            beat(0, isActive: true)
            tv.film?.place = 4000
            if isOver, let film = tv.film { tv.ended = CastEnded(url: film.url, place: 4000); tv.film = nil }
            beat(today + 5000, isActive: true)
            XCTAssertEqual(counted, 0, "over \(isOver)")
        }
    }

    func testAfterLostWiFiTheTimeCountsOnce() async throws {
        limit(300); cast()
        beat(0, isActive: true)
        tv.ended = CastEnded(url: try XCTUnwrap(tv.film).url, place: 1000, isLost: true)
        tv.film = nil
        for second in [10.0, 20, 30] { beat(second, isActive: true); await settled() }
        XCTAssertEqual(counted, 30)
        XCTAssertTrue(isFollowing)
    }

    func testSleepAndThenALostTVCountsOnce() async throws {
        try XCTSkipUnless(wasToday(1812))
        for (sight, expected) in [(CastTrace.Sight.silent, 1812.0), (.on(place: 2812, isPlaying: true), 1812), (.gone(at: 1600), 600)] {
            clear(); limit(300); cast()
            tv.sight = sight
            beat(0, isActive: false)
            tv.film?.heard = start
            beat(1800, isActive: false)
            XCTAssertTrue(clock.isWaiting)
            try turnBack(1812)
            tv.ended = CastEnded(url: try XCTUnwrap(tv.film).url, place: 1000, unseen: 1812, isLost: true)
            tv.film = nil
            beat(1812, isActive: false)
            await settled()
            XCTAssertEqual(Double(counted), expected, accuracy: 1, "\(sight)")
        }
    }

    func testTheNextFilmDoesNotHideTheHourBefore() async throws {
        try XCTSkipUnless(wasToday(3600))
        limit(300); cast()
        beat(0, isActive: true)
        tv.takes = 0.1
        try await reopen(after: 3600, .silent, wait: false)
        XCTAssertTrue(clock.isAsking)
        cast()
        tv.film?.url = URL(string: "http://film.invalid/next.mp4")!
        beat(3, isActive: true)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(Double(counted), 3602, accuracy: 2)
        XCTAssertFalse(clock.isAsking)
        XCTAssertTrue(isFollowing, "the next one is followed")
    }

    // MARK: A second TV (BUG 610)

    private var behind: [[String: Any]] { kept()["behind"] as? [[String: Any]] ?? [] }
    /// The first TV plays on out of reach, and the child sends another film to a second one.
    private func castToASecondTV() async throws {
        cast()
        beat(0, isActive: false)
        tv.ended = CastEnded(url: try XCTUnwrap(tv.film).url, place: 1000, isLost: true)
        tv.film = nil
        beat(10, isActive: false)
        await settled()
        tv.id = "second"
        cast(at: 0)
        tv.film?.url = URL(string: "http://film.invalid/next.mp4")!
        beat(20, isActive: false)
        await settled()
    }

    func testTheFirstTVCountsAfterASecondOneStopped() async throws {
        limit(300)
        try await castToASecondTV()
        XCTAssertEqual(counted, 20, "two TVs at once are the same time")
        beat(30, isActive: false); await settled()
        XCTAssertEqual(counted, 30)
        tv.film?.isPlaying = false
        beat(35, isActive: false); await settled()
        beat(45, isActive: false); await settled()
        XCTAssertEqual(counted, 45, "the second one is paused, the first plays")
        await tv.stop()
        beat(55, isActive: false); await settled()
        beat(65, isActive: false); await settled()
        XCTAssertEqual(counted, 65)
        tv.sights["tv"] = .gone(at: nil)
        beat(70, isActive: false); await settled()
        let sofar = counted
        beat(85, isActive: false); await settled()
        XCTAssertEqual(counted, sofar, "nothing plays any more")
        XCTAssertTrue(behind.isEmpty)
    }

    func testBothTVsStopWhenTheTimeIsUp() async throws {
        try await castToASecondTV()
        tv.sights["tv"] = .on(place: 1020, isPlaying: true)
        for second in [35.0, 50, 65] { beat(second, isActive: false); await settled() }
        XCTAssertTrue(clock.isUp)
        XCTAssertEqual(tv.stopped, ["tv"])
        XCTAssertNil(tv.film, "the second one")
    }

    /// Pier was closed with both on.
    func testAfterAnHourWithPierClosedBothAreAskedAndTheTimeCountsOnce() async throws {
        try XCTSkipUnless(wasToday(3700))
        limit(300)
        try await castToASecondTV()
        XCTAssertEqual(behind.count, 1)
        let before = counted
        try change {
            var films = $0["behind"] as? [[String: Any]] ?? []
            guard !films.isEmpty else { return }
            var at = try XCTUnwrap(films[0]["at"] as? [String: Any])
            at["up"] = try XCTUnwrap(at["up"] as? Double) - 3600
            films[0]["at"] = at
            $0["behind"] = films
        }
        tv.sights = ["tv": .on(place: 4620, isPlaying: true), "second": .gone(at: 600)]
        try await reopen(after: 3600, .silent)
        XCTAssertEqual(Double(counted - before), 3600, accuracy: 5)
        XCTAssertFalse(isFollowing, "the second one is over")
        XCTAssertEqual(behind.count, 1)
    }

    /// The other TV answers slowly, and Pier looks again meanwhile.
    func testASlowAnswerStillCountsTheTimeAway() async throws {
        try XCTSkipUnless(wasToday(3700))
        limit(300); cast()
        beat(0, isActive: false)
        tv.takes = 0.2
        try await reopen(after: 3600, .silent, wait: false)
        beat(3, isActive: true)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(Double(counted), 3602, accuracy: 3)
    }

    /// The child sends the same film there once more before that TV has said how far it got.
    func testTheSameFilmSentAgainBeforeTheAnswerStillCountsTheTimeAway() async throws {
        try XCTSkipUnless(wasToday(3700))
        for beatFirst in [false, true] {
            clear(); limit(300); cast()
            beat(0, isActive: false)
            tv.takes = 0.2
            try await reopen(after: 3600, .on(place: 4600, isPlaying: true), wait: false)
            cast(at: 4600)
            if beatFirst { beat(3, isActive: true) }
            try await Task.sleep(for: .milliseconds(400))
            beat(6, isActive: true); beat(16, isActive: true); await settled()
            XCTAssertEqual(Double(counted), 3612, accuracy: 8, "beat first \(beatFirst)")
        }
    }

    /// The child's film plays on while a grown-up's profile is open, and still does when the child is back.
    func testAFilmThatPlayedOnForSomebodyElseCountsWhenTheChildIsBack() async throws {
        try XCTSkipUnless(wasToday(700))
        limit(300); cast()
        beat(0, isActive: false)
        try turnBack(600)
        settings.switchProfile(to: grownUp); beat(1, isActive: true)
        settings.switchProfile(to: child); tv.film?.place = 1600
        beat(2, isActive: true); await settled()
        XCTAssertEqual(Double(counted), 600, accuracy: 3)
    }

    /// What an earlier version wrote down has no other TVs in it, and the day's count stays.
    func testWhatAnEarlierVersionWroteIsRead() throws {
        clock.tick(40)
        try change { $0["behind"] = nil }
        newClock()
        clock.tick(5)
        XCTAssertEqual(counted, 45)
    }

    // MARK: A stop that didn't reach the TV (BUG 833). The same cases as on the iPhone.

    private func has(_ name: String) -> Bool { (kept()[name] as? [Any]).map { !$0.isEmpty } ?? (kept()[name] != nil) }
    /// The Wi-Fi goes off seconds before the time is up, and the cast isn't called over yet.
    private func stoppedInVain() async {
        cast()
        for i in 0...4 { beat(Double(i) * 15, isActive: false) }
        XCTAssertTrue(clock.isUp)
        await settled(); XCTAssertNil(tv.film)
        beat(75, isActive: true); await settled()
        XCTAssertEqual(tv.stopped, [])
    }

    func testAStopThatDidNotReachTheTVIsSentAgain() async {
        await stoppedInVain()
        let before = counted
        tv.sight = .on(place: 1075, isPlaying: true)
        for i in 6...9 { beat(Double(i) * 15, isActive: true); await settled() }
        XCTAssertEqual(tv.stopped, ["tv"], "once, for then it is off")
        XCTAssertEqual(counted, before)
        XCTAssertFalse(has("owed"))
    }
    func testItIsKeptUntilTheTVSaysItIsOff() async {
        await stoppedInVain()
        for i in 6...7 { tv.sight = .on(place: 1075, isPlaying: true); beat(Double(i) * 15, isActive: true); await settled() }
        XCTAssertEqual(tv.stopped, ["tv", "tv"])
    }
    func testItIsSentAlsoAfterPierWasClosed() async {
        await stoppedInVain()
        settings.switchProfile(to: grownUp)
        tv.ended = nil
        newClock()
        tv.sight = .on(place: 1100, isPlaying: true)
        beat(1, isActive: false); await settled()
        XCTAssertEqual(tv.stopped, [], "nobody else's business")
        settings.switchProfile(to: child)
        beat(2, isActive: true); await settled()
        XCTAssertEqual(tv.stopped, ["tv"])
    }
    func testWhatAnotherPersonPutOnSinceIsLeftAlone() async {
        await stoppedInVain()
        // Something else is on.
        tv.sight = .gone(at: nil)
        beat(90, isActive: true); await settled()
        tv.sight = .on(place: 5, isPlaying: true)
        beat(105, isActive: true); await settled()
        XCTAssertEqual(tv.stopped, [])
        // The very same film, sent by a grown-up from this Apple TV.
        clear()
        await stoppedInVain()
        settings.switchProfile(to: grownUp)
        cast()
        settings.switchProfile(to: child)
        tv.sight = .on(place: 5, isPlaying: true)
        for i in 6...8 { beat(Double(i) * 15, isActive: true); await settled() }
        XCTAssertEqual(tv.stopped, [])
        XCTAssertNotNil(tv.film)
    }
    func testTheNextDayBeginsWithoutIt() async throws {
        await stoppedInVain()
        XCTAssertTrue(has("owed"))
        try change {
            var day = try XCTUnwrap($0["day"] as? [String: Any]), ends = try XCTUnwrap(day["ends"] as? [String: Any])
            day["name"] = "2026-01-01"; ends["up"] = 0.0; day["ends"] = ends
            $0["day"] = day
        }
        tv.sight = .on(place: 1100, isPlaying: true)
        beat(90, isActive: true); await settled()
        XCTAssertEqual(tv.stopped, [])
    }
    /// It isn't stopped then, but counts on and is stopped at the end of that.
    func testMoreTimeGivenMeanwhile() async {
        await stoppedInVain()
        clock.addTime(minutes: 1)
        let before = counted
        tv.sight = .on(place: 1090, isPlaying: true)
        beat(90, isActive: false); await settled()
        XCTAssertEqual(tv.stopped, []); XCTAssertFalse(clock.isUp)
        for i in 7...8 { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(Double(i) * 15, isActive: false); await settled() }
        XCTAssertGreaterThanOrEqual(counted - before, 30)
        for i in 9...12 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(Double(i) * 15, isActive: false); await settled() }
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }

    // MARK: Closed while the other TV is still loading (BUG 833)

    private func trace(_ id: String = "tv") -> CastTrace {
        CastTrace(kind: .dlna, id: id, name: "Made-up TV", controlURL: nil, url: URL(string: "http://film.invalid/one.mp4")!, place: 1000, duration: 6000, isPlaying: true, isLive: false)
    }
    private func earlier(_ film: Any?, by seconds: Double) throws -> [String: Any] {
        var film = try XCTUnwrap(film as? [String: Any]), at = try XCTUnwrap(film["at"] as? [String: Any])
        at["up"] = try XCTUnwrap(at["up"] as? Double) - seconds
        film["at"] = at; film["clock"] = try XCTUnwrap(film["clock"] as? Double) - seconds
        return film
    }
    /// Sent to the other TV, Pier is closed before that answers, and opened again after `seconds`.
    private func closedWhileLoading(for seconds: Double, _ sight: CastTrace.Sight) async throws {
        clock.sending(.loading(trace()), for: child)
        beat(0, isActive: true)
        XCTAssertFalse(isFollowing, "it is still being sent")
        try change { $0["loading"] = try earlier($0["loading"], by: seconds) }
        newClock()
        tv.sight = sight
        beat(1, isActive: true); await settled()
    }

    func testAFilmThatWasStillLoadingWhenPierWasClosedCountsAndIsStopped() async throws {
        try XCTSkipUnless(wasToday(300))
        limit(10)
        try await closedWhileLoading(for: 300, .on(place: 1290, isPlaying: true))
        XCTAssertEqual(Double(counted), 290, accuracy: 2)
        XCTAssertFalse(has("loading"))
        for i in 1...22 where !clock.isUp { tv.sight = .on(place: 1290 + Double(i) * 15, isPlaying: true); beat(1 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(Double(counted), 600, accuracy: 16)
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    // MARK: The Apple TV left its own network while the TV was loading (BUG 870)

    /// Sent, and `after` it the Apple TV has no Wi-Fi or another one. Pier stays open.
    private func sentAndGone(to networks: [String] = [], at when: String) async throws {
        OwnNetwork.read = { ["en0 192.168.1.20"] }
        clock.sending(.loading(trace()), for: settings.activeProfileID)
        beat(0, isActive: false)
        if when == "loading" { OwnNetwork.read = { networks }; beat(1, isActive: false) }
        if when == "back" { OwnNetwork.read = { networks }; beat(1, isActive: false); OwnNetwork.read = { ["en0 192.168.1.20"] } }
        if when == "answer" { OwnNetwork.read = { networks } }
        clock.sending(.unanswered, for: settings.activeProfileID)
        beat(2, isActive: false); await settled()
        if when == "after" { OwnNetwork.read = { networks }; beat(4, isActive: false); await settled() }
    }
    func testAFilmCountsWhenTheAppleTVLeftItsWiFiWhileTheTVLoads() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { OwnNetwork.read = OwnNetwork.addresses }
        for when in ["loading", "answer", "after"] {
            for networks in [[], ["en0 10.0.0.7"]] {
                clear(); limit(2)
                try await sentAndGone(to: networks, at: when)
                for i in 1...12 { beat(4 + Double(i) * 15, isActive: false); await settled() }
                XCTAssertTrue(clock.isUp, "\(when), \(networks)"); XCTAssertEqual(Double(counted), 120, accuracy: 16)
                XCTAssertEqual(tv.stopped, [], "nobody hears it")
            }
        }
        // At most the rest of the film.
        clear(); limit(300)
        try await sentAndGone(at: "loading")
        try turnBack(7000); try change { $0["loading"] = nil }
        beat(20, isActive: false); await settled()
        XCTAssertEqual(Double(counted), 5000, accuracy: 3)
    }
    /// It is back: the TV says how far the film is, and is stopped when the time is up.
    func testBackInTheWiFiTheTVIsAskedAndStopped() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { OwnNetwork.read = OwnNetwork.addresses }
        limit(2)
        try await sentAndGone(to: ["en0 10.0.0.7"], at: "back")
        // Until the first picture a TV says that nothing is on.
        tv.sight = .gone(at: nil)
        for i in 1...2 { beat(4 + Double(i) * 15, isActive: false); await settled() }
        for i in 3...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(4 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// The Apple TV slept, and is in no Wi-Fi any more when it wakes up: the film is over by then.
    func testTheAppleTVSleptWithoutItsWiFi() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { OwnNetwork.read = OwnNetwork.addresses }
        limit(300)
        try await sentAndGone(at: "never")
        try turnBackUnheard(9000)
        OwnNetwork.read = { [] }
        for i in 1...3 { beat(9000 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(Double(counted), 5000, accuracy: 3)
    }
    /// Only the TV is silent, or the Apple TV leaves long after that, or it was in no network to begin with: nothing counts.
    func testASilentTVStillTakesNoTime() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { OwnNetwork.read = OwnNetwork.addresses }
        for when in ["never", "later", "without"] {
            clear(); limit(300)
            if when == "without" {
                OwnNetwork.read = { [] }
                clock.sending(.loading(trace()), for: settings.activeProfileID); clock.sending(.unanswered, for: settings.activeProfileID)
                beat(2, isActive: false); await settled()
            } else { try await sentAndGone(at: "never") }
            // One more network is none less.
            OwnNetwork.read = { when == "without" ? [] : ["en0 192.168.1.20", "en5 10.0.0.7"] }
            beat(10, isActive: false); await settled()
            try turnBackUnheard(60)
            beat(12, isActive: false); await settled()
            if when == "later" { OwnNetwork.read = { [] } }
            for i in 1...6 { beat(15 + Double(i) * 15, isActive: false); await settled() }
            XCTAssertEqual(counted, 0, when); XCTAssertTrue(has("unheard"), when)
        }
    }
    func testTheTimeInFrontOfPierCountsOnceWithoutTheWiFi() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { OwnNetwork.read = OwnNetwork.addresses }
        limit(300)
        OwnNetwork.read = { ["en0 192.168.1.20"] }
        clock.sending(.loading(trace()), for: settings.activeProfileID)
        beat(0, isActive: true)
        for i in 1...2 { beat(Double(i) * 15, isActive: true) }
        OwnNetwork.read = { [] }
        clock.sending(.unanswered, for: settings.activeProfileID)
        for i in 3...8 { beat(Double(i) * 15, isActive: true); await settled() }
        XCTAssertEqual(Double(counted), 120, accuracy: 2)
    }

    /// A TV that changed its port is tried twice, and the sleep was during the first try.
    func testASleepBeforeTheSecondTryCounts() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { clear() }
        for isAnswered in [true, false] {
            clear(); limit(300)
            clock.sending(.loading(trace()), for: child)
            beat(0, isActive: false); beat(1, isActive: false)
            try turnBackLoading(6100)
            beat(6101, isActive: false)
            clock.sending(.loading(trace()), for: child)
            beat(6102, isActive: false)
            tv.sight = .on(place: 5000, isPlaying: true)
            if isAnswered { cast(at: 1000); tv.film?.place = 5000 } else { clock.sending(.unanswered, for: child) }
            for i in 0...2 { beat(6103 + Double(i), isActive: false); await settled() }
            XCTAssertEqual(Double(counted), 4000, accuracy: 25, "answered \(isAnswered)")
        }
    }

    // MARK: The very same film as the grown-up's (BUG 875)

    /// A grown-up's film plays on a TV that nobody hears any more, and then the child is here.
    private func grownUpHas(_ film: CastTrace) {
        settings.switchProfile(to: grownUp)
        cast(at: film.place)
        tv.film?.url = film.url; clock.castBegan(by: grownUp)
        tv.ended = CastEnded(url: film.url, place: film.place, isLost: true, tv: "tv"); tv.film = nil
        GrownUpFilms.left(film.url, on: "tv", at: film.place)
        settings.switchProfile(to: child)
    }
    private func grownUpSends(_ film: CastTrace, _ answer: CastSending) {
        settings.switchProfile(to: grownUp)
        clock.sending(.loading(film), for: grownUp); clock.sending(answer, for: grownUp)
        settings.switchProfile(to: child)
    }
    /// The TV is back, and plays on from where it was.
    private func playsOn(from second: Double = 10) async {
        for i in 1...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(second + Double(i) * 15, isActive: false); await settled() }
    }
    func testTheSameFilmSentToALostTVStaysTheGrownUps() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { clear(); OwnNetwork.read = { ["en0 192.168.1.20"] } }
        for way in ["unanswered", "twice", "closed", "network", "seen on", "seen paused", "never answered", "refused"] {
            clear(); limit(2); OwnNetwork.read = { ["en0 192.168.1.20"] }
            if way == "never answered" || way == "refused" { grownUpSends(trace(), .unanswered) } else { grownUpHas(trace()) }
            if way == "refused" { grownUpSends(trace(), .refused) }
            if way == "seen paused" { tv.sight = .on(place: 1000, isPlaying: false) }
            if way == "seen on" { tv.sight = .on(place: 1000, isPlaying: true) }
            await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
            if way == "closed" { try await closedWhileLoading(for: 60, .on(place: 1060, isPlaying: true)) } else {
                for _ in 0..<(way == "twice" ? 2 : 1) {
                    clock.sending(.loading(trace()), for: child); beat(0, isActive: false)
                    if way == "network" { OwnNetwork.read = { [] } }
                    clock.sending(.unanswered, for: child)
                }
                if way == "network" { beat(5, isActive: false); await settled(); OwnNetwork.read = { ["en0 192.168.1.20"] } }
            }
            await playsOn()
            XCTAssertEqual(tv.stopped, [], way)
            // Only a TV that shows it keeps it the grown-up's. In doubt the time counts.
            if way == "seen on" { XCTAssertLessThan(counted, 30, way) } else { XCTAssertTrue(clock.isUp, "\(way) \(counted)") }
        }
    }
    /// It was over, another TV had it, the child's own send arrived, or it can't be on any more.
    func testAGrownUpsFilmThatIsOverHidesNothing() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { clear() }
        for how in ["over", "stopped", "gone", "failed", "elsewhere", "another", "long ago", "arrived"] {
            clear(); limit(2)
            tv.sight = .silent
            var film = trace()
            if how == "another" { film.url = URL(string: "http://film.invalid/another.mp4")! }
            grownUpHas(film)
            switch how {
            case "over": GrownUpFilms.over(film.url, on: "tv")
            case "stopped": clock.sending(.stopped("tv"), for: child)
            case "gone", "failed": tv.sight = how == "gone" ? .gone(at: nil) : .failed; await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
            case "elsewhere": UserDefaults.standard.set(String(decoding: try XCTUnwrap(UserDefaults.standard.data(forKey: GrownUpFilms.key)), as: UTF8.self).replacingOccurrences(of: "\"tv\"", with: "\"second\"").data(using: .utf8), forKey: GrownUpFilms.key)
            case "long ago":
                var all = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(UserDefaults.standard.data(forKey: GrownUpFilms.key))) as? [[String: Any]]), at = try XCTUnwrap(all[0]["at"] as? [String: Any])
                at["up"] = try XCTUnwrap(at["up"] as? Double) - 10_100
                all[0]["at"] = at
                UserDefaults.standard.set(try JSONSerialization.data(withJSONObject: all), forKey: GrownUpFilms.key)
            default: break
            }
            if how == "arrived" { cast(); beat(0, isActive: false); XCTAssertNil(UserDefaults.standard.data(forKey: GrownUpFilms.key)); try lose(); beat(10, isActive: false); await settled() } else {
                clock.sending(.loading(trace()), for: child); beat(0, isActive: false); clock.sending(.unanswered, for: child)
            }
            await playsOn()
            XCTAssertTrue(clock.isUp, how); XCTAssertEqual(tv.stopped, ["tv"], how)
        }
    }

    /// BUG 880: the TV had it on just before, or was silent, and then shows a place. Only the child's film can be there, only the
    /// grown-up's, or it can't be said: then what was known before decides.
    func testThePlaceSaysWhoseFilmItIs() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { clear() }
        for wasSeen in [true, false] { for isClosed in [true, false] {
            for (name, place, counts) in [("the child's", 290.0, true), ("the grown-up's", 1300, false), ("jumped back", 600, !wasSeen), ("both", 1300, !wasSeen)] {
                clear(); limit(10); tv.sight = .silent
                grownUpHas(trace())
                if wasSeen { tv.sight = .on(place: 1000, isPlaying: true) }
                await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
                try turnGrownUpsBack(300)
                var film = trace()
                film.place = name == "both" ? 1000 : 0
                if isClosed {
                clock.sending(.loading(film), for: child); beat(0, isActive: true)
                try change { $0["loading"] = try earlier($0["loading"], by: 300) }
                newClock()
                } else {
                    clock.sending(.loading(film), for: child); beat(0, isActive: false); clock.sending(.unanswered, for: child)
                    try turnBackUnheard(300)
                }
                for i in 0..<3 { tv.sight = .on(place: place + Double(i) * 15, isPlaying: true); beat(1 + Double(i) * 15, isActive: false); await settled() }
                let what = "\(name), seen \(wasSeen), closed \(isClosed): \(counted)"
                XCTAssertEqual(counted > 200, counts, what); XCTAssertEqual(tv.stopped, [], what)
                if !counts { XCTAssertLessThan(counted, 60, what) }
            }
        } }
    }
    /// The child skips ahead, so its place proves nothing. The next time the TV shows that film, it isn't taken for the grown-up's
    /// again: that one would be somewhere else by now.
    func testAChildsOwnFilmIsNotTakenForTheGrownUpsAgain() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { clear() }
        clear(); limit(600); tv.sight = .silent
        grownUpHas(trace()); tv.sight = .on(place: 1000, isPlaying: true)
        var counts: [Int] = []
        for round in 0..<4 {
            await GrownUpFilms.ask("tv", tv.look); tv.sight = .silent
            let before = counted
            var film = trace()
            film.place = 0
            clock.sending(.loading(film), for: child); beat(0, isActive: false); clock.sending(.unanswered, for: child)
            try turnGrownUpsBack(600); try turnBackUnheard(600)
            for i in 0..<3 { tv.sight = .on(place: 750 + Double(i) * 15, isPlaying: true); beat(Double(round) * 60 + 1 + Double(i) * 15, isActive: false); await settled() }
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

    private var others: CastTrace { var film = trace(); (film.url, film.place, film.duration) = (URL(string: "http://film.invalid/others.mp4")!, 0, 5000); return film }
    /// The child's film is on, out of reach, and somebody else sends another one there.
    private func sendOver(_ answer: CastSending?, by who: String? = nil, _ film: CastTrace? = nil) async throws {
        tv.sight = .silent; cast(at: 1000); beat(0, isActive: false)
        let url = try XCTUnwrap(tv.film).url, who = who ?? grownUp
        try lose()
        beat(10, isActive: false); await settled()
        settings.switchProfile(to: who)
        clock.sending(.loading(film ?? others), for: who)
        XCTAssertFalse(isFollowing)
        if let answer { clock.sending(answer, for: who) }
        settings.switchProfile(to: child)
        tv.shows = url
    }

    func testTheChildsFilmGoesOnWhenAnotherOneNeverArrives() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { tv.shows = nil }
        let brother = add("Brother", kid: true)
        for who in [grownUp, brother] {
            for answer in [CastSending.refused, .unanswered] {
                clear(); limit(2)
                try await sendOver(answer, by: who)
                for i in 1...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, isActive: false); await settled() }
                XCTAssertTrue(clock.isUp, "\(answer)"); XCTAssertEqual(tv.stopped, ["tv"]); XCTAssertEqual(Double(counted), 120, accuracy: 16)
            }
        }
    }
    /// Nothing counts on a guess. Once the TV shows the child's film again, the time since the other one was sent does, up to its end.
    func testTheChildsFilmRestsUntilTheTVShowsIt() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { tv.shows = nil }
        // It had moved on by 10 seconds before that.
        for (place, right) in [(2500.0, 1490.0), (6000, 4990)] {
            clear(); limit(300)
            try await sendOver(.unanswered)
            let before = counted
            tv.sight = .silent
            for i in 1...3 { beat(10 + Double(i) * 15, isActive: false); await settled() }
            tv.sight = .gone(at: nil); beat(70, isActive: false); await settled()
            XCTAssertEqual(counted, before)
            try turnBackUnheard(place - 1000)
            tv.sight = .on(place: place, isPlaying: true); beat(85, isActive: false); await settled()
            XCTAssertEqual(Double(counted - before), right, accuracy: 3)
        }
        // The time in front of Pier meanwhile was the same time.
        clear(); limit(300)
        try await sendOver(.unanswered)
        let before = counted
        tv.sight = .silent
        for i in 1...10 { beat(10 + Double(i) * 15, isActive: true); await settled() }
        try turnBackUnheard(140)
        tv.sight = .on(place: 1140, isPlaying: true); beat(175, isActive: true); await settled()
        XCTAssertEqual(Double(counted - before), 150, accuracy: 4)
    }
    /// What the tester found on the iPhone: 4810 seconds for a film that was not on.
    func testAFilmThatIsNotOnTakesNoTimeAfterAnothersSend() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { tv.shows = nil }
        for name in ["refused", "unanswered", "stopped", "two tries"] {
            clear(); limit(300)
            try await sendOver(name == "refused" ? .refused : .unanswered)
            let before = counted
            if name == "stopped" { await asParent { clock.sending(.stopped("tv"), for: grownUp) } }
            if name == "two tries" {
                var film = others; film.url = URL(string: "http://film.invalid/second.mp4")!
                await asParent { clock.sending(.loading(film), for: grownUp); clock.sending(.unanswered, for: grownUp) }
            }
            XCTAssertEqual(has("unheard"), name != "stopped", name)
            try change { for key in ["unheard", "cast", "behind"] where $0[key] != nil { $0[key] = try turnedBack($0[key]!, 4800) } }
            (tv.shows, tv.sight) = name == "two tries" ? (others.url, .on(place: 4700, isPlaying: true)) : (nil, .gone(at: nil))
            for i in 0...1 { beat(4810 + Double(i) * 15, isActive: false); await settled() }
            XCTAssertEqual(counted, before, name); XCTAssertEqual(tv.stopped, [])
        }
    }
    /// The grown-up's first try was the child's film, the second was another one.
    func testEveryFilmAGrownUpTriedIsTheirs() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { tv.shows = nil }
        limit(2)
        try await sendOver(.unanswered, trace())
        await asParent { clock.sending(.loading(others), for: grownUp); clock.sending(.unanswered, for: grownUp) }
        for i in 1...14 { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(tv.stopped, []); XCTAssertLessThan(counted, 20)
    }
    /// The child's own next film was refused, and Pier stopped the TV: what was on it before is over, and counts up to then.
    func testWhatPierStoppedForTheChildsOwnFilmIsOver() async throws {
        try XCTSkipUnless(wasToday(9100))
        limit(300)
        tv.sight = .silent; cast(at: 1000); beat(0, isActive: false)
        try lose()
        beat(10, isActive: false); await settled()
        try turnBack(600)
        clock.sending(.loading(others), for: child); clock.sending(.refused, for: child); clock.sending(.stopped("tv"), for: child)
        let before = counted
        XCTAssertEqual(Double(before), 610, accuracy: 3)
        XCTAssertFalse(isFollowing)
        tv.sight = .gone(at: nil)
        for i in 0...1 { beat(4810 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(counted, before)
    }

    // MARK: The Apple TV slept while the TV was loading (BUG 873)

    /// Everything a film was written down with, `seconds` earlier.
    private func turnedBack(_ any: Any, _ seconds: Double) throws -> Any {
        if let all = any as? [Any] { return try all.map { try turnedBack($0, seconds) } }
        guard var one = any as? [String: Any] else { return any }
        if one["at"] != nil { return try earlier(one, by: seconds) }
        for (key, value) in one { one[key] = try turnedBack(value, seconds) }
        return one
    }
    /// Sent, asleep for `seconds`, then the answer. `beatFirst`: the clock looks before the answer comes.
    private func sentAndSlept(_ seconds: Double, _ answer: CastSending?, beatFirst: Bool, isActive: Bool = false) async throws {
        clock.sending(.loading(trace()), for: child)
        beat(0, isActive: isActive); beat(1, isActive: isActive)
        try turnBackLoading(seconds)
        if beatFirst { beat(seconds + 1, isActive: isActive) }
        if let answer { clock.sending(answer, for: child) }
        if !beatFirst { beat(seconds + 1, isActive: isActive) }
        await settled()
    }
    func testAFilmCountsWhenTheAppleTVSleptWhileTheTVLoads() async throws {
        try XCTSkipUnless(wasToday(9100))
        for beatFirst in [true, false] {
            for sight in [CastTrace.Sight.gone(at: nil), .silent, .on(place: 3000, isPlaying: true), .gone(at: 2500)] {
                clear(); limit(300); tv.sight = sight
                try await sentAndSlept(6100, .unanswered, beatFirst: beatFirst)
                // Right after it woke up the Wi-Fi may be off yet, and a TV that only gets the film now says that nothing is on.
                if sight == .gone(at: nil) || sight == .silent { XCTAssertLessThan(counted, 25, "\(sight)"); try turnBackUnheard(50) }
                beat(6120, isActive: false); await settled()
                let right = switch sight { case .on: 2000.0; case .gone(at: 2500): 1500.0; default: 5000.0 }
                XCTAssertEqual(Double(counted), right, accuracy: 25, "\(sight), beat first \(beatFirst)")
            }
        }
        // In front of Pier when it fell asleep: once, not twice.
        clear(); limit(300); tv.sight = .on(place: 3000, isPlaying: true)
        try await sentAndSlept(6100, .unanswered, beatFirst: true, isActive: true)
        beat(6120, isActive: true); await settled()
        XCTAssertEqual(Double(counted), 2000, accuracy: 3)
        // A TV that was only off, and nobody slept.
        clear(); limit(300); tv.sight = .gone(at: nil)
        try await sentAndSlept(10, .unanswered, beatFirst: false); try turnBackUnheard(6000)
        beat(20, isActive: false); await settled()
        XCTAssertLessThan(counted, 25)
        // It said no.
        clear(); limit(300); tv.sight = .gone(at: nil)
        try await sentAndSlept(6100, .refused, beatFirst: true); beat(6120, isActive: false); await settled()
        XCTAssertLessThan(counted, 25)
    }
    /// The TV took it, which is only heard after the sleep: how far it is on the TV decides.
    func testTheTVsOwnPlaceDecidesAfterASleep() async throws {
        try XCTSkipUnless(wasToday(9100))
        for beatFirst in [true, false] {
            for (place, right) in [(1003.0, 3.0), (5000, 4000)] {
                clear(); limit(300)
                clock.sending(.loading(trace()), for: child)
                beat(0, isActive: false); beat(1, isActive: false)
                try turnBackLoading(6100)
                if beatFirst { beat(6101, isActive: false) }
                tv.sight = .on(place: place, isPlaying: true); cast(at: 1000)
                tv.film?.place = place
                beat(6102, isActive: false); await settled(); beat(6104, isActive: false); await settled()
                XCTAssertEqual(Double(counted), right, accuracy: 25, "beat first \(beatFirst)")
            }
        }
    }
    /// It was Pier that ended it after the sleep: until then it counts.
    func testWhatPierStoppedAfterASleepCountsUntilThen() async throws {
        try XCTSkipUnless(wasToday(9100))
        limit(300); tv.sight = .gone(at: nil)
        try await sentAndSlept(3000, nil, beatFirst: true)
        clock.sending(.unanswered, for: child); clock.sending(.stopped("tv"), for: child)
        XCTAssertEqual(Double(counted), 3000, accuracy: 25)
        XCTAssertFalse(has("unheard"))
    }
    /// It was slow, and did take the other film: that one is nobody's of the child.
    func testOneThatArrivesAfterAllIsNotTheChilds() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { tv.shows = nil }
        limit(2)
        try await sendOver(.unanswered)
        let before = counted
        tv.shows = others.url; tv.sight = .on(place: 20, isPlaying: true)
        for i in 1...14 { beat(10 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(counted, before); XCTAssertFalse(clock.isUp); XCTAssertEqual(tv.stopped, [])
        XCTAssertFalse(isFollowing); XCTAssertTrue(behind.isEmpty)
    }
    /// A grown-up sent the very film that the child had on. Nobody can tell whose it is, so it is the grown-up's.
    func testAGrownUpsSameFilmIsNeverStopped() async throws {
        try XCTSkipUnless(wasToday(9100))
        defer { tv.shows = nil }
        for answer in [CastSending.unanswered, .refused] {
            clear(); limit(2)
            try await sendOver(answer, trace())
            for i in 1...14 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, isActive: false); await settled() }
            XCTAssertEqual(tv.stopped, []); XCTAssertLessThan(counted, 20)
        }
    }
    /// The time was up and that TV had not heard the stop yet.
    func testAStopThatIsOwedStays() async throws {
        defer { tv.shows = nil }
        await stoppedInVain()
        XCTAssertTrue(has("owed"))
        await asParent {
            clock.sending(.loading(others), for: grownUp)
            clock.sending(.unanswered, for: grownUp)
        }
        tv.stopped = []; tv.shows = trace().url; tv.sight = .on(place: 1500, isPlaying: true)
        beat(300, isActive: false); await settled()
        XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// Pier was closed before that TV answered the other one; and one that it did take leaves nothing of the child's.
    func testClosedBeforeTheOtherOneWasAnsweredAndOneThatIsTaken() async throws {
        defer { tv.shows = nil }
        limit(2)
        try await sendOver(nil)
        newClock()
        for i in 2...16 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(tv.stopped, ["tv"])
        clear(); limit(2); tv.shows = nil
        try await sendOver(nil)
        await asParent { cast(at: 0) }
        XCTAssertFalse(has("unheard")); XCTAssertTrue(behind.isEmpty)
    }
    /// The real addresses of this Apple TV: something, in the form the clock compares.
    func testTheNetworksAreReadFromTheSystem() {
        for one in OwnNetwork.addresses() { XCTAssertTrue(one.hasPrefix("en") && one.split(separator: " ").count == 2 && !one.contains(" 169.254."), one) }
        XCTAssertEqual(OwnNetwork.addresses(), OwnNetwork.addresses())
    }

    // MARK: Whose film it is, and on which TV (BUG 861, 862, 863). The same cases as on the iPhone.

    private func asParent(_ run: () async throws -> Void) async rethrows {
        settings.switchProfile(to: grownUp)
        try await run()
        settings.switchProfile(to: child)
    }
    private func turnBackLoading(_ seconds: Double) throws { try change { $0["loading"] = try earlier($0["loading"], by: seconds) } }
    /// The contact with what is on is gone.
    private func lose() throws { tv.ended = CastEnded(url: try XCTUnwrap(tv.film).url, place: tv.film?.place ?? 0, isLost: true, tv: tv.id); tv.film = nil }

    /// A grown-up starts the very same film on that TV.
    func testAGrownUpsFilmAfterALostOneIsNotTheChilds() async throws {
        limit(300); cast()
        beat(0, isActive: false)
        try lose()
        beat(10, isActive: false); await settled()
        XCTAssertTrue(isFollowing)
        let before = counted
        await asParent { cast(at: 0) }
        tv.sight = .on(place: 1500, isPlaying: true)
        for i in 1...3 { beat(600 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(counted, before)
        limit(1)
        clock.tick(60); beat(660, isActive: false); await settled()
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, []); XCTAssertNotNil(tv.film)
    }
    func testOnlyTheTVOfTheGrownUpIsLetGo() async throws {
        limit(300)
        try await castToASecondTV()
        XCTAssertEqual(behind.count, 1)
        clock.sending(.loading(trace()), for: child)
        tv.id = "tv"
        await asParent { cast(at: 0) }
        XCTAssertTrue(behind.isEmpty); XCTAssertFalse(has("loading"))
        XCTAssertTrue(isFollowing, "the second one is still the child's")
    }
    /// The child's film counts as far as it got, and nothing of the grown-up's.
    func testAGrownUpTakesOverTheTV() async throws {
        try XCTSkipUnless(wasToday(300))
        for isLooking in [false, true] {
            clear(); limit(300); cast()
            beat(0, isActive: false)
            try turnBack(300)
            tv.film?.place = 1300
            await tv.stop()
            await asParent {
                cast(at: 1300)
                if isLooking { beat(301, isActive: true) }
                tv.film?.place = 4300
                await tv.stop()
            }
            beat(3300, isActive: false); await settled()
            XCTAssertEqual(Double(counted), 300, accuracy: 2, "parent looks \(isLooking)")
            XCTAssertFalse(isFollowing)
        }
    }
    /// The same film to the same TV, which never answers: it is the grown-up's from the moment it was sent. Only a grown-up who is let in
    /// can do that.
    func testTheLastOneWhoSendsDecidesAlsoWithoutAnAnswer() async throws {
        try XCTSkipUnless(wasToday(300))
        defer { AppGates.isPastGates = true }
        for (isLetIn, isChild) in [(true, false), (false, false), (true, true)] {
            clear(); limit(300); cast()
            beat(0, isActive: false)
            try turnBack(300)
            tv.film?.place = 1300
            await tv.stop()
            if isChild {
                clock.sending(.loading(trace()), for: grownUp); clock.sending(.unanswered, for: grownUp)
                XCTAssertTrue(isFollowing, "a child is here"); continue
            }
            await asParent {
                AppGates.isPastGates = isLetIn
                clock.sending(.loading(trace()), for: grownUp); clock.sending(.unanswered, for: grownUp)
                AppGates.isPastGates = true
            }
            if !isLetIn { XCTAssertTrue(isFollowing, "nobody is let in"); continue }
            XCTAssertEqual(Double(counted), 300, accuracy: 2, "as far as it was known then")
            XCTAssertFalse(isFollowing)
        }
    }
    /// Lost and unanswered films of the child on that TV as well; and the time that is up later doesn't stop it.
    func testAGrownUpsUnansweredFilmIsNeitherCountedNorStopped() async throws {
        limit(300)
        try await castToASecondTV()
        send()
        XCTAssertEqual(behind.count, 1); XCTAssertTrue(has("unheard"))
        try lose()
        await asParent { clock.sending(.loading(trace()), for: grownUp); clock.sending(.unanswered, for: grownUp) }
        XCTAssertTrue(behind.isEmpty); XCTAssertFalse(has("unheard")); XCTAssertTrue(isFollowing, "the second one is still the child's")
        tv.sights = ["tv": .on(place: 900, isPlaying: true), "second": .on(place: 0, isPlaying: true)]
        limit(1); clock.tick(60)
        for i in 1...3 { beat(600 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(tv.stopped, ["second"])
    }
    /// Pier was closed while the TV was loading. When the TV can't say what became of the film, the time counts, at most to its end:
    /// also when it was switched off right away. (A grown-up can give time back.)
    func testClosedWhileLoadingCountsWhenTheTVCantSay() async throws {
        try XCTSkipUnless(wasToday(7000))
        for sight in [CastTrace.Sight.silent, .gone(at: nil)] {
            for (away, expected) in [(900.0, 900.0), (7000, 5000)] {
                clear(); limit(300)
                try await closedWhileLoading(for: away, sight)
                beat(16, isActive: false); await settled()
                XCTAssertEqual(Double(counted), expected, accuracy: 20, "\(sight), \(away)")
            }
        }
    }
    /// It said that it couldn't play the film: then nothing of it was watched.
    func testALoadErrorTakesNoTime() async throws {
        try XCTSkipUnless(wasToday(900))
        limit(300)
        try await closedWhileLoading(for: 900, .failed)
        for i in 1...3 { beat(1 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(counted, 15, "only that in front of Pier"); XCTAssertFalse(isFollowing); XCTAssertFalse(has("loading"))
        // One that was seen playing before that is another matter.
        clear(); limit(300); cast(); beat(0, isActive: false)
        try await reopen(after: 600, .failed)
        XCTAssertEqual(Double(counted), 600, accuracy: 3)
    }
    /// A film that tells no length: up to what the day has left, and nothing of the next one.
    func testAFilmWithoutALengthCountsUpToTheLimit() async throws {
        try XCTSkipUnless(wasToday(5 * 3600))
        limit(180)
        var film = trace(); film.duration = 0
        clock.sending(.loading(film), for: child)
        try turnBackLoading(5 * 3600)
        newClock()
        beat(1, isActive: false); await settled()
        XCTAssertEqual(counted, 180 * 60); XCTAssertTrue(clock.isUp)
        XCTAssertFalse(isFollowing, "nothing is left for tomorrow")
    }
    /// The seconds in front of Pier while the TV loads have counted already.
    func testTheTimeWhileItLoadsCountsOnce() async throws {
        limit(300)
        clock.sending(.loading(trace()), for: child)
        beat(0, isActive: true)
        try turnBackLoading(15)
        beat(15, isActive: true)
        let film = try JSONDecoder().decode(LeftCast.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(kept()["loading"])))
        XCTAssertEqual(counted, 15); XCTAssertLessThan(film.away, 2)
    }
    /// The child's film is out of reach for 90 minutes, or Pier was closed, and a brother with a limit of his own sends something to
    /// that TV, or a grown-up does. The child's time counts first.
    func testWhoeverSendsNextTheTimeBeforeCounts() async throws {
        try XCTSkipUnless(wasToday(5500))
        let brother = add("Brother", kid: true)
        for other in [brother, grownUp] {
            for isClosed in [false, true] {
                for isAnswered in [true, false] {
                    clear(); limit(300); cast(at: 0); beat(0, isActive: false)
                    if !isClosed { try lose(); beat(10, isActive: false); await settled() }
                    let before = counted
                    try turnBack(5400)
                    if isClosed { (tv.film, tv.ended) = (nil, nil); newClock() }
                    settings.switchProfile(to: other)
                    if isAnswered { cast(at: 0); await tv.stop() } else { clock.sending(.loading(trace()), for: other); clock.sending(.unanswered, for: other) }
                    XCTAssertFalse(isFollowing)
                    settings.switchProfile(to: child)
                    tv.sight = .on(place: 3000, isPlaying: true)
                    for i in 0...1 { beat(5412 + Double(i) * 15, isActive: false); await settled() }
                    XCTAssertEqual(Double(counted - before), 5400, accuracy: 3, "brother \(other == brother), closed \(isClosed), answered \(isAnswered)")
                    XCTAssertEqual(tv.stopped, [])
                }
            }
        }
        // Never more than the day had left.
        clear(); limit(30); cast(at: 0); beat(0, isActive: false)
        try turnBack(5400); try lose()
        await asParent { cast(at: 0) }
        XCTAssertEqual(counted, 1800)
    }
    func testOneThatWasStoppedAfterLoadingCountsAsFarAsItGot() async throws {
        try XCTSkipUnless(wasToday(900))
        limit(300)
        try await closedWhileLoading(for: 900, .gone(at: 1600))
        XCTAssertEqual(Double(counted), 600, accuracy: 2)
        beat(16, isActive: false); await settled()
        XCTAssertEqual(Double(counted), 615, accuracy: 3); XCTAssertFalse(isFollowing)
    }
    /// Written by an earlier version: the film was taken over already and is still loading.
    func testWhatAnEarlierVersionTookOverIsReadAsBefore() async throws {
        try XCTSkipUnless(wasToday(600))
        limit(300)
        clock.sending(.loading(trace()), for: child)
        try turnBackLoading(600)
        try change { $0["cast"] = $0["loading"] }
        newClock()
        tv.sight = .on(place: 1590, isPlaying: true)
        beat(1, isActive: false); await settled()
        XCTAssertEqual(Double(counted), 590, accuracy: 2)
        XCTAssertFalse(has("loading")); XCTAssertTrue(isFollowing)
    }
    /// The first TV is out of reach, the same film is started on a second one and stopped there within seconds.
    func testTheSameFilmStoppedOnASecondTVDoesNotHideTheFirst() async throws {
        limit(2)
        cast()
        beat(0, isActive: false)
        try lose()
        beat(10, isActive: false); await settled()
        tv.id = "second"
        cast(at: 0)
        await tv.stop()
        for i in 1...9 { tv.sights["tv"] = .on(place: 1010 + Double(i) * 15, isPlaying: true); beat(10 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// It was stopped there before, and is sent once more without an answer: the earlier end says nothing about this one.
    func testAnEarlierEndIsNotTheEndOfTheNextOne() async throws {
        limit(2); cast()
        beat(0, isActive: false)
        await tv.stop()
        beat(5, isActive: false); await settled()
        send()
        for i in 1...12 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(5 + Double(i) * 15, isActive: false); await settled() }
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }

    /// Until the first picture a TV says that nothing is on.
    func testOpenedAgainWhileItStillLoads() async throws {
        try await closedWhileLoading(for: 5, .gone(at: nil))
        XCTAssertLessThan(counted, 10)
        beat(16, isActive: true); await settled()
        for i in 2...6 where tv.stopped.isEmpty { tv.sight = .on(place: 1000 + Double(i) * 15, isPlaying: true); beat(1 + Double(i) * 15, isActive: true); await settled() }
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    func testOneThatNeverStartedIsForgotten() async throws {
        limit(10)
        try await closedWhileLoading(for: 60, .gone(at: nil))
        XCTAssertLessThanOrEqual(counted, 61)
        XCTAssertFalse(has("loading")); XCTAssertFalse(isFollowing)
    }
    func testAStartThatFailedOrWentWellLeavesNothingBehind() async {
        limit(10)
        clock.sending(.loading(trace()), for: child)
        XCTAssertTrue(has("loading"))
        clock.sending(.refused, for: child)
        XCTAssertFalse(has("loading"))
        beat(0, isActive: false); await settled()
        XCTAssertFalse(isFollowing)
        // It plays: from here it counts like any other.
        clock.sending(.loading(trace()), for: child)
        cast()
        for i in 1...3 { beat(Double(i) * 15, isActive: false); await settled() }
        XCTAssertFalse(has("loading")); XCTAssertTrue(isFollowing)
        XCTAssertEqual(counted, 30)
        // A grown-up's is not written down.
        settings.switchProfile(to: grownUp)
        clock.sending(.loading(trace()), for: grownUp)
        XCTAssertNil(kept(of: grownUp)["loading"])
    }

    // MARK: Sent, and the other TV never answered (BUG 834)

    private func send(_ id: String = "tv") { clock.sending(.loading(trace(id)), for: child); clock.sending(.unanswered, for: child) }
    private func turnBackUnheard(_ seconds: Double) throws {
        try change {
            $0["unheard"] = try XCTUnwrap($0["unheard"] as? [[String: Any]], "nothing was written down").map { one in
                var one = one
                for name in ["film", "last"] { one[name] = try earlier(one[name], by: seconds) }
                return one
            }
        }
    }

    func testAFilmThatIsOnAfterAllCountsAndIsStopped() async throws {
        try XCTSkipUnless(wasToday(300))
        limit(10)
        send(); XCTAssertFalse(has("loading"))
        for i in 0...4 { beat(Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(counted, 0, "nobody knows whether it is on")
        try turnBackUnheard(300)
        tv.sight = .on(place: 1290, isPlaying: true)
        beat(75, isActive: false); await settled()
        XCTAssertEqual(Double(counted), 290, accuracy: 2)
        XCTAssertFalse(has("unheard"))
        for i in 6...30 where tv.stopped.isEmpty { tv.sight = .on(place: 1290 + Double(i - 5) * 15, isPlaying: true); beat(Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(Double(counted), 600, accuracy: 16)
        XCTAssertTrue(clock.isUp); XCTAssertEqual(tv.stopped, ["tv"])
    }
    /// The child looked at Pier meanwhile: that time isn't taken twice.
    func testTheTimeInFrontOfPierCountsOnce() async throws {
        try XCTSkipUnless(wasToday(120))
        limit(10)
        send()
        for i in 0...8 { beat(Double(i) * 15, isActive: true); await settled() }
        XCTAssertEqual(counted, 120)
        try turnBackUnheard(120)
        tv.sight = .on(place: 1118, isPlaying: true)
        beat(135, isActive: true); await settled()
        XCTAssertEqual(Double(counted), 135, accuracy: 2)
    }
    /// The TV was only off, or it is somebody else's film by now.
    func testATVThatWasOffTakesNoTime() async throws {
        send()
        beat(0, isActive: false); await settled()
        try turnBackUnheard(1800)
        for i in 1...6 { beat(Double(i) * 15, isActive: false); await settled() }
        XCTAssertEqual(counted, 0); XCTAssertTrue(has("unheard"))
        tv.sight = .gone(at: nil)
        beat(105, isActive: false); await settled()
        XCTAssertFalse(has("unheard"))
        tv.sight = .on(place: 5, isPlaying: true)
        beat(120, isActive: false); await settled()
        XCTAssertEqual(counted, 0); XCTAssertEqual(tv.stopped, [])
    }
    /// Nobody answered, so the child tried another TV, and the same film once more. All of them are asked.
    func testASecondTryDoesNotHideTheFirst() async throws {
        try XCTSkipUnless(wasToday(300))
        limit(10)
        send(); send("second")
        beat(0, isActive: false); await settled()
        try turnBackUnheard(300)
        send()
        // Just tried again: that nothing is on isn't believed yet.
        tv.sights = ["tv": .gone(at: nil), "second": .silent]
        beat(15, isActive: false); await settled()
        // Both play the same five minutes.
        tv.sights = ["tv": .on(place: 1290, isPlaying: true), "second": .on(place: 1280, isPlaying: true)]
        beat(30, isActive: false); await settled()
        XCTAssertEqual(Double(counted), 290, accuracy: 2)
        XCTAssertFalse(has("unheard"))
        for i in 3...35 where tv.stopped.count < 2 {
            let more = Double(i - 2) * 15
            tv.sights = ["tv": .on(place: 1290 + more, isPlaying: true), "second": .on(place: 1280 + more, isPlaying: true)]
            beat(Double(i) * 15, isActive: false); await settled()
        }
        XCTAssertEqual(Double(counted), 600, accuracy: 16); XCTAssertEqual(tv.stopped.sorted(), ["second", "tv"])
        // A film that one of them does take ends only the asking of that one.
        clear()
        send(); send("second")
        cast()
        XCTAssertEqual((kept()["unheard"] as? [Any])?.count, 1)
    }
    func testLongAgoItIsForgotten() async throws {
        send()
        try turnBackUnheard(10_001)
        tv.sight = .on(place: 1290, isPlaying: true)
        beat(15, isActive: false); await settled()
        XCTAssertFalse(has("unheard")); XCTAssertEqual(tv.stopped, [])
    }

    // MARK: PINs

    /// "More time" takes what `grownUpPINs` holds, and shares the wait with every other pad.
    func testOnlyAGrownUpsPINGivesMoreTime() {
        give(child, "3333")
        XCTAssertEqual(SettingsLock.grownUpPINs, [], "no \"More time\" with only the child's own PIN")
        give(grownUp, "1111")
        XCTAssertEqual(SettingsLock.grownUpPINs, ["1111"], "one that arrives later counts at once")
        XCTAssertFalse(PinTries.match("3333", SettingsLock.grownUpPINs))
        for _ in 1...4 { _ = PinTries.match("0000", SettingsLock.grownUpPINs) }
        XCTAssertGreaterThan(PinTries.wait(SettingsLock.grownUpPINs), 0)
        XCTAssertFalse(PinTries.match("1111", SettingsLock.grownUpPINs))
    }
}
