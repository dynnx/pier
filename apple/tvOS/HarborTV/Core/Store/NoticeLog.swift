import Foundation

/// A message that passed over the screen, kept so it can be read later on the Notifications page.
struct PastNotice: Codable, Hashable, Identifiable, Sendable {
    /// The banner's id, "live-reminder:…", which also says what it is about.
    var id: String
    var symbol: String
    var title: String
    var message: String
    var at: Date
}

extension SettingKey where Value == [PastNotice] {
    static let pastNotices = SettingKey("notices.log", default: [])
}
extension SettingKey where Value == [String] {
    /// Notices this person has put away.
    static let dismissedNotices = SettingKey("notices.dismissed", default: [])
}

/// Every profile's last hundred messages. They stay on this Apple TV.
@MainActor
enum NoticeLog {
    nonisolated static let most = 100
    /// Answers to something the viewer just did are no news.
    nonisolated private static let answers = ["live-multiview-add", unsaved]
    nonisolated static let unsaved = "place-unsaved"

    static func add(_ banner: InAppBanner) {
        guard !answers.contains(banner.id) else { return }
        let settings = AppSettings.shared
        settings[.pastNotices] = adding(PastNotice(id: banner.id, symbol: banner.symbol, title: banner.title, message: banner.kept ?? banner.message, at: Date()),
                                        to: settings[.pastNotices])
    }

    /// Newest first. The same thing said twice ("in 5 minutes", "now") is one line.
    nonisolated static func adding(_ notice: PastNotice, to list: [PastNotice]) -> [PastNotice] {
        Array(([notice] + list.filter { $0.id != notice.id }).prefix(most))
    }

    static func remove(_ id: String) { AppSettings.shared[.pastNotices].removeAll { $0.id == id } }

    /// The room a message belongs to, for profiles that may not open it. Nil for the rest, which kid profiles don't see.
    nonisolated static func room(_ id: String) -> RoomID? {
        if id.hasPrefix("sports") { return .sports }
        return id.hasPrefix("live") ? .live : nil
    }
}
