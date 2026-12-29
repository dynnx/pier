import Foundation
import Observation

/// A named list the viewer made. Titles are stored whole, so a list draws without any lookup.
struct CustomList: Codable, Hashable, Identifiable {
    var id: String = UUID().uuidString.lowercased()
    var name: String
    /// Most recently added first.
    var items: [MediaItem] = []
    var createdAt: Date = Date()
    var updatedAt: Date = Date()

    func contains(_ item: MediaItem) -> Bool { items.contains { CustomList.same($0, item) } }

    /// The same title under any of its ids (a TMDB row may carry "tmdb:603" where the detail page has "tt0133093").
    static func same(_ a: MediaItem, _ b: MediaItem) -> Bool {
        if a.id == b.id { return true }
        if let x = a.imdbID, let y = b.imdbID { return x == y }
        if let x = a.tmdbID, let y = b.tmdbID { return x == y && (a.type == .movie) == (b.type == .movie) }
        return false
    }
}

/// How long lists get into the settings. Every title of every profile is always there: what gives way when room is short is what can be
/// loaded again, one step at a time, first in the longest list, whichever profile it belongs to (BUG 201, 727).
enum ListShelf {
    /// 1: everything. 2: without the synopsis. 3: what it is, what it is called and its picture. 4: without the picture. 5: without the name.
    static let steps = 2...5
    /// Shorter lists travel whole, so what they are called and look like stays.
    static let short = 200

    static func thin(_ list: CustomList, _ step: Int) -> CustomList {
        guard step > 1 else { return list }
        var copy = list
        copy.items = list.items.map { step == 2 ? without($0) : bare($0, list.items.count > short ? step : 3) }
        return copy
    }
    private static func without(_ item: MediaItem) -> MediaItem {
        var item = item
        item.overview = nil
        return item
    }
    /// What says who may see it, and which addon knows it, isn't loaded again by its id, so that stays.
    private static func bare(_ item: MediaItem, _ step: Int) -> MediaItem {
        var new = MediaItem(id: item.id, type: item.type, title: step < 5 ? item.title : "", poster: step < 4 ? item.poster : nil,
                            genres: item.genres, certification: item.certification, sourceAddon: item.sourceAddon)
        // `whole` knows the ones that are in the id.
        (new.imdbID, new.tmdbID) = (new.imdbID == item.imdbID ? nil : item.imdbID, new.tmdbID == item.tmdbID ? nil : item.tmdbID)
        (new.kitsuID, new.malID) = (new.kitsuID == item.kitsuID ? nil : item.kitsuID, new.malID == item.malID ? nil : item.malID)
        return new
    }
    static func whole(_ list: CustomList) -> CustomList {
        var copy = list
        for n in copy.items.indices {
            let item = copy.items[n], new = MediaItem(id: item.id, type: item.type, title: "")
            if item.imdbID == nil { copy.items[n].imdbID = new.imdbID }
            if item.tmdbID == nil { copy.items[n].tmdbID = new.tmdbID }
            if item.kitsuID == nil { copy.items[n].kitsuID = new.kitsuID }
            if item.malID == nil { copy.items[n].malID = new.malID }
        }
        return copy
    }

    /// Fills what `lists` lack from another copy. Which titles there are is only up to `lists`.
    static func filled(_ lists: [CustomList], from copy: [CustomList]?) -> [CustomList] {
        guard let copy, copy != lists else { return lists }
        let known = Dictionary(copy.map { list in (list.id, Dictionary(list.items.map { ($0.id, $0) }) { a, _ in a }) }) { a, _ in a }
        return lists.map { list in
            guard let rows = known[list.id] else { return list }
            var out = list
            for (n, item) in list.items.enumerated() {
                guard let row = rows[item.id], item.title.isEmpty || row.title == item.title, item.poster == nil || row.poster == item.poster else { continue }
                out.items[n] = row
            }
            return out
        }
    }
    static func lacks(_ item: MediaItem) -> Bool { item.title.isEmpty || item.poster == nil }

