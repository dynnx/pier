import Foundation
import Observation

/// The linked debrid services of the person watching. Keys live in the Keychain; only account summaries are kept on disk.
@MainActor
@Observable
final class DebridStore {
    private(set) static var shared = DebridStore()
    static func useActiveProfile() { shared = DebridStore() }
    /// Those of somebody who may not be watching now, for what they left to be done. Nil, or gone: whoever watches.
    static func of(_ person: String?) -> DebridStore {
        guard person != ProfileStore.shared.activeID, let profile = ProfileStore.shared.profiles.first(where: { $0.id == person }) else { return shared }
        return DebridStore(profile)
    }
    @ObservationIgnored private let space: ProfileSpace

    enum Status: Equatable {
        case checking
        case ok
        case failed(String)
    }

    private(set) var accounts: [DebridService: DebridAccount] = [:]
    private(set) var status: [DebridService: Status] = [:]
    /// Services with a stored key, in the order they are tried.
    private(set) var linked: [DebridService] = []

    /// A key that stopped working while something was opened, as a sentence for the person. Said once per service.
    private var notice: String?
    @ObservationIgnored private var told: Set<DebridService> = []

    func takeNotice() -> String? {
        defer { notice = nil }
        return KidsGate.isActive ? nil : notice
    }

    private static let cacheFile = "debrid-accounts.json"

    private init(_ person: Profile? = nil) {
        let people = ProfileStore.shared
        if Storage.isUnlocked {
            DebridKeys.splitOnce(people.profiles, active: people.activeID) { id in
                CloudSync.shared.isSealReady || TVRemoteStore.shared.targets.contains { ($0.profile ?? ProfileSpace.firstID) == id && $0.share == true }
            }
        }
        space = DebridKeys.space(of: person.map { ProfileSpace(id: $0.id) } ?? .current, isKid: (person ?? people.active).isKid, among: people.profiles)
        linked = DebridService.allCases.filter { storedKey($0) != nil }
        if let saved = Storage.load([String: DebridAccount].self, from: space.file(Self.cacheFile)) {
            for (slug, account) in saved {
                if let s = DebridService(rawValue: slug), linked.contains(s) { accounts[s] = account }
            }
        }
    }

    var hasLinked: Bool { !linked.isEmpty }

    func isLinked(_ service: DebridService) -> Bool { linked.contains(service) }

    private func keychainName(_ s: DebridService) -> String { space.vault(DebridKeys.name(s)) }

