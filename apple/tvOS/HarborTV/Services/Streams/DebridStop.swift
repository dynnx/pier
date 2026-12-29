import Foundation

/// Why a torrent didn't play through debrid. With a service linked nothing goes around it by itself: the viewer is told
/// and decides, for this one video.
struct DebridStop: LocalizedError, Hashable, Sendable {
    enum Kind: Hashable, Sendable { case offline, noInternet, signIn, missing, failed }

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
    static func kind(of failures: [(service: DebridService, failure: DebridFailure)]) -> (kind: Kind, detail: String?) {
        if failures.contains(where: { $0.failure.isNotCached }) { return (.missing, nil) }
        func line(_ match: (DebridFailure) -> Bool) -> String? {
            failures.first { match($0.failure) }.map { "\($0.service.name): \($0.failure.errorDescription ?? $0.failure.code)." }
        }
        if let line = line(\.isAccountProblem) { return (.signIn, line) }
        if let line = line({ !$0.isOutage }) { return (.failed, line) }
        return (.offline, nil)
    }

    /// A request that opens the player on the card.
    static let noAddress = URL(string: "about:blank")!
}

/// What a child is told when nothing starts, whatever the reason: services, keys and errors are a grown-up's (BUG 747).
enum NothingStarts {
    static let title = "This can't be played right now", message = "Ask a grown-up."
    static let line = title + ". " + message
}

extension NothingStarts {
    /// For an alert after a video didn't start. That a title is for older viewers is no fault, so a child is still told that.
    @MainActor static func words(for error: Error) -> String {
        guard ParentalGate.isActive else { return error.plainMessage }
        switch error {
        case MediaServerError.notForChild, MediaServerError.ageUnchecked: return error.plainMessage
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

extension DebridFailure {
    /// The service itself didn't answer, whatever was asked of it. Real-Debrid's 509 is a used-up traffic limit.
    var isOutage: Bool { code == "upstream-unavailable" || code == "network-error" || (status >= 500 && !isAccountProblem && status != 509) }
}

/// Which addresses debrid gave, and whether the linked services answer.
enum DebridHealth {
    private static let lock = NSLock()
    private static var given: [URL] = []

    static func remember(_ url: URL) {
        lock.lock(); defer { lock.unlock() }
        given = given.suffix(80) + [url]
    }

    /// What plays from `url` comes from a debrid service.
    static func gave(_ url: URL) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return given.contains(url)
    }

    /// Why none of the linked services can play anything right now; nil when at least one answers.
    static func outage(_ preferences: StreamPreferences = .current()) async -> DebridStop.Kind? {
        let clients = preferences.debridClients
        guard !clients.isEmpty else { return nil }
        let down = await withTaskGroup(of: DebridFailure?.self) { group in
            for client in clients {
                group.addTask {
                    do { _ = try await client.account(); return nil } catch { return error as? DebridFailure }
                }
            }
            var down: [DebridFailure] = []
            for await failure in group { if let failure, failure.isOutage { down.append(failure) } }
            return down
        }
        guard down.count == clients.count else { return nil }
        // An answer, even a bad one, means that the internet works.
        if down.allSatisfy({ $0.code == "network-error" }), await !hasInternet() { return .noInternet }
        return .offline
    }

    /// The services themselves are gone: the same as `outage`, ready to show.
    static func stop(for kind: DebridStop.Kind, isTorrent: Bool, _ preferences: StreamPreferences = .current()) -> DebridStop {
        DebridStop(kind: kind, canGoWithout: isTorrent && kind != .noInternet && preferences.canGoWithoutDebrid)
    }

    private static func hasInternet() async -> Bool {
        var address = "https://v3-cinemeta.strem.io/manifest.json"
        #if DEBUG
        // `PIER_PRETEND_INTERNET=http://127.0.0.1:1` pretends that there is none.
        address = ProcessInfo.processInfo.environment["PIER_PRETEND_INTERNET"] ?? address
        #endif
        guard let url = URL(string: address) else { return true }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
        return (try? await URLSession.shared.data(for: request)) != nil
    }
}
