// Vendored from Subling (ios/Subling/Runtime/StorageStore.swift); see Harbor/Subling/README.md. Changes are marked "Harbor:".
import Foundation

/// The extension's `chrome.storage` (local, sync, session) of one profile (Harbor: Subling has one for the whole app): the engine, the
/// Watch browser's content scripts, the extension pages and the native screens all read and write
/// this one store. Values are kept as the JSON text JavaScript wrote, so nothing is lost or
/// reformatted on the way. `local` and `sync` are saved to a file in Application Support a moment
/// after each change; `session` lives while the app runs.
///
/// A saved file that can't be read is never written over: one that can't be decoded is kept aside
/// (`subling-storage.unreadable-<time>.json`), and one that can't be opened yet (its data protection
/// before the first unlock) is read again before the next save, with this session's changes on top.
@MainActor
final class StorageStore {
    static let areas = ["local", "sync", "session"]

    /// area → key → JSON text
    private(set) var data: [String: [String: String]] = ["local": [:], "sync": [:], "session": [:]]
    /// Called after every change with the area and the keys that changed.
    var observers: [(String, Set<String>) -> Void] = []

    private let fileURL: URL
    private var saveTask: Task<Void, Never>?
    private let ephemeral: Bool
    /// Harbor: whose words these are. Fixed, so a save after a switch still goes to its own person.
    let space: ProfileSpace
    private let secrets: SublingSecrets
    /// Harbor: let go of. Nothing is written any more, because a newer store may have the same file.
    private var closed = false
    /// Harbor: this person's copy of the words everybody shared couldn't be made yet.
    private var waitsForSplit = false
    /// The saved file exists but couldn't be opened: not written until it has been read.
    private(set) var loadPending = false
    /// Keys changed while `loadPending` (area → keys), laid over the file once it is read.
    private var touched: [String: Set<String>] = [:]

    init(space: ProfileSpace = .current, fileURL: URL? = nil, ephemeral: Bool = false, secrets: SublingSecrets = .keychain) {
        self.space = space
        self.secrets = secrets
        self.fileURL = fileURL ?? SublingFiles.url(for: space)
        self.ephemeral = ephemeral
        guard !ephemeral else { return }
        waitsForSplit = fileURL == nil && !SublingFiles.splitOnce()
        guard !waitsForSplit else { loadPending = true; takeSignIn(); return }
        switch Self.read(self.fileURL) {
        case .loaded(let saved): for a in ["local", "sync"] { data[a] = saved[a] ?? [:] }
        case .missing: break
        case .unopenable: loadPending = true
        case .undecodable: setAside()
        }
        takeSignIn()
    }

    // Harbor: Subling's GitHub sign-in (`local.syncConfig`) lives in the Keychain, not in the file (SublingSignIn.swift).
    /// The Keychain copy is known, so a missing sign-in in memory means signed out.
    private var signInKnown = false

    private func takeSignIn() {
        guard !ephemeral, !signInKnown else { return }
        switch secrets.read(SublingSignIn.account(space)) {
        case .unreadable: return
        case .value(let text):
            if data["local"]?[SublingSignIn.storageKey] == nil { data["local", default: [:]][SublingSignIn.storageKey] = text }
        case .none: break
        }
        signInKnown = true
    }

    private enum ReadResult {
        case loaded([String: [String: String]]), missing, unopenable, undecodable
    }

    private static func read(_ url: URL) -> ReadResult {
        guard FileManager.default.fileExists(atPath: url.path) else { return .missing }
        guard let raw = try? Data(contentsOf: url) else { return .unopenable }
        guard let saved = try? JSONDecoder().decode([String: [String: String]].self, from: raw) else { return .undecodable }
        return .loaded(saved)
    }

    /// Keeps a file that can't be decoded next to the new one instead of replacing it.
    private func setAside() {
        let stamp = Int(Date().timeIntervalSince1970)
        let name = fileURL.deletingPathExtension().lastPathComponent + ".unreadable-\(stamp)." + fileURL.pathExtension
        try? FileManager.default.moveItem(at: fileURL, to: fileURL.deletingLastPathComponent().appendingPathComponent(name))
    }

