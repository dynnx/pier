import QuartzCore
import XCTest
@testable import Harbor

/// Another profile opens while a film plays (BUG 987): who gets its place, its tick and what the accounts hear. Everything goes
/// through the app's own hooks into the real library and outbox; only the picture and Trakt's answer are stand-ins.
@MainActor
final class WhoseFilmTests: XCTestCase {
    private final class Engine: PlayerEngine {
        let state = PlayerEngineState()
        let videoLayer = CALayer()
        var onEvent: ((PlayerEngineEvent) -> Void)?
        func start(_ config: PlayerEngineConfig) {}
        func load(_ options: PlayerLoadOptions) {}
        func applySteadyBuffer() {}
        func setPaused(_ paused: Bool) { state.paused = paused }
        func seek(to seconds: Double, exact: Bool) {}
        func seek(by seconds: Double, exact: Bool) {}
        func setSpeed(_ speed: Double) {}
        func setVolume(_ volume: Double) {}
        func setMuted(_ muted: Bool) {}
        func selectAudio(_ id: Int?) {}
        func selectSubtitle(_ id: Int?) {}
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

    private var settings: AppSettings { .shared }
    private let trakt = TraktService.shared, sender = TrackerSender.shared
    private let find = WatchedEverywhere.find, send = TraktService.shared.sendAnime
    private let account = TrackerSender.shared.account, tell = TrackerSender.shared.tell, takeBack = TrackerSender.shared.takeBack
    private let held = PlayerPiP.shared.session, detached = PlayerPiP.shared.detached, past = AppGates.isPastGates
    private var before = "", mine: [String] = [], told: [String] = [], number = 99_987_000

    override func setUp() async throws {
        before = settings.activeProfileID
        sender.account = { _, _ in .init(name: AppSettings.shared.activeProfileID) }
        sender.tell = { _ in .later }
        WatchedEverywhere.find = { _, _ in AnimeEpisodeInfo(number: 5, imdbID: "tt99990987", imdbSeason: 1, imdbEpisode: 5) }
        trakt.sendAnime = { action, _ in
            self.told.append("\(action.name) for \(self.settings.activeProfile.name)")
            return .recorded
        }
    }
    override func tearDown() async throws {
        PlayerPresenter.shared.dismiss()
        await trakt.animeActions?.value
        (WatchedEverywhere.find, trakt.sendAnime) = (find, send)
        (sender.account, sender.tell, sender.takeBack) = (account, tell, takeBack)
        (PlayerPiP.shared.session, PlayerPiP.shared.detached) = (held, detached)
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        AppGates.isPastGates = past
    }

    private func add(_ name: String, kid: Bool = false, _ pin: String = "") -> String {
        var one = settings.addProfile(name: name, isKid: kid)
        one.pin = pin; settings.updateProfile(one); mine.append(one.id)
        settings.set(.traktSession, TraktSession(accessToken: "\(name)-access", refreshToken: "\(name)-refresh", createdAt: Date().timeIntervalSince1970,
                                                 expiresIn: 90 * 86400, username: name), of: one.id)
        return one.id
    }
    private func box(_ id: String) -> [String] { settings.value(.trackerOutbox, of: id).items.map(\.title.id) }
    private func rest(_ milliseconds: Int = 250) async throws { try await Task.sleep(for: .milliseconds(milliseconds)) }

    /// An episode of 6000 s that plays at 640 s for whoever is open now.
    private func play() -> (PlayerSession, Engine, MediaItem, Episode) {
        number += 1
        let item = MediaItem(id: "kitsu:\(number)", type: .anime, title: "Show", imdbID: "tt99990987")
        let episode = Episode(id: "kitsu:\(number):5", title: "", season: 1, number: 5)
        var request = PlaybackRequest(url: URL(string: "http://127.0.0.1:9/\(number)")!, title: "Show")
        request.item = item
        request.episode = episode
        let session = PlayerSession(request: request), engine = Engine()
        engine.state.position = 640
        engine.state.duration = 6000
        session.engine = engine
        session.everPlayed = true
        session.announcedStart = true
        session.phase = .playing
        PlayerPresenter.shared.play(request)
        return (session, engine, item, episode)
    }

    private enum Way: String, CaseIterable {
        case picker = "chosen on Who's watching? with the film in the corner"
        case deleted = "its profile deleted by the sync"
        case locked = "its PIN arrived from another device, then another one chosen"
        case awoke = "asked for the PIN after waking up, then another one chosen"
        case bare = "the profile changes and nothing closes the film"
    }