    /// The names inside are always in the same order. Left to itself the encoder may change that from one time to the next, and the same
    /// lists then packed into 499,300 bytes or into 500,400: a full Apple TV refused a title and took it at the next press.
    static func encode(_ lists: [CustomList]) -> Data? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return try? encoder.encode(lists)
    }
    private static func packed(_ lists: [CustomList]) -> Data? {
        encode(lists).map { $0.count > 2000 ? $0.packed : $0 }
    }

    /// The lists at the steps that were found before, by their ids.
    static func packed(_ lists: [CustomList], _ steps: [String: Int]) -> Data? { packed(lists.map { thin($0, steps[$0.id] ?? 1) }) }

    /// How much a list takes at a step. Most lists are the same as the last time.
    @MainActor private static var sizes: [Int: Int] = [:]

    /// The lists of several profiles, by the name of their setting, made to fit together, and the step of each. Nil when there is no room
    /// for all their titles.
    @MainActor static func fit(_ all: [String: [CustomList]], room: Int) -> (data: [String: Data], steps: [String: [Int]])? {
        var steps = all.mapValues { [Int](repeating: 1, count: $0.count) }
        let names = all.mapValues { $0.map(\.hashValue) }
        if sizes.count > 2000 { sizes = [:] }
        func size(_ key: String, _ n: Int, _ step: Int) -> Int {
            var name = Hasher()
            name.combine(names[key]![n])
            name.combine(step)
            let id = name.finalize()
            if let known = sizes[id] { return known }
            let size = packed([thin(all[key]![n], step)])?.count ?? 0
            sizes[id] = size
            return size
        }
        let slots = all.flatMap { row in row.value.indices.map { (key: row.key, n: $0, length: row.value[$0].items.count) } }
            .sorted { ($0.length, $1.key, $1.n) > ($1.length, $0.key, $0.n) }
        var going = Self.steps.flatMap { step in slots.map { (slot: $0, step: step) } }[...]
        // Lists packed together take a little less than each by itself, so this looks again at what really came out.
        var total = slots.reduce(0) { $0 + size($1.key, $1.n, 1) }, goal = room
        while true {
            while total > goal, let next = going.popFirst() {
                total += size(next.slot.key, next.slot.n, next.step) - size(next.slot.key, next.slot.n, next.step - 1)
                steps[next.slot.key]![next.slot.n] = next.step
            }
            var out: [String: Data] = [:]
            for (key, lists) in all {
                guard let data = packed(zip(lists, steps[key]!).map { thin($0, $1) }) else { return nil }
                out[key] = data
            }
            let real = out.reduce(0) { $0 + $1.value.count }
            if real <= room { return (out, steps) }
            if going.isEmpty { return nil }
            goal = min(goal, total) - max(1, real - room)
        }
    }
}

/// The active profile's custom lists, kept per profile in UserDefaults (with a copy in the data cache);
/// lists are small, so every change is written at once.
@MainActor
@Observable
final class CustomListsStore {
    static let shared = CustomListsStore()
    static let defaultName = "New list"

    /// Most recently created first.
    private(set) var lists: [CustomList] = []
    /// The last title wasn't put on its list: there is no room for it.
    var isFull = false
    /// Lists that have more titles on other devices than there is room for here.
    private(set) var partial: Set<String> = []
    /// How many titles were taken out of the lists here since the app was opened: there may be room for more of the others.
    @ObservationIgnored private(set) var freed = 0
    @ObservationIgnored private var file = ""
    @ObservationIgnored private var asked: Set<String> = []
    /// How far each list of `file` was made smaller the last time.
    @ObservationIgnored private var steps: (file: String, of: [String: Int])?

