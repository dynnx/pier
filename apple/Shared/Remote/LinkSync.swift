import CommonCrypto
import CryptoKit
import Foundation
import os

// Choices kept the same on an iPhone and its screens. Every value is held with the moment it changed, and whatever
// happened last wins, so it doesn't matter how often or in which order devices talk. Values nobody here understands are
// kept and passed on untouched.
//
// This file is the same in Harbor for iPhone and Harbor for Apple TV; on the Mac and Google TV it is
// src/lib/tv-link/sync.ts. What is kept in sync is listed in LinkSyncTable.swift.

// MARK: - Values

enum LinkValue: Codable, Hashable, Sendable {
    case null, bool(Bool), number(Double), string(String), array([LinkValue]), object([String: LinkValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([LinkValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: LinkValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }

    init?(data: Data) {
        guard let value = try? JSONDecoder().decode(LinkValue.self, from: data) else { return nil }
        self = value
    }
    /// A value made of plain Codable things.
    init?(_ value: some Encodable) {
        guard let data = try? JSONEncoder().encode(value) else { return nil }
        self.init(data: data)
    }
    func decoded<T: Decodable>(_ type: T.Type = T.self) -> T? { try? JSONDecoder().decode(T.self, from: data) }

    /// The same bytes for the same value, however its fields were ordered.
    var data: Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(self)) ?? Data("null".utf8)
    }

    subscript(_ name: String) -> LinkValue? { if case .object(let o) = self { o[name] } else { nil } }
    var isNull: Bool { self == .null }
    var bool: Bool? { if case .bool(let v) = self { v } else { nil } }
    var number: Double? { if case .number(let v) = self, v.isFinite { v } else { nil } }
    var string: String? { if case .string(let v) = self { v } else { nil } }
    var array: [LinkValue]? { if case .array(let v) = self { v } else { nil } }
    var object: [String: LinkValue]? { if case .object(let v) = self { v } else { nil } }

    /// One line of text that is safe to show, or nil. The two joiners stay: they hold emoji and letters together, as on the computer.
    func text(_ limit: Int) -> String? {
        guard let string else { return nil }
        let clean = String(String.UnicodeScalarView(string.unicodeScalars.map { CharacterSet.controlCharacters.contains($0) && $0 != "\u{200D}" && $0 != "\u{200C}" ? " " : $0 }))
            .trimmingCharacters(in: .whitespaces)
        return clean.isEmpty ? nil : String(clean.prefix(limit))
    }
    /// A badge's address, as long as it holds no login.
    var badge: String {
        guard let text = text(400), let parts = URLComponents(string: text), parts.scheme == "https", parts.host?.contains(".") == true,
              parts.user == nil, parts.password == nil else { return "" }
        return text
    }
    /// A poster's address without its query, if it is on a well-known public image host. Rated posters and media servers
    /// put a key in the address, so nothing else passes.
    var poster: String? { string.flatMap(Self.poster) }
    static func poster(_ address: String?) -> String? {
        guard let address, let parts = URLComponents(string: address), parts.user == nil, parts.password == nil, parts.port == nil, let host = parts.host?.lowercased(),
              ["image.tmdb.org", "images.metahub.space", "episodes.metahub.space", "live.metahub.space", "cdn.myanimelist.net", "s4.anilist.co", "media.kitsu.app",
               "media.kitsu.io", "artworks.thetvdb.com", "assets.fanart.tv", "i.ytimg.com"].contains(host) else { return nil }
        return "https://" + host + parts.percentEncodedPath
    }
}

struct LinkItem: Hashable {
    /// Unix milliseconds.
    var at: Double
    /// `.null` means taken off, or back to how it started.
    var v: LinkValue
    /// A removal somebody made, not one an older version found when it was signed out (`h` in the files).
    var byHand = false
    /// Its time as it was sent.
    var told: Double { at }
    /// As it is written in a file or sent.
    var row: LinkValue { .object(byHand && v.isNull ? ["at": .number(at), "v": v, "h": .number(1)] : ["at": .number(at), "v": v]) }
}

/// What is remembered between two syncs.
@MainActor
final class LinkBook {
    /// The book of the sealed lines. It is in the Keychain, which outlives the app. Without the other book beside it, it is from
    /// before the app was deleted, and what is missing here now was taken off by nobody. `drop` takes it away right then: the other
    /// book may be there again long before this one is written, and the old one would count at the next start.
    static func sealed(_ kept: String?, besideOther: Bool, now: Double, drop: () -> Void) -> LinkBook {
        if kept != nil, !besideOther { drop() }
        return LinkBook(data: besideOther ? kept.map { Data($0.utf8) } : nil, now: now)
    }

    var items: [String: LinkItem] = [:]
    /// What this app's own stores held at the last look; only a difference from this is a change.
    var marks: [String: String] = [:]
    /// Lines that have been looked at before.
    var lines: Set<String> = []
    /// For a line whose store lost what it held: which loss has been made good.
    fileprivate(set) var healed: [String: Double] = [:]
    /// Came in while the store of their line couldn't be opened, and still to be handed to it.
    fileprivate(set) var owed: Set<String> = []
    /// How this device had an owed list until then, as far as it takes to tell what the person does to it before the store gets
    /// the new one (BUG 635). It stays here and is never sent.
    fileprivate(set) var owedFrom: [String: LinkItem] = [:]
    /// Removals held back (`LinkHold`).
    fileprivate(set) var held: [String: LinkHold] = [:]
    /// Sign-ins the person ended on this device. Other devices keep theirs, and what they send, also a newer one after they
    /// refreshed it, is not for this device until the person signs in here again.
    private(set) var refused: Set<String> = []
    /// Changed on this device only (`LinkSync.quietly`): the time of the value it was changed from. As long as nobody has a newer
    /// one, that value isn't put back here.
    fileprivate(set) var aside: [String: Double] = [:]
    func isAside(_ key: String) -> Bool { aside[key].map { $0 == items[key]?.at } ?? false }
    /// For values that are joined (`LinkLine.joins`): how each of the others last had them, by who it is and by key. What
    /// was changed on either side since can be told from it.
    fileprivate(set) var known: [String: [String: LinkKnown]] = [:]
    /// Titles of a joined list that went along before and are past its end now: still on it here, but no longer in its value.
    /// When one of them goes, the others have to hear of it.
    fileprivate(set) var beyond: [String: Set<String>] = [:]
    /// Titles past the end of a joined list, with the moment they were put on it, by key. The list has no word of them, so
    /// that they were taken off before would count (BUG 628). It stays here and is never sent.
    fileprivate(set) var back: [String: [String: Double]] = [:]
    /// Values that are still here although the line doesn't show them, such as a place a lower "finished" setting hides, or one past the end
    /// (`LinkLine.kept` on the iPhone, `LinkLine.past` on the Apple TV), and since when. They have no mark, so when one really goes,
    /// this is how it is seen and the others hear of it (BUG 630, 876). It is never sent.
    fileprivate(set) var hid: [String: Double] = [:]
    /// Lines that were looked through for such values since the book was opened.
    fileprivate var sought: Set<String> = []
    fileprivate func hide(_ key: String, _ since: Double?) { if hid[key] != since { hid[key] = since; isChanged = true } }
    /// Joined lists of which this device may only have a part, so that it never says to have the whole of one (BUG 600).
    /// It stays here and is never sent.
    fileprivate(set) var part: Set<String> = []
    fileprivate func part(_ key: String, _ isPart: Bool) {
        guard part.contains(key) != isPart else { return }
        if isPart { part.insert(key) } else { part.remove(key) }
        isChanged = true
    }
    /// Lists with parts of their own, by their key. For these `items` only has what older versions get to read, and none of the
    /// notes above are kept.
    fileprivate(set) var long: [String: LongList] = [:]
    /// Goes up when one of them changed.
    fileprivate(set) var longNews = 0
    /// What a store was asked to hold last. One that has no room isn't asked again and again.
    fileprivate var tried: [String: (want: Int, freed: Int)] = [:]
    fileprivate func hold(_ key: String, _ list: LongList) {
        long[key] = list
        isChanged = true
    }
    /// Writes the book down (`takeChanges`). Called around the moment a list is handed to its store, so that a restart in between
    /// neither forgets what came in nor takes it for a change made here.
    var save: (() -> Void)?
    fileprivate(set) var isChanged = false

    /// What the stores were handed since the book was last written down. A store may write its own file first, and with the app stopped
    /// in between, the next start would take what came in for a change made here just now (BUG 848). So `note` writes it beside the
    /// book before a store gets any of it, and `noted` brings it back.
    fileprivate var coming: [String: LinkItem] = [:]
    /// Says whether it could be written.
    var note: ((Data) -> Bool)?
    private var isNoteDue = false
    fileprivate var cameBefore: [String: LinkItem] = [:]
    /// Joined lists look after themselves (`owedFrom`), and of large or secret values the book has nothing to compare.
    /// An earlier change that still isn't in the book's file stays noted: its store may have been saved with that one (BUG 869).
    fileprivate func note(_ keys: some Sequence<String>, for table: LinkTable) {
        guard note != nil else { return }
        let news = keys.reduce(into: [String: LinkItem]()) { out, key in
            guard let item = items[key], coming[key] == nil, let line = table.owner(key).map({ table.lines[$0] }), !line.joins, line.load == nil else { return }
            out[key] = item
        }
        guard !news.isEmpty else { return }
        coming.merge(news) { $1 }
        isNoteDue = true
        noteAgain()
    }
    /// The note holds one change a title. Before the next one is taken in, the book gets the first (BUG 869).
    fileprivate func makeWay(for incoming: [String: LinkItem]) {
        if incoming.contains(where: { key, item in coming[key].map { $0.at < item.at } == true }) { save?() }
    }
    /// There may be room for it by now.
    func noteAgain() { if isNoteDue, let note { isNoteDue = !note(LinkSync.value(coming).data) } }
    /// `data`: the note of the last time, for the next look.
    func noted(_ data: Data?, now: Double) {
        coming = data.map { LinkSync.items(LinkValue(data: $0), now: now, max: .max) } ?? [:]
        cameBefore = coming
    }
    /// The book is in its file. True when the note has done its work: a store that can't be opened yet still needs its part.
    func written(_ table: LinkTable) -> Bool {
        cameBefore = cameBefore.filter { table.owner($0.key) != nil }
        (coming, isNoteDue) = (cameBefore, false)
        return coming.isEmpty
    }

    /// The newest time known for a key, also of a removal that is held: what is done here comes after it and ends the hold.
    fileprivate func past(_ key: String) -> Double { max(items[key]?.at ?? 0, held.removeValue(forKey: key)?.at ?? 0) }

    init() {}
    init(data: Data?, now: Double) {
        guard let data, let raw = LinkValue(data: data) else { return }
        items = LinkSync.items(raw["items"], now: now, max: .max)
        for (key, row) in raw["items"]?.object ?? [:] where row["v"] == nil { items[key] = row["at"]?.number.map { LinkItem(at: $0, v: Self.inStore) } }
        marks = (raw["marks"]?.object ?? [:]).compactMapValues(\.string)
        lines = Set((raw["lines"]?.array ?? []).compactMap(\.string))
        held = LinkHold.read(raw["held"])
        healed = (raw["healed"]?.object ?? [:]).compactMapValues(\.number)
        owed = Set((raw["owed"]?.array ?? []).compactMap(\.string))
        owedFrom = (raw["owedFrom"]?.object ?? [:]).compactMapValues { row in row["at"]?.number.flatMap { at in row["v"].map { LinkItem(at: at, v: $0) } } }
        refused = Set((raw["refused"]?.array ?? []).compactMap(\.string))
        aside = (raw["aside"]?.object ?? [:]).compactMapValues(\.number)
        known = (raw["known"]?.object ?? [:]).compactMapValues { $0.object?.compactMapValues(LinkKnown.init) }
        beyond = (raw["beyond"]?.object ?? [:]).compactMapValues { $0.array.map { Set($0.compactMap(\.string)) } }
        hid = (raw["hid"]?.object ?? [:]).compactMapValues(\.number)
        back = (raw["back"]?.object ?? [:]).compactMapValues { $0.object?.compactMapValues(\.number) }
        long = (raw["long"]?.object ?? [:]).compactMapValues(LongList.init)
        if let keys = raw["part"]?.array { part = Set(keys.compactMap(\.string)) } else {
            // From before this was noted. A version up to 1.6.0 also drops the word that a list is cut off when it changes one.
            part = Set(items.filter { $0.value.v["items"]?.array != nil && (LinkSync.isCut($0.value.v) || LinkSync.isLong($0.value.v)) }.keys)
        }
    }

    /// As if this had never been synced here, so that it comes in again as the others have it.
    func forget(_ key: String) {
        items[key] = nil
        marks[key] = nil
        aside[key] = nil
        beyond[key] = nil
        back[key] = nil
        hid[key] = nil
        part.remove(key)
        owedFrom[key] = nil
        long[key] = nil
        for peer in known.keys { known[peer]?[key] = nil }
        isChanged = true
    }

    func refuse(_ key: String) { if refused.insert(key).inserted { isChanged = true } }
    fileprivate func welcome(_ key: String) { if refused.remove(key) != nil { isChanged = true } }

    /// Stands for a title's value that was left out of the stored book: the store has it, and `look` puts it back in.
    static let inStore = LinkValue.object(["in": .string("store")])

    /// The book as bytes to store, once after each change. `brief`: where there is little room, a large one goes without the
    /// titles' names and posters, which the store here has anyway.
    func takeChanges(brief: Bool = false) -> Data? {
        guard isChanged else { return nil }
        isChanged = false
        let isBrief = brief && items.count > LinkSync.maxItems
        let rows = items.reduce(into: [String: LinkValue]()) { out, row in
            let isHeld = isBrief && !row.value.v.isNull && marks[row.key] != nil && LinkSync.isTitle(row.key)
            out[row.key] = isHeld || row.value.v == Self.inStore ? .object(["at": .number(row.value.at)]) : row.value.row
        }
        var out: [String: LinkValue] = ["items": .object(rows), "marks": .object(marks.mapValues(LinkValue.string)),
                                        "lines": .array(lines.sorted().map(LinkValue.string)), "healed": .object(healed.mapValues(LinkValue.number))]
        if !held.isEmpty { out["held"] = LinkHold.value(held) }
        if !owed.isEmpty { out["owed"] = .array(owed.sorted().map(LinkValue.string)) }
        if !owedFrom.isEmpty { out["owedFrom"] = .object(owedFrom.mapValues(\.row)) }
        if !refused.isEmpty { out["refused"] = .array(refused.sorted().map(LinkValue.string)) }
        aside = aside.filter { isAside($0.key) }
        if !aside.isEmpty { out["aside"] = .object(aside.mapValues(LinkValue.number)) }
        let known = known.filter { !$0.value.isEmpty }
        if !known.isEmpty { out["known"] = .object(known.mapValues { .object($0.mapValues(\.value)) }) }
        if !beyond.isEmpty { out["beyond"] = .object(beyond.mapValues { .array($0.sorted().map(LinkValue.string)) }) }
        if !hid.isEmpty { out["hid"] = .object(hid.mapValues(LinkValue.number)) }
        if !back.isEmpty { out["back"] = .object(back.mapValues { .object($0.mapValues(LinkValue.number)) }) }
        if !long.isEmpty { out["long"] = .object(long.mapValues(\.value)) }
        out["part"] = .array(part.filter { items[$0] != nil }.sorted().map(LinkValue.string))
        return LinkValue.object(out).data
    }
}

/// How somebody else had a list: enough to tell what was put on it or taken off since.
struct LinkKnown: Equatable {
    var at: Double
    var name: String?
    var ids: Set<String>
    /// It was longer than what travels, so a title that isn't in it may still be on it.
    var isCut: Bool
    /// What was put on it since a version without a log last sent it. Nobody knows whether that version has seen these.
    var unseen: Set<String> = []

    init(_ item: LinkItem) {
        at = item.at
        name = item.v["name"]?.string
        ids = Set(LinkSync.listRows(item.v).map(\.id))
        isCut = LinkSync.isCut(item.v)
    }
    init?(_ raw: LinkValue) {
        guard let at = raw["at"]?.number, let ids = raw["ids"]?.array else { return nil }
        self.at = at
        name = raw["name"]?.string
        self.ids = Set(ids.compactMap(\.string))
        isCut = raw["cut"]?.bool == true
        unseen = Set((raw["unseen"]?.array ?? []).compactMap(\.string))
    }
    var value: LinkValue {
        var out: [String: LinkValue] = ["at": .number(at), "ids": .array(ids.sorted().map(LinkValue.string))]
        if let name { out["name"] = .string(name) }
        if isCut { out["cut"] = .bool(true) }
        if !unseen.isEmpty { out["unseen"] = .array(unseen.sorted().map(LinkValue.string)) }
        return .object(out)
    }
}

/// When titles were put on a list and taken off it. It travels in the list's value as `log`. Older versions don't look at it
/// and pass it on as it is; when one of them changes the list, it goes out without.
struct LinkLog: Equatable {
    /// Everything not named below was so at this time.
    var since: Double
    /// Titles that are on the list, and titles that aren't, with the moment they came or went.
    var on: [String: Double] = [:]
    var off: [String: Double] = [:]
    var named: Double?
    /// Titles that came back because a version without a log left them out and may just not have heard of them (BUG 843).
    /// When one does the same again, it did take them off.
    var again: Set<String> = []
    fileprivate static let room = 12 * 1024

