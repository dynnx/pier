import Foundation
import Observation

/// Opens and closes the full-screen player. Feature code calls `PlayerPresenter.shared.play(request)`;
/// the app root watches `current` and presents the player over everything.
@Observable
final class PlayerPresenter {
    static let shared = PlayerPresenter()
    private(set) var current: PlaybackRequest?

    /// Nothing starts while nobody has said who is watching: a stream still being looked up when its profile was deleted.
    /// Nor once a child's time for today is used up.
    func play(_ request: PlaybackRequest) {
        guard !AppSettings.shared.needsChoice, !KidsClock.isClosed else { return }
        RadioShelf.makeWay()
        current = request
    }
    /// Swap what is playing without closing the player (next episode, another stream, another channel).
    func replace(with request: PlaybackRequest) { play(request) }
    func dismiss() { current = nil }
}

/// A stream the player can switch to without leaving playback.
struct StreamChoice: Hashable, Identifiable {
    var id: String
    /// "4K DV · Atmos"
    var title: String
    /// "Torrentio · 58.2 GB · RD+"
    var detail: String
    var isCurrent: Bool = false
    /// Produces the request to play; resolving a debrid link can take a moment.
    var resolve: () async throws -> PlaybackRequest
    /// The same after "Play without debrid".
    var resolveWithoutDebrid: (() async throws -> PlaybackRequest)? = nil
    /// A bare torrent, which plays through debrid when a service is linked.
    var isTorrent = false
    /// What it is heard in: another source never changes Sub to Dub by itself.
    var voice: SourceVoice?

    static func == (a: StreamChoice, b: StreamChoice) -> Bool { a.id == b.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// A span the player can offer to skip.
struct SkipSegment: Hashable, Codable {
    enum Kind: String, Codable { case intro, outro, recap, preview, sponsor }
    var kind: Kind
    var start: Double
    var end: Double
}

/// The player's seams to the rest of the app. The player calls these and never imports the library, stream or
/// subtitle services directly; the app installs the real implementations at launch (`AppWiring.install()`).
enum PlayerHooks {
    /// Saved position in seconds for this request, or nil to start from the beginning.
    static var resumePosition: (PlaybackRequest) async -> Double? = { _ in nil }
    /// Called every few seconds during playback, on pause, on seek and on exit. `finished` is true once the watched threshold is passed.
    static var reportProgress: (PlaybackRequest, _ position: Double, _ duration: Double, _ finished: Bool) -> Void = { _, _, _, _ in }
    /// The place reached on another screen that plays this request for us. Saved in the library only.
    static var savePlace: (PlaybackRequest, _ position: Double, _ duration: Double) -> Void = { _, _, _ in }
    /// Called once when playback of a request actually starts (first frame), for scrobblers.
    static var playbackStarted: (PlaybackRequest) -> Void = { _ in }
    /// Called when the player closes or moves to another request.
    static var playbackStopped: (PlaybackRequest, _ position: Double, _ duration: Double) -> Void = { _, _, _ in }
    /// The ready-to-play request for the episode after this one, or nil when there is none or no stream was found.
    static var nextEpisode: (PlaybackRequest) async -> PlaybackRequest? = { _ in nil }
    /// The ready-to-play request for a specific episode of the same show (episode list inside the player).
    static var requestForEpisode: (PlaybackRequest, Episode) async -> PlaybackRequest? = { _, _ in nil }
    /// Why the last of these two found nothing, when there are sources, only in other voices.
    static var lack: String?
    /// Other streams for the same title or episode, ranked best first.
    static var alternativeStreams: (PlaybackRequest) async -> [StreamChoice] = { _ in [] }
    /// Subtitles from subtitle addons and built-in providers for this request (beyond the tracks embedded in the file).
    static var externalSubtitles: (PlaybackRequest) async -> [SubtitleOffer] = { _ in [] }
    /// Intro, outro and recap spans for this request.
    static var skipSegments: (PlaybackRequest, _ duration: Double) async -> [SkipSegment] = { _, _ in [] }
}
