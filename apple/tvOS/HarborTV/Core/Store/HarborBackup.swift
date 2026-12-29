import CryptoKit
import Foundation
import Observation

/// One file with everything that would be painful to set up again. Sign-ins, media server tokens, paired phones and PINs are
/// never in it. Addons, API keys, channel lists and anything else that may hold a key or a login only when the viewer asks for them;
/// those travel and are kept locked with a code that only the TV shows.
/// The private key of a computer's streaming server never does (BUG 813).
struct HarborBackup: Codable {
    static let currentFormat = 1

    struct Person: Codable, Hashable {
        var id: String
        var name: String
        var colorIndex: Int
        var avatar: String
        var isKid: Bool
        /// Whether there was a PIN, never which one. Missing in files of an older Pier.
        var hadPin: Bool? = nil
    }

    var app = "Harbor Apple TV"
    var format = HarborBackup.currentFormat
    var made = Date()
    var people: [Person] = []
    /// Stored name → what UserDefaults holds for it, which is JSON itself.
    var values: [String: String] = [:]
    /// The same for what can hold a key or a login, locked with the code.
    var locked: Data? = nil
    /// Profile id → manga id → chapters read.
    var readChapters: [String: [String: [String]]]? = nil
    /// Stored names of which `values` only has a copy without the private addresses.
    var partly: [String]? = nil
    /// Profiles with a streaming server that isn't in the file because of its key.
    var serverKeyLeftOut: [String]? = nil

    /// Names (after the profile) that never leave this Apple TV.
    private static let never = ["stremio.", "trakt.session", "simkl.session", "anilist.session", "mal.session", "mediaServer.", "remote.", "link.",
                                "subling.sync", "subling.local", "manga.removals", "manga.pending", SettingKey<[String: Double]>.mangaHiddenCopies.name, "trackers.outbox", "addons.waiting", "addons.told", "addons.marks", "general.onboardingDone", "general.askWhoAtLaunch", "notices.",
                                SettingKey<Bool>.streamServerNeedsKey.name,
                                // Or a restore would bring back a yes that was taken back since (BUG 752).
                                SettingKey<Bool>.torrentYes.name, SettingKey<Bool>.torrentNoticeShown.name,
                                // Or a restore would give a child a new day.
                                KidsClock.keptName]
    /// The names the open part may hold. Everything else is locked, so a new setting can't slip in with a key in it; on and
    /// off is open for every name (`isSwitch`). What these hold still goes through `open`: a list can carry an address.
    static let harmless: Set<String> = [
        "lists", "manga.follows", "manga.progress", "manga.bookmarks", "manga.links", "manga.carried", "manga.read.runs", "manga.readingLog",
        "manga.webtoons", "manga.shuffled", "manga.layouts", "manga.sourceholds.v1", "manga.titleLanguages", "manga.languages",
        "manga.chapterLanguage", "manga.preferredSource", "manga.side", "manga.reader.background", "manga.reader.comicDirections",
        "manga.reader.dim", "manga.reader.mode", "manga.reader.nightEnd", "manga.reader.nightStart", "manga.reader.scrollSpeed", "manga.reader.warmth",
        "appearance.accent", "appearance.customThemes", "appearance.hiddenRooms", "appearance.menuPosition", "appearance.menuStyle", "appearance.roomOrder",
        "appearance.theme", "appearance.topBarStyle", "festive.asked", "general.metadataLanguage", "general.region", "general.startRoom",
        "anilist.hidden", "anime.excludeOrigins", "anime.favoriteGenres", "books.aloud", "books.look", "books.removedLibraries",
        "browse.dailyRailRing", "browse.queueSnoozed", "browse.surpriseRecent", "home.dismissedEpisodes", "home.heroFeed",
        "iptv.countries", "iptv.epgOffsetHours", "iptv.liveContainer", "kids.ageBand", "kids.allowedRooms", "kids.dailyMinutes", "kids.maxMovieCertification",
        "kids.maxTVCertification", "languages.audio", "languages.mine", "languages.subtitles", "letterboxd.username", "library.anilist.status",
        "library.animeWatchedThreshold", "library.room.filter", "library.room.sort", "library.watchedThreshold", "live.multiview.arrangement",
        "live.multiview.largeShare", "live.multiview.largeTile", "live.multiview.layout", "live.multiview.quality", "live.recordings.format",
        "live.recordings.limitGB", "live.recordings.padAfter", "live.recordings.padBefore", "live.reminders.lead", "metadata.imageLanguages",
        "metadata.streamingServices", "play.autoCountdownSec", "play.mode", "player.anime4k", "player.animeWatchedThreshold", "player.aspectMode",
        "player.bufferSize", "player.defaultSpeed", "player.hdrMode", "player.holdSpeed", "player.nextEpisodeLead", "player.picture",
        "player.secondSubtitleLanguage", "player.secondSubtitlePlacement", "player.seekBackStep", "player.seekStep", "player.showPrefs",
        "player.skipButtonSeconds", "player.sleepCustomMinutes", "player.smartPicture", "player.soundProfile", "player.stallSwitchWait",
        "player.stallWait", "player.stillWatchingAfter", "player.subtitleDelayStep", "player.subtitleStyle", "player.toneMapping",
        "player.videoQuality", "player.volume", "player.watchedThreshold", "search.recent", "sports.esportsTitles", "sports.favorites",
        "sports.liveAlerts", "sports.opened", "sports.tvReminders", "streams.activeFilterId", "streams.addonTimeoutSec", "streams.bandwidthMbps",
        "streams.customFilters", "streams.filterLevel", "streams.maxQuality", "streams.maxSizeGB", "streams.minQuality", "streams.mode",
        "streams.seasonPacks", "streams.sort", "streams.torrentCacheMB", "subling.meanings", "subling.native", "subling.presets",
        "subling.target", "together.color", "together.name", "trackers.watchedPercent"]