    init(since: Double) { self.since = since }
    init?(_ list: LinkValue) {
        guard let raw = list["log"], let since = raw["since"]?.number, since >= 0 else { return nil }
        self.since = min(since.rounded(.down), LinkSync.latest)
        // By moment, since many titles often come or go at once.
        func read(_ rows: LinkValue?) -> [String: Double] {
            var out: [String: Double] = [:]
            for (text, ids) in rows?.object ?? [:] {
                guard let at = Double(text)?.rounded(.down), at > self.since, at <= LinkSync.latest else { continue }
                for id in (ids.array ?? []).compactMap(\.string) { out[id] = max(out[id] ?? 0, at) }
            }
            return out
        }
        let here = Set(LinkSync.listRows(list).map(\.id))
        on = read(raw["on"]).filter { here.contains($0.key) }
        off = read(raw["off"]).filter { !here.contains($0.key) }
        named = raw["named"]?.number.flatMap { $0.rounded(.down) > self.since && $0 <= LinkSync.latest ? $0.rounded(.down) : nil }
        again = Set((raw["again"]?.array ?? []).compactMap(\.string)).intersection(here)
    }
    var value: LinkValue {
        func write(_ rows: [String: Double]) -> LinkValue {
            .object(Dictionary(grouping: rows.keys) { String(Int64(rows[$0]!)) }.mapValues { .array($0.sorted().map(LinkValue.string)) })
        }
        var out: [String: LinkValue] = ["since": .number(since), "on": write(on), "off": write(off)]
        if let named { out["named"] = .number(named) }
        if !again.isEmpty { out["again"] = .array(again.sorted().prefix(100).map(LinkValue.string)) }
        return .object(out)
    }
    /// The oldest go when it gets too long: how the list was at that moment then counts as a whole.
    mutating func shorten() {
        var size = 0, seen: Double?
        for (id, at) in (Array(on) + Array(off)).sorted(by: { $0.value > $1.value }) {
            size += id.utf8.count + 3 + (at == seen ? 0 : 20)
            seen = at
            guard size > Self.room else { continue }
            since = at
            on = on.filter { $0.value > at }
            off = off.filter { $0.value > at }
            if let named, named <= at { self.named = nil }
            return
        }
    }
}

/// What one side says about a list's titles.
private struct LinkClaims {
    let ids: Set<String>
    private(set) var off: Set<String> = []
    /// Not on its list, but it may not have heard of them.
    private(set) var spared: Set<String> = []
    /// When it got its name; nil when this side doesn't know better.
    private(set) var named: Double?
    private var log: LinkLog
    private let isCut: Bool
    /// Without a log of its own: how it was before, and when it was changed.
    private var base: (ids: Set<String>, isCut: Bool, at: Double)?
    /// Titles this side may never have heard of: the other device last didn't have them, a version without a log may have written
    /// over them, or the two never met and one of them noted that it put them on.
    private let isNews: (String) -> Bool

    init(_ side: LinkItem, _ log: LinkLog?, other: LinkLog?, otherSide: LinkValue, otherAt: Double, base known: LinkKnown?) {
        ids = Set(LinkSync.listRows(side.v).map(\.id))
        isCut = LinkSync.isCut(side.v)
        self.log = log ?? LinkLog(since: side.at)
        isNews = { id in known.map { $0.unseen.contains(id) || (!$0.isCut && !$0.ids.contains(id)) } ?? (other?.on[id] != nil) }
        named = self.log.named ?? self.log.since
        off = Set(self.log.off.keys)
        guard log == nil else { return }
        if let known {
            base = (known.ids, known.isCut, side.at)
            if side.v["name"]?.string == known.name { named = nil }
        } else if let other, side.at > other.since {
            // Never met before: it started from what the other side had before anything was noted.
            let start = Set(LinkSync.listRows(otherSide).map(\.id)).filter { other.on[$0] == nil }
            base = (start.union(other.off.keys), LinkSync.isCut(otherSide), side.at)
            if other.named != nil || side.v["name"] == otherSide["name"] { named = nil }
        }
        // Changed there before it heard of these: nobody took them off (BUG 671).
        if let base, !base.isCut, !isCut {
            off = base.ids.subtracting(ids)
            // It looks the same when somebody took one of them off there, and when something else was put on and taken off again (BUG 843).
            // So they come back once. Left out once more, with nothing else changed, they were taken off.
            if let known, !known.unseen.isEmpty {
                let isOnly = Self.onlyFewer(known, side.v, otherSide), late = off.intersection(known.unseen)
                off.subtract(late)
                // Once more is later than when they came back: devices that meet in between can both hear the very same list.
                // And that they came back has to have been on GitHub: before that nobody there can have left them out again (BUG 917).
                let back = side.at > otherAt && known.at >= otherAt ? other?.again ?? [] : []
                if isOnly { (off, spared) = (off.union(late.intersection(back)), late.subtracting(back)) }
            }
        }
        guard !off.isEmpty, ids.count > LinkSync.listMax - 50 || side.v.data.count > LinkSync.nearlyFull else { return }
        // So long that it may only have got the first titles, from a list this device hasn't seen: then the last ones say nothing.
        let rows = LinkSync.listRows(otherSide).map(\.id)
        if LinkSync.isCut(otherSide) { off.formIntersection(rows) }
        let end = rows.lastIndex { ids.contains($0) && other?.on[$0] == nil } ?? -1
        off.subtract(rows.dropFirst(end + 1).filter { other?.on[$0] == nil })
    }

    /// Nothing was done to this list but taking off titles that were put on lately: whoever did that had it as it is on the other side.
    private static func onlyFewer(_ known: LinkKnown, _ value: LinkValue, _ otherSide: LinkValue) -> Bool {
        let ids = LinkSync.listRows(value).map(\.id), here = Set(ids)
        return value["name"]?.string == known.name && here.isSubset(of: known.ids) && known.ids.subtracting(here).isSubset(of: known.unseen)
            && LinkSync.listRows(otherSide).map(\.id).filter(here.contains) == ids
    }

    func title(_ id: String) -> (at: Double, isOn: Bool)? {
        if let base {
            if ids.contains(id) { return base.ids.contains(id) ? (0, true) : (base.at, true) }
            return off.contains(id) ? (base.at, false) : nil
        }
        if ids.contains(id) { return (log.on[id] ?? log.since, true) }
        if let at = log.off[id] { return (at, false) }
        // Nobody says it was taken off. The log may have started later than it was put on, from the list of a version without one (BUG 902).
        return isCut || isNews(id) ? nil : (log.since, false)
    }
}

// MARK: - Long lists

/// A list too long for one value: every title of it, with the moment it came or went and its place. It travels in 16 parts, in files
/// of their own (`LongFiles`), while `list|` goes on carrying the first titles for older versions. A title that isn't named is
/// unknown, never taken off. The rules are in swarm's long-lists-format.md; the desktop has the same.
struct LongList: Equatable {
    struct Place: Equatable { var number: Double, at: Double }
    /// `again`: when a version without a log left it out and it came back for that, or 0 (BUG 843).
    struct Title: Equatable { var at: Double, place: Place, again = 0.0 }
    /// `list|` as it was on GitHub last.
    struct Last: Equatable { var at: Double, name: String?, ids: [String], unseen: Set<String>, isLong: Bool, hasOrder = true }
    struct Told: Equatable { var at = 0.0, times = 0 }
    /// What the store here has. Kept from before a change until the store has got it, so that a stop in between is no change of anybody's.
    struct Shown: Equatable { var ids: [String], name: String }

    static let parts = 16, from = 200, fromSize = 40 * 1024, partMax = 60 * 1024, readMax = 64 * 1024
    static let family = "list.part|"
    private static let day = 86_400_000.0
    static let kept = 90 * 86_400_000.0

    var titles: [String: Title] = [:]
    var off: [String: Double] = [:]
    var name = "", nameAt = 0.0
    /// The newest `list|` that was too long for what an older version leaves out to say anything.
    var long = 0.0
    /// When the whole list was last taken away.
    var gone = 0.0
    /// In a `list|` written here, everything without a moment of its own was so at this time.
    var since = 1.0

    // Only on this device
    var last: Last?
    var shown: Shown?
    /// Titles of the list that the store here doesn't have.
    var missing: Set<String> = []
    /// What titles are called and look like, where somebody else told it.
    var rows: [String: LinkValue] = [:]
    /// What others put in a part that this version doesn't know.
    var more: [Int: [String: LinkValue]] = [:]
    /// Something in it changed since `list|` was last looked at.
    var isNew = true
    /// The latest title this device put into a `list|` that lacked it, and how many times that was the latest (BUG 935).
    var told = Told()

    /// The latest moment of anything in it.
    var newest: Double { titles.reduce(max(nameAt, gone)) { max($0, $1.value.at) } }
    /// Says the same about the list, whatever else differs.
    func isSame(as other: LongList) -> Bool {
        titles == other.titles && off == other.off && name == other.name && nameAt == other.nameAt && long == other.long && gone == other.gone
    }
    /// Only what the store here lacks has to be remembered.
    mutating func letGo() { rows = rows.filter { missing.contains($0.key) } }

    /// The titles as they stand on the list.
    var ids: [String] { titles.sorted { ($0.value.place.number, $0.key) < ($1.value.place.number, $1.key) }.map(\.key) }
    var base: Shown { shown ?? Shown(ids: ids.filter { !missing.contains($0) }, name: name) }

    /// FNV-1a over the id.
    static func part(_ id: String) -> Int { Int(id.utf8.reduce(UInt32(2_166_136_261)) { ($0 ^ UInt32($1)) &* 16_777_619 } % UInt32(parts)) }

    // MARK: Two of them

    /// One of two copies: what is filled in beats what is empty, and of two filled ones always the same one counts.
    static func filled(_ a: LinkValue?, _ b: LinkValue?) -> LinkValue? {
        guard let a = a?.object else { return b }
        guard let b = b?.object else { return .object(a) }
        func isEmpty(_ v: LinkValue) -> Bool { v.isNull || v.string == "" }
        return .object(a.merging(b) { x, y in
            if x == y || isEmpty(y) { return x }
            if isEmpty(x) { return y }
            return y.data.lexicographicallyPrecedes(x.data) ? y : x
        })
    }
    private static func later(_ a: Place, _ b: Place) -> Place { a.at == b.at ? (a.number <= b.number ? a : b) : a.at > b.at ? a : b }

    /// Takes over a name when it is the later one; at the same moment always the same one.
    mutating func call(_ new: String, at: Double) {
        guard !new.isEmpty, at > nameAt || name.isEmpty || (at == nameAt && new.utf8.lexicographicallyPrecedes(name.utf8)) else { return }
        (name, nameAt) = (new, at)
    }

    mutating func join(_ other: LongList, today: Double) {
        for (id, new) in other.titles {
            guard var held = titles[id] else { titles[id] = new; continue }
            if new.at > held.at { (held.at, held.again) = (new.at, new.again) } else if new.at == held.at { held.again = max(held.again, new.again) }
            held.place = Self.later(held.place, new.place)
            titles[id] = held
        }
        off.merge(other.off) { max($0, $1) }
        rows.merge(other.rows) { Self.filled($0, $1)! }
        more.merge(other.more) { $0.merging($1) { a, b in b.data.lexicographicallyPrecedes(a.data) ? b : a } }
        call(other.name, at: other.nameAt)
        (long, gone) = (max(long, other.long), max(gone, other.gone))
        tidy(today: today)
    }

    /// The later of coming and going counts; at the same moment a title stays.
    mutating func tidy(today: Double) {
        if today - gone > Self.kept { gone = 0 }
        if gone > 0 { titles = titles.filter { $0.value.at > gone } }
        for (id, at) in off {
            guard let title = titles[id] else { if today - at > Self.kept || at <= gone { off[id] = nil }; continue }
            if title.at >= at { off[id] = nil; continue }
            // From a clock that is far ahead. It counts when its day has come.
            if at > today + Self.day, title.at <= today + Self.day { continue }
            titles[id] = nil
            if today - at > Self.kept { off[id] = nil }
        }
    }

    // MARK: Places

    /// Gives `new` their places as they stand in `row`, each between its neighbours there.
    mutating func place(_ new: [String: Title], in row: [String], at moment: Double) {
        guard !new.isEmpty else { return }
        var numbers = titles.filter { new[$0.key] == nil }.map(\.value.place.number).sorted()
        func number(_ id: String?) -> Double? { id.flatMap { new[$0] == nil ? titles[$0]?.place.number : nil } }
        func next(_ n: Double) -> Double? { var (a, b) = (0, numbers.count); while a < b { let m = (a + b) / 2; if numbers[m] > n { b = m } else { a = m + 1 } }; return a < numbers.count ? numbers[a] : nil }
        func before(_ n: Double) -> Double? { var (a, b) = (0, numbers.count); while a < b { let m = (a + b) / 2; if numbers[m] < n { a = m + 1 } else { b = m } }; return a > 0 ? numbers[a - 1] : nil }
        var i = 0, last: String?
        while i < row.count {
            guard new[row[i]] != nil else { if titles[row[i]] != nil { last = row[i] }; i += 1; continue }
            var j = i, group: [String] = []
            while j < row.count, new[row[j]] != nil || titles[row[j]] == nil { if new[row[j]] != nil { group.append(row[j]) }; j += 1 }
            let step = Double(group.count + 1), after = j < row.count ? number(row[j]) : nil
            var low: Double, high: Double
            if let n = number(last) { (low, high) = (n, next(n) ?? n + 1024 * step) } else if let n = after { (low, high) = (before(n) ?? n - 1024 * step, n) } else {
                high = numbers.first ?? 1024 * step
                low = high - 1024 * step
            }
            if (high - low) / step < 1e-4 {
                // No number is left between them.
                for (n, id) in ids.enumerated() where new[id] == nil {
                    guard let old = titles[id]?.place.at else { continue }
                    titles[id]?.place = Place(number: Double(n + 1) * 1024, at: max(moment, old))
                }
                numbers = titles.filter { new[$0.key] == nil }.map(\.value.place.number).sorted()
                if let n = number(last) { (low, high) = (n, next(n) ?? n + 1024 * step) } else if let n = after { (low, high) = (before(n) ?? n - 1024 * step, n) }
            }
            for (n, id) in group.enumerated() {
                var title = new[id]!
                title.place.number = low + (high - low) * Double(n + 1) / step
                titles[id] = title
            }
            i = j
        }
    }
    /// The longest run that is still in order stays, the others were moved.
    static func moved(_ was: [String], _ now: [String]) -> [String] {
        let place = Dictionary(was.enumerated().map { ($1, $0) }) { a, _ in a }
        guard zip(was, now).contains(where: { $0 != $1 }) else { return [] }
        var ends: [Int] = [], links = [Int](repeating: -1, count: now.count)
        let row = now.map { place[$0] ?? 0 }
        for (i, n) in row.enumerated() {
            var (a, b) = (0, ends.count)
            while a < b { let m = (a + b) / 2; if row[ends[m]] < n { a = m + 1 } else { b = m } }
            if a > 0 { links[i] = ends[a - 1] }
            if a == ends.count { ends.append(i) } else { ends[a] = i }
        }
        var stay: Set<Int> = [], i = ends.last ?? -1
        while i >= 0 { stay.insert(i); i = links[i] }
        return now.indices.filter { !stay.contains($0) }.map { now[$0] }
    }
    private mutating func order(_ was: [String], _ now: [String], at: Double) {
        let here = Set(was).intersection(now).filter { titles[$0] != nil }
        let now = now.filter(here.contains)
        // They already stand like this here.
        guard ids.filter(here.contains) != now else { return }
        let moved = Self.moved(was.filter(here.contains), now)
        var new: [String: Title] = [:]
        for id in moved { new[id] = titles[id].map { Title(at: $0.at, place: Place(number: 0, at: max(at, $0.place.at + 1)), again: $0.again) } }
        place(new, in: now, at: at)
    }

    // MARK: Changed here

    /// What the person did to it on this device since the last look. `now`: the real time if it is known. With a clock days ahead what is
    /// taken off here would else wait on every device until that day.
    mutating func look(_ here: Shown, now: Double) -> Bool {
        let had = base
        guard had != here else { return false }
        let old = Set(had.ids), new = Set(here.ids)
        for id in had.ids where !new.contains(id) {
            guard let title = titles.removeValue(forKey: id) else { continue }
            // One from a clock that is far ahead may be waiting. Put on again after this, the title has to be later than that one too.
            off[id] = max(now, title.at + 1, off[id] ?? 0)
            rows[id] = nil
        }
        var added: [String: Title] = [:]
        for id in here.ids where !old.contains(id) && titles[id] == nil {
            let at = max(now, (off.removeValue(forKey: id) ?? 0) + 1, gone + 1)
            added[id] = Title(at: at, place: Place(number: 0, at: at))
        }
        place(added, in: here.ids, at: now)
        order(had.ids, here.ids, at: now)
        if here.name != had.name, here.name != name { let at = max(now, nameAt + 1); (name, nameAt) = (here.name, at) }
        isNew = true
        settle(here)
        return true
    }
    /// The store has this now, and nobody did anything.
    mutating func settle(_ here: Shown) {
        let new = Set(here.ids)
        missing = Set(titles.keys).subtracting(new)
        rows = rows.filter { titles[$0.key] != nil }
        shown = nil
        if base != here { shown = here }
    }

    // MARK: What came in as `list|`

