import Foundation
import Observation

/// What is persisted per installed addon. Manifests live in the purgeable disk cache and are refetched when missing.
struct AddonStoreEntry: Codable, Hashable {
    var url: String
    var official: Bool = false
    var protected: Bool = false
    /// True when the entry is only known from the Stremio account (never installed on this device), so signing out drops it.
    var fromAccount: Bool = false
    /// Came from the account alone while two people here use it: nobody knows whose it is, so the sync isn't told (BUG 777).
    /// Entries of older versions have no note and are told as before.
    var lent: Bool?
}

extension SettingKey where Value == [AddonStoreEntry] {
    static let installedAddons = SettingKey("addons.installed", default: AddonStore.defaultEntries)
}

extension SettingKey where Value == [String] {
    /// Transport URLs the user switched off without uninstalling.
    static let disabledAddons = SettingKey("addons.disabled", default: [String]())
}

/// One change a person made on this device, still to be made in the Stremio account. It is made to the account's list as just read, so
/// whatever else differs there stays as it is. What comes in by sync is never one: the device where the person acted tells the account.
struct AddonChange: Codable, Hashable {
    enum Kind: String, Codable { case added, removed, moved }
    var id = UUID()
    var kind: Kind
    var url: String
    /// Addresses an added one takes the place of.
    var instead: [String] = []
    /// What stands before and after a moved one, nearest first.
    var ahead: [String] = []
    var behind: [String] = []

    /// `rows` has the row of an added one. Without it the add-on was taken off again since, and only what it replaced goes.
    static func apply(_ changes: [AddonChange], to remote: [StremioCollectionAddon], rows: [String: StremioCollectionAddon] = [:]) -> [StremioCollectionAddon] {
        changes.reduce(into: remote) { $1.apply(to: &$0, row: rows[$1.url]) }
    }

    /// What is left of them when these add-ons (sync keys) are wanted again.
    static func wantedAgain(_ keys: Set<String>, _ changes: [AddonChange]) -> [AddonChange] {
        changes.compactMap { change in
            if change.kind == .removed, keys.contains(AddonMarks.key(change.url)) { return nil }
            var left = change
            left.instead.removeAll { keys.contains(AddonMarks.key($0)) }
            return left
        }
    }

    private func apply(to list: inout [StremioCollectionAddon], row: StremioCollectionAddon?) {
        func place(_ url: String) -> Int? { list.firstIndex { $0.transportUrl == url } }
        switch kind {
        case .removed:
            list.removeAll { $0.transportUrl == url }
        case .added:
            guard let row = place(url).map({ list[$0] }) ?? row else { list.removeAll { instead.contains($0.transportUrl) }; return }
            let index = place(url) ?? instead.compactMap(place).min()
            guard let index else { list.append(row); return }
            list[index] = row
            list.removeAll { instead.contains($0.transportUrl) }
        case .moved:
            guard let from = place(url) else { return }
            let row = list[from]
            // One that stands there twice moves as one.
            list.removeAll { $0.transportUrl == url }
            let index = ahead.compactMap(place).first.map { $0 + 1 } ?? behind.compactMap(place).first
            list.insert(row, at: index ?? min(from, list.count))
        }
    }
}

extension SettingKey where Value == [String: [AddonChange]] {
    /// By Stremio user, in the order they were made.
    static let waitingAddons = SettingKey("addons.waiting", default: [String: [AddonChange]]())
}

extension SettingKey where Value == [String: LinkValue] {
    /// What the synced devices know of this profile's add-ons. A line leaves it only when a person removes or replaces the add-on: one
    /// that is just missing in an answer, or left with a sign-out, was not removed.
    static let toldAddons = SettingKey("addons.told", default: [String: LinkValue]())
}

/// What the synced devices say about the list where the account says something else. The account isn't changed for it.
struct AddonMarks: Codable, Hashable {
    /// Sync keys of what a person took off on another device.
    var hidden: Set<String> = []
    /// The order from another device; empty when the account's own counts.
    var order: [String] = []
    /// The addresses each account had at the last good answer, in order.
    var seen: [String: [String]] = [:]

    /// Takes in a good answer.
    mutating func read(_ urls: [String], of account: String) {
        let last = seen[account] ?? [], there = Set(urls), known = Set(last)
        // The account's order was changed since: by the device where it was picked, or in Stremio itself.
        if last.filter(there.contains) != urls.filter(known.contains) { order = [] }
        // Gone from the account too, and nothing else is missing: the mark has done its work.
        let gone = last.filter { !there.contains($0) }.map(Self.key)
        if gone.allSatisfy(hidden.contains) { hidden.subtract(gone) }
        seen[account] = urls
    }

