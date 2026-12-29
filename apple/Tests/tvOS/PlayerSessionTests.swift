import QuartzCore
import XCTest
@testable import Harbor

/// A player that plays nothing and writes down what it was told.
@MainActor
private final class StandInEngine: PlayerEngine {
    let state = PlayerEngineState()
    let videoLayer = CALayer()
    var onEvent: ((PlayerEngineEvent) -> Void)?
    var seeks: [Double] = []

    func start(_ config: PlayerEngineConfig) {}
    var loads: [PlayerLoadOptions] = []
    func load(_ options: PlayerLoadOptions) { loads.append(options) }
    func applySteadyBuffer() {}
    func setPaused(_ paused: Bool) { state.paused = paused }
    func seek(to seconds: Double, exact: Bool) { seeks.append(seconds) }
    func seek(by seconds: Double, exact: Bool) {}
    func setSpeed(_ speed: Double) {}
    func setVolume(_ volume: Double) { state.volume = volume }
    func setMuted(_ muted: Bool) { state.muted = muted }
    func selectAudio(_ id: Int?) {}
    var subtitles: [Int?] = []
    func selectSubtitle(_ id: Int?) { subtitles.append(id) }
    func selectSecondarySubtitle(_ id: Int?) {}
    func addSubtitle(url: String, title: String?, lang: String?, select: Bool) {}
    func setSubtitlesHidden(_ hidden: Bool) {}
    func stepSubtitle(_ direction: Int) {}
    func setSubtitleDelay(_ seconds: Double) {}
    func setSubtitleSpeed(_ speed: Double) {}
    func setAudioDelay(_ seconds: Double) {}
    func applySubtitleStyle(_ style: PlayerSubtitleStyle, styledTrack: Bool) {}
    func setAspect(_ mode: PlayerAspectMode) {}
    func setDeinterlace(_ on: Bool) {}
    func setABLoop(a: Double?, b: Double?) {}
    func setVideoSuspended(_ suspended: Bool) {}
    func setStreamRecord(_ path: String?) {}
    func shutdown() {}
}

@MainActor
final class PlayerSessionTests: XCTestCase {
    private var putBack: [() -> Void] = []

    override func tearDown() async throws {
        putBack.reversed().forEach { $0() }
        putBack = []
    }

    private func set<V>(_ key: SettingKey<V>, _ value: V) {
        let before = AppSettings.shared[key]
        putBack.append { AppSettings.shared[key] = before }
        AppSettings.shared[key] = value
    }

    /// An episode of 1000 s with credits from 800 s, watched up to `position`, with the next one ready.
    private func session(at position: Double) -> (PlayerSession, StandInEngine, () -> PlaybackRequest?) {
        let one = Episode(id: "tt1:1:1", title: "One", season: 1, number: 1)
        let two = Episode(id: "tt1:1:2", title: "Two", season: 1, number: 2)
        var request = PlaybackRequest(url: URL(string: "http://127.0.0.1/1")!, title: "Show")
        request.episode = one
        var next = PlaybackRequest(url: URL(string: "http://127.0.0.1/2")!, title: "Show")
        next.episode = two
        let session = PlayerSession(request: request), engine = StandInEngine()
        engine.state.position = position
        engine.state.duration = 1000
        session.engine = engine
        session.everPlayed = true
        session.announcedStart = true
        session.nextRequest = next
        session.skipSegments = [SkipSegment(kind: .outro, start: 800, end: 1000)]
        var opened: PlaybackRequest?
        session.onReplace = { opened = $0 }
        session.onClose = {}
        return (session, engine, { opened })
    }

    func testSkippingTheCreditsLeavesTheEpisodeWatched() {
        let progress = PlayerHooks.reportProgress, stopped = PlayerHooks.playbackStopped
        putBack.append { PlayerHooks.reportProgress = progress; PlayerHooks.playbackStopped = stopped }
        var positions: [Double] = []
        PlayerHooks.reportProgress = { _, position, _, _ in positions.append(position) }
        PlayerHooks.playbackStopped = { _, position, _ in positions.append(position) }

        set(.playerAutoSkipCredits, false)
        let (session, _, opened) = session(at: 810)
        session.updateSkip(session.state, now: Date())
        session.skipActiveSegment()
        XCTAssertEqual(opened()?.episode?.number, 2)
        XCTAssertEqual(positions, [1000, 1000, 1000])

        // The Up Next card takes the button's place there and says the same (d180). In the middle "Next" keeps the place.
        positions = []
        let (card, _, went) = self.session(at: 810)
        card.playNextNow()
        XCTAssertEqual(went()?.episode?.number, 2)
        XCTAssertEqual(Set(positions), [1000])
        positions = []
        let (middle, _, _) = self.session(at: 400)
        middle.playNextNow()
        XCTAssertFalse(positions.contains(1000))
    }

