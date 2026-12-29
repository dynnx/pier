import AVKit
import SwiftUI
import UIKit

/// Second subtitle track, A/B loop, frame grab, stall recovery and the system-player handoff.
extension PlayerViewModel {
    // MARK: Second subtitle

    /// Shows another subtitle track at the top of the picture. `nil` turns it off.
    func selectSecondarySubtitle(_ track: PlayerTrack?) {
        secondarySubtitleID = track?.id
        picked.secondSubtitle = HandPicked.Subtitle(track)
        engine?.set("secondary-sid", track.map { String($0.id) } ?? "no")
        Haptics.select()
    }

    /// Picks the configured second subtitle language once tracks are known.
    func applySecondarySubtitleDefault() {
        guard !didApplySecondaryDefault, !awaitingStart, picked.secondSubtitle == nil, !subtitleTracks.isEmpty else { return }
        didApplySecondaryDefault = true
        let wanted = Self.languageCodes(settings.secondSubtitleLanguage)
        guard !wanted.isEmpty,
              let track = subtitleTracks.first(where: { t in
                  !t.isSelected && wanted.contains((t.lang ?? "").lowercased())
              }) else { return }
        secondarySubtitleID = track.id
        engine?.set("secondary-sid", String(track.id))
    }

    // MARK: A/B loop

    var abLoopLabel: String {
        switch (abLoopA, abLoopB) {
        case (nil, _): "Set start"
        case (.some, nil): "Set end"
        default: "Clear loop"
        }
    }

    /// First press marks the start, second the end, third clears the loop.
    func cycleABLoop() {
        Haptics.select()
        if abLoopA == nil {
            abLoopA = position
            engine?.set("ab-loop-a", position)
            showToast("Loop start set")
        } else if abLoopB == nil {
            guard position > (abLoopA ?? 0) + 0.5 else { showToast("Move forward to set the end"); return }
            abLoopB = position
            engine?.set("ab-loop-b", position)
            showToast("Looping this part")
        } else {
            clearABLoop()
            showToast("Loop cleared")
        }
    }

    func clearABLoop() {
        abLoopA = nil; abLoopB = nil
        engine?.set("ab-loop-a", "no")
        engine?.set("ab-loop-b", "no")
    }

    // MARK: Frame grab

    /// Saves the current video frame (without subtitles) to the photo library.
    func grabFrame() {
        guard let engine else { return }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("harbor-frame-\(Int(Date().timeIntervalSince1970)).jpg")
        engine.command(["screenshot-to-file", file.path, "video"])
        Haptics.tap()
        Task { [weak self] in
            for _ in 0..<12 {
                try? await Task.sleep(for: .milliseconds(250))
                if let image = UIImage(contentsOfFile: file.path) {
                    UIImageWriteToSavedPhotosAlbum(image, nil, nil, nil)
                    try? FileManager.default.removeItem(at: file)
                    self?.showToast("Frame saved to Photos")
                    return
                }
            }
            self?.showToast("Couldn't capture this frame")
        }
    }

    // MARK: Stall recovery

    private var nextUntriedSource: PlaybackSource? {
        guard settings.autoNextOnStall, !isLive, triedSourceIDs.count < 4 else { return nil }
        let noTorrents = debridMiss?.why.isDown == true
        let heard = goesOnIn
        return sources.first { $0.id != currentSourceID && !triedSourceIDs.contains($0.id) && !(noTorrents && $0.isTorrent) && $0.voice?.keeps(heard) != false }
    }

    /// The voices this anime goes on in: another source never changes Sub to Dub by itself.
    private var goesOnIn: SourceVoice.Kind? {
        sources.first { $0.id == currentSourceID }?.voice?.heard
            ?? MainVoice.wanted(heard: media.flatMap { LibraryStore.shared.entry($0.metaId)?.preferredVoice }, main: settings.animeMainVoice)
    }
    /// Said when only the other voices are left.
    var voiceLack: String? {
        guard settings.autoNextOnStall, !isLive, let heard = goesOnIn, sources.contains(where: { $0.voice?.keeps(heard) == false }) else { return nil }
        return "No other source has it in \(heard.words). Pick one under Sources to change the voices."
    }

