import CryptoKit
import Foundation

/// Everything kept the same on this Apple TV and paired iPhones, one line each.
///
/// To add a setting, add a line to `lines`: `setting("pref|name", .someKey)` for a Bool in `AppSettings`,
/// `.toggle(key, start:read:write:)` for a switch kept elsewhere, `.one(key, start:read:write:)` for anything else. `read`
/// gives the value, `write` takes one from another device (`.null`: back to how it started) and `start` is what it is before
/// anyone touched it. The same key goes into LinkSyncTable.swift in Harbor for iPhone and src/lib/tv-link/sync-lines.ts.
/// Nothing else is needed: changes in an `@Observable` store are noticed by themselves, and a key an app has no line for
/// passes through it untouched.
@MainActor
enum LinkSyncTable {
    /// `held` gives what is remembered under a key, for lines that share a value with something this app doesn't have.
    static func lines(held: @escaping (String) -> LinkValue?, playlists: LinkPlaylistKeys) -> [LinkLine] {
        var all: [LinkLine] = [
            setting("pref|skipIntro", .playerAutoSkipIntro),
            setting("pref|skipRecap", .playerAutoSkipRecap),
            setting("pref|skipCredits", .playerAutoSkipCredits),
            // Continue Watching follows at once.
            .toggle("pref|skipFiller", start: false, read: { AppSettings.shared[.skipFiller] }, write: {
                guard AppSettings.shared[.skipFiller] != $0 else { return }
                AppSettings.shared[.skipFiller] = $0
                LibraryStore.shared.changed()
            }).fed(by: .skipFiller),
            setting("pref|autoPlayNext", .playerAutoplayNext),
            setting("pref|subtitlesOff", .playerSubtitlesOffByDefault),
            setting("pref|keepSameSource", .playKeepSource),
            setting("pref|hideSpoilers", .blurUnwatchedEpisodes),
            // True hides them, as on the iPhone (`hideCamRips`).
            setting("pref|hideCinema", .streamHideCinemaRecordings),
            .one("pref|holdSpeed", start: .number(2), read: { .number(AppSettings.shared[.playerHoldSpeed]) },
                 write: { v in if let x = v.isNull ? 2 : v.number, (1...4).contains(x) { AppSettings.shared[.playerHoldSpeed] = x } }).fed(by: .playerHoldSpeed),
            quality("pref|minQuality", .streamMinQuality),
            quality("pref|maxQuality", .streamMaxQuality),
            sublingLanguages(),
            setting("pref|sublingSoundMatch", .sublingSoundMatch),
            languages("pref|audioLanguages", .audioLanguages),
            MyLanguages.line(read: { AppSettings.shared.isChosen(.myLanguages) ? AppSettings.shared[.myLanguages] : nil }, write: { new in
                guard let new else { return AppSettings.shared.reset(.myLanguages) }
                if !AppSettings.shared.isChosen(.myLanguages) || AppSettings.shared[.myLanguages] != new { AppSettings.shared[.myLanguages] = new }
            }).fed(by: .myLanguages),
            languages("pref|subtitleLanguages", .subtitleLanguages),
            .toggle("sports.only", start: false, read: { sports.onlyMyTeams }, write: { if sports.onlyMyTeams != $0 { sports.onlyMyTeams = $0 } }).fed(by: .sportsFavorites),
            .toggle("sports.hideScores", start: false, read: { SportsSettings.shared.hidesScores },
                    write: { if SportsSettings.shared.hidesScores != $0 { SportsSettings.shared.hidesScores = $0 } }).fed(by: .sportsHidesScores),
            // Two of the web apps' own settings, kept here only so they travel on (KEYS.md).
            setting("set|web|cwLiveTv", .homeCwLiveTv),
            setting("set|web|sportsScoreAlerts", .sportsScoreAlerts),
        ]
        all += sportsLines
        all += mangaLines
        all += liveLines(held, playlists)
        all += titleLines
        all += themeLines
        // After the theme, which brings an accent of its own.
        all += CloudSettings.lines
        return all
    }

    // MARK: Settings

    private static func setting(_ key: String, _ name: SettingKey<Bool>) -> LinkLine {
        .toggle(key, start: name.defaultValue, read: { AppSettings.shared[name] }, write: { if AppSettings.shared[name] != $0 { AppSettings.shared[name] = $0 } }).fed(by: name)
    }

    private static let qualities: [(shared: String, here: StreamResolution)] = [("2160", .uhd), ("1080", .p1080), ("720", .p720)]
    private static func quality(_ key: String, _ name: SettingKey<String>) -> LinkLine {
        .one(key, start: .string(""), read: {
            // A limit the others don't have, such as 480p, stays here.
            let own = AppSettings.shared[name]
            return own.isEmpty ? .string("") : qualities.first { $0.here.rawValue == own }.map { .string($0.shared) }
        }, write: { v in
            guard let shared = v.isNull ? "" : v.string else { return }
            let own = qualities.first { $0.shared == shared }?.here.rawValue ?? ""
            guard shared.isEmpty || !own.isEmpty, AppSettings.shared[name] != own else { return }
            AppSettings.shared[name] = own
        }).fed(by: name)
    }

    /// Subling's pair in use and the saved pairs, as one value so a pair never arrives half changed:
    /// `{target, native, presets: [{target, native}]}`, Subling's language codes. Same in every Pier app and in Subling itself.
    private static func sublingLanguages() -> LinkLine {
        func code(_ v: LinkValue?) -> String? {
            guard let c = v?.string, (2...12).contains(c.count), c.allSatisfy({ $0.isASCII && ($0.isLetter || $0 == "-") }) else { return nil }
            return c
        }
        func pair(_ v: LinkValue?) -> SublingPreset? {
            guard let o = v?.object, let t = code(o["target"]), let n = code(o["native"]) else { return nil }
            return SublingPreset(target: t, native: n)
        }
        func value(_ p: SublingPreset) -> LinkValue { .object(["target": .string(p.target), "native": .string(p.native)]) }
        let start = LinkValue.object(["target": .string(SettingKey.sublingTarget.defaultValue), "native": .string(SettingKey.sublingNative.defaultValue), "presets": .array([])])
        return .one("pref|sublingLanguages", start: start, read: {
            let s = AppSettings.shared
            return .object(["target": .string(s[.sublingTarget]), "native": .string(s[.sublingNative]), "presets": .array(s[.sublingPresets].map(value))])
        }, write: { v in
            let s = AppSettings.shared
            if v.isNull { return }
            guard let used = pair(v), let list = v.object?["presets"]?.array, list.count <= 50 else { return }
            let presets = list.compactMap(pair)
            guard presets.count == list.count else { return }
            if s[.sublingPresets] != presets { s[.sublingPresets] = presets }
            guard used.target != s[.sublingTarget] || used.native != s[.sublingNative] else { return }
            s[.sublingTarget] = used.target
            s[.sublingNative] = used.native
            // Subling's own sync must take these on, not put its older ones back.
            SublingSync.shared.languagesChosen()
            Task { try? await SublingSync.shared.agreeOnLanguages() }
        }).fed(by: [SettingKey<String>.sublingTarget.name, SettingKey<String>.sublingNative.name, SettingKey<[SublingPreset]>.sublingPresets.name])
    }

