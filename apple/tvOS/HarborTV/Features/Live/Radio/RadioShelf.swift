import AVFoundation
import MediaPlayer
import UIKit

extension SettingKey where Value == StationBook {
    static let radioStations = SettingKey("radio.stations", default: StationBook())
}
extension SettingKey where Value == Bool {
    /// The directory hears which station was started, never who started it. Stays on this Apple TV.
    static let radioCounts = SettingKey("radio.counts", default: true, scope: .global)
}

/// A person's radio stations on this Apple TV, and the radio itself, which plays on while they look around.
@MainActor
enum RadioShelf {
    static let player = RadioPlayer(engine: RadioSoundPlayer(), buttons: RadioRemote(), home: RadioHome(
        read: { book }, write: { book = $0 }, isChild: { ParentalGate.isActive }, isOffline: { false }, counts: { AppSettings.shared[.radioCounts] },
        refuses: { KidsClock.isClosed ? "That's all for today." : nil },
        clears: { if PlayerPiP.shared.detached { PlayerPiP.shared.session?.stop(.closing) } }))

    static var book: StationBook {
        get { AppSettings.shared[.radioStations] }
        set { if newValue != AppSettings.shared[.radioStations] { AppSettings.shared[.radioStations] = newValue } }
    }
    static var favorites: [Station] { shown(book.favorites) }
    static var recents: [Station] { shown(book.recents) }
    private static func shown(_ list: [Station]) -> [Station] { list.filter { !$0.isAdult && (!ParentalGate.isActive || $0.suitsChild) } }

    static func toggleFavorite(_ station: Station) {
        book.toggle(station, now: (Date().timeIntervalSince1970 * 1000).rounded())
        CloudSync.shared.changed()
    }
    /// Where the saved stations are now.
    static func lookUpSaved() async {
        let ids = (book.favorites + book.recents).map(\.id), person = AppSettings.shared.activeProfileID
        guard !ids.isEmpty, let fresh = try? await StationDirectory.shared.stations(ids), !Task.isCancelled, person == AppSettings.shared.activeProfileID else { return }
        book.refresh(fresh)
    }

    /// A video, Multiview or a book read aloud takes the sound.
    nonisolated static func makeWay() {
        if Thread.isMainThread { MainActor.assumeIsolated { player.stop() } } else { Task { @MainActor in player.stop() } }
    }
    /// Another person starts without the last one's station.
    static func install() {
        for name in [Notification.Name.harborProfileChanged, .harborNowAChild] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in MainActor.assumeIsolated { player.personChanged() } }
        }
    }
}

/// The station in the system's Now Playing, and Play/Pause on the remote.
@MainActor
final class RadioRemote: RadioButtons {
    private var targets: [(MPRemoteCommand, Any)] = []
    private var observers: [NSObjectProtocol] = []
    private var info: [String: Any] = [:]
    private var art: Task<Void, Never>?
    private static let queue = DispatchQueue(label: "pier.radio.audio-session")

    func show(_ station: Station, player: RadioPlayer) {
        if targets.isEmpty { take(player) }
        info = [
            MPMediaItemPropertyTitle: station.name, MPMediaItemPropertyArtist: station.place(), MPNowPlayingInfoPropertyIsLiveStream: true,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        art?.cancel()
        guard let url = URL(string: station.logo) else { return }
        art = Task { [weak self] in
            guard let image = await ImageLoader.shared.load(url, maxPixel: 600), !Task.isCancelled, let self, !self.targets.isEmpty else { return }
            self.info[MPMediaItemPropertyArtwork] = Self.artwork(image)
            MPNowPlayingInfoCenter.default().nowPlayingInfo = self.info
        }
    }
    /// MediaPlayer asks for the picture on its own queue.
    nonisolated private static func artwork(_ image: UIImage) -> MPMediaItemArtwork { MPMediaItemArtwork(boundsSize: image.size) { _ in image } }

    func update(isPaused: Bool) {
        guard !targets.isEmpty else { return }
        info[MPNowPlayingInfoPropertyPlaybackRate] = isPaused ? 0.0 : 1.0
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = isPaused ? .paused : .playing
    }

    func hide() {
        guard !targets.isEmpty else { return }
        art?.cancel()
        for (command, target) in targets { command.removeTarget(target) }
        targets = []
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        info = [:]
        guard !VideoNowPlaying.ownsSystem else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        MPNowPlayingInfoCenter.default().playbackState = .stopped
    }

    private func take(_ player: RadioPlayer) {
        let session = AVAudioSession.sharedInstance()
        Self.queue.async {
            try? session.setCategory(.playback, mode: .default, options: [])
            try? session.setActive(true)
        }
        let center = MPRemoteCommandCenter.shared()
        func add(_ command: MPRemoteCommand, _ action: @escaping @MainActor (RadioPlayer) -> Void) {
            command.isEnabled = true
            targets.append((command, command.addTarget { [weak player] _ in
                Task { @MainActor in if let player { action(player) } }
                return .success
            }))
        }
        add(center.playCommand) { $0.resume() }
        add(center.pauseCommand) { $0.pause() }
        add(center.togglePlayPauseCommand) { $0.toggle() }
        add(center.stopCommand) { $0.stop() }
        for command in [center.skipForwardCommand, center.skipBackwardCommand, center.changePlaybackPositionCommand, center.nextTrackCommand, center.previousTrackCommand] { command.isEnabled = false }
        observers.append(NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak player] note in
            let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:))
            let resumes = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt).map { AVAudioSession.InterruptionOptions(rawValue: $0).contains(.shouldResume) } ?? false
            MainActor.assumeIsolated {
                switch type {
                case .began: player?.callBegan()
                case .ended: player?.callEnded(resumes)
                default: break
                }
            }
        })
    }
}
