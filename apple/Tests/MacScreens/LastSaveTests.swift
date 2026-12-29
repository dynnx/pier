import AppKit
import SwiftUI
import XCTest

/// Somebody else takes over while a film plays: it closes, and its last place, its tick and what the account hears are those of
/// who watched it. The switch, both players' saving and the player's cover are the app's own code.
@MainActor
final class LastSaveTests: XCTestCase {
    private var window: NSWindow!
    private var store: ProfileStore { .shared }
    private var presenter: PlayerPresenter { .shared }

    override func setUp() async throws {
        store.profiles = [Profile(id: "default"), Profile(id: "mum"), Profile(id: "dad"), Profile(id: "kid", kid: KidSettings())]
        open("mum")
        window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 400, height: 700), styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: Cover().frame(width: 400, height: 700))
        settle()
    }
    override func tearDown() async throws { presenter.current = nil; settle(); window.contentView = nil; PlayerViewModel.current?.close() }

    private func open(_ id: String) {
        ProfileSpace.current = ProfileSpace(id: id)
        store.activeID = id; store.isPicking = false; store.arrivedLocked = [:]
        store.reopenStores()
        Log.all = []
    }
    private func settle(_ seconds: Double = 0.1) {
        let end = Date() + seconds
        while Date() < end { window?.contentView?.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date() + 0.01) }
    }

    // MARK: The two players

    private enum Kind: CaseIterable { case youTube, file }
    private func request(_ kind: Kind, _ id: String = "one") -> PlaybackRequest {
        PlaybackRequest(url: URL(string: kind == .youTube ? "https://www.youtube.com/watch?v=\(id)" : "https://example.com/\(id).mp4")!, title: id,
                        media: MediaRef(metaId: id, type: "movie", videoId: id, name: id))
    }
    /// Plays until 600 seconds, which are saved, and then to 603, which only the close saves.
    private func start(_ kind: Kind, _ id: String = "one") {
        presenter.play(request(kind, id)); settle()
        play(kind, to: 600); play(kind, to: 603)
        XCTAssertEqual(Log.all, ["\(store.activeID) place 600", "\(store.activeID) tracker 600"], "\(kind) at the start")
        Log.all = []
    }
    private func play(_ kind: Kind, to seconds: Double) {
        if kind == .youTube { SportsEmbedView.heard?(YouTubeReport(["state": 1, "time": seconds, "duration": 6000.0])) } else {
            PlayerViewModel.current?.position = seconds; PlayerViewModel.current?.reportProgress(force: false)
        }
    }
    private func ended(_ who: String, _ at: Int = 603, _ id: String = "one") -> [String] {
        ["\(who) place \(at)", "\(who) account \(id)", "\(who) tracker stop \(at)"]
    }

    // MARK: The ways

    func testEveryWaySomebodyElseTakesOver() {
        for kind in Kind.allCases {
            for next in ["kid", "dad"] {
                // Picked by hand, after "Ask who's watching", after coming back to the app, or by a TV's and a phone's PIN: all of them go this way.
                let ways: [(String, () -> Void)] = [
                    ("picked", { self.store.switchTo(next, parent: true) }),
                    ("asked who is watching", {
                        self.store.isPicking = true; self.settle()
                        self.play(kind, to: 640)
                        XCTAssertNotNil(self.presenter.current, "it plays on while nobody was picked")
                        self.play(kind, to: 603)
                        Log.all = []
                        self.store.switchTo(next, parent: true)
                    }),
                    ("deleted on another device", {
                        // The first profile takes over then, whoever's it is.
                        self.store.profiles[0].kid = next == "kid" ? KidSettings() : nil
                        self.store.delete("mum")
                        XCTAssertEqual(self.store.activeID, "default")
                    }),
                ]
                for (name, way) in ways {
                    store.profiles = [Profile(id: "default"), Profile(id: "mum"), Profile(id: "dad"), Profile(id: "kid", kid: KidSettings())]
                    open("mum"); start(kind)
                    way()
                    let what = "\(kind), \(name), to \(next)"
                    XCTAssertNotEqual(store.activeID, "mum", what)
                    XCTAssertNil(presenter.current, what)
                    // The page's own last words, and what the player still says while it goes away.
                    play(kind, to: 609); settle(); play(kind, to: 615); settle()
                    XCTAssertEqual(Log.all, ended("mum"), what)
                }
            }
        }
    }

    func testTheOpenProfileIsMadeAChildsOrLocked() {
        for kind in Kind.allCases {
            open("mum"); start(kind)
            store.put(Profile(id: "mum", kid: KidSettings())); settle()
            XCTAssertNil(presenter.current, "\(kind)")
            XCTAssertEqual(Log.all, ended("mum"), "\(kind), made a child's")
            store.profiles[1].kid = nil
            open("mum"); start(kind)
            store.lockArrived("mum", wasHere: true); settle()
            XCTAssertNil(presenter.current, "\(kind)")
            store.switchTo("kid", parent: true); settle()
            XCTAssertEqual(Log.all, ended("mum"), "\(kind), locked")
        }
    }

    /// The film goes on without its page, as in the small window.
    func testTheSmallWindow() {
        for next in ["kid", "dad"] {
            open("mum")
            let player = PlayerViewModel(request: request(.file)); PlayerViewModel.current = player
            player.position = 603
            store.switchTo(next, parent: true)
            XCTAssertTrue(player.closed)
            XCTAssertEqual(Log.all, ended("mum"), next)
        }
    }

    func testAFilmOnATV() {
        for next in ["kid", "dad"] {
            open("mum"); start(.file)
            let player = PlayerViewModel.current!
            player.castReached(900, of: "one"); Log.all = []
            store.switchTo(next, parent: true); settle()
            XCTAssertEqual(Log.all, ended("mum", 900), next)
            player.castReached(960, of: "one"); player.castEnded(at: 5990, of: "one")
            XCTAssertEqual(Log.all, ended("mum", 900), "the TV goes on: \(next)")
        }
    }

    // MARK: And without a switch nothing changes

    func testClosedByHandSavesOnce() {
        for kind in Kind.allCases {
            open("mum"); start(kind)
            presenter.dismiss(); settle()
            XCTAssertEqual(Log.all, ended("mum"), "\(kind)")
            // Nothing of it is left for the next close.
            presenter.closeNow(); store.switchTo("dad", parent: true); settle()
            XCTAssertEqual(Log.all, ended("mum"), "\(kind), afterwards")
        }
    }

    func testClosedForWhoGoesOnWatchingSavesOnce() {
        for kind in Kind.allCases {
            open("mum"); start(kind)
            presenter.closeNow(); settle()
            XCTAssertEqual(Log.all, ended("mum"), "\(kind)")
        }
    }

    /// One video straight after another: the page that goes doesn't take the new one's last save with it.
    func testTheNextVideoIsSavedToo() {
        for kind in Kind.allCases {
            for id in ["two", "one"] {
                open("mum"); start(.youTube)
                presenter.play(request(kind, id)); settle()
                XCTAssertEqual(Log.all, ended("mum"), "\(kind) \(id)")
                Log.all = []
                play(kind, to: 700); play(kind, to: 703); Log.all = []
                store.switchTo("kid", parent: true); settle()
                XCTAssertEqual(Log.all, ended("mum", 703, id), "\(kind) \(id)")
            }
        }
    }

    func testAFinishedOneIsTickedOnce() {
        open("mum"); start(.youTube)
        SportsEmbedView.heard?(YouTubeReport(["state": 0, "time": 6000.0, "duration": 6000.0]))
        XCTAssertEqual(Log.all, ["mum tick", "mum account one", "mum tracker stop 6000"])
        store.switchTo("kid", parent: true); settle()
        XCTAssertEqual(Log.all, ["mum tick", "mum account one", "mum tracker stop 6000"])
    }
}