    private static func languages(_ key: String, _ name: SettingKey<[String]>) -> LinkLine {
        // Older versions refuse a list with a region in it, so that stays here.
        func value(_ codes: [String]) -> LinkValue { .array(MyLanguages.short(codes).map(LinkValue.string)) }
        return .one(key, start: value(name.defaultValue), read: { value(AppSettings.shared[name]) }, write: { v in
            if v.isNull { AppSettings.shared[name] = name.defaultValue; return }
            guard let sent = v.array?.compactMap(\.string) else { return }
            let codes = sent.filter { (2...3).contains($0.count) && $0.allSatisfy { $0.isASCII && $0.isLowercase } }
            guard codes.count == sent.count, codes.count <= 20 else { return }
            let own = AppSettings.shared[name]
            // An iPhone keeps one language where this keeps several: the first changes, the rest stay behind it.
            let next = codes.count == 1 ? MyLanguages.long(codes, had: own) + own.filter { LanguageBook.base($0) != codes[0] } : MyLanguages.long(codes, had: own)
            if next != own { AppSettings.shared[name] = next }
        }).fed(by: name)
    }

    static func tail(_ key: String) -> String { key.firstIndex(of: "|").map { String(key[key.index(after: $0)...]) } ?? "" }
    private static func parts(_ key: String) -> (String, String) { let t = tail(key); return (t.firstIndex(of: "|").map { String(t[..<$0]) } ?? t, tail(t)) }

    // MARK: Sports

    private static var sports: SportsFavoritesStore { .shared }

    private static var sportsLines: [LinkLine] {
        var all: [LinkLine] = [
            .toggle("sports.chosen", start: false, read: { sports.favorites.chosen == true }, write: { if $0 { sports.adopt { $0.chosen = true } } }).fed(by: .sportsFavorites),
            LinkLine(key: "team|", read: {
                Dictionary(sports.favorites.teams.map { t in
                    ("team|\(t.leagueKey)|\(t.id)", .object(["id": .string(t.id), "leagueKey": .string(t.leagueKey), "group": .string(t.group), "name": .string(t.name),
                                                             "abbr": .string(t.abbr), "logo": .string(LinkValue.string(t.logo).badge)]))
                }) { $1 }
            }, write: { changes in
                sports.adopt { favorites in
                    for (key, value) in changes.sorted(by: { $0.key < $1.key }) {
                        let held = favorites.teams.firstIndex { "team|\($0.leagueKey)|\($0.id)" == key }
                        if value.isNull { if let held { favorites.teams.remove(at: held) }; continue }
                        guard held == nil, let id = value["id"]?.text(60), let league = value["leagueKey"]?.text(60).flatMap(SportsLeagueCatalog.league(key:)),
                              let name = value["name"]?.text(120) else { continue }
                        favorites.teams.append(SportsTeam(id: id, leagueKey: league.key, group: league.group, name: name, abbr: value["abbr"]?.text(20) ?? "",
                                                          logo: value["logo"]?.badge ?? ""))
                    }
                }
            }, mark: { .array([$0["leagueKey"] ?? .null, $0["id"] ?? .null]) }).fed(by: .sportsFavorites),
            LinkLine(key: "league|", read: {
                // The starter leagues are not a choice, so they are not sent as one.
                guard sports.favorites.personalized else { return [:] }
                return Dictionary(sports.favorites.leagues.enumerated().map { ("league|" + $1, .object(["n": .number(Double($0))])) }) { $1 }
            }, write: { changes in
                let added = changes.filter { !$0.value.isNull }.sorted { ($0.value["n"]?.number ?? 0, $0.key) < ($1.value["n"]?.number ?? 0, $1.key) }.map { tail($0.key) }
                sports.adopt { favorites in
                    let before = favorites.personalized ? favorites.leagues : []
                    var next = before.filter { changes["league|" + $0]?.isNull != true }
                    next += added.filter { !next.contains($0) && SportsLeagueCatalog.league(key: $0) != nil }
                    guard next != before else { return }
                    favorites.leagues = next
                    favorites.personalized = true
                    favorites.chosen = true
                }
            }, mark: { _ in .number(1) }).fed(by: .sportsFavorites),
            LinkLine(key: "esports|", read: {
                Dictionary(SportsEsportsStore.shared.teams.map { t in
                    ("esports|\(t.title.rawValue)|\(t.key)", .object(["game": .string(t.title.rawValue), "id": .string(t.teamID), "name": .string(t.name),
                                                                      "logo": .string(LinkValue.string(t.logo ?? "").badge)]))
                }) { $1 }
            }, write: { changes in
                let store = SportsEsportsStore.shared
                for (key, value) in changes {
                    let held = store.teams.first { "esports|\($0.title.rawValue)|\($0.key)" == key }
                    if value.isNull { if let held { store.toggle(held) }; continue }
                    guard held == nil, let title = SportsEsportsTitle(rawValue: parts(key).0), let name = value["name"]?.text(120) else { continue }
                    store.toggle(SportsEsportsClub(title: title, teamID: value["id"]?.text(80) ?? "", name: name, logo: value["logo"]?.badge.nilIfEmpty))
                }
            }, mark: { _ in .number(1) }).fed(by: .sportsEsportsTeams),
        ]
        for row in SportsPageRow.allCases {
            all.append(.toggle("sports.hidden|" + row.rawValue, start: SportsPageRow.hiddenAtFirst.contains(row.rawValue),
                               read: { !sports.shows(row) }, write: { if sports.shows(row) == $0 { sports.set(row, shown: !$0) } }).fed(by: .sportsFavorites))
        }
        return all
    }

    // MARK: Manga

