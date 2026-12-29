import Foundation

enum DownloadRules {
    /// What the running downloads still have to write, apart from `id`.
    static func stillToCome(_ items: [DownloadItem], except id: String? = nil) -> Int64 {
        items.reduce(0) { $0 + ($1.state == .downloading && $1.id != id ? max($1.bytesTotal - $1.bytesReceived, 0) : 0) }
    }

    /// Free space a new file may use, with the running downloads and `reserve` set aside.
    static func room(free: Int64, reserve: Int64, items: [DownloadItem], except id: String? = nil) -> Int64 {
        max(free - reserve - stillToCome(items, except: id), 0)
    }

    enum Next { case saved(DownloadItem), stream(MetaItem, Video), last, problem(NextEpisodeProblem) }

    /// The number after `media`, past the filler that is skipped.
    private static func number(after media: MediaRef) -> Int? {
        guard let episode = media.episode else { return nil }
        guard media.videoId.hasSuffix(":\(episode)") else { return episode + 1 }
        let show = media.videoId.dropLast(String(episode).count)
        return SkipFiller.number(from: episode + 1, last: nil) { SkipFiller.skips("\(show)\($0)") }
    }

    /// The download with the very next number.
    static func following(_ current: DownloadItem, in items: [DownloadItem]) -> DownloadItem? {
        guard let next = number(after: current.media) else { return nil }
        return items.first {
            $0.media.metaId == current.media.metaId && $0.state == .completed && $0.media.season == current.media.season && $0.media.episode == next
        }
    }

    /// What plays after a download: never a later episode than the next one. `list` is the show, nil when it couldn't be asked for.
    static func next(after current: DownloadItem, in items: [DownloadItem], list: MetaItem?, isOnline: Bool) -> Next {
        if let item = following(current, in: items) { return .saved(item) }
        let media = current.media
        let saved = items.filter { $0.media.metaId == media.metaId && $0.state == .completed }
        if let list, let here = list.orderedEpisodes.first(where: { $0.id == media.videoId })
            ?? list.orderedEpisodes.first(where: { $0.season == media.season && $0.episode == media.episode }) {
            guard let next = list.video(after: here.id) else { return .last }
            if let item = saved.first(where: { $0.media.videoId == next.id || $0.media.season == next.season && $0.media.episode == next.episode }) { return .saved(item) }
            return isOnline ? .stream(list, next) : .problem(.notDownloaded(next.episode))
        }
        if isOnline { return .problem(.notFound) }
        func place(_ item: DownloadItem) -> (Int, Int) { (item.media.season ?? 1, item.media.episode ?? 0) }
        let now = place(current)
        let later = saved.filter { place($0) > now }.filter { !SkipFiller.skips($0.media.videoId) }.min { place($0) < place($1) }
        guard let later else { return .problem(.notDownloaded(nil)) }
        // The first of the next season. Anything else leaves a gap.
        if place(later) == (now.0 + 1, 1) { return .saved(later) }
        return .problem(.notDownloaded(place(later).0 == now.0 ? number(after: media) ?? now.1 + 1 : nil))
    }

    /// Whether news from `task` is about the transfer that runs now, not one that was paused or replaced.
    static func isCurrent(task: Int, running: Int?) -> Bool { running == nil || running == task }

    /// Each session counts its transfers from one, so the two together need a number of their own.
    static func number(_ task: Int, isWifi: Bool) -> Int { task * 2 + (isWifi ? 1 : 0) }
}
