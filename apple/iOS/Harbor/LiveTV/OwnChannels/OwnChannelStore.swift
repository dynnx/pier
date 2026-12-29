import Foundation
import Observation

/// The TV channels a person made from their own titles, per profile. They travel to their other devices (`OwnChannelBook.line`).
@MainActor
@Observable
final class OwnChannelStore {
    private(set) static var shared = OwnChannelStore()
    static func useActiveProfile() { shared = OwnChannelStore() }
    static let file = "own-channels.json"
    nonisolated static var now: Int { Int(Date().timeIntervalSince1970 * 1000) }

    @ObservationIgnored private let space = ProfileSpace.current
    private(set) var book: OwnChannelBook
    /// For a child: channels whose every title suits their age, as they were when that was looked up.
    private var suited: [String: Bool] = [:]

    init() { book = Storage.restoreSynced(OwnChannelBook.self, from: ProfileSpace.current.file(Self.file), empty: OwnChannelBook()) }

    func set(_ new: OwnChannelBook) {
        guard new != book else { return }
        book = new
        Storage.save(new, to: space.file(Self.file))
    }

    /// What this person sees. A child doesn't see a channel that holds a title above their age, nor one that isn't looked up yet.
    var channels: [OwnChannel] { KidsGate.isActive ? book.channels.filter { suited[mark($0)] == true } : book.channels }
    var isFull: Bool { book.channels.count >= OwnChannel.maxChannels }

    private func mark(_ channel: OwnChannel) -> String { "\(channel.id)|\(channel.at)|\(KidsGate.age)" }
    func checkForChild() async {
        guard KidsGate.isActive else { return }
        for channel in book.channels where suited[mark(channel)] == nil {
            let titles = Dictionary(channel.lineups.flatMap(\.items).map { ($0.i, $0.meta) }) { a, _ in a }.values.map { $0 }
            // What couldn't be looked up is asked again the next time.
            guard let fits = try? await KidsGate.sifted(titles, age: KidsGate.age, key: TMDB.key) else { continue }
            if fits.count == titles.count || !OfflineMode.shared.isOn { suited[mark(channel)] = fits.count == titles.count }
        }
    }

    @discardableResult
    func save(_ channel: OwnChannel) -> Bool {
        var new = book
        let tidy = channel.tidied(Self.now)
        if let i = new.channels.firstIndex(where: { $0.id == channel.id }) { new.channels[i] = tidy } else {
            guard !isFull else { return false }
            new.channels.append(tidy)
        }
        new.gone[channel.id] = nil
        set(new)
        return true
    }
    func delete(_ id: String) {
        var new = book
        new.delete(id, now: Self.now)
        set(new)
    }
}

extension OwnChannel.Item {
    var meta: MetaItem { MetaItem(id: i, type: isSeries ? "series" : "movie", name: n, poster: poster, background: nil) }
}