    private static var mangaLines: [LinkLine] {
        [
            .one("manga.pref|language", start: .string("en"), read: { .string(AppSettings.shared[.mangaChapterLanguage]) }, write: { v in
                guard let code = v.isNull ? "en" : v.string, (2...6).contains(code.count), code.allSatisfy({ $0.isASCII && ($0.isLetter || $0 == "-") }) else { return }
                if AppSettings.shared[.mangaChapterLanguage] != code { AppSettings.shared[.mangaChapterLanguage] = code }
            }).fed(by: .mangaChapterLanguage),
            setting("manga.pref|autoNext", .mangaAutoNextChapter),
            setting("manga.pref|rtl", .mangaReaderRTL),
            setting("manga.pref|dataSaver", .mangaDataSaver),
            LinkLine(key: "manga.layout|", read: {
                Dictionary(uniqueKeysWithValues: AppSettings.shared[.mangaLayouts].filter { $0.key.hasPrefix("a:") }.map {
                    ("manga.layout|" + $0.key, .object(["mode": .string($0.value)]))
                })
            }, write: { changes in
                var picks = AppSettings.shared[.mangaLayouts]
                for (key, value) in changes where tail(key).hasPrefix("a:") {
                    picks[tail(key)] = value["mode"]?.string.flatMap(MangaReaderMode.init(rawValue:))?.rawValue
                }
                if picks != AppSettings.shared[.mangaLayouts] { AppSettings.shared[.mangaLayouts] = picks }
            }, mark: { $0["mode"] ?? .null }).fed(by: .mangaLayouts),
        ]
    }

    // MARK: Live TV

    /// What makes the same playlist on two devices one.
    static var playlistIdentities: [(id: String, identity: String?)] {
        IPTVStore.shared.sources.map { list in
            (list.id, list.xtream.map { LinkPlaylist.identity(address: $0.server, user: $0.username) } ?? LinkPlaylist.identity(address: list.url))
        }
    }

    static func channelKey(_ channel: IPTVChannel) -> String {
        if let id = channel.xtreamStreamID { return "x:" + id }
        if let id = channel.tvgID, !id.isEmpty { return "t:" + id }
        return "n:" + channel.name.trimmingCharacters(in: .whitespaces).lowercased()
    }

    /// Group names of a playlist, which can hold a hundred thousand channels: gathered once for each time it loads.
    private static var groupNames: [String: (count: Int, last: String, names: Set<String>)] = [:]
    private static func groups(of list: String) -> Set<String> {
        let channels = IPTVStore.shared.liveChannels(of: list), last = channels.last?.id ?? ""
        if let known = groupNames[list], known.count == channels.count, known.last == last { return known.names }
        let names = Set(channels.compactMap(\.group))
        groupNames[list] = (channels.count, last, names)
        return names
    }

    private static func liveLines(_ held: @escaping (String) -> LinkValue?, _ playlists: LinkPlaylistKeys) -> [LinkLine] {
        var live: IPTVStore { .shared }
        func keys() -> [String: String]? { playlists.keys(playlistIdentities) }
        func lists(_ key: String) -> [String] { (keys() ?? [:]).filter { $0.value == parts(key).0 }.keys.sorted() }
        return [
            LinkLine(key: "live.fav|", read: {
                guard let keys = keys() else { return nil }
                return Dictionary(live.favorites.compactMap { favorite -> (String, LinkValue)? in
                    let channel = favorite.channel
                    return keys[channel.playlistID].map { ("live.fav|\($0)|\(channelKey(channel))", .object(["name": .string(channel.name)])) }
                }) { a, _ in a }
            }, write: { changes in
                for (key, value) in changes {
                    let channel = parts(key).1
                    for list in lists(key) {
                        let held = live.favorites.map(\.channel).filter { $0.playlistID == list && channelKey($0) == channel }
                        if value.isNull { held.forEach(live.toggleFavorite); continue }
                        if !held.isEmpty { break }
                        let all = live.liveChannels(of: list), same = all.filter { channelKey($0) == channel }, name = value["name"]?.string ?? ""
                        guard let found = same.first(where: { $0.name == name }) ?? same.first ?? (name.isEmpty ? nil : all.first { $0.name == name }) else { continue }
                        if !live.isFavorite(found) { live.toggleFavorite(found) }
                        break
                    }
                }
            }, mark: { _ in .number(1) }, retry: true, away: { lists($0).isEmpty }).fed(by: .iptvFavorites),
            // This app hides and pins a group by its name, whichever playlist it is in.
            LinkLine(key: "live.group|", read: {
                guard let keys = keys() else { return nil }
                _ = live.lineup.groups.count
                var out: LinkLine.Values = [:]
                for list in live.sources {
                    guard let key = keys[list.id] else { continue }
                    // What can't be seen yet is neither hidden nor shown.
                    guard live.hasLoaded(list.id) else { return nil }
                    for group in groups(of: list.id) {
                        let hidden = live.isGroupHidden(group), pinned = live.pinnedGroups.contains(group)
                        if hidden || pinned { out["live.group|\(key)|\(group)"] = .object(["hidden": .bool(hidden), "pinned": .bool(pinned)]) }
                    }
                }
                return out
            }, write: { changes in
                for (key, value) in changes where !lists(key).isEmpty {
                    let group = parts(key).1, hidden = value["hidden"]?.bool == true, pinned = value["pinned"]?.bool == true && !hidden
                    guard !group.isEmpty else { continue }
                    // Either one undoes the other, so the one that goes comes first.
                    if live.isGroupHidden(group), !hidden { live.toggleGroupHidden(group) }
                    if live.pinnedGroups.contains(group), !pinned { live.toggleGroupPinned(group) }
                    if !live.isGroupHidden(group), hidden { live.toggleGroupHidden(group) }
                    if !live.pinnedGroups.contains(group), pinned { live.toggleGroupPinned(group) }
                }
            }, retry: true, away: { lists($0).isEmpty }).fed(by: [SettingKey<[String]>.iptvPinnedGroups.name, SettingKey<[String]>.iptvHiddenGroups.name]),
        ]
    }

    // MARK: Lists, the watchlist and Continue Watching

    private static func isTitle(_ id: String) -> Bool { !id.isEmpty && id.count <= 200 && !id.contains { $0 == "|" || $0.isWhitespace } }
    private static func type(_ type: MediaType) -> LinkValue { .string(type == .movie ? "movie" : "series") }
    private static func poster(_ url: URL?) -> LinkValue { .string(LinkValue.poster(url?.absoluteString) ?? "") }
    private static func item(_ id: String, _ value: LinkValue, _ name: String) -> MediaItem {
        let type: MediaType = value["type"]?.string != "series" ? .movie : StremioLibraryIDs.isAnime(id) ? .anime : .series
        return MediaItem(id: id, type: type, title: name, poster: value["poster"]?.poster.flatMap(URL.init(string:)))
    }
    private static func milliseconds(_ date: Date?) -> Double? { date.map { ($0.timeIntervalSince1970 * 1000).rounded() } }

