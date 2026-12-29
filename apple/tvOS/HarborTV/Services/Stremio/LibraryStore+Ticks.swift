import Foundation

/// Episodes and films ticked on the other devices of the Pier account. They are kept beside the library (`ticks`) and only
/// laid over what the screens show: the records stay as they are, so nothing of it is ever sent to Stremio or a tracker.
/// Those hear of a tick from the device it was made on.
extension LibraryStore {
    /// Ticked or unticked here, by hand or by watching. Call it before `changed`.
    func noteTicks(_ videos: some Sequence<String>, on: Bool) {
        ticks.note(videos, on: on, now: Date().timeIntervalSince1970 * 1000)
        mirror.lentTicks?.subtract(videos)
        CloudSync.shared.changedLibrary()
    }

    /// Every episode of a series that is ticked, here or elsewhere.
    func everyTick(of id: String) -> Set<String> {
        (mirror.watched[id] ?? []).union(mirror.pendingWatched[id] ?? []).union(ticks.videos(of: id))
    }

    /// Nil while the library is lost: a sync must not take that for an empty one.
    func openTicks() -> WatchedTicks.Shelf? {
        guard !isLost else { return nil }
        let films = mirror.items.values.filter { $0.type == "movie" && $0.isWatchedTitle && !$0.isDeleted && mirror.unseen?.contains($0.id) != true }.map(\.id)
        let all = mirror.watched.values.flatMap { $0 } + films
        // Ticked only by the other one who uses this account: shown, but not told as this person's own (BUG 786).
        guard let lent = mirror.lentTicks, !lent.isEmpty, StremioAccount.shared.isShared else { return ticks.all(all) }
        return ticks.all(all.filter { !lent.contains($0) })
    }

    /// What other devices ticked and unticked.
    func closeTicks(_ shelf: WatchedTicks.Shelf) {
        let before = ticks
        _ = ticks.take(shelf)
        guard ticks != before else { return }
        // This person's own devices know better.
        mirror.lentTicks = mirror.lentTicks?.filter { ticks.time(of: $0) == before.time(of: $0) }
        changed()
    }

    /// The account says something was watched, in a record that is about to replace the one here. That ends an untick from before it.
    /// In an account that two people here use nobody knows whose it is: it is only noted as that (BUG 786).
    func noteMarks(_ record: StremioLibraryItem, isShared: Bool) {
        let id = record.id, at = record.state.lastWatchedDate, here = mirror.items[id]
        if record.type == "movie" {
            guard record.isWatchedTitle, here?.isWatchedTitle != true else { return }
            if isShared { lend([id], at) } else { _ = ticks.takes(id, watchedAt: at) }
        } else if let field = record.state.watched, !field.isEmpty {
            if let all = StremioWatchedBitfield.read(field, videos: mirror.videos[id] ?? []) {
                let new = all.subtracting(mirror.watched[id] ?? [])
                if isShared { lend(new.subtracting(mirror.pendingWatched[id] ?? []), at) } else { for video in new { _ = ticks.takes(video, watchedAt: at) } }
            } else if isShared, field != here?.state.watched, mirror.lentMarks?[id] == nil {
                mirror.lentMarks = (mirror.lentMarks ?? [:]).merging([id: here?.state.watched ?? ""]) { $1 }
            }
        }
    }

    /// The episode list is known now, and with it what `lentMarks` stands for.
    func readLentMarks(_ record: StremioLibraryItem?, _ videos: [StremioVideoRef]) {
        guard let record, let before = mirror.lentMarks?[record.id], let all = StremioWatchedBitfield.read(record.state.watched, videos: videos) else { return }
        mirror.lentMarks?[record.id] = nil
        let known = StremioWatchedBitfield.decode(before, videos: videos).union(mirror.watched[record.id] ?? []).union(mirror.pendingWatched[record.id] ?? [])
        lend(all.subtracting(known), record.state.lastWatchedDate)
    }

    private func lend(_ videos: Set<String>, _ at: Date?) {
        for video in videos where !ticks.isOn(video) {
            var asked = ticks
            // Unticked here after that: it stays off.
            if asked.takes(video, watchedAt: at) { mirror.lentTicks = (mirror.lentTicks ?? []).union([video]) }
        }
    }
}

extension LibraryTicks {
    func time(of video: String) -> Double? { WatchedTicks.place(of: video).flatMap { times[$0.key]?[$0.episode] } }

    /// Lays the ticks over a copy of the library that is only shown: over one title, or over all (nil).
    func show(in mirror: inout StremioLibraryMirror, _ id: String?) {
        for (key, episodes) in shown {
            guard let (title, season) = WatchedTicks.read(key), id == nil || title == id else { continue }
            for (episode, time) in episodes {
                guard let video = WatchedTicks.video(key, episode) else { continue }
                if time > 0 { mirror.showOn(title, video, at: time, isFilm: season == nil) } else if mirror.lentTicks?.contains(video) != true { mirror.showOff(title, video, at: -time) }
            }
        }
    }
}

private extension StremioLibraryMirror {
    /// `at`: in seconds.
    mutating func showOn(_ title: String, _ video: String, at: Double, isFilm: Bool) {
        guard isFilm else {
            watched[title, default: []].insert(video)
            pendingUnwatched[title]?.remove(video)
            return
        }
        // Started again since: that place is the later thing.
        guard let record = items[title], record.type == "movie", !record.isWatchedTitle,
              record.state.timeOffset == 0 || at >= (record.state.lastWatchedDate?.timeIntervalSince1970 ?? 0).rounded(.down) else { return }
        items[title]?.state.flaggedWatched = 1
        items[title]?.state.timesWatched = max(1, record.state.timesWatched)
    }

    mutating func showOff(_ title: String, _ video: String, at: Double) {
        unticked = (unticked ?? [:]).merging([video: at * 1000]) { max($0, $1) }
        watched[title]?.remove(video)
        let limit = playedLimit(items[title])
        if let point = resume[video], point.at.rounded(.down) <= at, point.duration > 0, point.position / point.duration >= limit { resume[video] = nil }
        // Finished here before it was unticked there.
        guard let state = items[title]?.state, (state.videoID ?? title) == video, (state.lastWatchedDate?.timeIntervalSince1970 ?? 0).rounded(.down) <= at,
              state.flaggedWatched > 0 || state.timesWatched > 0 || (state.ratio ?? 0) >= limit else { return }
        items[title]?.state.flaggedWatched = 0
        if items[title]?.type == "movie" { items[title]?.state.timesWatched = 0 }
        if (state.ratio ?? 0) >= limit { items[title]?.state.timeOffset = 0 }
    }
}
