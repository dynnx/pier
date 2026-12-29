import Foundation

extension LibraryStore {
    /// How long an unchanged `datastoreMeta` signature is trusted before the records are fetched again anyway.
    static let forcedRefetchInterval: TimeInterval = 300

    // MARK: Pull

    /// Pulls the account's library. Cheap when nothing changed: only `datastoreMeta` is asked.
    /// `again`: asks once more when the answer was too old for a title that was sent meanwhile.
    func refresh(force: Bool = false, again: Bool = true) async {
        guard let authKey = StremioAccount.shared.authKey, !isPulling else { return }
        // Its answer opens the library again, and that comes back here.
        guard !isUnsure else { return await StremioAccount.shared.refreshUser() }
        if giveBackPlaces() { changed() }
        let token = generation
        isPulling = true
        isSyncing = true
        sentWhilePulling = []
        var isOld = false
        defer {
            isPulling = false
            isSyncing = isPushing
            // Another profile or account opened meanwhile. Its own refresh was turned away while this one ran.
            if token != generation { Task { await refresh(force: true) } } else if isOld, again { Task { await refresh(again: false) } }
        }
        do {
            let meta = try await StremioAPI.datastoreMeta(authKey: authKey)
            guard token == generation else { return }
            let signature = meta.map { "\($0.id):\($0.modified)" }.sorted().joined(separator: "|")
            if !force, signature == lastSignature, Date().timeIntervalSince(lastPull) < Self.forcedRefetchInterval { return }
            let remote = meta.isEmpty ? [] : try await StremioAPI.datastoreGet(authKey: authKey, ids: meta.map(\.id), all: true)
            guard token == generation, StremioAccount.shared.authKey == authKey else { return }
            let known = mirror.onAccount
            mirror.noteOnAccount(meta.map(\.id))
            if mirror.onAccount != known { scheduleSave() }
            isOld = remote.contains { sentWhilePulling.contains($0.id) }
            merge(remote)
            lastSignature = isOld ? nil : signature
            lastPull = Date()
            if isLost { NotificationCenter.default.post(name: .harborLibraryChanged, object: nil) }
            lastSyncError = nil
        } catch {
            if token == generation { lastSyncError = error.plainMessage }
            // The account itself has the last word on its key.
            if StremioAccount.isRejection(error) { await StremioAccount.shared.refreshUser() }
        }
    }

    func merge(_ remote: [StremioLibraryItem]) {
        var didChange = false
        let remoteIDs = Set(remote.map(\.id)), places = own.continueWatching, last = mirror.listed
        let isShared = StremioAccount.shared.isShared
        // What is skipped below is compared when it is pushed.
        mirror.listed = (last ?? [:]).filter { mirror.dirty[$0.key] != nil && remoteIDs.contains($0.key) }
        for var record in remote {
            // Changed here and not pushed yet: the push puts the two together (`joined`).
            if mirror.dirty[record.id] != nil { continue }
            // Sent while the account was being read: this may be from before that.
            if sentWhilePulling.contains(record.id) {
                mirror.listed?[record.id] = last?[record.id]
                continue
            }
            if record.isAnimeRepair, mirror.items[record.id]?.isBookmarked == true {
                mirror.listed?[record.id] = last?[record.id]
                continue
            }
            noteMembership(record, last: last?[record.id])
            let unseen = mirror.unseen
            mirror.noteMark(record)
            if mirror.unseen != unseen { didChange = true }
            if var kept = mirror.apart?[record.id], let here = mirror.items[record.id] {
                let touched = max(here.state.lastWatchedDate ?? .distantPast, Date(timeIntervalSince1970: (mirror.dismissed[record.id] ?? 0) / 1000))
                record = kept.put(into: record, here: here, touched: touched)
                mirror.apart?[record.id] = kept.list || kept.place ? kept : nil
            }
            keepPlace(&record, places)
            mirror.noteLent(record, before: mirror.items[record.id], isShared: isShared)
            if mirror.items[record.id] != record {
                noteMarks(record, isShared: isShared)
                mirror.items[record.id] = record
                didChange = true
                if record.state.watched != nil, let videos = mirror.videos[record.id] {
                    var watched = StremioWatchedBitfield.decode(record.state.watched, videos: videos)
                    watched.formUnion(mirror.pendingWatched[record.id] ?? [])
                    watched.subtract(mirror.pendingUnwatched[record.id] ?? [])
                    mirror.watched[record.id] = watched.isEmpty ? nil : watched
                }
            }
            if adoptResume(from: record) { didChange = true }
        }
        if mirror.adoptLocal {
            mirror.adoptLocal = false
            for id in mirror.items.keys where !remoteIDs.contains(id) && StremioLibraryIDs.isCloudEligible(id) {
                mirror.dirty[id] = .all
            }
            didChange = true
        }
        if didChange { adopted(places, remoteIDs) }
        if !mirror.dirty.isEmpty { schedulePush(after: 1.5) }
    }