    private static var isHandingBack = false
    /// After the saved library was lost: what the book has and the library doesn't is handed back, and not reported as
    /// taken off. What the account changed later than it was noted here is the account's: a title taken off on another
    /// device meanwhile stays off, and the next look tells it.
    static func handBackLibrary(_ book: LinkBook) {
        let library = LibraryStore.shared
        // Another profile was just opened and its library not yet: this book says nothing about the one that is still there.
        guard library.isLost, !library.isWaitingForAccount, library.file == AppSettings.shared.profileFile("stremio-library.json") else { return }
        let table = LinkTable(titleLines), here = Set(table.lines.flatMap { $0.key == "list|" ? [] : ($0.read() ?? [:]).keys.map { $0 } })
        // A large book only had a note of these, and the library that had the rest is gone.
        let unknown = Set(book.items.filter { $0.value.v == LinkBook.inStore && !here.contains($0.key) }.keys.map(LinkHold.named))
        var again: [String: LinkItem] = [:]
        for (key, item) in book.items where key.hasPrefix("watchlist|") || key.hasPrefix("watch|") {
            let record = library.mirror.items[parts(key).0]
            // Came in while the account hadn't answered, so nothing was done with it yet.
            if library.missed.contains(key) { again[key] = item; continue }
            // Taken off, and back only because the copy is older or the account never heard of it: off it stays.
            // An episode before one that isn't known any more is the best place there is.
            guard !item.v.isNull || (here.contains(key) && !book.isAside(key) && !unknown.contains(LinkHold.named(key))) else { continue }
            if let record, milliseconds(record.modified) ?? .infinity > item.at { continue }
            // A large book was stored without what only the library had. It comes in again from whoever has it.
            if item.v == LinkBook.inStore { if !here.contains(key) { book.forget(key) }; continue }
            again[key] = item
        }
        (library.isLost, library.missed) = (false, [])
        for (key, item) in again where !item.v.isNull { book.marks[key] = nil }
        // What was taken off elsewhere is told first: handing something over settles the rest as known.
        // A place the account brought back counts from when it was watched, as in every look.
        let before = book.items
        isHandingBack = true
        LinkSync.look(book, table, now: LinkSync.now)
        isHandingBack = false
        dateWatching(book, before: before)
        for key in again.keys { (book.items[key], book.marks[key]) = (nil, nil) }
        LinkSync.merge(book, table, again, now: LinkSync.now)
    }

    /// A place counts from the moment it was watched, not from when this app came round to noting it: the next episode
    /// may only be found days later, and must not pass for newer than what was watched elsewhere in between.
    /// `before`: what the book held before this look. An episode follows the one the book had for the title.
    static func dateWatching(_ book: LinkBook, before: [String: LinkItem]) {
        let library = LibraryStore.shared
        for (key, item) in book.items where key.hasPrefix("watch|") && before[key] != item {
            let id = parts(key).0
            guard let state = library.mirror.items[id]?.state, let last = milliseconds(state.lastWatchedDate) else { continue }
            let known = before.filter { $0.key == key || ($0.key.hasPrefix("watch|\(id)|") && !$0.value.v.isNull) }.map(\.value.at).max() ?? 0
            let cleared = [library.mirror.dismissed[id], library.mirror.unticked?[id], state.videoID.flatMap { library.mirror.unticked?[$0] }].compactMap { $0 }.max() ?? 0
            let at = max(last, cleared, known + 1)
            if at < item.at { book.items[key] = LinkItem(at: at, v: item.v, byHand: item.byHand) }
        }
    }