    /// Called whenever buffering starts or stops. A stream stuck buffering for the configured
    /// time is swapped for the next ranked source at the same position.
    func bufferingChanged() {
        stallTask?.cancel()
        if isLive {
            watchLiveStall()
            return
        }
        let fromDebrid = DebridStore.shared.gave(currentURL)
        guard isBuffering, isReady, !isPaused, fromDebrid || nextUntriedSource != nil || voiceLack != nil else { return }
        let wait = max(5, settings.stallSeconds)
        stallTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            guard let self, !Task.isCancelled, !self.closed, self.isBuffering, !self.isPaused else { return }
            // What was loaded has run out. Is the service gone, or only slow?
            while fromDebrid {
                let kind = await DebridStore.shared.outage()
                guard !Task.isCancelled, !self.closed, self.isBuffering, !self.isPaused else { return }
                if let kind { return self.showDebridStop(DebridStop(kind)) }
                if self.nextUntriedSource != nil { break }
                try? await Task.sleep(for: .seconds(wait))
                guard !Task.isCancelled, !self.closed, self.isBuffering, !self.isPaused else { return }
            }
            if !self.advanceToNextSource(reason: "This source stalled. Trying the next one."), let lack = self.voiceLack { self.showToast(lack, for: 6) }
        }
    }

    /// A live stream can freeze without ever reporting an error; opening it again is what brings it back.
    private func watchLiveStall() {
        guard isBuffering, isReady, !isPaused else { return }
        stallTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(12))
            guard let self, !Task.isCancelled, !self.closed, self.isBuffering, self.isReady, !self.isPaused else { return }
            self.reconnectLive(reason: "The channel stopped sending video.")
        }
    }

    /// Returns true when another source was started in place of the failed one.
    @discardableResult
    func advanceToNextSource(reason: String) -> Bool {
        guard let next = nextUntriedSource else { return false }
        if let current = currentSourceID { triedSourceIDs.insert(current) }
        triedSourceIDs.insert(next.id)
        showToast(reason)
        pendingSwitch = nil
        switchingSourceID = nil
        switchSource(next, byHand: false)
        return true
    }

    // MARK: System player (AirPlay video and picture in picture)

    /// The system player handles MP4/MOV and HLS only; everything else stays in Harbor's player.
    var canOpenInSystemPlayer: Bool {
        // Nor can it bring a sound file along.
        if request.sounds[currentURL] != nil { return false }
        guard let scheme = currentURL.scheme?.lowercased(), scheme == "http" || scheme == "https" || currentURL.isFileURL else {
            return currentURL.isFileURL && ["mp4", "m4v", "mov"].contains(currentURL.pathExtension.lowercased())
        }
        let ext = currentURL.pathExtension.lowercased()
        return ["mp4", "m4v", "mov", "m3u8"].contains(ext) || currentURL.absoluteString.lowercased().contains(".m3u8")
    }

    /// Why AirPlay video (the system player) can't take what plays now; nil when it can.
    var airPlayVideoProblem: String? {
        if canOpenInSystemPlayer { return nil }
        if request.sounds[currentURL] != nil {
            return "This stream plays with a separate sound file, which AirPlay can't bring along. Use another Pier or Chromecast, or AirPlay only the sound."
        }
        let ext = currentURL.pathExtension.uppercased()
        return "AirPlay video takes MP4 and HLS streams\(ext.isEmpty ? "" : ", and this one is \(ext)"). Use another Pier (an Apple TV with Pier plays everything), Chromecast or a DLNA TV, or pick an MP4 source."
    }

    /// `showingAirPlay` opens the AirPlay list right away, for "AirPlay video" in the cast menu.
    func openInSystemPlayer(showingAirPlay: Bool = false, finding: @escaping (URL, [String: String]) async -> TVAddress.Given? = { await TVAddress.find($0, headers: $1) }) {
        // A second tap has nothing to add while the first is asked about, or its player is already open.
        guard canOpenInSystemPlayer, !closed, handingOver?.url != currentURL,
              let presenter = Self.topViewController(), !(presenter is AVPlayerViewController) else { return }
        pause()
        panel = nil
        guard HeaderRules.holdsPrivate(currentHeaders) else {
            return present(HeaderRelay.Route(url: currentURL, headers: currentHeaders), from: presenter, onTV: true, showingAirPlay: showingAirPlay)
        }
        let url = currentURL, headers = currentHeaders
        handingOver?.task.cancel()
        let working = "Getting the video ready…"
        showToast(working, for: 120)
        let task = Task { [weak self] in
            // A TV fetches the film itself and can't reach the relay. When nothing can be handed to it, the video stays on this
            // device and AirPlay carries the sound.
            let given = await finding(url, headers)
            guard let self, !Task.isCancelled else { return }
            self.handingOver = nil
            if self.toast == working { self.toast = nil }
            guard !self.closed, self.currentURL == url else { return }
            // It may have been started again meanwhile, or something else opened on top.
            self.pause()
            let presenter = Self.topViewController() ?? presenter
            let onTV = given != nil
            let route = given.map { HeaderRelay.Route(url: $0.url, headers: $0.headers) } ?? HeaderRelay.shared.route(url, headers: headers)
            self.present(route, from: presenter, onTV: onTV, showingAirPlay: showingAirPlay)
        }
        handingOver = (url, task)
    }

    private func present(_ route: HeaderRelay.Route, from presenter: UIViewController, onTV: Bool, showingAirPlay: Bool) {
        var options: [String: Any] = [:]
        if !route.headers.isEmpty { options["AVURLAssetHTTPHeaderFieldsKey"] = route.headers }
        let item = AVPlayerItem(asset: AVURLAsset(url: route.url, options: options))
        let player = AVPlayer(playerItem: item)
        player.allowsExternalPlayback = onTV
        if !isLive, position > 1 {
            player.seek(to: CMTime(seconds: position, preferredTimescale: 600))
        }
        // A child's daily time counts in there too, and ends it.
        KidsClock.shared.systemPlayer = .init(space: space, film: { [weak player, url = currentURL, isLive] in
            guard let player else { return nil }
            let place = player.currentTime().seconds
            return .init(url: url, place: place.isFinite ? place : 0, heard: .now, isPlaying: player.timeControlStatus != .paused, isLive: isLive)
        }, stop: SystemPlayerReturn.stop)
        let controller = AVPlayerViewController()
        controller.player = player
        controller.allowsPictureInPicturePlayback = true
        controller.canStartPictureInPictureAutomaticallyFromInline = true
        // Covering the player any other way takes it off the screen, which closes it: it would hear nothing of the place reached.
        controller.modalPresentationStyle = .overFullScreen
        let video = media?.videoId
        SystemPlayerReturn.follow(controller, over: self, door: route.door) { [weak self] seconds in
            guard let self, !self.isLive else { return }
            self.castEnded(at: seconds, of: video)
        }
        // This player stands still meanwhile, and Pier may be closed before the video comes back to it.
        SystemPlayerReturn.watch(player) { [weak self] seconds in
            guard let self, !self.closed else { return }
            self.castReached(seconds, of: video)
        }
        presenter.present(controller, animated: true) {
            player.play()
            if showingAirPlay { Self.showAirPlayList(in: controller.view) }
        }
    }

    /// Opens the system AirPlay list as if its button were pressed. The hidden picker stays with the player, which owns it.
    private static func showAirPlayList(in host: UIView) {
        let picker = AVRoutePickerView(frame: CGRect(x: host.bounds.midX, y: host.bounds.midY, width: 1, height: 1))
        picker.prioritizesVideoDevices = true
        picker.alpha = 0.01
        host.addSubview(picker)
        picker.layoutIfNeeded()
        (picker.subviews.first { $0 is UIButton } as? UIButton)?.sendActions(for: .touchUpInside)
    }

    static func topViewController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        var top = scene?.keyWindow?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}