    static let listsPrefix = "customLists."
    /// The name of `readChapters` in the locked part.
    private static let readMarks = "readChapters"

    /// The profile a stored name belongs to ("" for every profile) and the name itself. Nil for anything Harbor does not keep.
    private static func split(_ key: String, people: Set<String>) -> (person: String, name: String)? {
        if key.hasPrefix("harbor.g.") { return ("", String(key.dropFirst(9))) }
        if key.hasPrefix("harbor.p.") {
            let rest = key.dropFirst(9)
            guard let dot = rest.firstIndex(of: "."), people.contains(String(rest[..<dot])) else { return nil }
            return (String(rest[..<dot]), String(rest[rest.index(after: dot)...]))
        }
        if key.hasPrefix(listsPrefix) {
            guard let person = people.first(where: { key == "\(listsPrefix)\($0)-custom-lists.json" }) else { return nil }
            return (person, "lists")
        }
        return nil
    }

    /// What a child may see or do. For who is a child here, also what a grown-up hid from the profile and the filter of the sources.
    private static func limits(_ name: String, isChild: Bool) -> Bool {
        name.hasPrefix("kids.") || isChild && (name.hasPrefix("parental.") || name == SettingKey<String>.streamActiveFilterID.name
            || name == SettingKey<[StreamCustomFilter]>.streamCustomFilters.name)
    }

    private static func mayLeave(_ name: String) -> Bool { !never.contains { name.hasPrefix($0) } }

    // MARK: The open part

    /// What the open part may show of an entry: all of it, a copy without private addresses, or nothing.
    private static func open(_ name: String, _ text: String) -> String? {
        guard let value = json(text), harmless.contains(name) || isSwitch(value), let clean = clean(value) else { return nil }
        return (clean as AnyObject).isEqual(value) ? text : self.text(clean)
    }