    private static var titleLines: [LinkLine] {
        var library: LibraryStore { .shared }
        func row(_ item: MediaItem) -> LinkValue {
            .object(["id": .string(item.id), "type": type(item.type), "name": .string(item.title), "poster": poster(item.poster)])
        }
        return [
            LinkLine(key: "list|", read: {
                Dictionary(CustomListsStore.shared.lists.map { list in
                    let rows = list.items.filter { isTitle($0.id) }.prefix(LinkSync.listMax).map(row), count = LinkSync.listCount(rows)
                    var value: [String: LinkValue] = ["name": .string(list.name), "items": .array(Array(rows.prefix(count)))]
                    if count < rows.count { value["more"] = .bool(true) }
                    return ("list|" + list.id.lowercased(), .object(value))
                }) { $1 }
            }, write: { changes in
                let store = CustomListsStore.shared
                for (key, value) in changes {
                    let held = store.lists.first { $0.id.lowercased() == tail(key) }
                    if value.isNull { if let held { store.adopt(held.id, nil) }; continue }
                    guard let name = value["name"]?.text(120), let rows = value["items"]?.array else { continue }
                    var list = held ?? CustomList(id: tail(key), name: name)
                    list.name = name
                    let sent: [MediaItem] = rows.prefix(LinkSync.listMax).compactMap { row in
                        guard let id = row["id"]?.text(200), isTitle(id) else { return nil }
                        return held?.items.first { $0.id == id } ?? item(id, row, row["name"]?.text(200) ?? "")
                    }
                    list.items = LinkSync.list(sent, held: held?.items ?? [], went: LinkSync.listCount((held?.items ?? []).prefix(LinkSync.listMax).map(row)),
                                               been: LinkSync.went(key), cut: rows.count >= LinkSync.listMax || value["more"]?.bool == true, off: LinkSync.takenOff(value), id: \.id)
                    if list != held { list.updatedAt = Date() }
                    store.adopt(list.id, list)
                }
            }, whole: { key in
                CustomListsStore.shared.lists.first { $0.id.lowercased() == tail(key) }.map { list in
                    let items = list.items.filter { isTitle($0.id) }
                    return LinkWhole(name: list.name, ids: items.map(\.id)) { Dictionary(items.map { ($0.id, row($0)) }) { a, _ in a } }
                }
            }, place: { key, new in
                let store = CustomListsStore.shared, held = store.lists.first { $0.id.lowercased() == tail(key) }
                var list = held ?? CustomList(id: tail(key), name: new.name)
                if list.name != new.name || held == nil, let name = LinkValue.string(new.name).text(120) { list.name = name }
                list.items = new.items(list.items, id: \.id) { id, row in isTitle(id) ? item(id, row, row["name"]?.text(200) ?? "") : nil }
                if list != held { list.updatedAt = Date() }
                store.adopt(list.id, list)
            }, freed: { CustomListsStore.shared.freed }, takesBare: true, fill: { key, row in
                CustomListsStore.shared.fill(tail(key)) { id in row(id).map { item(id, $0, $0["name"]?.text(200) ?? "") } }
            }).joined { key in CustomListsStore.shared.lists.first { $0.id.lowercased() == tail(key) }.map { Set($0.items.map(\.id)) } }
                .fed(by: [CustomListsStore.shared.defaultsKey]),
            OwnChannelBook.line("channel|", read: { OwnChannelShelf.book }, write: { OwnChannelShelf.book = $0 }).fed(by: .ownChannels),
            LinkLine(key: "watchlist|", read: {
                guard !library.isWaitingForAccount else { return nil }
                let lent = library.lent
                return Dictionary(library.own.watchlist.filter { isTitle($0.id) && !lent.contains($0.id) && [.movie, .series, .anime].contains($0.type) }.map {
                    ("watchlist|" + $0.id, .object(["type": type($0.type), "name": .string($0.title), "poster": poster($0.poster)]))
                }) { a, _ in a }
            }, write: { changes in
                guard !library.isWaitingForAccount else { library.missed.formUnion(changes.keys); return }
                library.isTheirs(changes.filter { !$0.value.isNull }.map { tail($0.key) })
                for (key, value) in changes {
                    let id = tail(key), name = value["name"]?.text(200)
                    guard isTitle(id), value.isNull || name != nil, (library.mirror.items[id]?.isBookmarked == true) == value.isNull else { continue }
                    let title = library.mirror.items[id]?.mediaItem ?? item(id, value, name ?? "")
                    if value.isNull { library.remove(title, by: .device) } else { library.add(title, at: LinkSync.moment(key), by: .device) }
                }
            }, mark: { _ in .number(1) }, when: { milliseconds(library.mirror.items[tail($0)]?.created) }, again: { library.mirror.chosen?[tail($0)] },
            // A title taken off keeps its record. Without one the library itself is another: signed out, or lost.
            // Held back, it is still here.
            away: { library.mirror.isAnother == true || library.mirror.items[tail($0)] == nil || library.lent.contains(tail($0)) }, byHand: true,
            // By hand, or in Stremio. Off in any other way, nobody took it off.
            said: { library.mirror.takenOff?.contains(tail($0)) == true ? nil : library.mirror.gone?[$0] ?? 0 }),
            LinkLine(key: "watch|", read: {
                guard !library.isWaitingForAccount else { places = []; return nil }
                let told = library.toldPlaces
                places = Set(told.map { "watch|\($0.item.id)|\($0.episodeID ?? $0.item.id)" })
                return Dictionary(told.prefix(100).compactMap { entry -> (String, LinkValue)? in
                    let id = entry.item.id, video = entry.episodeID ?? id, next = entry.isUpNext || entry.duration <= 0
                    guard isTitle(id), !video.contains("|") else { return nil }
                    var row: [String: LinkValue] = ["type": type(entry.item.type), "name": .string(entry.item.title), "poster": poster(entry.item.poster),
                                                    "position": .number(next ? 0 : entry.position.rounded()), "duration": .number(next ? 0 : entry.duration.rounded())]
                    // Ready to start, after the one before it was finished.
                    if next { row["next"] = .bool(true) }
                    return ("watch|\(id)|\(video)", .object(row))
                }) { a, _ in a }
            }, write: { changes in
                guard !library.isWaitingForAccount else { library.missed.formUnion(changes.keys); return }
                // Titles another device took off, by record id, with the time that was noted here. The next episode was
                // watched, or came up, before that time, and may only arrive with a later sync.
                @MainActor enum TakenOff { static var at: [String: Double] = [:] }
                // The next episode comes with the one before it taken off; that goes first.
                for (key, value) in changes.sorted(by: { $0.value.isNull && !$1.value.isNull }) {
                    let (id, video) = parts(key)
                    // The title on screen keeps its place until it is closed.
                    guard isTitle(id), !video.isEmpty else { continue }
                    if PlayerPresenter.shared.current?.item.map(library.recordID(for:)) == id { waitingForPlayer.insert(key); continue }
                    let held = library.own.continueWatching.first { $0.item.id == id }
                    // When it was watched over there. Stamping it "now" let old places beat newer ones from
                    // Stremio, moved cards to the front and brought dismissed ones back after every sign-in.
                    let watchedAt = LinkSync.moment(key) ?? LinkSync.now
                    let record = library.mirror.items[id]
                    // Watched here later than that: this device's place stays.
                    let isOlder = record?.state.lastWatchedDate.map { $0.timeIntervalSince1970 * 1000 >= watchedAt } ?? false, isLent = library.lentPlaces.contains(id)
                    if isOlder, !isLent { continue }
                    // Taken off Continue Watching here after it was watched there.
                    if let dismissed = library.mirror.dismissed[id], dismissed >= watchedAt, dismissed != TakenOff.at[id] { continue }
                    if value.isNull {
                        // Taken off by hand: whichever episode it is at. Also where somebody else who uses the account is: it leaves this
                        // person's list, not theirs or the account.
                        let isSeries = LinkSync.takesSeries(key)
                        if isLent { library.dropOwnPlace(id, video: isSeries ? nil : video, at: watchedAt) }
                        if !isOlder, let held, (held.episodeID ?? id) == video || isSeries {
                            library.dismissFromContinueWatching(item: held.item, by: .device)
                            TakenOff.at[id] = library.mirror.dismissed[id]
                        } else if !isOlder, held == nil, isSeries, StremioAccount.shared.isShared {
                            // The account may only say later where the other one was before this.
                            library.mirror.dismissed[id] = watchedAt; TakenOff.at[id] = watchedAt
                            library.scheduleSave()
                        }
                        continue
                    }
                    let next = value["next"]?.bool == true, position = value["position"]?.number ?? -1, duration = value["duration"]?.number ?? 0
                    guard let name = value["name"]?.text(200), next || (position >= 0 && duration > 0 && position <= duration && duration < 360_000) else { continue }
                    // The other one who uses this account watched it later. What is told is where this person is.
                    if isOlder { library.keepOwnPlace(id, video: video, position: position, duration: duration, next: next, at: watchedAt); continue }
                    // It is already up next here, after an episode this app knows was finished.
                    if next, held?.isUpNext == true, held?.episodeID == video { continue }
                    library.adoptProgress(library.mirror.items[id]?.mediaItem ?? item(id, value, name), video: video, position: position, duration: duration, next: next,
                                          at: Date(timeIntervalSince1970: watchedAt / 1000))
                }
            }, mark: { .array([.number((($0["position"]?.number ?? 0) / 15).rounded(.down)), $0["next"] ?? .null]) },
            when: { key in milliseconds(library.toldPlaces.first { $0.item.id == parts(key).0 }?.lastWatched) },
            // An episode stops being offered after a while. That is this app tidying up, not the viewer.
            // Nor is a title that newer ones pushed off the end of the hundred.
            away: { key in
                let (id, video) = parts(key)
                if library.own.continueWatching.contains(where: { $0.item.id == id && ($0.episodeID ?? id) == video }) { return true }
                // A title taken off keeps its record here too.
                guard library.mirror.isAnother != true, let record = library.mirror.items[id] else { return true }
                // The other one who uses this account watched on: this person's own place stays where they left it.
                if library.lentPlaces.contains(id) { return true }
                guard library.mirror.dismissed[record.id] == nil, let last = record.state.lastWatchedDate else { return false }
                // Past this device's limit, and not played here: where it was played a higher one counts, so it isn't finished there (BUG 614).
                if (record.state.videoID ?? id) == video, record.state.flaggedWatched == 0, let ratio = record.state.ratio, ratio >= library.mirror.playedLimit(record),
                   library.mirror.played?[id]?.at != record.state.lastWatched { return true }
                return record.state.videoID != video && Date().timeIntervalSince(last) > LibraryStore.upNextWindow
            }, byHand: true, finished: { key in
                let (id, video) = parts(key)
                guard id != video, library.mirror.dismissed[id] == nil, let record = library.mirror.items[id] else { return false }
                if library.mirror.watched[id]?.contains(video) == true { return true }
                return record.state.videoID == video && record.state.ratio.map { $0 >= library.mirror.playedLimit(record) } == true
            }, past: { places }, said: { key in
                // After a loss the account's answer is the first one: what it hasn't got, nobody is told about.
                library.mirror.gone?[key] ?? (isHandingBack && !library.own.continueWatching.contains { $0.item.id == parts(key).0 } ? 0 : nil)
            }),
        ]
    }