    static func key(_ url: String) -> String { CloudAddons.family + CloudAddons.id(url) }
}

extension SettingKey where Value == AddonMarks {
    static let addonMarks = SettingKey("addons.marks", default: AddonMarks())
}

enum AddonStoreError: LocalizedError {
    case protected(String)
    case invalidManifest(String)
    case manifestFetch(Int)

    var errorDescription: String? {
        switch self {
        case .protected(let name): return "\(name) is a protected add-on and cannot be removed."
        case .invalidManifest(let why): return why
        case .manifestFetch(let code): return "\(PlainError.answer("The add-on", code)) Check its link."
        }
    }
}

/// The active profile's installed addons, in order, mirrored to the Stremio account's addon collection when signed in.
@MainActor
@Observable
final class AddonStore {
    static let shared = AddonStore()

    /// Installed addons in display and query order, including disabled ones.
    private(set) var addons: [InstalledAddon] = []
    private(set) var disabled: Set<String> = []
    private(set) var isSyncing = false
    /// Whether the last change reached the Stremio account (always true when signed out).
    private(set) var lastPushSucceeded = true
    /// The signed-in account last answered with no add-on at all. That can be a bad answer, so only a person can say what to do.
    private(set) var accountLooksEmpty = false

    @ObservationIgnored private var entries: [AddonStoreEntry] = []
    @ObservationIgnored private var manifests: [String: AddonManifest] = [:]
    @ObservationIgnored private var generation = 0
    /// Counts changes made here, so an answer asked for before one isn't taken after it.
    @ObservationIgnored private var edits = 0

    // MARK: Defaults

    static let cinemetaURL = "https://v3-cinemeta.strem.io/manifest.json"
    static let openSubtitlesURL = "https://opensubtitles-v3.strem.io/manifest.json"

    /// Upstream installs nothing by default and instead hard-codes Cinemeta (metadata) and OpenSubtitles v3 (subtitles)
    /// as built-in sources. Here the same two are ordinary, pre-installed addons so every lookup goes through one list.
    nonisolated static let defaultEntries: [AddonStoreEntry] = [
        AddonStoreEntry(url: "https://v3-cinemeta.strem.io/manifest.json", official: true, protected: true),
        AddonStoreEntry(url: "https://opensubtitles-v3.strem.io/manifest.json", official: true, protected: false),
    ]

    /// Enough of the two default manifests to work before the first network refresh replaces them.
    private static let bootstrapManifests: [String: AddonManifest] = {
        func top(_ type: String) -> AddonCatalog {
            AddonCatalog(type: type, id: "top", name: "Popular", extra: [
                .init(name: "genre", isRequired: nil, options: nil, optionsLimit: nil),
                .init(name: "search", isRequired: nil, options: nil, optionsLimit: nil),
                .init(name: "skip", isRequired: nil, options: nil, optionsLimit: nil),
            ], extraSupported: ["search", "genre", "skip"], extraRequired: nil)
        }
        return [
            cinemetaURL: AddonManifest(id: "com.linvo.cinemeta", name: "Cinemeta", version: nil,
                                       description: "The official add-on for movie and show catalogs", logo: nil, background: nil,
                                       types: ["movie", "series"], idPrefixes: ["tt"],
                                       resources: [AddonResource(name: "catalog"), AddonResource(name: "meta")],
                                       catalogs: [top("movie"), top("series")], behaviorHints: nil),
            openSubtitlesURL: AddonManifest(id: "org.stremio.opensubtitlesv3", name: "OpenSubtitles v3", version: nil,
                                            description: "OpenSubtitles v3 Addon for Stremio", logo: nil, background: nil,
                                            types: ["movie", "series"], idPrefixes: ["tt"],
                                            resources: [AddonResource(name: "subtitles")], catalogs: nil, behaviorHints: nil),
        ]
    }()

    // MARK: Lifecycle