// MARK: What that code asks of the rest of Pier

/// Whose library, account and trackers heard what.
@MainActor enum Log { static var all: [String] = [] }

struct ProfileSpace: Equatable {
    static let firstID = "default", activeKey = "active"
    nonisolated(unsafe) static var current = ProfileSpace(id: "mum")
    var id: String
    var defaults: UserDefaults { UserDefaults(suiteName: "pier.mac-tests.last-save")! }
}
struct KidSettings { var age = 7 }
struct Profile { var id: String; var kid: KidSettings?; var isKid: Bool { kid != nil } }
/// Only who is active is written down.
struct Kept { func set(_ id: String, forKey key: String) { ProfileSpace.current = ProfileSpace(id: id) } }

@MainActor final class ProfileStore {
    static let shared = ProfileStore()
    let d = Kept()
    var profiles: [Profile] = [], activeID = "mum", isPicking = false, generation = 0
    var arrivedLocked: [String: Bool] = [:]
    var active: Profile { profiles.first { $0.id == activeID }! }
    var hasSeveral: Bool { profiles.count > 1 }
    var grownUpBehind: String? { nil }
    func hasPin(_ id: String) -> Bool { false }
    func needsGrownUp(for id: String) -> Bool { false }
    func asks(_ id: String) -> Bool { false }
    func isProven(_ id: String) {}
    func canDelete(_ id: String) -> Bool { id != ProfileSpace.firstID }
    func isShut(_ id: String) -> Bool { arrivedLocked[id] != nil }
    func keepArrived(_ all: [String: Bool]) { arrivedLocked = all }
    func save() {}
    func dropFilter(of id: String) {}
    func wait(_ id: String, for age: Int?) {}
    func letGoneGo() {}
    func reopenStores() {
        StremioAccount.shared = StremioAccount(); TrackerHub.shared.who = ProfileSpace.current.id
        LibraryStore.shared = LibraryStore()
        PlayerPresenter.shared.reporter = LibraryStore.shared
    }
}
extension Notification.Name { static let harborProfileChanged = Notification.Name("test.profileChanged") }
@MainActor final class TogetherStore { static let shared = TogetherStore(); func leaveForChild() {} }
@MainActor final class MangaStore { static let shared = MangaStore(); func flush() {} }
/// What a source is heard in, and the place on an own channel: nothing here looks into them.
struct SourceVoice {}
struct OwnTune { let count = true }
@MainActor enum RadioStore { struct Player { func stop() {}; func personChanged() {} }; static let player = Player() }
@MainActor enum AudiobookPlayer { static func useActiveProfile() {} }
@MainActor final class ThemeStore { static let shared = ThemeStore(); func personChanged() {} }
@MainActor final class AddonStore { static let shared = AddonStore(); func forgetMeta() {} }
@MainActor enum CalendarModel { static func useActiveProfile() {} }
@MainActor final class NotificationsStore { static let shared = NotificationsStore(); func personChanged(wasChild: Bool) {} }