    /// On the account's list at its last answer and taken off now, later than that: somebody did that in Stremio, at the time it
    /// says. Off the list in any other way, nobody is told. Nor in an account that two people here use: who did it is not known then,
    /// and one of them never takes a title off the other's own devices (BUG 777).
    private func noteMembership(_ remote: StremioLibraryItem, last: Double?) {
        let at = (remote.modified?.timeIntervalSince1970 ?? 0) * 1000
        if remote.isBookmarked {
            mirror.listed = (mirror.listed ?? [:]).merging([remote.id: at]) { $1 }
            mirror.gone?["watchlist|" + remote.id] = nil
            mirror.takenOff?.remove(remote.id)
        } else {
            mirror.listed?[remote.id] = nil
            if remote.removed, !remote.isAnimeRepair, let last, at > last, !StremioAccount.shared.isShared { mirror.gone = (mirror.gone ?? [:]).merging(["watchlist|" + remote.id: at.rounded()]) { $1 } }
        }
    }

    /// Taking a title off the list never takes its place in Continue Watching along.
    private func keepPlace(_ remote: inout StremioLibraryItem, _ places: [ContinueWatchingEntry]) {
        let id = remote.id
        guard remote.isDeleted, let old = mirror.items[id], !old.isDeleted, old.removed || places.contains(where: { $0.item.id == id }) else { return }
        // Trakt and Simkl go by the time it was taken off.
        if !old.removed, let at = remote.modified { mirror.declined = (mirror.declined ?? [:]).merging([id: at.timeIntervalSince1970 * 1000]) { $1 } }
        remote.temp = true
    }

    /// After the account's records were taken in. A place that went with that was not taken off by anybody here.
    private func adopted(_ places: [ContinueWatchingEntry], _ ids: Set<String>) {
        changed()
        let left = Set(own.continueWatching.map(\.item.id))
        for place in places where ids.contains(place.item.id) && !left.contains(place.item.id) {
            mirror.gone = (mirror.gone ?? [:]).merging(["watch|\(place.item.id)|\(place.episodeID ?? place.item.id)": 0]) { $1 }
        }
    }

    /// Shows what Trakt and Simkl know now, after they were asked. Nothing is pushed or saved for it.
    func applyTrackers() { changed() }

    /// The account's position replaces the device's when it was written later (another device played further).
    private func adoptResume(from record: StremioLibraryItem) -> Bool {
        let state = record.state
        guard state.timeOffset > 0, !state.isQueued else { return false }
        let key = state.videoID ?? record.id
        let at = (state.lastWatchedDate ?? record.modified ?? .distantPast).timeIntervalSince1970
        if let local = mirror.resume[key], local.at >= at { return false }
        mirror.resume[key] = StremioResumePoint(position: Double(state.timeOffset) / 1000, duration: Double(state.duration) / 1000, at: at)
        return true
    }

    // MARK: Push