    private init() {
        NotificationCenter.default.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.reload() }
        }
        settleOldCopies()
        reload()
    }

    /// UserDefaults survives tvOS clearing the Caches folder (the data cache does not), so it is the source of truth;
    /// the data-cache file is kept as a second copy, for what was left out here, and as the place lists made before this change are read from.
    var defaultsKey: String { "customLists.\(file)" }

    /// Set by versions that had the lists only in the data cache when they were too long for UserDefaults.
    nonisolated static let tooLong = ".tooLong"
    /// Lists that may lack titles, because such a cache was emptied. Said once for each.
    nonisolated static let mayLack = ".mayLack"
    nonisolated static let inPart = ".inPart"

    /// The lists of a deleted profile: in the settings, with their marks and what was set aside, and the copy in the data cache.
    nonisolated static func forget(profile: String) {
        let file = "\(profile)-custom-lists.json", key = "customLists.\(file)"
        for name in [key, key + tooLong, key + mayLack, key + inPart, AppSettings.aside + key] { UserDefaults.standard.removeObject(forKey: name) }
        DiskCache.data.remove(file)
        Task { @MainActor in shared.freed += LinkSync.listMax }
    }

    func reload() {
        file = AppSettings.shared.profileFile("custom-lists.json")
        let defaults = UserDefaults.standard, copy = DiskCache.data.load([CustomList].self, file)
        partial = Set(defaults.stringArray(forKey: defaultsKey + Self.inPart) ?? [])
        isFull = false
        if defaults.bool(forKey: defaultsKey + Self.tooLong) {
            if let copy { lists = copy; _ = keep(copy, adds: false); return }
            isLost(defaultsKey)
        }
        if let data = defaults.data(forKey: defaultsKey) {
            if let stored = Self.read(data) { lists = ListShelf.filled(stored, from: copy); return }
            AppSettings.shared.setAside(defaultsKey)
        } else {
            // Gone: what the sync knows of them was taken off by nobody (BUG 615). A new profile has nothing in its book.
            AppSettings.shared.noteLost(defaultsKey)
        }
        lists = copy ?? []
        _ = keep(lists, adds: false)
    }

    // MARK: Room

    /// Takes over `new`, the settings first and the cache second. False when there is no room for what it adds; then nothing changed.
    private func keep(_ new: [CustomList], adds: Bool) -> Bool {
        guard !file.isEmpty else { lists = new; return true }
        let defaults = UserDefaults.standard, mark = defaultsKey + Self.tooLong
        if let all = fitted(new) {
            for (key, data) in all { defaults.set(data, forKey: key) }
            defaults.removeObject(forKey: mark)
        } else {
            guard !adds else { return false }
            // Fewer titles than before, and still too many: the room went to something else.
            let least = ListShelf.encode(new.map { ListShelf.thin($0, 5) })?.packed
            if !defaults.bool(forKey: mark), let least { defaults.set(least, forKey: defaultsKey) }
        }
        DiskCache.data.save(file, new)
        if !adds { freed += max(0, lists.reduce(0) { $0 + $1.items.count } - new.reduce(0) { $0 + $1.items.count }) }
        lists = new
        return true
    }

    /// What to store so that `new` has room: alone, or with the lists of the others made smaller.
    private func fitted(_ new: [CustomList]) -> [String: Data]? {
        let room = Self.room(besides: [defaultsKey])
        if let steps, steps.file == file {
            // Room was short already: as before, if that is enough, without going through everybody's lists again.
            if let data = ListShelf.packed(new, steps.of), data.count < room { return [defaultsKey: data] }
        } else if new.reduce(0, { $0 + $1.items.count }) < 10_000, let data = Self.stored(new, room: room) { return [defaultsKey: data] }
        var all = [defaultsKey: new]
        for (key, data) in Self.everyones() where key != defaultsKey {
            guard let theirs = Self.read(data) else { continue }
            let file = String(key.dropFirst(HarborBackup.listsPrefix.count)), copy = DiskCache.data.load([CustomList].self, file)
            // Only the cache has them all.
            if UserDefaults.standard.bool(forKey: key + Self.tooLong) { continue }
            if copy == nil { DiskCache.data.save(file, theirs) }
            all[key] = theirs
        }
        guard let fit = ListShelf.fit(all, room: Self.room(besides: Set(all.keys))) else { return nil }
        steps = (file, Dictionary(zip(new.map(\.id), fit.steps[defaultsKey]!)) { a, _ in a })
        return fit.data
    }

    private static func settings() -> [String: Any] { UserDefaults.standard.persistentDomain(forName: Bundle.main.bundleIdentifier ?? "") ?? [:] }
    private static func everyones() -> [String: Data] { settings().compactMapValues { $0 as? Data }.filter { $0.key.hasPrefix(HarborBackup.listsPrefix) } }

    /// tvOS closes an app with 1 MB of settings. This much is for the lists, of everybody on this Apple TV together.
    nonisolated static let largest = 500_000
    /// And this much for everything, so that lists don't grow into what the rest needs.
    nonisolated static let most = 900_000
    private static func room(besides keys: Set<String>) -> Int {
        let all = settings(), isList = { (name: String) in name.hasPrefix(HarborBackup.listsPrefix) }
        let theirs = all.reduce(0) { isList($1.key) && !keys.contains($1.key) ? $0 + (($1.value as? Data)?.count ?? 0) : $0 }
        let rest = (try? PropertyListSerialization.data(fromPropertyList: all.filter { !isList($0.key) }, format: .binary, options: 0))?.count ?? 0
        return min(largest, most - rest) - theirs
    }
    /// Long lists are packed, and the longest go without their synopses. Short ones stay as every version can read them.
    nonisolated static func stored(_ lists: [CustomList], room: Int) -> Data? {
        guard var data = ListShelf.encode(lists) else { return nil }
        if data.count > 100_000 { data = data.packed }
        if data.count > 100_000 { data = ListShelf.encode(lists.map { ListShelf.thin($0, 2) })?.packed ?? data }
        return data.count < room ? data : nil
    }
    nonisolated static func read(_ data: Data) -> [CustomList]? {
        ((try? JSONDecoder().decode([CustomList].self, from: data)) ?? data.unpacked.flatMap { try? JSONDecoder().decode([CustomList].self, from: $0) })?.map(ListShelf.whole)
    }

    /// Lists that an older version had only in the cache, of everybody here: they go into the settings while they are still there.
    func settleOldCopies() {
        let defaults = UserDefaults.standard, opened = "customLists." + AppSettings.shared.profileFile("custom-lists.json")
        for name in Self.settings().keys.sorted() where name.hasPrefix(HarborBackup.listsPrefix) && name.hasSuffix(Self.tooLong) && defaults.bool(forKey: name) {
            let key = String(name.dropLast(Self.tooLong.count))
            // The open one follows in `reload`.
            guard key != opened else { continue }
            file = String(key.dropFirst(HarborBackup.listsPrefix.count))
            if let copy = DiskCache.data.load([CustomList].self, file) { _ = keep(copy, adds: false) } else { isLost(key) }
        }
        lists = []
    }
    /// The only whole copy is gone. What UserDefaults has is older, and the sync knows what came after it.
    private func isLost(_ key: String) {
        let defaults = UserDefaults.standard
        defaults.removeObject(forKey: key + Self.tooLong)
        AppSettings.shared.noteLost(key)
        if let ids = defaults.data(forKey: key).flatMap(Self.read)?.map(\.id), !ids.isEmpty { defaults.set(ids, forKey: key + Self.mayLack) }
    }

    /// True once for each list that may lack titles because an earlier version had no room for them. `isSynced`: the other devices bring them back.
    func takeMayLack(_ listID: String, isSynced: Bool) -> Bool {
        let defaults = UserDefaults.standard, name = defaultsKey + Self.mayLack
        guard let ids = defaults.stringArray(forKey: name) else { return false }
        let rest = isSynced ? [] : ids.filter { $0 != listID }
        if rest.isEmpty { defaults.removeObject(forKey: name) } else if rest != ids { defaults.set(rest, forKey: name) }
        return !isSynced && ids.contains(listID)
    }

    private func isInPart(_ listID: String, _ isIt: Bool) {
        guard partial.contains(listID) != isIt else { return }
        if isIt { partial.insert(listID) } else { partial.remove(listID) }
        let name = defaultsKey + Self.inPart
        if partial.isEmpty { UserDefaults.standard.removeObject(forKey: name) } else { UserDefaults.standard.set(partial.sorted(), forKey: name) }
    }

    // MARK: What was left out

    /// What was left out for lack of room is known again. Nobody changed anything.
    func fill(_ listID: String, _ row: (String) -> MediaItem?) {
        guard let index = lists.firstIndex(where: { $0.id.lowercased() == listID.lowercased() }) else { return }
        var list = lists[index]
        for (n, item) in list.items.enumerated() where ListShelf.lacks(item) {
            guard let new = row(item.id) else { continue }
            if item.title.isEmpty { list.items[n].title = new.title }
            if item.poster == nil { list.items[n].poster = new.poster }
        }
        guard list != lists[index] else { return }
        var new = lists
        new[index] = list
        _ = keep(new, adds: false)
    }

    /// Looks up the titles of a list that nobody here can name any more, as a title's page does. None is taken off for not being found.
    func lookUp(_ listID: String) async {
        let kept = file
        while !Task.isCancelled, file == kept, let items = list(listID)?.items.filter({ $0.title.isEmpty && !asked.contains($0.id) }).prefix(40), !items.isEmpty {
            let found = await IntegrationHydrator.hydrate(Array(items), requirePoster: false)
            guard !Task.isCancelled, file == kept else { return }
            asked.formUnion(items.map(\.id))
            let rows = Dictionary(found.map { ($0.id, $0) }) { a, _ in a }
            fill(listID) { rows[$0] }
        }
    }

    /// Everything about the lists under a name, for the backup.
    nonisolated static func whole(_ key: String) -> [CustomList]? {
        let copy = DiskCache.data.load([CustomList].self, String(key.dropFirst(HarborBackup.listsPrefix.count)))
        if UserDefaults.standard.bool(forKey: key + tooLong), let copy { return copy }
        return UserDefaults.standard.data(forKey: key).flatMap(read).map { ListShelf.filled($0, from: copy) }
    }

    // MARK: Changes

    /// False when there was no room for it.
    @discardableResult private func update(_ listID: String, adds: Bool = false, _ change: (inout CustomList) -> Void) -> Bool {
        guard let index = lists.firstIndex(where: { $0.id == listID }) else { return true }
        var new = lists
        change(&new[index])
        new[index].updatedAt = Date()
        isFull = !keep(new, adds: adds)
        return !isFull
    }

    static let fullLine = "Your lists are full on this Apple TV. Take something off to add more."
    static let partLine = "This Apple TV can't show all of this list. The rest is on your other devices."
    static let lackLine = "Some titles in this list may be missing. An earlier version of Pier ran out of room for them."

    // MARK: Queries

    func list(_ id: String) -> CustomList? { lists.first { $0.id == id } }
    func contains(_ item: MediaItem, in listID: String) -> Bool { list(listID)?.contains(item) ?? false }
    func lists(containing item: MediaItem) -> [CustomList] { lists.filter { $0.contains(item) } }

    /// A name that is not taken yet ("Favourites", "Favourites 2" …). Blank input becomes "New list".
    func availableName(_ raw: String, excluding listID: String? = nil) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let base = trimmed.isEmpty ? Self.defaultName : trimmed
        let taken = Set(lists.filter { $0.id != listID }.map { $0.name.lowercased() })
        guard taken.contains(base.lowercased()) else { return base }
        var number = 2
        while taken.contains("\(base) \(number)".lowercased()) { number += 1 }
        return "\(base) \(number)"
    }

    // MARK: Lists

    /// Without room there is no list either (`isFull`).
    @discardableResult
    func create(name: String, adding item: MediaItem? = nil) -> CustomList {
        var list = CustomList(name: availableName(name))
        if let item { list.items.append(Self.stored(item)) }
        isFull = !keep([list] + lists, adds: true)
        return list
    }

    /// A blank name keeps the current one.
    func rename(_ listID: String, to name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let final = availableName(trimmed, excluding: listID)
        update(listID) { $0.name = final }
    }

    func delete(_ listID: String) {
        guard lists.contains(where: { $0.id == listID }) else { return }
        isInPart(listID, false)
        isFull = false
        _ = keep(lists.filter { $0.id != listID }, adds: false)
    }

    /// A list as a linked iPhone or the account has it, or nil when it was deleted there. When there isn't room for all that is new,
    /// as much as fits; the rest is on the other devices, and is unknown here, not taken off.
    func adopt(_ listID: String, _ change: CustomList?) {
        let held = list(listID)
        guard change != held else { return }
        guard let change else { isInPart(listID, false); _ = keep(lists.filter { $0.id != listID }, adds: false); return }
        let had = Set(held?.items.map(\.id) ?? []), fresh = change.items.filter { !had.contains($0.id) }.map(\.id)
        func with(_ count: Int) -> [CustomList] {
            var part = change
            if count < fresh.count { let out = Set(fresh[count...]); part.items.removeAll { out.contains($0.id) } }
            var new = lists
            if let index = new.firstIndex(where: { $0.id == listID }) { new[index] = part } else { new.insert(part, at: 0) }
            return new
        }
        if keep(with(fresh.count), adds: !fresh.isEmpty) { return isInPart(listID, false) }
        var (low, high) = (0, fresh.count)
        while high - low > max(1, fresh.count / 64) {
            let middle = (low + high) / 2
            if fitted(with(middle)) == nil { high = middle } else { low = middle }
        }
        _ = keep(with(low), adds: false)
        isInPart(listID, true)
    }

    // MARK: Titles

    /// A Top 10 position belongs to the row the card came from, not to the title.
    private static func stored(_ item: MediaItem) -> MediaItem {
        var copy = item
        copy.rank = nil
        return copy
    }

    func add(_ item: MediaItem, to listID: String) {
        update(listID, adds: true) { list in
            guard !list.contains(item) else { return }
            list.items.insert(Self.stored(item), at: 0)
        }
    }

    func remove(_ item: MediaItem, from listID: String) {
        update(listID) { list in list.items.removeAll { CustomList.same($0, item) } }
    }

    /// Adds the title when it is missing and removes it otherwise. True when it ended up in the list.
    @discardableResult
    func toggle(_ item: MediaItem, in listID: String) -> Bool {
        if contains(item, in: listID) {
            remove(item, from: listID)
            return false
        }
        add(item, to: listID)
        return !isFull
    }
}
