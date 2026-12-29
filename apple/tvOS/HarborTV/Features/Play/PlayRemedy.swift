import Foundation

/// The setting that would let a stream play. Settings and Add-ons are a grown-up's, so a child is sent to one instead (BUG 664).
enum PlayRemedy {
    static let askAGrownUp = "This one can't be played here. Pick another stream or ask a grown-up."

    private static func setting(for reason: String) -> (section: String, label: String)? {
        let text = reason.lowercased()
        if text.contains("debrid") { return ("debrid", "Set up a debrid service") }
        if text.contains("turned off in settings") { return ("streams", "Open stream settings") }
        if text.contains("configured") { return ("addons", "Open add-ons") }
        return nil
    }
    static func remedy(for reason: String, isChild: Bool) -> (section: String, label: String)? { isChild ? nil : setting(for: reason) }
    /// The reason beside a source. A child never reads what is wrong with a torrent (BUG 757).
    static func words(for reason: String, isChild: Bool) -> String {
        guard isChild else { return reason }
        if setting(for: reason) != nil { return askAGrownUp }
        return ["torrent", "seeder"].contains(where: reason.lowercased().contains) ? NothingStarts.line : reason
    }
    /// The words on a source that can't play. In a child's list it has just its lock when nothing there can play, or when picking it says the same.
    static func note(for reason: String, isChild: Bool, nothingPlays: Bool) -> String? {
        if let remedy = remedy(for: reason, isChild: isChild) { return "\(reason). Select to \(remedy.label.prefix(1).lowercased() + remedy.label.dropFirst())." }
        let words = words(for: reason, isChild: isChild)
        return isChild && (nothingPlays || words == refusal(reason, isChild: true)) ? nil : words
    }
    /// What is said once a source was picked and can't play. A child never reads what went wrong (BUG 747).
    static func refusal(_ reason: String, isChild: Bool) -> String { isChild && setting(for: reason) == nil ? NothingStarts.line : words(for: reason, isChild: isChild) }
}