    func testCreditsSkippedByThemselvesFollowAutoplayNext() {
        set(.playerAutoSkipCredits, true)
        set(.playerStillWatchingAfter, 0)

        set(.playerAutoplayNext, false)
        let (off, engine, openedOff) = session(at: 810)
        off.updateSkip(off.state, now: Date())
        XCTAssertNil(openedOff())
        XCTAssertEqual(engine.seeks, [999])

        set(.playerAutoplayNext, true)
        let (on, _, openedOn) = session(at: 810)
        on.updateSkip(on.state, now: Date())
        XCTAssertEqual(openedOn()?.episode?.number, 2)
    }

    func testDismissedUpNextKeepsTheCredits() {
        set(.playerAutoSkipCredits, true)
        set(.playerAutoplayNext, true)
        let (session, engine, opened) = session(at: 810)
        session.upNextCancelled = true
        session.updateSkip(session.state, now: Date())
        XCTAssertNil(opened())
        XCTAssertEqual(engine.seeks, [])
        XCTAssertNotNil(session.activeSkip)
    }

    func testNextEpisodeIsLookedUpAgain() async {
        let hook = PlayerHooks.nextEpisode
        putBack.append { PlayerHooks.nextEpisode = hook }
        var asked = 0
        PlayerHooks.nextEpisode = { _ in asked += 1; return nil }
        let (session, _, _) = session(at: 700)
        session.nextRequest = nil

        session.resolveNextIfNeeded(session.state)
        await session.nextTask?.value
        session.resolveNextIfNeeded(session.state)
        XCTAssertEqual(asked, 1, "not again at once")
        for _ in 0..<8 {
            session.nextRetryAt = .distantPast
            session.resolveNextIfNeeded(session.state)
            await session.nextTask?.value
        }
        XCTAssertEqual(asked, 4, "a last episode is not asked about for ever")
    }

    /// Debrid out of reach for a moment is asked about again, and is what the end shows when it stays so (d182).
    func testADebridOutageIsNoNextEpisodeYet() async {
        let hook = PlayerHooks.nextEpisode
        putBack.append { PlayerHooks.nextEpisode = hook }
        let (session, _, _) = session(at: 700), good = session.nextRequest
        var stopped = good
        stopped?.debridStop = DebridStop(kind: .noInternet)
        session.nextRequest = nil
        PlayerHooks.nextEpisode = { _ in stopped }
        session.resolveNextIfNeeded(session.state)
        await session.nextTask?.value
        XCTAssertNil(session.nextRequest)
        XCTAssertNotNil(session.nextLastResort)
        PlayerHooks.nextEpisode = { _ in good }
        session.nextRetryAt = .distantPast
        session.resolveNextIfNeeded(session.state)
        await session.nextTask?.value
        XCTAssertNotNil(session.nextRequest)
        XCTAssertNil(session.nextLastResort)
    }

    /// A list that is empty because addons could not be reached is not kept for the next try (d182).
    func testAnEmptyListWithAFailedAddonIsAMiss() {
        var list = StreamCollection()
        list.isComplete = true
        list.addons = [StreamAddonStatus(id: "a", name: "A", logo: nil, state: .empty)]
        XCTAssertFalse(list.isMiss, "nothing there is an answer")
        list.addons.append(StreamAddonStatus(id: "b", name: "B", logo: nil, state: .failed(.unreachable)))
        XCTAssertTrue(list.isMiss)
    }

    func testPauseWhileTheTVChangesMode() {
        let (session, engine, _) = session(at: 0)
        session.holdForDisplaySwitch()
        XCTAssertTrue(engine.state.paused)
        session.togglePause()
        session.releaseDisplayHold()
        XCTAssertTrue(engine.state.paused, "the viewer paused")

        session.setPaused(false)
        session.holdForDisplaySwitch()
        session.togglePause()
        session.togglePause()
        XCTAssertTrue(engine.state.paused, "nothing plays under the switch")
        session.releaseDisplayHold()
        XCTAssertFalse(engine.state.paused)
    }

    func testALateSubtitleDoesNotReplaceANewerChoice() {
        let (session, engine, _) = session(at: 100)
        session.fileLoaded = true
        let slow = SubtitleOffer(url: "https://example.com/slow.srt", lang: "en"), quick = SubtitleOffer(url: "https://example.com/quick.srt", lang: "en")
        func arrive(_ id: Int, _ offer: SubtitleOffer) {
            engine.state.tracks.append(PlayerTrack(id: id, kind: .sub, isExternal: true, externalFilename: offer.url))
            engine.state.subtitleID = id
            session.followSubtitleTrack(engine.state)
        }
        session.selectSubtitle(offer: slow)
        session.selectSubtitle(offer: quick)
        arrive(1, quick)
        XCTAssertEqual(engine.subtitles, [], "the choice itself stays as the engine selected it")
        arrive(2, slow)
        XCTAssertEqual(engine.subtitles, [1])

        // Picked by hand afterwards, it is a choice like any other.
        session.selectSubtitle(engine.state.tracks.last)
        engine.state.subtitleID = 2
        session.followSubtitleTrack(engine.state)
        XCTAssertEqual(engine.subtitles, [1, 2])

        let late = SubtitleOffer(url: "https://example.com/late.srt", lang: "en")
        session.selectSubtitle(offer: late)
        session.selectSubtitle(nil)
        arrive(3, late)
        XCTAssertEqual(engine.subtitles, [1, 2, nil, nil], "off stays off")

        // Subling asks for one of its own while the viewer's is loading; then Off drops both (d187).
        let mine = SubtitleOffer(url: "https://example.com/mine.srt", lang: "en"), its = SubtitleOffer(url: "https://example.com/its.srt", lang: "en")
        session.selectSubtitle(offer: mine)
        session.showForSubling(its)
        session.selectSubtitle(nil)
        engine.subtitles = []
        arrive(4, its); arrive(5, mine)
        XCTAssertEqual(engine.subtitles, [nil, nil])
    }

