import Foundation

// What the Apple TV's lists ask of the rest of Pier. `run.sh` cuts the lists themselves, their line for the sync, titles and the cache out of the app's files.

@MainActor final class AppSettings {
    static let shared = AppSettings()
    nonisolated static let aside = "harbor.aside."
    var activeProfileID = "one", lost: [String] = []
    func profileFile(_ name: String) -> String { "\(activeProfileID)-\(name)" }
    func setAside(_ name: String) { noteLost(name) }
    func noteLost(_ name: String) { lost.append(name) }
}
enum HarborBackup { static let listsPrefix = "customLists." }
extension Notification.Name { static let harborProfileChanged = Notification.Name("harborProfileChanged") }
enum StremioLibraryIDs { static func isAnime(_ id: String) -> Bool { MediaItem.isAnimeID(id) } }
enum IntegrationHydrator {
    nonisolated(unsafe) static var names: [String: String] = [:]
    static func hydrate(_ items: [MediaItem], requirePoster: Bool = true) async -> [MediaItem] {
        items.map { var item = $0; item.title = names[item.id] ?? item.title; return item }
    }
}
extension LinkLine { func fed(by names: [String]) -> LinkLine { self } }
