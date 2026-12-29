import Foundation
import Observation

/// A person's radio stations on this phone, and the radio itself, which plays on while the app is left.
@MainActor
@Observable
final class RadioStore {
    private(set) static var shared = RadioStore()
    static let file = "radio.json"
    static let player = RadioPlayer(engine: RadioSoundPlayer(), buttons: RadioLockScreen(), home: RadioHome(
        read: { shared.book }, write: { shared.set($0) }, isChild: { KidsGate.isActive }, isOffline: { OfflineMode.shared.isOn }, counts: { countsPlays }))
    static func useActiveProfile() {
        player.personChanged()
        shared = RadioStore()
    }
    /// Stays on this phone: the directory hears which station was started, never who started it.
    static var countsPlays: Bool {
        get { UserDefaults.standard.object(forKey: "radio.counts") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "radio.counts") }
    }

    @ObservationIgnored private let space = ProfileSpace.current
    private(set) var book: StationBook

    init() { book = Storage.restoreSynced(StationBook.self, from: ProfileSpace.current.file(Self.file), empty: StationBook()) }

    @discardableResult
    func set(_ new: StationBook) -> Bool {
        guard new != book else { return true }
        book = new
        return Storage.save(new, to: space.file(Self.file))
    }

    func toggleFavorite(_ station: Station) {
        var new = book
        new.toggle(station, now: (Date().timeIntervalSince1970 * 1000).rounded())
        set(new)
        CloudSync.shared.changed()
    }
    func forgetRecents() {
        var new = book
        new.forgetRecents()
        set(new)
    }
    /// Where the saved stations are now.
    func lookUpSaved() async {
        let ids = (book.favorites + book.recents).map(\.id)
        guard !ids.isEmpty, let fresh = try? await StationDirectory.shared.stations(ids), !Task.isCancelled, self === Self.shared else { return }
        var new = book
        new.refresh(fresh)
        set(new)
    }

    var favorites: [Station] { shown(book.favorites) }
    var recents: [Station] { shown(book.recents) }
    private func shown(_ list: [Station]) -> [Station] { list.filter { !$0.isAdult && (!KidsGate.isActive || $0.suitsChild) } }

    // MARK: Between this person's devices

    /// Nil while what is saved couldn't be read: an empty list would take everything off elsewhere.
    func openForCloud() -> StationBook? { Storage.isClosed(space.file(Self.file)) ? nil : book }
}

/// The station on the lock screen, in Control Center and on headphones.
@MainActor
final class RadioLockScreen: RadioButtons {
    private let nowPlaying = NowPlayingController()
    private var isHeld = false

    func show(_ station: Station, player: RadioPlayer) {
        if !isHeld {
            isHeld = true
            nowPlaying.activate(handlers: .init(
                play: { [weak player] in player?.resume() }, pause: { [weak player] in player?.pause() }, toggle: { [weak player] in player?.toggle() },
                skip: { _ in }, seek: { _ in }, next: nil,
                interruptionBegan: { [weak player] in player?.callBegan() }, interruptionEnded: { [weak player] in player?.callEnded($0) },
                outputLost: { [weak player] in player?.pause() }, replaced: { [weak player] in player?.stop() }), seekStep: 30, seekBackStep: 15, isLive: true)
        }
        nowPlaying.setMetadata(title: station.name, subtitle: station.place(), artwork: station.logo.isEmpty ? nil : URL(string: station.logo), isLive: true)
        nowPlaying.setAudio(cover: nil, chapter: nil)
    }
    func update(isPaused: Bool) { if isHeld { nowPlaying.update(position: 0, duration: 0, rate: 1, paused: isPaused) } }
    func hide() {
        guard isHeld else { return }
        isHeld = false
        nowPlaying.deactivate()
        NowPlayingController.releaseAudioSession()
    }
}