    /// All of Continue Watching when it was last read, also past the hundred that are told.
    private static var places: Set<String> = []
    /// Places that came in for the title on screen: looked at again once the player is gone.
    static var waitingForPlayer: Set<String> = []

    // MARK: Themes

    private static var artStamps: [String: String] = [:]
    static func forgetArtStamps() { artStamps = [:] }

    private static var themeLines: [LinkLine] {
        var store: ThemeStore { .shared }
        return [
            LinkLine(key: "theme|", read: {
                Dictionary(store.customThemes.compactMap { theme in LinkValue(theme).map { ("theme|" + theme.id, $0) } }) { $1 }
            }, write: { changes in
                for (key, value) in changes {
                    if value.isNull { store.remove(tail(key)); continue }
                    guard let theme = value.decoded(PortableTheme.self), theme.id == tail(key) else { continue }
                    store.save(theme)
                }
            }).fed(by: .customThemes),
            LinkLine(key: "theme.art|", read: {
                var out: LinkLine.Values = [:]
                for theme in store.customThemes where theme.background != nil {
                    if artStamps[theme.id] == nil, let data = store.art(theme.id) { artStamps[theme.id] = stamp(data) }
                    if let stamp = artStamps[theme.id] { out["theme.art|" + theme.id] = .string(stamp) }
                }
                return out
            }, write: { changes in
                for (key, value) in changes {
                    guard let data = value["jpeg"]?.string.flatMap({ Data(base64Encoded: $0) }), var theme = store.customThemes.first(where: { $0.id == tail(key) }) else { continue }
                    if theme.background == nil { theme.background = .init(dim: 0.65) }
                    store.save(theme, art: data)
                }
                // Saving tells of a change a moment later; the new stamp is needed now.
                forgetArtStamps()
            }, // tvOS clears pictures when storage runs low, which isn't the viewer taking one off.
            away: { key in store.customThemes.contains { $0.id == tail(key) && $0.background != nil } },
            load: { key in store.art(tail(key)).map { .object(["jpeg": .string($0.base64EncodedString())]) } }).fed(by: .customThemes),
            LinkLine(key: "theme.use", read: { store.followsOthers ? ["theme.use": sharedTheme(store.activeID)] : nil }, write: { changes in
                guard store.followsOthers, let sent = changes["theme.use"] else { return }
                if let look = sent["look"]?.string, store.use(look) { return }
                if let id = sent["id"]?.string { store.use(id) }
            }).fed(by: .themeID),
        ]
    }
    /// Studio grey goes out as Studio with a `look`: Harbor apps from before it know only `id`, and would ignore a new one.
    private static func sharedTheme(_ id: String) -> LinkValue {
        id == HarborTheme.studioGrey.id ? .object(["id": .string(HarborTheme.studio.id), "look": .string(id)]) : .object(["id": .string(sharedName(id))])
    }
    /// This app's only MinUI is the dark one.
    private static func sharedName(_ id: String) -> String { id == "minui" ? "minui-dark" : id }
    static func stamp(_ data: Data) -> String { SHA256.hash(data: data).prefix(16).map { String(format: "%02x", $0) }.joined() }

    // MARK: Sealed

