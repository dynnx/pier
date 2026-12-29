import Foundation

/// A restore only adds, it never takes anything away: what was removed since the backup comes back, what was added since
/// stays, and of something in both the newer one stays as it is. Settings with one value go back to what the backup says.
@MainActor
enum BackupAdding {
    /// Removals and skips. What a backup says about those is ignored.
    static let ignored: Set<String> = ["home.dismissedEpisodes", "live.reminders.skipped", "live.recordings.skipped", "books.removedLibraries",
                                       "anilist.hidden", "browse.queueSnoozed", "manga.removals"]

    /// When it happens, and what this Apple TV knows was taken off (`manga.removals`).
    struct Moment {
        var now: Date
        var person = ""
        var removals = LibraryRemovals([:])
        /// Taken off since, what comes back is an act of now. Otherwise it keeps its time: a newer place elsewhere still wins.
        @MainActor func back(_ list: LibraryTitle.List, _ id: String, _ at: Date) -> Date {
            removals.isGone(list, MangaShelf.names(id), at: MangaShelf.milliseconds(at)) ? now : at
        }
    }
    /// Nil when what the backup has can't be read.
    private typealias Join = (_ backup: Data, _ here: Data?, _ moment: Moment) -> Data?
    private struct Box<V: Codable>: Codable { var v: V }

    /// What is to be stored under a name: `backup` joined with what is `here`. Nil to leave everything as it is: a list that can't
    /// be read (damaged, or from a version that wrote it another way) never takes the place of the one here (BUG 139).
    static func joined(_ name: String, _ backup: Data, here: Data?, _ moment: Moment) -> Data? {
        guard let join = joins[name] else {
            // Cleared once, before the backup was made: that takes no key or address away that is here now (BUG 144).
            return isTyped(name) && value(String.self, backup)?.isEmpty == true && here.flatMap { value(String.self, $0) }?.isEmpty == false ? nil : backup
        }
        return join(backup, here, moment)
    }

    /// Keys, addresses and names somebody typed in. Elsewhere an empty text is a choice, like the normal color.
    private static func isTyped(_ name: String) -> Bool {
        name.hasPrefix("keys.") || name.hasPrefix("debrid.")
            || ["streams.remoteServerUrl", "metadata.posterBaseURL", "together.relayURL", "anilist.clientId", "mal.clientId", "letterboxd.username"].contains(name)
    }

    private static let joins: [String: Join] = Dictionary(uniqueKeysWithValues: [
        list(.mangaFollows, \.id, back: { $0.followedAt = $1.back(.follow, $0.id, $0.followedAt ?? .distantPast) }),
        list(.mangaProgress, \.id, at: \.updatedAt, back: { $0.updatedAt = $1.back(.reading, $0.id, $0.updatedAt) }),
        list(.mangaBookmarks, \.id),
        list(.mangaServers, \.id),
        list(.mangaExtensions, \.id),
        list(.bookShelf, \.id, at: \.place.updatedAt),
        list(.ownServers, \.id),
        list(.foreignAddons, \.id),
        list(.videoSites, \.id),
        list(.iptvPlaylists, \.id),
        list(.iptvFavorites, \.id),
        list(.iptvChannelStats, \.id, at: \.lastAt),
        list(.liveReminders, \.id),
        list(.liveReminderRules, \.id),
        list(.livePlannedRecordings, \.id),
        list(.liveRecordingRules, \.id),
        list(.sportsReminders, \.id),
        list(.sportsEsportsTeams, \.id),
        list(.streamCustomFilters, \.id),
        list(.playerShowPrefs, \.id),
        list(.playSourceMemory, \.titleID),
        list(.sublingPresets, { $0.target + "|" + $0.native }),
        list(.customThemes, { (try? JSONDecoder().decode(PortableTheme.self, from: $0))?.id ?? $0.base64EncodedString() }),
        list(.sportsLiveAlerts, { $0 }),
        list(.sportsEsportsTitles, { $0 }),
        list(.mangaWebtoons, { $0 }),
        list(.iptvPinnedChannels, { $0 }),
        list(.iptvPinnedGroups, { $0 }),
        map(.mangaLinks),
        map(.mangaCoverHeaders),
        map(.mangaTitleLanguages),
        map(.mangaLayouts),
        map(.comicDirections),
        map(.mangaReadingLog) { max($0, $1) },
        map(.mangaReadRuns, both: runs),
        whole(.sportsFavorites) { old, here in
            // Teams and leagues are followed one by one; the rest are settings.
            var all = old
            all.teams = here.teams + old.teams.filter { team in !here.teams.contains { $0.uid == team.uid } }
            all.leagues = here.leagues + old.leagues.filter { !here.leagues.contains($0) }
            all.personalized = old.personalized || here.personalized
            return all
        },
        ("lists", lists),
        (SettingKey<[AddonStoreEntry]>.installedAddons.name, addons),
    ])

    // MARK: Add-ons

    /// As it is in a backup: with the id its manifest has, so another address of the same add-on is known again.
    private struct Addon: Codable { var url: String, official: Bool, protected: Bool, fromAccount: Bool, id: String? }
    private static func ids(_ person: String) -> [String: String] {
        (DiskCache.data.load([String: AddonManifest].self, "\(person)-addon-manifests.json") ?? [:]).mapValues(\.id)
    }
    /// What goes into a backup for a name.
    static func written(_ name: String, _ text: String, _ person: String) -> String {
        guard name == SettingKey<[AddonStoreEntry]>.installedAddons.name, var all = value([Addon].self, Data(text.utf8)) else { return text }
        let ids = ids(person)
        for n in all.indices { all[n].id = ids[all[n].url] }
        return data(all).flatMap { String(data: $0, encoding: .utf8) } ?? text
    }

