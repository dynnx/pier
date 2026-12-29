import Foundation

// What the library asks of the rest of Pier. Nothing here answers.

@MainActor final class UIApplication { enum State { case active, inactive, background }; static let shared = UIApplication(); let isProtectedDataAvailable = true; var applicationState = State.active }
@MainActor final class AppSettings { static let shared = AppSettings(); let finishedPercent = 90; let finishedBefore: (percent: Int, until: Date)? = nil }
@MainActor final class TrackerHub {
    static let shared = TrackerHub()
    func appLaunched() {}
    func watchlistChanged(meta: MetaItem, inWatchlist: Bool) {}
    func markedWatched(meta: MetaItem, videoIds: [String], watched: Bool) {}
    func playbackProgress(media: MediaRef, position: Double, duration: Double) {}
    func playbackStopped(media: MediaRef, position: Double, duration: Double, finished: Bool) {}
}
@MainActor final class StremioAccount {
    static let shared = StremioAccount()
    func pushLibraryItem(metaId: String, _ act: StremioChange.Act = .played, at: Date? = nil, isLate: Bool = false, arrived: Bool = false, isPlay: Bool = false) {}
    let hasRead = false
    var isShared = false
    func isApart(_ id: String) -> Bool { false }
    func isAt(_ id: String, _ video: String) -> Bool { false }
    func wasTold(_ id: String, _ video: String) -> Bool { false }
    func copy(of id: String, here: Bool = false) -> LibraryEntry? { nil }
    func move(_ old: LibraryEntry, to own: String) {}
}
@MainActor final class LinkCenter {
    static let shared = LinkCenter()
    var seriesTakenOff: [String: Double] { [:] }
    func isTakenOff(_ key: String, after time: Date) -> Bool { false }
    func lookNow() {}
    func knownAt(_ key: String) -> Double { 0 }
    func takenOff(_ keys: [String]) -> [String: Double] { [:] }
}
@MainActor enum LinkSync { static let isHealing = false }
@MainActor final class CloudSync { static let shared = CloudSync(); func changedLibrary() {} }
@MainActor final class LiveVodStore {
    static let shared = LiveVodStore()
    static func owns(_ media: MediaRef) -> Bool { false }
    func note(_ media: MediaRef, position: Double, duration: Double, stopped: Bool) {}
}
enum TMDB { static func pageId(for meta: MetaItem) async -> String? { nil } }
@MainActor final class AddonStore { static let shared = AddonStore(); func meta(type: String, id: String) async -> MetaItem? { nil } }
@MainActor final class DownloadStore { static let shared = DownloadStore(); func next(of id: String, after video: String) -> WatchProgress? { nil } }
@MainActor final class ProfileStore { struct Person { let id: String }; static let shared = ProfileStore(); let profiles: [Person] = [] }