@MainActor final class LibraryStore {
    static var shared = LibraryStore()
    static let finishedRatio = 0.9
    /// No show here goes back to an older place.
    struct Entry { let isBack = false }
    let entries: [String: Entry] = [:]
    let who = ProfileSpace.current.id
    var isWaiting = false, change = 0
    func save() {}
    func flush() {}
    func rememberVoice(metaId: String, _ voice: SourceVoice) {}
    func record(media: MediaRef, position: Double, duration: Double, finished: Bool) { Log.all.append(finished ? "\(who) tick" : "\(who) place \(Int(position))") }
}
@MainActor final class StremioAccount {
    static var shared = StremioAccount()
    enum Change { case ended([String]), played }
    let who = ProfileSpace.current.id
    func pushLibraryItem(metaId: String, _ change: Change, isLate: Bool = false, isPlay: Bool) { Log.all.append("\(who) account \(metaId)") }
}
@MainActor final class TrackerHub {
    static let shared = TrackerHub()
    var who = ""
    func playbackProgress(media: MediaRef, position: Double, duration: Double) { Log.all.append("\(who) tracker \(Int(position))") }
    func playbackStopped(media: MediaRef, position: Double, duration: Double, finished: Bool) { Log.all.append("\(who) tracker stop \(Int(position))") }
}
@MainActor final class LiveVodStore {
    static let shared = LiveVodStore()
    static func owns(_ media: MediaRef) -> Bool { false }
    func note(_ media: MediaRef, position: Double, duration: Double, stopped: Bool) {}
}