    func testTVVolumeWinsAfterThePhone() {
        set(.playerVolume, 100)
        let (session, engine, _) = session(at: 100)
        let monitor = PlaybackMonitor.shared
        monitor.attach(session)
        putBack.append { monitor.sessionStopped(session, replacing: false); monitor.releaseVolume() }

        _ = monitor.perform("volume", value: 0, id: nil)
        XCTAssertEqual(engine.state.volume, 0)
        session.stepVolume(-1)
        XCTAssertEqual(engine.state.volume, 90)
        monitor.sample()
        XCTAssertEqual(engine.state.volume, 90)

        _ = monitor.perform("volume", value: 0, id: nil)
        session.setMuted(false)
        monitor.sample()
        XCTAssertEqual(engine.state.volume, 90)

        // Mute on and off on the TV keeps the iPhone's 40, also for the next episode (d183).
        engine.state.volume = 45
        monitor.releaseVolume()
        _ = monitor.perform("volume", value: -1, id: nil)
        XCTAssertEqual(engine.state.volume, 40)
        session.setMuted(true)
        session.setMuted(false)
        let (next, fresh, _) = self.session(at: 100)
        fresh.state.volume = 100
        monitor.attach(next)
        monitor.sample()
        XCTAssertEqual(fresh.state.volume, 40)
        monitor.attach(session)
    }

    /// BUG 886: a mute from the iPhone is for that title only. The next one starts with the sound the TV had before.
    func testAMuteFromThePhoneEndsWithTheTitle() {
        let monitor = PlaybackMonitor.shared
        monitor.releaseVolume()
        putBack.append { monitor.releaseVolume() }
        /// How loud a player of `title` is that starts now. The TV's own setting is 120.
        func plays(_ title: String) -> (session: PlayerSession, engine: StandInEngine) {
            let (session, engine) = (PlayerSession(request: PlaybackRequest(url: URL(string: "http://127.0.0.1/1")!, title: title)), StandInEngine())
            engine.state.duration = 1000
            engine.state.volume = 120
            session.engine = engine
            monitor.attach(session)
            monitor.sample()
            return (session, engine)
        }
        func press(_ value: Double) { _ = monitor.perform("volume", value: value, id: nil) }
        let one = plays("One")
        press(0); XCTAssertEqual(one.engine.state.volume, 0)
        monitor.sessionStopped(one.session, replacing: true)
        let more = plays("One")
        XCTAssertEqual(more.engine.state.volume, 0, "its next episode, or another stream of it")
        monitor.sessionStopped(more.session, replacing: true)
        let two = plays("Two")
        XCTAssertEqual(two.engine.state.volume, 120, "another title")
        press(0)
        monitor.sessionStopped(two.session, replacing: false)
        let again = plays("Two")
        XCTAssertEqual(again.engine.state.volume, 120, "closed and opened again")
        // What the iPhone set before the mute was the sound the TV had.
        press(-1); let set = again.engine.state.volume
        XCTAssertGreaterThan(set, 0); XCTAssertLessThan(set, 120)
        press(0)
        monitor.sessionStopped(again.session, replacing: false)
        let three = plays("Three")
        XCTAssertEqual(three.engine.state.volume, set)
        // Turned all the way down isn't a mute.
        for _ in 0..<30 { press(-1) }
        monitor.sessionStopped(three.session, replacing: false)
        let four = plays("Four")
        XCTAssertEqual(four.engine.state.volume, 0)
        monitor.sessionStopped(four.session, replacing: false)
    }

    /// BUG 887: "up" on the iPhone ends a mute that was set on the TV, "down" leaves it.
    func testUpOnThePhoneEndsAMuteOnTheTV() {
        let (session, engine, _) = session(at: 100), monitor = PlaybackMonitor.shared
        monitor.releaseVolume()
        monitor.attach(session)
        putBack.append { monitor.sessionStopped(session, replacing: false); monitor.releaseVolume() }
        engine.state.volume = 50
        session.setMuted(true)
        _ = monitor.perform("volume", value: -1, id: nil)
        XCTAssertTrue(session.muted); XCTAssertTrue(engine.state.muted); XCTAssertEqual(engine.state.volume, 45)
        _ = monitor.perform("volume", value: 1, id: nil)
        XCTAssertFalse(session.muted); XCTAssertFalse(engine.state.muted); XCTAssertEqual(engine.state.volume, 50)
    }

