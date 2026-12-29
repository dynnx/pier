import Foundation

/// One thing done here that a Stremio account has to hear about. Only this is put into the account's record as just read:
/// a whole record from here would take back what other devices wrote in the meantime, such as their episode marks.
struct StremioChange: Codable, Equatable {
    enum Act: Equatable {
        /// Put on the watchlist or taken off.
        case listed
        /// Watched, or known to be next.
        case played
        /// These were finished or marked. A place in another episode stays the place.
        case ended([String])
        /// These were set to not watched. The same for the place.
        case unmarked([String])
        /// Taken off Continue Watching, whatever it was at.
        case hidden
        /// The same, and these no longer count as watched.
        case forgotten
        /// All of it is under this id now; nothing stays under the old one.
        case moved(to: String)

        /// Whether this takes something away.
        func takesOff(_ e: LibraryEntry) -> Bool {
            switch self {
            case .listed: !e.inWatchlist
            case .unmarked, .hidden, .forgotten: true
            case .played, .ended, .moved: false
            }
        }
    }
    enum Place: Codable, Equatable {
        case at(video: String, position: Double, duration: Double, Date)
        case next(video: String, Date)
        /// No place any more: of these episodes, or of any.
        case gone(of: [String]?, Date)
    }

    var id: String, type: String, name: String, poster: String?
    /// How the watchlist here has it. Only sent as such when that is what was changed.
    var isListed: Bool
    var changesList = false
    var place: Place?
    var filmSeen = false
    /// A film set to not watched, and when.
    var filmUnseen: Date?
    var lastWatched: Date?
    /// Done a while ago: it couldn't be sent at once, or came from another device. Then a newer place in the account stays.
    /// What is done right now goes without comparing clocks.
    var isLate = false
    /// Goes out only once the account has everything under this id.
    var movedTo: String?
    /// With `movedTo`: what was done here with the title since the account last answered, under either id, as one. What the
    /// account still brings under the old id is older than that, unless its time says otherwise.
    var since: [StremioChange]?

    init(_ e: LibraryEntry, _ act: Act, at: Date, isLate: Bool = false) {
        self.isLate = isLate
        id = e.id; type = e.type; name = e.name; poster = e.poster
        isListed = e.inWatchlist
        if act == .listed { changesList = true; return }
        if case .moved(let own) = act {
            (movedTo, isListed, changesList, self.isLate, place) = (own, false, true, false, .gone(of: nil, at))
            if e.type == "movie" { filmUnseen = at }
            return
        }
        lastWatched = e.lastWatched
        var isGone = act == .hidden
        switch act {
        case .forgotten: isGone = true; fallthrough
        case .unmarked: if e.type == "movie" { filmUnseen = at }
        default: break
        }
        if isGone {
            place = .gone(of: nil, at)
        } else if let p = e.progress, !e.hiddenFromContinue {
            place = p.upNext ? .next(video: p.videoId, p.updatedAt) : .at(video: p.videoId, position: p.position, duration: p.duration, p.updatedAt)
            // Seen before, and started again.
            if case .ended(let videos) = act { filmSeen = e.type == "movie" && videos.contains(e.id) && e.watched.contains(e.id) }
        } else {
            filmSeen = e.type == "movie" && e.watched.contains(e.id)
            switch act {
            case .ended(let videos), .unmarked(let videos): place = .gone(of: videos, at)
            // Kept here, but not shown: a place the account has would show it again on other devices. An earlier version didn't
            // note when that was, but it was after the place it has here.
            default: if e.hiddenFromContinue { place = .gone(of: nil, e.hiddenAt ?? max(e.lastTouched, e.progress?.updatedAt ?? .distantPast)) } else if filmSeen { place = .gone(of: [e.id], e.lastWatched ?? at) }
            }
        }
    }