    /// One that has another address by now keeps that. What comes back is this Apple TV's own, so an account without it doesn't take it along.
    private static func addons(_ backup: Data, _ here: Data?, _ moment: Moment) -> Data? {
        guard let old = value([Addon].self, backup) else { return nil }
        var all = here.flatMap { value([AddonStoreEntry].self, $0) } ?? AddonStore.defaultEntries
        let ids = ids(moment.person), olds = Set(old.map(\.url)), known = Set(all.map(\.url))
        func name(_ url: String, _ id: String?) -> String? { id.map { "\($0) \(URL(string: url)?.host ?? "")" } }
        let moved = Set(all.filter { !olds.contains($0.url) }.compactMap { name($0.url, ids[$0.url]) })
        for one in old where !known.contains(one.url) && name(one.url, one.id).map(moved.contains) != true {
            all.append(AddonStoreEntry(url: one.url, official: one.official, protected: one.protected))
        }
        return data(all)
    }

    /// An add-on that came back stays: what took it off before, here or on another device, no longer counts.
    static func keepAddons(_ person: String, since before: [AddonStoreEntry]) {
        let settings = AppSettings.shared, known = Set(before.map(\.url))
        let back = Set(settings.value(.installedAddons, of: person).map(\.url).filter { !known.contains($0) }.map(AddonMarks.key))
        guard !back.isEmpty else { return }
        var marks = settings.value(.addonMarks, of: person)
        marks.hidden.subtract(back)
        settings.set(.addonMarks, marks, of: person)
        let waiting = settings.value(.waitingAddons, of: person).mapValues { AddonChange.wantedAgain(back, $0) }
        settings.set(.waitingAddons, waiting.filter { !$0.value.isEmpty }, of: person)
    }

    /// What is here stays in its order and what comes back follows. `at`: when something last changed, for what is in both.
    /// `back`: gives what comes back its time.
    private static func list<T: Codable>(_ key: SettingKey<[T]>, _ id: @escaping (T) -> String, at: ((T) -> Date)? = nil,
                                         back: @escaping (inout T, Moment) -> Void = { _, _ in }) -> (String, Join) {
        (key.name, { backup, here, moment in
            guard let old = value([T].self, backup) else { return nil }
            var all = here.flatMap { value([T].self, $0) } ?? []
            let places = Dictionary(all.enumerated().map { (id($1), $0) }) { first, _ in first }
            var known = Set(places.keys)
            for var one in old {
                if let place = places[id(one)] {
                    if let at, at(one) > at(all[place]) { all[place] = one }
                } else if known.insert(id(one)).inserted {
                    back(&one, moment)
                    all.append(one)
                }
            }
            return data(all)
        })
    }

    private static func map<T: Codable>(_ key: SettingKey<[String: T]>, both: @escaping (_ old: T, _ here: T) -> T = { $1 }) -> (String, Join) {
        whole(key) { old, here in here.merging(old) { both($1, $0) } }
    }

    private static func whole<T: Codable>(_ key: SettingKey<T>, _ join: @escaping (_ old: T, _ here: T) -> T) -> (String, Join) {
        (key.name, { backup, here, _ in
            guard let old = value(T.self, backup) else { return nil }
            guard let here = here.flatMap({ value(T.self, $0) }) else { return backup }
            return data(join(old, here))
        })
    }

    /// Chapters read in either are read.
    private static func runs(_ old: MangaReadRuns, _ here: MangaReadRuns) -> MangaReadRuns {
        var all = here
        all.runs = (old.runs + here.runs).filter { $0.count == 2 }.sorted { $0[0] < $1[0] }.reduce(into: []) { out, run in
            if let last = out.last, run[0] <= last[1] { out[out.count - 1][1] = max(last[1], run[1]) } else { out.append(run) }
        }.suffix(MangaReadRuns.most)
        all.changed = max(old.changed, here.changed)
        return all
    }

    private static func lists(_ backup: Data, _ here: Data?, _ moment: Moment) -> Data? {
        func read(_ data: Data) -> [CustomList]? { let coder = JSONDecoder(); return (try? coder.decode([CustomList].self, from: data)) ?? data.unpacked.flatMap { try? coder.decode([CustomList].self, from: $0) } }
        guard let old = read(backup) else { return nil }
        guard var all = here.flatMap(read) else { return backup }
        for one in old {
            guard let place = all.firstIndex(where: { $0.id == one.id }) else {
                all.append(one)
                all[all.count - 1].updatedAt = moment.now
                continue
            }
            let back = one.items.filter { !all[place].contains($0) }
            guard !back.isEmpty || one.updatedAt > all[place].updatedAt else { continue }
            if one.updatedAt > all[place].updatedAt { all[place].name = one.name }
            all[place].items += back
            all[place].updatedAt = back.isEmpty ? one.updatedAt : moment.now
        }
        return try? JSONEncoder().encode(all)
    }

    private static func value<T: Codable>(_ type: T.Type, _ data: Data) -> T? { (try? JSONDecoder().decode(Box<T>.self, from: data))?.v }
    private static func data<T: Codable>(_ value: T) -> Data? { try? JSONEncoder().encode(Box(v: value)) }
}
