import UIKit

/// What Subling's overlay lies over: the full player, or one channel of Multiview.
@MainActor
protocol SublingStage: AnyObject {
    var engine: MPVPlayerEngine? { get }
    var title: String { get }
    var subtitle: String? { get }
    /// What the title is known by when it isn't a channel.
    var sublingMedia: String? { get }
    var isLive: Bool { get }
    var currentURL: URL { get }
    var currentHeaders: [String: String] { get }
    var currentChannel: PlaybackChannel? { get }

    var isReady: Bool { get }
    var isPlayingHere: Bool { get }
    var isPaused: Bool { get }
    var isBuffering: Bool { get }
    var isSeeking: Bool { get }
    var hasEnded: Bool { get }
    var position: Double { get }
    var duration: Double { get }
    var cachedUntil: Double { get }
    var speed: Double { get }
    var videoSize: CGSize { get }
    var videoAspect: Double { get }
    var audioTracks: [PlayerTrack] { get }
    var subtitleTracks: [PlayerTrack] { get }
    var externalSubtitles: [SubtitleTrack] { get }

    /// The whole picture is shown, with bars beside it where it doesn't fit.
    var showsWholePicture: Bool { get }
    /// In picture in picture, or on its way there.
    var isInCorner: Bool { get }
    /// Nobody looks at this picture on this screen now.
    var isAwayFromScreen: Bool { get }
    var isLocked: Bool { get }
    var hasPanel: Bool { get }
    var controlsVisible: Bool { get }
    /// The provider has no place left for the sound's own connection.
    var isOnlyConnection: Bool { get }
    /// The bars above and below the picture, without the safe area.
    var sublingBars: (top: CGFloat, bottom: CGFloat) { get }

    func selectSubtitle(_ track: PlayerTrack?)
    func setSpeed(_ value: Double)
    func sublingSeek(to seconds: Double)
    func sublingSetPaused(_ paused: Bool)
}

extension SublingStage {
    var currentSubtitle: PlayerTrack? { subtitleTracks.first(where: \.isSelected) }
}

extension PlayerViewModel: SublingStage {
    var sublingMedia: String? { media?.videoId }
    var isPlayingHere: Bool { phase == .playing }
    var showsWholePicture: Bool { aspect == .fit }
    var isInCorner: Bool { pipActive || pipStarting }
    var isAwayFromScreen: Bool { inBackground || isInCorner || isCovered || (isPaused && CastStore.shared.isCasting) }
    var hasPanel: Bool { panel != nil }
    var isOnlyConnection: Bool { currentChannel?.maxConnections == 1 }
    /// Harbor's top bar and bottom bar (scrubber, times, the row of buttons).
    var sublingBars: (top: CGFloat, bottom: CGFloat) { (64, 90) }
}
