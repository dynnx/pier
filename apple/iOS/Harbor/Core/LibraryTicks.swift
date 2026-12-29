import Foundation

/// When each episode and film was ticked or unticked, for the sync. The ticks themselves are in the library.
struct LibraryTicks: Codable, Equatable {
    static let file = "watched-ticks.json"

    private(set) var times: WatchedTicks.Shelf = [:]
    /// Added up with the other devices at least once. Until then nobody knows when the ticks here were made.
    private(set) var joined = false
    /// Unticked by hand before that.
    private(set) var unticked: Set<String> = []
    /// Seasons and films erased on this device only. Not shown until a sync brings them back.
    private var erased: Set<String>?
    /// Ticked here only because a Stremio account says so that somebody else on this device uses too. Shown, but not told to the
    /// other devices, until this person ticks or unticks it, here or on one of them (BUG 786). Not in it: own, or not known.
    private var theirs: Set<String>?

    private func held(_ video: String) -> Double? { WatchedTicks.place(of: video).flatMap { times[$0.key]?[$0.episode] } }
    /// Nil when nobody noted it.
    func tickedAt(_ video: String) -> Date? { held(video).flatMap { $0 > WatchedTicks.unknown ? Date(timeIntervalSince1970: $0) : nil } }
    private func isErased(_ key: String) -> Bool { erased?.contains(key) == true }
    func isOn(_ video: String) -> Bool { (held(video) ?? 0) > 0 && !(WatchedTicks.place(of: video).map { isErased($0.key) } ?? false) }
    func videos(of title: String) -> Set<String> {
        var out = Set<String>()
        for (key, ticks) in times where WatchedTicks.read(key)?.title == title && !isErased(key) {
            for (episode, time) in ticks where time > 0 { if let video = WatchedTicks.video(key, episode) { out.insert(video) } }
        }
        return out
    }

    /// The person ticked or unticked these, all at once. Also a tick that was there already gets the new time: another device
    /// may have unticked it in between.
    mutating func note(_ videos: some Sequence<String>, on: Bool, now: Double) {
        theirs?.subtract(videos)
        guard joined else {
            if on { unticked.subtract(videos) } else { unticked.formUnion(videos.filter { WatchedTicks.place(of: $0) != nil }) }
            return
        }
        for place in videos.compactMap(WatchedTicks.place) {
            let time = WatchedTicks.changed(from: times[place.key]?[place.episode], now: now)
            times[place.key, default: [:]][place.episode] = on ? time : -time
        }
    }

    /// Ticked by a shared account. What this person's own devices know as watched is their own.
    mutating func came(_ videos: some Sequence<String>) {
        let new = videos.filter { held($0) ?? 0 <= 0 }
        if !new.isEmpty { theirs = (theirs ?? []).union(new) }
    }
    func isTheirs(_ video: String) -> Bool { theirs?.contains(video) == true }

    /// All titles were erased here. Nobody unticked anything: what is known stays, with what
    /// still has to be sent, and no other device hears of it. `library`: what is ticked in it, before it goes.
    mutating func erase(library: some Sequence<String>) {
        if joined { times = all(library, isShared: true) }
        theirs = nil
        erased = (erased ?? []).union(times.keys)
        unticked = []
    }

    var hidesErased: Bool { erased != nil }

    /// Whether a linked account may tick this. What was unticked here stays that way until the title was watched again later.
    /// `isLater`: the library knows when it was unticked, and this was watched after that. `isShared`: maybe by somebody else, so
    /// what this person did stays noted as it is.
    mutating func takes(_ video: String, watchedAt: Date?, isLater: Bool = false, isShared: Bool = false) -> Bool {
        guard joined else {
            if isLater, isShared { return true }
            if isLater { unticked.remove(video) }
            return !unticked.contains(video)
        }
        guard let held = held(video), held < 0, let place = WatchedTicks.place(of: video) else { return true }
        guard let time = watchedAt.map({ $0.timeIntervalSince1970.rounded(.down) }), time > -held else { return false }
        if !isShared { times[place.key, default: [:]][place.episode] = time }
        return true
    }

    /// Whether one id of a title was unticked after the other one was ticked.
    func isOff(_ video: String, since other: String) -> Bool {
        guard let off = held(video), let on = held(other) else { return false }
        return off < 0 && on > 0 && -off > on
    }

    /// Everything known, with what the library holds that nobody noted: ticks from before the first sync, or from a linked
    /// account. They get the time any real change is newer than.
    /// `isShared`: without those that only came from an account two people here use.
    func all(_ library: some Sequence<String>, isShared: Bool = false) -> WatchedTicks.Shelf {
        WatchedTicks.stamped(times, watched: library.filter { held($0) == nil && !unticked.contains($0) && !(isShared && isTheirs($0)) }, unticked: joined ? [] : unticked, now: 0, first: true)
    }

    /// The same as on the other devices now. Gives back what changed: what is ticked, and the places that no longer are.
    mutating func take(_ shelf: WatchedTicks.Shelf) -> (on: [(title: String, video: String)], off: Set<String>) {
        // Something may have been ticked here while the sync was on its way.
        let shelf = times.merging(shelf, uniquingKeysWith: WatchedTicks.join)
        var on: [(title: String, video: String)] = [], off = Set<String>()
        for (key, ticks) in shelf {
            let before = times[key] ?? [:]
            for (episode, time) in ticks where time != before[episode] || isErased(key) {
                guard time > 0 else { off.insert(key + "#" + episode); continue }
                if let title = WatchedTicks.read(key)?.title, let video = WatchedTicks.video(key, episode) { on.append((title, video)) }
            }
        }
        // What another device of this person says about one makes it their own.
        theirs = theirs?.filter { video in WatchedTicks.place(of: video).map { shelf[$0.key]?[$0.episode] == times[$0.key]?[$0.episode] } ?? true }
        (times, joined, unticked, erased) = (shelf, true, [], nil)
        return (on, off)
    }
    static func isOff(_ video: String, _ off: Set<String>) -> Bool { WatchedTicks.place(of: video).map { off.contains($0.key + "#" + $0.episode) } ?? false }
}

// MARK: - Between devices

extension LibraryStore {
    /// Nil while the library can't be read: a sync must not take it for an empty one.
    func openTicks() -> WatchedTicks.Shelf? {
        guard !Storage.isClosed(space.file(Self.file)), !Storage.isClosed(space.file(LibraryTicks.file)) else { return nil }
        if !ticks.joined { Storage.keepCopy(space.file(Self.file), as: "before-ticks") }
        return ticks.all(entries.values.flatMap(\.watched), isShared: StremioAccount.shared.isShared)
    }
}

extension Storage {
    /// A copy beside the file, made once.
    static func keepCopy(_ name: String, as word: String) {
        try? FileManager.default.copyItem(at: url(name), to: url((name as NSString).deletingPathExtension + ".\(word).json"))
    }
}