/// Hands the place reached in the system player back to Pier's own, so a film watched on the TV goes on from there.
@MainActor
final class SystemPlayerReturn: NSObject, @preconcurrency AVPlayerViewControllerDelegate {
    /// The controller keeps its delegate weakly. There is one system player at a time.
    private static var current: SystemPlayerReturn?
    private weak var controller: AVPlayerViewController?
    /// Pier's own player, which stands still underneath.
    private weak var under: PlayerViewModel?

    private let back: (Double) -> Void
    /// Holds the relay's address open while this player lives.
    private let door: HeaderRelay.Door?
    private var inPictureInPicture = false
    private var place: SystemPlayerPlace?

    private init(door: HeaderRelay.Door?, back: @escaping (Double) -> Void) {
        self.door = door
        self.back = back
    }

    /// Whether the system player shows this one's video, in full or in picture in picture.
    static func covers(_ player: PlayerViewModel) -> Bool {
        guard let current, current.under === player, let controller = current.controller else { return false }
        return current.inPictureInPicture || controller.presentingViewController != nil
    }

    static func follow(_ controller: AVPlayerViewController, over player: PlayerViewModel? = nil, door: HeaderRelay.Door?, back: @escaping (Double) -> Void) {
        let follower = SystemPlayerReturn(door: door, back: back)
        follower.controller = controller
        follower.under = player
        current = follower
        controller.delegate = follower
    }