    /// Two that wait, as one.
    func followed(by new: StremioChange) -> StremioChange {
        if new.movedTo != nil {
            guard movedTo == nil else { return new }
            var move = new
            move.since = nil
            move.add(self)
            for change in new.since ?? [] { move.add(change) }
            return move
        }
        var both = new
        if !new.changesList, changesList { both.changesList = true; both.isListed = isListed }
        both.filmSeen = new.filmSeen || (filmSeen && new.filmUnseen == nil)
        both.filmUnseen = new.filmUnseen ?? filmUnseen
        both.lastWatched = [lastWatched, new.lastWatched].compactMap { $0 }.max()
        switch (place, new.place) {
        case (_, nil): both.place = place; both.isLate = isLate
        case (.gone(let old, _), .gone(let videos, let at)): both.place = .gone(of: old.flatMap { old in videos.map { old + $0 } }, at)
        default: break
        }
        return both
    }

    /// Something more was done here while this move waits.
    mutating func add(_ change: StremioChange) {
        var new = change.under(id)
        new.isLate = true
        var all = since?.first?.followed(by: new) ?? new
        all.isLate = true
        since = [all]
    }
    /// The same, for the record under another id of the title.
    func under(_ other: String) -> StremioChange {
        func video(_ v: String) -> String { v == id ? other : v.hasPrefix(id + ":") ? other + v.dropFirst(id.count) : v }
        var c = self
        switch place {
        case .at(let v, let position, let duration, let at): c.place = .at(video: video(v), position: position, duration: duration, at)
        case .next(let v, let at): c.place = .next(video: video(v), at)
        case .gone(let videos, let at): c.place = .gone(of: videos.map { $0.map(video) }, at)
        case nil: break
        }
        c.id = other
        return c
    }

    /// For what stays on this device: what is left once its list or its place no longer counts.
    func left(list: Bool, place isPlaceLeft: Bool) -> StremioChange? {
        var c = self
        c.changesList = changesList && list
        c.isListed = isListed && c.changesList
        if !isPlaceLeft { (c.place, c.lastWatched, c.filmSeen, c.filmUnseen) = (nil, nil, false, nil) }
        return c.changesList || c.place != nil ? c : nil
    }
    /// Whether this is about the place that `kept` holds too, or says where the title is now.
    func settles(_ kept: Place?) -> Bool {
        switch (place, kept) {
        case (nil, _), (.gone(.some, _), .gone), (.gone(.some, _), nil): false
        case (.gone(let videos?, _), .at(let video, _, _, _)), (.gone(let videos?, _), .next(let video, _)): videos.contains(video)
        default: true
        }
    }
    /// Whether what is marked, or next after that, stays with this person: `kept` is their own place, which the shared account doesn't
    /// have. The one that `now` has there is somebody else's, and only watching here goes over it (BUG 884).
    /// `now`: the account's record, as far as it is known. `isShared`: somebody else here still uses it.
    func leaves(_ now: [String: Any]?, kept: Place?, act: Act, isShared: Bool) -> Bool {
        let there = (now?["state"] as? [String: Any]).map(Spot.init), isOpen = there.map { $0.offset > 0 } ?? true
        // Told by another device of theirs: then the account's place is this person's own. 1 ms stands for "this one is next".
        let own: String?
        switch kept {
        case .at(let video, _, _, _): own = there.flatMap { $0.offset > 1 && $0.video == video ? video : nil }
        case .next(let video, _): own = there.flatMap { $0.offset <= 1 && $0.video == video ? video : nil }
        default: own = nil
        }
        switch (kept, place) {
        case (nil, _), (_, nil): return false
        case (.gone, .gone): return true
        case _ where !isShared: return false
        case (_, .next): return isOpen && own == nil
        case (.gone, .at): return isOpen && act != .played
        case (_, .gone(let videos, _)): return isOpen && (own.map { videos?.contains($0) == false } ?? true)
        default: return false
        }
    }
    func isAt(_ p: WatchProgress?) -> Bool {
        switch place {
        case .at(let video, _, _, let at), .next(let video, let at): p.map { $0.videoId == video && $0.updatedAt == at } ?? false
        default: false
        }
    }

