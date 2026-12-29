import Foundation

/// A video that waits because debrid didn't play it.
struct PlayerDebridPause: Identifiable {
    let id = UUID()
    var stop: DebridStop
    /// Opens it again, through debrid or around it. Nil: the same address is opened again.
    var open: ((_ withoutDebrid: Bool) async throws -> PlaybackRequest)?
    /// Another source was picked while this video played fine, which can simply go on.
    var overVideo = false
    var wasPlaying = false
    var hasPlace = true
    var isBusy = false
}

extension StreamChoice {
    /// Opens it through debrid, or around it.
    var open: (Bool) async throws -> PlaybackRequest {
        { withoutDebrid in try await (withoutDebrid ? resolveWithoutDebrid ?? resolve : resolve)() }
    }
}

extension PlayerSession {
    /// What plays came from a debrid service.
    var isFromDebrid: Bool { request.kind == .video && DebridHealth.gave(request.url) }

    /// Pauses, keeps the spot and says what happened.
    func showDebridStop(_ stop: DebridStop, open: ((Bool) async throws -> PlaybackRequest)? = nil) {
        guard !stopped else { return }
        let overVideo = debridPause?.overVideo ?? (open != nil && phase == .playing && !state.pausedForCache)
        let wasPlaying = debridPause?.wasPlaying ?? !state.paused
        retryTask?.cancel()
        isReconnecting = false
        failingOver = false
        bufferingSince = nil
        report()
        engine?.setPaused(true)
        debridPause = PlayerDebridPause(stop: stop, open: open ?? PlayEngine.again(request), overVideo: overVideo, wasPlaying: wasPlaying,
                                        hasPlace: max(lastGoodPosition, pendingStart ?? 0) > 1)
    }

    /// What plays came from debrid and broke off: asks whether the service is still there. Returns false when it
    /// didn't come from debrid; otherwise the card is shown, or `otherwise` runs when the service answers.
    func pauseIfDebridIsDown(else otherwise: @escaping () -> Void) -> Bool {
        guard isFromDebrid else { return false }
        guard debridCheck == nil, debridPause == nil else { return true }
        debridCheck = Task { [weak self] in
            let down = await self?.showStopIfDebridIsDown() ?? true
            guard let self, !Task.isCancelled, !self.stopped else { return }
            self.debridCheck = nil
            if !down, self.debridPause == nil { otherwise() }
        }
        return true
    }

    /// True when the card is up now.
    func showStopIfDebridIsDown() async -> Bool {
        guard isFromDebrid, let kind = await DebridHealth.outage(), !stopped, !Task.isCancelled else { return false }
        if debridPause == nil {
            showDebridStop(DebridHealth.stop(for: kind, isTorrent: PlayStreamCache.shared.stream(for: request)?.isTorrent == true))
        }
        return true
    }

    /// "Try again", "Resume" and "Play without debrid". The yes counts for this one video.
    func goOnAfterDebrid(withoutDebrid: Bool = false) {
        guard let pause = debridPause, !pause.isBusy else { return }
        guard let open = pause.open else {
            debridPause = nil
            return retry()
        }
        debridPause?.isBusy = true
        debridTask = Task { [weak self] in
            do {
                var next = try await open(withoutDebrid)
                guard let self, !Task.isCancelled, !self.stopped else { return }
                next.startAt = self.lastGoodPosition >= 5 ? self.lastGoodPosition : (self.pendingStart ?? self.request.startAt)
                next.own = self.request.own
                self.replace(with: next)
            } catch {
                guard let self, !Task.isCancelled, !self.stopped, self.debridPause?.id == pause.id else { return }
                self.debridPause?.isBusy = false
                if let stop = error as? DebridStop { self.showDebridStop(stop, open: open) } else { self.show(notice: ParentalGate.isActive ? NothingStarts.line : error.plainMessage) }
            }
        }
    }

    /// Back to the video that was playing.
    func forgetDebridStop() {
        guard let pause = debridPause else { return }
        debridTask?.cancel()
        debridPause = nil
        if pause.wasPlaying { engine?.setPaused(false) }
    }

    /// Back on the remote: to the video behind the card when there is one, else out of the player.
    func leaveDebridStop() {
        if debridPause?.overVideo == true { forgetDebridStop() } else { close() }
    }
}
