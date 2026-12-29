import Foundation

/// Posters from TMDB carry a TMDB number, while a title's own page, the add-ons and a linked Stremio account go by its IMDb
/// id. What is saved from a poster moves to that id as soon as it is known, and the poster keeps finding it there.
extension LibraryStore {
    static let twinsKey = "library.tmdbTwins"

    /// A film and a show may have the same number.
    private static func twinKey(_ meta: MetaItem) -> String { (meta.isMovie ? "film|" : "show|") + meta.id }
    static func readTwins(_ space: ProfileSpace) -> [String: String] { space.defaults.dictionary(forKey: twinsKey) as? [String: String] ?? [:] }

    /// The numbers whose title is known, also by what somebody else on this device opened: with a shared Stremio account that person
    /// may have moved it there already, so that the number never came by here (BUG 688). What is still under a number here moves
    /// when its own id is looked up, as always.
    static func knownTwins(_ space: ProfileSpace, besides here: [String: LibraryEntry]) -> [String: String] {
        ProfileStore.shared.profiles.filter { $0.id != space.id }.reduce(into: readTwins(space)) { all, other in
            for (key, own) in readTwins(ProfileSpace(id: other.id)) where all[key] == nil {
                if let number = key.split(separator: "|").last, here[String(number)] == nil { all[key] = own }
            }
        }
    }
    private func noteTwin(_ meta: MetaItem, _ own: String) {
        twins[Self.twinKey(meta)] = own
        space.defaults.set(twins, forKey: Self.twinsKey)
    }

    /// The title as the library has it.
    func held(_ meta: MetaItem) -> MetaItem {
        guard meta.id.hasPrefix("tmdb:"), let own = twins[Self.twinKey(meta)] else { return meta }
        var meta = meta
        meta.id = own
        meta.imdbId = own
        return meta
    }

    /// The numbers that are known to be this title.
    func numbers(of e: LibraryEntry) -> [String] {
        let kind = e.type == "movie" ? "film|" : "show|"
        return twins.filter { $0.value == e.id && $0.key.hasPrefix(kind) }.map { String($0.key.dropFirst(kind.count)) }
    }

    /// The title as the library would keep it, from a backup or another service.
    func underOwn(_ e: LibraryEntry) -> LibraryEntry {
        let own = held(e.meta).id
        guard own != e.id else { return e }
        func video(_ id: String) -> String { Self.video(id, of: e.id, as: own) }
        var new = e
        new.id = own
        new.watched = Set(e.watched.map(video))
        new.unticked = e.unticked.map { Dictionary($0.map { (video($0), $1) }) { max($0, $1) } }
        new.finishedAt = e.finishedAt.map { Dictionary($0.map { (video($0), $1) }) { max($0, $1) } }
        new.positions = Dictionary(e.positions.map { (video($0), $1.of(video($0))) }) { $0.updatedAt > $1.updatedAt ? $0 : $1 }
        new.progress = e.progress.map { $0.of(video($0.videoId)) }
        return new
    }

    private static func video(_ id: String, of old: String, as own: String) -> String {
        id == old ? own : id.hasPrefix(old + ":") ? own + id.dropFirst(old.count) : id
    }

    static let untoldKey = "library.tmdbUntold"
    /// Saved from a poster while the Stremio account hasn't heard of them: their own id is still being looked up. Kept over a
    /// restart.
    private var untold: Set<String> {
        get { Set(space.defaults.stringArray(forKey: Self.untoldKey) ?? []) }
        set { space.defaults.set(newValue.isEmpty ? nil : newValue.sorted(), forKey: Self.untoldKey) }
    }

    /// Tells the Stremio account what was done with a title, under the id the title is known by there.
    /// `isKnown`: it was in the library before.
    func tellAccount(_ meta: MetaItem, _ act: StremioChange.Act, isKnown: Bool) {
        guard meta.id.hasPrefix("tmdb:") else { return StremioAccount.shared.pushLibraryItem(metaId: meta.id, act) }
        if !isKnown {
            untold.insert(meta.id)
        } else if !untold.contains(meta.id) {
            // The account may have it under the number. That hears it at once, whatever the look-up says and when.
            StremioAccount.shared.pushLibraryItem(metaId: meta.id, act)
        }
        Task { await findOwn(meta) }
    }