    /// Schedules a push no later than `delay` seconds from now; an earlier pending push is kept.
    func schedulePush(after delay: TimeInterval) {
        guard StremioAccount.shared.isSignedIn else { return }
        let deadline = Date().addingTimeInterval(delay)
        if pushTask != nil, pushDeadline <= deadline { return }
        pushTask?.cancel()
        pushDeadline = deadline
        pushTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(max(0, delay) * 1_000_000_000))
            guard !Task.isCancelled, let self else { return }
            self.pushTask = nil
            self.pushDeadline = .distantFuture
            await self.push()
        }
    }

    /// Writes pending changes to the account and the disk cache now (call when the player closes).
    func flush() async {
        pushTask?.cancel()
        pushTask = nil
        pushDeadline = .distantFuture
        await push()
        await saveAndWait()
    }

    /// The account's record and the one changed here since they last agreed, as one. The later place counts; membership and
    /// the watched episodes are the account's unless they were changed here.
    nonisolated static func joined(_ remote: StremioLibraryItem, into mirror: inout StremioLibraryMirror, changedHere: StremioDirtyFlags) -> StremioLibraryItem {
        guard var record = mirror.items[remote.id] else { return remote }
        let id = remote.id, own = record.state
        // Played, taken off Continue Watching, or set to not watched, whichever came last.
        let here = [own.lastWatchedDate.map { $0.timeIntervalSince1970 * 1000 }, mirror.dismissed[id], mirror.unticked?[id], own.videoID.flatMap { mirror.unticked?[$0] }]
            .compactMap { $0 }.max() ?? 0
        let there = remote.state.lastWatchedDate.map { $0.timeIntervalSince1970 * 1000 } ?? 0
        let isLaterThere = there > here
        if isLaterThere {
            record.state = remote.state
            record.state.watched = own.watched
            record.state.timesWatched = max(own.timesWatched, remote.state.timesWatched)
            // Set to not watched here: that holds whatever the other device's clock said. A place in the middle stays.
            if let off = mirror.off?[id], off.contains(id) || off.contains(remote.state.videoID ?? id) {
                if off.contains(id) { record.state.timesWatched = 0 }
                if remote.state.flaggedWatched > 0 || (remote.state.ratio ?? 0) >= usualRatio {
                    (record.state.flaggedWatched, record.state.timeOffset) = (0, 0)
                }
            }
            record.mtime = StremioDate.string()
        }
        if !changedHere.contains(.membership) {
            record.removed = remote.removed
            record.temp = remote.removed ? true : remote.temp
        }
        if changedHere.contains(.watched) {
            record.state.watched = joinedTicks(remote, own: own.watched, into: &mirror)
        } else {
            record.state.watched = remote.state.watched
            // The next tick here starts from these.
            if let theirs = StremioWatchedBitfield.read(remote.state.watched, videos: mirror.videos[id] ?? []) {
                let all = theirs.union(mirror.pendingWatched[id] ?? []).subtracting(mirror.pendingUnwatched[id] ?? [])
                mirror.watched[id] = all.isEmpty ? nil : all
            }
        }
        if record.ctime == nil { record.ctime = remote.ctime }
        return record
    }

    /// The watched episodes the account has now, plus what was ticked and minus what was set to not watched here since it last
    /// got them. Marks that are missing or can't be read say nothing: they are never taken for "none watched".
    nonisolated private static func joinedTicks(_ remote: StremioLibraryItem, own: String?, into mirror: inout StremioLibraryMirror) -> String? {
        let id = remote.id, videos = mirror.videos[id] ?? [], noted = mirror.off?[id]
        // A library saved by an older version didn't note what was set to not watched, only when.
        let there = (remote.state.lastWatchedDate ?? remote.modified).map { $0.timeIntervalSince1970 * 1000 } ?? 0
        let times = mirror.unticked ?? [:]
        func isOff(_ key: String) -> Bool { noted?.contains(key) == true || (noted?.contains(StremioLibraryMirror.older) ?? true) && (times[key] ?? 0) > there }
        let isTitleOff = isOff(id)

        // What was ticked here is ours to keep, also when the account had it before and doesn't now.
        let agreed = (StremioWatchedBitfield.read(mirror.agreed?[id], videos: videos) ?? []).subtracting(mirror.ticked?[id] ?? [])
        mirror.setAgreed(id, remote.state.watched)
        guard let field = remote.state.watched, !field.isEmpty else { return own }
        let mine = own == nil ? [] : StremioWatchedBitfield.read(own, videos: videos) ?? mirror.watched[id] ?? []
        guard let theirs = StremioWatchedBitfield.read(field, videos: videos) else {
            if isTitleOff { return own }
            // The account keeps its marks. The ones made here wait until the episode list can tell where they go.
            mirror.pendingWatched[id, default: []].formUnion(mine.subtracting(agreed))
            let cleared = videos.map(\.id).filter { isOff($0) && !mine.contains($0) }
            if !cleared.isEmpty { mirror.pendingUnwatched[id, default: []].formUnion(cleared) }
            return field
        }
        // What the account doesn't have any more has arrived there: a tick from another device after this counts.
        if let noted { mirror.off?[id] = noted.filter { $0 == id || $0 == StremioLibraryMirror.older || $0 == remote.state.videoID || theirs.contains($0) } }
        // Known to both and gone from the account now: set to not watched on another device.
        let all = theirs.filter { !(isTitleOff || isOff($0)) || mine.contains($0) }.union(mine.filter { !agreed.contains($0) })
        mirror.watched[id] = all.isEmpty ? nil : all
        return StremioWatchedBitfield.encode(all, videos: videos) ?? field
    }

    private func push() async {
        guard let authKey = StremioAccount.shared.authKey, !isUnsure else { return }
        if isPushing { schedulePush(after: 2); return }
        let ids = mirror.dirty.keys.filter { StremioLibraryIDs.isCloudEligible($0) && mirror.items[$0] != nil }
        for id in mirror.dirty.keys where !ids.contains(id) { mirror.dirty[id] = nil }
        guard !ids.isEmpty else { return }
        if giveBackPlaces() { changed() }
        let token = generation
        let flags = mirror.dirty
        isPushing = true
        isSyncing = true
        defer {
            isPushing = false
            isSyncing = isPulling
        }

        // A progress save must not undo a bookmark change or episode ticks made on another device meanwhile:
        // membership and the bitfield come from the live record unless they were changed here.
        // Nor may a place saved offline replace a later one from another device. So without the account's own records
        // nothing is sent, and it is tried again later.
        let live: [StremioLibraryItem]
        do { live = try await StremioAPI.datastoreGet(authKey: authKey, ids: Array(ids), all: false) } catch {
            guard token == generation else { return }
            lastSyncError = error.plainMessage
            scheduleSave()
            schedulePush(after: 60)
            return
        }
        guard token == generation, StremioAccount.shared.authKey == authKey else { return }
        let liveByID = Dictionary(live.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var sent: [String: StremioLibraryItem] = [:], held: [String: StremioLibraryItem] = [:]
        // What each write takes off. What is set to not watched while it is under way waits for the next one.
        var sentOff: [String: Set<String>] = [:], sentTicks: [String: Set<String>] = [:]
        let places = own.continueWatching, isShared = StremioAccount.shared.isShared
        var isChanged = false, isHeld = false
        mirror.noteOnAccount(liveByID.keys)
        for id in ids {
            guard var record = mirror.items[id] else { continue }
            if let remote = liveByID[id] {
                // Also what was changed while the account was being read.
                var changedHere = (flags[id] ?? .all).union(mirror.dirty[id] ?? [])
                if remote.isAnimeRepair, record.isBookmarked { changedHere.insert(.membership) }
                if !changedHere.contains(.membership) { noteMembership(remote, last: mirror.listed?[id]) }
                if mirror.apart?[id]?.list == true { changedHere.insert(.membership) }
                mirror.noteMark(remote)
                noteMarks(remote, isShared: isShared)
                record = Self.joined(mirror.apart?[id]?.placed(remote, here: mirror.items[id]) ?? remote, into: &mirror, changedHere: changedHere)
                if mirror.items[id] != record { isChanged = true }
                mirror.noteLent(record, before: mirror.items[id], isShared: isShared)
                mirror.items[id] = record
                _ = adoptResume(from: record)
            } else if lastPull == .distantPast || mirror.onAccount?.contains(id) == true {
                // The account has it, or hasn't said yet what it has: written now, our copy would replace marks nobody has read.
                isHeld = true
                continue
            }
            held[id] = record
            sent[id] = mirror.apart?[id]?.told(record, there: liveByID[id], isOff: mirror.off?[id]?.contains(id) == true) ?? record
            sentOff[id] = mirror.off?[id]
            sentTicks[id] = mirror.ticked?[id]
        }
        if isChanged { adopted(places, Set(liveByID.keys)) }
        if isHeld {
            schedulePush(after: 300)
            // Its answer sends what waits (`merge`).
            if lastPull == .distantPast { Task { await refresh() } }
        }
        do {
            try await StremioAPI.datastorePut(authKey: authKey, changes: Array(sent.values))
            guard token == generation else { return }
            var again = false
            if isPulling { sentWhilePulling.formUnion(sent.keys) }
            mirror.noteOnAccount(sent.keys)
            // What it took from here counts as an answer too.
            for (id, record) in sent {
                mirror.listed = mirror.listed ?? [:]
                mirror.listed?[id] = record.isBookmarked ? (record.modified?.timeIntervalSince1970 ?? 0) * 1000 : nil
            }
            for (id, record) in sent {
                // Changed again while the request was in flight: keep it dirty for the next push.
                if mirror.apart?[id] != nil { mirror.apart?[id]?.account = record }
                if mirror.items[id] == held[id], mirror.dirty[id] == flags[id] {
                    mirror.dirty[id] = nil
                    mirror.setAgreed(id, nil)
                    mirror.off?[id] = nil
                    mirror.ticked?[id] = nil
                } else {
                    // The account has what was sent; only what was changed since is still this device's.
                    mirror.setAgreed(id, record.state.watched)
                    mirror.off?[id]?.subtract(sentOff[id] ?? [])
                    mirror.ticked?[id]?.subtract(sentTicks[id] ?? [])
                    again = true
                }
            }
            lastSignature = nil
            lastSyncError = nil
            scheduleSave()
            if again { schedulePush(after: 2) }
        } catch {
            guard token == generation else { return }
            lastSyncError = error.plainMessage
            scheduleSave()
            schedulePush(after: 60)
        }
    }
}