    /// A version without parts, or one with them for the others, has the list like this. `isHub`: it is from GitHub. `judges`: every part was
    /// read in this same round, so what a version without a log left out may count. `before`: how somebody linked had it last.
    mutating func take(_ item: LinkItem, isHub: Bool, judges: Bool, before: Set<String>?, today: Double) {
        isNew = true
        guard item.v["items"]?.array != nil else {
            gone = max(gone, item.at)
            if isHub { last = nil }
            return tidy(today: today)
        }
        var here: Set<String> = []
        let row = LinkSync.listRows(item.v).filter { here.insert($0.id).inserted }, ids = row.map(\.id)
        let wasLong = LinkSync.isLong(item.v) || item.v["more"]?.bool == true
        for (id, value) in row { rows[id] = Self.filled(rows[id], .object((value.object ?? [:]).filter { ["id", "type", "name", "poster"].contains($0.key) })) }
        // Brought back by somebody who hadn't heard that the list was taken away.
        let least = gone > 0 && item.at > gone ? gone + 1 : 0
        var new: [String: Title] = [:]
        func add(_ id: String, _ at: Double, again: Double = 0) {
            off[id] = nil
            new[id] = Title(at: max(at, least), place: Place(number: 0, at: max(at, least)), again: again)
        }
        if let log = LinkLog(item.v) {
            since = max(since, log.since)
            for id in ids {
                let at = log.on[id] ?? log.since, again = log.again.contains(id) ? item.at : 0
                if let held = titles[id] {
                    if at > held.at { (titles[id]!.at, titles[id]!.again) = (at, again) } else if at == held.at, held.again == 0 { titles[id]!.again = again }
                } else if at >= off[id] ?? 0 { add(id, at, again: again) }
            }
            for (id, at) in log.off { off[id] = max(off[id] ?? 0, at) }
            if let name = item.v["name"]?.string { call(name, at: log.named ?? log.since) }
        } else {
            let known = isHub ? last.map { Set($0.ids) } : before, isFirst = known == nil || (last?.at ?? item.at) <= gone
            for id in ids where titles[id] == nil {
                if let at = off[id] {
                    if !isFirst || least > 0, known?.contains(id) != true { add(id, max(item.at, at + 1)) }
                } else { add(id, isFirst && least == 0 ? 1 : item.at) }
            }
            if isHub, judges, let last, !last.isLong, !wasLong, last.at > long, here.isSubset(of: last.ids) {
                let gone = last.ids.filter { !here.contains($0) }
                if last.ids.count <= LinkSync.listMax - 50, item.v.data.count + gone.count * 200 <= LinkSync.nearlyFull {
                    let isOnly = item.v["name"]?.string == last.name && gone.allSatisfy(last.unseen.contains) && (!last.hasOrder || last.ids.filter(here.contains) == ids)
                    for id in gone {
                        guard let title = titles[id] else { continue }
                        // It may never have heard of this one: then it comes back once (BUG 843). Left out again, it only counts when it
                        // had come back on GitHub by then (BUG 917).
                        if last.unseen.contains(id), title.again == 0 || title.again >= item.at || last.at <= title.again || !isOnly {
                            if isOnly { titles[id]!.again = max(title.again, item.at) }
                            continue
                        }
                        off[id] = max(item.at, title.at + 1)
                    }
                }
            }
            if let name = item.v["name"]?.string {
                if isFirst { if self.name.isEmpty || least > 0 { call(name, at: max(1, least)) } } else if isHub, name != last?.name { call(name, at: item.at) }
            }
        }
        place(new, in: ids, at: item.at)
        if isHub, let last, last.hasOrder { order(last.ids, ids, at: item.at) }
        if isHub { note(item) }
        if wasLong { long = max(long, item.at) }
        tidy(today: today)
    }
    /// `list|` is like this on GitHub now.
    mutating func note(_ item: LinkItem) {
        guard item.v["items"]?.array != nil else { last = nil; return }
        var here: Set<String> = []
        let ids = LinkSync.listRows(item.v).map(\.id).filter { here.insert($0).inserted }
        // Another device with a log answers for itself. An older version may have seen less than what is there.
        let unseen = LinkLog(item.v) == nil ? [] : last.map { $0.unseen.union(here.subtracting($0.ids)).intersection(here) } ?? here
        last = Last(at: item.at, name: item.v["name"]?.string, ids: ids, unseen: unseen, isLong: LinkSync.isLong(item.v) || item.v["more"]?.bool == true)
        if last!.isLong { long = max(long, item.at) }
    }

    // MARK: Parts

    /// A part as it is in a file. Null: the list was taken away. False when it can't be read; then it says nothing, and stays as it is.
    mutating func read(_ row: LinkValue, _ n: Int) -> Bool {
        guard let at = row["at"]?.number, at >= 0, let v = row["v"] else { return false }
        if v.isNull { gone = max(gone, min(at, LinkSync.latest)); return true }
        guard var raw = v.object, let items = raw["items"]?.array, v.data.count <= Self.readMax else { return false }
        func moment(_ v: LinkValue?) -> Double? { v?.number.flatMap { $0 >= 0 ? min($0.rounded(.down), LinkSync.latest) : nil } }
        for item in items {
            guard var row = item.object, let id = row["id"]?.string, !id.isEmpty, id.count <= 200, Self.part(id) == n, let at = moment(row["at"]) else { continue }
            let place = row["pos"]?.array ?? []
            titles[id] = Title(at: at, place: Place(number: place.first?.number ?? 0, at: moment(place.dropFirst().first) ?? 0), again: moment(row["again"]) ?? 0)
            for key in ["at", "pos", "again"] { row[key] = nil }
            rows[id] = .object(row)
        }
        for (text, ids) in raw["off"]?.object ?? [:] {
            guard let at = Double(text)?.rounded(.down), at > 0, at <= LinkSync.latest else { continue }
            for id in (ids.array ?? []).compactMap(\.string) where Self.part(id) == n { off[id] = max(off[id] ?? 0, at) }
        }
        if let name = raw["name"]?.array, let text = name.first?.text(120) { call(text, at: moment(name.dropFirst().first) ?? 1) }
        long = max(long, moment(raw["long"]) ?? 0)
        gone = max(gone, moment(raw["gone"]) ?? 0)
        for key in ["items", "off", "name", "long", "gone"] { raw[key] = nil }
        if !raw.isEmpty { more[n] = raw }
        return true
    }