/// The player without its video.
@MainActor class PlayerState {
    struct Cancels { func cancel() {}; func stop() {} }
    struct Handing { let task = Cancels() }
    let request: PlaybackRequest
    var currentURL: URL
    var openTask: Cancels?, waking: Cancels?, handingOver: Handing?
    let soundSync = Cancels()
    var isLive = false, isReady = true, started = true, isFinished = false, isNotice = false, closed = false, hasFailed = false, inBackground = false
    var duration = 6000.0, position = 0.0, lastProgressReport = Date.distantPast
    var media: MediaRef? { request.media }
    var sources: [PlaybackSource] { request.sources }
    var currentSourceID: String?
    required init(request: PlaybackRequest) { self.request = request; currentURL = request.url }
    func pause() {}
    func seek(to seconds: Double) { position = seconds }
    func replace(with request: PlaybackRequest) {}
    func showToast(_ text: String, for seconds: Double) {}
}
@MainActor final class TorrentEngine { static let shared = TorrentEngine(); func playerClosed(_ url: URL) {} }
@MainActor final class KidsClock { static let shared = KidsClock(); var blocks = false; func castBegan(by: ProfileSpace, after: ProfileSpace?) {} }
struct PlayerScreen: View {
    @State private var vm: PlayerViewModel
    init(request: PlaybackRequest) { _vm = State(initialValue: PlayerViewModel(request: request)) }
    var body: some View { Color.black.onAppear { PlayerViewModel.current = vm }.onDisappear { vm.close() } }
}

struct SportsEmbedView: View {
    enum Video { case youtube(id: String, start: Int) }
    enum Page { case player(Video) }
    static var heard: ((YouTubeReport) -> Void)?
    let page: Page, onYouTube: (YouTubeReport) -> Void, nudges: Int
    var body: some View { Color.black.onAppear { Self.heard = onYouTube } }
}
enum PlayerOrientation { static func enter() {}; static func leave() {} }
enum UnsavedPlace { static func takeNotice(_ metaId: String) -> String? { nil } }
@MainActor final class AppSettings { static let shared = AppSettings(); var autoPlayNext = false }
struct SubtitleTrack {}
struct DebridStop: Error {}
struct Video {}
struct AddonStream: Equatable {
    var name: String?, description: String?, url: String?, ytId: String?, externalUrl: String?
    var subtitles: [String]?, addonId = "", addonName = "", addonPriority = 0, addonReturnIdx = 0
}
struct PlayerToast: View { let text: String; var body: some View { Text(text) } }
struct StudioIcon: View { let symbol: String, size: CGFloat, onArt: Bool; var body: some View { Color.clear } }
struct ButtonRow<Content: View>: View { var keepsWords = false; @ViewBuilder let content: Content; var body: some View { content } }
struct GlassPillStyle: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
extension ButtonStyle where Self == GlassPillStyle { static func studio() -> GlassPillStyle { GlassPillStyle() } }
enum Studio { static let on = true }
enum Spacing { static let page: CGFloat = 16 }
extension Color { static let ink = Color.white, inkMuted = Color.gray }
extension View { func statusBarHidden(_ hidden: Bool) -> some View { self } }
final class UIApplication { @MainActor static let shared = UIApplication(); func open(_ url: URL) {} }