    /// Only where the show went back to after another episode was finished: from before that was watched. It is never put over something
    /// that another device did since, and a show that was taken off stays off (BUG 980).
    private var isBack: Bool {
        guard isLate, let lastWatched else { return false }
        switch place {
        case .at(_, _, _, let at), .next(_, let at): return at.addingTimeInterval(0.01) < lastWatched
        default: return false
        }
    }

    var withoutPlace: StremioChange { var c = self; if movedTo == nil { c.place = nil }; return c }

    /// The account's record with this in it. `held`: that record as known here when this was done. `isOver`: the account went on
    /// to something newer, which stays. A record that didn't change since is simply older, whatever the clocks say.
    /// `answer`: what the account itself has, where `now` has more of this device in it: its own finish is nothing newer.
    func put(into now: [String: Any]?, held: [String: Any]?, answer: [String: Any]? = nil) -> (item: [String: Any], isOver: Bool) {
        var item = now ?? [
            "_id": id, "name": name, "type": type, "posterShape": "poster", "_ctime": Self.time(Date()), "removed": !isListed, "temp": !isListed,
            "behaviorHints": ["defaultVideoId": NSNull(), "featuredVideoId": NSNull(), "hasScheduledVideos": false] as [String: Any],
        ]
        var state = item["state"] as? [String: Any] ?? [
            "timeWatched": 0, "overallTimeWatched": 0, "timesWatched": 0, "flaggedWatched": 0, "watched": NSNull(), "noNotif": false,
        ]
        if let poster, now == nil || !(item["poster"] is String) { item["poster"] = poster }
        // On the list here, and there only because it was watched.
        if isListed, changesList || item["temp"] as? Bool == true {
            item["removed"] = false; item["temp"] = false
        } else if changesList, !isListed, item["temp"] as? Bool != true {
            item["removed"] = true
        }

        let there = (now?["state"] as? [String: Any]).map(Spot.init), before = (held?["state"] as? [String: Any]).map(Spot.init)
        // A record's time is rounded to milliseconds, so this one is too: finishing an episode and the next one that follows are
        // noted within one, and the first must not look newer (BUG 923).
        func isNewer(than at: Date) -> Bool { there != before && (there?.lastWatched ?? .distantPast) > DateParsing.parse(Self.time(at)) ?? at }
        func set(_ video: String?, _ offset: Double, _ duration: Double?) {
            state["timeOffset"] = NSNumber(value: Int(offset))
            if let duration { state["duration"] = NSNumber(value: Int(duration)) }
            guard let video else { return }
            state["video_id"] = video
            // The mark for "finished" is about the episode that was there before. An Apple TV would take this one for finished too,
            // and go on to the one after it (BUG 955).
            if video != id { state["flaggedWatched"] = NSNumber(value: 0) }
        }
        var isOver = false
        let isBack = isBack, isBehind = isBack && Self.isElsewhere(answer ?? now, since: held, than: place)
        var lastWatched = lastWatched
        switch place {
        case .at(let video, let position, let duration, let at):
            if isBack { lastWatched = at }
            if isBack ? isBehind : isNewer(than: at) { isOver = true } else { set(video, position * 1000, duration * 1000) }
        case .next(let video, let at):
            // Stremio represents "next episode queued" as offset 1 ms on the next video.
            if isBack { lastWatched = at }
            if isBack ? isBehind : isNewer(than: at) { isOver = true } else { set(video, 1, 0) }
        case .gone(let videos, let at):
            if isLate, let there, there.offset > 0, isNewer(than: at) {
                isOver = true
            } else if let videos, let there, there.offset > 0, !videos.contains(there.video) {
                // Only what these episodes had. A place in another one stays, whoever put it there (BUG 974).
                isOver = true
            } else { set(nil, 0, nil) }
        case nil: break
        }
        if filmSeen {
            // Somebody else's place in it stays open: how often it was watched says enough (BUG 884).
            if place != nil || (there?.offset ?? 0) == 0 { state["flaggedWatched"] = NSNumber(value: 1) }
            state["timesWatched"] = NSNumber(value: max((state["timesWatched"] as? NSNumber)?.intValue ?? 0, 1))
        } else if let at = filmUnseen, !isLate || !isNewer(than: at) {
            state["flaggedWatched"] = NSNumber(value: 0)
            state["timesWatched"] = NSNumber(value: 0)
        }
        if !isOver, let lastWatched, lastWatched > (there?.lastWatched ?? .distantPast) { state["lastWatched"] = Self.time(lastWatched) }
        item["state"] = state
        return (item, isOver)
    }