    private func storedKey(_ s: DebridService) -> String? {
        Keychain.get(keychainName(s)).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Checks the key with the service and stores it only if the service accepts it.
    func link(_ service: DebridService, key raw: String) async throws {
        let key = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty else { throw DebridError.unauthorized }
        status[service] = .checking
        do {
            let account = try await DebridClient(service: service, key: key).account()
            Keychain.set(key, for: keychainName(service))
            accounts[service] = account
            status[service] = .ok
            told.remove(service)
            if !linked.contains(service) { linked = DebridService.allCases.filter { $0 == service || linked.contains($0) } }
            persist()
        } catch {
            status[service] = isLinked(service) ? .failed(error.plainWords) : nil
            throw error
        }
    }

    /// The key itself, for a linked device the person shares keys with.
    func sharedKey(_ service: DebridService) -> String? { storedKey(service) }

    /// A key that already works on a linked device. It is checked afterwards, so being offline doesn't lose it.
    func adopt(_ service: DebridService, key: String) {
        guard storedKey(service) != key else { return }
        Keychain.set(key, for: keychainName(service))
        if !linked.contains(service) { linked = DebridService.allCases.filter { $0 == service || linked.contains($0) } }
        persist()
        Task { await refresh() }
    }

    func unlink(_ service: DebridService) {
        Keychain.set(nil, for: keychainName(service))
        accounts[service] = nil
        status[service] = nil
        linked.removeAll { $0 == service }
        persist()
    }

    /// Re-reads account details for every linked service.
    func refresh() async {
        for service in linked {
            guard let key = storedKey(service) else { continue }
            status[service] = .checking
            do {
                accounts[service] = try await DebridClient(service: service, key: key).account()
                status[service] = .ok
            } catch is CancellationError {
                status[service] = nil
            } catch {
                status[service] = .failed(error.plainWords)
            }
        }
        persist()
    }

    private func persist() {
        var out: [String: DebridAccount] = [:]
        for (s, a) in accounts { out[s.rawValue] = a }
        Storage.save(out, to: space.file(Self.cacheFile))
    }

    // MARK: Links

    /// Addresses that play from a debrid service, newest last.
    @ObservationIgnored private var given: [URL] = []

    func remember(_ url: URL) {
        given = given.suffix(80) + [url]
    }

    /// What plays from `url` comes from a debrid service.
    func gave(_ url: URL) -> Bool { hasLinked && given.contains(url) }

    /// Why none of the linked services can play anything right now; nil when at least one answers.
    func outage() async -> DebridStop.Kind? {
        let clients = linked.compactMap { service in storedKey(service).map { DebridClient(service: service, key: $0) } }
        guard !clients.isEmpty else { return nil }
        let failures = await withTaskGroup(of: Error?.self) { group in
            for client in clients {
                group.addTask {
                    do { _ = try await client.account(); return nil } catch { return error }
                }
            }
            var failures: [Error] = []
            for await failure in group { if let failure { failures.append(failure) } }
            return failures
        }
        let down = failures.compactMap { $0 as? DebridError }.filter { if case .network = $0 { true } else { $0 == .unavailable } }
        guard down.count == clients.count else { return nil }
        // An answer, even a bad one, means that the internet works.
        if !down.contains(.unavailable), await !Self.hasInternet() { return .noInternet }
        return .offline
    }

    private static func hasInternet() async -> Bool {
        var address = "https://v3-cinemeta.strem.io/manifest.json"
        #if DEBUG
        address = DebridPretend.internet ?? address
        #endif
        guard let url = URL(string: address) else { return true }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
        return (try? await URLSession.shared.data(for: request)) != nil
    }

    /// Turns a torrent into a direct link using the linked services. Services the addon flagged as
    /// having the torrent cached go first; "not cached" on one service falls through to the next.
    /// Throws a `DebridStop` when none of them plays it.
    func resolve(hash: String, hint: DebridFileHint, preferring flagged: [String] = []) async throws -> DebridLink {
        let order = linked.sorted { a, b in
            let fa = flagged.contains(a.rawValue), fb = flagged.contains(b.rawValue)
            return fa != fb ? fa : (linked.firstIndex(of: a) ?? 0) < (linked.firstIndex(of: b) ?? 0)
        }
        var failures: [(service: DebridService, error: Error)] = []
        for service in order {
            guard let key = storedKey(service) else { continue }
            do {
                let link = try await DebridClient(service: service, key: key).link(hash: hash, hint: hint)
                remember(link.url)
                return link
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                failures.append((service, error))
                // Not the torrent's fault: the next service is asked, but the person should hear about it.
                guard let problem = error as? DebridError, problem == .unauthorized || problem == .notPremium else { continue }
                status[service] = .failed(problem.plainWords)
                if told.insert(service).inserted { notice = "\(service.name): \(problem.plainWords)" }
            }
        }
        var (kind, detail) = DebridStop.kind(of: failures)
        if kind == .offline {
            if let outage = await outage() {
                kind = outage
            } else {
                // It answers after all, so only this torrent didn't work.
                kind = .failed
                detail = failures.first.map { "\($0.service.name): \(DebridError.linkFailure.plainWords)" }
            }
            try Task.checkCancellation()
        }
        throw DebridStop(kind: kind, detail: detail, canGoWithout: kind != .noInternet && PlaybackBuilder.canGoWithoutDebrid)
    }
}