    /// BUG 183: turned down to 0 in steps on the iPhone isn't a mute, so "-", "+" and the TV's own mute go on from 0, not from full sound.
    func testTurnedDownToNothingIsNotAMute() {
        let (session, engine, _) = session(at: 100), monitor = PlaybackMonitor.shared, kept = AppSettings.shared[.playerVolume]
        monitor.releaseVolume()
        monitor.attach(session)
        putBack.append { monitor.sessionStopped(session, replacing: false); monitor.releaseVolume(); AppSettings.shared[.playerVolume] = kept }
        func press(_ value: Double) { _ = monitor.perform("volume", value: value, id: nil); monitor.sample() }
        func turnDown() {
            monitor.releaseVolume()
            engine.state.volume = 100
            for _ in 0..<25 { press(-1) }
            XCTAssertEqual(engine.state.volume, 0)
        }
        turnDown(); session.stepVolume(-1); XCTAssertEqual(engine.state.volume, 0, "- on the TV")
        turnDown(); session.stepVolume(1); XCTAssertEqual(engine.state.volume, 10, "+ on the TV")
        turnDown(); session.setMuted(true); session.setMuted(false); XCTAssertEqual(engine.state.volume, 0, "mute on and off on the TV")
        turnDown(); press(0); press(0); XCTAssertEqual(engine.state.volume, 0, "mute on and off on the iPhone")
        // A real mute still goes back.
        monitor.releaseVolume(); engine.state.volume = 80
        press(0); session.stepVolume(1); XCTAssertEqual(engine.state.volume, 90)
    }

    /// BUG 183: the iPhone's mute, on and off again, ends a mute that was set on the TV: it says "Volume 60%", so it has to be heard.
    func testThePhonesMuteTakenOffEndsAMuteOnTheTV() {
        let (session, engine, _) = session(at: 100), monitor = PlaybackMonitor.shared
        monitor.releaseVolume()
        monitor.attach(session)
        putBack.append { monitor.sessionStopped(session, replacing: false); monitor.releaseVolume() }
        engine.state.volume = 60
        session.setMuted(true)
        _ = monitor.perform("volume", value: 0, id: nil)
        XCTAssertTrue(engine.state.muted)
        _ = monitor.perform("volume", value: 0, id: nil)
        XCTAssertFalse(session.muted); XCTAssertFalse(engine.state.muted); XCTAssertEqual(engine.state.volume, 60)
    }

    /// BUG 888: with the TV above 100 %, "up" on the iPhone never makes it quieter.
    func testUpOnThePhoneIsNeverQuieter() {
        let (session, engine, _) = session(at: 100), monitor = PlaybackMonitor.shared
        monitor.releaseVolume()
        monitor.attach(session)
        putBack.append { monitor.sessionStopped(session, replacing: false); monitor.releaseVolume() }
        for (before, after) in [(150.0, 150.0), (120, 120), (100, 100), (98, 100), (90, 95)] {
            monitor.releaseVolume()
            engine.state.volume = before
            _ = monitor.perform("volume", value: 1, id: nil)
            monitor.sample()
            XCTAssertEqual(engine.state.volume, after, "from \(before)")
        }
    }

    /// BUG 264: casting pauses this player, which a room would take for everybody's pause. So it isn't offered in a room, and in a room
    /// joined while casting the player here has no part. The relay is an address nobody answers at.
    func testCastingAndARoomStayApart() throws {
        let store = TogetherStore.shared, relay = store.relayURL
        defer { store.leave(); store.relayURL = relay }
        store.leave()
        var request = PlaybackRequest(url: URL(string: "http://127.0.0.1/1")!, title: "Film")
        request.item = MediaItem(id: "tt99990264", type: .movie, title: "Film")
        let session = PlayerSession(request: request)
        session.engine = StandInEngine()
        TogetherPlayerLink.attach(session)
        XCTAssertTrue(PlayerHarborsPanel.mayCast)
        store.relayURL = "ws://127.0.0.1:9"
        XCTAssertNotNil(store.createRoom())
        XCTAssertFalse(PlayerHarborsPanel.mayCast)
        XCTAssertTrue(TogetherPlayerLink.player(isCasting: false) === session)
        XCTAssertNil(TogetherPlayerLink.player(isCasting: true))
        store.leave()
        XCTAssertTrue(PlayerHarborsPanel.mayCast)
    }

    // MARK: Changing channels

    private func settle() async { for _ in 0..<20 { await Task.yield() } }

    /// The player on a channel, and what it opened next.
    private func channel(_ request: PlaybackRequest, after before: PlayerControls? = nil) -> (PlayerControls, () -> PlaybackRequest?) {
        let session = PlayerSession(request: request)
        session.engine = StandInEngine()
        var opened: PlaybackRequest?
        session.onReplace = { opened = $0 }
        session.onClose = {}
        return (PlayerControls(session: session, after: before), { opened })
    }

