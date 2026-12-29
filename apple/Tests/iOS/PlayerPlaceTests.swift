import AVFoundation
import AVKit
@testable import Harbor
import XCTest

/// What the player keeps and tells about a video, without the video engine: a file is only what its events say.
@MainActor
final class PlayerPlaceTests: XCTestCase {
    private final class Reporter: PlaybackReporting {
        var places: [Double] = [], ends: [Bool] = []
        func playbackProgress(media: MediaRef, position: Double, duration: Double) { places.append(position) }
        func playbackEnded(media: MediaRef, position: Double, duration: Double, finished: Bool) { ends.append(finished) }
    }
    private let reporter = Reporter()
    private weak var usual: PlaybackReporting?
    private var asked = 0

    override func setUp() async throws { usual = PlayerPresenter.shared.reporter; PlayerPresenter.shared.reporter = reporter }
    override func tearDown() async throws { PlayerPresenter.shared.reporter = usual }

    private func episode(_ n: Int, expected: Double? = 2700, resumeAt: Double? = nil, sources: [PlaybackSource] = [], next: (() async -> PlaybackRequest?)? = nil) -> PlaybackRequest {
        var r = PlaybackRequest(url: URL(string: "https://media.invalid/\(n).mkv")!, title: "Test show")
        r.media = MediaRef(metaId: "place-show", type: "series", videoId: "place-show:1:\(n)", name: "Test show", season: 1, episode: n)
        r.expectedLength = expected
        r.resumeAt = resumeAt
        r.sources = sources
        r.nextEpisode = next
        return r
    }
    /// A player with nothing open yet, and one that shows the first picture of a file this long.
    private func open(_ request: PlaybackRequest, length: Double, tracks: [[String: Any]] = []) -> PlayerViewModel {
        let vm = PlayerViewModel(request: request)
        vm.started = true
        vm.beginLoad(url: request.url, headers: [:], start: request.resumeAt)
        show(vm, length: length, tracks: tracks)
        return vm
    }
    private func show(_ vm: PlayerViewModel, length: Double, tracks: [[String: Any]] = []) {
        vm.segmentsKey = "\(vm.media?.videoId ?? "")@\(Int(length))"     // asks no site for intros
        vm.handle(.startFile)
        vm.handle(.property(name: "duration", value: .double(length)))
        if !tracks.isEmpty { vm.handle(.property(name: "track-list", value: .node(tracks))) }
        vm.handle(.playbackRestart)
    }
    private func play(_ vm: PlayerViewModel, at seconds: Double) {
        vm.isSeeking = false
        vm.handle(.property(name: "time-pos", value: .double(seconds)))
    }

    /// "Mark as watched at" also decides when the player is closed (BUG 617).
    func testClosedBeforeTheLimitIsNotFinished() {
        let percent = AppSettings.shared.finishedPercent
        defer { AppSettings.shared.finishedPercent = percent }
        for (limit, place, isDone) in [(95, 0.93, false), (98, 0.97, false), (95, 0.96, true), (92, 0.93, true), (80, 0.85, true), (80, 0.75, false)] {
            AppSettings.shared.finishedPercent = limit
            reporter.ends = []
            let vm = open(episode(1), length: 2700)
            play(vm, at: 2700 * place)
            vm.close()
            XCTAssertEqual(reporter.ends, [isDone], "closed at \(place) with \(limit) %")
        }
    }
    func testAFilmOfAPlaylistKeepsItsPlaceUpToTheLimit() {
        let percent = AppSettings.shared.finishedPercent, store = LiveVodStore.shared
        defer { AppSettings.shared.finishedPercent = percent }
        let film = MediaRef(metaId: "vod:test:bug617", type: "movie", videoId: "vod:test:bug617", name: "Film")
        defer { store.note(film, position: 0, duration: 1000, stopped: true) }
        AppSettings.shared.finishedPercent = 98
        store.note(film, position: 950, duration: 1000, stopped: true)
        XCTAssertEqual(store.positions[film.videoId], 950)
        AppSettings.shared.finishedPercent = 92
        store.note(film, position: 950, duration: 1000, stopped: true)
        XCTAssertNil(store.positions[film.videoId])
    }

    // MARK: AirPlay video

