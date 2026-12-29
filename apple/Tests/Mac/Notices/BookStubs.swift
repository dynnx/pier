import Foundation

// What the sync book asks of the rest of Pier besides `LibraryStubs`. Nothing here answers. LinkCenter's own way of reading and writing
// the book comes in from the app's file (`run.sh`).

@MainActor final class MangaStore { static let shared = MangaStore(); func flushWaiting() -> Bool { true } }
@MainActor final class PlayerPresenter { struct Playing { let media: MediaRef? }; static let shared = PlayerPresenter(); let current: Playing? = nil }
enum Keychain { static func get(_ name: String) -> String? { nil }; static func set(_ value: String?, for name: String) {} }
struct UserListItem: Equatable { let id: String, type: String, name: String, poster: String?; init(meta: MetaItem) { (id, type, name, poster) = (meta.id, meta.type, meta.name, meta.poster) } }
struct UserList: Equatable { var id: String, name: String, items: [UserListItem] = [], updatedAt = Date() }
@MainActor final class ListsStore { static let shared = ListsStore(); static let file = "lists.json"; let lists: [UserList] = []; func adopt(_ id: String, _ list: UserList?) {} }

extension LinkCenter {
    /// As the app's: look, then write what changed.
    func openForCloud() -> (book: LinkBook, table: LinkTable) { LinkSync.look(open().choices, choices, now: LinkSync.now); save(); return (open().choices, choices) }
    func closeForCloud() { save() }
    /// Pier is stopped and opened again: only the files are left.
    func startAgain() { books = nil; LibraryStore.useActiveProfile(); space = .current }

    var seriesTakenOff: [String: Double] {
        open().choices.items.reduce(into: [:]) { out, row in
            guard row.value.v.isNull, row.value.byHand, row.key.hasPrefix("watch|"), let id = row.key.split(separator: "|").dropFirst().first else { return }
            out[String(id)] = max(out[String(id)] ?? 0, row.value.at)
        }
    }
    func isTakenOff(_ key: String, after time: Date) -> Bool { open().choices.items[key].map { $0.v.isNull && $0.at > time.timeIntervalSince1970 * 1000 } ?? false }
    func known(_ key: String) -> LinkValue? { open().choices.items[key]?.v }
    func knownAt(_ key: String) -> Double { open().choices.items[key]?.at ?? 0 }
    func lookNow() { _ = openForCloud() }
    func takenOff(_ keys: [String]) -> [String: Double] { [:] }
}