    func testUpGoesOnChangingChannels() async throws {
        let next = PlayerLiveHooks.nextChannel, previous = PlayerLiveHooks.previousChannel
        putBack.append { PlayerLiveHooks.nextChannel = next; PlayerLiveHooks.previousChannel = previous }
        func live(_ number: Int) -> PlaybackRequest {
            var request = PlaybackRequest(url: URL(string: "http://127.0.0.1/\(number)")!, title: "\(number)")
            request.kind = .live
            return request
        }
        PlayerLiveHooks.nextChannel = { live(Int($0.title)! + 1) }
        PlayerLiveHooks.previousChannel = { live(Int($0.title)! - 1) }

        let (first, firstOpened) = channel(live(1))
        first.hide()
        first.handle(.up)
        await settle()
        let two = try XCTUnwrap(firstOpened())
        XCTAssertEqual(two.title, "2")
        let (second, secondOpened) = channel(two, after: first)
        second.handle(.up)
        await settle()
        let three = try XCTUnwrap(secondOpened(), "the second press changes the channel too")
        XCTAssertEqual(three.title, "3")
        let (third, thirdOpened) = channel(three, after: second)
        third.handle(.down)
        await settle()
        XCTAssertEqual(thirdOpened()?.title, "2", "and back")

        // Select: the viewer stays here. Down then opens the buttons, and the picture isn't paused.
        let (stays, staysOpened) = channel(three, after: second)
        stays.handle(.select)
        XCTAssertFalse(stays.session.state.paused)
        stays.handle(.down)
        await settle()
        XCTAssertNil(staysOpened())
        XCTAssertEqual(stays.mode, .menu)

        // A film opened from there has nothing to do with it.
        let (film, _) = channel(PlaybackRequest(url: URL(string: "http://127.0.0.1/film")!, title: "Film"), after: second)
        XCTAssertFalse(film.isZapping)
        // Nor does the first channel, opened with its controls up.
        let (fresh, freshOpened) = channel(live(1))
        fresh.handle(.down)
        await settle()
        XCTAssertNil(freshOpened())
    }

    // MARK: Playing on another screen

    func testThePlaceOnAnotherScreenIsKept() {
        let place = PlayerHooks.savePlace, progress = PlayerHooks.reportProgress, stopped = PlayerHooks.playbackStopped
        putBack.append { PlayerHooks.savePlace = place; PlayerHooks.reportProgress = progress; PlayerHooks.playbackStopped = stopped }
        var saved: [Double] = [], told: [Double] = [], left: [Double] = []
        PlayerHooks.savePlace = { _, position, duration in saved.append(position); XCTAssertEqual(duration, 1000) }
        PlayerHooks.reportProgress = { _, position, _, _ in told.append(position) }
        PlayerHooks.playbackStopped = { _, position, _ in left.append(position) }

        let (session, engine, _) = session(at: 100)
        let places = session.castPlaces()
        engine.state.paused = true
        places.reached(400)
        XCTAssertEqual(saved, [400], "kept at once, in case Pier is closed")
        places.reached(990)
        places.reached(0)
        XCTAssertEqual(saved, [400], "the last part isn't, nor a start over")
        session.report()
        XCTAssertEqual(told, [400], "not where this player stands")
        session.stop()
        XCTAssertEqual(left, [400])
        // The player is gone and the other screen plays on.
        places.reached(500)
        places.ended(600)
        XCTAssertEqual(saved, [400, 500, 600])
        XCTAssertEqual(engine.seeks, [])
    }

    /// BUG 253: the profile is deleted by the sync while its film plays. The place must not go to the one that stands in.
    func testNoPlaceIsKeptForTheProfileThatStandsIn() {
        let settings = AppSettings.shared, before = settings.activeProfileID
        let progress = PlayerHooks.reportProgress, stopped = PlayerHooks.playbackStopped, place = PlayerHooks.savePlace
        putBack.append { PlayerHooks.reportProgress = progress; PlayerHooks.playbackStopped = stopped; PlayerHooks.savePlace = place }
        var told: [Double] = []
        PlayerHooks.reportProgress = { _, position, _, _ in told.append(position) }
        PlayerHooks.playbackStopped = { _, position, _ in told.append(position) }
        PlayerHooks.savePlace = { _, position, _ in told.append(position) }
        let child = settings.addProfile(name: "Child", isKid: true).id
        putBack.append { settings.switchProfile(to: before); settings.deleteProfile(id: child) }
        settings.switchProfile(to: child)

        let (session, _, _) = session(at: 100)
        let places = session.castPlaces()
        session.report()
        XCTAssertEqual(told, [100])
        settings.deleteProfile(id: child)
        XCTAssertNotEqual(settings.activeProfileID, child)
        session.report()
        places.reached(400)
        session.stop()
        XCTAssertEqual(told, [100], "nothing more, also not when the player closes")
    }

    // MARK: A source that stops sending

