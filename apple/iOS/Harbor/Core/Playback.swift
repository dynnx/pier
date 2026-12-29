import Foundation
import Observation

// Shared playback contract between the features that start playback (detail, live TV,
// continue watching) and the player screen. Nothing in here knows about mpv.

/// What is being played, for progress tracking, subtitles and skip-intro lookups.
struct MediaRef: Hashable, Codable {
    var metaId: String          // "tt0111161" or an addon-native id
    var type: String            // "movie" | "series" | "tv" | "channel" ...
    var videoId: String         // movie: same as metaId; series: "tt...:1:3"
    var name: String            // show or movie name
    var poster: String?
    var background: String?
    var season: Int?
    var episode: Int?
    var episodeTitle: String?
    var imdbId: String?
    var isAnime: Bool = false

    var isEpisode: Bool { season != nil && episode != nil }
}

/// One alternative source shown in the in-player stream switcher.
struct PlaybackSource: Identifiable {
    var id: String
    var title: String           // "4K · DV · HEVC"
    var detail: String          // "Torrentio · 14.2 GB · RD+"
    var isCurrent: Bool = false
    /// Only other people's devices and debrid services have it.
    var isTorrent: Bool = false
    /// What an anime's source is heard in.
    var voice: SourceVoice?
    /// Resolves to a playable URL + request headers (may hit the network). True when somebody chose to play it without debrid.
    var resolve: (_ withoutDebrid: Bool) async throws -> (url: URL, headers: [String: String])
}

struct PlaybackRequest: Identifiable {
    /// The player's cover goes by this. A request that goes on in a player already on screen takes over that one's.
    var id = UUID()
    var url: URL
    var headers: [String: String] = [:]
    /// Where the sound is, by the address of the picture, for sites that keep the two apart.
    var sounds: [URL: URL] = [:]
    var title: String
    var subtitle: String? = nil             // "S1 · E3 — Pilot"
    var artwork: URL? = nil                 // backdrop shown while loading
    var isLive: Bool = false
    var resumeAt: Double? = nil             // seconds
    /// How long it should be, in seconds, as far as known. Something far shorter is a notice, not the film.
    var expectedLength: Double? = nil
    var media: MediaRef? = nil
    var externalSubtitles: [SubtitleTrack] = []
    var sources: [PlaybackSource] = []
    /// Debrid didn't play the source that was found, so `url` leads nowhere yet: the player says so and asks.
    var debridStop: DebridStop? = nil
    /// The list as it is now, when addons were still looking as the video started; `done` once they have all answered.
    var laterSources: (@MainActor () -> (sources: [PlaybackSource], done: Bool))? = nil
    /// Builds the request for the next episode, or nil at the end of the series. Throws when there is one that can't be played now.
    var nextEpisode: (() async throws -> PlaybackRequest?)? = nil
    /// Which of `episodes` that is.
    var nextEpisodeId: (() -> String?)? = nil
    /// The whole show, for the player's episode list.
    var episodes: [PlaybackEpisode] = []
    /// It is on a channel the person made: what follows comes from there, and one that nothing plays is passed over.
    var own: OwnTune? = nil
    /// Live TV only: neighbouring channels for swipe / channel list. Index of the current one in `channelNeighbors`.
    var channelNeighbors: [PlaybackChannel] = []
    var channelIndex: Int = 0
}

enum NextEpisodeProblem: LocalizedError, Equatable {
    case notFound
    /// Without a connection. Its number, when known.
    case notDownloaded(Int?)
    /// Only in other voices than the last one, and why it didn't start.
    case otherVoice(String)

    var errorDescription: String? {
        switch self {
        case .notFound: "Couldn't load the next episode. Try again."
        case .notDownloaded(let number?): "Episode \(number) isn't downloaded."
        case .otherVoice(let why): why
        case .notDownloaded: "The next episode isn't downloaded."
        }
    }
}

/// One row of the player's episode list.
struct PlaybackEpisode: Identifiable {
    var id: String
    var season: Int
    var title: String
    var detail: String?
    var isCurrent: Bool
    /// For its picture; `art` is the show's own.
    var video: Video? = nil
    var art: [URL] = []
    var load: () async throws -> PlaybackRequest?
}

/// A lightweight channel entry for the in-player channel switcher.
struct PlaybackChannel: Identifiable, Hashable {
    var id: String
    var name: String
    var logo: URL?
    var url: URL
    var headers: [String: String] = [:]
    var nowPlaying: String? = nil
    /// How many connections its account allows at a time, when the provider says so.
    var maxConnections: Int? = nil
}

/// Receives progress from the player. Implemented by the library store.
@MainActor
protocol PlaybackReporting: AnyObject {
    func playbackProgress(media: MediaRef, position: Double, duration: Double)
    func playbackEnded(media: MediaRef, position: Double, duration: Double, finished: Bool)
}

/// Global entry point: `PlayerPresenter.shared.play(request)` presents the full-screen player.
@MainActor
@Observable
final class PlayerPresenter {
    static let shared = PlayerPresenter()
    var current: PlaybackRequest?
    weak var reporter: PlaybackReporting?
    /// The last video was closed on its error message.
    @ObservationIgnored var lastFailed = false

    /// With a player already on screen, that player goes on with the new request: a second one would close the first in
    /// front of the viewer and start its sound before the old one's has stopped.
    /// `automatic`: nobody pressed anything for this, so it never takes the place of what plays.
    func play(_ request: PlaybackRequest, automatic: Bool = false) {
        // Asked for while there was time, found when there was none.
        if KidsClock.shared.blocks { return }
        guard let shown = current else { lastFailed = false; current = request; return }
        if automatic { return }
        lastFailed = false
        // Live TV and films are set up differently, so one can't go on as the other. Nor can YouTube's player.
        guard request.youTubeID == nil, let player = PlayerViewModel.current, !player.closed, player.isLive == request.isLive else {
            current = request
            return
        }
        // A second tap on what is already opening or playing.
        if player.currentURL == request.url, player.request.media?.videoId == request.media?.videoId,
           player.request.resumeAt == request.resumeAt, !player.hasFailed { return }
        var request = request
        request.id = shown.id
        current = request
        player.replace(with: request)
    }
    func dismiss() { current = nil }
    /// Saves the last place of YouTube's player, which has no `PlayerViewModel`. `screen` is the one that set it.
    @ObservationIgnored var youTubeEnd: (screen: UUID, save: () -> Void)?
    /// Ends the video itself too, and with that saves its place, instead of leaving it to the player's page as that goes away:
    /// by then somebody else may be watching.
    func closeNow() {
        youTubeEnd?.save()
        current = nil
        PlayerViewModel.current?.close()
    }
}