    /// Every way another profile can open, to a child and to another grown-up: the film plays on to its end all the same.
    func testNothingOfAFilmReachesTheNextPerson() async throws {
        for way in Way.allCases {
            for toChild in [true, false] {
                let line = "\(way.rawValue), to \(toChild ? "a child" : "a grown-up")"
                let next = add("Next", kid: toChild), first = add("First", way == .awoke ? "1357" : "")
                settings.switchProfile(to: first)
                AppGates.isPastGates = true
                try await rest()
                told = []
                let (session, engine, item, episode) = play()
                session.report()
                try await rest()
                XCTAssertEqual(LibraryStore.shared.progress(for: item, episodeID: episode.id)?.position ?? 0, 640, accuracy: 1, line)
                XCTAssertEqual(told, ["start for First"], line)

                switch way {
                case .picker:
                    (PlayerPiP.shared.session, PlayerPiP.shared.detached) = (session, true)
                    engine.state.position = 700
                    await AppGates.open(profile: next)
                    XCTAssertTrue(session.stopped, line)
                case .deleted:
                    TVCloudHome.shared.remove(first)
                    try await rest()
                    XCTAssertNotEqual(settings.activeProfileID, first, line)
                    if settings.activeProfileID != next { settings.switchProfile(to: next) }
                case .locked:
                    settings.lockArrived(first, wasHere: true)
                    try await rest()
                    XCTAssertNil(PlayerPresenter.shared.current, line)
                    await AppGates.open(profile: next)
                case .awoke:
                    settings[.lockOnReturn] = true
                    AppLock.shared.appWentAway()
                    try XCTSkipUnless(AppLock.shared.isLocked, "no window here")
                    try await rest()
                    XCTAssertNil(PlayerPresenter.shared.current, line)
                    AppLock.shared.giveWay()
                    await AppGates.open(profile: next)
                case .bare:
                    settings.switchProfile(to: next)
                }
                XCTAssertEqual(settings.activeProfileID, next, line)
                print("987| \(line): film \(PlayerPresenter.shared.current == nil ? "closed" : "still open"), session \(session.stopped ? "ended" : "goes on")")
                if way != .bare { XCTAssertNil(PlayerPresenter.shared.current, line) }

                let heard = told.filter { $0.contains("Next") }
                engine.state.position = 3000
                session.report()
                engine.state.position = 5950
                session.report()
                session.stop()
                try await rest(400)
                XCTAssertNil(LibraryStore.shared.progress(for: item, episodeID: episode.id), line)
                XCTAssertFalse(LibraryStore.shared.isWatched(item: item, episode: episode), line)
                XCTAssertEqual(box(next), [], line)
                XCTAssertEqual(heard + told.filter { $0.contains("Next") }, [], line)

                guard way != .deleted else { continue }
                settings.openArrived(first)
                settings.switchProfile(to: first)
                try await rest()
                let place = LibraryStore.shared.progress(for: item, episodeID: episode.id)?.position ?? 0
                print("987| \(line): the first person's place is \(Int(place)), told \(told)")
                XCTAssertEqual(place, way == .picker ? 700 : 640, accuracy: 1, line)
                XCTAssertFalse(LibraryStore.shared.isWatched(item: item, episode: episode), line)
            }
        }
    }

    /// The film is finished, and in the very next moment its profile is gone. What the accounts are told was already on its way.
    func testFinishedJustBeforeTheProfileChanges() async throws {
        for toChild in [true, false] {
            let next = add("Next", kid: toChild), first = add("First")
            settings.switchProfile(to: first)
            AppGates.isPastGates = true
            try await rest()
            told = []
            let (session, engine, item, episode) = play()
            session.report()
            try await rest()
            engine.state.position = 5950
            session.report()
            Task { @MainActor in self.settings.switchProfile(to: next) }
            try await rest(500)
            session.stop()
            XCTAssertEqual(settings.activeProfileID, next)
            print("987| finished just before, to \(toChild ? "a child" : "a grown-up"): told \(told), next one's waiting list \(box(next)), first one's \(box(first))")
            XCTAssertEqual(told.filter { $0.contains("Next") }, [])
            XCTAssertEqual(box(next), [])
            XCTAssertFalse(LibraryStore.shared.isWatched(item: item, episode: episode))
            settings.switchProfile(to: first)
            try await rest()
            XCTAssertTrue(LibraryStore.shared.isWatched(item: item, episode: episode))
            XCTAssertTrue(told.contains("stop for First") || box(first) == [item.id], "it still reaches the first person's account")
            told = []
            let after = play()
            after.0.report()
            try await rest(500)
            XCTAssertEqual(told, ["start for First"], "Trakt hears of the next episode too")
            after.0.stop()
        }
    }

    /// A finished film waits for an earlier change about the same title. Its turn comes when somebody else is watching.
    func testAFinishedOneWhoseTurnComesTooLate() async throws {
        let next = add("Next"), first = add("First")
        settings.switchProfile(to: first)
        let item = MediaItem(id: "tt99990988", type: .movie, title: "Film")
        var asked: [String] = []
        let earlier = sender.remove(item, nil, from: .trakt) { try? await Task.sleep(for: .milliseconds(300)) }
        let sent = sender.finished(item, nil, for: .trakt) { @MainActor in asked.append(self.settings.activeProfile.name); return .done }
        sender.remove(item, nil, from: .trakt) { asked.append("taken off for " + self.settings.activeProfile.name) }
        settings.switchProfile(to: next)
        await earlier.value
        await sent?.value
        try await rest()
        XCTAssertEqual(asked, [], "sent with the next person's account")
        XCTAssertEqual(box(next), [])
        XCTAssertEqual(box(first), [item.id], "it waits for the first person")
    }

    /// The same for one that waited in the outbox.
    func testAWaitingOneWhoseTurnComesTooLate() async throws {
        let next = add("Next"), first = add("First")
        settings.switchProfile(to: first)
        // The rooms send what waits when a profile opens; that comes first.
        try await rest()
        let item = MediaItem(id: "tt99990989", type: .movie, title: "Film")
        await sender.finished(item, nil, for: .trakt) { .later }?.value
        var asked: [String] = []
        sender.tell = { _ in asked.append(self.settings.activeProfile.name); return .done }
        let earlier = sender.remove(item, nil, from: .trakt) { try? await Task.sleep(for: .milliseconds(300)) }
        let waiting = Task { await sender.sendWaiting() }
        try await rest(100)
        settings.switchProfile(to: next)
        await earlier.value
        await waiting.value
        XCTAssertEqual(asked, [], "sent with the next person's account")
        XCTAssertEqual(box(first), [item.id])
    }
}
