import Foundation

extension SettingKey where Value == Int {
    /// Seconds a playing video may stand still before another source takes over at the same spot. 0 never switches.
    static let playerStallSwitchWait = SettingKey("player.stallSwitchWait", default: 15)
}

/// Switching to another source when the one that is playing dries up (the iPhone's and the desktop's stall switch).
/// Streams that never start are `playerStallWait`'s business.
extension PlayerSession {
    static let maxStallSources = 4
    private static var stallRecord: (key: String, tried: Set<String>, switches: Int)?

    private var stallKey: String { "\(request.item?.id ?? "")|\(request.episode?.id ?? "")" }

    /// Heartbeat while the picture stands still. In the little window it only waits: another source would open the full player
    /// over what the viewer is doing.
    func switchAfterStallIfNeeded(since: Date, now: Date) {
        let wait = AppSettings.shared[.playerStallSwitchWait]
        guard wait > 0, !isLive, debridCheck == nil, request.kind == .video, request.item != nil, !stallSwitching, !stallGaveUp, !failingOver, !isInLittleWindow,
              now.timeIntervalSince(since) >= Double(wait) else { return }
        stallSwitching = true
        Task { [weak self] in
            await self?.switchAfterStall()
            self?.stallSwitching = false
        }
    }

    private func switchAfterStall() async {
        // Debrid went away: the video waits for it instead of moving on by itself.
        if await showStopIfDebridIsDown() { return }
        var debridIsDown = false
        var record = PlayerSession.stallRecord.flatMap { $0.key == stallKey ? $0 : nil } ?? (key: stallKey, tried: [], switches: 0)
        guard record.switches < PlayerSession.maxStallSources else { return giveUpOnStall() }
        show(notice: "This source stopped sending. Looking for another one.")
        let choices = await loadAlternatives()
        if let current = choices.first(where: \.isCurrent) { record.tried.insert(current.id) }
        let heard = goesOnIn(choices)
        for choice in choices where !choice.isCurrent && choice.voice?.keeps(heard) != false && !record.tried.contains(choice.id) {
            // It came back while we were looking.
            guard !stopped, debridPause == nil, state.pausedForCache, !isInLittleWindow else { return }
            if debridIsDown, choice.isTorrent { continue }
            record.tried.insert(choice.id)
            PlayerSession.stallRecord = record
            var resolved: PlaybackRequest?
            do { resolved = try await choice.resolve() } catch { if (error as? DebridStop)?.isDown == true { debridIsDown = true } }
            guard var next = resolved else { continue }
            guard !stopped, debridPause == nil, state.pausedForCache, !isInLittleWindow else {
                // Found but not needed now; it can still help later.
                record.tried.remove(choice.id)
                PlayerSession.stallRecord = record
                return
            }
            record.switches += 1
            PlayerSession.stallRecord = record
            next.startAt = lastGoodPosition >= 5 ? lastGoodPosition : request.startAt
            next.own = request.own
            replace(with: next)
            return
        }
        giveUpOnStall(lacks: choices.contains { $0.voice?.keeps(heard) == false } ? heard?.words : nil)
    }

    /// Nothing to switch to: keep waiting. The stream is opened again after a while, as always.
    private func giveUpOnStall(lacks voice: String? = nil) {
        guard !stopped, state.pausedForCache else { return }
        stallGaveUp = true
        show(notice: "No other source was found\(voice.map { " in \($0)" } ?? ""). Still waiting for this one.")
    }
}