    private static func json(_ text: String) -> Any? { try? JSONSerialization.jsonObject(with: Data(text.utf8), options: .fragmentsAllowed) }
    private static func text(_ value: Any) -> String? {
        (try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed)).flatMap { String(data: $0, encoding: .utf8) }
    }

    /// Only on or off, which can't hold a key.
    private static func isSwitch(_ value: Any) -> Bool {
        guard let box = value as? [String: Any], box.count == 1, let held = box["v"] as? NSNumber else { return false }
        return CFGetTypeID(held) == CFBooleanGetTypeID()
    }

    /// Parts of a title that it can do without.
    private static let spare: Set<String> = ["sourceAddon", "poster", "backdrop", "logo", "cover", "overview"]

    /// The value without private addresses: a title loses its picture or addon, and a line that has one elsewhere goes as a whole.
    private static func clean(_ value: Any) -> Any? {
        switch value {
        case let text as String: return isPrivate(text) ? nil : text
        case let list as [Any]: return list.compactMap(clean)
        case let object as [String: Any]:
            // A map from ids to something loses that line; anything else is no use without one of its parts.
            let isMap = object.keys.contains { !$0.allSatisfy { $0.isLetter || $0.isNumber } }
            var out: [String: Any] = [:]
            for (name, part) in object where !isPrivate(name) {
                if let part = clean(part) { out[name] = part } else if name == "logo", object["leagueKey"] != nil { out[name] = "" }
                else if !isMap, !spare.contains(name) { return nil }
            }
            return out
        default: return value
        }
    }

    /// Where the apps' own pictures come from. These addresses are the same for everybody.
    private static let pictureHosts: Set<String> = [
        "image.tmdb.org", "images.metahub.space", "live.metahub.space", "episodes.metahub.space", "m.media-amazon.com", "uploads.mangadex.org",
        "s4.anilist.co", "cdn.myanimelist.net", "media.kitsu.app", "media.kitsu.io", "cdn.mangaupdates.com", "a.espncdn.com", "r2.thesportsdb.com"]

    /// Whether a text has an address that could hold a key or a login, also written with %3A or in base64.
    private static func isPrivate(_ text: String) -> Bool {
        if text.hasPrefix("http"), let address = URLComponents(string: text), let host = address.host, pictureHosts.contains(host),
           address.user == nil, address.password == nil, address.query == nil || host == "a.espncdn.com", text.components(separatedBy: "://").count == 2 { return false }
        return hides(text)
    }

    /// Unwraps %3A and base64 also inside each other. An id can have a letter or two before the base64 ("own~f…", a comic on an own
    /// server), so it is read from each of the first four letters: where it starts decides what it says.
    private static func hides(_ text: String, depth: Int = 4) -> Bool {
        if hasAddress(text) { return true }
        guard depth > 0 else { return false }
        if text.contains("%"), let plain = text.removingPercentEncoding, plain != text, hides(plain, depth: depth - 1) { return true }
        return text.split { !($0.isASCII && ($0.isLetter || $0.isNumber || "+/-_".contains($0))) }.contains { piece in
            guard piece.count >= 12 else { return false }
            let whole = piece.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            return (0..<4).contains { skipped in
                let packed = String(whole.dropFirst(skipped)), short = (4 - packed.count % 4) % 4
                guard let data = Data(base64Encoded: packed + String(repeating: "=", count: short)), let inside = String(data: data, encoding: .utf8) else { return false }
                return inside.hasPrefix("/") || hides(inside, depth: depth - 1)
            }
        }
    }

    private static func hasAddress(_ text: String) -> Bool {
        text.contains("://") || text.hasPrefix("//")
            || text.contains("=") && text.range(of: #"[?&][^\s=&?]+=\S"#, options: .regularExpression) != nil
            || text.contains("@") && text.range(of: #"[^\s:/@]+:[^\s/@]+@\S"#, options: .regularExpression) != nil
    }

    /// Puts back what the open part left out, from what this Apple TV has, so a restore never takes it away.
    private static func fill(_ new: Any, from old: Any) -> Any {
        if let new = new as? [Any], let old = old as? [Any] {
            func name(_ value: Any) -> [String]? {
                (value as? [String: Any]).flatMap { line in line["id"].map { ["\($0)", "\(line["type"] ?? "")", "\(line["leagueKey"] ?? "")"] } }
            }
            var known: [[String]: Any] = [:]
            for line in old { if let name = name(line) { known[name] = line } }
            let kept = Set(new.compactMap(name))
            return new.map { line in name(line).flatMap { known[$0] }.map { fill(line, from: $0) } ?? line }
                + old.filter { line in clean(line) == nil && name(line).map(kept.contains) != true }
        }
        if let new = new as? [String: Any], let old = old as? [String: Any] {
            var out = new
            for (name, part) in old {
                if let here = new[name], here as? String != "" { out[name] = fill(here, from: part) }
                else if isPrivate(name) || clean(part) == nil { out[name] = part }
            }
            return out
        }
        return new
    }

    // MARK: The code

    /// Twelve letters and digits that are hard to mix up, as "K7QM-2XRD-9HTV".
    static func newCode() -> String {
        let signs = Array("23456789ABCDEFGHJKMNPQRSTVWXYZ")
        let picked = (0..<12).map { _ in signs.randomElement()! }
        return stride(from: 0, to: 12, by: 4).map { String(picked[$0..<($0 + 4)]) }.joined(separator: "-")
    }

    private static func lock(_ code: String) -> SymmetricKey {
        let plain = code.uppercased().filter { $0.isLetter || $0.isNumber }
        return HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: Data(plain.utf8)), salt: Data("harbor-tv-backup".utf8),
                                      info: Data("1".utf8), outputByteCount: 32)
    }

    /// Opens the locked part into the rest. Throws when the code is not the one the file was made with.
    mutating func unlock(_ code: String) throws {
        guard let locked else { return }
        guard let box = try? AES.GCM.SealedBox(combined: locked), let data = try? AES.GCM.open(box, using: Self.lock(code)),
              let secret = try? JSONDecoder().decode([String: String].self, from: data) else {
            throw Problem(errorDescription: "That is not the code this backup was made with.")
        }
        values.merge(secret) { _, new in new }
        // The locked part has the whole of everything the open part only had a copy of.
        partly = nil
        if let whole = values.removeValue(forKey: Self.readMarks) {
            readChapters = try? JSONDecoder().decode([String: [String: [String]]].self, from: Data(whole.utf8))
        }
        self.locked = nil
    }

    // MARK: Making

    @MainActor
    static func current(code: String?) throws -> HarborBackup {
        let settings = AppSettings.shared
        var backup = HarborBackup()
        backup.people = settings.profiles.map { Person(id: $0.id, name: $0.name, colorIndex: $0.colorIndex, avatar: $0.avatar, isKid: $0.isKid, hadPin: !$0.pin.isEmpty) }
        let people = Set(settings.profiles.map(\.id))
        var secret: [String: String] = [:]
        for (key, value) in UserDefaults.standard.dictionaryRepresentation() {
            guard let (person, name) = split(key, people: people), mayLeave(name),
                  value is Data, let text = stored(key).flatMap({ String(data: $0, encoding: .utf8) }) else { continue }
            // Not in the locked part either. A restore keeps the address that is there.
            if name == SettingKey<String>.streamRemoteServerURL.name, let address = (json(text) as? [String: Any])?["v"] as? String, address.holdsServerKey {
                backup.serverKeyLeftOut = (backup.serverKeyLeftOut ?? []) + [person]
                continue
            }
            let open = open(name, text)
            backup.values[key] = open
            if open != text { secret[key] = BackupAdding.written(name, text, person) }
            if open != nil, open != text { backup.partly = (backup.partly ?? []) + [key] }
        }
        var read: [String: [String: [String]]] = [:]
        for id in people { read[id] = DiskCache.data.load([String: [String]].self, "\(id)-manga-read") }
        backup.readChapters = read.isEmpty ? nil : clean(read) as? [String: [String: [String]]]
        if backup.readChapters != read, !read.isEmpty { secret[readMarks] = text(read) }
        if let code, !secret.isEmpty {
            backup.locked = try AES.GCM.seal(JSONEncoder().encode(secret), using: lock(code)).combined
        }
        return backup
    }

    /// What is here for a name, as text. Long lists are kept packed, and some went without what the data cache has.
    @MainActor
    private static func stored(_ key: String) -> Data? {
        let defaults = UserDefaults.standard, data = defaults.data(forKey: key)
        guard key.hasPrefix(listsPrefix) else { return data }
        if let whole = CustomListsStore.whole(key).flatMap({ try? JSONEncoder().encode($0) }) { return whole }
        return data.map { (try? JSONSerialization.jsonObject(with: $0)) == nil ? $0.unpacked ?? $0 : $0 }
    }

    func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(self)
    }

    // MARK: Reading

    struct Problem: LocalizedError { var errorDescription: String? }

    static func decode(_ data: Data) throws -> HarborBackup {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        guard let backup = try? decoder.decode(HarborBackup.self, from: data), backup.app == HarborBackup().app, !backup.people.isEmpty else {
            throw Problem(errorDescription: "That file is not a backup from Pier on an Apple TV.")
        }
        guard backup.format <= currentFormat else { throw Problem(errorDescription: "That backup is from a newer Pier. Update this one first.") }
        return backup
    }

    var summary: String {
        let names = people.map(\.name).formatted(.list(type: .and))
        return "\(made.formatted(date: .abbreviated, time: .shortened)), \(names)"
    }

    /// tvOS closes an app whose settings pass 1 MB, so a backup that would get near it is refused.
    private static let roomForSettings = 900_000

    /// Whoever has an address with a key here keeps it and needs no other.
    @MainActor
    func noteServerKeys(for people: Set<String>) {
        let settings = AppSettings.shared
        for id in serverKeyLeftOut ?? [] where people.contains(id) && !settings.value(.streamRemoteServerURL, of: id).hasServerKey { settings.set(.streamServerNeedsKey, true, of: id) }
    }
    /// What the screen says about it after a restore.
    @MainActor var serverNote: String? {
        (serverKeyLeftOut ?? []).contains { AppSettings.shared.value(.streamServerNeedsKey, of: $0) } ? ServerKey.again : nil
    }

    /// Puts the backup in place. What it does not hold (sign-ins, PINs, anything newer) stays as it is, and nothing is taken
    /// away (`BackupAdding`).
    @MainActor
    func apply(sync: CloudSync? = nil) throws {
        let sync = sync ?? .shared
        let settings = AppSettings.shared, defaults = UserDefaults.standard
        let people = people.filter { !$0.id.isEmpty && $0.id.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" } }.prefix(20)
        let ids = Set(people.map(\.id))
        var accepted: [String: Data] = [:]
        let now = Date()
        // What this Apple TV says about a child is newer than the file, and goes to the other devices, so only somebody who is
        // added takes it from the file. But where the only profile here is a child in the file, it is one again, unless that
        // was changed on some device since: a child's limits must not get lost without a word (BUG 108).
        let known = Set(settings.profiles.map(\.id)), kids = Set(settings.profiles.filter(\.isKid).map(\.id)), only = settings.profiles.first
        let child = known.count == 1 && only?.isKid == false && people.contains { $0.id == only?.id && $0.isKid }
            ? only.flatMap { sync.knowsNewer($0.id, than: made) ? nil : $0.id } : nil
        for (key, text) in values {
            guard let (person, name) = Self.split(key, people: ids), Self.mayLeave(name), !BackupAdding.ignored.contains(name),
                  !Self.limits(name, isChild: kids.contains(person)) || person == child || !known.contains(person) else { continue }
            var data = Data(text.utf8)
            let here = Self.stored(key)
            if partly?.contains(key) == true, let new = Self.json(text),
               let old = here.flatMap({ String(data: $0, encoding: .utf8) }).flatMap(Self.json), let whole = Self.text(Self.fill(new, from: old)) { data = Data(whole.utf8) }
            guard (try? JSONSerialization.jsonObject(with: data)) != nil else { continue }
            guard let joined = BackupAdding.joined(name, data, here: here, .init(now: now, person: person, removals: LibraryRemovals(settings.value(.mangaRemovals, of: person)))) else { continue }
            accepted[key] = key.hasPrefix(Self.listsPrefix) && joined.count > 100_000 ? joined.packed : joined
        }
        var size = 0
        for (key, value) in defaults.persistentDomain(forName: Bundle.main.bundleIdentifier ?? "") ?? [:] where accepted[key] == nil {
            size += (value as? Data)?.count ?? 64
        }
        size += accepted.reduce(0) { $0 + $1.value.count }
        guard size < Self.roomForSettings else { throw Problem(errorDescription: "This backup is too big for the room tvOS gives an app.") }

        // A theme from before Studio gets the one-time move again (`adopt`), also when this profile had it already.
        let theme = SettingKey<String>.themeID.name, moved = SettingKey<Bool>.themeStudioMoved.name
        for key in accepted.keys where key.hasPrefix("harbor.p.") && key.hasSuffix("." + theme) {
            let flag = key.dropLast(theme.count) + moved
            if accepted[String(flag)] == nil { defaults.removeObject(forKey: String(flag)) }
        }
        let addons = Dictionary(uniqueKeysWithValues: ids.map { ($0, settings.value(.installedAddons, of: $0)) })
        for (key, data) in accepted {
            defaults.set(data, forKey: key)
            // It has all of them now.
            if key.hasPrefix(Self.listsPrefix) { defaults.removeObject(forKey: key + CustomListsStore.tooLong) }
        }
        // Torrents off in the file is like the switches: it forgets the yes of this Apple TV (BUG 758, 782).
        let off = [SettingKey<Bool>.torrentEngine.name: false, SettingKey<Bool>.streamTorrentsDisabled.name: true]
        if accepted.contains(where: { key, data in
            guard let value = Self.split(key, people: ids).flatMap({ off[$0.name] }) else { return false }
            return ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["v"] as? Bool == value
        }) { settings[.torrentYes] = false }
        for (id, marks) in readChapters ?? [:] where ids.contains(id) {
            let file = "\(id)-manga-read"
            let here = DiskCache.data.load([String: [String]].self, file) ?? [:]
            DiskCache.data.save(file, here.merging(marks) { Array(Set($0).union($1)) })
        }
        settings.adopt(people.map { person in
            var profile = settings.profiles.first { $0.id == person.id } ?? Profile(id: person.id, name: person.name)
            profile.name = person.name
            profile.colorIndex = person.colorIndex
            profile.avatar = person.avatar
            if person.id == child || !known.contains(person.id) { profile.isKid = person.isKid }
            return profile
        })
        noteServerKeys(for: ids)
        if let child { sync.restored(child, at: made) }
        for (person, before) in addons { BackupAdding.keepAddons(person, since: before) }
        let center = NotificationCenter.default
        for name in [Notification.Name.harborProfileChanged, .harborSourcesChanged, .harborLibraryChanged, .harborThemesChanged] { center.post(name: name, object: nil) }
    }
}

