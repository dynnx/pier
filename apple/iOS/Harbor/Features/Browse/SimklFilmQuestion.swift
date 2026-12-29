import UIKit

/// Simkl can't set a film to "not watched": it takes the film out of the person's library there, with its history. So a film
/// that Simkl has as watched is asked about first, in the desktop app's words. Without a yes nothing changes anywhere.
@MainActor
enum SimklFilmQuestion {
    static func title() -> String { "Unwatch this movie?" }
    static func message(_ film: String) -> String {
        "Simkl has no separate unwatched state. Unwatching \"\(film)\" removes it from your Simkl library and watch history."
    }

    static func untick(_ meta: MetaItem, _ videos: [String]) {
        let library = LibraryStore.shared
        ask(meta) { library.setWatched(false, meta: meta, videoIds: videos) }
    }
    static func removeFromHistory(_ entry: LibraryEntry) {
        let library = LibraryStore.shared, videos = library.entry(entry.id)?.watched ?? []
        // Only started, so there is nothing to unwatch.
        guard !videos.isEmpty || library.isWatched(metaId: entry.id, videoId: entry.id) else { return library.removeFromHistory(entry.id) }
        ask(entry.meta) { library.removeFromHistory(entry.id) }
    }

    /// The question on the screen. Tests answer in its place.
    static var show: (_ title: String, _ message: String, _ yes: String?, _ then: @escaping @MainActor () -> Void) -> Void = present
    /// Seconds Simkl has to say whether it has the film. After that only the other places are told.
    static var patience = 4.0

    private static func ask(_ meta: MetaItem, _ change: @escaping @MainActor () -> Void) {
        let simkl = SimklStore.shared, profile = ProfileStore.shared.activeID
        guard meta.type == "movie", simkl.isConnected, simkl.scrobbleEnabled, let target = TrackerTarget(meta: meta, videoId: meta.id) else { return change() }
        Task {
            let isThere = await withTaskGroup(of: Bool.self) { group in
                group.addTask { await simkl.hasWatched(meta) }
                group.addTask { try? await Task.sleep(for: .seconds(patience)); return false }
                defer { group.cancelAll() }
                return await group.next() ?? false
            }
            // Someone else is watching now.
            guard ProfileStore.shared.activeID == profile else { return }
            guard isThere else { return change() }
            show(title(), message(meta.name), "Unwatch everywhere") {
                guard ProfileStore.shared.activeID == profile else { return }
                change()
                Task {
                    if await !simkl.takeOut(target) { show("Simkl wasn't changed", "\(meta.name) is still watched there.", nil) {} }
                }
            }
        }
    }

    private static func present(_ title: String, _ message: String, _ yes: String?, _ then: @escaping @MainActor () -> Void) {
        // On top of whatever is open: a film can be unticked in a sheet too.
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard var top = (scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)?.keyWindow?.rootViewController else { return }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: yes == nil ? "OK" : "Cancel", style: .cancel))
        if let yes { alert.addAction(UIAlertAction(title: yes, style: .destructive) { _ in then() }) }
        top.present(alert, animated: true)
    }
}