    /// The parts with something in them, made to fit: what was taken off first, then the titles put on last. `row`: a title for others.
    func written(_ wanted: Set<Int>? = nil, row: (String) -> LinkValue?) -> [Int: LinkItem] {
        var going: [Int: [(String, Double)]] = [:], coming: [Int: [(String, Title)]] = [:], out: [Int: LinkItem] = [:]
        for (id, at) in off { going[Self.part(id), default: []].append((id, at)) }
        for (id, title) in titles { coming[Self.part(id), default: []].append((id, title)) }
        for n in 0..<Self.parts where wanted?.contains(n) != false {
            var v = more[n] ?? [:], size = 300 + LinkValue.object(v).data.count, moment = max(1, gone), gone: [String: [LinkValue]] = [:], items: [LinkValue] = []
            func fits(_ more: Int) -> Bool { size += more; return size <= Self.partMax }
            for (id, at) in (going[n] ?? []).sorted(by: { (-$0.1, $0.0) < (-$1.1, $1.0) }) {
                let text = String(Int64(at))
                guard fits(id.utf8.count + 3 + (gone[text] == nil ? 22 : 0)) else { break }
                gone[text, default: []].append(.string(id))
                moment = max(moment, at)
            }
            for (id, title) in (coming[n] ?? []).sorted(by: { (-$0.1.at, $0.0) < (-$1.1.at, $1.0) }) {
                var item = row(id)?.object ?? [:]
                item["id"] = .string(id)
                item["at"] = .number(title.at)
                item["pos"] = .array([.number(title.place.number), .number(title.place.at)])
                if title.again > 0 { item["again"] = .number(title.again) }
                let value = LinkValue.object(item)
                guard fits(value.data.count + 1) else { break }
                items.append(value)
                moment = max(moment, title.at, title.place.at, title.again)
            }
            if n == 0 {
                if !name.isEmpty { v["name"] = .array([.string(name), .number(nameAt)]); moment = max(moment, nameAt) }
                if long > 0 { v["long"] = .number(long); moment = max(moment, long) }
            }
            if self.gone > 0 { v["gone"] = .number(self.gone) }
            guard !v.isEmpty || !items.isEmpty || !gone.isEmpty else { continue }
            v["items"] = .array(items.sorted { ($0["id"]?.string ?? "") < ($1["id"]?.string ?? "") })
            v["off"] = .object(gone.mapValues { .array($0.sorted { $0.string ?? "" < $1.string ?? "" }) })
            out[n] = LinkItem(at: moment, v: .object(v))
        }
        return out
    }
    /// Two devices with the same digest know the same.
    var digest: String {
        var text = titles.map { "\($0.key) \($0.value.at) \($0.value.place.number) \($0.value.place.at) \($0.value.again)" }.sorted()
        text += off.map { "- \($0.key) \($0.value)" }.sorted() + [name, "\(nameAt) \(long) \(gone)"]
        return SHA256.hash(data: Data(text.joined(separator: "\n").utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
    }

    // MARK: `list|` for older versions

    /// `list|` as it should go out, or nil when the one there is (`held`) still does. Two devices that count its room differently
    /// must not write it in turns, so a little less than would fit is no reason.
    func front(_ held: LinkItem?, now: Double, row: (String) -> LinkValue?) -> LinkItem? {
        let ids = ids, there = held.map { LinkSync.listRows($0.v) } ?? [], was = there.map(\.id), old = Set(was)
        let isGone = held.map { $0.v["items"]?.array == nil } ?? true, saysMore = held?.v["more"]?.bool == true, at = held?.at ?? 0
        let top = ids.prefix(LinkSync.listMax), isOff = was.contains { titles[$0] == nil }
        let isNamed = !name.isEmpty && held?.v["name"]?.string != name && nameAt > at
        let lacks = top.contains { !old.contains($0) }
        func isMoved(_ ids: some Sequence<String>) -> Bool {
            let shared = ids.filter(old.contains), here = Set(shared)
            return shared != was.filter(here.contains) && shared.contains { titles[$0]!.place.at > at }
        }
        guard isGone ? !ids.isEmpty : isOff || isNamed || lacks || (saysMore && ids.count <= was.count) || isMoved(top) else { return nil }

        var log = LinkLog(since: since), value: [String: LinkValue] = held?.v.object?.filter { !["items", "more", "log", "name"].contains($0.key) } ?? [:]
        value["name"] = .string(name)
        // What was taken off comes first: with a title still on the list there, a version with a log would put it back.
        var room = LinkLog.room, isCut = false, moments: Set<Double> = []
        func fits(_ id: String, _ at: Double) -> Bool {
            let size = id.utf8.count + 3 + (moments.contains(at) ? 0 : 20)
            guard room >= size else { isCut = true; return false }
            room -= size
            moments.insert(at)
            return true
        }
        let away = off.filter { titles[$0.key] == nil }.sorted { (-$0.value, $0.key) < (-$1.value, $1.key) }
        for (id, at) in away where old.contains(id) { log.off[id] = max(at, since + 1); room -= id.utf8.count + 23 }
        room = max(room, 0)
        if nameAt > since { log.named = nameAt }
        for (id, at) in away where !old.contains(id) && at > since { guard fits(id, at) else { break }; log.off[id] = at }
        for (id, title) in top.map({ ($0, titles[$0]!) }).filter({ $0.1.at > since }).sorted(by: { (-$0.1.at, $0.0) < (-$1.1.at, $1.0) }) {
            guard fits(id, title.at) else { break }
            log.on[id] = title.at
        }
        let before = Dictionary(there.map { ($0.id, $0.row) }) { a, _ in a }
        let rows = top.map { Self.filled(row($0), before[$0]) ?? .object(["id": .string($0)]) }
        let count = LinkSync.listCount(rows, room: LinkSync.maxValue - log.value.data.count - value.reduce(0) { $0 + $1.value.data.count + $1.key.utf8.count + 4 }), new = Array(top.prefix(count)), fresh = Set(new)
        isCut = isCut || count < ids.count
        // With a clock that is ahead the list there looks later than what was put on after it (BUG 935). Whoever wrote it didn't know a title
        // when one put on before that one, or never touched, has a place: an older version leaves out the oldest first, and one with parts
        // leaves out the end. Three times at most: two older ones that keep leaving it out would go on without end.
        let theirs = held.flatMap { LinkLog($0.v) }, oldest = theirs.flatMap { theirs in was.map { theirs.on[$0] ?? 0 }.min() } ?? .infinity
        let isMissed = new[...(new.lastIndex(where: old.contains) ?? -1)].contains { id in
            guard !old.contains(id), let at = log.on[id], at > told.at || told.times < 3 else { return false }
            return at > oldest && at > theirs?.since ?? .infinity
        }
        guard isGone || isOff || isNamed || isMissed || isMoved(new) || new.contains(where: { !old.contains($0) && (titles[$0]!.at > at || !saysMore) })
                || (saysMore && !isCut) || (saysMore && count >= was.count + 20 && !fresh.isSubset(of: old)) else { return nil }
        log.on = log.on.filter { fresh.contains($0.key) }
        value["items"] = .array(Array(rows.prefix(count)))
        if isCut { value["more"] = .bool(true) }
        let short = log.value
        log.again = Set(new.filter { titles[$0]!.again > 0 })
        value["log"] = log.value
        if LinkValue.object(value).data.count > LinkSync.maxValue { value["log"] = short }
        let moment = new.reduce(max(now, at + 1, nameAt)) { max($0, titles[$1]!.at, titles[$1]!.place.at) }
        return LinkItem(at: moment, v: .object(value))
    }
    /// `new` goes out in place of `held`.
    mutating func tell(_ held: LinkItem?, _ new: LinkItem) {
        let old = Set(held.map { LinkSync.listRows($0.v).map(\.id) } ?? [])
        guard let at = LinkSync.listRows(new.v).compactMap({ old.contains($0.id) ? nil : titles[$0.id]?.at }).max() else { return }
        told = at > told.at ? Told(at: at, times: 1) : Told(at: told.at, times: min(told.times + 1, 9))
    }

    // MARK: Kept

    /// Without the names and pictures the store has.
    var value: LinkValue {
        let ids = ids, moments = ids.map { titles[$0]! }
        func numbers(_ list: [Double]) -> LinkValue { Set(list).count == 1 ? .number(list[0]) : .array(list.map(LinkValue.number)) }
        var out: [String: LinkValue] = ["ids": .array(ids.map(LinkValue.string)), "since": .number(since)]
        if !ids.isEmpty { (out["at"], out["n"], out["nAt"]) = (numbers(moments.map(\.at)), numbers(moments.map(\.place.number)), numbers(moments.map(\.place.at))) }
        let again = titles.filter { $0.value.again > 0 }
        if !again.isEmpty { out["again"] = .object(again.mapValues { .number($0.again) }) }
        if !off.isEmpty { out["off"] = .object(off.mapValues(LinkValue.number)) }
        if !name.isEmpty { out["name"] = .array([.string(name), .number(nameAt)]) }
        if long > 0 { out["long"] = .number(long) }
        if gone > 0 { out["gone"] = .number(gone) }
        if told.times > 0 { out["told"] = .array([.number(told.at), .number(Double(told.times))]) }
        if !missing.isEmpty { out["missing"] = .array(missing.sorted().map(LinkValue.string)) }
        let rows = rows.filter { missing.contains($0.key) || shown != nil }
        if !rows.isEmpty { out["rows"] = .object(rows) }
        if let shown { out["shown"] = .object(["ids": .array(shown.ids.map(LinkValue.string)), "name": .string(shown.name)]) }
        if let last {
            var row: [String: LinkValue] = ["at": .number(last.at), "ids": .array(last.ids.map(LinkValue.string)), "unseen": .array(last.unseen.sorted().map(LinkValue.string)),
                                            "long": .bool(last.isLong), "order": .bool(last.hasOrder)]
            if let name = last.name { row["name"] = .string(name) }
            out["last"] = .object(row)
        }
        return .object(out)
    }
    init() {}
    init?(_ raw: LinkValue) {
        guard let ids = raw["ids"]?.array?.compactMap(\.string) else { return nil }
        func numbers(_ name: String) -> [Double]? {
            if let one = raw[name]?.number { return ids.map { _ in one } }
            return raw[name]?.array?.compactMap(\.number)
        }
        func strings(_ v: LinkValue?) -> [String] { (v?.array ?? []).compactMap(\.string) }
        if !ids.isEmpty {
            guard let at = numbers("at"), let n = numbers("n"), let nAt = numbers("nAt"), at.count == ids.count, n.count == ids.count, nAt.count == ids.count else { return nil }
            for (i, id) in ids.enumerated() { titles[id] = Title(at: at[i], place: Place(number: n[i], at: nAt[i]), again: raw["again"]?[id]?.number ?? 0) }
        }
        off = (raw["off"]?.object ?? [:]).compactMapValues(\.number)
        if let name = raw["name"]?.array, let text = name.first?.string { (self.name, nameAt) = (text, name.last?.number ?? 1) }
        (long, gone, since) = (raw["long"]?.number ?? 0, raw["gone"]?.number ?? 0, raw["since"]?.number ?? 1)
        if let told = raw["told"]?.array?.compactMap(\.number), told.count == 2 { self.told = Told(at: told[0], times: Int(min(max(0, told[1]), 9))) }
        missing = Set(strings(raw["missing"]))
        rows = raw["rows"]?.object ?? [:]
        shown = raw["shown"].map { Shown(ids: strings($0["ids"]), name: $0["name"]?.string ?? "") }
        last = raw["last"].flatMap { row in
            row["at"]?.number.map { Last(at: $0, name: row["name"]?.string, ids: strings(row["ids"]), unseen: Set(strings(row["unseen"])), isLong: row["long"]?.bool == true, hasOrder: row["order"]?.bool != false) }
        }
    }
}

// MARK: - The table

/// One kind of value that is kept in sync.
@MainActor
struct LinkLine {
    typealias Values = [String: LinkValue]
    /// A whole key, or the start of a family of keys when it ends with "|".
    var key: String
    /// Nil while the store can't answer yet.
    var read: () -> Values?
    var write: (Values) -> Void
    /// Not sent until it has been changed once.
    var start = LinkValue.null
    /// The part of a value that counts as a change; all of it when absent.
    var mark: ((LinkValue) -> LinkValue)?
    /// When a value that was there before the first sync last changed, if the store knows.
    var when: ((String) -> Double?)?
    /// The store notes when a value changed and `when` tells it: that is the time of the change, not the moment it is seen.
    var isDated = false
    /// When a person last chose what is here, such as a film added while it was still on the watchlist. No value changes, but
    /// it is newer than a removal made before it.
    var again: ((String) -> Double?)?
    /// Offer what couldn't be placed again, such as a channel of a list that is still loading.
    var retry = false
    /// True when what a value belongs to is gone from here, so its absence says nothing.
    var away: ((String) -> Bool)?
    /// What is missing here was taken off by somebody: `away` knows every other reason. Its removals say so (`LinkItem.byHand`).
    var byHand = false
    /// An episode that ended here without a next one: it isn't there any more, but nobody took the series off.
    var finished: ((String) -> Bool)?
    /// Something the line no longer shows (`away`) is still in the store, and nobody finished it or took it off since that moment.
    var kept: ((String, Double) -> Bool)?
    /// Every key the store has as of the last `read`, also those past the end of what that shows. A line has this or `kept`, never both.
    var past: (() -> Set<String>)?
    /// Where a value that is gone was not taken off here: when the service it comes from says somebody did, or 0 when nobody is
    /// known to. Nil when it was done here. It only wins over what is older.
    var said: ((String) -> Double?)?
    /// True where the value is somebody else's: one that got into the book is taken out of it, here and in the synced file.
    var withheld: (() -> Bool)?
    /// When the store last lost what it held, as from a file that couldn't be read. What is missing or old there then
    /// is no choice of anybody's: it comes back out of the book.
    /// `.infinity` while it is there but can't be opened. What it holds is not known then: nothing is told to anyone,
    /// and nothing is handed to it before it can be read.
    var lost: (() -> Double?)?
    var isClosed: Bool { lost?() == .infinity }
    /// For large or secret values: `read` gives a short stamp and this the value.
    var load: ((String) -> LinkValue?)?

    /// The values are lists of titles, `{"name", "items": [{"id", …}]}`. One that two devices changed keeps what was done on
    /// both (`LinkLog`), instead of only the newer of the two.
    var joins = false
    /// For lists that are shortened to travel: all titles of the one under this key, or nil when it isn't known.
    var holds: ((String) -> Set<String>?)?
    func joined(holds: ((String) -> Set<String>?)? = nil) -> LinkLine {
        var line = self
        line.joins = true
        line.holds = holds
        return line
    }

    /// All of a list as the store has it, or nil when it has none. With this a long one gets parts (`LongList`).
    var whole: ((String) -> LinkWhole?)?
    /// Makes the list in the store exactly this one.
    var place: ((String, LinkPlaced) -> Void)?
    /// For a store that can get full: how many titles were taken out of it since it was opened. A list that came in only in part is
    /// asked for again once there may be room for more of it.
    var freed: (() -> Int)?
    /// The store also takes a title that nobody can tell the name of.
    var takesBare = false
    /// Where the store leaves out what titles are called while it is short of room: told each time the account was read. Nobody changed anything.
    var fill: ((String, (String) -> LinkValue?) -> Void)?

    /// The older key of the same setting, which earlier versions of this app still listen to. Of the two the newer one
    /// counts, and the other follows with the same time.
    var twin: String?
    func twin(_ key: String) -> LinkLine {
        var line = self
        line.twin = key
        return line
    }

    /// One value under its own key. `write` gets `.null` when it went back to how it started.
    static func one(_ key: String, start: LinkValue, read: @escaping () -> LinkValue?, write: @escaping (LinkValue) -> Void) -> LinkLine {
        LinkLine(key: key, read: { read().map { [key: $0] } }, write: { if let v = $0[key] { write(v) } }, start: start)
    }
    static func toggle(_ key: String, start: Bool, read: @escaping () -> Bool, write: @escaping (Bool) -> Void) -> LinkLine {
        one(key, start: .bool(start), read: { .bool(read()) }, write: { if let on = $0.isNull ? start : $0.bool { write(on) } })
    }
}

/// A list in a store. `ids`: every title that others may have. `rows`: how others get to see them.
struct LinkWhole {
    var name: String, ids: [String], rows: () -> [String: LinkValue]
}
/// A list for a store. What is in the store and neither here nor `isOff` stays, behind the title it follows there.
struct LinkPlaced {
    var name: String, ids: [String], isOff: (String) -> Bool, row: (String) -> LinkValue?

    func items<Item>(_ held: [Item], id: (Item) -> String, make: (String, LinkValue) -> Item?) -> [Item] {
        let new = Set(ids), have = Dictionary(held.map { (id($0), $0) }) { a, _ in a }
        var behind: [String: [Item]] = [:], last = ""
        for item in held { if new.contains(id(item)) { last = id(item) } else if !isOff(id(item)) { behind[last, default: []].append(item) } }
        return (behind[""] ?? []) + ids.flatMap { name in ((have[name] ?? make(name, row(name) ?? .null)).map { [$0] } ?? []) + (behind[name] ?? []) }
    }
}

@MainActor
final class LinkTable {
    let lines: [LinkLine]
    private var owners: [String: Int] = [:]

    init(_ lines: [LinkLine]) { self.lines = lines }

    /// The line a key belongs to: its own, else the longest family it starts with.
    func owner(_ key: String) -> Int? {
        if let known = owners[key] { return known < 0 ? nil : known }
        let found = lines.firstIndex { $0.key == key }
            ?? lines.indices.filter { lines[$0].key.hasSuffix("|") && key.hasPrefix(lines[$0].key) }.max { lines[$0].key.count < lines[$1].key.count }
        if owners.count > 10_000 { owners = [:] }
        owners[key] = found ?? -1
        return found
    }
}

// MARK: - Looking, merging, picking

@MainActor
enum LinkSync {
    static let bodyMax = 512 * 1024
    nonisolated static let maxItems = 2000
    /// One value for each title or channel: the only ones there can be thousands of.
    /// ("seen|" is `WatchedTicks.prefix`; this file also has to build by itself.)
    nonisolated static func isTitle(_ key: String) -> Bool {
        ["watch|", "watchlist|", "live.fav|", "f|", "r|", "seen|"].contains { key.hasPrefix($0) }
    }
    nonisolated fileprivate static let maxValue = 64 * 1024
    nonisolated private static let maxKey = 300, maxBigValue = 420 * 1024, answerMax = 400 * 1024
    /// Times above this can't be counted up one by one any more.
    nonisolated static let latest = 4_503_599_627_370_496.0
    private static let removalsKept = 90 * 86_400_000.0
    /// Pictures: left out of ordinary answers, and only kept where there is a line for them.
    private static let big = ["theme.art|"]
    /// Stremio already carries these between two devices that are both signed in to it.
    private static let stremioCarries = ["watch|", "watchlist|"]

    nonisolated static var now: Double { (Date().timeIntervalSince1970 * 1000).rounded() }

    /// While a line's `write` runs: when each of its values changed where it came from.
    private static var handing: [String: Double] = [:]
    /// Removals on their way to their store that were made by hand.
    private static var handingByHand: Set<String> = []
    /// Somebody took the title off by hand, whichever episode it is at here. Its place goes, unless it was watched after that (BUG 884).
    static func takesSeries(_ key: String) -> Bool { handingByHand.contains(key) }
    /// When a value being written changed on the device it came from, for stores that keep their own time
    /// (Continue Watching). Nil outside a write, or when it is not known.
    static func moment(_ key: String) -> Double? { handing[key].flatMap { $0 > 0 ? min($0, now) : nil } }

    /// The same for lists: the titles that were in the value until now, and so with others.
    private static var been: [String: Set<String>] = [:]
    static func went(_ key: String) -> Set<String>? { been[key] }

    static func starts(_ key: String, _ list: [String]) -> Bool { list.contains { key == $0 || ($0.hasSuffix("|") && key.hasPrefix($0)) } }
    private static func isBig(_ key: String) -> Bool { starts(key, big) }
    private static func isValid(_ key: String) -> Bool {
        !key.isEmpty && key.utf16.count <= maxKey && !key.unicodeScalars.contains { $0.value < 0x20 || $0.value == 0x7f }
    }
    private static func fits(_ key: String, _ value: LinkValue) -> Bool {
        switch value {
        case .null, .bool, .number: true
        case .string(let s) where s.utf8.count < maxValue / 8: true
        default: value.data.count <= (isBig(key) ? maxBigValue : maxValue)
        }
    }

    /// Only this many titles of a list go to the other devices.
    nonisolated static let listMax = 500
    /// A list of this size may have been shortened to make room for its log.
    nonisolated fileprivate static let nearlyFull = 44 * 1024
    /// One title of a list, never so large that it couldn't travel by itself. The others cut the name shorter still, and
    /// whoever already has the title keeps its own.
    static func listRow(id: String, type: String, name: String, poster: String?) -> LinkValue {
        .object(["id": .string(id), "type": .string(type), "name": .string(String(String.UnicodeScalarView(name.unicodeScalars.prefix(400)))),
                 "poster": .string(poster.flatMap(LinkValue.poster).flatMap { $0.utf8.count <= 2000 ? $0 : nil } ?? "")])
    }
    /// How many of a list's titles go along: `listMax`, or fewer when long names and pictures would make the list too
    /// large to travel at all. The value then says `"more": true`.
    nonisolated static func listCount(_ rows: [LinkValue], room: Int? = nil) -> Int {
        let room = room ?? maxValue
        var size = 2 * 1024, count = 0
        for row in rows.prefix(listMax) {
            size += row.data.count + 1
            if size > room { break }
            count += 1
        }
        return count
    }
    /// A list as another device sent it. One that was cut off there leaves what is left over here, at the end.
    /// What never left this device can't have been taken off by anybody else: it isn't in `been`, or is past the first
    /// `went` where that isn't known. Going by place alone, a title that had moved up since was taken for one that was sent.
    /// `off`: what is known to have been taken off doesn't stay either way.
    static func list<Item, ID: Hashable>(_ sent: [Item], held: [Item], went: Int = listMax, been: Set<ID>? = nil, cut: Bool, off: Set<ID> = [], id: (Item) -> ID) -> [Item] {
        let known = off.union(sent.map(id))
        if !cut, let been { return sent + held.filter { !known.contains(id($0)) && !been.contains(id($0)) } }
        guard cut else { return sent + held.dropFirst(went).filter { !known.contains(id($0)) } }
        let sentIDs = Set(sent.map(id)), left = leftOut(sent, held.filter { !known.contains(id($0)) || sentIDs.contains(id($0)) }, id: id)
        return left.rows + left.rest + left.end
    }
    /// What `held` has and `sent`, which was cut off, does not. `rows`: `sent` with those in it that stood between two titles that
    /// still follow each other. `end`: what stood behind all of its titles. `rest`: the others, whose place isn't known any more.
    nonisolated private static func leftOut<Item, ID: Hashable>(_ sent: [Item], _ held: [Item], id: (Item) -> ID) -> (rows: [Item], rest: [Item], end: [Item]) {
        let place = Dictionary(sent.enumerated().map { (id($1), $0) }) { first, _ in first }
        var between: [Int: [Item]] = [:], rest: [Item] = [], some: [Item] = [], last: Int?
        for item in held {
            guard let here = place[id(item)] else { some.append(item); continue }
            if !some.isEmpty {
                if let last, here == last + 1 { between[last] = some } else { rest += some }
                some = []
            }
            last = here
        }
        if last == nil { (rest, some) = (some, []) }
        guard !between.isEmpty else { return (sent, rest, some) }
        return (sent.enumerated().flatMap { [$1] + (between[$0] ?? []) }, rest, some)
    }

    nonisolated static func listRows(_ value: LinkValue) -> [(id: String, row: LinkValue)] {
        (value["items"]?.array ?? []).compactMap { row in row["id"]?.string.map { ($0, row) } }
    }
    nonisolated static func isCut(_ value: LinkValue) -> Bool { value["more"]?.bool == true || (value["items"]?.array?.count ?? 0) >= listMax }

    /// So long that an older version may only have got the first titles, without saying so.
    nonisolated static func isLong(_ value: LinkValue) -> Bool { listRows(value).count > listMax - 50 || value.data.count > nearlyFull }

    /// A list without what its titles are called and look like.
    private static func thin(_ value: LinkValue) -> LinkValue? {
        guard var out = value.object, value["items"]?.array != nil else { return nil }
        out["items"] = .array(listRows(value).map { .object(["id": .string($0.id)]) })
        return .object(out)
    }
    /// The list as an older version sees it, without what was done to it.
    private static func plain(_ value: LinkValue) -> LinkValue {
        guard var out = value.object, out["log"] != nil else { return value }
        out["log"] = nil
        return .object(out)
    }
    /// What was taken off a list, as far as it is still known.
    static func takenOff(_ value: LinkValue) -> Set<String> { LinkLog(value).map { Set($0.off.keys) } ?? [] }

    /// A list that was changed here, with the moment of what was put on it and taken off.
    /// `holds`: the titles that are on it here, also those that don't travel. `gone`: taken off past its end.
    /// `back`: put on it past its end, and when. `isPart`: there may be more of it elsewhere. `beyond`: was here past its end.
    /// `hadAll`: the store had the list just as it is in `item`.
    private static func changed(_ item: LinkItem?, _ value: LinkValue, at: Double, holds: Set<String>?, gone: Set<String> = [], back: [String: Double] = [:], isPart: Bool, beyond: Set<String>?, hadAll: Bool = false) -> LinkValue {
        guard let item, item.v["items"]?.array != nil, value["items"]?.array != nil else { return value }
        var log = LinkLog(item.v) ?? LinkLog(since: item.at)
        let before = listRows(item.v).map(\.id), rows = listRows(value).map(\.row), here = Set(listRows(value).map(\.id)), old = Set(before)
        func moment(_ last: Double?) -> Double { max(at, (last ?? log.since) + 1) }
        // From a list that is cut off, some may only have moved past the end.
        let end = isCut(value) && holds == nil ? (before.lastIndex { here.contains($0) } ?? -1) + 1 : before.count
        // An older version sends more than a store takes: what never came here was not taken off here (BUG 956).
        let mine = hadAll ? end : min(end, listMax), isLeft = holds != nil && before.dropFirst(mine).contains { holds?.contains($0) != true }
        for id in before.prefix(mine) where !here.contains(id) && holds?.contains(id) != true { log.off[id] = moment(log.on.removeValue(forKey: id)) }
        for id in gone where !here.contains(id) { log.off[id] = moment(max(log.off[id] ?? log.since, back[id] ?? 0)) }
        // And there the last ones may only have moved up from beyond it.
        let ids = listRows(value).map(\.id), known = isCut(item.v) ? (ids.lastIndex { old.contains($0) } ?? -1) + 1 : ids.count
        // A part that had room left has nothing past its end: what is new at the end of it was put on here. Told so, it still travels
        // when the list was filled up again meanwhile (BUG 718).
        // Its log takes room too: cut short for that, it had none.
        let hadRoom = isPart && known < ids.count
            && listCount(listRows(item.v).map(\.row) + rows.suffix(1), room: maxValue - (item.v["log"].map { LinkValue.object(($0.object ?? [:]).filter { $0.key != "again" }).data.count } ?? 0)) > before.count
        for id in ids where !old.contains(id) {
            guard let at = back[id], at > log.since, at >= log.off[id] ?? 0 else { continue }
            log.off[id] = nil
            log.on[id] = at
        }
        // One that was here all along is only moved: told as put on now, it would undo that somebody else took it off (BUG 662).
        for (n, id) in ids.enumerated() where !old.contains(id) && log.on[id] == nil && (log.off[id] != nil || ((n < known || hadRoom) && beyond?.contains(id) != true)) { log.on[id] = moment(log.off.removeValue(forKey: id)) }
        if value["name"] != item.v["name"] { log.named = moment(log.named) }
        // It didn't fit before. It is whole again when all there is of it here goes along, unless this is only a part.
        return list(value, rows, log, isCut: isCut(value) || isPart || isLeft || (isCut(item.v) && holds?.isSubset(of: here) != true))
    }
    /// Puts a list together so that it can travel. Titles there is no room for are the ones nobody touched lately.
    private static func list(_ value: LinkValue, _ all: [LinkValue], _ log: LinkLog, isCut: Bool) -> LinkValue {
        var log = log, rows = all
        log.shorten()
        // `again` never takes a title's place: an app that doesn't know it would put that title back, and so on without end.
        let again = log.again
        log.again = []
        let room = maxValue - log.value.data.count
        if listCount(rows, room: room) < rows.count {
            func at(_ row: LinkValue) -> Double { row["id"]?.string.flatMap { log.on[$0] } ?? 0 }
            let order = rows.indices.sorted { (-at(rows[$0]), at(rows[$0]) > 0 ? rows[$0]["id"]?.string ?? "" : "", $0) < (-at(rows[$1]), at(rows[$1]) > 0 ? rows[$1]["id"]?.string ?? "" : "", $1) }
            rows = order.prefix(listCount(order.map { rows[$0] }, room: room)).sorted().map { all[$0] }
        }
        let here = Set(rows.compactMap { $0["id"]?.string })
        log.on = log.on.filter { here.contains($0.key) }
        var out = value.object ?? [:]
        out["items"] = .array(rows)
        out["more"] = isCut || rows.count < all.count ? .bool(true) : nil
        out["log"] = log.value
        log.again = again.intersection(here)
        guard !log.again.isEmpty else { return .object(out) }
        // Without it such a title only comes back once more.
        let short = out
        out["log"] = log.value
        return LinkValue.object(out).data.count <= maxValue ? .object(out) : .object(short)
    }

    /// One list from two that were changed apart. For each title the last thing anyone did to it counts, so it doesn't matter
    /// who hears of what first, and the same two always give the same list.
    /// `base`: how the other side last had it. An older version doesn't say what it did, so that is told from what differs.
    static func join(base: LinkKnown?, mine: LinkItem, theirs: LinkItem) -> LinkValue {
        let sides = [mine, theirs], logs = sides.map { LinkLog($0.v) }
        let known = logs.compactMap { $0 }, since = known.map(\.since).max() ?? min(mine.at, theirs.at)
        let claims = sides.indices.map { n in LinkClaims(sides[n], logs[n], other: logs[1 - n], otherSide: sides[1 - n].v, otherAt: sides[1 - n].at, base: base) }
        var log = LinkLog(since: since)
        var on = Set<String>()
        for id in Set(claims.flatMap { $0.ids.union($0.off) }) {
            let a = claims[0].title(id), b = claims[1].title(id)
            // At the same moment: better one too many than one lost.
            guard let last = [a, b].compactMap({ $0 }).max(by: { ($0.at, $0.isOn ? 1 : 0) < ($1.at, $1.isOn ? 1 : 0) }) else { continue }
            if last.isOn { on.insert(id) }
            if last.at > since { if last.isOn { log.on[id] = last.at } else { log.off[id] = last.at } }
        }
        // Gone again as soon as a version without a log has the title.
        let heard = sides.indices.filter { logs[$0] == nil }.reduce(into: Set<String>()) { $0.formUnion(claims[$1].ids) }
        log.again = Set(known.flatMap(\.again) + claims.flatMap(\.spared)).intersection(on).subtracting(heard)
        let (new, old) = mine.at > theirs.at ? (mine.v, theirs.v) : (theirs.v, mine.v), held = Set(listRows(new).map(\.id))
        // Something new goes on top, as in the app; what was only beyond the end of the newer one goes to the end.
        let rest = listRows(old).filter { on.contains($0.id) && !held.contains($0.id) }
        var rows = rest.filter { log.on[$0.id] != nil }.map(\.row) + listRows(new).filter { on.contains($0.id) }.map(\.row) + rest.filter { log.on[$0.id] == nil }.map(\.row)
        // One that is cut off leaves some out that were there all along: those stay where they stood, they are not new.
        if isCut(new) {
            let left = leftOut(listRows(new).filter { on.contains($0.id) }, listRows(old).filter { on.contains($0.id) }, id: \.id)
            rows = left.rest.filter { log.on[$0.id] != nil }.map(\.row) + left.rows.map(\.row) + left.rest.filter { log.on[$0.id] == nil }.map(\.row) + left.end.map(\.row)
        }
        var out = new.object ?? [:]
        let names = sides.indices.compactMap { n in claims[n].named.map { (at: $0, name: sides[n].v["name"]?.string ?? "") } }
        if let last = names.max(by: { ($0.at, $0.name) < ($1.at, $1.name) }) {
            out["name"] = .string(last.name)
            if last.at > since { log.named = last.at }
        }
        // A newer one that is whole and knows all of the older one's titles is still whole.
        let isWhole = mine.at != theirs.at && !isCut(new) && Set(listRows(old).map(\.id)).isSubset(of: held.union(takenOff(new)))
        return list(.object(out), rows, log, isCut: isCut(new) || (isCut(old) && !isWhole))
    }
    /// `side` already says all that `both` does. What a list that is cut off leaves out is no news, unless it was put on lately.
    private static func says(_ side: LinkValue, _ both: LinkValue) -> Bool {
        guard let a = LinkLog(side), let b = LinkLog(both), side["name"] == both["name"], a.since == b.since, a.named == b.named, a.off == b.off, a.again == b.again else { return false }
        let here = Set(listRows(side).map(\.id)), all = Set(listRows(both).map(\.id))
        return (isCut(both) || here.isSubset(of: all)) && (isCut(side) || all.isSubset(of: here))
            && b.on.allSatisfy { a.on[$0.key] == $0.value } && a.on.allSatisfy { !all.contains($0.key) || b.on[$0.key] == $0.value }
    }

    /// What the other side has now.
    private static func note(_ book: LinkBook, _ peer: String, _ key: String, _ item: LinkItem) {
        var known = item.v.isNull ? nil : LinkKnown(item)
        // Another device answers for itself. What is on GitHub may be newer than what an older version there has seen.
        if peer == "cloud", let log = LinkLog(item.v), let ids = known?.ids {
            let before = book.known[peer]?[key]
            known?.unseen = before.map { $0.unseen.union(ids.subtracting($0.ids)).intersection(ids) } ?? Set(log.on.keys)
        }
        guard book.known[peer]?[key] != known else { return }
        book.known[peer, default: [:]][key] = known
        book.isChanged = true
    }
    /// These are with `peer` now, and it is certain that they got there.
    static func wrote(_ items: [String: LinkItem], to peer: String, _ book: LinkBook, _ table: LinkTable) {
        for (key, item) in items where table.owner(key).map({ table.lines[$0].joins }) == true {
            guard peer == "cloud", var list = book.long[key] else { note(book, peer, key, item); continue }
            list.note(item)
            book.hold(key, list)
        }
    }
    /// Whether this device may only have a part of a list, now that `sent` came in and before it is taken in (BUG 600).
    private static func weigh(_ book: LinkBook, _ line: LinkLine, _ key: String, _ sent: LinkValue, at: Double, from peer: String?) {
        guard sent["items"]?.array != nil else { return }
        let rows = Set(listRows(sent).map(\.id))
        guard let mine = book.items[key], mine.v["items"]?.array != nil else {
            // Taken off here since: then it isn't taken in.
            if book.items[key].map({ $0.at < at }) ?? true { book.part(key, isCut(sent)) }
            return
        }
        let own = Set(listRows(mine.v).map(\.id))
        if isCut(sent), !book.part.contains(key) {
            let new = rows.subtracting((line.isClosed ? nil : line.holds?(key)) ?? own).subtracting(takenOff(mine.v))
            // What was touched lately is packed first. If a title nobody touched still found room, everything left out is one of those,
            // and a device that had the whole list has them. What is left open: a whole list just under the limit whose log was
            // shortened as well can lack one of them.
            let on = LinkLog(sent).map { Set($0.on.keys) }
            if new.isEmpty || on.map({ new.isSubset(of: $0) && !rows.isSubset(of: $0) }) == true { return }
            book.part(key, true)
        } else if !isCut(sent), book.part.contains(key) {
            // Only from somebody who knows of everything that is here. A version up to 1.6.0 may have a part and not know it.
            guard at >= mine.at, LinkLog(sent) != nil || !isLong(sent) else { return }
            if own.isSubset(of: rows.union(takenOff(sent)).union(peer.flatMap { book.known[$0]?[key]?.ids } ?? [])) { book.part(key, false) }
        }
    }
    /// What came in from `peer`, with what was changed here put in. Nil when it has nothing new for this device.
    private static func joined(_ book: LinkBook, _ peer: String?, _ key: String, _ item: LinkItem) -> LinkItem? {
        defer { if let peer { note(book, peer, key, item) } }
        guard let mine = book.items[key] else { return item }
        guard mine.v != item.v, mine.v["items"]?.array != nil, item.v["items"]?.array != nil, LinkLog(mine.v) != nil || LinkLog(item.v) != nil else {
            return mine.at >= item.at ? nil : item
        }
        let both = join(base: peer.flatMap { book.known[$0]?[key] }, mine: mine, theirs: item)
        // Only a list that says more than one of the two gets a new time, or two devices would pass it back and forth.
        // The order is that of the newer one, also when nothing else is new in it.
        if says(mine.v, both), mine.at >= item.at { return nil }
        if says(item.v, both), item.at >= mine.at { return item }
        return LinkItem(at: max(mine.at, item.at) + 1, v: both)
    }

    /// Items as they came over the network or from disk. A time from a clock that runs ahead stays as it is: lowered
    /// only here, the sender's own copy would beat every later change. A change made here goes one past it (`look`).
    static func items(_ raw: LinkValue?, now: Double, max: Int = maxItems) -> [String: LinkItem] {
        var out: [String: LinkItem] = [:]
        for (key, row) in raw?.object ?? [:] {
            guard out.count < max else { break }
            guard isValid(key), let at = row["at"]?.number, at >= 0, let v = row["v"], fits(key, v) else { continue }
            out[key] = LinkItem(at: min(at.rounded(.down), latest), v: v, byHand: v.isNull && row["h"]?.number == 1)
        }
        return out
    }
    static func value(_ items: [String: LinkItem]) -> LinkValue { .object(items.mapValues(\.row)) }

    /// Long values are compared by a digest, which only this device ever sees.
    private static func mark(_ line: LinkLine, _ value: LinkValue) -> String {
        let value = line.joins ? plain(value) : value
        let data = (line.mark?(value) ?? value).data
        return data.count <= 40 ? String(decoding: data, as: UTF8.self) : "#" + SHA256.hash(data: data).prefix(12).map { String(format: "%02x", $0) }.joined()
    }

    /// Keeps which titles are past the end of a list now. `had`: its value until now. `now`: after a look, when the store and
    /// the book agree on what was taken off.
    private static func keepBeyond(_ book: LinkBook, _ line: LinkLine, _ key: String, had: LinkValue? = nil, now: Double? = nil) {
        guard let holds = line.holds else { return }
        keepBack(book, line, key, had: had, now: now)
        var ids = book.beyond[key] ?? []
        if let value = book.items[key]?.v, value["items"]?.array != nil {
            if let had { ids.formUnion(listRows(had).map(\.id)) }
            if !ids.isEmpty { ids.subtract(listRows(value).map(\.id)) }
            if !ids.isEmpty, !line.isClosed, let here = holds(key) { ids.formIntersection(here) }
        } else { ids = [] }
        let new = ids.isEmpty ? nil : ids
        if book.beyond[key] != new { book.beyond[key] = new; book.isChanged = true }
    }

    /// Keeps when titles past the end of a list were put on it. One that is there although the list says that it was taken off
    /// was put back here since.
    private static func keepBack(_ book: LinkBook, _ line: LinkLine, _ key: String, had: LinkValue?, now: Double?) {
        guard let holds = line.holds else { return }
        var back = book.back[key] ?? [:]
        if let value = book.items[key]?.v, value["items"]?.array != nil {
            for (id, at) in had.flatMap({ LinkLog($0) })?.on ?? [:] { back[id] = max(at, back[id] ?? 0) }
            let held = line.isClosed ? nil : holds(key)
            if let now, let held {
                for (id, at) in LinkLog(value)?.off ?? [:] where held.contains(id) && (back[id] ?? 0) < at { back[id] = max(now, at + 1) }
            }
            if !back.isEmpty {
                let here = Set(listRows(value).map(\.id))
                back = back.filter { !here.contains($0.key) && held?.contains($0.key) != false }
            }
        } else { back = [:] }
        let new = back.isEmpty ? nil : back
        if book.back[key] != new { book.back[key] = new; book.isChanged = true }
    }
    /// A list for the store here: a title that was put back past its end since it was taken off stays.
    private static func heard(_ book: LinkBook, _ key: String, _ value: LinkValue) -> LinkValue {
        guard let back = book.back[key], var log = LinkLog(value), var out = value.object else { return value }
        log.off = log.off.filter { (back[$0.key] ?? -1) < $0.value }
        out["log"] = log.value
        return .object(out)
    }

    /// Takes what the store holds now as known, without calling it a change. `cameIn`: after what others sent. If that made room for a
    /// series that waited past the end with another episode, that one is still to be told by the next look (BUG 885).
    private static func settle(_ book: LinkBook, _ table: LinkTable, _ index: Int, cameIn: Bool = false) {
        let line = table.lines[index]
        guard let held = line.read() else { return }
        func set(_ key: String, _ mark: String?) { if book.marks[key] != mark { book.marks[key] = mark; book.isChanged = true } }
        for key in Array(book.marks.keys) where held[key] == nil && table.owner(key) == index {
            set(key, nil)
            // What came in pushed it off the end (BUG 876).
            if book.items[key]?.v.isNull == false, line.kept?(key, now) == true { book.hide(key, now) }
        }
        let waiting = cameIn && (line.kept != nil || line.past != nil) ? Set(book.hid.keys.filter { table.owner($0) == index }.map(LinkHold.named)) : []
        let news = waiting.isEmpty ? [] : held.keys.filter { book.marks[$0] == nil && book.items[$0] == nil && waiting.contains(LinkHold.named($0)) }
        for (key, value) in held where table.owner(key) == index && !news.contains(key) { set(key, mark(line, value)) }
        for key in Array(book.beyond.keys) where table.owner(key) == index { keepBeyond(book, line, key) }
        // With `past`, the next look does this.
        if line.past != nil { return }
        let named = Set(news.map(LinkHold.named))
        for (key, since) in book.hid where table.owner(key) == index && (held[key] != nil || line.kept?(key, since) != true && !named.contains(LinkHold.named(key))) { book.hide(key, nil) }
    }

    /// What is past the end now. Only what is known of already: nobody has heard of the rest.
    private static func notePast(_ book: LinkBook, _ line: LinkLine) {
        for key in line.past?() ?? [] where book.marks[key] == nil && book.hid[key] == nil && book.items[key]?.v.isNull == false { book.hide(key, now) }
    }

    private static func hand(_ book: LinkBook, _ table: LinkTable, _ index: Int, _ changes: [String: LinkValue]) {
        guard !changes.isEmpty else { return }
        book.note(changes.keys, for: table)
        handing = changes.keys.reduce(into: [:]) { $0[$1] = book.items[$1]?.at }
        handingByHand = Set(changes.keys.filter { book.items[$0].map { $0.v.isNull && $0.byHand } == true && LinkHold.named($0) != $0 })
        if !handingByHand.isEmpty {
            let on = lastPlaces(book, Set(handingByHand.map(LinkHold.named)))
            handingByHand = handingByHand.filter { on[LinkHold.named($0)] ?? 0 < book.items[$0]!.at }
        }
        defer { (handing, handingByHand) = ([:], []) }
        let line = table.lines[index]
        line.write(line.joins ? Dictionary(uniqueKeysWithValues: changes.map { ($0, heard(book, $0, $1)) }) : changes)
        settle(book, table, index, cameIn: true)
        // Came in, and is hidden here from the start.
        for (key, value) in changes where !value.isNull && book.marks[key] == nil && line.kept?(key, now) == true { book.hide(key, now) }
        notePast(book, line)
    }

    /// Values a store couldn't take when they came in, as the book has them now.
    static func handAgain(_ book: LinkBook, _ table: LinkTable, _ keys: Set<String>) {
        for (index, line) in table.lines.enumerated() where !line.isClosed && line.load == nil {
            hand(book, table, index, book.items.filter { keys.contains($0.key) && table.owner($0.key) == index }.mapValues(\.v))
        }
    }

    /// While something lost comes back: nobody did anything, so no account has to hear of it.
    private(set) static var isHealing = false

    /// Puts back what the store lost, without calling any of it a change.
    private static func heal(_ book: LinkBook, _ table: LinkTable, _ index: Int, _ held: LinkLine.Values) {
        let line = table.lines[index]
        var back: [String: LinkValue] = [:]
        for (key, item) in book.items where table.owner(key) == index && !book.isAside(key) {
            if var list = book.long[key] {
                list.settle(shown(line.whole?(key)))
                book.hold(key, list)
                book.tried[key] = nil
                continue
            }
            if line.load != nil || item.v == LinkBook.inStore, !item.v.isNull {
                // The book has no value to give back. Older than the oldest there is (1), the other devices' own wins.
                guard let value = held[key] else { book.items[key] = nil; continue }
                if book.marks[key] != mark(line, value) { book.items[key] = LinkItem(at: 0.5, v: value) }
            } else if held[key].map({ mark(line, $0) }) != (item.v.isNull ? nil : mark(line, item.v)) {
                back[key] = item.v
                // The rest of it was only in the store.
                if line.joins, isCut(item.v) { book.part(key, true) }
            }
        }
        isHealing = true
        defer { isHealing = false }
        if !back.isEmpty { hand(book, table, index, back) } else { settle(book, table, index) }
        // Not in the book, so not known anywhere else yet.
        for key in Array(book.marks.keys) where book.items[key] == nil && table.owner(key) == index { book.marks[key] = nil }
    }

    /// The other key of the same setting.
    private static func twin(_ table: LinkTable, _ key: String) -> LinkLine? {
        guard let line = table.owner(key).map({ table.lines[$0] }), line.key == key else { return nil }
        return line.twin.flatMap { old in table.lines.first { $0.key == old } } ?? table.lines.first { $0.twin == key }
    }
    /// Its other key has a newer value, so this one is not for the store.
    private static func isOutdated(_ book: LinkBook, _ table: LinkTable, _ key: String) -> Bool {
        guard let other = twin(table, key).flatMap({ book.items[$0.key] }), let item = book.items[key] else { return false }
        return other.at > item.at
    }
    /// The time of its other key when that one says the same as before: then this is only another way to write it down.
    private static func isSame(_ book: LinkBook, _ table: LinkTable, _ key: String) -> Double? {
        guard let other = twin(table, key), let value = other.read()?[other.key] else { return nil }
        guard let known = book.marks[other.key] else { return value == other.start ? 1 : nil }
        return known == mark(other, value) ? book.items[other.key]?.at ?? 1 : nil
    }
    /// After a value came in: both keys hold what the store has now. The time is the one of the change, not of its arrival,
    /// or it would beat a change made elsewhere in between.
    private static func align(_ book: LinkBook, _ table: LinkTable, _ keys: some Sequence<String>) {
        for key in keys {
            guard let other = twin(table, key), let mine = book.items[key], let line = table.owner(key).map({ table.lines[$0] }) else { continue }
            let at = max(mine.at, book.items[other.key]?.at ?? 0)
            for side in [line, other] where (book.items[side.key]?.at ?? 0) < at {
                guard let value = side.read()?[side.key] else { continue }
                book.items[side.key] = LinkItem(at: at, v: value)
                book.marks[side.key] = mark(side, value)
                book.isChanged = true
            }
        }
    }

    /// The list is said to be cut off, but all of it is here and it fits: then it goes out as a whole. What was taken off it is
    /// only heard by an older version when it knows that. When it doesn't fit, it is filled up again after somebody with a part
    /// of it took many off, or the others would stay with the few that are left (BUG 665).
    private static func makeWhole(_ book: LinkBook, _ line: LinkLine, _ key: String, _ value: LinkValue, now: Double) {
        guard line.joins, !book.part.contains(key), !book.isAside(key), book.held[key] == nil,
              let item = book.items[key], isCut(item.v) else { return }
        // A few more aren't worth a round of everyone, and the log takes some room as well.
        let went = Set(listRows(item.v).map(\.id)), shown = Set(listRows(value).map(\.id)), enough = isCut(value) ? went.count + 20 : 0
        guard went.isSubset(of: shown), shown.count > enough else { return }
        let at = max(now, item.at + 1), whole = changed(item, value, at: at, holds: line.holds?(key), back: book.back[key] ?? [:], isPart: false, beyond: book.beyond[key])
        // With its log it may not fit after all, and would be written for ever.
        guard isCut(value) ? listRows(whole).count > enough : !isCut(whole) else { return }
        book.items[key] = LinkItem(at: at, v: whole)
        keepBeyond(book, line, key, had: item.v, now: now)
        book.isChanged = true
    }

    /// What a store has just as it was handed over last time came from another device then, at that device's time. What the store
    /// doesn't have so never got into its file, and is asked for again.
    private static func catchUp(_ book: LinkBook, _ table: LinkTable) {
        guard !book.cameBefore.isEmpty else { return }
        let lines = Dictionary(grouping: book.cameBefore) { table.owner($0.key) }
        /// Of no use any more, and it would stand in the way of the next one for this title.
        func drop(_ key: String) { (book.cameBefore[key], book.coming[key], book.isChanged) = (nil, nil, true) }
        for (index, came) in lines {
            // Some looks are for a part of the lines only.
            guard let line = index.map({ table.lines[$0] }), !line.isClosed else { continue }
            guard !line.joins, line.load == nil, line.withheld?() != true else { came.forEach { drop($0.key) }; continue }
            guard let held = line.read() else { continue }
            for (key, item) in came {
                book.cameBefore[key] = nil
                let value = held[key], mark = value.map { self.mark(line, $0) }
                guard (book.items[key]?.at ?? 0) <= item.at,
                      item.v.isNull ? value == nil && line.away?(key) != true || value == line.start : mark == self.mark(line, item.v) else { drop(key); continue }
                book.items[key] = item
                book.marks[key] = mark
                book.isChanged = true
            }
        }
    }

    /// Notes what was changed in this app since the last look.
    static func look(_ book: LinkBook, _ table: LinkTable, now: Double) {
        catchUp(book, table)
        for (index, line) in table.lines.enumerated() {
            if line.withheld?() == true {
                for (key, item) in book.items where !item.v.isNull && table.owner(key) == index {
                    book.marks[key] = nil
                    book.items[key] = LinkItem(at: max(now, item.at + 1), v: .null)
                    book.long[key] = nil
                    book.part(key, false)
                    book.isChanged = true
                }
                continue
            }
            guard !line.isClosed, var held = line.read() else { continue }
            if let loss = line.lost?(), book.healed[line.key] != loss {
                heal(book, table, index, held)
                book.healed[line.key] = loss
                book.isChanged = true
                held = line.read() ?? held
            }
            let first = book.lines.insert(line.key).inserted
            if first { book.isChanged = true }
            // Another episode of the title is there now: it moved on, and nobody took it off.
            let past = line.past?() ?? [], there = line.byHand ? Set(past.union(held.keys).map(LinkHold.named)) : []
            func goesOn(_ key: String) -> Bool { there.contains(LinkHold.named(key)) }
            // That episode is past the end, so it can't be told yet: the others keep the place they know until it can (BUG 885).
            let told = line.past != nil && line.byHand ? Set(held.keys.map(LinkHold.named)) : []
            func waits(_ key: String) -> Bool { line.past != nil && goesOn(key) && !told.contains(LinkHold.named(key)) }
            func tellGone(_ key: String) {
                let before = book.items[key]?.at ?? 0
                if let said = line.said?(key) {
                    let at = min(said, now)
                    if at > before {
                        book.items[key] = LinkItem(at: at, v: .null)
                        book.isChanged = true
                    }
                    return
                }
                // Off since what was done last, not since this look: that can be hours later, after it was started again elsewhere.
                let done = line.isDated ? line.when?(key).flatMap { $0 > before ? min($0, now) : nil } : nil
                book.items[key] = LinkItem(at: max(done ?? now, book.past(key) + 1, (book.long[key]?.newest ?? -1) + 1), v: .null, byHand: line.byHand && !goesOn(key) && line.finished?(key) != true)
                if var list = book.long[key], let item = book.items[key] {
                    list.take(item, isHub: false, judges: false, before: nil, today: LinkClock.real(now))
                    list.settle(shown(nil))
                    book.hold(key, list)
                }
                book.part(key, false)
                keepBeyond(book, line, key)
                book.isChanged = true
            }
            for (key, had) in book.owedFrom where table.owner(key) == index {
                book.owedFrom[key] = nil
                book.isChanged = true
                guard book.owed.contains(key), let known = book.marks[key], let item = book.items[key] else { continue }
                if let value = held[key] { changedWhileOwed(book, line, key, had, item, value, known: known, now: now) } else if !item.v.isNull {
                    // The person took the whole list away.
                    book.owed.remove(key)
                }
            }
            for (key, since) in book.hid where line.past == nil && !book.owed.contains(key) && table.owner(key) == index {
                let isOver = held[key] != nil || book.items[key]?.v.isNull != false
                guard isOver || line.kept?(key, since) != true else { continue }
                book.hide(key, nil)
                if !isOver { tellGone(key) }
            }
            for key in Array(book.marks.keys) where held[key] == nil && !book.owed.contains(key) && table.owner(key) == index {
                book.marks[key] = nil
                book.isChanged = true
                if waits(key) {
                    if book.items[key]?.v.isNull == false { book.hide(key, now) }
                    continue
                }
                guard line.away?(key) == true else { tellGone(key); continue }
                if book.items[key]?.v.isNull == false, line.kept?(key, self.now) == true { book.hide(key, self.now) }
            }
            if line.past != nil {
                for key in Array(book.hid.keys) where !book.owed.contains(key) && table.owner(key) == index && (held[key] != nil || !(past.contains(key) || waits(key))) {
                    book.hide(key, nil)
                    if held[key] == nil, book.items[key]?.v.isNull == false, line.away?(key) != true { tellGone(key) }
                }
            }
            for (key, value) in held {
                guard isValid(key), !book.owed.contains(key), table.owner(key) == index, fits(key, value) else { continue }
                book.welcome(key)
                if var list = book.long[key] {
                    if list.look(shown(line.whole?(key)), now: LinkClock.real(now)) { book.hold(key, list) }
                    let mark = mark(line, value)
                    if book.marks[key] != mark { book.marks[key] = mark; book.isChanged = true }
                    continue
                }
                let mark = mark(line, value), known = book.marks[key], item = book.items[key]
                // Taken off past the end: the part that travels is still the same then.
                let gone = item == nil ? [] : book.beyond[key].flatMap { ids in line.holds?(key).map { ids.subtracting($0) } } ?? []
                if known == mark, gone.isEmpty {
                    if let item, item.v == LinkBook.inStore { book.items[key] = LinkItem(at: item.at, v: value) }
                    if let item = book.items[key], !item.v.isNull, let at = line.again?(key), at > item.at, at <= now {
                        book.items[key] = LinkItem(at: at, v: item.v)
                        book.isChanged = true
                    }
                    // Put back past the end: the part that travels is still the same then.
                    if line.joins, let item, isCut(item.v) { keepBack(book, line, key, had: nil, now: now) }
                    makeWhole(book, line, key, value, now: now)
                    continue
                }
                // The time it was chosen, if its older key has been around.
                let chosen = item == nil ? twin(table, key).flatMap { book.items[$0.key]?.at } : nil
                if known == nil, item == nil, value == line.start, chosen == nil { continue }
                // Back as it was after being out of reach here: nobody chose it anew.
                if known == nil, line.away != nil, line.load == nil, item?.v == value { book.marks[key] = mark; book.isChanged = true; continue }
                // Passed on until now by a version that had no place for it.
                if first, item != nil { continue }
                book.marks[key] = mark
                // What was there before the first sync is older than anything anyone changed since.
                let at = first ? max(1, min(now, line.when?(key) ?? chosen ?? 1)) : max(isSame(book, table, key) ?? (line.isDated ? line.when?(key).map { min($0, now) } : nil) ?? now, book.past(key) + 1)
                book.items[key] = LinkItem(at: at, v: line.joins ? changed(item, value, at: at, holds: line.holds?(key), gone: gone, back: book.back[key] ?? [:], isPart: book.part.contains(key), beyond: book.beyond[key],
                                                                                      hadAll: item.map { known == self.mark(line, $0.v) } == true) : value)
                keepBeyond(book, line, key, had: item?.v, now: now)
                book.isChanged = true
            }
            // Hidden here already when an older version left the book, which didn't note it.
            if let kept = line.kept, book.sought.insert(line.key).inserted {
                for (key, item) in book.items where !item.v.isNull && book.marks[key] == nil && book.hid[key] == nil && held[key] == nil && !book.owed.contains(key)
                    && table.owner(key) == index && kept(key, self.now) { book.hide(key, self.now) }
            }
            notePast(book, line)
            let owed = book.owed.filter { table.owner($0) == index }
            if !owed.isEmpty {
                book.owed.subtract(owed)
                book.isChanged = true
                let news = book.items.filter { owed.contains($0.key) }.mapValues(\.v)
                hand(book, table, index, news.filter { !isOutdated(book, table, $0.key) })
                align(book, table, news.keys)
            }
            if line.whole != nil {
                for (key, value) in held where book.long[key] == nil && table.owner(key) == index && book.marks[key] != nil
                    && (listRows(value).count > LongList.from || value.data.count > LongList.fromSize) { lengthen(book, line, key) }
                for (key, list) in book.long where table.owner(key) == index && (list.isNew || list.shown != nil || !list.missing.isEmpty) {
                    finish(book, line, key, isWhole: false, now: now)
                }
            }
            // Secret and large values aren't in the book, so there is nothing to offer again.
            guard first || line.retry, line.load == nil else { continue }
            var waiting: [String: LinkValue] = [:]
            for (key, item) in book.items where book.marks[key] == nil && book.long[key] == nil && table.owner(key) == index {
                if !item.v.isNull || (first && held[key] != nil) { waiting[key] = item.v }
            }
            hand(book, table, index, waiting.filter { !isOutdated(book, table, $0.key) })
            align(book, table, waiting.keys)
        }
    }

    /// Does something that is meant for this device only: what it changes here is known afterwards, and told to nobody.
    /// What was changed before it still counts, and so does whatever anyone changes later.
    static func quietly(_ sides: [(book: LinkBook, table: LinkTable)], now: Double, _ change: () -> Void) {
        for side in sides { look(side.book, side.table, now: now) }
        change()
        for side in sides {
            for (index, line) in side.table.lines.enumerated() where side.book.lines.contains(line.key) && !line.isClosed && line.withheld?() != true {
                let before = side.book.marks
                settle(side.book, side.table, index)
                for key in Set(before.keys).union(side.book.marks.keys) where before[key] != side.book.marks[key] {
                    guard let item = side.book.items[key] else { continue }
                    side.book.aside[key] = item.at
                    side.book.isChanged = true
                }
                for (key, list) in side.book.long where side.table.owner(key) == index {
                    var list = list
                    let here = shown(line.whole?(key))
                    guard list.base != here, let item = side.book.items[key] else { continue }
                    list.settle(here)
                    side.book.hold(key, list)
                    side.book.aside[key] = item.at
                }
            }
        }
    }

    /// Two devices may have changed something at the same moment, or before the first sync: then GitHub's value counts, so
    /// that everyone ends up with the same one. What was changed for this device only stays as it is here.
    /// `tied`: what was compared before, by key; pictures are only compared once.
    static func yield(_ book: LinkBook, _ table: LinkTable, to incoming: [String: LinkItem], tied: inout [String: Int]) {
        for (key, item) in incoming {
            guard let held = book.items[key], held.at == item.at, !book.isAside(key) else { continue }
            if !item.v.isNull, !held.v.isNull, let index = table.owner(key), let load = table.lines[index].load {
                guard tied[key] != item.v.hashValue else { continue }
                tied[key] = item.v.hashValue
                if load(key) == item.v { continue }
            } else if held.v == item.v { continue }
            book.items[key] = LinkItem(at: item.at - 1, v: held.v, byHand: held.byHand)
        }
    }

    private static func trim(_ book: LinkBook, _ table: LinkTable, now: Double) {
        let today = LinkClock.known(now)
        for (key, item) in book.items where item.v.isNull && today - item.at > removalsKept { book.items[key] = nil }
        // What the stores here hold is theirs to limit, and stays: cut before it was sent, it would never travel.
        let others = book.items.filter { book.marks[$0.key] == nil && !book.isAside($0.key) }, over = others.count - maxItems
        guard over > 0 else { return }
        // Titles that are only passed on go first. A forgotten removal brings its title back, so those come after them.
        func weight(_ key: String, _ item: LinkItem) -> Int { item.v.isNull ? 1 : isTitle(key) ? 0 : 2 }
        for (key, _) in others.sorted(by: { (weight($0.key, $0.value), $0.value.at) < (weight($1.key, $1.value), $1.value.at) }).prefix(over) {
            book.items[key] = nil
            book.hide(key, nil)
        }
    }

    /// Closed after a list was written down and before its store had it (`merge`), and the person changed it here before the store
    /// got it: that is a change to the list as it was, `had`, and joins what came in.
    private static func changedWhileOwed(_ book: LinkBook, _ line: LinkLine, _ key: String, _ had: LinkItem, _ item: LinkItem, _ value: LinkValue, known: String, now: Double) {
        let mark = mark(line, value)
        // As it was, or the store had the new one already.
        guard mark != known, mark != self.mark(line, item.v), fits(key, value) else { return }
        let holds = line.holds?(key), back = book.back[key] ?? [:]
        // Also when the end of it reads differently there: the store holds more than travels.
        let shown = listRows(value).map(\.id), came = listRows(item.v).map(\.id), here = holds ?? Set(shown), old = Set(came).union(listRows(had.v).map(\.id)).union(book.beyond[key] ?? [])
        // After the last one that came, the store shows what moved up from beyond its end.
        let off = takenOff(item.v), end = (shown.lastIndex(where: Set(came).contains) ?? -1) + 1
        if isCut(value) || isCut(item.v), value["name"] == item.v["name"], here.isSuperset(of: came), here.isDisjoint(with: off), old.isSuperset(of: shown.prefix(end)),
           shown.filter(Set(came).contains) == came.filter(Set(shown).contains) { return }
        let at = max(now, had.at + 1, book.past(key) + 1)
        let gone = book.beyond[key].flatMap { ids in holds.map { ids.subtracting($0) } } ?? []
        var mine = LinkItem(at: at, v: changed(had, value, at: at, holds: holds, gone: gone.subtracting(off), back: back, isPart: book.part.contains(key), beyond: book.beyond[key],
                                                hadAll: known == self.mark(line, had.v)))
        // What was taken off elsewhere isn't told as taken off now: somebody may have put it back since.
        if var log = LinkLog(mine.v), var out = mine.v.object, !off.isDisjoint(with: log.off.keys) {
            log.off = log.off.filter { !off.contains($0.key) }
            out["log"] = log.value
            mine = LinkItem(at: at, v: .object(out))
        }
        book.items[key] = LinkItem(at: at, v: item.v["items"]?.array == nil ? mine.v : join(base: LinkKnown(had), mine: mine, theirs: item))
        keepBeyond(book, line, key, had: item.v)
    }

    /// When each of these series last had a place that counts.
    private static func lastPlaces(_ book: LinkBook, _ names: Set<String>) -> [String: Double] {
        book.items.reduce(into: [:]) { out, row in
            guard !row.value.v.isNull, row.key.hasPrefix("watch|"), case let name = LinkHold.named(row.key), names.contains(name) else { return }
            out[name] = max(out[name] ?? 0, row.value.at)
        }
    }

    /// A series that somebody took off by hand goes with every episode it was at before that, not only the one it was at there
    /// (BUG 884; `cover` in app/src/lib/tv-link/sync.ts). `fresh`: the titles something came in for. The time is the one just before
    /// the removal, so every device ends up with the same. A removal from a clock that runs ahead can't tell what came before it.
    /// Where the series goes on at that moment or later, it only moved on, whatever the removal says.
    private static func cover(_ book: LinkBook, _ table: LinkTable, _ fresh: Set<String>, now: Double) -> [(Int, String)] {
        guard !fresh.isEmpty else { return [] }
        var off: [String: Double] = [:], on: [String: [String]] = [:]
        for (key, item) in book.items where key.hasPrefix("watch|") {
            let name = LinkHold.named(key)
            guard fresh.contains(name) else { continue }
            if !item.v.isNull { on[name, default: []].append(key) } else if item.byHand { off[name] = max(off[name] ?? 0, item.at) }
        }
        var out: [(Int, String)] = []
        for (name, at) in off where at <= now {
            let keys = on[name] ?? []
            if keys.contains(where: { book.items[$0]!.at >= at }) { continue }
            for key in keys {
                guard let index = table.owner(key), !book.owed.contains(key) else { continue }
                // Watched on here since, by less than what is told.
                if book.marks[key] != nil, let own = table.lines[index].when?(key), own > at {
                    book.items[key]!.at = min(own, now)
                    continue
                }
                book.items[key] = LinkItem(at: at - 1, v: .null, byHand: true)
                out.append((index, key))
            }
        }
        book.isChanged = true
        return out
    }

    /// Takes in what is newer than what is held, and hands it to the stores. `peer`: who has it like this.
    /// `parts`: what its parts say about long lists. `judges`: the lists whose parts were all read in this same round.
    static func merge(_ book: LinkBook, _ table: LinkTable, _ all: [String: LinkItem], from peer: String? = nil, parts: [String: LongList] = [:], judges: (String) -> Bool = { _ in false }, now: Double) {
        let today = LinkClock.real(now)
        var long: Set<String> = []
        for (key, theirs) in parts {
            guard let line = table.owner(key).map({ table.lines[$0] }), lengthen(book, line, key), let had = book.long[key] else { continue }
            var list = had
            list.join(theirs, today: today)
            if !list.isSame(as: had) { news(book, key, &list, had) }
            book.hold(key, list)
            long.insert(key)
        }
        var held = book.held
        let incoming = LinkHold.sift(all, &held, book, now: now)
        if held != book.held { (book.held, book.isChanged) = (held, true) }
        book.makeWay(for: incoming)
        var taken: [Int: [String: LinkValue]] = [:]
        defer { been = [:] }
        var lists: Set<String> = [], before: [String: LinkItem?] = [:], fresh: Set<String> = []
        for (key, sent) in incoming {
            let index = table.owner(key), line = index.map { table.lines[$0] }
            var item = sent
            if let had = book.long[key], line?.whole != nil {
                var list = had
                let isHub = peer == "cloud", wasAside = book.isAside(key)
                list.take(sent, isHub: isHub, judges: isHub && judges(key), before: peer.flatMap { book.known[$0]?[key]?.ids }, today: today)
                if isHub || sent.at > book.items[key]?.at ?? -1 {
                    book.items[key] = sent
                    if wasAside { book.aside[key] = sent.at }
                }
                if !list.isSame(as: had) { news(book, key, &list, had) }
                book.hold(key, list)
                if !isHub, let peer { note(book, peer, key, sent) }
                long.insert(key)
                continue
            }
            if let line, line.joins {
                weigh(book, line, key, sent.v, at: sent.at, from: peer)
                guard let both = joined(book, peer, key, sent) else { continue }
                item = both
            } else if let held = book.items[key], held.at >= item.at {
                // The same removal, now from somebody who knows that it was meant.
                if held.at == item.at, held.v.isNull, item.v.isNull, item.byHand, !held.byHand {
                    book.items[key]?.byHand = true
                    book.isChanged = true
                    // Only now does it take the whole series off (BUG 1221).
                    if let index, line?.byHand == true, LinkHold.named(key) != key, !book.owed.contains(key), !book.refused.contains(key) {
                        fresh.insert(LinkHold.named(key))
                        taken[index, default: [:]][key] = .null
                        before.updateValue(held, forKey: key)
                    }
                }
                continue
            }
            if isBig(key), line == nil { continue }
            let isClosed = line?.isClosed == true
            // The book doesn't keep these, so they are asked for again.
            if isClosed, line?.load != nil { continue }
            let old = book.items[key], had = old?.v
            book.items[key] = LinkItem(at: item.at, v: line?.load != nil && !item.v.isNull ? .string("") : item.v, byHand: item.byHand)
            book.isChanged = true
            guard let index, let line else { continue }
            if line.byHand, LinkHold.named(key) != key { fresh.insert(LinkHold.named(key)) }
            if line.joins, item.v["items"]?.array == nil { book.part(key, false) }
            keepBeyond(book, line, key, had: had)
            if isClosed { book.owed.insert(key); continue }
            if book.refused.contains(key) { continue }
            // The store already holds this; writing it again would only wake up whoever listens.
            // Unless something past the end of a list was taken off, which its value doesn't show.
            let off = line.joins ? takenOff(item.v).subtracting(had.map(takenOff) ?? []) : []
            if line.load == nil, !item.v.isNull, book.marks[key] == mark(line, item.v), off.isEmpty || line.holds?(key)?.isDisjoint(with: off) != false { continue }
            taken[index, default: [:]][key] = item.v
            if line.joins {
                lists.insert(key)
                if let old, book.marks[key] != nil, !book.owed.contains(key), let thin = thin(old.v) { book.owedFrom[key] = LinkItem(at: old.at, v: thin) }
            } else { before.updateValue(old, forKey: key) }
            if line.joins, let had, had["items"]?.array != nil { been[key] = Set(listRows(had).map(\.id)) }
        }
        if !lists.isEmpty, let save = book.save {
            // Everything else is written down as it was: its store doesn't have it yet, and then it is asked for again.
            let items = book.items
            for (key, old) in before { book.items[key] = old }
            book.owed.formUnion(lists)
            save()
            book.owed.subtract(lists)
            for key in lists { book.owedFrom[key] = nil }
            book.items = items
            book.isChanged = true
        }
        for (index, key) in cover(book, table, fresh, now: now) { taken[index, default: [:]][key] = .null }
        // All of it at once, instead of once for each line.
        book.note(taken.values.flatMap(\.keys), for: table)
        for index in taken.keys.sorted() { hand(book, table, index, taken[index]!.filter { !isOutdated(book, table, $0.key) }) }
        if !lists.isEmpty { book.save?() }
        for key in long.sorted() { if let line = table.owner(key).map({ table.lines[$0] }) { finish(book, line, key, isWhole: judges(key), now: now) } }
        align(book, table, taken.values.flatMap(\.keys))
        // The store took only the first of these. It gets the others now, before the person does something to the list (BUG 956).
        for key in lists.sorted() where book.items[key].map({ listRows($0.v).count > listMax }) == true {
            if let line = table.owner(key).map({ table.lines[$0] }), book.marks[key] != nil, lengthen(book, line, key) { finish(book, line, key, isWhole: false, now: now) }
        }
        trim(book, table, now: now)
    }

    // MARK: Long lists

    private static func shown(_ whole: LinkWhole?) -> LongList.Shown {
        var here: Set<String> = []
        return .init(ids: (whole?.ids ?? []).filter { here.insert($0).inserted }, name: whole?.name ?? "")
    }
    /// Something in it is new here. Its store doesn't have it yet, and one that was changed for this device only gets it now.
    private static func news(_ book: LinkBook, _ key: String, _ list: inout LongList, _ had: LongList) {
        list.shown = had.base
        book.aside[key] = nil
        book.longNews += 1
    }

    /// Turns a list into one with parts. Nobody did anything to it. False when that can't be done now.
    @discardableResult
    private static func lengthen(_ book: LinkBook, _ line: LinkLine, _ key: String) -> Bool {
        if book.long[key] != nil { return true }
        guard let read = line.whole, !line.isClosed, !book.isAside(key), !book.owed.contains(key) else { return false }
        var list = LongList()
        let whole = read(key)
        if let item = book.items[key], item.v["items"]?.array != nil {
            guard whole == nil || book.marks[key] != nil else { return false }
            let log = LinkLog(item.v), back = book.back[key] ?? [:], sent = listRows(item.v), all = shown(whole).ids
            func title(_ id: String, _ n: Int) -> LongList.Title { .init(at: log?.on[id] ?? back[id] ?? log?.since ?? 1, place: .init(number: Double(n + 1) * 1024, at: 1)) }
            for (n, id) in all.enumerated() { list.titles[id] = title(id, n) }
            for id in log?.again ?? [] where list.titles[id] != nil { list.titles[id]!.again = item.at }
            var rest: [String: LongList.Title] = [:]
            for (id, row) in sent where list.titles[id] == nil { (rest[id], list.rows[id]) = (title(id, 0), row) }
            list.place(rest, in: sent.map(\.id), at: 1)
            list.off = (log?.off ?? [:]).filter { list.titles[$0.key] == nil }
            (list.name, list.nameAt, list.since) = (item.v["name"]?.string ?? "", log?.named ?? 1, log?.since ?? 1)
            if isLong(item.v) || isCut(item.v) { list.long = item.at }
            if let known = book.known["cloud"]?[key] {
                let isThis = known.at == item.at
                list.last = .init(at: known.at, name: known.name, ids: isThis ? sent.map(\.id) : known.ids.sorted(), unseen: known.unseen,
                                  isLong: known.isCut || (isThis ? isLong(item.v) : known.ids.count > LongList.from), hasOrder: isThis)
            }
        } else if let item = book.items[key] {
            guard whole == nil else { return false }
            list.gone = item.at
        } else if whole != nil { return false }
        list.settle(shown(whole))
        for peer in book.known.keys where peer == "cloud" { book.known[peer]?[key] = nil }
        (book.beyond[key], book.back[key], book.owedFrom[key]) = (nil, nil, nil)
        book.part(key, false)
        book.hold(key, list)
        return true
    }

    /// Gives the store what it lacks of a long list, and older versions what they should get to read.
    /// `isWhole`: everything the account knows of it has been read just now.
    private static func finish(_ book: LinkBook, _ line: LinkLine, _ key: String, isWhole: Bool, now: Double) {
        guard var list = book.long[key], !line.isClosed, let read = line.whole else { return }
        if list.titles.isEmpty, list.gone > 0, let item = book.items[key], !item.v.isNull, item.at <= list.gone { book.items[key] = LinkItem(at: list.gone, v: .null) }
        let isGone = list.titles.isEmpty && book.items[key]?.v.isNull != false
        if isGone, list.off.isEmpty, list.gone == 0, read(key) == nil { book.long[key] = nil; book.isChanged = true; return }
        var whole = read(key), here = shown(whole), rows: [String: LinkValue]?
        func row(_ id: String) -> LinkValue? {
            if rows == nil { rows = whole?.rows() ?? [:] }
            return LongList.filled(rows?[id], list.rows[id])
        }
        func isKnown(_ row: LinkValue?) -> Bool { row?["name"]?.text(1) != nil }
        if !book.isAside(key) {
            let has = Set(here.ids), ids = list.ids.filter { has.contains($0) || line.takesBare || isKnown(list.rows[$0]) }
            let name = list.name.isEmpty ? here.name : list.name
            var wanted = Hasher()
            wanted.combine(ids)
            wanted.combine(name)
            let want = wanted.finalize(), hasOff = here.ids.contains { list.titles[$0] == nil && (list.off[$0] != nil || list.gone > 0) }
            let lacks = isGone ? whole != nil : !name.isEmpty && (whole == nil || hasOff || name != here.name || ids != here.ids.filter { list.titles[$0] != nil })
            let freed = line.freed?() ?? 0, before = book.tried[key], enough = max(1, min(50, ids.count - here.ids.count))
            if lacks, before?.want != want || freed >= before!.freed + enough {
                book.tried[key] = (want, freed)
                list.shown = list.base
                book.hold(key, list)
                // Closed right after the store got it, this device must not take it for something done here.
                book.save?()
                if isGone { line.write([key: .null]) } else {
                    line.place?(key, LinkPlaced(name: name, ids: ids, isOff: { list.titles[$0] == nil && (list.off[$0] != nil || list.gone > 0) }, row: row))
                }
                (whole, rows) = (read(key), nil)
                here = shown(whole)
                let mark = line.read()?[key].map { mark(line, $0) }
                if book.marks[key] != mark { book.marks[key] = mark }
            }
            list.settle(here)
        }
        if isWhole, !isGone, whole != nil { line.fill?(key, row) }
        if list.isNew {
            list.isNew = false
            let wasAside = book.isAside(key)
            if let item = list.front(book.items[key], now: LinkClock.real(now), row: row) {
                // The name of a title may still be in a file that couldn't be read.
                if isWhole || listRows(item.v).allSatisfy({ isKnown($0.row) }) {
                    list.tell(book.items[key], item)
                    book.items[key] = item
                    if wasAside { book.aside[key] = item.at }
                } else { list.isNew = true }
            }
        }
        book.hold(key, list)
    }

    /// A part's key in a file or on the way to somebody: which list it is of, and which part.
    nonisolated static func part(_ key: String) -> (list: String, n: Int)? {
        guard key.hasPrefix(LongList.family), let end = key.lastIndex(of: "|"), let n = Int(key[key.index(after: end)...]), (0..<LongList.parts).contains(n) else { return nil }
        let id = key.dropFirst(LongList.family.count).prefix { _ in true }[..<end]
        return id.isEmpty ? nil : ("list|" + id, n)
    }
    nonisolated static func part(_ list: String, _ n: Int) -> String { LongList.family + list.dropFirst("list|".count) + "|\(n)" }

    /// The parts of every long list here, as others should have them. Nil for a list that was taken away.
    static func parts(_ book: LinkBook, _ table: LinkTable, _ wanted: [String: Set<Int>]? = nil, allowed: (String) -> Bool = { _ in true }) -> [String: [Int: LinkItem]?] {
        var out: [String: [Int: LinkItem]?] = [:]
        for (key, list) in book.long where allowed(key) && wanted.map({ $0[key] != nil }) != false {
            guard let line = table.owner(key).map({ table.lines[$0] }), let read = line.whole, !line.isClosed else { continue }
            if list.titles.isEmpty, book.items[key]?.v.isNull != false { out[key] = .some(nil); continue }
            let rows = read(key)?.rows() ?? [:]
            out[key] = list.written(wanted?[key]) { LongList.filled(rows[$0], list.rows[$0]) }
        }
        return out
    }
    static func gone(_ book: LinkBook, _ key: String) -> Double { max(book.long[key]?.gone ?? 0, book.items[key]?.at ?? 0) }
    /// What was only needed to write the parts goes.
    static func letGo(_ book: LinkBook) { for key in Array(book.long.keys) { book.long[key]?.letGo() } }

    private static func digests(_ book: LinkBook, _ table: LinkTable, allowed: (String) -> Bool) -> [String: String] {
        book.long.filter { key, _ in allowed(key) && table.owner(key).map { table.lines[$0].whole != nil && !table.lines[$0].isClosed } == true }.mapValues(\.digest)
    }
    /// Parts of lists as they came straight from another device, put together, and which ones they were.
    private static func lists(_ raw: LinkValue?) -> (lists: [String: LongList], asked: [String: Set<Int>]) {
        var out: [String: LongList] = [:], asked: [String: Set<Int>] = [:]
        for (key, row) in raw?.object ?? [:] {
            guard let (key, n) = part(key) else { continue }
            asked[key, default: []].insert(n)
            _ = out[key, default: LongList()].read(row, n)
        }
        return (out, asked)
    }
    private static func value(_ book: LinkBook, _ table: LinkTable, _ asked: [String: Set<Int>]) -> LinkValue {
        var out: [String: LinkValue] = [:]
        let parts = parts(book, table, asked)
        // Named without anything in it, a part is asked for.
        for (key, wanted) in asked { for n in wanted { out[part(key, n)] = (parts[key] ?? nil)?[n]?.row ?? .object([:]) } }
        return .object(out)
    }

    /// Everything newer here than what the other side has, as far as it fits. Small values go first.
    static func pick(_ book: LinkBook, _ table: LinkTable, theirs: [String: Double], allowed: (String) -> Bool) -> (items: [String: LinkItem], more: Bool) {
        var out: [String: LinkItem] = [:], size = 0
        let keys = book.items.filter { allowed($0.key) && $0.value.at > (theirs[$0.key] ?? 0) }.keys
            .sorted { (isBig($0) ? 1 : 0, $0) < (isBig($1) ? 1 : 0, $1) }
        for key in keys {
            guard let item = book.items[key], let value = loaded(table, key, item) else { continue }
            let length = key.utf8.count + value.data.count + 40
            if size > 0, size + length > answerMax || out.count == maxItems { return (out, true) }
            out[key] = LinkItem(at: item.at, v: value, byHand: item.byHand)
            size += length
        }
        return (out, false)
    }

    private static func loaded(_ table: LinkTable, _ key: String, _ item: LinkItem) -> LinkValue? {
        // Its store couldn't be read yet.
        if item.v == LinkBook.inStore { return nil }
        guard !item.v.isNull, let index = table.owner(key), let load = table.lines[index].load else { return item.v }
        return load(key)
    }

    // MARK: The screen's side

    struct Host {
        var book: LinkBook
        var table: LinkTable
        /// Signed in to Stremio here, which then carries progress and the watchlist itself.
        var stremio = false
        /// Keys and channel lists: what is unknown is dropped, and the first exchange replaces nothing.
        var secret = false
        /// The first sealed exchange with this phone.
        var first = false
        /// False when nothing may be given out, only taken in.
        var gives = true
        /// Which phone this is.
        var peer: String?
    }

    /// Answers one request of a paired phone.
    static func answer(_ host: Host, _ body: LinkValue, now: Double = LinkSync.now) -> (status: Int, body: LinkValue) {
        func refuse(_ error: String) -> (Int, LinkValue) { (400, .object(["error": .string(error)])) }
        guard body["v"]?.number == 1, let raw = body["items"]?.object else { return refuse("invalid") }
        guard raw.count <= maxItems else { return refuse("too-many") }
        let only = body["only"]?.array.map { Array($0.compactMap(\.string).prefix(50)) }
        let carried = host.stremio && body["stremio"]?.bool == true
        func allowed(_ key: String) -> Bool { (only.map { starts(key, $0) } ?? true) && !(carried && starts(key, stremioCarries)) }

        let seen = host.book.lines
        look(host.book, host.table, now: now)
        let sent = items(body["items"], now: now)
        var theirs = sent.mapValues(\.at), want: [String] = []
        for (key, at) in body["have"]?.object ?? [:] where want.count < maxItems {
            guard let at = at.number, isValid(key), sent[key] == nil else { continue }
            theirs[key] = min(at, latest)
            if theirs[key]! > (host.book.items[key]?.at ?? 0), allowed(key), !isBig(key) || host.table.owner(key) != nil { want.append(key) }
        }
        var incoming = sent.filter { allowed($0.key) }
        if host.secret {
            for (key, item) in incoming {
                guard let index = host.table.owner(key) else { incoming[key] = nil; continue }
                // Both sides had their own before they met. Each keeps it until someone changes one.
                if host.first || !seen.contains(host.table.lines[index].key), host.book.marks[key] != nil {
                    if let own = host.book.items[key], own.at < item.at { host.book.items[key]?.at = item.at; host.book.isChanged = true }
                    incoming[key] = nil
                }
            }
        }
        if let peer = host.peer {
            for (key, at) in theirs where sent[key] == nil {
                if let item = host.book.items[key], item.at == at, host.table.owner(key).map({ host.table.lines[$0].joins }) == true { note(host.book, peer, key, item) }
            }
        }
        merge(host.book, host.table, incoming, from: host.peer, now: now)
        // The parts of long lists, a few at a time.
        if body["parts"]?.number == 1, host.gives, !host.secret, body["lists"] != nil {
            let (lists, asked) = lists(body["lists"])
            merge(host.book, host.table, [:], from: host.peer, parts: lists, now: now)
            let reply = value(host.book, host.table, asked)
            letGo(host.book)
            return (200, .object(["v": .number(1), "items": .object([:]), "more": .bool(false), "want": .array([]), "stremio": .bool(host.stremio), "lists": reply]))
        }
        let given = host.gives ? pick(host.book, host.table, theirs: theirs, allowed: allowed) : ([:], false)
        var reply: [String: LinkValue] = ["v": .number(1), "items": value(given.0), "more": .bool(given.1), "want": .array(want.map(LinkValue.string)),
                                          "stremio": .bool(host.stremio)]
        if !host.gives { reply["closed"] = .bool(true) }
        if body["parts"]?.number == 1, host.gives, !host.secret { reply["parts"] = .object(digests(host.book, host.table, allowed: allowed).mapValues(LinkValue.string)) }
        return (200, .object(reply))
    }

    // MARK: The phone's side

    /// Exchanges everything with one screen. `send` does one request; whatever it throws ends the exchange.
    /// Says whether the screen kept its own things to itself. `peer`: which screen it is.
    @discardableResult
    static func exchange(_ book: LinkBook, _ table: LinkTable, stremio: Bool = false, only: [String]? = nil, secret: Bool = false, peer: String? = nil, now: () -> Double = { LinkSync.now },
                         send: (LinkValue) async throws -> LinkValue) async throws -> Bool {
        func allowed(_ key: String) -> Bool { only.map { starts(key, $0) } ?? true }
        var wanted: Set<String>?, closed = false, theirs: [String: LinkValue]?
        for _ in 0..<(14 + book.items.count / 200) {
            look(book, table, now: now())
            var items: [String: LinkItem] = [:], have: [String: LinkValue] = [:], size = 0
            let mine = book.items.filter { allowed($0.key) }
            // What isn't sent is named with its time. With thousands of titles that takes room from the values, or the whole
            // request would be refused as too large.
            let left = bodyMax - 4096 - mine.keys.reduce(0) { $0 + $1.utf8.count + 24 }, room = min(answerMax, left)
            for key in mine.keys.sorted(by: { (isBig($0) ? 1 : 0, $0) < (isBig($1) ? 1 : 0, $1) }) {
                guard let item = mine[key] else { continue }
                // Everything small goes along the first time; after that only what the screen asks for.
                if wanted.map({ $0.contains(key) }) ?? !isBig(key), let value = loaded(table, key, item) {
                    let length = key.utf8.count + value.data.count + 40
                    if (size == 0 && length <= left) || (size + length <= room && items.count < maxItems) {
                        items[key] = LinkItem(at: item.at, v: value, byHand: item.byHand)
                        size += length
                        continue
                    }
                }
                have[key] = .number(item.at)
            }
            var body: [String: LinkValue] = ["v": .number(1), "items": value(items), "have": .object(have), "stremio": .bool(stremio)]
            if !secret { body["parts"] = .number(1) }
            if let only { body["only"] = .array(only.map(LinkValue.string)) }
            let reply = try await send(.object(body))
            // Someone else may be using this device by now.
            try Task.checkCancellation()
            guard reply["v"]?.number == 1, reply["items"]?.object != nil else { throw LinkSyncError.unreadable }
            // Nothing outside what was asked for, and nothing the phone changed while it waited.
            let moment = now(), given = Self.items(reply["items"], now: moment)
            let asked = Set((reply["want"]?.array ?? []).compactMap(\.string)).intersection(have.keys)
            let more = reply["more"]?.bool == true
            if let peer, !more {
                // It neither asked for these nor sent others, so it has them as they went.
                for (key, item) in mine where given[key] == nil && !asked.contains(key) && table.owner(key).map({ table.lines[$0].joins }) == true {
                    note(book, peer, key, item)
                }
            }
            look(book, table, now: moment)
            merge(book, table, given.filter { allowed($0.key) && (!secret || table.owner($0.key) != nil) }, from: peer, now: moment)
            closed = reply["closed"]?.bool == true
            theirs = reply["parts"]?.object
            // A list came in: the screen hears in one more round that it is here, or a title taken off next would look new to it.
            if peer != nil, given.contains(where: { allowed($0.key) && table.owner($0.key).map { table.lines[$0].joins } == true }) {
                wanted = asked
                continue
            }
            // A value that can't be read here any more would be asked for for ever.
            if !more, asked.isEmpty || asked == wanted { break }
            wanted = asked
        }
        // The rest of long lists, when it knows of that. A few parts at a time, so that they fit.
        guard !secret, let theirs else { return closed }
        let mine = digests(book, table, allowed: allowed)
        for key in Set(mine.keys).union(theirs.keys.filter { allowed($0) && table.owner($0) != nil }).sorted() where mine[key] != theirs[key]?.string {
            for from in stride(from: 0, to: LongList.parts, by: 4) {
                let asked = [key: Set(from..<from + 4)]
                let reply = try await send(.object(["v": .number(1), "items": .object([:]), "have": .object([:]), "stremio": .bool(stremio), "only": .array([.string(LongList.family)]),
                                                    "parts": .number(1), "lists": value(book, table, asked)]))
                try Task.checkCancellation()
                guard reply["v"]?.number == 1 else { throw LinkSyncError.unreadable }
                let moment = now()
                look(book, table, now: moment)
                merge(book, table, [:], from: peer, parts: lists(reply["lists"]).lists.filter { $0.key == key }, now: moment)
            }
        }
        letGo(book)
        return closed
    }
}

enum LinkSyncError: LocalizedError {
    /// The screen's own reason, in words.
    case refused(String, String?)
    case unreadable

    var errorDescription: String? {
        switch self {
        case .refused(_, let message): message ?? "It couldn't be kept in sync."
        case .unreadable: "It sent something this version of Pier can't read."
        }
    }
}

// MARK: - The same channel list on two devices

enum LinkPlaylist {
    /// The address without any login but the user name.
    static func identity(address: String, user: String? = nil) -> String? {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let parts = URLComponents(string: text.contains("://") ? text : "http://" + text),
              let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https", let host = parts.host?.lowercased(), !host.isEmpty else { return nil }
        let port = parts.port.flatMap { $0 == (scheme == "http" ? 80 : 443) ? nil : ":\($0)" } ?? ""
        let named = (parts.percentEncodedQueryItems ?? []).first { $0.name == "username" }?.value?
            .replacingOccurrences(of: "+", with: " ").removingPercentEncoding
        let path = parts.percentEncodedPath
        let who = [user, named, path].compactMap { $0 }.first { !$0.isEmpty } ?? "/"
        return host + port + "\n" + who
    }

    /// Slow on purpose: some addresses carry a login in their path, which a plain digest would let anyone who sees the
    /// key guess at.
    static func key(_ identity: String) -> String {
        var out = [UInt8](repeating: 0, count: 12)
        let password = Array(identity.utf8).map { CChar(bitPattern: $0) }, salt = Array("harbor-playlist-1".utf8)
        CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), password, password.count, salt, salt.count,
                             CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), 100_000, &out, out.count)
        return out.map { String(format: "%02x", $0) }.joined()
    }
}