    /// Whether the account moved since `held` to something that counts instead of a place gone back to: it has no place any more, or a later one.
    private static func isElsewhere(_ now: [String: Any]?, since held: [String: Any]?, than place: Place?) -> Bool {
        guard let there = (now?["state"] as? [String: Any]).map(Spot.init), let before = (held?["state"] as? [String: Any]).map(Spot.init), there != before else { return false }
        switch place {
        case .at(_, _, _, let at), .next(_, let at):
            // Marked there, so that another episode is next: that keeps the time it was last watched.
            if there.video != before.video || (there.offset == 0) != (before.offset == 0) { return true }
            return there.offset > 0 && (there.lastWatched ?? .distantPast) > DateParsing.parse(time(at)) ?? at
        default: return false
        }
    }
    /// Where the account has a title now, if that was put there by another device since `held`. `.some(nil)`: it was taken off.
    @MainActor static func moved(_ now: [String: Any], since held: [String: Any]?) -> WatchProgress?? {
        guard let state = now["state"] as? [String: Any], let old = held?["state"] as? [String: Any], WatchSyncRules.changed(now) ?? .distantPast > WatchSyncRules.changed(held ?? [:]) ?? .distantPast else { return nil }
        let there = Spot(state), before = Spot(old)
        guard there != before else { return nil }
        if there.offset == 0 { return before.offset > 0 ? .some(nil) : nil }
        let isNext = there.offset <= 1, duration = isNext ? 0 : ((state["duration"] as? NSNumber)?.doubleValue ?? 0) / 1000
        guard !there.video.isEmpty, isNext || duration > 0, let at = there.lastWatched else { return nil }
        let (season, episode) = WatchSyncRules.episode(there.video)
        let p = WatchProgress(videoId: there.video, position: isNext ? 0 : there.offset / 1000, duration: duration, season: season, episode: episode, updatedAt: at, upNext: isNext)
        return !isNext && LibraryStore.wasFinished(p) ? nil : .some(p)
    }

    /// What a record says about where the title is.
    private struct Spot: Equatable {
        var video: String, offset: Double, lastWatched: Date?
        init(_ state: [String: Any]) {
            video = state["video_id"] as? String ?? ""
            offset = (state["timeOffset"] as? NSNumber)?.doubleValue ?? 0
            lastWatched = (state["lastWatched"] as? String).flatMap(DateParsing.parse)
        }
    }

    /// Whether the account's record says something that none of these does: done elsewhere, and not known here yet.
    static func isNews(_ now: [String: Any], over known: [[String: Any]?]) -> Bool {
        let mark = Mark(now)
        return !known.contains { $0.map(Mark.init) == mark }
    }
    /// All that is read of a record here.
    private struct Mark: Equatable {
        var isListed: Bool, isSeen: Bool, spot: Spot
        init(_ item: [String: Any]) {
            let state = item["state"] as? [String: Any] ?? [:]
            isListed = item["removed"] as? Bool != true && item["temp"] as? Bool != true
            isSeen = ["flaggedWatched", "timesWatched"].contains { ((state[$0] as? NSNumber)?.doubleValue ?? 0) > 0 }
            spot = Spot(state)
        }
    }

    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f
    }()
    static func time(_ date: Date) -> String { iso.string(from: date) }
}