    /// In the little window another source would open the full player over what the viewer is doing.
    func testTheLittleWindowKeepsItsSource() async throws {
        set(.playerStallSwitchWait, 1)
        let alternatives = PlayerHooks.alternativeStreams, held = PlayerPiP.shared.session, detached = PlayerPiP.shared.detached
        putBack.append { PlayerHooks.alternativeStreams = alternatives; PlayerPiP.shared.session = held; PlayerPiP.shared.detached = detached }
        var request = PlaybackRequest(url: URL(string: "http://127.0.0.1/1")!, title: "Film")
        request.item = MediaItem(id: "tt99990001", type: .movie, title: "Film")
        let other = PlaybackRequest(url: URL(string: "http://127.0.0.1/2")!, title: "Other source")
        let session = PlayerSession(request: request), engine = StandInEngine()
        session.engine = engine
        session.onClose = {}
        var opened: PlaybackRequest?
        session.onReplace = { opened = $0 }
        engine.state.pausedForCache = true
        var asked = 0, whileResolving: () -> Void = {}
        PlayerHooks.alternativeStreams = { _ in
            asked += 1
            return [StreamChoice(id: "made-up-other", title: "Other", detail: "", resolve: { await MainActor.run { whileResolving() }; return other })]
        }
        func stall() async throws {
            session.switchAfterStallIfNeeded(since: Date(timeIntervalSinceNow: -60), now: Date())
            for _ in 0..<100 where session.stallSwitching { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertFalse(session.stallSwitching)
        }

        PlayerPiP.shared.session = session
        PlayerPiP.shared.detached = true
        XCTAssertTrue(session.isInLittleWindow)
        try await stall()
        XCTAssertEqual(asked, 0, "nothing is looked for")
        XCTAssertNil(opened)

        // It goes into the little window while the other source is being fetched.
        PlayerPiP.shared.detached = false
        whileResolving = { PlayerPiP.shared.detached = true }
        try await stall()
        XCTAssertEqual(asked, 1)
        XCTAssertNil(opened)

        PlayerPiP.shared.detached = false
        whileResolving = {}
        try await stall()
        XCTAssertEqual(opened?.title, "Other source", "in the full player the same source is still there to take over")
    }

    // MARK: Closing

    /// BUG 261: an own server keeps whatever place it is told.
    func testClosingAfterTheStreamBrokeKeepsThePlace() {
        let stopped = PlayerHooks.playbackStopped
        putBack.append { PlayerHooks.playbackStopped = stopped }
        var told: [Double] = []
        PlayerHooks.playbackStopped = { _, position, _ in told.append(position) }
        func close(_ phase: PlayerSession.Phase, position: Double, duration: Double) {
            let (session, engine, _) = session(at: position)
            engine.state.duration = duration
            session.nextRequest = nil
            session.skipSegments = []
            session.lastGoodPosition = 400
            session.phase = phase
            session.stop()
        }
        close(.failed(PlayerFailure(title: "Playback stopped", detail: nil, canTryAnotherStream: true)), position: 0, duration: 0)
        close(.opening, position: 0, duration: 1000)
        close(.playing, position: 0, duration: 0)
        XCTAssertEqual(told, [400, 400, 400])
        close(.playing, position: 0, duration: 1000)
        close(.playing, position: 405, duration: 1000)
        XCTAssertEqual(told.suffix(2), [0, 405], "wound back to the start by hand, and played on")
    }

    /// YouTube gives the first part of a trailer and refuses the rest: the other link it named goes on from there, once. Only then the
    /// card that says so.
    func testATrailerThatStopsHalfwayGoesOnWithTheOtherLink() async throws {
        let answer = Data("""
        {"playabilityStatus":{"status":"OK"},"streamingData":{"hlsManifestUrl":"http://127.0.0.1/whole.m3u8","adaptiveFormats":[
        {"url":"http://127.0.0.1/video","mimeType":"video/mp4; codecs=\\"avc1.640028\\"","height":1080,"bitrate":4000000},
        {"url":"http://127.0.0.1/sound","mimeType":"audio/mp4; codecs=\\"mp4a.40.2\\"","bitrate":128000}]}}
        """.utf8)
        let links = try YouTubeStreams.read(answer)
        XCTAssertEqual(links.video.path, "/video"); XCTAssertEqual(links.audio?.path, "/sound")
        XCTAssertEqual(links.rest?.path, "/whole.m3u8")

        var request = PlaybackRequest(kind: .trailer, url: links.video, title: "Trailer")
        request.audioURL = links.audio
        request.restURL = links.rest
        request.youtubeID = "made-up-001"
        let session = PlayerSession(request: request), engine = StandInEngine()
        session.engine = engine
        session.everPlayed = true
        session.phase = .playing
        session.onClose = {}
        session.lastGoodPosition = 62
        session.recover("The stream ended early.")
        try await Task.sleep(for: .seconds(1))
        let second = try XCTUnwrap(engine.loads.last)
        XCTAssertEqual(second.url.path, "/whole.m3u8")
        XCTAssertNil(second.audioURL, "it has its own sound")
        XCTAssertEqual(second.startAt, 62)

        session.recover("HTTP error 403")
        try await Task.sleep(for: .seconds(1))
        XCTAssertEqual(engine.loads.count, 1, "not asked a third time")
        guard case .failed(let failure) = session.phase else { return XCTFail("no card") }
        XCTAssertEqual(failure.youtubeID, "made-up-001", "with the way to YouTube's own app")
        session.stop()
    }

    /// The trailer's sound is refused while the picture plays on: made subtitles wait for the picture to go on somewhere,
    /// also when Retry brings the same link back, and a pause doesn't use that time up.
    func testMadeSubtitlesOutliveARefusedSound() {
        func made() -> (PlayerSession, StandInEngine, SublingMade) {
            var request = PlaybackRequest(kind: .trailer, url: URL(string: "http://127.0.0.1/video")!, title: "Trailer")
            request.audioURL = URL(string: "http://127.0.0.1/sound")
            request.restURL = URL(string: "http://127.0.0.1/whole.m3u8")
            let session = PlayerSession(request: request), engine = StandInEngine(), made = SublingMade(session: session)
            session.engine = engine
            session.phase = .playing
            made.start("en")
            made.handle(.opened(.init(format: "webm", startTime: 0)))
            made.handle(.failed("HTTP error 403"))
            return (session, engine, made)
        }
        let (again, _, first) = made()
        first.tick()
        XCTAssertEqual(first.phase, .listening)
        again.phase = .opening
        first.tick()
        XCTAssertEqual(first.phase, .listening, "not before it plays")
        again.phase = .playing
        first.tick()
        XCTAssertEqual(first.phase, .starting, "it listens again")
        first.stop(); again.stop()

        let (paused, engine, second) = made()
        engine.state.paused = true
        for _ in 0..<3_000 { second.tick() }
        XCTAssertTrue(second.isOn, "five minutes of pause")
        engine.state.paused = false
        for _ in 0..<1_100 { second.tick() }
        XCTAssertTrue(second.isOn)
        for _ in 0..<200 { second.tick() }
        XCTAssertFalse(second.isOn, "nothing broke off: it says so in the end")
        second.stop(); paused.stop()
    }

    /// A short one, stopped near its end, counted as finished and closed. And Retry only ever asked the other link.
    func testAShortTrailerThatStopsGoesOnToo() async throws {
        func session(_ position: Double, rest: Bool = true) -> (PlayerSession, StandInEngine, () -> Bool) {
            var request = PlaybackRequest(kind: .trailer, url: URL(string: "http://127.0.0.1/video")!, title: "Trailer")
            request.audioURL = URL(string: "http://127.0.0.1/sound")
            if rest { request.restURL = URL(string: "http://127.0.0.1/whole.m3u8") }
            request.youtubeID = "made-up-002"
            let session = PlayerSession(request: request), engine = StandInEngine()
            var isClosed = false
            session.engine = engine
            session.onClose = { isClosed = true }
            session.everPlayed = true
            session.phase = .playing
            engine.state.duration = 66
            engine.state.position = position
            session.lastGoodPosition = position
            return (session, engine, { isClosed })
        }
        let (short, engine, isClosed) = session(60)
        short.handleEnd()
        try await Task.sleep(for: .seconds(1))
        XCTAssertFalse(isClosed())
        XCTAssertEqual(engine.loads.last?.url.path, "/whole.m3u8"); XCTAssertEqual(engine.loads.last?.startAt, 60)
        XCTAssertNil(short.soundURL)
        short.retry()
        XCTAssertEqual(engine.loads.last?.url.path, "/video"); XCTAssertEqual(short.soundURL?.path, "/sound")
        short.stop()
        for (position, rest) in [(65.0, true), (60, false)] {
            let (whole, engine, isClosed) = session(position, rest: rest)
            whole.handleEnd()
            XCTAssertTrue(isClosed()); XCTAssertEqual(engine.loads.count, 0)
            whole.stop()
        }
    }

    /// BUG 233: the film in the corner ends for the one who started it, before the next person's profile opens.
    func testTheLittleWindowEndsBeforeAnotherPersonsProfileOpens() async throws {
        let settings = AppSettings.shared, first = settings.activeProfileID, other = settings.addProfile(name: "Second", isKid: true).id
        let stopped = PlayerHooks.playbackStopped, held = PlayerPiP.shared.session, detached = PlayerPiP.shared.detached
        putBack.append {
            PlayerHooks.playbackStopped = stopped; PlayerPiP.shared.session = held; PlayerPiP.shared.detached = detached
            settings.switchProfile(to: first); settings.deleteProfile(id: other)
        }
        // The coordinator's own way in, so its place is written to the real library.
        let item = MediaItem(id: "tt99990233", type: .movie, title: "Film")
        var request = PlaybackRequest(url: URL(string: "http://127.0.0.1/1")!, title: "Film")
        request.item = item
        let session = PlayerSession(request: request), engine = StandInEngine()
        engine.state.position = 640
        engine.state.duration = 6000
        session.engine = engine
        session.everPlayed = true
        session.announcedStart = true
        session.phase = .playing
        PlayerPiP.shared.session = session
        PlayerPiP.shared.detached = true
        defer { if settings.activeProfileID == first { LibraryStore.shared.clearHistory(for: item) } }

        await AppGates.open(profile: first)
        XCTAssertFalse(session.stopped, "choosing the same person again leaves it alone")

        await AppGates.open(profile: other)
        XCTAssertTrue(session.stopped)
        XCTAssertEqual(settings.activeProfileID, other)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(LibraryStore.shared.progress(for: item, episodeID: nil), "nothing of it reaches the next person")
        settings.switchProfile(to: first)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(LibraryStore.shared.progress(for: item, episodeID: nil)?.position ?? 0, 640, accuracy: 1)
    }

    /// Many Xtream accounts allow one connection: listening alongside would stop the picture.
    func testAnXtreamFilmIsNotListenedToByItself() throws {
        func shares(_ text: String) throws -> Bool { SubtitleSoundSync.sharesOneConnection(try XCTUnwrap(URL(string: text))) }
        XCTAssertTrue(try shares("http://tv.example.com:8080/movie/someone/secret/12345.mkv"))
        XCTAssertTrue(try shares("https://tv.example.com/sub/series/someone/secret/77.mp4"))
        XCTAssertFalse(try shares("https://files.example.com/movie/someone/secret/Some.Film.2020.mkv"))
        XCTAssertFalse(try shares("https://files.example.com/movie/12345.mkv"))
        XCTAssertFalse(try shares("https://files.example.com/d/ABC/Film.mkv"))

        set(.sublingSoundMatch, true)
        func keeps(_ text: String) throws -> Bool {
            let session = PlayerSession(request: PlaybackRequest(url: try XCTUnwrap(URL(string: text)), title: "Film")), engine = StandInEngine()
            session.engine = engine
            engine.state.duration = 1000
            engine.state.subtitleID = 1
            return session.soundPlayer().keepInStep()
        }
        XCTAssertTrue(try keeps("http://127.0.0.1/film.mkv"))
        XCTAssertFalse(try keeps("http://127.0.0.1/movie/someone/secret/12345.mkv"))
    }

    // MARK: Recording a channel that fails

    func testTheRestOfAShowIsRecordedWithoutThePlayer() throws {
        let recorder = LiveRecorder.shared, scheduler = LiveRecordingScheduler.shared
        try XCTSkipIf(recorder.isRecording || !scheduler.jobs.isEmpty, "something is being recorded")
        XCTAssertNil(recorder.storageProblem(toStart: true))
        let channel = IPTVChannel(id: "made-up::one::0", tvgID: nil, name: "Made-up channel", logo: nil, group: nil, url: "http://127.0.0.1:9/one")
        putBack.append {
            recorder.stop()
            scheduler.jobs.filter { $0.plan.show.channel.id == channel.id }.forEach { $0.stop() }
        }
        // What was played is remembered per profile.
        let profile = AppSettings.shared.activeProfileID, other = AppSettings.shared.addProfile(name: "Second").id
        putBack.append { AppSettings.shared.switchProfile(to: profile); AppSettings.shared.deleteProfile(id: other) }
        AppSettings.shared.switchProfile(to: other)
        func failing(until: Date?) throws -> PlayerSession {
            let request = try XCTUnwrap(LivePlaybackCoordinator.request(for: channel, in: .list(id: "made-up", channels: [channel])))
            let session = PlayerSession(request: request)
            session.engine = StandInEngine()
            session.onClose = {}
            session.phase = .playing
            XCTAssertNil(recorder.start(session, until: until))
            recorder.tick()
            XCTAssertTrue(recorder.isRecording(session))
            session.phase = .failed(PlayerFailure(title: "Offline", detail: nil, canTryAnotherStream: false))
            recorder.tick()
            XCTAssertFalse(recorder.isRecording)
            return session
        }
        // Without an end the viewer stops it, so there is no rest to record.
        _ = try failing(until: nil)
        XCTAssertTrue(scheduler.jobs.isEmpty)

        let end = Date(timeIntervalSinceNow: 600)
        _ = try failing(until: end)
        let job = try XCTUnwrap(scheduler.jobs.first)
        XCTAssertEqual(job.plan.show.channel.id, channel.id)
        XCTAssertEqual(job.plan.finish.timeIntervalSince(end), 0, accuracy: 1)
        job.stop()
        XCTAssertTrue(scheduler.jobs.isEmpty)
    }

    func testTheEndOnAnotherScreenGoesOnHere() {
        let place = PlayerHooks.savePlace, progress = PlayerHooks.reportProgress
        putBack.append { PlayerHooks.savePlace = place; PlayerHooks.reportProgress = progress }
        var told: [Double] = [], saved = 0
        PlayerHooks.savePlace = { _, _, _ in saved += 1 }
        PlayerHooks.reportProgress = { _, position, _, _ in told.append(position) }
        let (session, engine, _) = session(at: 100)
        let places = session.castPlaces()
        engine.state.paused = true
        places.reached(400)
        places.ended(450)
        XCTAssertEqual(engine.seeks, [450])
        engine.state.position = 450
        told = []
        session.report()
        XCTAssertEqual(told, [450])

        // Someone else is watching here by then.
        let profile = AppSettings.shared.activeProfileID, other = AppSettings.shared.addProfile(name: "Second").id
        putBack.append { AppSettings.shared.switchProfile(to: profile); AppSettings.shared.deleteProfile(id: other) }
        AppSettings.shared.switchProfile(to: other)
        saved = 0
        places.reached(500)
        XCTAssertEqual(saved, 0)
    }
}