    private func findOwn(_ meta: MetaItem) async {
        let own = await ownId(meta)
        // Somebody else is watching now. It goes on when this person is back.
        guard self === Self.shared else { return }
        if let own { return join(meta, as: own) }
        guard untold.remove(meta.id) != nil, let e = entries[meta.id] else { return }
        if e.inWatchlist { StremioAccount.shared.pushLibraryItem(metaId: e.id, .listed) }
        if !e.watched.isEmpty { StremioAccount.shared.pushLibraryItem(metaId: e.id, .ended(e.watched.sorted()), isLate: true) }
    }

    /// What was half done when the app was closed or somebody else came to watch.
    func finishPosters() async {
        guard self === Self.shared else { return }
        for e in Array(entries.values) where e.id.hasPrefix("tmdb:") {
            let own = held(e.meta).id
            if own != e.id { join(e.meta, as: own) }
        }
        for id in untold.sorted() {
            if let e = entries[id] { await findOwn(e.meta) } else { untold.remove(id) }
        }
    }

    /// A linked device sent a title under its TMDB number, and its own id is known here. Not at once: the sync first has to see
    /// the title under the number, or it would not tell the others that it moved.
    func joinSoon(_ meta: MetaItem, as own: String) {
        let tells = !LinkSync.isHealing, account = StremioAccount.shared, isShared = account.isShared
        Task {
            join(meta, as: own, tells: tells && !isShared)
            guard tells, isShared, self === Self.shared, let e = entry(own) else { return }
            if e.inWatchlist { account.pushLibraryItem(metaId: own, .listed, arrived: true) }
            if e.progress != nil { account.pushLibraryItem(metaId: own, arrived: true) }
        }
    }

