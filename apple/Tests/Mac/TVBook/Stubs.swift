import Foundation
import Observation

// What the Apple TV's sync book and the saving of its library ask of the rest of Pier. `run.sh` cuts the real ones out of the app's files:
// RemoteSync's part about the books, LibraryStore's part about saving, DiskCache and LibraryFile. Only the library's own rows are made up.

@MainActor final class UIApplication { enum State { case active, background }; static let shared = UIApplication(); var applicationState = State.active }
@MainActor final class AppSettings {
    struct Profile { let id: String }
    static let shared = AppSettings()
    var profiles = [Profile(id: "one"), Profile(id: "two")], activeProfileID = "one"
    func profileFile(_ name: String) -> String { "\(activeProfileID)-\(name)" }
}
struct LibraryTicks: Codable { static let file = "ticks.json" }
/// Titles on the watchlist, and those taken off: a title taken off keeps its record. `places` is Continue Watching, newest first; `episodes` where a series is.
struct Mirror: Codable { var listed: [String: Bool] = [:], places: [String] = [], started: Set<String> = [], episodes: [String: Int]? = [:] }

@MainActor class LibraryBase { var mirror = Mirror(); var file = "", ticksFile = "", ticks = LibraryTicks(), isLost = false, saveTask: Task<Void, Never>?, saves = 0 }

@MainActor enum LinkSyncTable {
    /// As the app's in what matters here: only a lost library is handed anything, never told, never of another profile.
    static func handBackLibrary(_ book: LinkBook) {
        let library = LibraryStore.shared
        guard library.isLost, library.file == AppSettings.shared.profileFile("library.json") else { return }
        library.isLost = false
        let again = book.items.filter { $0.key.hasPrefix("watchlist|") && !$0.value.v.isNull && library.mirror.listed[String($0.key.dropFirst(10))] == nil }
        for key in again.keys { book.marks[key] = nil }
        LinkSync.look(book, LinkTable([line]), now: LinkSync.now)
        for key in again.keys { (book.items[key], book.marks[key]) = (nil, nil) }
        LinkSync.merge(book, LinkTable([line]), again, now: LinkSync.now)
    }
    static var line: LinkLine {
        LinkLine(key: "watchlist|", read: {
            Dictionary(uniqueKeysWithValues: LibraryStore.shared.mirror.listed.filter(\.value).map { ("watchlist|" + $0.key, .object(["name": .string($0.key)])) })
        }, write: { changes in
            for (key, value) in changes { LibraryStore.shared.set(String(key.dropFirst(10)), !value.isNull) }
        }, mark: { _ in .number(1) }, away: { LibraryStore.shared.mirror.listed[String($0.dropFirst(10))] == nil }, byHand: true)
    }
    /// Continue Watching tells its newest hundred, as in the app.
    static var watch: LinkLine {
        func key(_ title: String) -> String { "watch|\(title)|\(title)" + (LibraryStore.shared.mirror.episodes?[title].map { ":\($0)" } ?? "") }
        func title(_ key: String) -> String { String(key.split(separator: "|")[1]) }
        return LinkLine(key: "watch|", read: {
            Dictionary(uniqueKeysWithValues: LibraryStore.shared.mirror.places.prefix(100).map { (key($0), .object(["name": .string($0)])) })
        }, write: { changes in
            for (key, value) in changes.sorted(by: { $0.value.isNull && !$1.value.isNull }) {
                let here = title(key), video = String(key.split(separator: "|")[2]), episode = video.contains(":") ? Int(video.split(separator: ":")[1]) : nil
                // As the app's: only that episode, or the whole series when somebody took it off by hand.
                if value.isNull { if LibraryStore.shared.mirror.episodes?[here] == episode || LinkSync.takesSeries(key) { LibraryStore.shared.takeOff(here) } }
                else { LibraryStore.shared.mirror.episodes?[here] = episode; LibraryStore.shared.watch(here) }
            }
        }, mark: { _ in .number(1) }, away: { !LibraryStore.shared.mirror.started.contains(title($0)) || LibraryStore.shared.mirror.places.map(key).contains($0) }, byHand: true,
        past: { Set(LibraryStore.shared.mirror.places.map(key)) })
    }
}
extension LibraryStore {
    func watch(_ title: String) { mirror.places.removeAll { $0 == title }; mirror.places.insert(title, at: 0); mirror.started.insert(title); scheduleSave() }
    func takeOff(_ title: String) { mirror.places.removeAll { $0 == title }; scheduleSave() }
    func set(_ title: String, _ on: Bool) { mirror.listed[title] = on; scheduleSave() }
    /// As the app's `reload` without its account, and without saving first: Pier was stopped.
    func startAgain() {
        saveTask?.cancel(); saveTask = nil
        (file, ticksFile) = (AppSettings.shared.profileFile("library.json"), AppSettings.shared.profileFile("ticks.json"))
        let saved = DiskCache.data.loadEither(Mirror.self, file)
        (mirror, isLost) = (saved?.value ?? Mirror(), saved?.isCopy ?? true)
    }
}
@MainActor enum AppGates { static var isPastGates = true }
@MainActor enum ParentalGate { static let isActive = false }
@MainActor final class PlayerPresenter { static let shared = PlayerPresenter(); let current: String? = nil }
@MainActor final class CloudSync { static let shared = CloudSync(); let isSignedIn = true, isSealReady = false }

extension RemoteSync {
    func lookAtChoices(_ book: LinkBook) { LinkSync.look(book, choices, now: LinkSync.now) }
    func lookAtSealed(_ book: LinkBook) {}
    func watch() {}
    /// As `install`: the first look after a start.
    func install() { (switchedAt, settled) = (Date(), nil); changed() }
    func openForCloud() -> LinkBook { let book = open().choices; LinkSync.look(book, choices, now: LinkSync.now); save(); return book }
    func closeForCloud() { save() }
    func startAgain(_ profile: String? = nil) {
        if let profile { AppSettings.shared.activeProfileID = profile }
        books = nil
        looking?.cancel(); looking = nil
        LibraryStore.shared.startAgain()
    }
}