    /// Channel lists, keys, sign-ins, the PIN, addons and the whole Home layout. They travel sealed: to iPhones the viewer
    /// shares them with, and in the sealed file on GitHub (CloudSync), which only the sync passphrase opens.
    static func sealedLines(_ playlists: LinkPlaylistKeys) -> [LinkLine] {
        func sealed(_ key: String, _ values: @escaping () -> LinkLine.Values?, _ write: @escaping (LinkLine.Values) -> Void) -> LinkLine {
            LinkLine(key: key, read: { values()?.mapValues { .string(stamp($0.data)) } }, write: write, load: { values()?[$0] })
        }
        func secret(_ key: String, _ read: @escaping () -> String, _ write: @escaping (String) -> Void) -> LinkLine {
            sealed(key, { let own = read(); return own.isEmpty ? [:] : [key: .string(own)] }, { changes in
                guard let value = changes[key] else { return }
                if value.isNull { write("") }
                else if let text = value.string, (4...400).contains(text.count), text.unicodeScalars.allSatisfy({ (0x21...0x7e).contains($0.value) }) { write(text) }
            })
        }
        var live: IPTVStore { .shared }
        func keys() -> [String: String]? { playlists.keys(playlistIdentities) }
        var all: [LinkLine] = [
            sealed("live.list|", {
                guard let keys = keys() else { return nil }
                return Dictionary(live.sources.compactMap { list -> (String, LinkValue)? in
                    guard let key = keys[list.id] else { return nil }
                    let value: [String: LinkValue] = if let login = list.xtream {
                        ["kind": .string("xtream"), "name": .string(list.name), "server": .string(login.server), "username": .string(login.username), "password": .string(login.password)]
                    } else {
                        ["kind": .string("m3u"), "name": .string(list.name), "url": .string(list.url), "epg": .string(list.epgURL ?? "")]
                    }
                    return ("live.list|" + key, .object(value))
                }) { a, _ in a }
            }, { changes in
                guard let keys = keys() else { return }
                for (key, value) in changes {
                    let held = keys.filter { $0.value == tail(key) }.keys.sorted()
                    if value.isNull { held.forEach(live.removePlaylist); continue }
                    guard let name = value["name"]?.text(120) else { continue }
                    let made: IPTVPlaylist
                    if value["kind"]?.string == "xtream" {
                        guard let server = webAddress(value["server"]), let user = value["username"]?.text(300), let password = value["password"]?.text(300) else { continue }
                        made = .xtream(name: name, server: server, username: user, password: password)
                    } else {
                        guard value["kind"]?.string == "m3u", let url = webAddress(value["url"]) else { continue }
                        made = .m3u(name: name, url: url, epgURL: webAddress(value["epg"]))
                    }
                    guard !held.isEmpty else { live.addPlaylist(made); continue }
                    for id in held {
                        guard var list = live.playlist(id: id) else { continue }
                        list.name = name
                        // A new password on the same list: it keeps its id, and so its favourites. The same login written
                        // another way stays as it is, since it names its channels differently.
                        if list.xtreamCredentials != made.xtreamCredentials || made.xtreamCredentials == nil {
                            (list.kind, list.url, list.xtream, list.epgURL) = (made.kind, made.url, made.xtream, made.epgURL ?? list.epgURL)
                        }
                        live.updatePlaylist(list)
                    }
                }
            }).fed(by: .iptvPlaylists),
            secret("key|tmdb", { AppSettings.shared[.tmdbKey] }, { key in
                guard AppSettings.shared[.tmdbKey] != key else { return }
                AppSettings.shared[.tmdbKey] = key
                NotificationCenter.default.post(name: .harborSourcesChanged, object: nil)
            }).fed(by: .tmdbKey),
            secret("together", { TogetherStore.shared.relayURL }, { value in
                if value.isEmpty || (["ws://", "wss://", "http://", "https://"].contains(where: value.hasPrefix) && !value.contains("@")) { TogetherStore.shared.relayURL = value }
            }).fed(by: .togetherRelayURL),
        ]
        let services: [(DebridService, String)] = [(.realDebrid, "realdebrid"), (.torBox, "torbox"), (.allDebrid, "alldebrid"), (.premiumize, "premiumize"), (.debridLink, "debridlink")]
        // The viewer's own book and audiobook servers. Under "key|", which never goes into the Harbor account.
        var servers = sealed("key|server|", {
            Dictionary(OwnServers.all.compactMap { server -> (String, LinkValue)? in
                // A server whose password can't be read right now is left as it is everywhere.
                guard let secret = OwnServerSecrets.read(server.id) else { return nil }
                return ("key|server|" + serverName(server), .object([
                    "kind": .string(server.kind.rawValue), "name": .string(server.name), "address": .string(secret.feed ?? server.base),
                    "username": .string(server.username ?? ""), "password": .string(secret.password ?? ""), "key": .string(secret.key ?? ""),
                    "usesKey": .bool(server.usesKey),
                ]))
            }) { a, _ in a }
        }, { changes in
            for (key, value) in changes {
                let held = OwnServers.all.first { "key|server|" + serverName($0) == key }
                if value.isNull { if let held { OwnServers.remove(held.id) }; continue }
                guard let kind = value["kind"]?.string.flatMap(OwnServerKind.init(rawValue:)), let address = webAddress(value["address"]), let url = URL(string: address) else { continue }
                var secret = OwnServerSecret(password: value["password"]?.text(400), key: value["key"]?.text(1000))
                if kind == .opds { secret.feed = address }
                let usesKey = value["usesKey"] == .bool(true), username = usesKey ? nil : value["username"]?.text(300)
                let base = kind == .opds ? OwnServerHTTP.origin(url) : address
                let server = OwnServer(id: held?.id ?? OwnServers.id(kind, url, username), kind: kind, name: value["name"]?.text(120) ?? kind.name, base: base, username: username, usesKey: usesKey)
                guard server != held || OwnServerSecrets.read(server.id) != secret else { continue }
                try? OwnServers.save(server, secret: secret)
            }
        })
        // A server whose password can't be read right now wasn't removed. A feed's name needs its secret, so while one
        // can't be read, none of them counts as removed.
        servers.away = { key in
            OwnServers.all.contains { OwnServerSecrets.read($0.id) == nil && ($0.kind == .opds || "key|server|" + serverName($0) == key) }
        }
        all.append(servers.fed(by: .ownServers))
        for (service, name) in services {
            all.append(secret("key|debrid|" + name, { DebridAccounts.shared.key(for: service) }, { DebridAccounts.shared.setKey($0, for: service) }).fed(by: service.keySetting))
        }
        for (key, name) in [("key|omdb", SettingKey<String>.omdbKey), ("key|rpdb", .rpdbKey), ("key|mdblist", .mdblistKey), ("key|fanart", .fanartKey),
                            ("key|wyzie", .wyzieApiKey), ("key|theintrodb", .theIntroDbKey)] {
            all.append(secret(key, { AppSettings.shared[name] }, { if AppSettings.shared[name] != $0 { AppSettings.shared[name] = $0 } }).fed(by: name))
        }
        all += sessionLines(sealed)
        // The profile's PIN.
        var pin = secret("key|pin", { LastPin.shared }, { LastPin.adopt($0) })
        pin.away = { _ in !AppSettings.shared.activeProfile.pin.isEmpty }
        all.append(pin.fed(by: [AppSettings.profilesKey]))
        all.append(LinkLine(key: CloudAddons.family, read: { AddonStore.shared.syncValues }, write: { AddonStore.shared.applySynced($0) }, retry: true)
            .fed(by: [SettingKey<[AddonStoreEntry]>.installedAddons.name, SettingKey<[String: LinkValue]>.toldAddons.name]))
        // Manga, book and stream extensions, the same way.
        all.append(ExtensionHost.placer.line.fed(by: [SettingKey<[MangaExtension]>.mangaExtensions.name, SettingKey<[ForeignAddon]>.foreignAddons.name]))
        // How Home is arranged, addon rows included, the same on every Harbor (an addon row's name can hold a key, so the plain
        // `set|tvos|` ones leave addon rows out).
        let settings = AppSettings.shared
        all.append(CloudLayout.line(names: {
            CloudLayout.tv(AddonStore.shared.addons.map { addon in
                CloudLayout.Addon(url: addon.transportUrl, manifest: addon.manifest.id, catalogs: (addon.manifest.catalogs ?? []).map { ($0.type, $0.id) })
            })
        }, rows: { _ in
            let numbered = settings[.homeNumberedRows]
            return CloudLayout.Shared(order: settings[.homeRowOrder], hidden: settings[.homeHiddenRows], names: settings[.homeRowNames],
                                      ranked: numbered.filter(\.value).map(\.key), plain: numbered.filter { !$0.value }.map(\.key),
                                      shown: settings[.homeExtraRows])
        }, apply: { rows in
            var numbered = Dictionary(rows.plain.map { ($0, false) }) { a, _ in a }
            for id in rows.ranked { numbered[id] = true }
            if settings[.homeRowOrder] != rows.order { settings[.homeRowOrder] = rows.order }
            if settings[.homeHiddenRows] != rows.hidden { settings[.homeHiddenRows] = rows.hidden }
            if settings[.homeExtraRows] != rows.shown { settings[.homeExtraRows] = rows.shown }
            if settings[.homeRowNames] != rows.names { settings[.homeRowNames] = rows.names }
            if settings[.homeNumberedRows] != numbered { settings[.homeNumberedRows] = numbered }
            // Another Apple TV may still send a row by its old name.
            HomeLayout.adoptOldChoices()
        }, carry: {
            UserDefaults.standard.data(forKey: "home.sharedCarry." + settings.activeProfileID)
                .flatMap { try? JSONDecoder().decode(CloudLayout.Carry.self, from: $0) } ?? CloudLayout.Carry()
        }, keep: { carry in
            if let data = try? JSONEncoder().encode(carry) { UserDefaults.standard.set(data, forKey: "home.sharedCarry." + settings.activeProfileID) }
        }).fed(by: [SettingKey<[String]>.homeRowOrder.name, SettingKey<[String]>.homeHiddenRows.name, SettingKey<[String]>.homeExtraRows.name,
                    SettingKey<[String: String]>.homeRowNames.name, SettingKey<[String: Bool]>.homeNumberedRows.name]))
        // What the top banner shows, rows the viewer added and a Home built from tiles (`parity/shared/KEYS.md`). They name rows by
        // their shared names, also on this Apple TV, so nothing is lost when an addon is missing here.
        all += HomeLink.lines
        return all
    }