    /// What is known of a title under its TMDB number becomes part of what is known under its own id. The newer of two wins.
    /// The Stremio account's copy moves along: what it has under the number is first told under the own id, then cleared.
    /// `copy`: that copy as it just came in; `isNewer`: its place is newer than what waits here. `tells`: the account also hears
    /// what only this phone knew.
    func join(_ meta: MetaItem, as own: String, tells: Bool = true, copy new: LibraryEntry? = nil, isNewer: Bool = false) {
        // Somebody else is watching now. `finishPosters` does it when this person is back.
        guard self === Self.shared else { return }
        let isNew = untold.contains(meta.id)
        if isNew { untold.remove(meta.id) }
        guard meta.id.hasPrefix("tmdb:"), own != meta.id else { return }
        func isSame(_ e: LibraryEntry) -> Bool { (e.type == "movie") == meta.isMovie }
        func video(_ id: String) -> String { Self.video(id, of: meta.id, as: own) }
        let old = entries[meta.id]
        guard let known = old ?? new else {
            // Nothing to move, but a device that doesn't know may still write under the number.
            if let e = entries[own], isSame(e) { noteTwin(meta, own) }
            return
        }
        guard isSame(known) else { return }
        // Taken off by this person after that, here or on another device.
        func isOff(_ p: WatchProgress) -> Bool { LinkCenter.shared.isTakenOff("watch|\(own)|\(video(p.videoId))", after: p.updatedAt) }
        let account = StremioAccount.shared, there = account.copy(of: own)
        let copy = (new ?? account.copy(of: meta.id, here: true)).flatMap { isSame($0) ? $0 : nil }
        // Somebody else here still has it the way the account says: that stays as it is.
        let isApart = account.isApart(meta.id), tells = tells && !isApart

        var isListed = false, ticked: [String] = [], unticked: [String] = [], place: WatchProgress?
        if let old {
            var e = entries[own] ?? newEntry(own, type: old.type, name: old.name)
            // A film seen before and started again has both.
            let seen = e.watched
            isListed = old.inWatchlist && !e.inWatchlist
            let isTheirs = old.inWatchlist ? old.isTheirs == true && (isListed || e.isTheirs == true) : e.isTheirs == true
            if isListed { e.inWatchlist = true; e.addedAt = old.addedAt }
            if old.inWatchlist, old.lastAdded > e.lastAdded { e.addedAgainAt = old.lastAdded }
            e.isTheirs = isTheirs ? true : nil
            ticked = old.watched.filter { !ticks.isOff(video($0), since: $0) }.map(video)
                .filter { !e.watched.contains($0) && e.takesTick($0, at: old.lastWatched) }.sorted()
            for id in ticked { e.tick(id) }
            // The tick itself counts as made now. A film was watched no later than its last time.
            for id in old.watched where e.watched.contains(video(id)) {
                if let at = old.finishedAt?[id] ?? (meta.isMovie ? old.lastWatched : nil) { e.finish(video(id), at: at) }
            }
            for (id, at) in old.unticked ?? [:] where at > e.lastWatched ?? .distantPast {
                e.untick(video(id), at: at)
                unticked.append(video(id))
            }
            for (id, p) in old.positions where p.updatedAt > e.positions[video(id)]?.updatedAt ?? .distantPast && !seen.contains(video(id)) && !isOff(p) {
                e.positions[video(id)] = p.of(video(id))
            }
            place = old.progress.flatMap { p in
                p.updatedAt > max(e.progress?.updatedAt ?? .distantPast, e.lastTouched) && !seen.contains(video(p.videoId)) && !isOff(p) ? p.of(video(p.videoId)) : nil
            }
            if let place {
                e.progress = place
                e.hiddenFromContinue = old.hiddenFromContinue
                e.hiddenAt = old.hiddenAt
                e.placeIsTheirs = old.placeIsTheirs
            }
            e.lastWatched = [e.lastWatched, old.lastWatched].compactMap { $0 }.max()
            e.tickedAt = [e.tickedAt, old.tickedAt].compactMap { $0 }.max()
            e.markedAt = [e.markedAt, old.markedAt].compactMap { $0 }.max()
            e.poster = e.poster ?? old.poster
            e.background = e.background ?? old.background
            e.preferredAddonId = e.preferredAddonId ?? old.preferredAddonId
            e.preferredVoice = e.preferredVoice ?? old.preferredVoice
            e.preferredBingeGroup = e.preferredBingeGroup ?? old.preferredBingeGroup
            e.isAnime = e.isAnime || old.isAnime
            keep(nil, as: meta.id)
            keep(e, as: own)
        }
        noteTwin(meta, own)
        // One that only a shared account ticked isn't this person's under the other id either.
        let theirs = Set((old?.watched ?? []).filter(ticks.isTheirs).map(video)), mine = ticked.filter { !theirs.contains($0) }
        ticksCame(ticked.filter(theirs.contains))
        if !mine.isEmpty { noteTicks(mine, on: true) }
        if !unticked.isEmpty { noteTicks(unticked, on: false) }
        if let copy {
            // By the rules of any sync: what was taken off here, under either id, stays off.
            var c = copy
            c.id = own
            c.watched = Set(copy.watched.filter {
                old?.takesTick($0, at: copy.lastWatched) != false && takesTick($0, watchedAt: copy.lastWatched, isLater: old?.unticked?[$0] != nil, isShared: account.isShared)
            }.map(video))
            c.progress = copy.progress.map { $0.of(video($0.videoId)) }
            c.positions = Dictionary(uniqueKeysWithValues: copy.positions.map { (video($0), $1.of(video($0))) })
            if c.inWatchlist || c.progress != nil || !c.watched.isEmpty {
                merge(remote: [c], watchedAt: c.watched.reduce(into: [:]) { $0[$1] = copy.lastWatched ?? .distantPast }, newer: isNewer ? [own] : [],
                      isShared: account.isShared)
            }
        }

        // Its place was taken off by this person on another device, and somebody else here still has it (`merge`).
        let isLeft = isApart || account.isApart(meta.id)
        // What the account loses under the number and doesn't have under the own id yet. Before its first answer that isn't known.
        let lost = isLeft ? nil : copy ?? (tells && !isNew && !account.hasRead ? old : nil)
        if let e = entries[own] {
            if e.inWatchlist, tells && isListed || lost?.inWatchlist == true && there?.inWatchlist != true { account.pushLibraryItem(metaId: own, .listed) }
            let seen = (lost?.watched.map(video) ?? []).filter { e.watched.contains($0) && there?.watched.contains($0) != true }
            let ended = Set(seen).union(tells ? ticked : []).sorted()
            if !ended.isEmpty { account.pushLibraryItem(metaId: own, .ended(ended), isLate: true) }
            if tells, !unticked.isEmpty { account.pushLibraryItem(metaId: own, .unmarked(unticked), isLate: true) }
            let isFurther = lost?.progress.map { $0.updatedAt > there?.progress?.updatedAt ?? .distantPast } ?? false
            // Taken off Continue Watching: then only a place that the account still has under the own id has to go.
            if e.progress != nil, tells && place != nil || isFurther, !e.hiddenFromContinue || there?.progress != nil || !account.hasRead {
                account.pushLibraryItem(metaId: own, isLate: true)
            }
        }
        if !isLeft, copy != nil || (tells && !isNew) { account.move(known, to: own) }
    }
}

private extension WatchProgress {
    func of(_ video: String) -> WatchProgress {
        var p = self
        p.videoId = video
        return p
    }
}