    /// Without a sound: the file is silence, and muted.
    func testTheSystemPlayerTellsItsPlace() async throws {
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 8000, channels: 1))
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("place-\(UUID().uuidString).caf")
        defer { try? FileManager.default.removeItem(at: url) }
        do {
            let silence = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8000 * 60))
            silence.frameLength = silence.frameCapacity
            try AVAudioFile(forWriting: url, settings: format.settings).write(from: silence)
        }
        let player = AVPlayer(url: url)
        player.isMuted = true
        let vm = open(episode(1), length: 2700)
        var told: [Double] = []
        var place: SystemPlayerPlace? = SystemPlayerPlace(player, every: 0.5) { told.append($0); vm.castReached($0, of: vm.media?.videoId) }
        await player.seek(to: CMTime(seconds: 30, preferredTimescale: 600))
        player.play()
        for _ in 0..<100 where told.count < 4 { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertGreaterThanOrEqual(told.count, 4)
        XCTAssertGreaterThan(told.min() ?? 0, 29, "it stands at 0 until it has jumped to the film's place")
        XCTAssertEqual(reporter.places, told)
        withExtendedLifetime(place) {}
        place = nil
        let count = told.count
        try await Task.sleep(for: .seconds(1))
        player.pause()
        XCTAssertEqual(told.count, count, "let go of")
        vm.castEnded(at: 45)
        XCTAssertEqual(reporter.places.last, 45, "back in Pier's own player its own place counts")
        vm.close()
    }

    // MARK: A full phone

    func testAFullPhoneIsToldOnceForEachTitle() {
        let vm = open(episode(1), length: 2700), text = "Storage is full, so your place isn't being saved."
        func report(_ seconds: Double) { vm.lastProgressReport = .distantPast; vm.toast = nil; play(vm, at: seconds) }
        report(100)
        XCTAssertNil(vm.toast)
        UnsavedPlace.note("another-show", kept: false)
        report(110)
        XCTAssertNil(vm.toast, "that is about another title")
        UnsavedPlace.note("place-show", kept: false)
        vm.inBackground = true
        report(120)
        XCTAssertNil(vm.toast, "nobody would see it")
        vm.inBackground = false
        report(130)
        XCTAssertEqual(vm.toast, text)
        XCTAssertFalse(vm.isPaused, "it plays on")
        UnsavedPlace.note("place-show", kept: false)
        report(140)
        XCTAssertNil(vm.toast, "once")
        vm.close()
    }

    // MARK: A notice in place of the film

    func testANoticeKeepsThePlaceAndTicksNothing() async throws {
        let vm = open(episode(1, resumeAt: 1900, next: { self.asked += 1; return nil }), length: 30)
        play(vm, at: 12)
        play(vm, at: 29.5)
        vm.handle(.property(name: "eof-reached", value: .flag(true)))
        try await Task.sleep(for: .milliseconds(200))
        vm.close()
        XCTAssertEqual(reporter.places, [], "a clip of 30 seconds has no place in a film")
        XCTAssertEqual(reporter.ends, [], "nor was the film finished")
        XCTAssertEqual(asked, 0, "the next episode would only bring the same clip")
    }
    func testAnotherSourceGoesOnAtTheFilmsPlace() async throws {
        var opened: Double?
        let other = PlaybackSource(id: "b", title: "B", detail: "") { _ in (URL(string: "https://media.invalid/b.mkv")!, [:]) }
        let vm = open(episode(1, resumeAt: 1900, sources: [other]), length: 30)
        play(vm, at: 12)
        vm.switchSource(other)
        for _ in 0..<50 where vm.currentURL.lastPathComponent != "b.mkv" { try await Task.sleep(for: .milliseconds(20)) }
        opened = vm.requestedStart
        XCTAssertEqual(opened, 1900)
        vm.close()
    }
    func testAShortVideoOfItsOwnIsStillKept() {
        for expected in [nil, 95.0] as [Double?] {
            let vm = open(episode(1, expected: expected), length: 90)
            play(vm, at: 89)
            vm.handle(.property(name: "eof-reached", value: .flag(true)))
            vm.close()
        }
        XCTAssertEqual(reporter.ends, [true, true])
        XCTAssertFalse(EarlyEnd.isNotice(duration: 2600, expected: 9000), "a shorter cut is still a film")
        XCTAssertFalse(EarlyEnd.isNotice(duration: 0, expected: 9000), "not known yet")
    }

    // MARK: The next episode, while it is looked up

    /// At the end of episode 1, with the next one looked up until `answer` is called.
    private func lookingUp() async throws -> (vm: PlayerViewModel, answer: () async throws -> Void) {
        var go: CheckedContinuation<Void, Never>?
        let second = episode(2)
        let vm = open(episode(1, next: { await withCheckedContinuation { go = $0 }; return second }), length: 2700)
        play(vm, at: 2690)
        vm.playNext()
        for _ in 0..<50 where go == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(vm.isLoadingNext)
        return (vm, { go?.resume(); go = nil; try await Task.sleep(for: .milliseconds(200)) })
    }
    func testStayingOnThisEpisodeStopsTheLookup() async throws {
        let (vm, answer) = try await lookingUp()
        vm.dismissUpNext()
        XCTAssertFalse(vm.isLoadingNext)
        try await answer()
        XCTAssertEqual(vm.media?.episode, 1)
    }
    func testGoingBackFromTheEndStopsTheLookup() async throws {
        let (vm, answer) = try await lookingUp()
        vm.seek(to: 1200)
        try await answer()
        XCTAssertEqual(vm.media?.episode, 1)
    }
    func testTheSleepTimerStopsTheLookup() async throws {
        let (vm, answer) = try await lookingUp()
        vm.setSleepTimer(.minutes(0))
        try await Task.sleep(for: .milliseconds(200))
        try await answer()
        XCTAssertEqual(vm.media?.episode, 1)
        XCTAssertTrue(vm.isPaused)
    }
    func testAnUntouchedLookupStillGoesOn() async throws {
        let (vm, answer) = try await lookingUp()
        try await answer()
        XCTAssertEqual(vm.media?.episode, 2)
        XCTAssertFalse(vm.isLoadingNext)
        vm.close()
    }
    func testNextPressedInTheMiddleSurvivesASeek() async throws {
        var go: CheckedContinuation<Void, Never>?
        let second = episode(2)
        let vm = open(episode(1, next: { await withCheckedContinuation { go = $0 }; return second }), length: 2700)
        play(vm, at: 600)
        vm.playNext()
        for _ in 0..<50 where go == nil { try await Task.sleep(for: .milliseconds(20)) }
        vm.seek(to: 590)
        go?.resume()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(vm.media?.episode, 2)
        vm.close()
    }

    // MARK: Picked by hand

    private func track(_ id: Int64, _ type: String, _ lang: String?, title: String? = nil, file: String? = nil) -> [String: Any] {
        var t: [String: Any] = ["id": id, "type": type]
        t["lang"] = lang
        t["title"] = title
        if let file { t["external"] = true; t["external-filename"] = file }
        return t
    }
    /// The same video opened again: the engine has put everything back to its start.
    private func reopen(_ vm: PlayerViewModel, tracks: [[String: Any]]) {
        vm.beginLoad(url: vm.currentURL, headers: [:], start: 700)
        vm.handle(.property(name: "sub-delay", value: .double(0)))
        vm.handle(.property(name: "audio-delay", value: .double(0)))
        show(vm, length: 2700, tracks: tracks)
    }
    func testDelaysComeBackWithTheSameFileOnly() {
        let vm = open(episode(1), length: 2700)
        vm.nudgeSubtitleDelay(1.5)
        vm.nudgeAudioDelay(-0.2)
        reopen(vm, tracks: [])
        XCTAssertEqual(vm.subtitleDelay, 1.5)
        XCTAssertEqual(vm.audioDelay, -0.2)
        vm.currentSourceID = "another"
        reopen(vm, tracks: [])
        XCTAssertEqual(vm.subtitleDelay, 0, "another file has its own timing")
        vm.replace(with: episode(2))
        show(vm, length: 2700)
        XCTAssertEqual(vm.subtitleDelay, 0)
        vm.close()
    }
    func testASubtitleFilePickedByHandComesBack() {
        var request = episode(1)
        request.externalSubtitles = [SubtitleTrack(id: "a", url: "https://media.invalid/a.srt", lang: "eng")]
        let vm = open(request, length: 2700)
        vm.selectExternalSubtitle(request.externalSubtitles[0])
        vm.handle(.property(name: "track-list", value: .node([track(1, "sub", "eng", file: "https://media.invalid/a.srt").merging(["selected": true]) { $1 }])))
        XCTAssertNil(vm.loadingExternalSubtitleID)
        reopen(vm, tracks: [track(1, "audio", "eng")])
        XCTAssertEqual(vm.loadingExternalSubtitleID, "a", "it is loaded again")
        vm.close()
    }
    func testTheSameTrackIsFoundInAnotherFile() throws {
        func read(_ node: [String: Any]) throws -> PlayerTrack { try XCTUnwrap(PlayerTrack(node: node)) }
        let picked = try read(track(2, "audio", "jpn", title: "Stereo"))
        let list = try [read(track(1, "audio", "jpn", title: "Comments")), read(track(2, "audio", "eng", title: "Stereo")), read(track(3, "audio", "jpn", title: "Stereo"))]
        XCTAssertEqual(picked.twin(in: list)?.id, 3)
        XCTAssertEqual(picked.twin(in: Array(list.prefix(2)))?.id, 1, "at least the language")
        XCTAssertNil(try picked.twin(in: [read(track(1, "audio", "eng"))]))
        XCTAssertNil(try read(track(2, "audio", nil)).twin(in: [read(track(1, "audio", nil))]), "nothing says it is the same")
    }

    // MARK: Per episode

    func testALaterEpisodeGetsItsOwnTries() {
        let was = AppSettings.shared.autoNextOnStall
        AppSettings.shared.autoNextOnStall = true
        defer { AppSettings.shared.autoNextOnStall = was }
        let sources = ["a", "b"].map { id in PlaybackSource(id: id, title: id, detail: "", isCurrent: id == "a") { _ in throw CancellationError() } }
        let vm = open(episode(1), length: 2700)
        vm.triedSourceIDs = ["1", "2", "3", "4"]
        vm.replace(with: episode(2, sources: sources))
        XCTAssertTrue(vm.advanceToNextSource(reason: ""), "episode 2 has a source nobody tried")
        vm.close()
    }

    func testTheSecondSubtitleShowsInEveryEpisode() {
        let was = AppSettings.shared.secondSubtitleLanguage
        AppSettings.shared.secondSubtitleLanguage = "en"
        defer { AppSettings.shared.secondSubtitleLanguage = was }
        let vm = open(episode(1), length: 2700, tracks: [track(1, "sub", "eng")])
        XCTAssertEqual(vm.secondarySubtitleID, 1)
        vm.replace(with: episode(2))
        vm.handle(.property(name: "track-list", value: .node([track(1, "sub", "eng")])))
        XCTAssertNil(vm.secondarySubtitleID, "that is still the list of the last file")
        show(vm, length: 2700, tracks: [track(1, "sub", "ger"), track(2, "sub", "eng")])
        XCTAssertEqual(vm.secondarySubtitleID, 2)
        vm.selectSecondarySubtitle(nil)
        reopen(vm, tracks: [track(1, "sub", "ger"), track(2, "sub", "eng")])
        XCTAssertNil(vm.secondarySubtitleID, "turned off by hand for this one")
        vm.close()
    }
    func testALoopEndsWithItsEpisode() {
        let vm = open(episode(1), length: 2700)
        vm.abLoopA = 100
        vm.abLoopB = 130
        vm.replace(with: episode(2))
        XCTAssertNil(vm.abLoopA)
        XCTAssertNil(vm.abLoopB)
        vm.close()
    }

    // MARK: Multiview

    func testMultiviewGoesQuietWhenTheHeadphonesGo() async throws {
        let store = MultiviewStore.shared, remembers = store.rememberChannels
        store.rememberChannels = false
        store.activate()
        defer { store.deactivate(); store.rememberChannels = remembers; if store.allMuted { store.toggleMute() } }
        func change(_ reason: AVAudioSession.RouteChangeReason) async throws {
            NotificationCenter.default.post(name: AVAudioSession.routeChangeNotification, object: AVAudioSession.sharedInstance(),
                                            userInfo: [AVAudioSessionRouteChangeReasonKey: reason.rawValue])
            try await Task.sleep(for: .milliseconds(100))
        }
        try await change(.newDeviceAvailable)
        XCTAssertFalse(store.allMuted)
        try await change(.oldDeviceUnavailable)
        XCTAssertTrue(store.allMuted)
        try await change(.oldDeviceUnavailable)
        XCTAssertTrue(store.allMuted, "a second one doesn't bring the sound back")
    }

    /// One Subling at a time, and always over the channel that has the sound.
    func testSublingGoesWithTheSoundInMultiview() async throws {
        let store = MultiviewStore.shared, remembers = store.rememberChannels
        store.rememberChannels = false
        store.removeAll()
        defer { store.setSubling(false); store.removeAll(); store.deactivate(); store.rememberChannels = remembers }
        for n in 1...2 { XCTAssertTrue(store.add(LiveChannel(id: "test::\(n)", playlistID: "test", name: "Harbor \(n)", url: "https://media.invalid/\(n).m3u8"))) }
        store.setSubling(true)
        XCTAssertTrue(store.tiles.allSatisfy { $0.subling == nil }, "nothing plays yet")
        store.activate()
        let one = try XCTUnwrap(store.focused), two = try XCTUnwrap(store.tiles.first { $0.id != one.id })
        XCTAssertNotNil(one.subling); XCTAssertNil(two.subling)
        store.focus(two)
        XCTAssertNil(one.subling); XCTAssertNotNil(two.subling)
        store.remove(two)
        XCTAssertNil(two.subling); XCTAssertNotNil(store.focused?.subling, "it goes on with the channel that is left")
        // The last one closed and another opened: the button is still on, so Subling is there again.
        store.removeAll()
        XCTAssertTrue(store.add(LiveChannel(id: "test::3", playlistID: "test", name: "Harbor 3", url: "https://media.invalid/3.m3u8")))
        XCTAssertNotNil(store.focused?.subling)
        store.setSubling(false)
        XCTAssertNil(store.focused?.subling)
        // A channel that isn't playing can't be paused, and going live asks for it again.
        one.setPaused(true)
        XCTAssertFalse(one.isPaused)
        one.goLive()
        XCTAssertFalse(one.isBehind)
    }

    func testANoticeEndsAsASourceThatFailed() async throws {
        let was = AppSettings.shared.autoNextOnStall
        defer { AppSettings.shared.autoNextOnStall = was }
        let other = PlaybackSource(id: "b", title: "B", detail: "") { _ in (URL(string: "https://media.invalid/b.mkv")!, [:]) }
        for tries in [false, true] {
            AppSettings.shared.autoNextOnStall = tries
            let vm = open(episode(1, resumeAt: 1900, sources: [other]), length: 30)
            play(vm, at: 29.5)
            vm.handle(.property(name: "eof-reached", value: .flag(true)))
            try await Task.sleep(for: .milliseconds(200))
            if tries {
                XCTAssertEqual(vm.currentURL.lastPathComponent, "b.mkv")
                XCTAssertEqual(vm.requestedStart, 1900)
            } else {
                XCTAssertTrue(vm.hasFailed)
                XCTAssertEqual(vm.position, 1900)
            }
            vm.close()
        }
        XCTAssertEqual(reporter.places, [])
        XCTAssertEqual(reporter.ends, [])
    }

    func testAShowOfHalfAMinuteIsNotHalfAnHour() {
        func told(_ runtime: String) -> Double? {
            var show = MetaItem(id: "kitsu:1", type: "series", name: "Shorts")
            show.runtime = runtime
            return DownloadChoice.toldMinutes(show)
        }
        XCTAssertNil(told("30 sec per ep"))
        XCTAssertEqual(told("23 min per ep"), 23)
        XCTAssertEqual(told("23 min 30 sec"), 23)
        XCTAssertEqual(told("1h 5min"), 65)
        XCTAssertEqual(told("45"), 45)
    }

    // MARK: Opened again after a sleep

    func testAfterASleepTheFilmGoesOnWhereItWas() {
        let film = open(episode(1), length: 2700)
        play(film, at: 900)
        XCTAssertEqual(film.placeAfterWaking, 900)
        film.backgroundPosition = 900
        play(film, at: 2700)
        XCTAssertEqual(film.placeAfterWaking, 900, "the end was only reached asleep")

        let notice = open(episode(2, resumeAt: 1500), length: 30)
        XCTAssertTrue(notice.isNotice)
        play(notice, at: 12)
        notice.backgroundPosition = 12
        XCTAssertEqual(notice.placeAfterWaking, 1500, "seconds into a notice are not a place in the film")
    }

    // MARK: AirPlay of a video with a sign-in

    func testASecondTapWhileTheSiteIsAskedDoesNothing() async throws {
        var asked: [URL] = []
        var answer: CheckedContinuation<TVAddress.Given?, Never>?
        let vm = PlayerViewModel(request: episode(1))
        func film(_ n: Int) {
            vm.beginLoad(url: URL(string: "https://media.invalid/\(n).mp4")!, headers: ["Authorization": "Bearer made-up"], start: nil)
        }
        func tap() async throws {
            vm.openInSystemPlayer { url, _ in
                asked.append(url)
                return await withCheckedContinuation { answer = $0 }
            }
            try await Task.sleep(for: .milliseconds(100))
        }
        film(1)
        try await tap()
        try XCTSkipIf(asked.isEmpty, "no window to show a player over")
        XCTAssertNotNil(vm.toast, "it says that it is working")
        try await tap()
        XCTAssertEqual(asked.count, 1)

        // Another source meanwhile: the answer for the first one opens nothing, and the new one can be asked about.
        let first = answer
        film(2)
        try await tap()
        XCTAssertEqual(asked.map(\.lastPathComponent), ["1.mp4", "2.mp4"])
        first?.resume(returning: nil)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(vm.handingOver?.url.lastPathComponent, "2.mp4")
        XCTAssertNotNil(vm.toast)

        film(3)
        answer?.resume(returning: nil)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertNil(vm.handingOver)
        XCTAssertNil(vm.toast)
        XCTAssertFalse(PlayerViewModel.topViewController() is AVPlayerViewController, "nothing opened for a video that is gone")
    }

    // MARK: The system player over the real screen (BUG 512)

    /// A minute of black without a sound, one picture a second.
    private func blackFilm() async throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("black-\(UUID().uuidString).mp4")
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 160, AVVideoHeightKey: 90])
        let pictures = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        writer.add(input)
        XCTAssertTrue(writer.startWriting())
        writer.startSession(atSourceTime: .zero)
        var black: CVPixelBuffer?
        CVPixelBufferCreate(nil, 160, 90, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &black)
        let picture = try XCTUnwrap(black)
        for second in 0...60 {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            XCTAssertTrue(pictures.append(picture, withPresentationTime: CMTime(value: CMTimeValue(second), timescale: 1)))
        }
        input.markAsFinished()
        await writer.finishWriting()
        XCTAssertEqual(writer.status, .completed)
        return url
    }

    private func wait(_ seconds: Double = 25, until done: () -> Bool) async -> Bool {
        for _ in 0 ..< Int(seconds * 20) { if done() { return true }; try? await Task.sleep(for: .milliseconds(50)) }
        return done()
    }

    func testTheFilmGoesOnWhereTheTVLeftIt() async throws {
        let onboarded = AppSettings.shared.hasOnboarded
        AppSettings.shared.hasOnboarded = true
        defer { AppSettings.shared.hasOnboarded = onboarded; PlayerPresenter.shared.dismiss() }
        let url = try await blackFilm()
        defer { try? FileManager.default.removeItem(at: url) }
        try await Task.sleep(for: .seconds(1))
        var film = PlaybackRequest(url: url, title: "Test film")
        film.media = MediaRef(metaId: "place-film", type: "movie", videoId: "place-film", name: "Test film")
        PlayerPresenter.shared.play(film)
        let isUp = await wait { PlayerViewModel.current?.isReady == true }
        XCTAssertTrue(isUp)
        let vm = try XCTUnwrap(PlayerViewModel.current)

        vm.openInSystemPlayer()
        let isOver = await wait(8) { (PlayerViewModel.topViewController() as? AVPlayerViewController)?.isBeingPresented == false }
        XCTAssertTrue(isOver)
        let system = try XCTUnwrap(PlayerViewModel.topViewController() as? AVPlayerViewController), player = try XCTUnwrap(system.player)
        player.isMuted = true
        XCTAssertFalse(vm.closed, "Pier's player has to hear how far the TV gets")
        await player.seek(to: CMTime(seconds: 42, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)

        // Headphones, the lock screen or a remote: one sound only.
        let place = vm.position
        vm.play(); vm.togglePlay(); vm.seek(by: 10); vm.stepSeek(forward: true)
        XCTAssertTrue(vm.isPaused)
        XCTAssertEqual(vm.position, place)

        await withCheckedContinuation { done in system.dismiss(animated: true) { done.resume() } }
        let isBack = await wait(8) { (PlayerViewModel.current?.position ?? 0) > 35 }
        XCTAssertTrue(isBack, "it stands at \(PlayerViewModel.current?.position ?? -1)")
        XCTAssertTrue(PlayerViewModel.current === vm)
        XCTAssertTrue(vm.isPaused)
        vm.play()
        XCTAssertFalse(vm.isPaused, "it listens again")
    }

    /// A child's film on the TV ends with their time.
    func testTheSystemPlayerCanBeStoppedFromOutside() {
        let controller = AVPlayerViewController(), player = AVPlayer()
        controller.player = player
        var ends = 0
        SystemPlayerReturn.follow(controller, door: nil) { _ in ends += 1 }
        SystemPlayerReturn.stop()
        XCTAssertEqual(ends, 1, "it has to know its player to stop it")
        XCTAssertNil(controller.delegate)
        SystemPlayerReturn.stop()
        XCTAssertEqual(ends, 1)
    }
}