    static func watch(_ player: AVPlayer, reached: @escaping (Double) -> Void) {
        current?.place = SystemPlayerPlace(player, reached: reached)
    }

    func playerViewController(_ controller: AVPlayerViewController, willEndFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator) {
        coordinator.animate(alongsideTransition: nil) { [weak self] context in
            // A swipe down that was let go again leaves the player open.
            guard let self, !context.isCancelled, !self.inPictureInPicture else { return }
            self.finish(controller)
        }
    }

    func playerViewControllerWillStartPictureInPicture(_ controller: AVPlayerViewController) {
        inPictureInPicture = true
    }

    func playerViewController(_ controller: AVPlayerViewController, failedToStartPictureInPictureWithError error: any Error) {
        inPictureInPicture = false
    }

    func playerViewControllerDidStopPictureInPicture(_ controller: AVPlayerViewController) {
        inPictureInPicture = false
        if controller.presentingViewController == nil { finish(controller) }
    }

    /// Closes it from outside, in picture in picture and on the TV too.
    static func stop() {
        guard let follower = current, let controller = follower.controller else { return }
        controller.delegate = nil
        follower.finish(controller)
        controller.player?.replaceCurrentItem(with: nil)
        // At once: Pier's player goes right after it.
        controller.presentingViewController?.dismiss(animated: false)
    }

    private func finish(_ controller: AVPlayerViewController) {
        controller.player?.pause()
        place = nil
        let seconds = controller.player?.currentTime().seconds ?? 0
        // First: Pier's player listens to nobody before.
        if Self.current === self { Self.current = nil }
        back(seconds.isFinite ? seconds : 0)
        under?.updateMetadata()
        under?.updateNowPlaying(force: true)
    }
}

/// Tells every few seconds how far a video in the system player has got, for as long as this is kept.
@MainActor
final class SystemPlayerPlace {
    private let player: AVPlayer
    private var token: Any?

    init(_ player: AVPlayer, every seconds: Double = 10, reached: @escaping (Double) -> Void) {
        self.player = player
        token = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: seconds, preferredTimescale: 600), queue: .main) { time in
            // It stands at 0 until it has jumped to where the film was.
            guard time.seconds.isFinite, time.seconds > 1 else { return }
            MainActor.assumeIsolated { reached(time.seconds) }
        }
    }

    deinit { if let token { player.removeTimeObserver(token) } }
}

/// The system AirPlay button. Audio follows the chosen route for any stream.
struct AirPlayRouteButton: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.tintColor = .white
        view.activeTintColor = UIColor(Color.accent)
        view.prioritizesVideoDevices = false
        return view
    }
    func updateUIView(_ view: AVRoutePickerView, context: Context) {}
}
