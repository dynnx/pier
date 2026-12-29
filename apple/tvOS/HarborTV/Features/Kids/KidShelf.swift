import Foundation
import Observation

/// A child's own lists: My Library, its lists, Continue Watching. Titles known to be too old are hidden in that child's view only, and
/// are back when the limit is raised: nothing is taken off, saved or sent for it (BUG 609). Those lists rarely know a rating, so what is
/// on them is looked up in the background, a few at a time.
@Observable @MainActor
final class KidShelf {
    static let shared = KidShelf()
    /// Goes up when a rating came to light, so that the lists look again.
    private(set) var revision = 0
    @ObservationIgnored private var waiting: [MediaItem] = []
    @ObservationIgnored private var asked: [String: Date] = [:]
    @ObservationIgnored private var search: Task<Void, Never>?
    @ObservationIgnored private var saving: Task<Void, Never>?
    /// How a title is looked up; the tests put their own here.
    @ObservationIgnored var check: @Sendable (MediaItem) async -> KidTitleGate<Never>.Answer = { await KidTitleGate<Never>.check($0) }

    static let atOnce = 4
    static let mostAtATime = 200
    private static let pause: TimeInterval = 10 * 60

    /// What a list shows here.
    func shown<T>(_ list: [T], _ item: (T) -> MediaItem) -> [T] {
        guard ParentalGate.isActive else { return list }
        _ = revision
        let kept = list.filter { ParentalGate.allows(item($0)) }
        lookUp(kept.map(item))
        return kept
    }
    func shown(_ items: [MediaItem]) -> [MediaItem] { shown(items) { $0 } }
    func shown(_ entries: [ContinueWatchingEntry]) -> [ContinueWatchingEntry] { shown(entries, \.item) }
    func shown(_ list: CustomList) -> CustomList {
        var copy = list
        copy.items = shown(list.items)
        return copy
    }

    /// How many titles of a list this child doesn't see. Such a list isn't empty, and can't be deleted from here (BUG 636).
    func hidden(in listID: String) -> Int {
        guard ParentalGate.isActive else { return 0 }
        _ = revision
        return CustomListsStore.shared.list(listID)?.items.filter { !ParentalGate.allows($0) }.count ?? 0
    }
    static let nothingForAge = "Nothing in this list is for your age."

    func learned() {
        revision += 1
        guard saving == nil else { return }
        saving = Task {
            try? await Task.sleep(for: .seconds(2))
            saving = nil
            await Task.detached(priority: .utility) { KidRatings.shared.save() }.value
        }
    }

    /// Films and shows need a TMDB key for a rating; anime brings its own.
    private func lookUp(_ items: [MediaItem]) {
        let now = Date()
        for item in items where MetadataService.hasTMDB || item.type == .anime || item.isAnimeID {
            guard waiting.count < Self.mostAtATime else { break }
            guard !ParentalGate.hasRating(item), asked[item.id].map({ now.timeIntervalSince($0) > Self.pause }) ?? true,
                  !KidRatings.shared.hasFacts(item) else { continue }
            asked[item.id] = now
            waiting.append(item)
        }
        guard search == nil, !waiting.isEmpty else { return }
        search = Task {
            while !waiting.isEmpty {
                // Another profile came: what was asked for is asked again when its lists are shown.
                guard ParentalGate.isActive else { waiting.forEach { asked[$0.id] = nil }; waiting = []; break }
                let few = Array(waiting.prefix(Self.atOnce)), check = check
                waiting.removeFirst(few.count)
                await withTaskGroup(of: Void.self) { group in
                    for item in few { group.addTask { _ = await check(item) } }
                }
            }
            search = nil
        }
    }
}