/// Keys of the channel lists here, worked out off the main thread and kept.
@MainActor
final class LinkPlaylistKeys {
    private var known: [String: String] = [:]
    private var working: Set<String> = []
    private let ready: () -> Void

    /// `ready` is called when keys that were asked for have been worked out.
    init(ready: @escaping () -> Void) { self.ready = ready }

    /// Keys by list id, or nil until all of them are known.
    func keys(_ lists: [(id: String, identity: String?)]) -> [String: String]? {
        let missing = Set(lists.compactMap(\.identity)).subtracting(known.keys)
        guard missing.isEmpty else {
            let new = missing.subtracting(working)
            if !new.isEmpty {
                working.formUnion(new)
                Task {
                    let made = await Task.detached(priority: .utility) { Dictionary(uniqueKeysWithValues: new.map { ($0, LinkPlaylist.key($0)) }) }.value
                    known.merge(made) { $1 }
                    working.subtract(new)
                    ready()
                }
            }
            return nil
        }
        return Dictionary(uniqueKeysWithValues: lists.compactMap { list in list.identity.flatMap { known[$0] }.map { (list.id, $0) } })
    }

    /// The same, waiting for them.
    func prepare(_ lists: [(id: String, identity: String?)]) async {
        let missing = Set(lists.compactMap(\.identity)).subtracting(known.keys)
        guard !missing.isEmpty else { return }
        let made = await Task.detached(priority: .userInitiated) { Dictionary(uniqueKeysWithValues: missing.map { ($0, LinkPlaylist.key($0)) }) }.value
        known.merge(made) { $1 }
    }
}