    /// Reads the file that couldn't be opened at start, keeping what changed since on top.
    /// False while it still can't be read.
    private func finishLoading() -> Bool {
        guard loadPending else { return true }
        if waitsForSplit {
            guard SublingFiles.splitOnce() else { return false }
            waitsForSplit = false
        }
        let saved: [String: [String: String]]
        switch Self.read(fileURL) {
        case .unopenable: return false
        case .loaded(let s): saved = s
        case .missing: saved = [:]
        case .undecodable:
            setAside()
            saved = [:]
        }
        loadPending = false
        // Harbor: the sign-in from the Keychain isn't in the file.
        var file = saved
        if signInKnown, file["local"]?[SublingSignIn.storageKey] == nil, let held = data["local"]?[SublingSignIn.storageKey] {
            file["local", default: [:]][SublingSignIn.storageKey] = held
        }
        let changed = touched
        touched = [:]
        for a in ["local", "sync"] {
            var merged = file[a] ?? [:]
            for k in changed[a] ?? [] { merged[k] = data[a]?[k] }
            let before = data[a] ?? [:]
            data[a] = merged
            let keys = Set(before.keys).union(merged.keys).filter { before[$0] != merged[$0] }
            if !keys.isEmpty { for o in observers { o(a, keys) } }
        }
        return true
    }

    // MARK: reads

    func text(_ area: String, _ key: String) -> String? { data[area]?[key] }

    func value(_ area: String, _ key: String) -> JSONValue? {
        guard let t = data[area]?[key] else { return nil }
        return try? JSONValue.parse(Data(t.utf8))
    }

    func keys(_ area: String) -> [String] { Array((data[area] ?? [:]).keys) }

    /// `{ "key": <value>, … }` for these keys (all when nil), as JSON text.
    func getJSON(_ area: String, keys: [String]?) -> String {
        let a = data[area] ?? [:]
        let list = keys ?? Array(a.keys)
        var parts: [String] = []
        parts.reserveCapacity(list.count)
        for k in list { if let v = a[k] { parts.append(Self.quote(k) + ":" + v) } }
        return "{" + parts.joined(separator: ",") + "}"
    }

    // MARK: writes (each returns the onChanged payload as JSON text, or nil when nothing changed)

    func set(_ area: String, items: [String: String]) -> String? {
        guard Self.areas.contains(area) else { return nil }
        var a = data[area] ?? [:]
        var changes: [String] = []
        var keys = Set<String>()
        for (k, v) in items {
            let old = a[k]
            if old == v { continue }
            a[k] = v
            keys.insert(k)
            changes.append(Self.quote(k) + ":{" + (old.map { "\"oldValue\":" + $0 + "," } ?? "") + "\"newValue\":" + v + "}")
        }
        guard !changes.isEmpty else { return nil }
        data[area] = a
        didChange(area, keys)
        return "{" + changes.joined(separator: ",") + "}"
    }

    func remove(_ area: String, keys list: [String]) -> String? {
        guard var a = data[area] else { return nil }
        var changes: [String] = []
        var keys = Set<String>()
        for k in list {
            guard let old = a.removeValue(forKey: k) else { continue }
            keys.insert(k)
            changes.append(Self.quote(k) + ":{\"oldValue\":" + old + "}")
        }
        guard !changes.isEmpty else { return nil }
        data[area] = a
        didChange(area, keys)
        return "{" + changes.joined(separator: ",") + "}"
    }

    func clear(_ area: String) -> String? { remove(area, keys: keys(area)) }

    private func didChange(_ area: String, _ keys: Set<String>) {
        if loadPending, area != "session" { touched[area, default: []].formUnion(keys) }
        if area != "session" { scheduleSave() }
        for o in observers { o(area, keys) }
    }

    // MARK: saving

    private func scheduleSave() {
        guard !ephemeral, !closed else { return }
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(700))
            guard !Task.isCancelled else { return }
            self?.save()
        }
    }

    /// Writes now (the app is going to the background).
    func save() {
        guard !ephemeral, !closed else { return }
        saveTask?.cancel()
        saveTask = nil
        guard finishLoading() else { return }
        takeSignIn()
        var local = data["local"] ?? [:]
        // Harbor: the sign-in goes to the Keychain; only if the Keychain can't take it does it stay in the file, as before.
        if signInKnown, secrets.write(SublingSignIn.account(space), local[SublingSignIn.storageKey]) { local[SublingSignIn.storageKey] = nil }
        let snapshot = ["local": local, "sync": data["sync"] ?? [:]]
        let url = fileURL
        guard let out = try? JSONEncoder().encode(snapshot) else { return }
        try? out.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Harbor: the last save, for a person who is no longer watching.
    func close() {
        save()
        closed = true
        observers = []
    }

    static func quote(_ s: String) -> String {
        var out = "\""
        out.reserveCapacity(s.utf8.count + 2)
        for u in s.unicodeScalars {
            switch u {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case "\u{2028}": out += "\\u2028"
            case "\u{2029}": out += "\\u2029"
            default:
                if u.value < 0x20 { out += String(format: "\\u%04x", u.value) } else { out.unicodeScalars.append(u) }
            }
        }
        return out + "\""
    }
}
