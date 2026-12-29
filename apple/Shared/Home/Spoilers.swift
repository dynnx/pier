import Foundation

/// What is kept from someone who hasn't seen an episode yet. The same rule as the desktop's lib/spoilers.ts: one
/// switch for all of it, and one each for names and stories. The next episode is covered as well here.
struct SpoilerRule: Equatable, Sendable {
    var isOn = false
    var names = false
    var stories = false

    /// An episode that was watched, is playing, or was really started has nothing left to give away.
    static func isNew(watched: Bool, fraction: Double, isCurrent: Bool = false) -> Bool {
        !watched && !isCurrent && fraction < 0.02
    }

    func hidesPicture(isNew: Bool) -> Bool { isOn && isNew }
    func hidesName(isNew: Bool) -> Bool { isOn && names && isNew }
    func hidesStory(isNew: Bool) -> Bool { isOn && stories && isNew }

    /// The name to show and to read out. Hidden, it is "Episode 5": a blurred name would still be read out loud.
    func name(_ name: String, episode: Int?, isNew: Bool) -> String {
        hidesName(isNew: isNew) ? episode.map { "Episode \($0)" } ?? "Episode" : name
    }

    /// For places that already say which episode it is.
    func name(_ name: String?, isNew: Bool) -> String? { hidesName(isNew: isNew) ? nil : name }

    func story(_ story: String?, isNew: Bool) -> String? {
        guard let story, !story.isEmpty, !hidesStory(isNew: isNew) else { return nil }
        return story
    }
}