/// The grown-ups of a backup who had a PIN. No PIN is in the file, so after a restore they stand open until a new one is set
/// (BUG 725).
@MainActor
struct RestoredPINs {
    let people: [HarborBackup.Person]

    /// Who has none here now, in the order of the file.
    var open: [Profile] {
        let had = people.filter { $0.hadPin == true }.map(\.id)
        return had.compactMap { id in AppSettings.shared.profiles.first { $0.id == id && !$0.isKid && $0.pin.isEmpty && !AppSettings.shared.isShut(id) && !AppSettings.shared.asks(id) } }
    }
    /// What setting one takes from whoever is watching. `asked`: a grown-up's PIN was given or set here.
    func answer(_ profile: Profile, asked: Bool) -> KidGuard.Answer {
        var new = profile
        new.pin = "-"
        return KidGuard.toSave(new, over: profile, asked: asked)
    }
    func set(_ pin: String, for id: String) {
        guard var one = AppSettings.shared.profiles.first(where: { $0.id == id }) else { return }
        // With "Lock Settings" back from the file, it would shut this page on whoever set it.
        if id == AppSettings.shared.activeProfileID { SettingsLock.shared.unlock() }
        one.pin = pin
        AppSettings.shared.changeByHand(one)
    }
    /// What the screen says about it once nothing is asked any more.
    var note: String? {
        let open = open
        if let first = open.first {
            if answer(first, asked: false) == .askGrownUp { return KidGuard.askNote(open.map(\.name).formatted(.list(type: .and))) }
            return "\(open.map(\.name).formatted(.list(type: .and))) \(open.count == 1 ? "has" : "have") no PIN now. Set one in Settings, Profiles."
        }
        // An older file doesn't say who had one.
        let unknown = people.contains { person in person.hadPin == nil && AppSettings.shared.profiles.contains { $0.id == person.id && !$0.isKid && $0.pin.isEmpty && !AppSettings.shared.isShut($0.id) } }
        return unknown ? "PINs are never in a backup. If somebody had one, set it again in Settings, Profiles." : nil
    }
}

/// What the backup screen and the phone page share while that screen is open.
@MainActor
@Observable
final class BackupDesk {
    static let shared = BackupDesk()

    /// Backups are only handed out and taken in while the viewer has the backup screen open on the TV.
    var isOpen = false { didSet { if !isOpen { waiting = nil } } }
    /// The code that locks addons, keys and channel lists into the next backup. Nil leaves them out, as each time the screen opens.
    var code: String?
    /// A backup from the phone, until the viewer says yes on the TV.
    var waiting: HarborBackup?
}
