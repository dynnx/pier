import Foundation

/// Which side wins when the watch list and places on this device meet those of a Stremio account.
enum WatchSyncRules {
    /// Whether a place from the account replaces what this device holds. A title finished or taken off Continue
    /// Watching here only comes back when it was played somewhere else after that.
    /// `isNewer`: the account was asked right before writing, so clocks a little apart don't matter.
    static func takes(_ remote: WatchProgress, over e: LibraryEntry, isNewer: Bool = false) -> Bool {
        if let here = e.progress, here.updatedAt >= remote.updatedAt { return false }
        if isNewer, remote.updatedAt > e.lastTouched { return true }
        if e.hiddenFromContinue || e.watched.contains(remote.videoId) {
            return remote.updatedAt > e.lastTouched.addingTimeInterval(60)
        }
        return true
    }

    /// A place that was cleared in another app since the account was last read: finished, moved on, or dismissed.
    struct Ended: Equatable {
        var id: String
        var videoId: String
        var at: Date
        var finished: Bool
        /// The episode the account went on to, if any.
        var next: String?
        /// Only the show's episode list can tell whether `next` is the one directly after it: over a season's end, or over a gap.
        var needsList = false
    }

    /// `begun`: the episode this device has a place in. Once an earlier one was finished elsewhere the account only says that this
    /// one is next: that ends nothing, but what happens to it after that still counts (BUG 958).
    static func ended(_ item: [String: Any], before: [String: [String: Any]], begun: String? = nil) -> Ended? {
        guard let id = item["_id"] as? String, let last = before[id],
              let now = changed(item), let then = changed(last), now > then,
              let old = last["state"] as? [String: Any], let new = item["state"] as? [String: Any],
              let video = old["video_id"] as? String, !video.isEmpty,
              // 1 ms stands for "this episode is next", not for a place.
              (old["timeOffset"] as? Double ?? 0) > (video == begun ? 0 : 1), (new["timeOffset"] as? Double ?? 0) <= 1 else { return nil }
        let current = new["video_id"] as? String
        if (new["timeOffset"] as? Double ?? 0) > 0, current == video, video != id { return nil }
        let next = (new["timeOffset"] as? Double ?? 0) > 0 && current != video ? current : nil
        // Somebody may have finished another episode, so only the one directly after it says that this one is finished (BUG 947).
        let times = { (state: [String: Any]) in state["timesWatched"] as? Int ?? 0 }
        let isDone = next == nil && current == video && (new["timeOffset"] as? Double ?? 0) == 0 && times(new) > times(old)
        return Ended(id: id, videoId: video, at: now, finished: isDone || next.map { isNext($0, after: video) } == true, next: next,
                     needsList: next.map { isLater($0, than: video) } ?? false)
    }

    /// The next number in the same season.
    private static func isNext(_ next: String, after video: String) -> Bool {
        let (new, old) = (episode(next), episode(video))
        guard let number = old.episode, old.season != nil, new.season == old.season else { return false }
        return new.episode == number + 1 && next.split(separator: ":").dropLast() == video.split(separator: ":").dropLast()
    }
    /// What may still follow it directly: a later number in the same season, or the start of a later season. Never from a special.
    private static func isLater(_ next: String, than video: String) -> Bool {
        let (new, old) = (episode(next), episode(video))
        guard let season = old.season, let number = old.episode, let to = new.season, let first = new.episode, season > 0 else { return false }
        return to == season ? first > number + 1 : to > season
    }
    /// The same question to the show's own list, whether or not that one is out yet.
    static func isNext(_ next: String, after video: String, in list: MetaItem) -> Bool {
        let all = list.orderedEpisodes
        return all.firstIndex { $0.id == video }.map { $0 + 1 < all.count && all[$0 + 1].id == next } ?? false
            // Or over nothing but filler, which the other device skips.
            || SkipFiller.isJump(from: video, to: next, in: all.map(\.id)) && !SkipFiller.isFiller(next)
    }

    /// Whether a record from the account can be built on. One without its state, of a title that had one, can't.
    static func isAnswer(_ item: [String: Any], over held: [String: Any]?) -> Bool {
        item["state"] is [String: Any] || (held != nil && !(held?["state"] is [String: Any]))
    }

    /// Whether a record was surely in the account once. Versions up to 1.6.0 also kept their own, sent or not; they never
    /// wrote episode marks or watched time.
    static func wasThere(_ item: [String: Any]) -> Bool {
        let state = item["state"] as? [String: Any] ?? [:]
        let own: Set = ["_id", "name", "type", "poster", "posterShape", "_ctime", "_mtime", "removed", "temp", "behaviorHints", "state"]
        return (state["watched"] as? String)?.isEmpty == false || !own.isSuperset(of: item.keys)
            || ["timeWatched", "overallTimeWatched"].contains { ((state[$0] as? NSNumber)?.doubleValue ?? 0) > 0 }
    }

    static func changed(_ item: [String: Any]) -> Date? { (item["_mtime"] as? String).flatMap(DateParsing.parse) }

    /// "tt1:2:3" → season 2, episode 3.
    static func episode(_ videoId: String) -> (season: Int?, episode: Int?) {
        let parts = videoId.split(separator: ":")
        guard parts.count >= 3 else { return (nil, nil) }
        return (Int(parts[parts.count - 2]), Int(parts[parts.count - 1]))
    }
}