// MARK: - Sealed exchange

/// Channel lists and keys between a paired iPhone and its screen. The link itself is plain http on the home network,
/// where the token can be overheard, so the token alone must not open anything: both sides also prove the key they showed
/// each other while pairing. One-time keys on top make every exchange its own, so a recorded one can't be repeated.
struct LinkVaultBox {
    typealias Private = P256.KeyAgreement.PrivateKey
    typealias Public = P256.KeyAgreement.PublicKey
    enum Way: String { case request, answer }
    private static let info = "harbor-vault-1"

    private let key: SymmetricKey
    private let about: String

    /// Both sides arrive at the same box; `phoneOnce` and `screenOnce` are sealed along, so neither can be swapped.
    init?(once: Private, own: Private, theirOnce: Public, their: Public, token: String, phoneOnce: String, screenOnce: String) {
        guard let a = try? once.sharedSecretFromKeyAgreement(with: theirOnce), let b = try? own.sharedSecretFromKeyAgreement(with: their) else { return nil }
        let secret = a.withUnsafeBytes { Data($0) } + b.withUnsafeBytes { Data($0) }
        key = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: Data(token.utf8), info: Data(Self.info.utf8), outputByteCount: 32)
        about = "|\(phoneOnce)|\(screenOnce)"
    }

    /// An uncompressed P-256 point, checked to be on the curve.
    static func publicKey(_ text: String?) -> Public? {
        guard let text, text.count < 200, let data = Data(base64Encoded: text), data.count == 65 else { return nil }
        return try? Public(x963Representation: data)
    }
    static func text(_ key: Private) -> String { key.publicKey.x963Representation.base64EncodedString() }

    private func data(_ way: Way) -> Data { Data("\(Self.info)|\(way.rawValue)\(about)".utf8) }

    func seal(_ way: Way, _ text: Data) -> [String: LinkValue] {
        guard let sealed = try? AES.GCM.seal(text, using: key, authenticating: data(way)) else { return [:] }
        return ["nonce": .string(Data(sealed.nonce).base64EncodedString()), "box": .string((sealed.ciphertext + sealed.tag).base64EncodedString())]
    }

    func open(_ way: Way, _ body: LinkValue) -> Data? {
        guard let nonce = body["nonce"]?.string.flatMap({ Data(base64Encoded: $0) }), nonce.count == 12, let text = body["box"]?.string, text.utf8.count <= 700_000,
              let box = Data(base64Encoded: text), box.count >= 16, let given = try? AES.GCM.Nonce(data: nonce),
              let sealed = try? AES.GCM.SealedBox(nonce: given, ciphertext: box.dropLast(16), tag: box.suffix(16)) else { return nil }
        return try? AES.GCM.open(sealed, using: key, authenticating: data(way))
    }
}

