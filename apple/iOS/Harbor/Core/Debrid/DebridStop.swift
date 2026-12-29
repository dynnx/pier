import Foundation

/// Why a torrent didn't play through debrid. With a service linked nothing goes around it by itself: the person is told
/// and decides, for this one video.
struct DebridStop: LocalizedError, Equatable {
    enum Kind { case offline, noInternet, signIn, missing, failed }

    var kind: Kind
    /// What the service said, as a sentence.
    var detail: String? = nil
    /// Playing it without debrid may be offered.
    var canGoWithout = false

    /// Asking for another torrent would end the same way.
    var isDown: Bool { kind == .offline || kind == .noInternet || kind == .signIn }
    /// Worth asking again in the background.
    var mayPass: Bool { kind == .offline || kind == .noInternet }

    var title: String {
        switch kind {
        case .offline: "Debrid is offline"
        case .noInternet: "You're offline"
        case .signIn: "Check your debrid sign-in"
        case .missing: "Debrid doesn't have this one"
        case .failed: "Debrid couldn't open this one"
        }
    }

    /// `inVideo`: there is a video on screen that waits.
    func text(inVideo: Bool) -> String {
        switch kind {
        case .offline, .noInternet:
            if inVideo { return "Your video is paused and your place is saved." }
            return kind == .offline ? "Your debrid service isn't answering right now." : "Check your internet connection."
        case .missing: return canGoWithout ? "Pick another source, or play it without debrid." : "Pick another source."
        case .signIn, .failed: return detail ?? "Pick another source."
        }
    }

    var errorDescription: String? { "\(title). \(text(inVideo: false))" }

    static let addressNote = "Playing without debrid lets other people sharing this file see your IP address."

    /// What several services said about one torrent, taken together.
    static func kind(of failures: [(service: DebridService, error: Error)]) -> (kind: Kind, detail: String?) {
        let known = failures.map { (name: $0.service.name, error: $0.error as? DebridError) }
        if known.contains(where: { $0.error == .notCached }) { return (.missing, nil) }
        func line(_ match: (DebridError?) -> Bool) -> String? {
            known.first { match($0.error) }.map { "\($0.name): \($0.error?.errorDescription ?? "It sent an answer Pier couldn't read.")" }
        }
        if let line = line({ $0 == .unauthorized || $0 == .notPremium }) { return (.signIn, line) }
        func isDown(_ error: DebridError?) -> Bool {
            if case .network = error { return true }
            return error == .unavailable
        }
        if let line = line({ !isDown($0) }) { return (.failed, line) }
        return (.offline, nil)
    }
}

/// What a child is told when nothing starts, whatever the reason: services, keys and errors are a grown-up's (BUG 747).
enum NothingStarts {
    static let title = "This can't be played right now", message = "Ask a grown-up."
    static let line = title + ". " + message
}

extension NothingStarts {
    /// For an alert after a video didn't start. That a title is for older viewers is no fault, so a child is still told that.
    @MainActor static func words(for error: Error) -> String {
        guard KidsGate.isActive else { return error.plainWords }
        switch error {
        case MediaServerError.notForChildren: return error.plainWords
        default: return message
        }
    }
    /// The title over those words.
    static func title(over words: String?, usual: String) -> String { words == message ? title : usual }
}

extension DebridStop {
    enum Way: Hashable { case again, other, without, close }
    /// What the card says and offers. `isBack`: the service answers again. `hasPlace`: there is a video on screen that waits.
    /// A child never gets around debrid, which would show the home's address to others.
    func card(isChild: Bool, isBack: Bool, hasPlace: Bool, hasOthers: Bool = true) -> (title: String, text: String, ways: [Way]) {
        let again: [Way] = kind == .missing ? [] : [.again]
        if isChild { return (NothingStarts.title, NothingStarts.message, again + [.close]) }
        return (isBack ? (kind == .noInternet ? "You're back online" : "Debrid is back") : title,
                isBack ? (hasPlace ? "Your place is saved." : "You can play it now.") : text(inVideo: hasPlace),
                again + (hasOthers ? [.other] : []) + (canGoWithout && !isBack ? [.without] : []))
    }
}

extension DebridStop {
    /// The services themselves are gone, whatever was asked of them.
    @MainActor init(_ outage: Kind) {
        self.init(kind: outage, canGoWithout: outage != .noInternet && PlaybackBuilder.canGoWithoutDebrid)
    }
}
