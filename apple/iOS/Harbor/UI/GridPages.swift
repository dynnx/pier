import Foundation
import Observation

/// The name of a list, with the settings that decide what is in it: changing one of them makes it another list.
@MainActor
func gridKey(_ list: String) -> String { "\(list)|\(!ParentalStore.shared.allowsAdult)|\(MetadataStore.shared.listLanguage ?? "")" }

/// What an endless grid has loaded so far, kept apart from its view because the view's work starts over every time it comes back.
@MainActor @Observable
final class GridPages<Item: Identifiable> {
    /// The next part after so many titles. Empty = that was all.
    typealias Loader = (Int) async throws -> [Item]

    private(set) var items: [Item] = []
    private(set) var isLoading = false
    private(set) var error: String?
    /// What the titles belong to. Nothing while that isn't known yet.
    private(set) var loadedKey: String?
    @ObservationIgnored private var reachedEnd = false
    /// Counts the lists that were started. An answer for an older one is dropped.
    @ObservationIgnored private var run = 0

    /// The grid is on screen for `key`. Coming back from a title finds the list, and the place in it, as it was.
    func start(_ key: String, _ loader: Loader) async {
        guard loadedKey != key || items.isEmpty else { return }
        await reload(key, loader)
    }

    func reload(_ key: String, _ loader: Loader) async {
        run += 1
        items = []; reachedEnd = false; error = nil; loadedKey = nil
        await load(loader) { self.loadedKey = key }
    }

    /// Pulled down: asked again from the start. What is there stays until the answer is, or for good when none comes.
    func refresh(_ key: String, _ loader: Loader) async {
        guard loadedKey == key, !items.isEmpty else { return await reload(key, loader) }
        run += 1
        let mine = run
        isLoading = true
        let page = try? await loader(0)
        guard mine == run else { return }
        isLoading = false
        guard let page, !Task.isCancelled else { return }
        items = page
        reachedEnd = page.isEmpty
    }

    func more(_ loader: Loader) async {
        guard !isLoading, !reachedEnd, loadedKey != nil else { return }
        await load(loader) {}
    }

    private func load(_ loader: Loader, _ answered: () -> Void) async {
        let mine = run
        isLoading = true
        do {
            let page = try await loader(items.count)
            guard mine == run else { return }
            isLoading = false
            // The grid left the screen or moved on. Nothing is known then, and it is asked again when it comes back.
            guard !Task.isCancelled else { return }
            let known = Set(items.map(\.id))
            let fresh = page.filter { !known.contains($0.id) }
            if fresh.isEmpty { reachedEnd = true } else { items += fresh }
        } catch {
            guard mine == run else { return }
            isLoading = false
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            // A later part that failed is asked for again when the end comes back in view.
            if items.isEmpty { self.error = error.plainWords }
        }
        answered()
    }
}