/// The screen's half: a one-time key for each phone that asks, good for one request.
@MainActor
final class LinkVaultDesk {
    private var offers: [String: (key: LinkVaultBox.Private, until: Date)] = [:]
    private let own: () -> LinkVaultBox.Private
    private let now: () -> Date

    init(own: @escaping () -> LinkVaultBox.Private, now: @escaping () -> Date = Date.init) { self.own = own; self.now = now }

    func offer(_ device: String) -> String {
        let key = LinkVaultBox.Private()
        offers[device] = (key, now().addingTimeInterval(120))
        return LinkVaultBox.text(key)
    }

    /// Opens what the phone sent, and gives back what to seal the answer with.
    func take(_ device: String, phoneKey: String?, token: String, body: LinkValue) -> (text: LinkValue, box: LinkVaultBox)? {
        // Used up by the first try, whether or not it opens.
        guard let offer = offers.removeValue(forKey: device), offer.until > now(), let pub = body["pub"]?.string,
              let theirOnce = LinkVaultBox.publicKey(pub), let their = LinkVaultBox.publicKey(phoneKey),
              let box = LinkVaultBox(once: offer.key, own: own(), theirOnce: theirOnce, their: their, token: token, phoneOnce: pub,
                                     screenOnce: LinkVaultBox.text(offer.key)),
              let text = box.open(.request, body).flatMap(LinkValue.init(data:)) else { return nil }
        return (text, box)
    }
}

