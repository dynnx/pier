import SwiftUI

// Stand-ins for the parts of Pier that need a phone, so that the real files named in run.sh build and run on a Mac.
// Only what those files ask of them.

struct ProfileSpace: Equatable {
    static var current = ProfileSpace(id: "test-parent")
    var id: String
    /// Each run has its own: two at once would clear each other's.
    var suite: String { "pier.mac-tests.\(ProcessInfo.processInfo.processIdentifier).\(id)" }
    var defaults: UserDefaults { UserDefaults(suiteName: suite)! }
}

struct KidSettings { var age = 7; var dailyMinutes: Int? }
struct Profile { var id = "test-kid"; var kid: KidSettings?; var isKid: Bool { kid != nil } }

@MainActor
final class ProfileStore {
    static let shared = ProfileStore()
    /// Everybody here: whoever is watching, and a grown-up.
    var profiles: [Profile] { [active, Profile()] }
    var active = Profile()
    /// Goes up with every change of person.
    var generation = 0
    var kid: KidSettings? { active.kid }
    /// "Who's watching?" is up, so nobody is let in.
    var isPicking = false
    var hasGrownUpPin = false
    func update(_ profile: Profile) { active = profile }
    func parentalPinIsNew() {}
    static let parental = "parental"
    let pinsGone: Set<String> = []
    func keepsGonePin(_ id: String) -> Bool { false }
    func forgetGonePin(_ id: String) {}
}

struct MetaItem: Hashable {
    var id: String, type: String, name: String
    var poster: String? = "p", background: String?, description: String?, released: String?, genres: [String]?, releaseInfo: String?, imdbRating: String?
    var imdb: String? { id.hasPrefix("tt") ? id : nil }
    var isMovie: Bool { type == "movie" }
    var yearInt: Int? { nil }
}

struct StreamingService { var providerIds: [Int] = [] }
@MainActor final class MetadataStore { static let shared = MetadataStore(); let listLanguage: String? = nil }
enum HTTPError: Error { case status(Int) }
enum HTTP {
    /// What TMDB answers to a list, by its address.
    nonisolated(unsafe) static var list: (URLComponents) throws -> [[String: Any]] = { _ in [] }
    static func data(_ url: URL, headers: [String: String] = [:], timeout: TimeInterval? = nil) async throws -> Data {
        try JSONSerialization.data(withJSONObject: ["results": try list(URLComponents(url: url, resolvingAgainstBaseURL: false)!), "total_pages": 1])
    }
}

enum TMDB {
    @MainActor static var key = "key"
    /// What the test's TMDB answers, by path. A path without one fails.
    nonisolated(unsafe) static var answers: [String: [String: Any]] = [:]
    nonisolated(unsafe) static var parts: [MetaItem] = []
    /// The collection is found, but what belongs to it doesn't come.
    nonisolated(unsafe) static var partsFail = false
    /// Called while a question is on its way.
    static var asked: () -> Void = {}
    static func get(_ path: String, _ query: [String: String] = [:], key: String) async throws -> [String: Any] {
        asked()
        guard let answer = answers[path] else { throw URLError(.timedOut) }
        return answer
    }
    static func item(from r: [String: Any], fallbackType: String? = nil) -> MetaItem? {
        guard let id = r["id"] as? Int else { return nil }
        return MetaItem(id: "tmdb:\(id)", type: (r["media_type"] as? String ?? fallbackType) == "tv" ? "series" : "movie", name: "\(id)", released: "2001-01-01")
    }
    static func image(_ path: String?, _ size: String) -> String? { path }
    static func allowed(_ rows: [[String: Any]]) -> [[String: Any]] { rows }
    static func collection(id: Int) async -> (name: String, parts: [MetaItem])? { partsFail ? nil : ("", parts) }
    static func imdbId(for meta: MetaItem) async -> String? { nil }
}

struct CatalogRef { var addon: Addon, catalog: Addon.Catalog }
struct Addon { struct Catalog { var type = "", id = "" }; struct Manifest { var catalogs: [Catalog] = [] }; var manifest = Manifest() }
@MainActor final class AddonStore {
    static let shared = AddonStore()
    let cinemeta = Addon()
    func catalog(_ ref: CatalogRef, genre: String) async throws -> [MetaItem] { [] }
}
@MainActor final class LibraryStore {
    static let shared = LibraryStore()
    static let finishedRatio = 0.9
    struct Entry { var lastWatched: Date? }
    func entry(_ id: String) -> Entry? { nil }
    func held(_ meta: MetaItem) -> MetaItem { meta }
}

extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }

struct SubtitleTrack { var url = "", lang = "" }
struct DebridStop: Error {}
enum UnsavedPlace { static func takeNotice(_ metaId: String) -> String? { nil } }
struct Video {}
extension PlaybackRequest { var youTubeID: String? { nil } }
extension PlayerViewModel {
    var inBackground: Bool { false }
    func showToast(_ text: String, for seconds: Double = 2) {}
    /// A film of 100 minutes.
    convenience init(film id: String) {
        self.init(request: PlaybackRequest(url: URL(string: "https://example.com/\(id).mp4")!, title: id,
                                           media: MediaRef(metaId: id, type: "movie", videoId: id, name: id)))
    }
}