    private init() {
        let center = NotificationCenter.default
        center.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { [weak self] _ in
            // At once: until then `entries` is the last profile's, and saving it would put it into this one's.
            MainActor.assumeIsolated { self?.reload() }
        }
        center.addObserver(forName: .stremioSessionChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.sessionChanged() }
        }
        reload()
    }

    private var manifestFile: String { AppSettings.shared.profileFile("addon-manifests.json") }

    private func reload() {
        generation += 1
        accountLooksEmpty = false
        entries = AppSettings.shared[.installedAddons]
        disabled = Set(AppSettings.shared[.disabledAddons])
        manifests = DiskCache.data.load([String: AddonManifest].self, manifestFile) ?? [:]
        publish()
        noteTold()
        Task {
            await sync()
            await refreshManifests(onlyMissing: true)
        }
    }

    private func sessionChanged() {
        accountLooksEmpty = false
        if StremioAccount.shared.isSignedIn {
            Task { await sync() }
        } else if !StremioAccount.shared.isRejected {
            // Addons known only from the account leave with it; what was installed here stays.
            entries.removeAll { $0.fromAccount }
            for entry in Self.defaultEntries where !entries.contains(where: { $0.url == entry.url }) { entries.append(entry) }
            persist()
        }
    }

    private func publish() {
        addons = entries.compactMap { entry in
            guard let manifest = manifests[entry.url] ?? Self.bootstrapManifests[entry.url] else { return nil }
            return InstalledAddon(transportUrl: entry.url, manifest: manifest,
                                  flags: .init(official: entry.official, protected: entry.protected))
        }
    }

    private func persist(notify: Bool = true) {
        AppSettings.shared[.installedAddons] = entries
        if !AppSettings.shared[.addonMarks].order.isEmpty { AppSettings.shared[.addonMarks].order = entries.map(\.url) }
        let known = Set(entries.map(\.url))
        manifests = manifests.filter { known.contains($0.key) }
        DiskCache.data.save(manifestFile, manifests)
        publish()
        noteTold()
        if notify { NotificationCenter.default.post(name: .harborSourcesChanged, object: nil) }
    }

    // MARK: Queries

    func isEnabled(_ addon: InstalledAddon) -> Bool { !disabled.contains(addon.transportUrl) }
    func isInstalled(manifestURL: String) -> Bool { entries.contains { $0.url == manifestURL } }
    func isInstalled(manifestID: String) -> Bool { addons.contains { $0.manifest.id == manifestID } }
    /// Addons whose manifest has not been fetched yet (the cache was purged or the host is down).
    var pendingManifestURLs: [String] { entries.map(\.url).filter { manifests[$0] == nil && Self.bootstrapManifests[$0] == nil } }

    /// Installed and switched on, in order: the ones that are asked. One marked 18+ is never asked for a child, whatever the
    /// settings say (BUG 971). It stays installed and switched on.
    var enabledAddons: [InstalledAddon] { addons.filter { isEnabled($0) && Self.mayAsk($0) } }
    static func mayAsk(_ addon: InstalledAddon) -> Bool { !ParentalGate.isActive || !AddonCatalogIndex.isAdult(addon) }
    /// How many are switched on, asked or not.
    var enabledCount: Int { addons.filter(isEnabled).count }

    /// Enabled addons that declare `resource` for this type (and id prefix, when an id is given), in order.
    func addons(providing resource: String, type: String, id: String? = nil) -> [InstalledAddon] {
        enabledAddons.filter { StremioAddonMatch.accepts($0, resource: resource, type: type, id: id) }
    }

    /// Every catalog that can be shown as a row without user input, in addon order. Adult addons are left out unless enabled.
    var browsableCatalogs: [(addon: InstalledAddon, catalog: AddonCatalog)] {
        let showAdult = ParentalGate.includeAdult
        return enabledAddons.flatMap { addon -> [(addon: InstalledAddon, catalog: AddonCatalog)] in
            if !showAdult, addon.manifest.behaviorHints?.adult == true { return [] }
            return StremioAddonMatch.contentCatalogs(addon)
                .filter { StremioAddonMatch.requiredExtras($0) != nil }
                .map { (addon: addon, catalog: $0) }
        }
    }

    /// Catalogs that accept a search query, in addon order.
    var searchableCatalogs: [(addon: InstalledAddon, catalog: AddonCatalog)] {
        enabledAddons.flatMap { addon in
            (addon.manifest.catalogs ?? []).filter(StremioAddonMatch.isSearchable).map { (addon: addon, catalog: $0) }
        }
    }

    // MARK: Changes

    func setEnabled(_ addon: InstalledAddon, _ enabled: Bool) {
        if enabled { disabled.remove(addon.transportUrl) } else { disabled.insert(addon.transportUrl) }
        // Whoever switches it keeps it: it is theirs from then on.
        isTheirs([CloudAddons.family + CloudAddons.id(addon.transportUrl)])
        AppSettings.shared[.disabledAddons] = disabled.sorted()
        noteTold()
        NotificationCenter.default.post(name: .harborSourcesChanged, object: nil)
    }

    /// Installs from "https://…/manifest.json", a bare addon URL, a /configure page or a stremio:// link.
    /// Re-installing a URL, or a new URL for the only installed instance of the same manifest id, replaces it in place.
    /// One that comes `fromSync` replaces no other: whoever replaced it there tells that too.
    @discardableResult
    func install(manifestURL input: String, fromSync: Bool = false) async throws -> InstalledAddon {
        let url = try StremioAddonURL.manifestURL(from: input)
        let token = generation, owner = owner
        let fetched = try await Self.fetchManifest(url)
        guard token == generation else { throw CancellationError() }

        let sameIDCount = addons.filter { $0.manifest.id == fetched.manifest.id }.count
        let replacedURLs = entries.map(\.url).filter { existing in
            existing == url || (!fromSync && sameIDCount <= 1 && manifests[existing]?.id == fetched.manifest.id)
        }
        let position = entries.firstIndex { replacedURLs.contains($0.url) }
        let inherited = entries.first { replacedURLs.contains($0.url) }
        let others = replacedURLs.filter { $0 != url }
        entries.removeAll { replacedURLs.contains($0.url) }
        let entry = AddonStoreEntry(url: url, official: inherited?.official ?? false, protected: inherited?.protected ?? false)
        entries.insert(entry, at: min(position ?? entries.count, entries.count))
        manifests[url] = StremioManifestParsing.slim(fetched.manifest)
        for old in others { disabled.remove(old) }
        AppSettings.shared[.disabledAddons] = disabled.sorted()
        forgetTold(others)
        AppSettings.shared[.addonMarks].hidden.remove(AddonMarks.key(url))
        persist()

        if !fromSync {
            let row = StremioCollectionAddon(transportUrl: url, rawManifest: fetched.raw)
            lastPushSucceeded = await tell(AddonChange(kind: .added, url: url, instead: others), to: owner, row: row)
        }
        return InstalledAddon(transportUrl: url, manifest: fetched.manifest, flags: .init(official: entry.official, protected: entry.protected))
    }

    func remove(_ addon: InstalledAddon) async throws {
        guard let entry = entries.first(where: { $0.url == addon.transportUrl }) else { return }
        if entry.protected { throw AddonStoreError.protected(addon.manifest.name) }
        entries.removeAll { $0.url == addon.transportUrl }
        disabled.remove(addon.transportUrl)
        AppSettings.shared[.disabledAddons] = disabled.sorted()
        forgetTold([addon.transportUrl])
        persist()
        // By transport URL only: two installs of one manifest id are separate addons, here and in Stremio.
        lastPushSucceeded = await tell(AddonChange(kind: .removed, url: addon.transportUrl), to: owner)
    }

    /// Moves `addon` to `index` in the installed order.
    func move(_ addon: InstalledAddon, to index: Int) {
        guard let from = entries.firstIndex(where: { $0.url == addon.transportUrl }) else { return }
        let entry = entries.remove(at: from)
        entries.insert(entry, at: max(0, min(index, entries.count)))
        persist()
        tellMoved([entry.url])
    }

    func move(fromOffsets source: IndexSet, toOffset destination: Int) {
        let visible = addons.map(\.transportUrl)
        var order = visible
        let moving = source.sorted().filter { order.indices.contains($0) }.map { order[$0] }
        let target = destination - source.filter { $0 < destination }.count
        order.removeAll { moving.contains($0) }
        order.insert(contentsOf: moving, at: max(0, min(target, order.count)))
        let rank = Self.rank(order)
        // Entries without a manifest are not on screen; they keep their place after the visible ones.
        entries = entries.enumerated().sorted { a, b in
            let ra = rank[a.element.url] ?? order.count + a.offset, rb = rank[b.element.url] ?? order.count + b.offset
            return ra < rb
        }.map(\.element)
        persist()
        tellMoved(moving)
    }

    /// Each address's place. An account can list one twice; its first place counts.
    nonisolated static func rank(_ order: [String]) -> [String: Int] {
        Dictionary(order.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })
    }

    private func tellMoved(_ moved: [String]) {
        let order = entries.map(\.url)
        let changes = moved.compactMap { url in
            order.firstIndex(of: url).map { AddonChange(kind: .moved, url: url, ahead: order[..<$0].reversed(), behind: Array(order[($0 + 1)...])) }
        }
        let owner = owner
        Task { for change in changes { lastPushSucceeded = await tell(change, to: owner) } }
    }

    // MARK: Changes the account hasn't got yet

    private var account: String? {
        StremioAccount.shared.owner.flatMap { $0.email.lowercased().nilIfEmpty ?? $0.id.nilIfEmpty }
    }
    /// What this profile still has to tell the signed-in account.
    private var waiting: [AddonChange] {
        get { account.flatMap { AppSettings.shared[.waitingAddons][$0] } ?? [] }
        set {
            guard let account, newValue != waiting else { return }
            AppSettings.shared[.waitingAddons][account] = newValue.isEmpty ? nil : newValue
        }
    }

    /// Passes a person's change on to the account of `owner`. What can't be written now waits.
    private func tell(_ change: AddonChange, to owner: Owner, row: StremioCollectionAddon? = nil) async -> Bool {
        edits += 1
        guard owner.authKey != nil || StremioAccount.shared.isRejected else { return true }
        // Someone else's list by now.
        guard isStill(owner) else { return false }
        let rows = row.map { [change.url: $0] } ?? [:]
        // Signed in from another device and the account's name isn't known yet, so there is nowhere to keep it.
        guard account != nil else { return await pushToAccount(of: owner) { AddonChange.apply([change], to: $0, rows: rows) } }
        // A place picked before for the same one no longer matters.
        if change.kind == .added { wantedAgain([AddonMarks.key(change.url)]) }
        waiting = waiting.filter { change.kind != .moved || $0.kind != .moved || $0.url != change.url } + [change]
        // It goes there once the person has signed in again.
        guard owner.authKey != nil else { return false }
        return await sendWaiting(rows)
    }

    /// Added again after it was taken off or replaced here, by a person here or on another device: that removal no longer counts.
    private func wantedAgain(_ keys: Set<String>) {
        let before = waiting
        let after = AddonChange.wantedAgain(keys, before)
        if after != before { waiting = after }
    }

    private func sendWaiting(_ known: [String: StremioCollectionAddon] = [:]) async -> Bool {
        let owner = owner, account = account, all = waiting
        guard !all.isEmpty else { return true }
        var rows = known, sent: [AddonChange] = []
        for change in all {
            if change.kind == .added, rows[change.url] == nil, isInstalled(manifestURL: change.url) {
                guard let fetched = try? await Self.fetchManifest(change.url) else { continue }
                rows[change.url] = StremioCollectionAddon(transportUrl: change.url, rawManifest: fetched.raw)
            }
            sent.append(change)
        }
        let landed = await pushToAccount(of: owner) { [sent, rows] list in
            // One that was dropped while the list was on its way isn't made any more.
            let now = Dictionary(self.waiting.map { ($0.id, $0) }) { a, _ in a }
            return AddonChange.apply(sent.compactMap { now[$0.id] }, to: list, rows: rows)
        }
        guard landed else { return false }
        if isStill(owner), self.account == account { arrived(sent) }
        return sent.count == all.count
    }

    private func arrived(_ sent: [AddonChange]) {
        let ids = Set(sent.map(\.id))
        waiting = waiting.filter { !ids.contains($0.id) }
    }

    // MARK: Manifests

    /// Refetches every installed manifest (catalog lists, genres and versions change over time).
    func refreshManifests() async { await refreshManifests(onlyMissing: false) }

    private func refreshManifests(onlyMissing: Bool) async {
        let token = generation
        let urls = entries.map(\.url).filter { !onlyMissing || manifests[$0] == nil }
        guard !urls.isEmpty else { return }
        let fetched = await withTaskGroup(of: (String, AddonManifest?).self) { group -> [String: AddonManifest] in
            for url in urls {
                group.addTask { (url, try? await Self.fetchManifest(url).manifest) }
            }
            var out: [String: AddonManifest] = [:]
            for await (url, manifest) in group { if let manifest { out[url] = manifest } }
            return out
        }
        guard token == generation, !fetched.isEmpty else { return }
        var changed = false
        for (url, manifest) in fetched where entries.contains(where: { $0.url == url }) {
            let slim = StremioManifestParsing.slim(manifest)
            if manifests[url] != slim { manifests[url] = slim; changed = true }
        }
        if changed { persist() }
    }

    nonisolated static func fetchManifest(_ url: String) async throws -> (manifest: AddonManifest, raw: JSONValue) {
        let data: Data
        do {
            data = try await HTTP.data(url, headers: ["Accept": "application/json"], timeout: 15)
        } catch let failure as HTTP.Failure {
            if let code = failure.statusCode { throw AddonStoreError.manifestFetch(code) }
            throw failure
        }
        guard let raw = try? JSONDecoder().decode(JSONValue.self, from: data), raw.object != nil else {
            throw AddonStoreError.invalidManifest("Response wasn't valid JSON. The URL may not be a Stremio manifest.")
        }
        guard raw["id"]?.string?.nilIfEmpty != nil else { throw AddonStoreError.invalidManifest("Manifest is missing an `id`.") }
        guard raw["name"]?.string?.nilIfEmpty != nil else { throw AddonStoreError.invalidManifest("Manifest is missing a `name`.") }
        guard let manifest = StremioManifestParsing.manifest(from: raw) else {
            throw AddonStoreError.invalidManifest("The manifest could not be read.")
        }
        return (manifest, raw)
    }

    // MARK: Stremio account sync

    /// Pulls the account's addon collection: its order and flags win, addons installed only on this device follow it.
    func sync() async {
        guard let authKey = StremioAccount.shared.authKey else { return }
        let token = generation
        isSyncing = true
        defer { isSyncing = false }
        var asked = edits
        guard var remote = try? await StremioAPI.addonCollectionGet(authKey: authKey),
              token == generation, StremioAccount.shared.authKey == authKey else { return }
        // Changed here meanwhile: that answer is from before. Once more is enough, `waiting` covers the rest.
        if asked != edits {
            asked = edits
            guard let again = try? await StremioAPI.addonCollectionGet(authKey: authKey),
                  token == generation, StremioAccount.shared.authKey == authKey, asked == edits else { return }
            remote = again
        }
        accountLooksEmpty = remote.isEmpty
        // Without a usable add-on it says nothing: nothing is taken from it.
        guard remote.contains(where: \.isReadable) else { return }
        if let account { noteSeen(remote, of: account) }
        // What was changed here while the account was out of reach goes first.
        let late = waiting
        if !late.isEmpty {
            let there = remote.map(\.transportUrl)
            let rows = Dictionary(late.filter { isInstalled(manifestURL: $0.url) }.map { ($0.url, StremioCollectionAddon(raw: .object(["transportUrl": .string($0.url)]))) }) { a, _ in a }
            remote = AddonChange.apply(late, to: remote, rows: rows)
            if remote.map(\.transportUrl) == there { arrived(late) } else {
                Task { lastPushSucceeded = await sendWaiting() }
            }
        }

        let marks = AppSettings.shared[.addonMarks]
        remote.removeAll { !$0.isReadable || (marks.hidden.contains(AddonMarks.key($0.transportUrl)) && !isSyncBuiltIn($0.transportUrl)) }
        let remoteURLs = Set(remote.map(\.transportUrl))
        let before = entries, told = AppSettings.shared[.toldAddons], isShared = StremioAccount.shared.isShared
        var next: [AddonStoreEntry] = remote.map { addon in
            let local = before.first { $0.url == addon.transportUrl }
            return AddonStoreEntry(url: addon.transportUrl, official: addon.flags.official ?? false,
                                   protected: addon.flags.protected ?? false, fromAccount: local?.fromAccount ?? true,
                                   lent: local != nil ? local?.lent : isShared && told[CloudAddons.family + CloudAddons.id(addon.transportUrl)] == nil ? true : nil)
        }
        var listed = Set<String>()
        next = next.filter { listed.insert($0.url).inserted }
        // A device-installed addon that is not in the account stays local; one that came from the account and is gone leaves
        // this screen, but nobody is told that it was removed.
        next.append(contentsOf: before.filter { !remoteURLs.contains($0.url) && !$0.fromAccount })
        if !marks.order.isEmpty {
            let rank = Self.rank(marks.order)
            next = next.enumerated().sorted { a, b in
                (rank[a.element.url] ?? marks.order.count + a.offset) < (rank[b.element.url] ?? marks.order.count + b.offset)
            }.map(\.element)
        }
        var changed = next != before
        for addon in remote {
            guard let manifest = addon.manifest else { continue }
            let slim = StremioManifestParsing.slim(manifest)
            if manifests[addon.transportUrl] != slim { manifests[addon.transportUrl] = slim; changed = true }
        }
        entries = next
        if changed { persist() }
    }

    /// Whose list a change is for: taken when it starts, so that it can't end up in the next account's.
    private struct Owner: Equatable { var generation: Int; var authKey: String? }
    private var owner: Owner { Owner(generation: generation, authKey: StremioAccount.shared.authKey) }
    private func isStill(_ owner: Owner) -> Bool { owner == self.owner }

    private func noteSeen(_ list: [StremioCollectionAddon], of account: String) {
        var marks = AppSettings.shared[.addonMarks]
        marks.read(list.filter(\.isReadable).map(\.transportUrl), of: account)
        if marks != AppSettings.shared[.addonMarks] { AppSettings.shared[.addonMarks] = marks }
    }

    @ObservationIgnored private var lastPush: Task<Bool, Never>?

    /// Reads the account's list, makes a person's change to it and writes it back, one at a time. True when signed out (nothing to push)
    /// or when it landed. False when the list couldn't be read or had no add-on in it (which means "don't know", not "empty"), or when
    /// somebody else is signed in by now; the account is then as it was.
    private func pushToAccount(of owner: Owner, _ transform: @escaping ([StremioCollectionAddon]) -> [StremioCollectionAddon]) async -> Bool {
        guard let authKey = owner.authKey else { return true }
        let before = lastPush
        let push = Task { () -> Bool in
            _ = await before?.value
            guard isStill(owner), let current = try? await StremioAPI.addonCollectionGet(authKey: authKey), isStill(owner) else { return false }
            accountLooksEmpty = current.isEmpty
            guard current.contains(where: \.isReadable) else { return false }
            let next = transform(current), account = account
            guard next.map(\.transportUrl) != current.map(\.transportUrl) else { return true }
            guard (try? await StremioAPI.addonCollectionSet(authKey: authKey, addons: next)) != nil else { return false }
            if isStill(owner), let account {
                AppSettings.shared[.addonMarks].seen[account] = next.filter(\.isReadable).map(\.transportUrl)
            }
            return true
        }
        lastPush = push
        return await push.value
    }

    enum FillResult { case written, notEmpty, failed }

    /// Puts the add-ons of this device into an account that answers with none. Only ever after a person said yes to exactly that;
    /// an account that has add-ons by now is left as it is.
    func fillEmptyAccount() async -> FillResult {
        let owner = owner, account = account, list = entries, covered = Set(waiting.map(\.id))
        guard let authKey = owner.authKey else { return .failed }
        let pages = await withTaskGroup(of: (String, JSONValue?).self) { group in
            for entry in list { group.addTask { (entry.url, try? await Self.fetchManifest(entry.url).raw) } }
            var out: [String: JSONValue] = [:]
            for await (url, raw) in group { out[url] = raw }
            return out
        }
        let rows = list.compactMap { entry in
            pages[entry.url].map { StremioCollectionAddon(transportUrl: entry.url, rawManifest: $0, flags: .init(official: entry.official, protected: entry.protected)) }
        }
        guard isStill(owner), !rows.isEmpty else { return .failed }
        var result = FillResult.failed
        let before = lastPush
        let push = Task { () -> Bool in
            _ = await before?.value
            guard isStill(owner), let current = try? await StremioAPI.addonCollectionGet(authKey: authKey), isStill(owner) else { return false }
            accountLooksEmpty = current.isEmpty
            guard current.isEmpty else { result = .notEmpty; return false }
            guard (try? await StremioAPI.addonCollectionSet(authKey: authKey, addons: rows)) != nil else { return false }
            result = .written
            return true
        }
        lastPush = push
        _ = await push.value
        guard isStill(owner) else { return result }
        if result == .written {
            accountLooksEmpty = false
            if let account { AppSettings.shared[.addonMarks].seen[account] = rows.map(\.transportUrl) }
            // One whose page didn't answer goes in later; what was changed meanwhile too.
            let missing = list.filter { pages[$0.url] == nil }.map { AddonChange(kind: .added, url: $0.url) }
            waiting = missing + waiting.filter { !covered.contains($0.id) }
            lastPushSucceeded = await sendWaiting()
        } else if result == .notEmpty {
            await sync()
        }
        return result
    }

    /// Copies an addon that only exists on this device into the signed-in account's collection.
    func moveToAccount(_ addon: InstalledAddon) async -> Bool {
        let owner = owner
        guard owner.authKey != nil, let fetched = try? await Self.fetchManifest(addon.transportUrl), isStill(owner) else { return false }
        let pushed = StremioCollectionAddon(transportUrl: addon.transportUrl, rawManifest: fetched.raw)
        return await pushToAccount(of: owner) { remote in
            remote.contains { $0.transportUrl == addon.transportUrl } ? remote : remote + [pushed]
        }
    }

    // MARK: Sealed sync (`key|addon|<id>`, see CloudAddons)

    @ObservationIgnored private var syncInstalling: Set<String> = []
    @ObservationIgnored private var syncWaiting: [String: LinkValue] = [:]
    /// An address that couldn't be installed is tried again after a while, not on every look.
    @ObservationIgnored private var syncFailed: [String: Date] = [:]

    /// Every app has these itself, so they never travel.
    func isSyncBuiltIn(_ url: String) -> Bool {
        CloudAddons.same(url, Self.cinemetaURL) || CloudAddons.same(url, Self.openSubtitlesURL)
            || entries.contains { $0.protected && CloudAddons.same($0.url, url) }
    }
    private var syncEntries: [CloudAddons.Entry] { entries.map { CloudAddons.Entry(url: $0.url, off: disabled.contains($0.url)) } }
    var syncValues: [String: LinkValue] {
        // `entries` isn't observed; every change to it publishes `addons`.
        _ = addons
        let isShared = entries.contains { $0.lent == true } && StremioAccount.shared.isShared
        let own = entries.filter { !isShared || $0.lent != true }.map { CloudAddons.Entry(url: $0.url, off: disabled.contains($0.url)) }
        return AppSettings.shared[.toldAddons].merging(CloudAddons.values(own, builtIn: isSyncBuiltIn)) { _, now in now }
    }
    /// Known from this person's own devices, or by their own hand. `keys`: as the sync names them.
    func isTheirs(_ keys: some Sequence<String>) {
        guard entries.contains(where: { $0.lent == true }) else { return }
        let keys = Set(keys), before = entries
        for i in entries.indices where entries[i].lent == true && keys.contains(CloudAddons.family + CloudAddons.id(entries[i].url)) { entries[i].lent = nil }
        if entries != before { AppSettings.shared[.installedAddons] = entries }
    }
    /// Kept with every change, so that what goes missing later is still known.
    private func noteTold() {
        let told = syncValues
        if told != AppSettings.shared[.toldAddons] { AppSettings.shared[.toldAddons] = told }
    }
    /// Only for what a person removed, here or on another device.
    private func forgetTold(_ urls: [String]) { forgetTold(keys: urls.map { CloudAddons.family + CloudAddons.id($0) }) }
    private func forgetTold(keys: [String]) {
        var told = AppSettings.shared[.toldAddons]
        for key in keys { told[key] = nil }
        if told != AppSettings.shared[.toldAddons] { AppSettings.shared[.toldAddons] = told }
    }

    /// Addons added, removed, moved or switched off on another device. Missing ones are installed from their address first. Only for
    /// this device: that other one tells the Stremio account, and `AddonMarks` keeps the account's next answer from undoing it here.
    func applySynced(_ changes: [String: LinkValue]) {
        for (key, value) in changes where value.isNull { syncWaiting[key] = nil }
        let gone = changes.filter(\.value.isNull).map(\.key)
        forgetTold(keys: gone)
        isTheirs(changes.filter { !$0.value.isNull }.keys)
        wantedAgain(Set(changes.keys).subtracting(gone))
        var marks = AppSettings.shared[.addonMarks]
        marks.hidden.subtract(changes.keys)
        marks.hidden.formUnion(gone)
        let (list, missing) = CloudAddons.applied(changes, to: syncEntries, builtIn: isSyncBuiltIn)
        var byURL = Dictionary(entries.map { ($0.url, $0) }) { a, _ in a }
        var next = list.compactMap { byURL.removeValue(forKey: $0.url) }
        // A protected addon is never taken away.
        let kept = entries.filter { $0.protected && byURL[$0.url] != nil }
        next += kept
        let off = Set(list.filter(\.off).map(\.url))
        let switched = off != disabled
        if switched { disabled = off; AppSettings.shared[.disabledAddons] = off.sorted() }
        let isChanged = next != entries
        if isChanged {
            entries = next
            edits += 1
            marks.order = next.map(\.url)
        }
        if marks != AppSettings.shared[.addonMarks] { AppSettings.shared[.addonMarks] = marks }
        if isChanged {
            persist()
        } else if switched {
            noteTold()
            NotificationCenter.default.post(name: .harborSourcesChanged, object: nil)
        }
        for entry in missing where !syncInstalling.contains(entry.url) && (syncFailed[entry.url].map { Date().timeIntervalSince($0) > 600 } ?? true) {
            let key = CloudAddons.family + CloudAddons.id(entry.url)
            guard let value = changes[key] else { continue }
            syncInstalling.insert(entry.url)
            syncWaiting[key] = value
            let token = generation
            Task {
                let installed = try? await install(manifestURL: entry.url, fromSync: true)
                syncInstalling.remove(entry.url)
                // Someone else's profile by now: not theirs to get.
                guard token == generation else { return }
                if installed == nil { syncFailed[entry.url] = Date() }
                guard installed != nil, let wanted = syncWaiting.removeValue(forKey: key) else { return }
                applySynced([key: wanted])
            }
        }
    }
}