// MARK: - Storing

extension Data {
    /// Smaller, for stores with little room. `unpacked` gives it back.
    var packed: Data { (try? (self as NSData).compressed(using: .zlib) as Data) ?? self }
    var unpacked: Data? { try? (self as NSData).decompressed(using: .zlib) as Data }
}

/// How far this device's clock runs ahead, as far as GitHub's answers tell. Only for how old a removal is: with a clock months
/// ahead, one just made elsewhere looked forgotten already and the title came back (BUG 51, 656). Without GitHub nobody knows.
/// The same rule as app/src/lib/cloud/clock.ts.
enum LinkClock {
    /// Ahead is more than 0, behind less.
    private static let ahead = OSAllocatedUnfairLock(initialState: 0.0)
    private static let day = 86_400_000.0

    /// `date`: when the answer was sent. `reset`: at most an hour later, in seconds.
    static func hear(date: String?, reset: String?, now: Double) {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "GMT")
        format.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        guard let theirs = date.flatMap(format.date(from:)).map({ $0.timeIntervalSince1970 * 1000 }) ?? reset.flatMap(Double.init).map({ $0 * 1000 }),
              theirs.isFinite, theirs > 0 else { return }
        ahead.withLock { $0 = abs(now - theirs) > day ? now - theirs : 0 }
    }
    /// The time to tell how old something is, as well as this device knows it.
    /// With a clock that is behind removals only look younger than they are, so that stays as it is.
    static func known(_ now: Double) -> Double { now - max(0, ahead.withLock { $0 }) }
    /// The real time, also when this device's clock is behind. For long lists: there what comes from more than a day ahead has to wait, and
    /// with a clock two days behind that would be everything the others take off.
    static func real(_ now: Double) -> Double { now - ahead.withLock { $0 } }
}