@MainActor final class UIApplication {
    enum State { case active, inactive, background }
    static let shared = UIApplication()
    static let didBecomeActiveNotification = Notification.Name("test.active")
    var applicationState = State.active
}
@MainActor final class AppSettings { static let shared = AppSettings(); var backgroundAudio = false, hideAdult = false, tmdbKey = "key" }
@MainActor enum Haptics { static func tap() {}; static func select() {}; static func success() {}; static func warn() {} }
enum LiveTVKeychain {
    static func get(_ name: String) -> String? { nil }
    static func set(_ value: String, for name: String) {}
    static func remove(_ name: String) {}
}
enum AppTab { case home, discover, library }
struct ResumeRoute: Equatable { var meta: MetaItem; var videoId: String? }
extension Color { static func oklch(_ l: Double, _ c: Double, _ h: Double) -> Color { .gray } }
extension Notification.Name { static let harborProfileChanged = Notification.Name("test.profileChanged") }

struct CastMedia { var url: URL; var isLive = false }
enum CastPlayerState { case idle, buffering, playing, paused }
struct CastEnded {
    var url: URL, place: Double, unseen = 0.0, isLost = false, tv: String? = nil, at = SteadyMoment.now
    func isEnd(of film: LeftCast) -> Bool { url == film.trace.url && (tv == nil || tv == film.trace.id) && !film.at.isSameStart(as: at) }
}
struct CastTrace: Codable {
    enum Sight: Equatable { case on(place: Double, isPlaying: Bool), gone(at: Double?), failed, silent }
    var id = "tv"
    var url: URL, place: Double, duration: Double, isPlaying: Bool, isLive: Bool
    func isSame(as other: CastTrace) -> Bool { id == other.id && url == other.url }
    func looksLike(_ other: CastTrace) -> Bool { url == other.url }
    var canTell = true
}
enum CastSending { case loading(CastTrace), refused, unanswered, stopped(String) }
/// The TV: the test says what it does.
@MainActor final class CastStore {
    static let shared = CastStore()
    var media: CastMedia?, playerState = CastPlayerState.playing, position = 0.0, duration = 0.0
    var isCasting: Bool { media != nil }
    var isPaused: Bool { playerState == .paused }
    /// Nil: just now.
    var heardAt: ContinuousClock.Instant?
    var ended: CastEnded?
    var trace: CastTrace? { media.map { CastTrace(id: id, url: $0.url, place: position, duration: duration, isPlaying: !isPaused, isLive: $0.isLive) } }
    /// What the TV answers when Pier asks about a film it lost sight of.
    /// Which TV it is, and what others answer that were left behind.
    var id = "tv", sights: [String: CastTrace.Sight] = [:], stopped: [String] = []
    /// The address it has on. Nil: whatever it is asked about.
    var shows: URL?
    var sight = CastTrace.Sight.silent, isStopped = false, asked = 0, takes = 0.0
    func look(for trace: CastTrace) async -> CastTrace.Sight {
        asked += 1
        if takes > 0 { try? await Task.sleep(for: .seconds(takes)) }
        if let shows, shows != trace.url, sight != .silent { return .gone(at: nil) }
        return sights[trace.id] ?? sight
    }
    func stop(_ trace: CastTrace) async {
        isStopped = true; stopped.append(trace.id)
        if sights[trace.id] == nil { sight = .gone(at: nil) } else { sights[trace.id] = .gone(at: nil) }
    }
    func stop() async {
        if let media { ended = CastEnded(url: media.url, place: position, tv: id) }
        media = nil
    }
    func play() { playerState = .playing }
    func pause() { playerState = .paused }
    func seek(to seconds: Double) { position = seconds }
}
/// Nothing here reaches this Mac's own keychain.
enum Keychain {
    static func get(_ name: String) -> String? { nil }
    static func set(_ value: String?, for name: String) {}
}

/// The TV that is paired with the remote: always there and answering.
struct TVRemoteTarget { var name = "TV", place = "the TV" }
struct TVRemoteState { var can: [String]? = ["channel"] }
struct TVRemoteAPI {
    init(_ target: TVRemoteTarget) {}
    func show(type: String, id: String, name: String, poster: String?) async throws {}
    func openChannel(name: String, guideID: String?) async throws {}
    func command(_ name: String, id: String? = nil) async throws -> Bool { true }
}
@MainActor final class TVRemoteStore {
    static let shared = TVRemoteStore()
    var target: TVRemoteTarget? = TVRemoteTarget(), connected = true, state: TVRemoteState? = TVRemoteState(), errorMessage: String?
    func play(meta: MetaItem, video: Video?) {}
}
struct StreamRoute { var meta: MetaItem; var video: Video? }
struct LiveChannel { var name = "", tvgID: String? }
extension Error {
    var plainWords: String { localizedDescription }
    func plainWords(on place: String) -> String { plainWords }
}

/// The Apple TV's settings, as far as its Home tiles need them.
struct SettingKey<Value> { var name: String, start: Value; init(_ name: String, default start: Value) { (self.name, self.start) = (name, start) } }
extension SettingKey where Value == Bool { static var homeClassicMode: Self { Self("home.classicMode", default: false) } }
extension AppSettings {
    static var texts: [String: Any] = [:]
    subscript<Value>(_ key: SettingKey<Value>) -> Value {
        get { Self.texts[key.name] as? Value ?? key.start }
        set { Self.texts[key.name] = newValue }
    }
}
enum Studio { static let on = true }
enum ParentalGate { static let isActive = false }