    /// Tracker and Stremio sign-ins. A sign-out never spreads (`away`), and an older pair never replaces a newer one.
    private static func sessionLines(_ sealed: (String, @escaping () -> LinkLine.Values?, @escaping (LinkLine.Values) -> Void) -> LinkLine) -> [LinkLine] {
        func session(_ key: String, _ read: @escaping () -> LinkValue?, _ adopt: @escaping (LinkValue) -> Void) -> LinkLine {
            var line = sealed(key, { read().map { [key: $0] } ?? [:] }, { changes in
                if let value = changes[key], !value.isNull { adopt(value) }
            })
            line.away = { _ in true }
            return line
        }
        func ms(_ date: Date) -> LinkValue { .number((date.timeIntervalSince1970 * 1000).rounded()) }
        return [
            session("key|trakt", {
                guard let s = TraktAPI.session else { return nil }
                var out: [String: LinkValue] = ["accessToken": .string(s.accessToken), "refreshToken": .string(s.refreshToken),
                                                "createdAt": .number(s.createdAt), "expiresIn": .number(s.expiresIn)]
                if let name = s.username { out["username"] = .string(name) }
                return .object(out)
            }, { value in
                // Harbor's own Trakt app only: this app has no place for the viewer's own.
                guard value["own"]?.bool != true, let access = value["accessToken"]?.token, let refresh = value["refreshToken"]?.token,
                      let created = value["createdAt"]?.number, let lasts = value["expiresIn"]?.number, created > 0, lasts > 0 else { return }
                if let held = TraktAPI.session, held.accessToken == access || held.createdAt > created { return }
                TraktAPI.store(TraktSession(accessToken: access, refreshToken: refresh, createdAt: created, expiresIn: lasts, username: value["username"]?.text(100)))
            }),
            session("key|simkl", {
                SimklAPI.session.map { s in .object(s.username.map { ["accessToken": .string(s.accessToken), "username": .string($0)] } ?? ["accessToken": .string(s.accessToken)]) }
            }, { value in
                guard value["own"]?.bool != true, let access = value["accessToken"]?.token, SimklAPI.session?.accessToken != access else { return }
                SimklAPI.store(SimklSession(accessToken: access, username: value["username"]?.text(100)))
            }),
            session("key|anilist", {
                AniListAPI.session.map { s in .object(["accessToken": .string(s.accessToken), "userId": .number(Double(s.userID)), "userName": .string(s.username), "expiresAt": ms(s.expiresAt)]) }
            }, { value in
                guard let access = value["accessToken"]?.token, AniListAPI.session?.accessToken != access, let id = value["userId"]?.number, id > 0, id < 1e12,
                      let ends = value["expiresAt"]?.moment, ends > Date() else { return }
                AniListAPI.store(AniListSession(accessToken: access, userID: Int(id), username: value["userName"]?.text(100) ?? "AniList", expiresAt: ends))
            }),
            session("key|mal", {
                guard let s = MALAPI.session else { return nil }
                var out: [String: LinkValue] = ["accessToken": .string(s.accessToken), "refreshToken": .string(s.refreshToken), "expiresAt": ms(s.expiresAt), "userName": .string(s.username)]
                if s.ownApp { out["own"] = .bool(true); out["clientId"] = .string(s.clientID) }
                return .object(out)
            }, { value in
                guard let access = value["accessToken"]?.token, let refresh = value["refreshToken"]?.token, let ends = value["expiresAt"]?.moment else { return }
                let own = value["own"]?.bool == true
                let client = own ? (value["clientId"]?.token ?? "") : MALAPI.harborClientID
                guard !own || client == MALAPI.ownClientID else { return }
                if let held = MALAPI.session, held.accessToken == access || held.expiresAt > ends { return }
                MALAPI.store(MALSession(accessToken: access, refreshToken: refresh, expiresAt: ends, username: value["userName"]?.text(100) ?? "MyAnimeList", clientID: client, ownApp: own))
            }),
            session("key|stremio", { StremioAccount.shared.sharedSession }, { StremioAccount.shared.adoptShared($0) }),
            // Subling's own sign-in (its word sync), kept per profile in the Keychain.
            session("key|subling", { SublingStorage.sharedSignIn(profile: AppSettings.shared.activeProfileID, pier: CloudSync.shared.account?.login) }, { value in
                if SublingStorage.adoptSignIn(value, profile: AppSettings.shared.activeProfileID, pier: CloudSync.shared.account?.login) { SublingSync.shared.start() }
            }),
        ]
    }

    /// The same server on two devices, whatever each calls it.
    private static func serverName(_ server: OwnServer) -> String {
        let address = OwnServerSecrets.read(server.id)?.feed ?? server.base
        return stamp(Data([server.kind.rawValue, address, server.usesKey ? "" : server.username ?? ""].joined(separator: "\n").utf8))
    }

    private static func webAddress(_ value: LinkValue?) -> String? {
        guard let text = value?.text(2000), let parts = URLComponents(string: text), let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https",
              parts.host?.isEmpty == false else { return nil }
        return text
    }
}

extension LinkLine {
    /// The settings this comes from. After one couldn't be read, what is missing here was taken off by nobody.
    func fed(by names: @escaping @autoclosure () -> [String]) -> LinkLine {
        var line = self
        line.lost = { AppSettings.shared.lostAt(names()) }
        return line
    }
    func fed<V>(by key: SettingKey<V>) -> LinkLine { fed(by: [key.name]) }
}
